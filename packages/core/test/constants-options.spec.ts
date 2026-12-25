import { describe, expect, it } from 'vitest';
import {
  CAMERA_MOTION_0,
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  FRAME_RATE,
  GUIDE_LINE_DIVISIONS,
  JUDGE_POS_Z_OFFSETS,
  JUDGE_TIMING_PRESETS,
  MS_PER_FRAME,
  PLAY_OPTION_SPEED_TABLE,
  SCORE_RANK_THRESHOLDS,
  SE_VOLUME_CURVE,
  SPACE,
  DEFAULT_PLAY_OPTIONS,
  getResolvedOptionsMetrics,
  normalizePlayOptions,
  resolveSpeedValue,
} from '@muniplay/core';

describe('constants & ground-truth tables', () => {
  it('exposes exact timing, space, and camera constants', () => {
    expect(FRAME_RATE).toBe(60);
    expect(MS_PER_FRAME).toBeCloseTo(1000 / 60, 12);
    expect(SPACE.LANE_COUNT).toBe(16);
    expect(SPACE.LANE_WIDTH).toBe(4.0);
    expect(SPACE.FIELD_X_MIN).toBe(-32.0);
    expect(SPACE.FIELD_X_MAX).toBe(32.0);
    expect(SPACE.AIR_HEIGHT_UNIT).toBe(3.8934998512268066);
    expect(SPACE.AIR_BAR_Y_OFFSET).toBe(0.15);
    expect(SPACE.Z_JUDGE).toBe(-65.0);
    expect(SPACE.VISIBILITY_Z_MIN).toBe(-550.0);
    expect(SPACE.VISIBILITY_Z_MAX).toBe(550.0);
    expect(SPACE.RIBBON_CLIP_Z_MIN).toBe(-600.0);
    expect(SPACE.RIBBON_CLIP_Z_MAX).toBe(50.0);
    expect(SPACE.SCROLL_BASE_FACTOR).toBe(1.5);
    expect(SPACE.SLIDE_GUIDE_HALF_WIDTH).toBe(2.0);
    expect(SPACE.FIELD_WALL_X_MIN).toBe(-36.0);
    expect(SPACE.FIELD_WALL_X_MAX).toBe(36.0);
    expect(SPACE.FIELD_WALL_Y_MIN).toBe(0.0);
    expect(SPACE.FIELD_WALL_Y_MAX).toBe(54.0);
    expect(SPACE.FIELD_WALL_FEATHER).toBe(0.1);

    expect(CAMERA_MOTION_0.eye).toEqual([0, 57, 44]);
    expect(CAMERA_MOTION_0.target).toEqual([0, 3, -146.5]);
    expect(CAMERA_MOTION_0.up).toEqual([0, 1, 0]);
    expect(CAMERA_MOTION_0.fovYDeg).toBe(27.5);
    expect(CAMERA_MOTION_0.aspect).toBeCloseTo(16 / 9, 12);
    expect(CAMERA_MOTION_0.near).toBe(1.0);
    expect(CAMERA_MOTION_0.far).toBe(1500.0);
  });

  it('has exact 62-entry PlayOptionSpeedTable and speed resolver', () => {
    expect(PLAY_OPTION_SPEED_TABLE).toHaveLength(62);
    expect(PLAY_OPTION_SPEED_TABLE[0]).toMatchObject({ display: 1.0, value: 0.8 });
    expect(PLAY_OPTION_SPEED_TABLE[56]).toMatchObject({ display: 15.0, value: 12.0 });
    expect(PLAY_OPTION_SPEED_TABLE[57]).toMatchObject({ display: 16, value: 14.0 });
    expect(PLAY_OPTION_SPEED_TABLE[58]).toMatchObject({ display: 17, value: 16.0 });
    expect(PLAY_OPTION_SPEED_TABLE[59]).toMatchObject({ display: 18, value: 18.0 });
    expect(PLAY_OPTION_SPEED_TABLE[60]).toMatchObject({ display: 19, value: 20.0 });
    expect(PLAY_OPTION_SPEED_TABLE[61]).toMatchObject({ display: 'SONIC', value: 60.0 });

    expect(resolveSpeedValue(6.0)).toBe(4.8);
    expect(resolveSpeedValue(10.25)).toBe(8.2);
    expect(resolveSpeedValue(16)).toBe(14.0);
    expect(resolveSpeedValue(19)).toBe(20.0);
    expect(resolveSpeedValue('SONIC')).toBe(60.0);
  });

  it('has exact FieldWall, FieldColor, GuideLine, JudgePos, ScoreRank, and SE tables', () => {
    expect(FIELD_WALL_Z_TABLE).toEqual([
      -460.0, -437.0, -414.0, -391.0, -368.0, -345.0, -322.0, -299.0, -276.0, -253.0, -230.0,
      -207.0, -179.4, -151.8, -110.4, -64.4, -55.2,
    ]);
    expect(FIELD_COLOR_TINTS[0]).toBe(1.0);
    expect(FIELD_COLOR_TINTS[-1]).toBe(0.8);
    expect(FIELD_COLOR_TINTS[-5]).toBe(0.0);
    expect(GUIDE_LINE_DIVISIONS).toEqual([0, 2, 4, 8, 16]);
    expect(JUDGE_POS_Z_OFFSETS).toEqual([0, -40.0, -80.0, -100.0]);
    expect(SCORE_RANK_THRESHOLDS).toHaveLength(14);
    expect(SCORE_RANK_THRESHOLDS[0]).toEqual({ rank: 'D', minScore: 0 });
    expect(SCORE_RANK_THRESHOLDS[13]).toEqual({ rank: 'SSS+', minScore: 1009000 });
    expect(SE_VOLUME_CURVE).toEqual([0.0, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.6, 0.7]);
  });

  it('contains all 6 verified SDHD JudgeTiming presets with exact sub-tables', () => {
    const names = ['normal', 'lv1', 'lv2', 'lv3', 'air', 'lv2air'] as const;
    for (const name of names) {
      const p = JUDGE_TIMING_PRESETS[name];
      expect(p).toBeDefined();
      expect(p.SLIDE[1]).toEqual({ WIDTH: 1.9, TRIG_FAST: -9, AREA_FAST: -3, AREA_LATE: 3, TRIG_LATE: 9 });
      expect(p.SLIDE[2].WIDTH).toBe(2.9);
      expect(p.SLIDE[3].WIDTH).toBe(3.9);
      expect(p.SLIDE[4].WIDTH).toBe(4.0);
      expect(p.SLIDE[16].WIDTH).toBe(16.0);
      expect(p.FLICK.WIDTHS[1]).toEqual({ WIDTH: 3, WIDTH_MOVE: 0.5 });
      expect(p.FLICK.WIDTHS[2]).toEqual({ WIDTH: 4, WIDTH_MOVE: 0.625 });
      expect(p.FLICK.WIDTHS[3]).toEqual({ WIDTH: 5, WIDTH_MOVE: 0.7 });
      expect(p.FLICK.WIDTHS[15]).toEqual({ WIDTH: 17, WIDTH_MOVE: 1.5 });
      expect(p.OFFSET.ANSWER).toBe(-1.0);
      expect(p.OFFSET.AUTOPLAY).toBe(-0.5);
    }

    expect(JUDGE_TIMING_PRESETS.normal.TAP.EASY.FAST_MIS).toBe(-6.0);
    expect(JUDGE_TIMING_PRESETS.normal.TAP.HARD.FAST_MIS).toBe(-5.0);
    expect(JUDGE_TIMING_PRESETS.lv1.TAP.HARD.FAST_JCR).toBe(-1.5);
    expect(JUDGE_TIMING_PRESETS.lv2.TAP.HARD.FAST_JCR).toBe(-1.0);
    expect(JUDGE_TIMING_PRESETS.lv3.TAP.HARD.FAST_JHV).toBe(-0.5);
    expect(JUDGE_TIMING_PRESETS.air.AIR.TAPUP.LOG).toBe(4);
    expect(JUDGE_TIMING_PRESETS.air.AIR.TAPUP.HEIGHT_ABS).toBe(20);
    expect(JUDGE_TIMING_PRESETS.lv2air.EXT.HARD.LATE_JHV).toBe(3.0);
    expect(JUDGE_TIMING_PRESETS.lv2air.AIR.ACTION.LATE_JUS).toBe(5.0);
  });

  it('normalizes PlayOptions and resolves metrics cleanly', () => {
    const opt = normalizePlayOptions({
      speed: 7.37,
      offsetA: 5.0,
      offsetB: -3.2,
      fieldWallLevel: 99,
      fieldColorLevel: -9,
      guideLineDivision: 7,
      judgePosIndex: -2,
    });
    expect(opt.speed).toBe(7.25);
    expect(opt.offsetA).toBe(2.0);
    expect(opt.offsetB).toBe(-2.0);
    expect(opt.fieldWallLevel).toBe(16);
    expect(opt.fieldColorLevel).toBe(-5);
    expect(opt.guideLineDivision).toBe(DEFAULT_PLAY_OPTIONS.guideLineDivision);
    expect(opt.judgePosIndex).toBe(0);

    const metrics = getResolvedOptionsMetrics(opt);
    expect(metrics.speedValue).toBeCloseTo(7.25 * 0.8, 6);
    expect(metrics.fieldWallZ).toBe(-55.2);
    expect(metrics.fieldColorTint).toBe(0.0);
  });
});
