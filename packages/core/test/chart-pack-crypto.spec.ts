import { createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { deriveChartKey, encodeChartPack, openChart, parseC2s, sealChart } from '@muniplay/core';
import { handleKeyRequest } from '../../../scripts/chart-kit/key-endpoint.mjs';

const chart = parseC2s('BPM\t0\t0\t135.5\nTAP\t1\t13\t0\t5');
const display = encodeChartPack(chart);
const compressed = deflateRawSync(display, { level: 9 });
const request = (query: string, method = 'GET') => new Request(`https://test.invalid/key?${query}`, { method });

describe('sealed chart format', () => {
  it('interoperates with Node crypto and deterministically separates payloads and identities', async () => {
    const master = randomBytes(32);
    const key = await deriveChartKey(master, 'chart/あ', 'rev.1');
    const expected = hkdfSync(
      'sha256', master, 'muniplay-chart-key-v1', JSON.stringify(['chart/あ', 'rev.1']), 32,
    );
    expect(Buffer.from(key)).toEqual(Buffer.from(expected));
    expect(await deriveChartKey(master, 'chart/あ', 'rev.2')).not.toEqual(key);
    expect(await deriveChartKey(master, 'chart', 'あ/rev.1')).not.toEqual(key);

    const sealed = await sealChart(compressed, key);
    expect(await sealChart(compressed, key)).toEqual(sealed);
    const changed = parseC2s('BPM\t0\t0\t135.5\nTAP\t1\t14\t0\t5');
    const changedSeal = await sealChart(deflateRawSync(encodeChartPack(changed), { level: 9 }), key);
    expect(changedSeal.subarray(5, 37)).not.toEqual(sealed.subarray(5, 37));
    const storedSeal = await sealChart(deflateRawSync(display, { level: 0 }), key);
    expect(storedSeal.subarray(5, 37)).not.toEqual(sealed.subarray(5, 37));
    expect(await openChart(storedSeal, key)).toStrictEqual(await openChart(sealed, key));

    const header = sealed.subarray(0, 37);
    expect(header[4]).toBe(2);
    const salt = header.subarray(5);
    expect(Buffer.from(salt)).toEqual(createHmac('sha256', key).update(compressed).digest());
    const aes = hkdfSync('sha256', key, salt, 'muniplay-chart-aes-key-v2', 32);
    const buffer = Buffer.from(sealed);
    const decipher = createDecipheriv('aes-256-gcm', Buffer.from(aes), Buffer.alloc(12));
    decipher.setAAD(header);
    decipher.setAuthTag(buffer.subarray(-16));
    const plaintext = Buffer.concat([decipher.update(buffer.subarray(37, -16)), decipher.final()]);
    expect(plaintext).toEqual(compressed);
    expect(inflateRawSync(plaintext)).toEqual(Buffer.from(display));
    expect((await openChart(sealed, key)).judgeTicks).toStrictEqual(chart.judgeTicks);
  });

  it('rejects missing or incorrect keys and altered sealed data', async () => {
    const key = randomBytes(32);
    const sealed = await sealChart(compressed, key);
    await expect(openChart(sealed, undefined as unknown as Uint8Array)).rejects.toThrow(/32 bytes/);
    await expect(openChart(sealed, randomBytes(32))).rejects.toThrow(/authentication failed/i);
    for (const offset of [5, 37, sealed.length - 1]) {
      const tampered = sealed.slice();
      tampered[offset] ^= 1;
      await expect(openChart(tampered, key)).rejects.toThrow(/authentication failed/i);
    }
    const version = sealed.slice();
    version[4] = 1;
    await expect(openChart(version, key)).rejects.toThrow(/unsupported sealed chart version/i);
    await expect(openChart(sealed.subarray(0, 16), key)).rejects.toThrow(/truncated/);
    await expect(openChart(await sealChart(Uint8Array.of(7), key), key)).rejects.toThrow(/Invalid raw deflate/);
  });
});

describe('chart kit key endpoint', () => {
  it('returns a usable revision key only after authorization', async () => {
    const masterKey = randomBytes(32);
    const authorize = vi.fn(() => true);
    const input = request('id=sample&revision=one');
    const response = await handleKeyRequest(input, { masterKey, authorize });
    expect(authorize).toHaveBeenCalledWith({ request: input, id: 'sample', revision: 'one' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    const { key } = await response.json();
    const sealed = await sealChart(compressed, await deriveChartKey(masterKey, 'sample', 'one'));
    expect((await openChart(sealed, Buffer.from(key, 'base64url'))).judgeTicks).toStrictEqual(chart.judgeTicks);
  });

  it('validates the request and preserves authorization and rate-limit responses', async () => {
    const masterKey = randomBytes(32);
    const authorize = vi.fn(() => false);
    const options = { masterKey, authorize };
    for (const invalid of ['id=sample', 'id=a&id=b&revision=one', 'id=%00&revision=one', 'id=a&revision=']) {
      const response = await handleKeyRequest(request(invalid), options);
      expect(response.status).toBe(400);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
    }
    const post = await handleKeyRequest(request('id=sample&revision=one', 'POST'), options);
    expect(post.status).toBe(405);
    expect(post.headers.get('Allow')).toBe('GET');
    expect(authorize).not.toHaveBeenCalled();
    const denied = await handleKeyRequest(request('id=sample&revision=one'), options);
    expect(denied.status).toBe(403);
    const limited = await handleKeyRequest(request('id=sample&revision=one'), {
      masterKey,
      authorize: () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }),
    });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('Retry-After')).toBe('60');
    expect(limited.headers.get('Cache-Control')).toBe('no-store');
  });
});
