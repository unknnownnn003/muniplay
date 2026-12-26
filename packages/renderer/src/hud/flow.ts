import type { SimulationSnapshot } from '@muniplay/core';

// 0x1c20c38..40: 500, 800, 500 ms. The middle timer runs inside the character clip.
export const SKILL_WAIT = 30;
export const SKILL_APPLY = 48;
export const SKILL_WINDOW = 200;
export const SKILL_GROUP = SKILL_WAIT + SKILL_WINDOW + SKILL_WAIT;
export const READY_FRAMES = 225;
export const SKILL_IN_FRAME = -READY_FRAMES - SKILL_GROUP + SKILL_WAIT;
export const AWARD_DELAY = 2;

/** First A_game_success / failed update relative to the terminal judgement. */
export function gaugeDelay(s: SimulationSnapshot, awardFrames?: number): number {
  if (s.skillFailed) return 0;
  const award = s.lamp === 'FC' ? 205 : s.lamp === 'AJ' || s.lamp === 'AJC' ? 207 : 0;
  return 120 + (award ? AWARD_DELAY + (awardFrames ?? award) : 0);
}

/** Earliest solo result transition, relative to the terminal judgement. */
export function resultDelay(s: SimulationSnapshot): number {
  if (s.skillFailed) return 180;
  return gaugeDelay(s) + (s.afterSkillCount ? SKILL_GROUP : s.cleared ? 70 : 40);
}
