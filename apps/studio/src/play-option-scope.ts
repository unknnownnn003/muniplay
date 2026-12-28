import type { PlayOptions } from '@muniplay/core';

export function judgementOptions(options: PlayOptions) {
  const { mirror, offsetA, offsetB, judgePreset, applyOffsetA, inputRateHz, trackSkip, trackSkipBestScore } = options;
  return { mirror, offsetA, offsetB, judgePreset, applyOffsetA, inputRateHz, trackSkip, trackSkipBestScore };
}

export function presentationOptions(options: PlayOptions) {
  const { speed, applyDcm, fieldWallLevel, fieldColorLevel, guideLineDivision, judgePosIndex,
    judgeDetail, fastLateMode, judgeDisplayMode, showJusticeHeaven, judgeAppendSe,
    guideSeVolume, tapSeVolume, exTapSeVolume, slideHoldSeVolume, airSeVolume, flickSeVolume,
    skillSeVolume } = options;
  return { speed, applyDcm, fieldWallLevel, fieldColorLevel, guideLineDivision, judgePosIndex,
    judgeDetail, fastLateMode, judgeDisplayMode, showJusticeHeaven, judgeAppendSe,
    guideSeVolume, tapSeVolume, exTapSeVolume, slideHoldSeVolume, airSeVolume, flickSeVolume,
    skillSeVolume };
}

export function judgementChanged(before: PlayOptions, after: PlayOptions): boolean {
  const keys = Object.keys(judgementOptions(before)) as (keyof ReturnType<typeof judgementOptions>)[];
  return keys.some(key => before[key] !== after[key]);
}
