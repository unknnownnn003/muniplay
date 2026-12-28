import { DEFAULT_PLAY_OPTIONS, JUDGE_RANGE_BOUNDS, JudgeRangeKind, SPACE, formatNoteFraction, noteFraction } from '@muniplay/core';
import type { chartOverviewText } from '../i18n/index.js';
import { appendAppearance } from './chart-overview-appearance.js';
import { gradeInk, GRADE_LABELS, GRADES } from './chart-overview-draw.js';
import { detailDiagram } from './chart-overview-detail-diagram.js';
import { atMeasureEnd, atTick, firstIndex, type OverviewModel, type OverviewMark } from './chart-overview-model.js';
import { formatOverviewFraction } from './chart-overview-rhythm.js';
import { markColor } from './chart-overview-sprites.js';

type OverviewCopy = ReturnType<typeof chartOverviewText>;

function node<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (className) element.className = className;
  return element;
}

const compact = (value: number, decimals = 2) => String(+value.toFixed(decimals));
const signedMs = (value: number, magnitude: string) => magnitude === '0' ? '0' : `${value < 0 ? '−' : '+'}${magnitude}`;

function detailLanes(): HTMLElement {
  const wrapper = node('span', 'overview-detail-lanes');
  const track = node('span', 'overview-detail-track');
  track.setAttribute('aria-hidden', 'true');
  track.append(document.createElement('b'));
  for (let i = 0; i < SPACE.LANE_COUNT; i++) track.append(document.createElement('i'));
  wrapper.append(track, document.createTextNode(''));
  return wrapper;
}

function updateDetailLanes(wrapper: HTMLElement, lane: number, width: number, copy: OverviewCopy, showWidth: boolean): void {
  const fill = wrapper.querySelector('b')!;
  fill.style.left = `${lane / SPACE.LANE_COUNT * 100}%`;
  fill.style.width = `${width / SPACE.LANE_COUNT * 100}%`;
  const label = describeLanes(lane, width, copy);
  wrapper.lastChild!.textContent = showWidth ? `${label} · ${copy.laneWidth.replace('{width}', displayNumber(width))}` : label;
}

function describeLanes(lane: number, width: number, copy: OverviewCopy): string {
  const first = Math.floor(lane + 1e-6) + 1;
  const last = Math.ceil(lane + width - 1e-6);
  return first === last
    ? copy.laneSingle.replace('{lanes}', String(first))
    : copy.laneSpan.replace('{lanes}', `${first}–${last}`);
}

function displayNumber(value: number): string {
  const rounded = compact(value);
  return Math.abs(+rounded - value) > 1e-6 ? `≈${rounded}` : rounded;
}

function detailFraction(units: number, resolution: number) {
  const fraction = noteFraction(units, resolution);
  if (!fraction.approximate || Math.abs(units - Math.round(units)) > 1e-6) return fraction;
  let a = Math.round(units);
  let b = resolution;
  while (b) {
    const remainder = a % b;
    a = b;
    b = remainder;
  }
  return { numerator: Math.round(units) / a, denominator: resolution / a, approximate: false };
}

function detailDuration(model: OverviewModel, start: number, end: number, copy: OverviewCopy): string {
  const { measures } = model.source;
  const { resolution } = model.chart.header;
  let units = 0;
  let denominator = 4;
  for (let i = firstIndex(measures, start, atMeasureEnd); i < measures.length && measures[i].startTick < end; i++) {
    const bar = measures[i];
    units += Math.max(0, Math.min(end, bar.endTick) - Math.max(start, bar.startTick)) * bar.denominator;
    denominator = bar.denominator;
  }
  const beats = units / resolution;
  const nearest = Math.round(beats);
  const error = Math.abs(beats - nearest);
  const aroundBeat = nearest > 0 && error > 1e-6 && error <= Math.min(2 * denominator / resolution, 1 / 32) + 1e-6;
  const fraction = detailFraction(units, resolution);
  const whole = Math.floor(fraction.numerator / fraction.denominator);
  const remainder = fraction.numerator % fraction.denominator;
  const decimal = fraction.numerator / fraction.denominator;
  const value = aroundBeat ? String(nearest) : +decimal.toFixed(2) === decimal ? String(decimal)
    : whole ? copy.mixedBeats.replace('{whole}', String(whole)).replace('{part}', `${remainder}/${fraction.denominator}`)
    : `${remainder}/${fraction.denominator}`;
  const length = (value === '1' ? copy.beatLength : copy.beatLengthPlural).replace('{beats}', value);
  return aroundBeat || fraction.approximate ? copy.detailApproximate.replace('{value}', length) : length;
}

