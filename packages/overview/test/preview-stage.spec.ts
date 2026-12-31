import { expect, it } from 'vitest';
import { songStage, type Song } from '../../../scripts/chart-kit/sdk/catalog.js';

function song(...versions: string[]): Song {
  return {
    id: '1234', music: '1234', removed: false, title: '', artist: '',
    charts: versions.map((version, i) => ({
      id: '1234_0' + i, level: '1', designer: '', difficulty: i,
      revisions: [{ revision: '1', version, date: null, precision: null, impact: null }],
    })),
  };
}

it('uses the song debut even when a later difficulty is displayed', () => {
  expect(songStage(song('MATE', 'AIR PLUS', 'SUN'), 2)?.id).toBe('000002');
  expect(songStage(song('PLUS'), 3)?.id).toBe('000001');
  expect(songStage(song('PARADISE LOST'), 3)?.id).toBe('000007');
  expect(songStage(song('X-VERSE-X'), 3)?.id).toBe('000011');
  expect(songStage(song('X-VERSE'), 3)?.id).toBe('000011');
  expect(songStage(song('MATE PLUS'), 3)?.id).toBe('000012');
  expect(songStage(song('MATE PLUS'), 5)?.id).toBe('000000');
  expect(songStage(song('Unknown'), 3)).toBeNull();
});
