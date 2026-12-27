import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLAY_OPTIONS, parseC2s, type SimulationSnapshot } from '@muniplay/core';
import {
  Canvas2DFallbackRenderer,
  GRADE_ATTACK,
  GRADE_JCR,
  GRADE_JHV,
  GRADE_JUSTICE,
  GlyphQuadBatcher,
  RIBBON_FLAG,
  RIBBON_VERTEX_FLOATS,
  RibbonBatcher,
  WebGL2FieldRenderer,
  createGlyphAtlas,
  evalAirLadderColorV,
  evalDmgSparkU,
  getNoteAtlasRect,
  type ArcadeGlyphsMetadata,
  type FieldInfoMode,
  type FlipbooksMetadata,
  type FxSpritesMetadata,
  type GameAssetPack,
  type NotesAtlasMetadata,
  type RibbonLayerMap,
  type UvcCurveBank,
} from '@muniplay/renderer';

const SPEC_DIR = dirname(fileURLToPath(import.meta.url));
const ASSETS_DIR = resolve(SPEC_DIR, '../../../apps/studio/public/game-assets');

function loadMockAssetPack(): GameAssetPack {
  const notesAtlas = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'atlases/notes-atlas.json'), 'utf-8'),
  ) as NotesAtlasMetadata;
  const ribbons = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'atlases/ribbons.json'), 'utf-8'),
  ) as RibbonLayerMap;
  const fxSprites = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'atlases/fx-sprites.json'), 'utf-8'),
  ) as FxSpritesMetadata;
  const arcadeGlyphs = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'atlases/arcade-glyphs.json'), 'utf-8'),
  ) as ArcadeGlyphsMetadata;
  const uvcCurves = JSON.parse(
    readFileSync(resolve(ASSETS_DIR, 'uvc-curves.json'), 'utf-8'),
  ) as UvcCurveBank;

  return {
    baseUrl: '/game-assets',
    manifest: {} as GameAssetPack['manifest'],
    notesAtlas,
    notesAtlasImage: {} as GameAssetPack['notesAtlasImage'],
    ribbons,
    ribbonImages: [],
    flipbooks: JSON.parse(
      readFileSync(resolve(ASSETS_DIR, 'atlases/flipbooks.json'), 'utf-8'),
    ) as FlipbooksMetadata,
    flipbookOrder: ['tap_atk', 'tap_jcr', 'tap_jus', 'flick_jus', 'flick_atk', 'flick_jcr'],
    flipbookImages: [],
    fxSprites,
    fxSpritesImage: {} as GameAssetPack['fxSpritesImage'],
    arcadeGlyphs,
    arcadeGlyphsImage: {} as GameAssetPack['arcadeGlyphsImage'],
    uvcCurves,
    fieldWallImages: {
      '0001': {} as GameAssetPack['notesAtlasImage'],
      '0002': {} as GameAssetPack['notesAtlasImage'],
      '0003': {} as GameAssetPack['notesAtlasImage'],
    },
    hudLayout: null,
    hudTextures: {},
    stages: {
      '000012': {
        name: 'CHUNITHM Mate',
        notesFieldLine: 'orange',
        backdrop: 'stages/000012/backdrop.png',
        metadata: 'stages/000012/stage.json',
      },
    },
    stageImages: {},
    stageScenes: {},
    officialCharts: [],
  };
}

// The extracted game assets are git-ignored, so a fresh checkout has none.
const hasAssets = existsSync(resolve(ASSETS_DIR, 'manifest.json'));