const SPACING_DENOMINATORS = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64, 96, 128];

function gapFraction(gap: number, resolution: number) {
  for (const denominator of SPACING_DENOMINATORS) {
    const numerator = Math.round(gap * denominator / resolution);
    const error = Math.abs(gap - numerator * resolution / denominator);
    if (numerator > 0 && error <= Math.min(2, gap / 16)) {
      return { numerator, denominator, approximate: error > 1e-6 };
    }
  }
  return detailFraction(gap, resolution);
}

function detailSpacing(long: LongNote, resolution: number, copy: OverviewCopy, crush: boolean): string {
  if (long.count < 2) return '';
  const min = gapFraction(long.minGap, resolution);
  const max = gapFraction(long.maxGap, resolution);
  if (min.numerator === max.numerator && min.denominator === max.denominator) {
    return (crush ? copy.detailCrushGap : copy.longTickGap)
      .replace('{gap}', `${min.numerator}/${min.denominator}`);
  }
  return (crush ? copy.detailCrushGapRange : copy.longTickGapRange)
    .replace('{min}', formatNoteFraction(min)).replace('{max}', formatNoteFraction(max));
}

function detailJudgeTable(model: OverviewModel, mark: OverviewMark, copy: OverviewCopy): HTMLElement | undefined {
  const ranges = model.ranges;
  const rows = model.rowsForMark(mark);
  if (!ranges || !rows?.length) return undefined;
  const split = rows.length > 1;
  const table = document.createElement('table');
  table.setAttribute('aria-label', copy.window);
  const header = table.createTHead().insertRow();
  for (const label of [...(split ? [copy.windowLanes] : []), copy.grade, copy.windowTiming]) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    header.append(cell);
  }
  for (const row of rows) {
    const body = table.createTBody();
    const append = (name: string, color: string, early: number | undefined, late: number | undefined) => {
      const tr = body.insertRow();
      const grade = document.createElement('th');
      grade.scope = 'row';
      grade.textContent = name;
      grade.style.color = color;
      tr.append(grade);
      const before = early === undefined ? '—' : compact(Math.abs(early), 1);
      const after = late === undefined ? '—' : compact(Math.abs(late), 1);
      tr.insertCell().textContent = early !== undefined && late !== undefined && early < 0 && late > 0 && before === after
        ? `±${after}`
        : `${early === undefined ? before : signedMs(early, before)} / ${late === undefined ? after : signedMs(late, after)}`;
    };
    const first = row * JUDGE_RANGE_BOUNDS;
    const b = ranges.bounds;
    for (let j = model.showHeaven ? 4 : 3; j >= 0; j--) {
      const early = b[first + j];
      const late = b[first + 9 - j];
      const merged = j === 3 && !model.showHeaven;
      const hasEarly = early < (merged ? late : b[first + j + 1]);
      const hasLate = (merged ? early : b[first + 8 - j]) < late;
      if (hasEarly || hasLate) append(GRADE_LABELS[j], gradeInk(GRADES[j]), hasEarly ? early : undefined, hasLate ? late : undefined);
    }
    if (split && body.rows.length) {
      const cell = document.createElement('th');
      cell.scope = 'rowgroup';
      cell.rowSpan = body.rows.length;
      const span = detailLanes();
      updateDetailLanes(span, ranges.lane[row], ranges.width[row], copy, false);
      cell.append(span);
      body.rows[0].prepend(cell);
    }
  }
  return table;
}


