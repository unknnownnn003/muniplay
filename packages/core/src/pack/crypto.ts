import type { ChartData } from '../types.js';
import { inflateRaw } from './inflate.js';
import { decodeChartPack } from './index.js';

type Hkdf = { name: 'HKDF'; hash: 'SHA-256'; salt: Uint8Array; info: Uint8Array };
type Gcm = { name: 'AES-GCM'; iv: Uint8Array; additionalData: Uint8Array; tagLength: 128 };
type ImportAlgorithm = 'HKDF' | 'AES-GCM' | { name: 'HMAC'; hash: 'SHA-256' };

interface Subtle {
  digest(algorithm: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>;
  importKey(format: 'raw', data: Uint8Array, algorithm: ImportAlgorithm, extractable: false, usages: string[]): Promise<object>;
  deriveBits(algorithm: Hkdf, key: object, length: number): Promise<ArrayBuffer>;
  sign(algorithm: 'HMAC', key: object, data: Uint8Array): Promise<ArrayBuffer>;
  encrypt(algorithm: Gcm, key: object, data: Uint8Array): Promise<ArrayBuffer>;
  decrypt(algorithm: Gcm, key: object, data: Uint8Array): Promise<ArrayBuffer>;
}

const runtime = globalThis as typeof globalThis & {
  crypto?: { subtle?: Subtle };
  TextEncoder: new () => { encode(text: string): Uint8Array };
};

const MAGIC = Uint8Array.of(0x4d, 0x43, 0x4b, 0x45); // MCKE
export const CHART_SEAL_VERSION = 2;
const SALT_SIZE = 32;
const HEADER_SIZE = MAGIC.length + 1 + SALT_SIZE;
const TAG_SIZE = 16;
const IV = new Uint8Array(12);

function subtleCrypto(): Subtle {
  const subtle = runtime.crypto?.subtle;
  if (!subtle) throw new Error('Chart encryption requires Web Crypto in a secure context');
  return subtle;
}

export function isChartPackIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 256
    && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value);
}

function checkKey(key: Uint8Array, label: string): void {
  if (!(key instanceof Uint8Array) || key.byteLength !== 32) {
    throw new Error(`${label} must contain 32 bytes`);
  }
}

function utf8(value: string): Uint8Array {
  return new runtime.TextEncoder().encode(value);
}

export async function deriveChartKey(masterKey: Uint8Array, chartId: string, revision: string): Promise<Uint8Array> {
  checkKey(masterKey, 'Chart master key');
  if (!isChartPackIdentifier(chartId) || !isChartPackIdentifier(revision)) {
    throw new Error('Invalid chart ID or revision');
  }
  const subtle = subtleCrypto();
  const master = await subtle.importKey('raw', masterKey, 'HKDF', false, ['deriveBits']);
  const key = await subtle.deriveBits({
    name: 'HKDF',
    hash: 'SHA-256',
    salt: utf8('muniplay-chart-key-v1'),
    info: utf8(JSON.stringify([chartId, revision])),
  }, master, 256);
  return new Uint8Array(key);
}

/** File name of a sealed chart. It does not reveal the source and follows from the identifiers alone. */
export async function chartPackPath(chartId: string, revision: string): Promise<string> {
  if (!isChartPackIdentifier(chartId) || !isChartPackIdentifier(revision)) throw new Error('Invalid chart ID or revision');
  const digest = new Uint8Array(await subtleCrypto().digest('SHA-256', utf8(JSON.stringify([chartId, revision]))));
  return `${Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')}.mck`;
}

async function aesKey(subtle: Subtle, key: Uint8Array, salt: Uint8Array, usage: 'encrypt' | 'decrypt'): Promise<object> {
  const revisionKey = await subtle.importKey('raw', key, 'HKDF', false, ['deriveBits']);
  const contentKey = await subtle.deriveBits({
    name: 'HKDF',
    hash: 'SHA-256',
    salt,
    info: utf8(`muniplay-chart-aes-key-v${CHART_SEAL_VERSION}`),
  }, revisionKey, 256);
  return subtle.importKey('raw', new Uint8Array(contentKey), 'AES-GCM', false, [usage]);
}

function gcm(header: Uint8Array): Gcm {
  return { name: 'AES-GCM', iv: IV, additionalData: header, tagLength: 128 };
}

/** Seals a display binary that has already been compressed as raw deflate. */
export async function sealChart(compressed: Uint8Array, key: Uint8Array): Promise<Uint8Array> {
  checkKey(key, 'Chart key');
  if (!compressed.length) throw new Error('Missing compressed chart pack');
  const revisionKey = new Uint8Array(key);
  const subtle = subtleCrypto();
  const plaintext = new Uint8Array(compressed);
  const macKey = await subtle.importKey('raw', revisionKey, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const salt = new Uint8Array(await subtle.sign('HMAC', macKey, plaintext));
  // Hash the exact AES plaintext, since different encoders can compress the same binary differently.
  const header = new Uint8Array(HEADER_SIZE);
  header.set(MAGIC);
  header[MAGIC.length] = CHART_SEAL_VERSION;
  header.set(salt, MAGIC.length + 1);
  const aes = await aesKey(subtle, revisionKey, salt, 'encrypt');
  const ciphertext = new Uint8Array(await subtle.encrypt(gcm(header), aes, plaintext));
  const result = new Uint8Array(header.length + ciphertext.length);
  result.set(header);
  result.set(ciphertext, header.length);
  return result;
}

export async function openChart(bytes: Uint8Array, key: Uint8Array): Promise<ChartData> {
  checkKey(key, 'Chart key');
  if (bytes.length <= HEADER_SIZE + TAG_SIZE) throw new Error('Corrupt sealed chart: truncated data');
  if (!MAGIC.every((byte, index) => bytes[index] === byte)) throw new Error('Corrupt sealed chart: invalid magic');
  const version = bytes[MAGIC.length];
  if (version !== CHART_SEAL_VERSION) throw new Error(`Unsupported sealed chart version: ${version}`);
  const header = new Uint8Array(bytes.subarray(0, HEADER_SIZE));
  const ciphertext = new Uint8Array(bytes.subarray(HEADER_SIZE));
  const subtle = subtleCrypto();
  const aes = await aesKey(subtle, key, header.subarray(MAGIC.length + 1), 'decrypt');
  let plaintext: ArrayBuffer;
  try {
    plaintext = await subtle.decrypt(gcm(header), aes, ciphertext);
  } catch {
    throw new Error('Sealed chart authentication failed: incorrect key or corrupted data');
  }
  return decodeChartPack(inflateRaw(new Uint8Array(plaintext)));
}
