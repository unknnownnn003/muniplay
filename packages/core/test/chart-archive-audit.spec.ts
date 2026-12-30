import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { onTestFinished, test } from 'vitest';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const cli = fileURLToPath(new URL('../../../scripts/verify-chart-archive.mjs', import.meta.url));

function audit(rows) {
  const dir = mkdtempSync(join(tmpdir(), 'muniplay-chart-audit-'));
  onTestFinished(() => rmSync(dir, { recursive: true }));
  const input = join(dir, 'archive.sqlite');
  const db = new DatabaseSync(input);
  try {
    db.exec('CREATE TABLE blob(sha, size, z); CREATE TABLE file(ver, path, sha);');
    if (rows) {
      const chart = Buffer.from(rows.join('\n'));
      db.prepare('INSERT INTO blob VALUES (?, ?, ?)').run('synthetic', chart.length, deflateSync(chart));
      db.prepare('INSERT INTO file VALUES (?, ?, ?)').run('1.01', 'synthetic.c2s', 'synthetic');
    }
  } finally {
    db.close();
  }
  const out = join(dir, 'report.json');
  const result = spawnSync(process.execPath, [cli, '--db', input, '--jobs', '1', '--out', out], {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  assert.ifError(result.error);
  const { summary, details } = JSON.parse(readFileSync(out, 'utf8'));
  return { status: result.status, counts: summary.unique, detail: details[0] };
}

test('accepts a short EX slide with the correct autoplay total', () => {
  const { status, counts } = audit(['SXD\t0\t0\t1\t3\t48\t4', 'T_JUDGE_ALL\t2']);
  assert.equal(status, 0);
  assert.equal(counts.success, 1);
  assert.equal(counts.autoplayed, 1);
});

test('fails when scored autoplay events differ from the footer', () => {
  const { status, counts, detail } = audit(['TAP\t0\t0\t0\t3', 'T_JUDGE_ALL\t2']);
  assert.equal(status, 1);
  assert.equal(counts.failure, 1);
  assert.deepEqual(detail.issues, [{ code: 'autoplay-judge-total', expected: 2, actual: 1 }]);
});

for (const [row, footer, code] of [
  ['TAP\t0\t0\t0\t3', 'T_PROG_00\t0', 'missing-judge-total'],
  ['AIR\t0\t0\t0\t3\tTAP', 'T_JUDGE_ALL\t1', 'no-simulatable-notes'],
]) {
  test(`leaves a chart unverified: ${code}`, () => {
    const { status, counts, detail } = audit([row, footer]);
    assert.equal(status, 1);
    assert.equal(counts.failure, 0);
    assert.equal(counts.unverified, 1);
    assert.ok(detail.issues.some(issue => issue.code === code));
  });
}

test('fails an empty audit and reports duplicate singleton footer line numbers', () => {
  assert.equal(audit(t).status, 1);
  const { status, detail } = audit(['TAP\t0\t0\t0\t3', 'T_JUDGE_ALL\t2', 'T_JUDGE_ALL\t1']);
  assert.equal(status, 1);
  assert.deepEqual(detail.issues, [{ code: 'duplicate-footer', tag: 'T_JUDGE_ALL', firstLine: 2, line: 3 }]);
});

test('rejects a blank end-width field and reports explicitly clamped widths', () => {
  const blank = audit(['SXC\t0\t0\t1\t3\t48\t4\t ', 'T_JUDGE_ALL\t2']);
  assert.equal(blank.status, 1);
  assert.deepEqual(blank.detail.issues, [{ code: 'invalid-field', line: 1, tag: 'SXC', field: 7 }]);
  const clamped = audit(['TAP\t0\t0\t0\t17', 'T_JUDGE_ALL\t1']);
  assert.equal(clamped.status, 0);
  assert.deepEqual(clamped.detail.issues, [{ code: 'width-out-of-range', line: 1, tag: 'TAP', field: 4, value: 17 }]);
});

test('classifies an older footer pointing to an earlier judgement', () => {
  const { status, detail } = audit([
    'TAP\t0\t48\t0\t3', 'TAP\t0\t96\t0\t3',
    'T_FINAL_RES\t48', 'T_FINAL_MSEC\t250', 'T_JUDGE_ALL\t2',
  ]);
  assert.equal(status, 0);
  assert.deepEqual(detail.mismatches, []);
  assert.deepEqual(detail.issues.map(issue => [issue.code, issue.tag]), [
    ['legacy-final-timestamp', 'T_FINAL_RES'],
    ['legacy-final-timestamp', 'T_FINAL_MSEC'],
  ]);
});

test('reports a duration that agrees with x87 timing separately', () => {
  const { status, detail } = audit([
    'BPM\t0\t0\t128', 'HLD\t0\t0\t1\t3\t384', 'T_LEN_HLD\t1875', 'T_JUDGE_ALL\t9',
  ]);
  assert.equal(status, 0);
  assert.deepEqual(detail.mismatches, []);
  assert.deepEqual(detail.issues, [
    { code: 'x87-duration-ms', tag: 'T_LEN_HLD', expected: 1875, actual: 1874, x87: 1875 },
  ]);
});
