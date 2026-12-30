import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, rename, rm } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { inflateSync } from 'node:zlib';
import { isChartPackIdentifier, parseC2s } from '@muniplay/core';

export const manifestName = 'manifest.json';
export const LOCK_NAME = '.build-lock';
const masterKeyVariable = 'MUNIPLAY_CHART_MASTER_KEY';
const shaPattern = /^[a-f0-9]{64}$/;
const maxSourceBytes = 64 * 1024 * 1024;

export class KitError extends Error {}

export function reportFailure(error) {
  const code = typeof error?.code === 'string' && /^[A-Z0-9_]+$/.test(error.code) ? error.code : 'unknown';
  console.error(error instanceof KitError ? error.message : `Chart kit failed (${code})`);
  process.exitCode = 1;
}

export function getMasterKey() {
  const value = process.env[masterKeyVariable] ?? '';
  if (/^[a-fA-F0-9]{64}$/.test(value)) return Buffer.from(value, 'hex');
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(value)) {
    const key = Buffer.from(value, 'base64');
    const normalized = value.replaceAll('-', '+').replaceAll('_', '/').replace(/=$/, '');
    if (key.length === 32 && key.toString('base64').slice(0, -1) === normalized) return key;
  }
  throw new KitError(`${masterKeyVariable} must be a 32-byte key in hex or base64`);
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function packName(id, revision) {
  return `${sha256(JSON.stringify([id, revision]))}.mck`;
}

export async function loadManifest(dir, { optional = false } = {}) {
  let list;
  try {
    list = JSON.parse(await readFile(join(dir, manifestName), 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return new Map();
    if (error instanceof SyntaxError) throw new KitError('Invalid chart kit manifest JSON');
    throw error;
  }
  if (!Array.isArray(list)) throw new KitError('Chart kit manifest must be an array');
  const byPath = new Map();
  for (const item of list) {
    if (!isChartPackIdentifier(item?.id) || !isChartPackIdentifier(item.revision)
      || item.path !== packName(item.id, item.revision) || byPath.has(item.path)
      || !Number.isSafeInteger(item.size) || item.size <= 0
      || typeof item.sha256 !== 'string' || !shaPattern.test(item.sha256)) {
      throw new KitError('Invalid or duplicate chart kit manifest entry');
    }
    byPath.set(item.path, item);
  }
  return byPath;
}

export function readJobs(raw) {
  const jobs = Number(raw);
  if (!/^[1-3]$/.test(raw)) throw new KitError('--jobs must be an integer from 1 to 3');
  return jobs;
}

export function openArchive(path) {
  const url = pathToFileURL(resolve(path));
  url.search = 'mode=ro&immutable=1';
  return new DatabaseSync(url, { readOnly: true });
}

export function sourceLoader(db) {
  const lookup = db.prepare('SELECT size, z FROM blob WHERE sha = ?');
  return ({ sha, difficulty }) => {
    const blob = lookup.get(sha);
    if (!blob) throw new KitError('source SHA is absent from the archive');
    if (!Number.isSafeInteger(blob.size) || blob.size < 0 || blob.size > maxSourceBytes) {
      throw new KitError('invalid archive blob size');
    }
    let source;
    try {
      source = inflateSync(blob.z, { maxOutputLength: maxSourceBytes });
    } catch {
      throw new KitError('invalid archive zlib blob');
    }
    if (source.length !== blob.size || sha256(source) !== sha) {
      throw new KitError('archive blob content does not match its index');
    }
    try {
      return parseC2s(source.toString('utf8'), { difficulty });
    } catch {
      throw new KitError('archived chart parser failed');
    }
  };
}

export async function* entryLines(path) {
  const input = createReadStream(path, { encoding: 'utf8' });
  const lines = createInterface({ input, crlfDelay: Infinity });
  const seen = new Set();
  let lineNumber = 0;
  try {
    for await (const line of lines) {
      lineNumber++;
      if (!line.trim()) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        throw new KitError(`Invalid JSON at entries line ${lineNumber}`);
      }
      const { id, revision, sha, difficulty } = entry ?? {};
      if (!isChartPackIdentifier(id) || !isChartPackIdentifier(revision) || typeof sha !== 'string'
        || !shaPattern.test(sha)
        || (difficulty !== undefined && (!Number.isInteger(difficulty) || difficulty < 0 || difficulty > 5))) {
        throw new KitError(`Invalid chart entry at line ${lineNumber}`);
      }
      const path = packName(id, revision);
      if (seen.has(path)) throw new KitError(`Duplicate chart identity at line ${lineNumber}`);
      seen.add(path);
      yield { id, revision, sha, difficulty, path, lineNumber };
    }
  } finally {
    lines.close();
    input.destroy();
  }
}

export async function* processEntries(entries, jobs, processEntry) {
  let batch = [];
  async function* finish(entries) {
    const pending = entries.map(async entry => processEntry(entry));
    for (const result of await Promise.allSettled(pending)) {
      if (result.status === 'rejected') throw result.reason;
      yield result.value;
    }
  }
  // Collect each batch before starting work so a malformed index cannot strand tasks.
  for await (const entry of entries) {
    batch.push(entry);
    if (batch.length === jobs) {
      yield* finish(batch);
      batch = [];
    }
  }
  yield* finish(batch);
}

/** Holds the output folder, so that two builds cannot publish packs that disagree with the manifest. */
export async function lockOutput(dir) {
  const path = join(dir, LOCK_NAME);
  try {
    await (await open(path, 'wx')).close();
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    throw new KitError('Another build holds this output folder. If none is running, delete .build-lock in it.');
  }
  return () => rm(path, { force: true });
}

/** Locks what a chart build writes to. The `charts` folder of a kit shares the lock of the kit and takes its version file away. */
export async function lockCharts(out) {
  const dir = resolve(out);
  if (basename(dir) !== 'charts') return lockOutput(dir);
  const kit = dirname(dir);
  const unlock = await lockOutput(kit);
  try {
    await rm(join(kit, 'VERSION.json'), { force: true });
  } catch (error) {
    await unlock();
    throw error;
  }
  return unlock;
}

export async function atomicOutput(dir, filename, write) {
  const temp = join(dir, `.${randomUUID()}.tmp`);
  const handle = await open(temp, 'wx');
  try {
    try {
      await write(handle);
    } finally {
      await handle.close();
    }
    await rename(temp, join(dir, filename));
  } finally {
    await rm(temp, { force: true });
  }
}