const atTickIndex = (mark: OverviewMark) => mark.tickIndex;

function directionText(direction: OverviewMark['direction'], copy: OverviewCopy): string {
  switch (direction) {
    case 'ADL': return copy.AIR_DOWN_LEFT;
    case 'ADR': return copy.AIR_DOWN_RIGHT;
    case 'AUL': return copy.AIR_UP_LEFT;
    case 'AUR': return copy.AIR_UP_RIGHT;
    case 'ADW': return copy.AIR_DOWN;
    default: return copy.AIR_UP;
  }
}

type LongNote = NonNullable<OverviewMark['longJudgements']>;

function measureAt(model: OverviewModel, tick: number) {
  const bars = model.source.measures;
  return bars[Math.min(firstIndex(bars, tick + 1e-7, atMeasureEnd), bars.length - 1)];
}

function describePosition(model: OverviewModel, at: number, copy: OverviewCopy,
  long?: LongNote, loose = false, part?: 'bar' | 'beat'): string {
  const { resolution } = model.chart.header;
  let bar = measureAt(model, at);
  let offset = Math.max(0, at - bar.startTick);
  let nearby = false;
  if (long && !loose) {
    const beatTicks = resolution / bar.denominator;
    const snapped = Math.min(bar.endTick, bar.startTick + Math.round(offset / beatTicks) * beatTicks);
    const error = Math.abs(snapped - at);
    if (long.endTick - long.startTick > beatTicks / 8 && error > 1e-6 && error <= Math.min(2, beatTicks / 32) + 1e-6) {
      nearby = true;
      bar = measureAt(model, snapped);
      offset = Math.max(0, snapped - bar.startTick);
    }
  }
  const units = offset * bar.denominator;
  const beat = long ? detailFraction(units, resolution) : noteFraction(offset, resolution / bar.denominator);
  const approximatePointer = loose && beat.approximate;
  const whole = approximatePointer ? Math.floor(units / resolution) : Math.floor(beat.numerator / beat.denominator);
  const remainder = approximatePointer ? 0 : beat.numerator % beat.denominator;
  const location = (part ? copy.position.split(' · ')[part === 'bar' ? 0 : 1] : copy.position).replace('{bar}', String(bar.number)).replace('{beat}', String(whole + 1));
  if (part === 'bar') return location;
  const fraction = remainder ? `${beat.approximate ? '≈' : ''}${remainder}/${beat.denominator}` : '';
  const display = location + (fraction ? copy.beatOffset.replace('{fraction}', fraction) : '');
  return nearby ? copy.detailApproximate.replace('{value}', display) : display;
}

function neighbors(model: OverviewModel, at: number, copy: OverviewCopy): HTMLElement {
  const gaps = node('dl', 'overview-detail-gaps');
  gaps.title = copy.neighborHint;
  const { previous, next } = model.rhythm.fractionsAt(model.axis.toPosition(at));
  for (const [label, arrow, gap] of [
    [copy.previousNote, '↓', previous],
    [copy.nextNote, '↑', next],
  ] as const) {
    const item = node('div');
    const key = node('dt');
    const indicator = node('span');
    indicator.setAttribute('aria-hidden', 'true');
    indicator.textContent = arrow;
    key.append(indicator, label);
    const value = node('dd');
    value.textContent = gap ? formatOverviewFraction(gap) : copy.noNeighbor;
    item.append(key, value);
    gaps.append(item);
  }
  return gaps;
}

function detailLine(parent: HTMLElement, text: string, className?: string): void {
  const line = node('div', className);
  line.textContent = text;
  parent.append(line);
}

