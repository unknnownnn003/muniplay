import type { SimulationSnapshot } from '@muniplay/core';

// 0x1c20c38..40: 500, 800, 500 ms. The middle timer runs inside the character clip.
export const SKILL_WAIT = 30;
export const SKILL_APPLY = 48;
export const SKILL_WINDOW = 200;
export const SKILL_GROUP = SKILL_WAIT + SKILL_WINDOW + SKILL_WAIT;
// ReadyGo (dd2f69). A_in has ANIM.86 = 68 despite a scale key at 70.
// d023bc adds 500 ms. d02f16 starts A_out, whose final key is 125.
// The solo captures place the first Playing_01 combo update 3 frames
// before chart zero (median). The audio wait at dd4294 is asynchronous.
export const AVATAR_PLAY_FRAME = -3;
export const READY_OUT_FRAMES = 125 + 1 - AVATAR_PLAY_FRAME;
export const READY_FRAMES = 68 + 30 + READY_OUT_FRAMES;
// GameSetup gates on both the 333 ms timeout and HUD completion (dd3b45).
export const SETUP_WAIT = Math.ceil(333 * 0.06);
export function setupFrames(skillWindow: boolean): number {
  return skillWindow ? Math.max(SETUP_WAIT, SKILL_GROUP) : SETUP_WAIT;
}

// Playing_01 enters state 2 at d02bd1 after the skill group, if present.
// With an empty group the child can enter during the concurrent setup timer.
export function playingHudStartFrame(skillWindow: boolean): number {
  return -READY_FRAMES - (skillWindow ? 0 : SETUP_WAIT);
}

export const SKILL_IN_FRAME = -READY_FRAMES - SKILL_GROUP + SKILL_WAIT;
export const AWARD_DELAY = 2;
// d0341d starts the solo timer. d0259d/d02685 request the 20-frame exit.
export const INTERRUPT_OUT_FRAME = 3 * 60;
export const INTERRUPT_END_FRAME = INTERRUPT_OUT_FRAME + 20;

/** First A_game_success / failed update relative to the terminal judgement. */
export function gaugeDelay(s: SimulationSnapshot, awardFrames?: number): number {
  if (s.skillFailed) return 0;
  const award = s.lamp === 'FC' ? 205 : s.lamp === 'AJ' || s.lamp === 'AJC' ? 207 : 0;
  // Both paths enter PlayFinish. Without an award, d033a2 schedules
  // state 15 directly. The next update starts the 2000 ms wait (d0343b).
  return AWARD_DELAY + 120 + (award ? (awardFrames ?? award) : 0);
}

/** Earliest solo result transition, relative to the terminal judgement. */
export function resultDelay(s: SimulationSnapshot): number {
  if (s.skillFailed) return INTERRUPT_END_FRAME;
  return gaugeDelay(s) + (s.afterSkillCount ? SKILL_GROUP : s.cleared ? 70 : 40);
}