describe.skipIf(!hasAssets)('asset-pack: width buckets, UVC curves, ribbons and a full arcade frame', () => {
  const pack = hasAssets ? loadMockAssetPack() : (null as unknown as GameAssetPack);

  it('resolves 7-bucket, 11-bucket (ntt_slideend), width-06 quirk aliases, and _add air arrows', () => {
    // 7-bucket mapping for standard families
    expect(getNoteAtlasRect(pack, 'ntt_tap', 1)?.baseLaneWidth).toBe(1);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 2)?.baseLaneWidth).toBe(2);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 3)?.baseLaneWidth).toBe(3);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 4)?.baseLaneWidth).toBe(4);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 5)?.baseLaneWidth).toBe(6);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 6)?.baseLaneWidth).toBe(6);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 7)?.baseLaneWidth).toBe(8);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 8)?.baseLaneWidth).toBe(8);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 9)?.baseLaneWidth).toBe(16);
    expect(getNoteAtlasRect(pack, 'ntt_tap', 16)?.baseLaneWidth).toBe(16);

    // 11-bucket mapping specifically for ntt_slideend (01,02,03,04,05,06,08,10,12,14,16)
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 5)?.baseLaneWidth).toBe(5);
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 9)?.baseLaneWidth).toBe(10);
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 10)?.baseLaneWidth).toBe(10);
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 11)?.baseLaneWidth).toBe(12);
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 13)?.baseLaneWidth).toBe(14);
    expect(getNoteAtlasRect(pack, 'ntt_slideend', 15)?.baseLaneWidth).toBe(16);

    // Exact width-06 naming quirk aliases
    expect(getNoteAtlasRect(pack, 'ntt_extap', 5)).toBe(pack.notesAtlas.rects.ntt_extap_06_sub1);
    expect(getNoteAtlasRect(pack, 'ntt_extap', 6)).toBe(pack.notesAtlas.rects.ntt_extap_06_sub1);
    expect(getNoteAtlasRect(pack, 'ntt_dmg', 6)).toBe(pack.notesAtlas.rects.ntt_dmg_06_sub2);
    expect(getNoteAtlasRect(pack, 'ntt_ahsdw', 6)).toBe(pack.notesAtlas.rects.ntt_ahsdw_06_sub1);

    // Additive air arrow suffix resolution
    expect(getNoteAtlasRect(pack, 'ntt_airup_add', 4)).toBe(pack.notesAtlas.rects.ntt_airup_04_add);
    expect(getNoteAtlasRect(pack, 'ntt_airdwtilt_add', 8)).toBe(pack.notesAtlas.rects.ntt_airdwtilt_08_add);

    // Cached lookups return identical reference
    expect(getNoteAtlasRect(pack, 'ntt_flick', 4)).toBe(getNoteAtlasRect(pack, 'ntt_flick', 4));
  });

  it('evaluates the 50-frame ntt_dmg spark UVC curves', () => {
    // 50-frame 8-step ntt_dmg.uvc spark U offset (including wrap and negative pre-roll frames)
    expect(evalDmgSparkU(0, pack)).toBeCloseTo(0.0, 5);
    expect(evalDmgSparkU(3, pack)).toBeCloseTo(0.124969, 5);
    expect(evalDmgSparkU(21, pack)).toBeCloseTo(0.874969, 5);
    expect(evalDmgSparkU(50, pack)).toBeCloseTo(0.0, 5);
    expect(evalDmgSparkU(53, pack)).toBeCloseTo(0.124969, 5);
    expect(evalDmgSparkU(-47, pack)).toBeCloseTo(0.124969, 5);
  });

  it('maps all 16 AirLadder (ALD) color codes and aliases accurately while returning -1 for NON', () => {
    expect(evalAirLadderColorV(pack, 'DEF')).toBeCloseTo(0.15625, 6);
    expect(evalAirLadderColorV(pack, 'RED')).toBeCloseTo(0.96875, 6);
    expect(evalAirLadderColorV(pack, 'ORN')).toBeCloseTo(0.90625, 6);
    expect(evalAirLadderColorV(pack, 'YEL')).toBeCloseTo(0.84375, 6);
    expect(evalAirLadderColorV(pack, 'LIM')).toBeCloseTo(0.78125, 6);
    expect(evalAirLadderColorV(pack, 'LME')).toBeCloseTo(0.78125, 6);
    expect(evalAirLadderColorV(pack, 'GRN')).toBeCloseTo(0.71875, 6);
    expect(evalAirLadderColorV(pack, 'AQA')).toBeCloseTo(0.65625, 6);
    expect(evalAirLadderColorV(pack, 'CYN')).toBeCloseTo(0.59375, 6);
    expect(evalAirLadderColorV(pack, 'SKY')).toBeCloseTo(0.59375, 6);
    expect(evalAirLadderColorV(pack, 'DGR')).toBeCloseTo(0.53125, 6);
    expect(evalAirLadderColorV(pack, 'BLU')).toBeCloseTo(0.46875, 6);
    expect(evalAirLadderColorV(pack, 'PPL')).toBeCloseTo(0.40625, 6);
    expect(evalAirLadderColorV(pack, 'VLT')).toBeCloseTo(0.34375, 6);
    expect(evalAirLadderColorV(pack, 'PNK')).toBeCloseTo(0.28125, 6);
    expect(evalAirLadderColorV(null, 'GRY')).toBeCloseTo(0.09375, 6);
    expect(evalAirLadderColorV(null, 'WHT')).toBeCloseTo(0.09375, 6);
    expect(evalAirLadderColorV(pack, 'BLK')).toBeCloseTo(0.03125, 6);
    expect(evalAirLadderColorV(pack, 'NON')).toBe(-1);
    expect(evalAirLadderColorV(pack, 'non')).toBe(-1);
    expect(evalAirLadderColorV(pack, 'cyn')).toBeCloseTo(0.59375, 6);
  });

  it('emits non-tiling Hold V (1->0), and Slide sub-span V (0->1)', () => {
    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        'HLD\t1\t0\t0\t4\t96',
        'SLD\t1\t0\t4\t4\t96\t6\t4\tSLD',
        'SLD\t1\t96\t6\t4\t96\t8\t4\tSLD',
        'TAP\t1\t0\t10\t4',
        'AHD\t1\t0\t10\t4\tTAP\t96\tDEF',
        'ALD\t1\t96\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tCYN',
        'ALD\t1\t192\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tNON',
      ].join('\n'),
    );

    const batcher = new RibbonBatcher(128);

    // Hold: non-tiling V_head = 1.0 (violet) -> V_tail = 0.0 (magenta)
    batcher.emitGroundHold(chart, chart.notes[0], 0, 0, 1.5, true, true, false, 0);
    expect(batcher.quadCount).toBe(1);
    expect(batcher.vertices[0 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(1.0, 5);
    expect(batcher.vertices[2 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(0.0, 5);

    // Chained SLD with visible checkpoint: each sub-span maps V = 0.0 -> 1.0 independently
    batcher.reset();
    batcher.emitGroundSlide(chart, chart.notes[1], 0, 0, 1.5, true, true, false, 0, false, -600, false);
    expect(batcher.quadCount).toBe(2);
    expect(batcher.vertices[0 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(0.0, 5);
    expect(batcher.vertices[2 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(1.0, 5);
    expect(batcher.vertices[4 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(0.0, 5);
    expect(batcher.vertices[6 * RIBBON_VERTEX_FLOATS + 4]).toBeCloseTo(1.0, 5);
  });

  it('batches authentic arcade FieldInfo, rainbow JHV / Air JudgePopups', () => {
    const batcher = new GlyphQuadBatcher(createGlyphAtlas(), 256, 32);
    const snap: SimulationSnapshot = {
      mode: 'autoplay',
      curFrame: 125,
      curMs: 2083,
      score: 1_008_500,
      ceilingScore: 1_009_200,
      maxScore: 1_010_000,
      combo: 245,
      maxCombo: 245,
      rank: 'SSS',
      lamp: 'AJ',
      gauge: 0.95,
      cleared: true,
      trackSkipped: false,
      judgedCount: 245,
      totalCount: 500,
      counts: { jhv: 200, jcr: 40, jus: 5, atk: 0, mis: 0, fast: 3, late: 2 },
      holdLoopActive: false,
      slideLoopActive: false,
      airHoldLoopActive: false,
      finished: false,
    };

    const modes: FieldInfoMode[] = [
      'OFF',
      'COMBO',
      'SCORE',
      'SCORE_MINUS',
      'BORDER_S',
      'BORDER_S_PLUS',
      'BORDER_SS',
      'BORDER_SS_PLUS',
      'BORDER_SSS',
      'BORDER_SSS_PLUS',
      'FAST_LATE',
    ];
    for (const mode of modes) {
      batcher.reset();
      batcher.emitArcadeFieldInfo(pack, mode, snap, 125, 120);
      if (mode === 'OFF') expect(batcher.quadCount).toBe(0);
      else expect(batcher.quadCount).toBeGreaterThan(0);
    }

    for (const [combo, shown] of [[4, false], [5, true]] as const) {
      batcher.reset();
      batcher.emitArcadeFieldInfo(pack, 'COMBO', { ...snap, combo }, 125, 120);
      expect(batcher.quadCount > 0).toBe(shown);
    }

    // The Mine passes JHV to the common text path with no timing side.
    batcher.ingestJudges([{
      tickId: 10, noteId: 10, category: 'MINE', grade: GRADE_JHV, timingSide: 'NONE',
      deltaFrame: 0, frame: 100, lane: 4, width: 2, height: 0,
    }], 1000, { ...DEFAULT_PLAY_OPTIONS, judgePosIndex: 0 });
    for (const judgeDisplayMode of ['ALL', 'NO_JHV', 'ERROR_ONLY', 'OFF'] as const) {
      batcher.reset();
      batcher.emitArcadeJudgePopups(pack, 1100, { ...DEFAULT_PLAY_OPTIONS, judgeDisplayMode, judgePosIndex: 0 });
      expect(batcher.quadCount).toBe(judgeDisplayMode === 'ALL' ? 1 : 0);
      if (judgeDisplayMode === 'ALL') expect(batcher.vertices[2]).toBe(-105);
    }
    batcher.clearPopups();

    // Arcade judge popups: rainbow JHV (suppressing FAST), ground JUS_LATE, and bracketed AIR
    batcher.ingestJudges(
      [
        { tickId: 1, noteId: 1, category: 'TAP', grade: GRADE_JHV, timingSide: 'FAST', deltaFrame: 0, frame: 100, lane: 0, width: 2, height: 0 },
        { tickId: 2, noteId: 2, category: 'TAP', grade: GRADE_JUSTICE, timingSide: 'LATE', deltaFrame: 2, frame: 100, lane: 6, width: 2, height: 0 },
        { tickId: 3, noteId: 3, category: 'AIR_ACTION', grade: GRADE_JCR, timingSide: 'NONE', deltaFrame: 0, frame: 100, lane: 12, width: 4, height: 5 },
      ],
      2000,
      { ...DEFAULT_PLAY_OPTIONS, showJusticeHeaven: true, fastLateMode: 'ALL' },
    );
    batcher.reset();
    batcher.emitArcadeJudgePopups(pack, 2050, { ...DEFAULT_PLAY_OPTIONS, showJusticeHeaven: true, fastLateMode: 'ALL' });
    // 1 quad for JHV rainbow + 1 combined quad for JUSTICE_LATE + 2 quads (bracket + text) for AIR_ACTION = 4 quads
    expect(batcher.quadCount).toBe(4);

    // Texts stack per tick, rise as 18 * t^0.15 and sit deeper for Air notes; FAST is the lower cell
    batcher.clearPopups();
    const tick = (tickId: number, category: 'HOLD_TICK' | 'AIR_HOLD_TICK' | 'AIR', noteId = 1) => ({
      tickId, noteId, category, grade: GRADE_JUSTICE, timingSide: 'FAST' as const,
      deltaFrame: -1, frame: 100, lane: 4, width: 4, height: 0,
    });
    const popupOptions = { ...DEFAULT_PLAY_OPTIONS, judgePosIndex: 0, fastLateMode: 'ALL' as const };
    batcher.ingestJudges([tick(1, 'HOLD_TICK'), tick(2, 'HOLD_TICK'), tick(3, 'AIR_HOLD_TICK'), tick(4, 'AIR')], 3000, popupOptions);
    batcher.reset();
    batcher.emitArcadeJudgePopups(pack, 3000 + (12.5 * 1000) / 60, popupOptions);
    expect(batcher.quadCount).toBe(5);
    const quadZ = (q: number) => batcher.vertices[q * 4 * 9 + 2];
    expect([quadZ(0), quadZ(1), quadZ(2), quadZ(4)]).toEqual([-65, -65, -105, -95]);
    const centreY = (batcher.vertices[1] + batcher.vertices[2 * 9 + 1]) / 2;
    expect(centreY).toBeCloseTo(18 * 0.5 ** 0.15 - 0.12, 3);
    const textset = pack.arcadeGlyphs.glyphs.judge_textset;
    expect(batcher.vertices[4]).toBeCloseTo(textset.v0 + 0.432 * (textset.v1 - textset.v0), 5);

    // Canvas2DFallbackRenderer accepts setAssetPack / setStageId / setFieldWallId cleanly in headless mock
    const noop = () => {};
    const mockCtx = {
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'center', textBaseline: 'middle',
      save: noop, restore: noop, beginPath: noop, closePath: noop, rect: noop, clip: noop,
      fillRect: noop, moveTo: noop, lineTo: noop, fill: noop, stroke: noop, fillText: noop,
      createLinearGradient: () => ({ addColorStop: noop }),
    };
    const mockCanvas = {
      width: 1280,
      height: 720,
      getContext: (type: string) => (type === '2d' ? mockCtx : null),
    } as unknown as HTMLCanvasElement;
    const c2d = new Canvas2DFallbackRenderer({ canvas: mockCanvas });
    c2d.setAssetPack(pack);
    c2d.setStageId('000012');
    c2d.setFieldWallId('0002');
    c2d.dispose();

    // Ensure GRADE_ATTACK constant is exported & valid
    expect(GRADE_ATTACK).toBe(1);
  });

  it('enforces zero post-init GPU texture creation and drawCalls <= 19 on a worst-case dense arcade frame', () => {
    let createTextureCalls = 0;
    let createBufferCalls = 0;
    let flipYValues: boolean[] = [];
    const fieldDraws: number[][] = [];
    const lines: number[][] = [];
    const deckStates: number[] = [];
    const atlas = { width: 3072, height: 4096 } as GameAssetPack['notesAtlasImage'];
    const uploads: number[][] = [];
    let skipX = 0, skipY = 0;
    let texSubImage3DCalls = 0;

    const noop = () => {};
    const mockGl = {
      VERTEX_SHADER: 35633,
      FRAGMENT_SHADER: 35632,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      ARRAY_BUFFER: 34962,
      ELEMENT_ARRAY_BUFFER: 34963,
      STATIC_DRAW: 35044,
      DYNAMIC_DRAW: 35048,
      FLOAT: 5126,
      UNSIGNED_BYTE: 5121,
      UNSIGNED_SHORT: 5123,
      UNSIGNED_INT: 5125,
      TEXTURE_2D: 3553,
      TEXTURE_2D_ARRAY: 35866,
      TEXTURE0: 33984,
      TEXTURE_MIN_FILTER: 10241,
      TEXTURE_MAG_FILTER: 10240,
      TEXTURE_WRAP_S: 10242,
      TEXTURE_WRAP_T: 10243,
      LINEAR: 9729,
      LINEAR_MIPMAP_LINEAR: 9987,
      CLAMP_TO_EDGE: 33071,
      RGBA: 6408,
      UNPACK_FLIP_Y_WEBGL: 37440,
      MAX_SAMPLES: 36183,
      COLOR_BUFFER_BIT: 16384,
      DEPTH_BUFFER_BIT: 256,
      SCISSOR_TEST: 3089,
      DEPTH_TEST: 2929,
      BLEND: 3042,
      CULL_FACE: 2884,
      BACK: 1029,
      CCW: 2305,
      LEQUAL: 515,
      ONE: 1,
      SRC_ALPHA: 770,
      ONE_MINUS_SRC_ALPHA: 771,
      TRIANGLES: 4,
      TRIANGLE_STRIP: 5,
      FRAMEBUFFER: 36160,
      FRAMEBUFFER_COMPLETE: 36053,
      getContextAttributes: () => ({ antialias: false, alpha: true }),
      getParameter: () => 0,
      getExtension: () => null,
      getInternalformatParameter: () => null,
      createRenderbuffer: () => ({}),
      bindRenderbuffer: noop,
      renderbufferStorage: noop,
      renderbufferStorageMultisample: noop,
      framebufferRenderbuffer: noop,
      deleteRenderbuffer: noop,
      createShader: () => ({}),
      shaderSource: noop,
      compileShader: noop,
      getShaderParameter: () => true,
      getShaderInfoLog: () => '',
      deleteShader: noop,
      createProgram: () => ({}),
      attachShader: noop,
      linkProgram: noop,
      getProgramParameter: () => true,
      getProgramInfoLog: () => '',
      deleteProgram: noop,
      getUniformLocation: (_program: unknown, name: string) => ({ name }),
      createVertexArray: () => ({}),
      deleteVertexArray: noop,
      bindVertexArray: noop,
      createBuffer: () => {
        createBufferCalls++;
        return {};
      },
      deleteBuffer: noop,
      bindBuffer: noop,
      bufferData: noop,
      bufferSubData: noop,
      enableVertexAttribArray: noop,
      vertexAttribPointer: noop,
      vertexAttribDivisor: noop,
      createTexture: () => {
        createTextureCalls++;
        return {};
      },
      deleteTexture: noop,
      activeTexture: noop,
      bindTexture: noop,
      createSampler: () => ({}),
      samplerParameteri: noop, bindSampler: noop, deleteSampler: noop,
      texParameteri: noop,
      UNPACK_SKIP_PIXELS: 3316,
      UNPACK_SKIP_ROWS: 3315,
      texImage2D: (...args: unknown[]) => {
        if (args.at(-1) === atlas) uploads.push([skipX, skipY, Number(args[3]), Number(args[4])]);
      },
      texImage3D: noop,
      texSubImage3D: () => {
        texSubImage3DCalls++;
      },
      generateMipmap: noop,
      pixelStorei: (pname: number, param: boolean) => {
        if (pname === 3316) skipX = Number(param);
        if (pname === 3315) skipY = Number(param);
        if (pname === 37440) flipYValues.push(Boolean(param));
      },
      bindFramebuffer: noop,
      createFramebuffer: () => ({}),
      framebufferTexture2D: noop, texStorage2D: noop, deleteFramebuffer: noop,
      checkFramebufferStatus: () => 36053,
      blitFramebuffer: noop,
      vertexAttribIPointer: noop,
      disable: noop,
      enable: noop,
      viewport: noop,
      scissor: noop,
      clearColor: noop,
      colorMask: noop,
      clear: noop,
      useProgram: noop,
      uniform1i: (location: { name: string }, value: number) => {
        if (location.name === 'uDeckState') deckStates.push(value);
      },
      uniform1f: noop,
      uniform1fv: noop,
      uniform2f: noop,
      uniform3f: (location: { name: string }, x: number, y: number, z: number) => {
        if (location.name === 'uLineGeometry') lines.push([x, y, z]);
      },
      uniform3fv: noop,
      uniform4fv: noop,
      uniformMatrix4fv: noop,
      blendFunc: noop,
      depthFunc: noop,
      depthMask: noop,
      cullFace: noop,
      frontFace: noop,
      drawArrays: (mode: number, first: number, count: number) => {
        if (mode === 4 && count >= 6) fieldDraws.push([first, count]);
      },
      drawArraysInstanced: noop,
      drawElements: noop,
      drawElementsInstanced: noop,
    } as unknown as WebGL2RenderingContext;

    const mockCanvas = {
      width: 1920,
      height: 1080,
      getContext: () => mockGl,
    } as unknown as HTMLCanvasElement;

    const renderer = new WebGL2FieldRenderer({ canvas: mockCanvas, quality: 'auto' }, mockGl);
    const texAfterInit = createTextureCalls;
    const bufAfterInit = createBufferCalls;
    const allocAfterInit = renderer.getTelemetry().resourceAllocCount;

    // Populate dummy ribbon & flipbook images + stage backdrop in mock pack
    const densePack: GameAssetPack = {
      ...pack,
      ribbonImages: Array.from({ length: 39 }, () => ({} as GameAssetPack['notesAtlasImage'])),
      flipbookImages: Array.from({ length: 6 }, () => ({} as GameAssetPack['notesAtlasImage'])),
      stages: {
        ...pack.stages,
        '000012': {
          ...pack.stages['000012'],
          field: { sideTint: [1, 1, 1], mainTint: [1, 1, 1], deck: 'deck.png', deckStates: true },
        },
      },
      stageImages: {
        'deck.png': atlas,
        '000012': {} as GameAssetPack['notesAtlasImage'],
        '000011': {} as GameAssetPack['notesAtlasImage'],
      },
    };

    // Uploading full asset pack & switching stage/wall MUST create ZERO new GPU textures or buffers!
    renderer.setAssetPack(densePack);
    renderer.setStageId('000011');
    renderer.setStageId('000012');
    renderer.setFieldWallId('0002');
    renderer.setFieldWallId('0003');

    expect(createTextureCalls).toBe(texAfterInit);
    expect(createBufferCalls).toBe(bufAfterInit);
    expect(texSubImage3DCalls).toBe(39 + 6);
    expect(flipYValues.every((v) => v === false)).toBe(true);

    const chart = parseC2s(
      [
        'BPM\t0\t0\t120',
        'TAP\t1\t0\t0\t2',
        'CHR\t1\t0\t2\t2\tUP',
        'FLK\t1\t0\t4\t2\tR',
        'MNE\t1\t0\t6\t2',
        'HLD\t1\t0\t8\t2\t96',
        'SLD\t1\t0\t10\t2\t48\t12\t2\tSLD',
        'SLD\t1\t48\t12\t2\t48\t14\t2\tSLD',
        'TAP\t1\t24\t0\t4',
        'AHD\t1\t24\t0\t4\tTAP\t96\tDEF',
        'ALD\t1\t24\t4\t4\t48\t5.0\t96\t8\t4\t5.0\tCYN',
        'ALD\t1\t24\t8\t4\t48\t5.0\t96\t12\t4\t5.0\tNON',
      ].join('\n'),
    );
    renderer.setChart(chart);

    const snap: SimulationSnapshot = {
      mode: 'autoplay',
      curFrame: 120,
      curMs: 2000,
      score: 998_000,
      ceilingScore: 1_010_000,
      maxScore: 1_010_000,
      combo: 42,
      maxCombo: 42,
      rank: 'S+',
      lamp: 'AJC',
      gauge: 0.7,
      cleared: false,
      trackSkipped: false,
      judgedCount: 42,
      totalCount: 100,
      counts: { jhv: 42, jcr: 0, jus: 0, atk: 0, mis: 0, fast: 0, late: 0 },
      holdLoopActive: true,
      slideLoopActive: true,
      airHoldLoopActive: true,
      finished: false,
    };

    const frame: Parameters<typeof renderer.render>[0] = {
      curFrame: 120,
      curMs: 2000,
      options: { ...DEFAULT_PLAY_OPTIONS, fieldWallLevel: 6, fieldColorLevel: -4, guideLineDivision: 8, showJusticeHeaven: true },
      snapshot: snap,
      recentJudges: [
        { tickId: 1, noteId: 0, category: 'TAP', grade: GRADE_JHV, timingSide: 'NONE', deltaFrame: 0, frame: 120, lane: 0, width: 2, height: 0 },
        { tickId: 2, noteId: 1, category: 'EXTAP', grade: GRADE_JCR, timingSide: 'NONE', deltaFrame: 0, frame: 120, lane: 2, width: 2, height: 0 },
        { tickId: 3, noteId: 2, category: 'FLICK', grade: GRADE_JCR, timingSide: 'NONE', deltaFrame: 0, frame: 120, lane: 4, width: 2, height: 0 },
        { tickId: 4, noteId: 8, category: 'AIR_ACTION', grade: GRADE_JCR, timingSide: 'NONE', deltaFrame: 0, frame: 120, lane: 0, width: 4, height: 5 },
      ],
      input: { groundMask: 0x00ff00ff, airMask: 0b111111 },
      fieldInfoMode: 'COMBO',
    };
    renderer.render(frame);

    expect(deckStates).toEqual([4]);
    // The second floor draw includes all 72 guide triangles.
    expect(fieldDraws).toContainEqual([0, 6]);
    expect(fieldDraws).toContainEqual([210, 222]);
    // AVTS vertices of chu_barline_* and chu_goalline_v10 share the program only.
    expect(lines).toContainEqual([1.45, 0.03, 0]);
    expect(lines).toContainEqual([2.682875633239746, 0.0001, 0.011315584182739258]);
    const tel = renderer.getTelemetry();
    expect(tel.arcadeUploadBytes).toBeGreaterThan(0);
    expect(tel.drawCalls).toBeGreaterThan(8);
    expect(tel.drawCalls).toBeLessThanOrEqual(19);
    expect(tel.resourceAllocCount - allocAfterInit).toBe(0);
    expect(createTextureCalls).toBe(texAfterInit);
    expect(createBufferCalls).toBe(bufAfterInit);

    for (const quality of ['medium', 'low', 'high'] as const) {
      renderer.render({ ...frame, quality });
      const reduced = renderer.getTelemetry();
      expect(reduced.activeNotes).toBe(tel.activeNotes);
      expect(reduced.activeRibbonQuads).toBe(tel.activeRibbonQuads);
      expect(reduced.drawCalls).toBeLessThanOrEqual(19);
      expect(reduced.resourceAllocCount).toBe(tel.resourceAllocCount);
    }
    expect(uploads).toEqual([[1024, 2048, 1024, 2048]]);
    for (const fieldColorLevel of [0, -1, -2, -3, -4, -5]) {
      renderer.render({ ...frame, options: { ...frame.options, fieldColorLevel } });
      expect([skipX, skipY]).toEqual([0, 0]);
    }
    expect(uploads.slice(1)).toEqual([
      [0, 0, 1024, 2048], [1024, 0, 1024, 2048], [2048, 0, 1024, 2048],
      [0, 2048, 1024, 2048], [1024, 2048, 1024, 2048], [2048, 2048, 1024, 2048],
    ]);
    renderer.setStageId('000011');
    renderer.setStageId('000012');
    renderer.render(frame);
    expect(uploads).toHaveLength(8);
    expect(createTextureCalls).toBe(texAfterInit);
    expect(createBufferCalls).toBe(bufAfterInit);

    renderer.dispose();
  });
});