function describeRoute(long: LongNote, kind: OverviewMark['kind'], copy: OverviewCopy) {
  const air = kind === 'AIR_SLIDE' ? long.note.airSlideNodes : undefined;
  const points = air ?? (kind === 'SLIDE' ? long.note.slideNodes : undefined);
  if (!points?.length) return undefined;
  const head = points[0];
  const tail = points[points.length - 1];
  let minWidth = head.width;
  let maxWidth = head.width;
  let minHeight = air?.[0].height ?? 0;
  let maxHeight = minHeight;
  let previousCenter = head.lane + head.width / 2;
  let minCenter = previousCenter;
  let maxCenter = previousCenter;
  let previousSide = 0;
  let turns = 0;
  for (let i = 1; i < points.length; i++) {
    const point = points[i];
    const center = point.lane + point.width / 2;
    const side = Math.abs(center - previousCenter) < 1e-6 ? 0 : Math.sign(center - previousCenter);
    if (side && previousSide && side !== previousSide) turns++;
    if (side) previousSide = side;
    previousCenter = center;
    minCenter = Math.min(minCenter, center);
    maxCenter = Math.max(maxCenter, center);
    minWidth = Math.min(minWidth, point.width);
    maxWidth = Math.max(maxWidth, point.width);
    if (air) {
      minHeight = Math.min(minHeight, air[i].height);
      maxHeight = Math.max(maxHeight, air[i].height);
    }
  }
  const span = compact(maxCenter - minCenter, 1);
  const start = describeLanes(head.lane, head.width, copy);
  const end = describeLanes(tail.lane, tail.width, copy);
  const lanePath = start === end ? start : `${start} → ${end}`;
  const width = minWidth === maxWidth ? '' : head.width === tail.width ? `${compact(minWidth)}–${compact(maxWidth)}`
    : `${compact(head.width)} → ${compact(tail.width)}`;
  const widthRange = head.width !== tail.width && (minWidth < Math.min(head.width, tail.width) || maxWidth > Math.max(head.width, tail.width))
    ? copy.laneWidth.replace('{width}', `${compact(minWidth)}–${compact(maxWidth)}`) : '';
  const movement = [
    turns ? copy.detailTurns.replace('{count}', String(turns)) : '',
    span !== '0' ? copy.detailSweep.replace('{width}', span) : '',
  ].filter(Boolean).join(' · ');
  const destination = air?.[air.length - 1].height ?? 0;
  const origin = air?.[0].height ?? 0;
  const height = !air || minHeight === maxHeight ? '' : origin === destination ? `${compact(minHeight)}–${compact(maxHeight)}`
    : `${compact(origin)} → ${compact(destination)}`;
  const heightRange = height && origin !== destination && (minHeight < Math.min(origin, destination) || maxHeight > Math.max(origin, destination))
    ? copy.detailAirHeight.replace('{height}', `${compact(minHeight)}–${compact(maxHeight)}`) : '';
  return { lanePath, width: width ? copy.laneWidth.replace('{width}', width) : '', widthRange, movement,
    height: height ? copy.detailAirHeight.replace('{height}', height) : '', heightRange };
}

