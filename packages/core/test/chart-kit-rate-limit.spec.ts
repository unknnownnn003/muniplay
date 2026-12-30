import { expect, it } from 'vitest';
import { createRateLimiter } from '../../../scripts/chart-kit/key-endpoint.mjs';

it('applies the default minute and day limits independently to each client', () => {
  let time = 0;
  const attempt = createRateLimiter({ now: () => time });
  for (let i = 0; i < 120; i++) expect(attempt('one')).toBe(0);
  expect(attempt('one')).toBe(60);
  expect(attempt('two')).toBe(0);
  time = 59_999;
  expect(attempt('one')).toBe(1);
  for (let minute = 1; minute <= 16; minute++) {
    time = minute * 60_000;
    for (let i = 0; i < (minute === 16 ? 80 : 120); i++) expect(attempt('one')).toBe(0);
  }
  time = 17 * 60_000;
  expect(attempt('one')).toBe(85_380);
  expect(attempt('two')).toBe(0);
  time = 86_400_000;
  expect(attempt('one')).toBe(0);
});

it('waits for every blocked window', () => {
  let time = 1_500;
  const attempt = createRateLimiter({
    windows: [{ limit: 1, durationMs: 2_000 }, { limit: 2, durationMs: 10_000 }],
    now: () => time,
  });
  expect(attempt('one')).toBe(0);
  expect(attempt('one')).toBe(1);
  time = 2_000;
  expect(attempt('one')).toBe(0);
  expect(attempt('one')).toBe(8);
  time = 10_000;
  expect(attempt('one')).toBe(0);
});

it('admits new clients at capacity and keeps the busy ones', () => {
  const attempt = createRateLimiter({ windows: [{ limit: 1, durationMs: 1_000 }], now: () => 0, maxClients: 2 });
  expect(attempt('busy')).toBe(0);
  expect(attempt('quiet')).toBe(0);
  expect(attempt('busy')).toBe(1);
  expect(attempt('new')).toBe(0);
  expect(attempt('busy')).toBe(1);
  expect(attempt('quiet')).toBe(0);
});
