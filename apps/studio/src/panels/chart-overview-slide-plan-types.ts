import type { SlideRoute, SlideRows, SlideVerdict } from '@muniplay/core';

export interface SlidePlanStep {
  kind: 'hold' | 'slide' | 'lift';
  fromMs: number;
  toMs: number;
  fromLane: number;
  fromWidth: number;
  toLane: number;
  toWidth: number;
  rows: SlideRows;
}

export interface SlidePlan {
  status: 'ready' | 'partial' | 'impossible' | 'unresolved';
  route: SlideRoute;
  verdict: SlideVerdict | null;
  spare: readonly { left: number; right: number }[];
  steps: readonly SlidePlanStep[];
  distance: number;
  tight: boolean;
}
