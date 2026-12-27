import type { SusAirDownDirMode } from '../options.js';
import type { ChartData, ChartFormat } from '../types.js';
import { type C2sParseOptions, parseC2s } from './c2s.js';
import { type SusParseOptions, parseSus } from './sus.js';
import { type UgcParseOptions, parseUgc } from './ugc.js';

export * from './c2s-time.js';
export * from './c2s.js';
export * from './music-xml.js';
export * from './sus.js';
export * from './ugc.js';

export type DetectedChartFormat = ChartFormat | 'unknown';

export interface ParseChartOptions extends C2sParseOptions, SusParseOptions, UgcParseOptions {
  filename?: string;
  format?: ChartFormat;
  susAirDownDirMode?: SusAirDownDirMode;
}

/**
 * Detects CHUNITHM chart format (`.c2s`, `.sus`, `.ugc`) from filename extension
 * and/or content header heuristics.
 */
export function detectChartFormat(text: string, filename?: string): DetectedChartFormat {
  if (filename) {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.c2s')) return 'c2s';
    if (lower.endsWith('.sus')) return 'sus';
    if (lower.endsWith('.ugc')) return 'ugc';
  }

  const sample = text.slice(0, 4096);
  const lines = sample.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (
      /^VERSION\t/.test(line) ||
      /^BPM_DEF\t/.test(line) ||
      /^MET_DEF\t/.test(line) ||
      /^RESOLUTION\t/.test(line) ||
      /^(TAP|CHR|HLD|SLD|FLK|MNE)\t\d+\t\d+\t/.test(line)
    ) {
      return 'c2s';
    }

    if (/^@(VER|TICKS|BPM|BEAT|TITLE|USETIL|MAINTIL)\b/i.test(line)) {
      return 'ugc';
    }

    if (
      /^#(TITLE|ARTIST|DESIGNER|BPM[0-9A-Za-z]{2}|TIL[0-9A-Za-z]{2}|REQUEST|WAVE|PLAYLEVEL|\d{3}[0-9A-Za-z]{2,3}:)/i.test(
        line,
      )
    ) {
      return 'sus';
    }
  }

  return 'unknown';
}

/**
 * Official files are named `<musicId>_<slot>.c2s` and their own DIFFICULT header is always 00.
 * A header that names a difficulty wins.
 */
function difficultyFromFilename(filename: string | undefined, text: string): number | undefined {
  if (/^DIFFICULT\t0*[1-9]/m.test(text)) return undefined;
  const slot = /(?:^|[\\/])\d{4}_0([0-5])\.c2s$/i.exec(filename?.split(/[?#]/, 1)[0] ?? '');
  return slot ? Number(slot[1]) : undefined;
}

/**
 * Auto-detects format and parses `.c2s`, `.sus`, or `.ugc` into canonical `ChartData`.
 */
export function detectAndParseChart(text: string, options?: ParseChartOptions): ChartData {
  const fmt = options?.format ?? detectChartFormat(text, options?.filename);
  switch (fmt) {
    case 'c2s':
      return parseC2s(text, { ...options, difficulty: options?.difficulty ?? difficultyFromFilename(options?.filename, text) });
    case 'sus':
      return parseSus(text, options);
    case 'ugc':
      return parseUgc(text, options);
    default:
      throw new Error(
        `Unable to detect chart format${options?.filename ? ` for "${options.filename}"` : ''}.`,
      );
  }
}