function detailLong(model: OverviewModel, mark: OverviewMark, long: LongNote, copy: OverviewCopy) {
  const summary = node('div', 'overview-detail-long');
  const ground = mark.kind === 'HOLD' || mark.kind === 'SLIDE' || mark.longHead;
  const kind = ground ? long.note.kind : mark.kind;
  const crush = kind === 'AIR_CRUSH';
  const air = !ground && !crush;
  const route = describeRoute(long, kind, copy);
  if (route) summary.classList.add('overview-detail-long-route');
  const diagram = detailDiagram(model, long, kind, copy);
  const facts = node('div', 'overview-detail-facts');
  const row = (text: string, className?: string, hint = text) => {
    const line = node('div', className);
    line.textContent = text;
    line.title = hint;
    facts.append(line);
    return line;
  };
  const actionCount = air ? long.scored.filter(point => model.chart.judgeTicks[point.tickIndex].category === 'AIR_ACTION').length : crush ? long.count : 0;
  const actions = actionCount === 1 ? copy.detailActionOnce : actionCount ? copy.detailActionCount.replace('{count}', String(actionCount)) : copy.detailNoActions;
  const count = long.onlyStart && !crush ? copy.longOnlyStart
    : long.count === 1 ? copy.longTickOnce : copy.longTickCount.replace('{count}', long.text);
  const seconds = compact((model.axis.toMs(long.endPosition) - model.axis.toMs(long.startPosition)) / 1000, 2);
  const time = copy.detailSeconds.replace('{seconds}', seconds === '0' && long.endTick > long.startTick ? '<0.01' : seconds);
  const length = air ? copy.detailAirTime.replace('{time}', time)
    : copy.longLength.replace('{duration}', detailDuration(model, long.startTick, long.endTick, copy));
  const primary = row(length, 'overview-detail-primary', `${length} · ${air || crush ? actions : count}`);
  const total = node('span', actionCount ? 'overview-detail-action-count' : undefined);
  total.textContent = air || crush ? actions : count;
  primary.append(' · ', total);

  const describeSpan = (part?: 'bar' | 'beat') => [long.startTick, long.endTick]
    .map(tick => describePosition(model, tick, copy, long, false, part));
  const range = row('', 'overview-detail-span', describeSpan().join(' → '));
  const rangeText = node('span');
  const bars = describeSpan('bar');
  rangeText.textContent = (bars[0] === bars[1] ? describeSpan('beat') : bars).join(' → ');
  rangeText.setAttribute('aria-label', range.title);
  range.append(rangeText);
  if (route?.width) {
    const width = node('span');
    width.textContent = route.width;
    width.title = [route.lanePath, route.width, route.widthRange].filter(Boolean).join(' · ');
    range.append(width);
  }

  const spacing = detailSpacing(long, model.chart.header.resolution, copy, crush);
  if (air || spacing) row(air && spacing ? `${count} · ${spacing}` : air ? count : spacing);
  const idle = long.idleTicks > 0 ? detailDuration(model, long.endTick - long.idleTicks, long.endTick, copy) : '';
  if (ground) {
    const attachment = long.note.airType === 8 ? copy.AIR_SLIDE : long.note.airType === 5 ? copy.AIR_HOLD
      : long.note.airType === 3 ? copy.AIR : '';
    const tail = [
      attachment ? copy.detailTail.replace('{note}', attachment) : '',
      idle ? copy.detailRelease.replace('{duration}', idle) : '',
    ].filter(Boolean).join(' · ');
    const description = tail || route?.movement;
    if (description) row(description, undefined, [description, tail ? route?.movement : ''].filter(Boolean).join(' · '));
  } else if (air) {
    const parent = copy.detailParent.replace('{note}', copy[long.note.kind]);
    const end = route?.height || (idle ? copy.longTickIdle.replace('{duration}', idle) : '');
    row(end ? `${parent} · ${end}` : parent, undefined,
      [parent, end, route?.heightRange, directionText(long.scored[0]?.direction, copy)].filter(Boolean).join(' · '));
  }

  summary.append(diagram.root, facts);
  return { summary, move: diagram.move };
}

function detailMine(model: OverviewModel, mark: OverviewMark, copy: OverviewCopy): HTMLElement {
  const warning = node('div', 'overview-detail-mine');
  detailLine(warning, copy.detailAvoid, 'overview-detail-primary');
  const ranges = model.ranges;
  const row = model.rowsForMark(mark)?.find(index => ranges?.kind[index] === JudgeRangeKind.MINE);
  if (ranges && row !== undefined) {
    const start = row * JUDGE_RANGE_BOUNDS;
    const target = ranges.targetMs[row] - model.chart.judgeTicks[mark.tickIndex].msec;
    const early = target + ranges.bounds[start];
    const late = target + ranges.bounds[start + 1];
    detailLine(warning, copy.detailDanger
      .replace('{in}', signedMs(early, compact(Math.abs(early), 1)))
      .replace('{out}', signedMs(late, compact(Math.abs(late), 1))));
  }
  return warning;
}

