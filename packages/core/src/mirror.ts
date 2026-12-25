import { SPACE } from './constants.js';
import type {
  AirDirection,
  ChartData,
  ExTapDirection,
  JudgeTick,
  NoteData,
  SlideArea,
} from './types.js';

export function mirrorLane(lane: number, width: number): number {
  return SPACE.LANE_COUNT - lane - width;
}

export function mirrorAirDirection(dir?: AirDirection): AirDirection | undefined {
  switch (dir) {
    case 'AUR':
      return 'AUL';
    case 'AUL':
      return 'AUR';
    case 'ADR':
      return 'ADL';
    case 'ADL':
      return 'ADR';
    default:
      return dir;
  }
}

export function mirrorExTapDirection(dir?: ExTapDirection): ExTapDirection | undefined {
  switch (dir) {
    case 'RC':
      return 'LC';
    case 'LC':
      return 'RC';
    case 'RS':
      return 'LS';
    case 'LS':
      return 'RS';
    default:
      return dir;
  }
}

export function mirrorFlickDirection(dir?: 'L' | 'R'): 'L' | 'R' | undefined {
  if (dir === 'L') return 'R';
  if (dir === 'R') return 'L';
  return dir;
}

/**
 * Lossless horizontal mirror involution on a parsed ChartData:
 * - `lane' = 16 - lane - width` on all notes, slideNodes, airSlideNodes, airCrushNodes,
 *   judgeTicks, and `SLA` areas.
 * - `AUR <-> AUL`, `ADR <-> ADL`.
 * - `ExTap`: `RC <-> LC`, `RS <-> LS`.
 * - `Flick`: `L <-> R`.
 * Applying `transformChartMirror(transformChartMirror(chart))` restores the original chart identically.
 */
export function transformChartMirror(chart: ChartData): ChartData {
  const mirroredAreas: SlideArea[] = chart.slideAreas.map((area) => ({
    ...area,
    lane: mirrorLane(area.lane, area.width),
  }));

  const mirroredNotes: NoteData[] = chart.notes.map((note) => {
    const out: NoteData = {
      ...note,
      lane: mirrorLane(note.lane, note.width),
      endLane: mirrorLane(note.endLane, note.endWidth),
      exDirection: mirrorExTapDirection(note.exDirection),
      flickDirection: mirrorFlickDirection(note.flickDirection),
      airDirection: mirrorAirDirection(note.airDirection),
    };

    if (note.slideNodes) {
      out.slideNodes = note.slideNodes.map((sn) => ({
        ...sn,
        lane: mirrorLane(sn.lane, sn.width),
      }));
    }
    if (note.airHoldNodes) {
      out.airHoldNodes = note.airHoldNodes.map((ah) => ({ ...ah }));
    }
    if (note.airSlideNodes) {
      out.airSlideNodes = note.airSlideNodes.map((as) => ({
        ...as,
        lane: mirrorLane(as.lane, as.width),
      }));
    }
    if (note.airCrushNodes) {
      out.airCrushNodes = note.airCrushNodes.map((ac) => ({
        ...ac,
        lane: mirrorLane(ac.lane, ac.width),
      }));
    }
    if (note.airCrushTicks) {
      out.airCrushTicks = note.airCrushTicks.slice();
    }
    return out;
  });

  const mirroredTicks: JudgeTick[] = chart.judgeTicks.map((t) => ({
    ...t,
    lane: mirrorLane(t.lane, t.width),
    airDirection: mirrorAirDirection(t.airDirection),
    exDirection: mirrorExTapDirection(t.exDirection),
  }));

  return {
    ...chart,
    slideAreas: mirroredAreas,
    notes: mirroredNotes,
    judgeTicks: mirroredTicks,
  };
}