export function overviewDetail(model: OverviewModel, mark: OverviewMark, copy: OverviewCopy,
  options = DEFAULT_PLAY_OPTIONS, arcadeField = false, autoplay = false) {
  const { chart } = model;
  const long = mark.longJudgements;
  const parent = long?.note ?? model.notesById.get(chart.judgeTicks[mark.tickIndex]?.noteId);
  const head = long?.scored[0] ?? mark;
  const combined = head.kind === 'EXTAP' && (parent?.kind === 'HOLD' || parent?.kind === 'SLIDE');
  const title = [copy[head.kind], combined ? copy[parent.kind] : '',
    mark.kind === 'AIR' ? directionText(mark.direction, copy) : ''].filter(Boolean).join(' · ');
  const detail = long ? detailLong(model, mark, long, copy) : undefined;
  const span = detail ? undefined : detailLanes();
  const content: HTMLElement[] = [];
  if (detail) content.push(detail.summary);
  if (span) content.push(span);
  const at = (current: OverviewMark) => chart.judgeTicks[current.tickIndex]?.resTick ?? model.axis.toTick(current.resTick);
  if (!long && mark.kind === 'MINE') content.unshift(detailMine(model, mark, copy));
  else if (!long) {
    if (mark.kind === 'AIR' && parent) {
      const link = node('div');
      link.textContent = copy.detailParent.replace('{note}', copy[parent.kind]);
      content.push(link);
    }
    content.push(neighbors(model, at(mark), copy));
  }

  // A long note keeps one description of how it scrolls in, that of its head, wherever the pointer
  // is on it, and one more for its end when that belongs to another timing group.
  const tail = long?.tail;
  const timeline = (end: OverviewMark) => (chart.judgeTicks[end.tickIndex] ?? end.motionPoint)?.timelineId;
  const split = tail && timeline(tail) !== timeline(head);
  appendAppearance(content, model, head, copy, options, arcadeField, autoplay, split ? copy.longHead : '');
  if (split) appendAppearance(content, model, tail, copy, options, arcadeField, autoplay, copy.longTail);

  const getRole = (current: OverviewMark): string => {
    if (!long) return '';
    const tick = chart.judgeTicks[current.tickIndex];
    if (tick?.category === 'AIR_CRUSH_TICK') return copy.detailCrushPoint
      .replace('{point}', String(firstIndex(long.scored, current.tickIndex, atTickIndex) + 1))
      .replace('{count}', long.text);
    if (tick?.category === 'AIR_ACTION') return current.style === 'tail' ? copy.longAirEnd : copy.longAirAction;
    if (current.style === 'tail') return current.airTail || !tick?.countsInTotal ? copy.longAirTail : copy.longTail;
    if (current.style !== 'checkpoint') return copy.longHead;
    if (tick?.countsInTotal) return copy.longCheckpoint;
    if (current.resTick >= long.endPosition - 1e-6) return copy.longAirTail;
    if (long.idleTicks > 0 && current.resTick > long.scored[long.scored.length - 1].resTick) return copy.longIdleBody;
    return copy.longBody;
  };

  let oldLane = NaN;
  let oldWidth = NaN;
  let oldTick = NaN;
  let oldLoose = false;
  let previousPosition = '';
  const updateLocation = (current: OverviewMark): string => {
    if (span && (oldLane !== current.lane || oldWidth !== current.width)) {
      oldLane = current.lane;
      oldWidth = current.width;
      updateDetailLanes(span, oldLane, oldWidth, copy, true);
    }
    detail?.move(current);
    const tick = at(current);
    const loose = !!long && current.tickIndex < 0 && current.style === 'checkpoint' && current.resTick < long.endPosition - 1e-6;
    if (tick !== oldTick || loose !== oldLoose) {
      oldTick = tick;
      oldLoose = loose;
      previousPosition = describePosition(model, tick, copy, long, loose);
    }
    return previousPosition;
  };

  const bpmFor = (current: OverviewMark): string => {
    const bpms = model.overviewBpms;
    const segment = bpms[Math.max(0, firstIndex(bpms, current.resTick + 1e-7, atTick) - 1)];
    return segment ? `${compact(segment.bpm)} BPM` : '';
  };
  return { title, color: markColor(head), role: getRole(mark), content, updateLocation, getRole, bpmFor,
    windowFor: (current: OverviewMark) => current.kind === 'MINE' ? undefined : detailJudgeTable(model, current, copy) };
}
