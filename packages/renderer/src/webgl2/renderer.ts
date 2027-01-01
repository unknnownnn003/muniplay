import {
  AIR_COLOR_PALETTE,
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  MS_PER_FRAME,
  SPACE,
  calcPosXCenter,
  calcPosZ,
  getDcmMultiplier,
  getEffectiveDeltaFrame,
  getPlayFrame,
  resolveSpeedValue,
  sampleAirSlideStateInto,
  sampleSlideLaneWidthInto,
  type AirDirection,
  type AirSlideSample,
  type ChartData,
  type JudgeEvent,
  type JudgeRangeTable,
  type NoteData,
  type SlideSample,
} from '@muniplay/core';
import {
  DEFAULT_STAGE_ID, loadStageBackdropImage, releaseUploadedFieldImages, releaseUploadedStage,
  resolveStageId, setStreamingStageMode,
} from '../assets/asset-pack.js';
import {
  GLYPH_VERTEX_FLOATS,
  GRADE_ATTACK,
  GRADE_GUILTY,
  GRADE_JCR,
  GRADE_JUSTICE,
  GlyphQuadBatcher,
  createGlyphAtlas,
  isLastAirAction,
} from '../geometry/glyph-atlas.js';
import {
  NOTE_STYLE,
  NOTE_VERTEX_FLOATS,
  SIMPLE_VERTEX_FLOATS,
  buildAirChevronMesh,
  buildAirStemMesh,
  buildNote9SliceMesh,
} from '../geometry/note-mesh.js';
import { NOTE_LAYER, NOTE_MODEL_VERTEX_FLOATS, findLayerRect } from '../geometry/note-model-batcher.js';
import {
  RIBBON_VERTEX_FLOATS,
  RibbonBatcher,
  holdGlowPhase,
  noteAnimationFrame,
  calcActiveHoldGlow,
  unpackRgbHex,
} from '../geometry/ribbon-batcher.js';
import {
  STANDARD_AIR_WORLD_Y,
  airHeightToWorldY,
  airHeightToWorldYBar,
  barlineDepthScale,
  computeOpticalViewport,
  createCameraMatrices,
  unprojectPointer as unprojectPointerMath,
  updateCameraMatrices,
  type CameraMatrices,
} from '../math.js';
import type {
  AspectMode,
  AssetImageSource,
  ChartIR,
  FieldRendererOptions,
  FieldWallId,
  GameAssetPack,
  IFieldRenderer,
  JudgeRangeConfig,
  OpticalViewport,
  PointerUnprojection,
  RenderFrameState,
  RenderQuality,
  RendererTelemetry,
  StageFieldLook,
} from '../types.js';
import {
  type CompiledEffect,
  EffectBatcher,
  EffectLayer,
  EffectLibrary,
  EffectPool,
  FLIPBOOK_CAPACITY,
  FlipbookPool,
  MAX_STAGE_PARTICLES,
  STAGE_PARTICLE_FLOATS,
  StageParticles,
} from './acroarts.js';
import { ArcadeNoteCollector, HELD_SPAN_FLOATS, HeldKind, PASSED_NOTE_Z_MAX, createArcadeFrame } from './arcade-notes.js';
import { FIELD_GEOMETRY } from './field-lines.js';
import { getStagePalette } from './palettes.js';
import { ARCADE_LAYOUT, ARCADE_VERTEX_FLOATS, ArcadeBatch, Material } from './arcade-batch.js';
import { GpuTimer } from './gpu-timer.js';
import { JudgeRangePass } from './judge-range-pass.js';
import { RenderTarget } from './render-target.js';
import { StageSceneRenderer, type BackEffects } from './stage-scene.js';
import {
  PARTICLE_INSTANCE_FLOATS,
  ParticlePool,
} from './particles.js';
import {
  ARCADE_FS,
  ARCADE_VS,
  BACKDROP_FS,
  BACKDROP_VS,
  BARLINE_FS,
  BARLINE_VS,
  STAGE_PARTICLE_FS,
  STAGE_PARTICLE_VS,
  CHEVRON_FS,
  CHEVRON_VS,
  FIELD_DECK_FS,
  FIELD_DECK_VS,
  GLYPH_FS,
  GLYPH_VS,
  NOTE_FS,
  NOTE_VS,
  PARTICLE_FS,
  PARTICLE_VS,
  RIBBON_FS,
  RIBBON_VS,
  WALL_FS,
  WALL_VS,
  createShaderProgram,
} from './shaders.js';

const MAX_BARLINES = 512;
const MAX_NOTE_INSTANCES = 4096;
const MAX_AIR_INSTANCES = 2048;
const NOTE_INSTANCE_FLOATS = 12;
const AIR_INSTANCE_FLOATS = 12;
const POPUP_QUADS = 256;
const GOAL_LINE_LAYER = 16;
// chu_goalline_v10.svo uses a cropped V range on a lower plane than chu_barline_*.
const GOAL_LINE_HALF_DEPTH = 2.682875633239746;
const GOAL_LINE_V_INSET = 0.011315584182739258;
const BARLINE_HALF_DEPTH = 1.45;

const RIBBON_LAYER_WIDTH = 256;
const RIBBON_LAYER_HEIGHT = 256;
const RIBBON_LAYER_COUNT = 39;
const FLIPBOOK_SIZE = 1280;
const FLIPBOOK_COLS = 5;
const EFFECT_MAX_VERTICES = 24576;
const BACKGROUND_INTERVAL_FRAMES = 5;
/**
 * Frames from the judgement to its hit effects and text in autoplay: one 120 Hz update. Fitted on 60 isolated
 * taps of movie005001 against renders delayed by 0, 0.5, 1, 1.5 and 2 frames.
 */
const AUTOPLAY_EFFECT_DELAY = 0.5;
const AIR_BEAM_COUNT = 5;
const AIR_BEAM_FADE_FRAMES = 5;
const AIR_KEEP_FADE_FRAMES = 30;
/** Bit i lights beam i, by the highest Air sensor a hand reaches (`docs/SPECIFICATION.md`). */
const AIR_BEAMS_BY_SENSOR = [0b00001, 0b00010, 0b00110, 0b01100, 0b01000, 0b10000] as const;
const AIR_SECTION_Y = 15.724;
const FLIPBOOK_COUNT = 6;
/** Sheet layers by critical / justice / attack. */
const TAP_SHEETS = [1, 2, 0] as const;
const FLICK_SHEETS = [5, 3, 4] as const;

const STAGE_LINE_RGB: Readonly<Record<string, readonly [number, number, number]>> = {
  orange: [1.0, 0.72, 0.28],
  skyblue: [0.35, 0.85, 1.0],
  blue: [0.28, 0.58, 1.0],
  white: [0.9, 0.94, 1.0],
  green: [0.3, 0.95, 0.55],
  red: [1.0, 0.35, 0.38],
  purple: [0.76, 0.42, 1.0],
  yellow: [1.0, 0.92, 0.32],
  navy: [0.32, 0.45, 0.85],
  olive: [0.74, 0.82, 0.38],
};

/** Deck colours of the Mate stage, used when a stage carries no deck model data. */
const DEFAULT_STAGE_FIELD: StageFieldLook = {
  sideTint: [172 / 255, 114 / 255, 42 / 255],
  mainTint: [40 / 255, 40 / 255, 40 / 255],
  deck: null,
};

const AIR_DIRECTIONS = {
  AUR: { tiltRad: -0.44, flipY: 1 },
  AUL: { tiltRad: 0.44, flipY: 1 },
  ADW: { tiltRad: 0, flipY: -1 },
  ADR: { tiltRad: 0.44, flipY: -1 },
  ADL: { tiltRad: -0.44, flipY: -1 },
  AIR: { tiltRad: 0, flipY: 1 },
} as const;

function getAirDirectionParams(dir: AirDirection | undefined) {
  return AIR_DIRECTIONS[dir ?? 'AIR'] ?? AIR_DIRECTIONS.AIR;
}

/** Keep the output rectangle and camera, even when rendering into fewer pixels. */
function fitViewport(src: OpticalViewport, width: number, height: number, out: OpticalViewport): void {
  const scale = Math.min(1, width / src.width, height / src.height);
  out.width = Math.max(1, Math.round(src.width * scale));
  out.height = Math.max(1, Math.round(src.height * scale));
  out.aspect = src.aspect;
}

interface MultisampleTarget {
  framebuffer: WebGLFramebuffer;
  color: WebGLRenderbuffer;
  depth: WebGLRenderbuffer;
  samples: number;
}

interface ArcadeUpload {
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  ibo: WebGLBuffer;
}

export class WebGL2FieldRenderer implements IFieldRenderer {
  public readonly backend = 'webgl2' as const;

  private readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private readonly gl: WebGL2RenderingContext;
  private readonly maxDpr: number;
  private aspectMode: AspectMode;
  private defaultStagePalette: number;

  private chart: ChartIR | null = null;
  private assetPack: GameAssetPack | null = null;
  private stageId: string = DEFAULT_STAGE_ID;
  private appliedStageId: string | null = null;
  private stageLoading?: Promise<void>;
  private fieldWallId: FieldWallId = '0001';
  private hasStageBackdrop = false;
  private stageFieldLineLayer = 28; // field_line_orange (default Mate stage 000012)
  private stageBarlineLayer = 27; // barline_orange (default Mate stage 000012)
  private stageRailTint: readonly [number, number, number] = STAGE_LINE_RGB.orange;
  private stageField: StageFieldLook = DEFAULT_STAGE_FIELD;
  private deckSource: AssetImageSource | undefined;
  private uploadedDeckState = -2;
  private arcadeNotes: ArcadeNoteCollector | null = null;
  private readonly arcadeFrame = createArcadeFrame();

  private bufferWidth = 1280;
  private bufferHeight = 720;
  private readonly viewport: OpticalViewport = { x: 0, y: 0, width: 1280, height: 720, aspect: 16 / 9 };
  private readonly camera: CameraMatrices;
  private readonly mediumViewport: OpticalViewport = { x: 0, y: 0, width: 1, height: 1, aspect: 16 / 9 };
  private readonly lowViewport: OpticalViewport = { x: 0, y: 0, width: 1, height: 1, aspect: 16 / 9 };
  private readonly minimalViewport: OpticalViewport = { x: 0, y: 0, width: 1, height: 1, aspect: 16 / 9 };
  private readonly stageViewport: OpticalViewport = { x: 0, y: 0, width: 1, height: 1, aspect: 16 / 9 };
  private mediumTarget: RenderTarget | null = null;
  private mediumMsaa: MultisampleTarget | null = null;
  private lowTarget: RenderTarget | null = null;
  private minimalTarget: RenderTarget | null = null;
  private qualityPlan: RenderQuality | 'auto';
  private prepareHigh = true;
  private prepareMedium = false;
  private prepareLow = false;
  private prepareMinimal = false;
  private cssWidth = 1280;
  private cssHeight = 720;
  private dpr = 1;
  private readonly canPresentReduced: boolean;
  private readonly gpuTimer: GpuTimer;
  private gpuTiming?: boolean;
  private readonly defaultDepthAttachment: number[];
  private readonly depthAttachment: number[];
  private readonly colorAttachment: number[];
  private readonly initialQuality: RenderQuality;
  private quality: RenderQuality = 'high';
  private resized = false;

  // Offscreen MSAA FBO
  private readonly msaaSamples: number;
  private fullMsaa: MultisampleTarget | null = null;

  // Shader programs
  private readonly stageSceneRenderer: StageSceneRenderer;
  private readonly backdropProg: WebGLProgram;
  private readonly stageParticleProg: WebGLProgram;
  private readonly deckProg: WebGLProgram;
  private readonly barlineProg: WebGLProgram;
  private readonly ribbonProg: WebGLProgram;
  private readonly noteProg: WebGLProgram;
  private readonly arcadeProg: WebGLProgram;
  private readonly chevronProg: WebGLProgram;
  private readonly wallProg: WebGLProgram;
  private readonly glyphProg: WebGLProgram;
  private readonly particleProg: WebGLProgram;

  // Cached uniform locations
  private readonly uBackdrop: Record<string, WebGLUniformLocation | null>;
  private readonly uStageParticle: Record<string, WebGLUniformLocation | null>;
  private readonly uDeck: Record<string, WebGLUniformLocation | null>;
  private readonly uBarline: Record<string, WebGLUniformLocation | null>;
  private readonly uRibbon: Record<string, WebGLUniformLocation | null>;
  private readonly uNote: Record<string, WebGLUniformLocation | null>;
  private readonly uArcade: Record<string, WebGLUniformLocation | null>;
  private readonly uChevron: Record<string, WebGLUniformLocation | null>;
  private readonly uWall: Record<string, WebGLUniformLocation | null>;
  private readonly uGlyph: Record<string, WebGLUniformLocation | null>;
  private readonly uParticle: Record<string, WebGLUniformLocation | null>;

  // Pre-allocated SDHD game-asset textures (ZERO post-init gl.createTexture()!)
  private readonly texStageBackdrop: WebGLTexture;
  private readonly texFieldWall: WebGLTexture;
  private readonly texDeck: WebGLTexture;
  private readonly texStageParticles: WebGLTexture;
  private readonly texNotesAtlas: WebGLTexture;
  private readonly texRibbonArray: WebGLTexture;
  private readonly lineSampler: WebGLSampler;
  private readonly guide8Sampler: WebGLSampler;
  private readonly borderRect = new Float32Array(4);
  private readonly wholeAtlas = new Float32Array([0, 0, 1, 1]);
  private readonly texFlipbookArray: WebGLTexture;
  private readonly texFxSprites: WebGLTexture;
  private readonly texArcadeGlyphs: WebGLTexture;

  // VAOs & VBOs
  private readonly emptyVao: WebGLVertexArrayObject;
  private readonly stageParticleVao: WebGLVertexArrayObject;
  private readonly stageParticleVbo: WebGLBuffer;

  private readonly deckVao: WebGLVertexArrayObject;
  private readonly judgeRangePass: JudgeRangePass;
  private readonly deckVbo: WebGLBuffer;
  private readonly wallVao: WebGLVertexArrayObject;
  private readonly wallVbo: WebGLBuffer;
  private readonly barlineVao: WebGLVertexArrayObject;
  private readonly barlineQuadVbo: WebGLBuffer;
  private readonly barlineInstVbo: WebGLBuffer;

  private readonly ribbonVao: WebGLVertexArrayObject;
  private readonly ribbonVbo: WebGLBuffer;
  private readonly ribbonIbo: WebGLBuffer;
  private ribbonVboCapBytes = 0;
  private ribbonIboCapBytes = 0;

  private readonly noteVao: WebGLVertexArrayObject;
  private readonly noteMeshVbo: WebGLBuffer;
  private readonly noteMeshIbo: WebGLBuffer;
  private readonly noteInstVbo: WebGLBuffer;
  private readonly noteIndexCount: number;

  private readonly batch = new ArcadeBatch();
  private readonly back: BackEffects;
  private readonly noteUploads: readonly ArcadeUpload[];
  private readonly backUpload: ArcadeUpload;
  private readonly fieldUploads: readonly ArcadeUpload[];
  private fieldUploadIndex = 0;
  private noteUploadIndex = 0;

  private readonly chevronVao: WebGLVertexArrayObject;
  private readonly chevronMeshVbo: WebGLBuffer;
  private readonly chevronMeshIbo: WebGLBuffer;
  private readonly chevronInstVbo: WebGLBuffer;
  private readonly chevronIndexCount: number;

  private readonly stemVao: WebGLVertexArrayObject;
  private readonly stemMeshVbo: WebGLBuffer;
  private readonly stemMeshIbo: WebGLBuffer;
  private readonly stemInstVbo: WebGLBuffer;
  private readonly stemIndexCount: number;

  private readonly glyphVao: WebGLVertexArrayObject;
  private readonly glyphVbo: WebGLBuffer;
  private readonly glyphIbo: WebGLBuffer;
  private readonly glyphTexture: WebGLTexture;


  private readonly particleVao: WebGLVertexArrayObject;
  private readonly particleQuadVbo: WebGLBuffer;
  private readonly particleInstVbo: WebGLBuffer;

  // Zero-GC pre-allocated CPU buffers & batchers
  private readonly laneTouch = new Float32Array(16);

  private readonly barlineData = new Float32Array(MAX_BARLINES * 2);
  private readonly noteInstData = new Float32Array(MAX_NOTE_INSTANCES * NOTE_INSTANCE_FLOATS);
  private readonly airBarInstData = new Float32Array(MAX_AIR_INSTANCES * NOTE_INSTANCE_FLOATS);
  private readonly chevronInstData = new Float32Array(MAX_AIR_INSTANCES * AIR_INSTANCE_FLOATS);
  private readonly stemInstData = new Float32Array(MAX_AIR_INSTANCES * AIR_INSTANCE_FLOATS);

  private readonly colorScratch = new Float32Array(3);

  private readonly shadowBatcher = new RibbonBatcher(2048);
  private readonly groundRibbonBatcher = new RibbonBatcher(8192);
  private readonly airRibbonBatcher = new RibbonBatcher(4096);
  private readonly fieldInfoBatcher: GlyphQuadBatcher;
  private readonly judgePopupBatcher: GlyphQuadBatcher;
  private readonly particlePool = new ParticlePool();
  private flipbookPool: FlipbookPool | null = null;
  private effects: EffectLibrary | null = null;
  private readonly effectPool = new EffectPool();
  private lastBackgroundFrame = -9999;
  private flickMirrored = false;
  /** Brightness of the Air sensor lights: glow plane, track glow, then one per beam. */
  private readonly airLights = new Float32Array(2 + AIR_BEAM_COUNT);
  private airLightsFrame = 0;
  private readonly effectBatcher = new EffectBatcher(EFFECT_MAX_VERTICES);
  private stageParticles: StageParticles | null = null;
  private readonly stageParticleData = new Float32Array(MAX_STAGE_PARTICLES * STAGE_PARTICLE_FLOATS);

  // Zero-GC per-frame instance counters
  private curGroundNoteCount = 0;
  private curAirBarCount = 0;
  private curChevronCount = 0;
  private curStemCount = 0;

  // Zero-GC scratch objects & seen-tick dedup ring for particles/flipbooks/keybeams
  private readonly slideSampleScratch: SlideSample = { lane: 0, width: 1 };
  private readonly airSlideSampleScratch: AirSlideSample = { lane: 0, width: 1, height: 1 };
  private readonly seenParticleTicks = new Int32Array(64);
  private seenParticleCursor = 0;

  // Combo bounce tracking
  private lastCombo = 0;
  private comboChangedFrame = -9999;

  // Frame state & telemetry
  private lastEffectsMs = 0;
  private liveSparks = 0;
  private renderId = 0;
  private arcadeUploadMs = 0;
  private arcadeUploadBytes = 0;
  private disposed = false;
  private resourceAllocCount = 0;
  private readonly telemetry: RendererTelemetry = {
    backend: 'webgl2',
    drawCalls: 0,
    activeNotes: 0,
    activeRibbonQuads: 0,
    resourceAllocCount: 0,
  };

  constructor(options: FieldRendererOptions, existingGl?: WebGL2RenderingContext) {
    this.canvas = options.canvas;
    this.maxDpr = options.maxDpr ?? 2;
    this.aspectMode = options.aspectMode ?? 'locked-16-9';
    this.defaultStagePalette = options.stagePalette ?? 0;

    const gl =
      existingGl ??
      (this.canvas.getContext('webgl2', {
        alpha: true,
        antialias: false,
        depth: true,
        stencil: false,
        powerPreference: 'high-performance',
        premultipliedAlpha: false,
      }) as WebGL2RenderingContext | null);

    if (!gl) {
      throw new Error('[renderer] WebGL2 context unavailable');
    }
    this.gl = gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    const ctxAttrs = gl.getContextAttributes?.();
    const canBlitToDefault = !ctxAttrs || (!ctxAttrs.antialias && ctxAttrs.alpha !== false);
    this.canPresentReduced = canBlitToDefault;
    this.gpuTimer = new GpuTimer(gl);
    this.defaultDepthAttachment = [gl.DEPTH];
    this.depthAttachment = [gl.DEPTH_ATTACHMENT];
    this.colorAttachment = [gl.COLOR_ATTACHMENT0];
    const debugInfo = gl.getExtension('WEBGL_debug_renderer_info');
    const adapter = debugInfo?.UNMASKED_RENDERER_WEBGL === undefined ? '' :
      String(gl.getParameter(debugInfo.UNMASKED_RENDERER_WEBGL) ?? '');
    this.telemetry.adapter = adapter || undefined;
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const android = /android/i.test(ua);
    const iosPhone = /\b(?:iphone|ipod)\b/i.test(ua);
    const unknownMobile = (android || iosPhone) && !/nvidia|radeon|intel.*arc/i.test(adapter);
    this.initialQuality = /swiftshader|llvmpipe|basic render|intel.*(?:uhd|hd graphics)/i.test(adapter) ? 'low' :
      /intel.*iris|adreno|mali|maleoon|powervr|xclipse/i.test(adapter) || unknownMobile || iosPhone ? 'medium' : 'high';
    this.resourceAllocCount += this.gpuTimer.resourceCount;
    this.qualityPlan = options.quality ?? 'high';
    this.configureTargets(this.qualityPlan);
    const maxSamples = canBlitToDefault ? Number(gl.getParameter(gl.MAX_SAMPLES) ?? 0) : 0;
    this.msaaSamples = maxSamples >= 2 ? Math.min(4, maxSamples) : 0;

    this.camera = createCameraMatrices();
    this.judgeRangePass = new JudgeRangePass(gl);
    this.resourceAllocCount += 3;

    // Compile all shader programs
    this.backdropProg = createShaderProgram(gl, BACKDROP_VS, BACKDROP_FS, 'backdrop');
    this.stageSceneRenderer = new StageSceneRenderer(gl);
    this.stageParticleProg = createShaderProgram(gl, STAGE_PARTICLE_VS, STAGE_PARTICLE_FS, 'stageParticles');
    this.deckProg = createShaderProgram(gl, FIELD_DECK_VS, FIELD_DECK_FS, 'fieldDeck');
    this.barlineProg = createShaderProgram(gl, BARLINE_VS, BARLINE_FS, 'barline');
    this.ribbonProg = createShaderProgram(gl, RIBBON_VS, RIBBON_FS, 'ribbon');
    this.noteProg = createShaderProgram(gl, NOTE_VS, NOTE_FS, 'note');
    this.arcadeProg = createShaderProgram(gl, ARCADE_VS, ARCADE_FS, 'arcade');
    this.chevronProg = createShaderProgram(gl, CHEVRON_VS, CHEVRON_FS, 'chevron');
    this.wallProg = createShaderProgram(gl, WALL_VS, WALL_FS, 'fieldWall');
    this.glyphProg = createShaderProgram(gl, GLYPH_VS, GLYPH_FS, 'glyph');
    this.particleProg = createShaderProgram(gl, PARTICLE_VS, PARTICLE_FS, 'particle');

    this.uBackdrop = this.cacheUniforms(this.backdropProg, [
      'uSkyTop',
      'uSkyHorizon',
      'uSkyGlow',
      'uTime',
      'uFieldColorTint',
      'uBackdropTex',
      'uHasBackdrop',
      'uViewportAspect',
    ]);
    this.uStageParticle = this.cacheUniforms(this.stageParticleProg, ['uTexture', 'uViewportAspect']);
    this.uDeck = this.cacheUniforms(this.deckProg, [
      'uViewProj',
      'uDeckBase',
      'uRailTrim',
      'uGoalLine',
      'uFieldColorTint',
      'uGuideDivisions',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uTouchColor',
      'uLaneTouch',
      'uRibbonArray',
      'uTile[0]',
      'uHasAssets',
      'uFieldLineLayer',
      'uSideTint',
      'uMainTint',
      'uDeckTex',
      'uHasDeckTex',
      'uDeckState',
      'uDeckPass',
    ]);
    this.uBarline = this.cacheUniforms(this.barlineProg, [
      'uViewProj',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uRibbonArray',
      'uTile[0]',
      'uHasAssets',
      'uLineGeometry',
      'uBarlineLayer',
    ]);
    this.uRibbon = this.cacheUniforms(this.ribbonProg, [
      'uViewProj',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uRibbonArray',
      'uTile[0]',
      'uHasAssets',
    ]);
    this.uNote = this.cacheUniforms(this.noteProg, [
      'uViewProj',
      'uNoteThickness',
      'uTime',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
    ]);
    this.uArcade = this.cacheUniforms(this.arcadeProg, [
      'uViewProj',
      'uNotesAtlas', 'uRibbonArray', 'uAtlas', 'uWallTex', 'uTexture', 'uFlipbookArray',
      'uTile[0]', 'uOverlay', 'uSheetCols', 'uGlowRect', 'uMipRect', 'uClipWall',
      'uLayerRect',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
    ]);
    this.uChevron = this.cacheUniforms(this.chevronProg, ['uViewProj', 'uWallZ', 'uWallEnabled', 'uWallFeather']);
    this.uWall = this.cacheUniforms(this.wallProg, ['uViewProj', 'uWallZ', 'uWallTrim']);
    this.uGlyph = this.cacheUniforms(this.glyphProg, [
      'uViewProj',
      'uAtlas',
      'uMipRect',
      'uWallZ',
      'uWallEnabled',
      'uWallFeather',
      'uClipWall',
    ]);
    this.uParticle = this.cacheUniforms(this.particleProg, [
      'uViewProj',
      'uCamRight',
      'uCamUp',
    ]);

    // Pre-allocate ALL SDHD game-asset WebGLTexture handles (ZERO post-init gl.createTexture()!)
    this.texStageBackdrop = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texFieldWall = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texDeck = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texStageParticles = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texNotesAtlas = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texFxSprites = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texArcadeGlyphs = this.createDummy2DTex(gl.CLAMP_TO_EDGE);
    this.texRibbonArray = this.createDummy2DArrayTex(1, 1, 1);
    this.texFlipbookArray = this.createDummy2DArrayTex(1, 1, 1);

    // Line SVOs share the ribbon array but have only level zero, even under minification.
    const linear = gl.createSampler();
    if (!linear) throw new Error('[renderer] Failed to create 08 guide sampler');
    this.guide8Sampler = linear;
    this.resourceAllocCount++;
    gl.samplerParameteri(linear, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(linear, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const sampler = gl.createSampler();
    if (!sampler) throw new Error('[renderer] Failed to create line sampler');
    this.lineSampler = sampler;
    this.resourceAllocCount++;
    gl.samplerParameteri(sampler, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.samplerParameteri(sampler, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    if (aniso) {
      const max = gl.getParameter(aniso.MAX_TEXTURE_MAX_ANISOTROPY_EXT);
      gl.samplerParameterf(sampler, aniso.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, max));
    }

    // 1. Empty VAO for fullscreen backdrop triangle
    this.emptyVao = this.createVao();

    // Shared [-1, 1]^2 unit quad VBO for particles, flipbooks, and background FX
    this.particleQuadVbo = this.createBuf();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW,
    );

    // 1b. Stage particle sprites
    this.stageParticleVao = this.createVao();
    this.stageParticleVbo = this.createBuf();
    gl.bindVertexArray(this.stageParticleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.stageParticleVbo);
    gl.bufferData(gl.ARRAY_BUFFER, MAX_STAGE_PARTICLES * STAGE_PARTICLE_FLOATS * 4, gl.DYNAMIC_DRAW);
    const bgStride = STAGE_PARTICLE_FLOATS * 4;
    for (let a = 0; a < 4; a++) {
      gl.enableVertexAttribArray(1 + a);
      gl.vertexAttribPointer(1 + a, 4, gl.FLOAT, false, bgStride, a * 16);
      gl.vertexAttribDivisor(1 + a, 1);
    }

    // 2. Field deck quad (X in [-36.0, +36.0], Y=0, Z in [-600, +50])
    this.deckVao = this.createVao();
    this.deckVbo = this.createBuf();
    gl.bindVertexArray(this.deckVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.deckVbo);
    gl.bufferData(gl.ARRAY_BUFFER, FIELD_GEOMETRY.vertices, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 16, 0);

    // 3. FieldWall 3D shutter quad (X in [-36, +36], Y in [0, 54])
    this.wallVao = this.createVao();
    this.wallVbo = this.createBuf();
    gl.bindVertexArray(this.wallVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.wallVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MIN,
        SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MIN,
        SPACE.FIELD_WALL_X_MIN, SPACE.FIELD_WALL_Y_MAX,
        SPACE.FIELD_WALL_X_MAX, SPACE.FIELD_WALL_Y_MAX,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    // 4. Instanced Barlines
    this.barlineVao = this.createVao();
    this.barlineQuadVbo = this.createBuf();
    this.barlineInstVbo = this.createBuf();
    gl.bindVertexArray(this.barlineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineQuadVbo);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([
        -32.0,  0.5,
         32.0,  0.5,
        -32.0, -0.5,
         32.0, -0.5,
      ]),
      gl.STATIC_DRAW,
    );
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.barlineData.byteLength, gl.DYNAMIC_DRAW);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 1, gl.FLOAT, false, 8, 0);
    gl.vertexAttribDivisor(1, 1);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, 8, 4);
    gl.vertexAttribDivisor(2, 1);

    // 5. Dynamic Ribbon VAO/VBO/IBO
    this.ribbonVao = this.createVao();
    this.ribbonVbo = this.createBuf();
    this.ribbonIbo = this.createBuf();
    gl.bindVertexArray(this.ribbonVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonVbo);
    this.ribbonVboCapBytes = this.groundRibbonBatcher.vertices.byteLength;
    gl.bufferData(gl.ARRAY_BUFFER, this.ribbonVboCapBytes, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIbo);
    this.ribbonIboCapBytes = this.groundRibbonBatcher.indices.byteLength;
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIboCapBytes, gl.DYNAMIC_DRAW);
    const rStride = RIBBON_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, rStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, rStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, rStride, 20);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, rStride, 36);

    // 6. Instanced Procedural 9-slice 3D Note VAO
    const noteMesh = buildNote9SliceMesh();
    this.noteIndexCount = noteMesh.indexCount;
    this.noteVao = this.createVao();
    this.noteMeshVbo = this.createBuf();
    this.noteMeshIbo = this.createBuf();
    this.noteInstVbo = this.createBuf();
    gl.bindVertexArray(this.noteVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteMeshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, noteMesh.vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.noteMeshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, noteMesh.indices, gl.STATIC_DRAW);
    const nStride = NOTE_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, nStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, nStride, 8);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 3, gl.FLOAT, false, nStride, 16);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 3, gl.FLOAT, false, nStride, 28);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.noteInstData.byteLength, gl.DYNAMIC_DRAW);
    const niStride = NOTE_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, niStride, 0);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, niStride, 16);
    gl.vertexAttribDivisor(5, 1);
    gl.enableVertexAttribArray(6);
    gl.vertexAttribPointer(6, 4, gl.FLOAT, false, niStride, 32);
    gl.vertexAttribDivisor(6, 1);

    // Keep frame-in-flight note ranges separate from the two small earlier passes.
    this.noteUploads = [this.createArcadeUpload(), this.createArcadeUpload(), this.createArcadeUpload()];
    this.backUpload = this.createArcadeUpload();
    this.fieldUploads = [this.createArcadeUpload(), this.createArcadeUpload(), this.createArcadeUpload()];
    this.reserveArcadeUpload(this.backUpload, EFFECT_MAX_VERTICES + 3);
    for (const upload of this.fieldUploads) this.reserveArcadeUpload(upload, 128 * 4 + 12);
    this.back = {
      vao: this.backUpload.vao, count: 0, texture: this.texFxSprites,
      viewProj: this.camera.viewProj, glowRect: new Float32Array(4),
    };

    // 7. Instanced Procedural 3D Extruded Air Chevron VAO
    const chevronMesh = buildAirChevronMesh();
    this.chevronIndexCount = chevronMesh.indexCount;
    this.chevronVao = this.createVao();
    this.chevronMeshVbo = this.createBuf();
    this.chevronMeshIbo = this.createBuf();
    this.chevronInstVbo = this.createBuf();
    this.setupAirInstancedVao(
      this.chevronVao,
      this.chevronMeshVbo,
      this.chevronMeshIbo,
      this.chevronInstVbo,
      chevronMesh.vertices,
      chevronMesh.indices,
      this.chevronInstData.byteLength,
    );

    // 8. Instanced Vertical Air Stem & IR Side Rail / Horizontal Laser VAO
    const stemMesh = buildAirStemMesh();
    this.stemIndexCount = stemMesh.indexCount;
    this.stemVao = this.createVao();
    this.stemMeshVbo = this.createBuf();
    this.stemMeshIbo = this.createBuf();
    this.stemInstVbo = this.createBuf();
    this.setupAirInstancedVao(
      this.stemVao,
      this.stemMeshVbo,
      this.stemMeshIbo,
      this.stemInstVbo,
      stemMesh.vertices,
      stemMesh.indices,
      this.stemInstData.byteLength,
    );

    // 9. Procedural Boot-Time Glyph Atlas & Quad Batcher
    const atlas = createGlyphAtlas();
    this.fieldInfoBatcher = new GlyphQuadBatcher(atlas, 128, 1);
    this.judgePopupBatcher = new GlyphQuadBatcher(atlas, POPUP_QUADS, 32);

    this.glyphTexture = gl.createTexture()!;
    this.resourceAllocCount++;
    gl.bindTexture(gl.TEXTURE_2D, this.glyphTexture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    if (atlas.canvas) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas.canvas as TexImageSource);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    }

    this.glyphVao = this.createVao();
    this.glyphVbo = this.createBuf();
    this.glyphIbo = this.createBuf();
    gl.bindVertexArray(this.glyphVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.judgePopupBatcher.vertices.byteLength, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.glyphIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.judgePopupBatcher.indices.byteLength, gl.DYNAMIC_DRAW);
    const gStride = GLYPH_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, gStride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, gStride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 4, gl.FLOAT, false, gStride, 20);

    // 10b. Instanced 4,096-slot Particle VAO
    this.particleVao = this.createVao();
    this.particleInstVbo = this.createBuf();
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleQuadVbo);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 8, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.particlePool.instanceData.byteLength, gl.DYNAMIC_DRAW);
    const pStride = PARTICLE_INSTANCE_FLOATS * 4;
    for (let a = 0; a < 3; a++) {
      gl.enableVertexAttribArray(1 + a);
      gl.vertexAttribPointer(1 + a, 4, gl.FLOAT, false, pStride, a * 16);
      gl.vertexAttribDivisor(1 + a, 1);
    }

    gl.bindVertexArray(null);
    this.seenParticleTicks.fill(-1);

    // Initialize buffer dimensions & MSAA FBO
    const initW = Math.max(1, this.canvas.width || 1280);
    const initH = Math.max(1, this.canvas.height || 720);
    this.resize(initW, initH, 1);
  }

  private createVao(): WebGLVertexArrayObject {
    const vao = this.gl.createVertexArray();
    if (!vao) throw new Error('[renderer] Failed to create VAO');
    this.resourceAllocCount++;
    return vao;
  }

  private createBuf(): WebGLBuffer {
    const buf = this.gl.createBuffer();
    if (!buf) throw new Error('[renderer] Failed to create WebGLBuffer');
    this.resourceAllocCount++;
    return buf;
  }

  private createDummy2DTex(wrap: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('[renderer] Failed to create WebGLTexture');
    this.resourceAllocCount++;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    return tex;
  }

  private createDummy2DArrayTex(w: number, h: number, layers: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('[renderer] Failed to create WebGLTexture (2D_ARRAY)');
    this.resourceAllocCount++;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA, w, h, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    return tex;
  }

  private upload2DImage(tex: WebGLTexture, img: AssetImageSource, genMipmap = true, lastLevel = 1000, deckState = -1): void {
    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    if (deckState < 0) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource);
    } else {
      // WebGL2 TexImageSource subrectangle. The source remains the original
      // 3 x 2 sheet. Build the mip chain only after selecting one pair.
      const w = ('naturalWidth' in img ? img.naturalWidth : img.width) / 3;
      const h = ('naturalHeight' in img ? img.naturalHeight : img.height) / 2;
      gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, (deckState % 3) * w);
      gl.pixelStorei(gl.UNPACK_SKIP_ROWS, Math.floor(deckState / 3) * h);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, img);
      } finally {
        gl.pixelStorei(gl.UNPACK_SKIP_PIXELS, 0);
        gl.pixelStorei(gl.UNPACK_SKIP_ROWS, 0);
      }
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LEVEL, genMipmap ? lastLevel : 0);
    if (genMipmap) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.generateMipmap(gl.TEXTURE_2D);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
  }

  private cacheUniforms(
    prog: WebGLProgram,
    names: readonly string[],
  ): Record<string, WebGLUniformLocation | null> {
    const map: Record<string, WebGLUniformLocation | null> = {};
    for (let i = 0; i < names.length; i++) {
      map[names[i]] = this.gl.getUniformLocation(prog, names[i]);
    }
    return map;
  }

  private setupAirInstancedVao(
    vao: WebGLVertexArrayObject,
    meshVbo: WebGLBuffer,
    meshIbo: WebGLBuffer,
    instVbo: WebGLBuffer,
    vertices: Float32Array,
    indices: Uint16Array,
    instBytes: number,
  ): void {
    const gl = this.gl;
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, meshVbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, meshIbo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, indices, gl.STATIC_DRAW);
    const stride = SIMPLE_VERTEX_FLOATS * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 2, gl.FLOAT, false, stride, 24);

    gl.bindBuffer(gl.ARRAY_BUFFER, instVbo);
    gl.bufferData(gl.ARRAY_BUFFER, instBytes, gl.DYNAMIC_DRAW);
    const iStride = AIR_INSTANCE_FLOATS * 4;
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 4, gl.FLOAT, false, iStride, 0);
    gl.vertexAttribDivisor(3, 1);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 4, gl.FLOAT, false, iStride, 16);
    gl.vertexAttribDivisor(4, 1);
    gl.enableVertexAttribArray(5);
    gl.vertexAttribPointer(5, 4, gl.FLOAT, false, iStride, 32);
    gl.vertexAttribDivisor(5, 1);
  }

  private createMsaa(samples: number, width: number, height: number): MultisampleTarget | null {
    if (samples < 2) return null;
    const gl = this.gl;
    const framebuffer = gl.createFramebuffer();
    const color = gl.createRenderbuffer();
    const depth = gl.createRenderbuffer();
    if (!framebuffer || !color || !depth) {
      gl.deleteFramebuffer(framebuffer);
      gl.deleteRenderbuffer(color);
      gl.deleteRenderbuffer(depth);
      return null;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.bindRenderbuffer(gl.RENDERBUFFER, color);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.RGBA8, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color);
    const actual = Number(gl.getRenderbufferParameter?.(gl.RENDERBUFFER, gl.RENDERBUFFER_SAMPLES)) || samples;
    gl.bindRenderbuffer(gl.RENDERBUFFER, depth);
    gl.renderbufferStorageMultisample(gl.RENDERBUFFER, samples, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depth);
    const target = { framebuffer, color, depth, samples: actual };
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (!complete) {
      this.releaseMsaa(target);
      return null;
    }
    this.resourceAllocCount += 3;
    return target;
  }

  private releaseMsaa(target: MultisampleTarget | null): void {
    if (!target) return;
    this.gl.deleteFramebuffer(target.framebuffer);
    this.gl.deleteRenderbuffer(target.color);
    this.gl.deleteRenderbuffer(target.depth);
  }

  private configureTargets(quality: RenderQuality | 'auto'): void {
    this.prepareHigh = quality === 'high' || (quality === 'auto' && this.initialQuality === 'high');
    this.prepareMedium = quality === 'medium' || quality === 'auto';
    this.prepareLow = quality === 'low' || quality === 'auto';
    this.prepareMinimal = quality === 'minimal' || quality === 'auto';
  }

  prepareQuality(quality: RenderQuality | 'auto'): void {
    if (this.disposed || quality === this.qualityPlan) return;
    this.qualityPlan = quality;
    const hadStage = this.prepareHigh || this.prepareMedium;
    this.configureTargets(quality);
    const wantStage = this.prepareHigh || this.prepareMedium;
    const pack = this.assetPack;
    if (pack && hadStage !== wantStage) setStreamingStageMode(pack, wantStage);
    this.resized = false;
    this.resize(this.cssWidth, this.cssHeight, this.dpr);
    if (pack && hadStage !== wantStage) {
      this.appliedStageId = null;
      this.stageLoading = undefined;
      if (!wantStage) this.stageSceneRenderer.setScene(null);
      this.setStageId(this.stageId);
    }
  }

  whenStageReady(): Promise<void> | undefined {
    return this.stageLoading;
  }

  supportsQuality(quality: RenderQuality): boolean {
    switch (quality) {
      case 'high': return this.prepareHigh;
      case 'medium': return this.prepareMedium;
      case 'low': return this.prepareLow;
      case 'minimal': return this.prepareMinimal;
    }
  }

  setChart(chart: ChartIR | null): void {
    if (chart !== this.chart) this.judgeRangePass.clearChart();
    this.chart = chart;
    this.prepareArcadeNotes();
    this.resetTimeline();
  }

  setJudgeRanges(table: JudgeRangeTable | null, config: JudgeRangeConfig): void {
    this.judgeRangePass.configure(this.chart, table, config);
  }

  resetTimeline(): void {
    this.stageSceneRenderer.invalidateReducedFrame();
    this.gpuTimer.invalidate();
    this.arcadeNotes?.clearHits();
    this.judgePopupBatcher.clearPopups();
    this.particlePool.reset();
    this.flipbookPool?.reset();
    this.resetEffects();
    this.seenParticleTicks.fill(-1);
    this.seenParticleCursor = 0;
    this.lastCombo = 0;
    this.comboChangedFrame = -9999;
    this.lastEffectsMs = 0;
    this.liveSparks = 0;
  }

  /**
   * Uploads all authentic SDHD game assets into the pre-allocated WebGL2 texture handles
   * with ZERO post-init GPU texture creation (`resourceAllocDelta === 0`).
   */
  setAssetPack(pack: GameAssetPack | null): void {
    if (this.disposed) return;
    this.assetPack = pack;
    this.appliedStageId = null;
    this.stageLoading = undefined;
    this.arcadeNotes = pack ? new ArcadeNoteCollector(pack) : null;
    this.effects = pack ? new EffectLibrary(pack.fxSprites) : null;
    this.effectPool.reset();
    this.flipbookPool = pack
      ? new FlipbookPool(pack.flipbookOrder.map((name) => pack.flipbooks.sheets[name]))
      : null;
    this.prepareArcadeNotes();
    if (!pack) {
      this.hasStageBackdrop = false;
      this.deckSource = undefined;
      this.stageParticles = null;
      this.stageField = DEFAULT_STAGE_FIELD;
      this.stageSceneRenderer.setScene(null);
      return;
    }

    const gl = this.gl;
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);

    // 1. Notes Atlas, FX Sprites, Arcade Glyphs
    if (pack.notesAtlasImage) this.upload2DImage(this.texNotesAtlas, pack.notesAtlasImage, true);
    const layerRect = findLayerRect(pack.notesAtlas);
    if (layerRect) {
      gl.useProgram(this.arcadeProg);
      gl.uniform4fv(this.uArcade.uLayerRect, layerRect);
    }
    // Only these two source sheets have mipmaps in the respective atlases.
    const glow = pack.fxSprites.sprites['CHU_EF_Glowline_01_v10.dds'];
    this.back.glowRect.set(glow ? [glow.u0, glow.v0, glow.u1, glow.v1] : [0, 0, 0, 0]);
    gl.useProgram(this.arcadeProg);
    gl.uniform4fv(this.uArcade.uGlowRect, this.back.glowRect);
    const border = pack.arcadeGlyphs.glyphs.border_labels;
    this.borderRect.set(border ? [border.u0, border.v0, border.u1, border.v1] : [0, 0, 0, 0]);
    if (pack.fxSpritesImage) this.upload2DImage(this.texFxSprites, pack.fxSpritesImage, !!glow, 6);
    if (pack.arcadeGlyphsImage) this.upload2DImage(this.texArcadeGlyphs, pack.arcadeGlyphsImage, !!border, 9);

    // 2. 39 Ribbon Layers into existing TEXTURE_2D_ARRAY (256x256x39)
    const rW = pack.ribbons.layerWidth || RIBBON_LAYER_WIDTH;
    const rH = pack.ribbons.layerHeight || RIBBON_LAYER_HEIGHT;
    const rCount = Math.min(RIBBON_LAYER_COUNT, pack.ribbonImages.length);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);
    const ribbonDepth = rW === RIBBON_LAYER_WIDTH && rH === RIBBON_LAYER_HEIGHT ? RIBBON_LAYER_COUNT : rCount;
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA, rW, rH, Math.max(1, ribbonDepth),
      0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    for (let i = 0; i < rCount; i++) {
      const img = pack.ribbonImages[i];
      if (!img) continue;
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY,
        0,
        0,
        0,
        i,
        rW,
        rH,
        1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        img as TexImageSource,
      );
    }
    const tiles = new Float32Array(RIBBON_LAYER_COUNT * 3);
    for (const layer of pack.ribbons.layers) {
      tiles[3 * layer.layerIndex] = layer.tiled ? layer.origWidth / rW : 1;
      tiles[3 * layer.layerIndex + 1] = layer.tiled ? layer.origHeight / rH : 1;
      tiles[3 * layer.layerIndex + 2] = layer.guide8U ?? 0;
    }
    for (const [program, uniforms] of [
      [this.deckProg, this.uDeck], [this.barlineProg, this.uBarline], [this.ribbonProg, this.uRibbon],
      [this.arcadeProg, this.uArcade],
    ] as const) {
      gl.useProgram(program);
      gl.uniform3fv(uniforms['uTile[0]'], tiles);
    }
    // The three mipmapped ribbon sources all have eight levels.
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAX_LEVEL, 7);
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    // Preserve the existing footprint of the dynamic Hold and Slide materials.
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic');
    if (anisotropy) {
      const most = Number(gl.getParameter(anisotropy.MAX_TEXTURE_MAX_ANISOTROPY_EXT) ?? 1);
      gl.texParameterf(gl.TEXTURE_2D_ARRAY, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(16, most));
    }

    // 3. Native flipbooks stack complete frames vertically. Legacy packs use square sheets.
    const sheets = pack.flipbooks.sheets;
    const first = pack.flipbookOrder.map((name) => sheets[name]).find((sheet) => sheet !== undefined);
    const side = first?.width ?? FLIPBOOK_SIZE;
    const fbCount = Math.min(FLIPBOOK_COUNT, pack.flipbookImages.length);
    let depth = FLIPBOOK_COUNT;
    for (let i = 0; i < fbCount; i++) {
      const sheet = sheets[pack.flipbookOrder[i]];
      if (sheet?.firstLayer !== undefined) depth = Math.max(depth, sheet.firstLayer + sheet.height / side);
    }
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texFlipbookArray);
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, side, side, depth, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, side);
    for (let i = 0; i < fbCount; i++) {
      const img = pack.flipbookImages[i];
      const sheet = sheets[pack.flipbookOrder[i]];
      if (!img || !sheet) continue;
      const layers = sheet.firstLayer === undefined ? 1 : sheet.height / side;
      gl.texSubImage3D(
        gl.TEXTURE_2D_ARRAY, 0, 0, 0, sheet.firstLayer ?? i, side, side, layers,
        gl.RGBA, gl.UNSIGNED_BYTE, img as TexImageSource,
      );
    }
    gl.pixelStorei(gl.UNPACK_IMAGE_HEIGHT, 0);
    gl.useProgram(this.arcadeProg);
    gl.uniform1f(this.uArcade.uSheetCols, first?.cols ?? FLIPBOOK_COLS);

    releaseUploadedFieldImages(pack);
    setStreamingStageMode(pack, this.prepareHigh || this.prepareMedium);

    // 4. Active FieldWall & Stage Backdrop
    this.setFieldWallId(this.fieldWallId);
    this.setStageId(this.stageId);
  }

  /**
   * Replaces stage/overlay metadata on an already-uploaded field asset pack without re-uploading
   * closed field `ImageBitmap`s or tearing down the WebGL2 context.
   */
  setStagePack(pack: GameAssetPack, stageId?: string | null): void {
    if (this.disposed) return;
    this.assetPack = pack;
    setStreamingStageMode(pack, this.prepareHigh || this.prepareMedium);
    this.appliedStageId = null;
    if (pack.manifest.noStage && !stageId) {
      this.stageLoading = undefined;
      this.stageId = DEFAULT_STAGE_ID;
      this.applyStage(pack, DEFAULT_STAGE_ID);
      return;
    }
    this.setStageId(stageId ?? null);
  }

  setAspectMode(mode: AspectMode): void {
    if (this.disposed || this.aspectMode === mode) return;
    this.aspectMode = mode;
    if (!this.resized) return;
    const prevStageW = this.stageViewport.width;
    const prevStageH = this.stageViewport.height;
    const prevMedW = this.mediumViewport.width;
    const prevMedH = this.mediumViewport.height;
    computeOpticalViewport(this.bufferWidth, this.bufferHeight, this.aspectMode, this.viewport);
    updateCameraMatrices(this.camera, this.viewport.aspect, this.viewport);
    fitViewport(this.viewport, 1920, 1080, this.mediumViewport);
    fitViewport(this.viewport, 1280, 720, this.lowViewport);
    fitViewport(this.viewport, 960, 540, this.minimalViewport);
    fitViewport(this.viewport, 1280, 720, this.stageViewport);
    if (this.canPresentReduced && this.prepareMedium) {
      if (this.stageViewport.width !== prevStageW || this.stageViewport.height !== prevStageH) {
        this.stageSceneRenderer.resizeReduced(this.stageViewport.width, this.stageViewport.height);
      } else {
        this.stageSceneRenderer.invalidateReducedFrame();
      }
      if (this.mediumViewport.width !== prevMedW || this.mediumViewport.height !== prevMedH) {
        this.releaseMsaa(this.mediumMsaa);
        this.mediumTarget?.dispose();
        this.mediumMsaa = this.createMsaa(Math.min(2, this.msaaSamples), this.mediumViewport.width, this.mediumViewport.height);
        this.mediumTarget = this.createFieldTarget(this.mediumViewport, !this.mediumMsaa);
      }
    }
    const autoTargets = this.canPresentReduced && this.qualityPlan === 'auto';
    if (autoTargets) {
      this.lowTarget?.resize(this.lowViewport.width, this.lowViewport.height);
      this.minimalTarget?.resize(this.minimalViewport.width, this.minimalViewport.height);
    }
    this.gpuTimer.invalidate();
  }

  /**
   * Switches active stage backdrop & stage-matched GuideLine/Barline color layer (`notesFieldLine`)
   * without creating any new WebGLTexture handles.
   */
  setStageId(stageId: string | null): void {
    const pack = this.assetPack;
    const raw = stageId?.trim() || DEFAULT_STAGE_ID;
    const canonical = pack?.manifest?.fallbackStageId ? resolveStageId(pack, stageId) : raw.padStart(6, '0');
    if (this.stageLoading && this.stageId === canonical) return;
    this.stageId = canonical;
    if (!pack || this.disposed) return;

    if (pack.stageImages[canonical] || pack.stageScenes?.[canonical]) {
      this.applyStage(pack, canonical);
      return;
    }
    if (this.appliedStageId === canonical) return;
    const current = () => !this.disposed && this.assetPack === pack &&
      this.stageId === canonical && this.stageLoading === pending;
    const pending: Promise<void> = loadStageBackdropImage(pack, canonical).then(async img => {
      if (!current()) return;
      const low = !this.prepareHigh && !this.prepareMedium;
      if (img || pack.stageScenes?.[canonical] || (low && pack.stages[canonical])) {
        this.applyStage(pack, canonical);
        return;
      }
      const fallback = resolveStageId(pack);
      if (fallback === this.appliedStageId) return;
      if (fallback !== canonical) await loadStageBackdropImage(pack, fallback);
      if (current()) this.applyStage(pack, fallback);
    }).finally(() => {
      if (pending === this.stageLoading) this.stageLoading = undefined;
    });
    this.stageLoading = pending;
  }

  private applyStage(pack: GameAssetPack, stageId: string): void {
    const entry = pack.stages[stageId];
    const lineColor = entry?.notesFieldLine ?? pack.manifest?.noStage?.notesFieldLine ?? 'orange';
    this.stageFieldLineLayer = pack.ribbons.byName[`field_line_${lineColor}`] ?? 28;
    this.stageBarlineLayer = pack.ribbons.byName[`barline_${lineColor}`] ?? 27;
    this.stageRailTint = STAGE_LINE_RGB[lineColor] ?? STAGE_LINE_RGB.orange;

    const live = this.prepareHigh || this.prepareMedium;
    const scene = live ? pack.stageScenes?.[stageId] : undefined;
    this.stageSceneRenderer.setScene(scene ?? null);
    const backdrop = live ? pack.stageImages[stageId] : undefined;
    this.hasStageBackdrop = !!backdrop;
    if (backdrop) {
      this.upload2DImage(this.texStageBackdrop, backdrop, false);
    }
    const field = entry?.field;
    const deck = field?.deck ? pack.stageImages[field.deck] : undefined;
    // Wait for the frame options before uploading even the first panel.
    if (this.deckSource !== deck || this.stageField !== field) this.uploadedDeckState = -2;
    this.deckSource = deck;
    this.stageField = field && (deck || !field.deck) ? field : DEFAULT_STAGE_FIELD;

    const particles = entry?.particles;
    // Older v7 scenes still rely on the strip, even alongside other emitter types.
    const liveParticles = scene?.meta.sprites.some(s => s.emitter?.kind === 6001008);
    const strip = live && particles && !liveParticles && pack.stageImages[particles.image];
    this.stageParticles = strip ? new StageParticles(particles) : null;
    if (strip) this.upload2DImage(this.texStageParticles, strip, false);
    if (!backdrop || !strip || !deck) {
      const gl = this.gl;
      if (!backdrop) {
        gl.bindTexture(gl.TEXTURE_2D, this.texStageBackdrop);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      if (!strip) {
        gl.bindTexture(gl.TEXTURE_2D, this.texStageParticles);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
      if (!deck) {
        gl.bindTexture(gl.TEXTURE_2D, this.texDeck);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      }
    }
    this.appliedStageId = stageId;
    releaseUploadedStage(pack, stageId);
  }

  /**
   * Switches active `ddsFieldWall` shutter texture (`'0001'` grey, `'0002'` sky blue, `'0003'` night purple)
   * uploading into the EXISTING `texFieldWall` handle.
   */
  setFieldWallId(wallId: FieldWallId): void {
    this.fieldWallId = wallId;
    if (this.disposed || !this.assetPack) return;
    const img = this.assetPack.fieldWallImages[wallId] ?? this.assetPack.fieldWallImages['0001'];
    if (img) {
      this.upload2DImage(this.texFieldWall, img, false);
    }
  }

  resize(widthCssPx: number, heightCssPx: number, dpr = 1): void {
    if (this.disposed) return;
    this.cssWidth = widthCssPx;
    this.cssHeight = heightCssPx;
    this.dpr = dpr;
    const clampedDpr = Math.max(1, Math.min(this.maxDpr, Number.isFinite(dpr) ? dpr : 1));
    const rawW = Math.max(1, Math.round(widthCssPx * clampedDpr));
    const rawH = Math.max(1, Math.round(heightCssPx * clampedDpr));
    // Cap the compositor surface as well as private render targets. The renderer's CSS box is unchanged.
    const reduction = this.prepareHigh || this.prepareMedium
      ? Math.min(1, Math.sqrt((this.prepareHigh ? 3840 * 2160 : 1920 * 1080) / (rawW * rawH)))
      : this.prepareLow ? Math.min(1, 1280 / rawW, 720 / rawH)
        : Math.min(1, 960 / rawW, 540 / rawH);
    const w = Math.max(1, Math.floor(rawW * reduction));
    const h = Math.max(1, Math.floor(rawH * reduction));
    if (this.resized && this.bufferWidth === w && this.bufferHeight === h &&
        this.canvas.width === w && this.canvas.height === h) return;
    this.resized = true;
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    this.bufferWidth = w;
    this.bufferHeight = h;
    computeOpticalViewport(w, h, this.aspectMode, this.viewport);
    updateCameraMatrices(this.camera, this.viewport.aspect, this.viewport);
    fitViewport(this.viewport, 1920, 1080, this.mediumViewport);
    fitViewport(this.viewport, 1280, 720, this.lowViewport);
    fitViewport(this.viewport, 960, 540, this.minimalViewport);
    fitViewport(this.viewport, 1280, 720, this.stageViewport);
    this.stageSceneRenderer.resize(w, h, this.msaaSamples, this.prepareHigh);
    if (this.canPresentReduced && this.prepareMedium) {
      this.stageSceneRenderer.resizeReduced(this.stageViewport.width, this.stageViewport.height);
    } else {
      this.stageSceneRenderer.releaseReduced();
    }

    this.releaseMsaa(this.fullMsaa);
    this.releaseMsaa(this.mediumMsaa);
    this.mediumTarget?.dispose();
    this.lowTarget?.dispose();
    this.minimalTarget?.dispose();
    this.fullMsaa = this.prepareHigh ? this.createMsaa(this.msaaSamples, w, h) : null;
    this.mediumMsaa = this.canPresentReduced && this.prepareMedium
      ? this.createMsaa(Math.min(2, this.msaaSamples), this.mediumViewport.width, this.mediumViewport.height) : null;
    this.mediumTarget = this.canPresentReduced && this.prepareMedium
      ? this.createFieldTarget(this.mediumViewport, !this.mediumMsaa) : null;
    const autoTargets = this.canPresentReduced && this.qualityPlan === 'auto';
    this.lowTarget = autoTargets ? this.createFieldTarget(this.lowViewport, true) : null;
    this.minimalTarget = autoTargets ? this.createFieldTarget(this.minimalViewport, true) : null;
    this.gpuTimer.invalidate();
  }

  private createFieldTarget(viewport: OpticalViewport, depth: boolean): RenderTarget {
    const target = new RenderTarget(this.gl, this.gl.RGBA8, depth);
    target.resize(viewport.width, viewport.height);
    this.resourceAllocCount += depth ? 3 : 2;
    return target;
  }

  restoreStageCamera(previous: IFieldRenderer): void {
    if (previous instanceof WebGL2FieldRenderer) {
      this.stageSceneRenderer.copyCamera(previous.stageSceneRenderer);
    }
  }

  getViewportPixels(): OpticalViewport {
    const vp = this.viewport;
    return { ...vp, y: this.bufferHeight - vp.y - vp.height };
  }

  unprojectPointer(normX: number, normY: number): PointerUnprojection {
    const px = normX * this.bufferWidth;
    const py = normY * this.bufferHeight;
    const topMargin = this.bufferHeight - this.viewport.y - this.viewport.height;
    const vpNormX = (px - this.viewport.x) / this.viewport.width;
    const vpNormY = (py - topMargin) / this.viewport.height;
    if (vpNormX < 0 || vpNormX > 1 || vpNormY < 0 || vpNormY > 1) {
      return { rawLane: -1, lane: -1, row: 0, airZone: 0 };
    }
    return unprojectPointerMath(vpNormX, vpNormY, this.camera.invViewProj);
  }

  getInitialQuality(): RenderQuality {
    return this.initialQuality;
  }

  setGpuTiming(enabled: boolean): void {
    if (this.gpuTiming === enabled) return;
    this.gpuTiming = enabled;
    this.gpuTimer.invalidate();
  }

  getGpuFrameMs(): number | null {
    return this.gpuTimer.ms;
  }

  getTelemetry(): RendererTelemetry {
    this.telemetry.canvasWidth = this.bufferWidth;
    this.telemetry.canvasHeight = this.bufferHeight;
    this.telemetry.arcadeUploadMs = this.arcadeUploadMs;
    this.telemetry.arcadeUploadBytes = this.arcadeUploadBytes;
    this.telemetry.gpuFrameMs = this.gpuTimer.ms;
    this.telemetry.gpuSamples = this.gpuTimer.samples;
    this.telemetry.renderId = this.renderId;
    this.telemetry.gpuRenderId = this.gpuTimer.resultId;
    this.telemetry.resourceAllocCount =
      this.resourceAllocCount +
      this.shadowBatcher.allocCount +
      this.groundRibbonBatcher.allocCount +
      this.airRibbonBatcher.allocCount;
    return { ...this.telemetry };
  }

  private drawRibbonBatch(
    batcher: RibbonBatcher,
    wallZ: number,
    wallEnabled: number,
    hasAssets: number,
  ): number {
    if (batcher.indexCount === 0) return 0;
    const gl = this.gl;
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.ribbonProg);
    gl.uniformMatrix4fv(this.uRibbon.uViewProj, false, this.camera.viewProj);
    gl.uniform1f(this.uRibbon.uWallZ, wallZ);
    gl.uniform1f(this.uRibbon.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uRibbon.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    gl.uniform1f(this.uRibbon.uHasAssets, hasAssets);
    gl.uniform1i(this.uRibbon.uRibbonArray, 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);

    gl.bindVertexArray(this.ribbonVao);
    const vBytes = batcher.vertexCount * RIBBON_VERTEX_FLOATS * 4;
    const iBytes = batcher.indexCount * 4;

    gl.bindBuffer(gl.ARRAY_BUFFER, this.ribbonVbo);
    if (vBytes > this.ribbonVboCapBytes) {
      this.ribbonVboCapBytes = batcher.vertices.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, this.ribbonVboCapBytes, gl.DYNAMIC_DRAW);
      this.resourceAllocCount++;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batcher.vertices, 0, batcher.vertexCount * RIBBON_VERTEX_FLOATS);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIbo);
    if (iBytes > this.ribbonIboCapBytes) {
      this.ribbonIboCapBytes = batcher.indices.byteLength;
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.ribbonIboCapBytes, gl.DYNAMIC_DRAW);
      this.resourceAllocCount++;
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, batcher.indices, 0, batcher.indexCount);

    gl.drawElements(gl.TRIANGLES, batcher.indexCount, gl.UNSIGNED_INT, 0);
    return 1;
  }

  private drawGlyphBatch(
    batcher: GlyphQuadBatcher,
    wallZ: number,
    wallEnabled: number,
    clipWall: number,
    tex: WebGLTexture,
  ): number {
    if (batcher.indexCount === 0) return 0;
    const gl = this.gl;
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.glyphProg);
    gl.uniformMatrix4fv(this.uGlyph.uViewProj, false, this.camera.viewProj);
    gl.uniform1i(this.uGlyph.uAtlas, 0);
    gl.uniform4fv(this.uGlyph.uMipRect, tex === this.texArcadeGlyphs ? this.borderRect : this.wholeAtlas);
    gl.uniform1f(this.uGlyph.uWallZ, wallZ);
    gl.uniform1f(this.uGlyph.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uGlyph.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    gl.uniform1f(this.uGlyph.uClipWall, clipWall);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.bindVertexArray(this.glyphVao);

    gl.bindBuffer(gl.ARRAY_BUFFER, this.glyphVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, batcher.vertices, 0, batcher.vertexCount * GLYPH_VERTEX_FLOATS);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.glyphIbo);
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, batcher.indices, 0, batcher.indexCount);

    gl.drawElements(gl.TRIANGLES, batcher.indexCount, gl.UNSIGNED_INT, 0);
    return 1;
  }

  private prepareArcadeNotes(): void {
    const notes = this.arcadeNotes;
    if (!notes) return;
    notes.setChart(this.chart);
    const models = (notes.groundModels.vertices.length + notes.airModels.vertices.length) / NOTE_MODEL_VERTEX_FLOATS;
    const ribbons = notes.groundRibbons.vertices.length / RIBBON_VERTEX_FLOATS;
    if (!this.batch.reserve(models + ribbons + EFFECT_MAX_VERTICES + 4 * (FLIPBOOK_CAPACITY + POPUP_QUADS))) return;
    const capacity = this.batch.vertices.length / ARCADE_VERTEX_FLOATS;
    for (const upload of this.noteUploads) this.reserveArcadeUpload(upload, capacity);
  }

  private createArcadeUpload(): ArcadeUpload {
    const gl = this.gl;
    const vao = this.createVao();
    const vbo = this.createBuf();
    const ibo = this.createBuf();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    const stride = ARCADE_VERTEX_FLOATS * 4;
    for (let a = 0, offset = 0; a < ARCADE_LAYOUT.length; a++) {
      gl.enableVertexAttribArray(a);
      gl.vertexAttribPointer(a, ARCADE_LAYOUT[a], gl.FLOAT, false, stride, offset * 4);
      offset += ARCADE_LAYOUT[a];
    }
    gl.bindVertexArray(null);
    return { vao, vbo, ibo };
  }

  private reserveArcadeUpload(upload: ArcadeUpload, vertices: number): void {
    const gl = this.gl;
    gl.bindVertexArray(upload.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, upload.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, vertices * ARCADE_VERTEX_FLOATS * 4, gl.DYNAMIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, upload.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, vertices * 3 * 4, gl.DYNAMIC_DRAW);
    gl.bindVertexArray(null);
  }

  private bindArcade(wallZ: number, wallEnabled: number): void {
    const gl = this.gl;
    const u = this.uArcade;
    gl.useProgram(this.arcadeProg);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.uniformMatrix4fv(u.uViewProj, false, this.camera.viewProj);
    gl.uniform1f(u.uWallZ, wallZ);
    gl.uniform1f(u.uWallEnabled, wallEnabled);
    gl.uniform1f(u.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    gl.uniform4fv(u.uMipRect, this.borderRect);
    gl.uniform1i(u.uOverlay, 0);
    gl.uniform1f(u.uClipWall, 0);
    gl.uniform1i(u.uRibbonArray, 0);
    gl.uniform1i(u.uAtlas, 1);
    gl.uniform1i(u.uWallTex, 2);
    gl.uniform1i(u.uNotesAtlas, 3);
    gl.uniform1i(u.uTexture, 4);
    gl.uniform1i(u.uFlipbookArray, 5);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texArcadeGlyphs);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.texFieldWall);
    gl.activeTexture(gl.TEXTURE3);
    gl.bindTexture(gl.TEXTURE_2D, this.texNotesAtlas);
    gl.activeTexture(gl.TEXTURE4);
    gl.bindTexture(gl.TEXTURE_2D, this.texFxSprites);
    gl.activeTexture(gl.TEXTURE5);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texFlipbookArray);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);
  }

  private uploadArcade(upload: ArcadeUpload): void {
    const started = performance.now();
    this.batch.upload(this.gl, upload.vao, upload.vbo, upload.ibo);
    this.arcadeUploadMs += performance.now() - started;
    this.arcadeUploadBytes += (this.batch.vertexCount * ARCADE_VERTEX_FLOATS + this.batch.indexCount) * 4;
  }

  private drawArcadeNotes(chart: ChartIR | null, curFrame: number, wallZ: number, wallEnabled: number): number {
    const gl = this.gl;
    const b = this.batch;
    b.reset();
    let solid = 0, transparent = 0;
    if (chart && this.arcadeNotes) {
      const notes = this.arcadeNotes;
      b.append(notes.groundRibbons, Material.RIBBON);
      b.append(notes.groundModels, Material.MODEL);
      solid = b.indexCount + notes.airModels.layerStart[NOTE_LAYER.RING_SOLID];
      transparent = b.indexCount + notes.airModels.layerStart[NOTE_LAYER.RING];
      b.append(notes.airModels, Material.MODEL);
    }
    const front = b.indexCount;
    const pool = this.flipbookPool;
    if (pool) b.flipbooks(pool.instanceData, pool.update(curFrame));
    b.append(this.effectBatcher, Material.EFFECT);
    b.append(this.judgePopupBatcher, Material.GLYPH);
    if (!b.indexCount) return 0;

    this.bindArcade(wallZ, wallEnabled);
    this.uploadArcade(this.noteUploads[this.noteUploadIndex]);
    this.noteUploadIndex = (this.noteUploadIndex + 1) % this.noteUploads.length;
    let calls = 0;
    if (solid) {
      gl.drawElements(gl.TRIANGLES, solid, gl.UNSIGNED_INT, 0);
      calls++;
    }
    if (solid < front) {
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.LEQUAL);
      if (solid < transparent) {
        gl.depthMask(true);
        gl.drawElements(gl.TRIANGLES, transparent - solid, gl.UNSIGNED_INT, solid * 4);
        calls++;
      }
      gl.depthMask(false);
    }
    // Preserve clip W and therefore perspective interpolation. With writes off,
    // depth 0 always passes LEQUAL, including samples covered by opaque rings.
    const join = transparent < front && front < b.indexCount && b.canOverlay(front, this.camera);
    if (transparent < front) {
      gl.uniform1i(this.uArcade.uOverlay, join ? 1 : 0);
      gl.drawElements(gl.TRIANGLES, (join ? b.indexCount : front) - transparent, gl.UNSIGNED_INT, transparent * 4);
      calls++;
    }
    gl.disable(gl.DEPTH_TEST);
    if (!join && front < b.indexCount) {
      gl.drawElements(gl.TRIANGLES, b.indexCount - front, gl.UNSIGNED_INT, front * 4);
      calls++;
    }
    return calls;
  }

  private pushNoteInstance(
    buf: Float32Array,
    count: number,
    maxCount: number,
    centerX: number,
    y: number,
    z: number,
    halfW: number,
    style: number,
    heightScale: number,
    zScale: number,
    glow: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): number {
    if (count >= maxCount) return count;
    let o = count * NOTE_INSTANCE_FLOATS;
    buf[o++] = centerX;
    buf[o++] = y;
    buf[o++] = z;
    buf[o++] = halfW;
    buf[o++] = style;
    buf[o++] = heightScale;
    buf[o++] = zScale;
    buf[o++] = glow;
    buf[o++] = r;
    buf[o++] = g;
    buf[o++] = b;
    buf[o++] = a;
    return count + 1;
  }

  private pushAirInstance(
    buf: Float32Array,
    count: number,
    maxCount: number,
    x: number,
    y: number,
    z: number,
    tiltRad: number,
    sx: number,
    sy: number,
    sz: number,
    flipY: number,
    r: number,
    g: number,
    b: number,
    a: number,
  ): number {
    if (count >= maxCount) return count;
    let o = count * AIR_INSTANCE_FLOATS;
    buf[o++] = x;
    buf[o++] = y;
    buf[o++] = z;
    buf[o++] = tiltRad;
    buf[o++] = sx;
    buf[o++] = sy;
    buf[o++] = sz;
    buf[o++] = flipY;
    buf[o++] = r;
    buf[o++] = g;
    buf[o++] = b;
    buf[o++] = a;
    return count + 1;
  }

  advanceEffects(state: RenderFrameState): void {
    if (this.disposed) return;
    // Detect backward seek / loop wrap so stale particles, flipbooks, flashes, and popups clear cleanly
    if (this.lastEffectsMs > 0 && state.curMs < this.lastEffectsMs - 100) {
      this.particlePool.reset();
      this.flipbookPool?.reset();
      this.resetEffects();
      this.judgePopupBatcher.clearPopups();
      this.arcadeNotes?.clearHits();
      this.seenParticleTicks.fill(-1);
      this.seenParticleCursor = 0;
      this.lastCombo = 0;
      this.comboChangedFrame = -9999;
    }
    const dtSec =
      this.lastEffectsMs === 0
        ? 1 / 60
        : Math.max(0, Math.min(0.05, (state.curMs - this.lastEffectsMs) * 0.001));
    this.lastEffectsMs = state.curMs;

    // Track combo increments for 11-frame chu_mark_number_countup_v10 bounce
    const curCombo = state.snapshot.combo;
    if (curCombo > this.lastCombo) {
      this.comboChangedFrame = state.curFrame;
    } else if (curCombo < this.lastCombo) {
      this.comboChangedFrame = -9999;
    }
    this.lastCombo = curCombo;

    // Start the effects of new judgements
    this.emitEffectsFromJudges(state, this.assetPack);
    if (!this.assetPack) this.liveSparks = this.particlePool.update(dtSec);

    const chart = this.chart;
    this.judgePopupBatcher.ingestJudges(
      state.recentJudges, state.curMs, state.options, chart?.notes,
      state.snapshot.mode === 'autoplay' ? AUTOPLAY_EFFECT_DELAY : 0, chart?.judgeTicks,
    );
  }

  render(state: RenderFrameState): void {
    if (this.disposed) return;
    const gl = this.gl;
    const preference = state.quality ?? this.qualityPlan;
    const requested = preference === 'auto' ? this.initialQuality : preference;
    const quality = this.supportsQuality(requested) ? requested :
      this.prepareHigh ? 'high' : this.prepareMedium ? 'medium' : this.prepareLow ? 'low' : 'minimal';
    if (quality !== this.quality) {
      this.quality = quality;
      this.stageSceneRenderer.invalidateReducedFrame();
      this.gpuTimer.invalidate();
    }
    const plainBackdrop = quality === 'low' || quality === 'minimal';
    const offscreen = quality === 'medium' ? this.mediumTarget : quality === 'low' ? this.lowTarget
      : quality === 'minimal' ? this.minimalTarget : null;
    const resolve = offscreen?.ready ? offscreen.framebuffer : null;
    const reduced = resolve !== null;
    const vp = !reduced ? this.viewport : quality === 'medium' ? this.mediumViewport
      : quality === 'low' ? this.lowViewport : this.minimalViewport;
    const msaa = quality === 'high' ? this.fullMsaa : quality === 'medium' && reduced ? this.mediumMsaa : null;
    const target = msaa?.framebuffer ?? resolve;
    this.renderId++;
    const timeGpu = this.gpuTiming ?? (this.qualityPlan === 'auto');
    if (timeGpu) this.gpuTimer.begin(this.renderId);
    this.arcadeUploadMs = this.arcadeUploadBytes = 0;
    const opts = state.options;
    const pack = this.assetPack;
    const hasAssets = pack !== null ? 1.0 : 0.0;
    const palette = getStagePalette(state.stagePalette ?? this.defaultStagePalette);

    this.advanceEffects(state);
    const timeSec = state.curMs * 0.001;
    const speedValue = resolveSpeedValue(opts.speed);
    // The field waits at chart time 0 while the song start sequence plays
    const visualFrame = getPlayFrame(Math.max(0, state.curFrame), opts);
    const visualMs = visualFrame * MS_PER_FRAME;
    const wallEnabled = pack || opts.fieldWallLevel > 0 ? 1.0 : 0.0;
    const wallZ = FIELD_WALL_Z_TABLE[opts.fieldWallLevel] ?? FIELD_WALL_Z_TABLE[0];
    const fieldColorTint = FIELD_COLOR_TINTS[opts.fieldColorLevel] ?? 1.0;
    const noteThickness = state.noteThickness ?? 1.0;
    const animationFrame = this.chart ? noteAnimationFrame(this.chart, visualMs) : 0;
    const glowPhase = holdGlowPhase(animationFrame);

    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(vp.x, vp.y, vp.width, vp.height);
    gl.scissor(vp.x, vp.y, vp.width, vp.height);
    if (reduced) gl.enable(gl.SCISSOR_TEST);
    else gl.disable(gl.SCISSOR_TEST); // Clear the letterbox as well as the optical rectangle.
    gl.clearColor(0.01, 0.012, 0.02, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);

    let drawCalls = 0;
    let activeNotes = 0;

    // =========================================================================
    // PASS 1: Stage Backdrop (Authentic 1920x1080 Stage or Procedural Skybox)
    // =========================================================================
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.disable(gl.CULL_FACE);
    const openingSkill = state.openingSkillWindow ?? !!state.snapshot.startSkillCount;
    let liveStage = false;
    if (pack && quality === 'high') {
      const stageCalls = this.stageSceneRenderer.draw(state.curMs, vp.aspect, vp, openingSkill);
      drawCalls += stageCalls;
      liveStage = stageCalls > 0;
    } else if (pack && quality === 'medium' && reduced) {
      const stage = this.stageViewport;
      gl.viewport(0, 0, stage.width, stage.height);
      gl.scissor(0, 0, stage.width, stage.height);
      liveStage = this.stageSceneRenderer.drawReduced(state.curMs, vp.aspect, stage, openingSkill,
        state.forceStageRefresh ?? false, state.presentationMs);
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      gl.scissor(vp.x, vp.y, vp.width, vp.height);
      drawCalls += this.stageSceneRenderer.updatedDrawCalls;
    }
    if (!liveStage && !plainBackdrop && !pack?.manifest?.noStage) {
      // A scene with nothing visible still leaves its own framebuffer bound.
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.viewport(vp.x, vp.y, vp.width, vp.height);
      gl.useProgram(this.backdropProg);
      gl.uniform3fv(this.uBackdrop.uSkyTop, palette.skyTop);
      gl.uniform3fv(this.uBackdrop.uSkyHorizon, palette.skyHorizon);
      gl.uniform3fv(this.uBackdrop.uSkyGlow, palette.skyGlow);
      gl.uniform1f(this.uBackdrop.uTime, quality === 'high' ? timeSec : 0);
      gl.uniform1f(this.uBackdrop.uFieldColorTint, fieldColorTint);
      gl.uniform1i(this.uBackdrop.uBackdropTex, 0);
      gl.uniform1f(this.uBackdrop.uHasBackdrop, pack && this.hasStageBackdrop ? 1.0 : 0.0);
      gl.uniform1f(this.uBackdrop.uViewportAspect, vp.aspect);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.texStageBackdrop);
      gl.bindVertexArray(this.emptyVao);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      drawCalls++;
    }

    // =========================================================================
    // PASS 1b: Live stage particles & ExTap background effects
    // =========================================================================
    gl.enable(gl.BLEND);
    if (pack) {
      if (liveStage && quality === 'high') this.stageParticles?.setCamera(this.stageSceneRenderer.viewProj);
      const particleCount = quality === 'high' ? (this.stageParticles?.pack(timeSec, this.stageParticleData) ?? 0) : 0;
      if (particleCount > 0) {
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        gl.useProgram(this.stageParticleProg);
        gl.uniform1i(this.uStageParticle.uTexture, 0);
        gl.uniform1f(this.uStageParticle.uViewportAspect, vp.aspect);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.texStageParticles);
        gl.bindVertexArray(this.stageParticleVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.stageParticleVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stageParticleData, 0, particleCount * STAGE_PARTICLE_FLOATS);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, particleCount);
        drawCalls++;
      }
      this.effectBatcher.begin(this.camera.view);
      this.effectPool.emit(this.effectBatcher, EffectLayer.BACK, state.curFrame);
      const hasBack = this.effectBatcher.indexCount > 0;
      const join = hasBack && liveStage && this.stageSceneRenderer.canBatchBackEffects(reduced);
      if (hasBack) {
        this.batch.reset(join);
        this.batch.append(this.effectBatcher, Material.EFFECT);
        this.uploadArcade(this.backUpload);
        this.back.count = this.batch.indexCount;
      }
      if (liveStage) {
        drawCalls += this.stageSceneRenderer.applyFilter(target, join ? this.back : undefined, vp,
          reduced ? this.stageViewport : undefined);
        gl.viewport(vp.x, vp.y, vp.width, vp.height);
        gl.enable(gl.BLEND);
      }
      if (hasBack && !join) {
        this.bindArcade(wallZ, wallEnabled);
        gl.bindVertexArray(this.backUpload.vao);
        gl.drawElements(gl.TRIANGLES, this.batch.indexCount, gl.UNSIGNED_INT, 0);
        drawCalls++;
      }
    }

    // =========================================================================
    // PASS 2: Field Deck, Side Rails, GuideLines & Slider Touch Light
    // =========================================================================
    const gMask = state.input.groundMask;
    const gPress = state.input.groundPressure;
    for (let lane = 0; lane < 16; lane++) {
      let touch = ((gMask >>> (lane * 2)) & 3) !== 0 ? 1.0 : 0.0;
      if (gPress && gPress.length >= 32) {
        touch = Math.max(touch, gPress[lane * 2], gPress[lane * 2 + 1]);
      }
      this.laneTouch[lane] = touch;
    }

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.deckProg);
    gl.uniformMatrix4fv(this.uDeck.uViewProj, false, this.camera.viewProj);
    gl.uniform3fv(this.uDeck.uDeckBase, palette.deckBase);
    gl.uniform3fv(this.uDeck.uRailTrim, pack ? this.stageRailTint : palette.railTrim);
    gl.uniform3fv(this.uDeck.uGoalLine, palette.goalLine);
    gl.uniform1f(this.uDeck.uFieldColorTint, fieldColorTint);
    gl.uniform1f(this.uDeck.uGuideDivisions, opts.guideLineDivision);
    gl.uniform1f(this.uDeck.uWallZ, wallZ);
    gl.uniform1f(this.uDeck.uWallEnabled, wallEnabled);
    gl.uniform1f(this.uDeck.uWallFeather, SPACE.FIELD_WALL_FEATHER);
    if (pack) gl.uniform3f(this.uDeck.uTouchColor, 1, 1, 1);
    else gl.uniform3fv(this.uDeck.uTouchColor, palette.keyBeam);
    gl.uniform1fv(this.uDeck.uLaneTouch, this.laneTouch);
    gl.uniform1i(this.uDeck.uRibbonArray, 0);
    gl.uniform1f(this.uDeck.uHasAssets, hasAssets);
    gl.uniform1f(this.uDeck.uFieldLineLayer, this.stageFieldLineLayer);
    gl.uniform3fv(this.uDeck.uSideTint, this.stageField.sideTint);
    gl.uniform3fv(this.uDeck.uMainTint, this.stageField.mainTint);
    gl.uniform1i(this.uDeck.uDeckTex, 1);
    gl.uniform1f(this.uDeck.uHasDeckTex, this.deckSource ? 1 : 0);
    const deckState = this.stageField.deckStates ? Math.abs(opts.fieldColorLevel) : -1;
    gl.uniform1i(this.uDeck.uDeckState, deckState);
    gl.activeTexture(gl.TEXTURE1);
    if (this.deckSource && this.uploadedDeckState !== deckState) {
      this.upload2DImage(this.texDeck, this.deckSource, this.stageField.deckMipmaps ?? true, 1000, deckState);
      this.uploadedDeckState = deckState;
    } else {
      gl.bindTexture(gl.TEXTURE_2D, this.texDeck);
    }
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);
    gl.bindVertexArray(this.deckVao);
    if (pack && this.stageField.multiply !== false) {
      gl.uniform1i(this.uDeck.uDeckPass, 1);
      gl.blendFunc(gl.ZERO, gl.SRC_COLOR);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
      drawCalls++;
      gl.uniform1i(this.uDeck.uDeckPass, 2);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    } else {
      gl.uniform1i(this.uDeck.uDeckPass, 0);
    }
    const division = pack ? opts.guideLineDivision : 0;
    const range = FIELD_GEOMETRY.ranges[division] ?? FIELD_GEOMETRY.ranges[0];
    if (division) gl.bindSampler(0, division === 8 ? this.guide8Sampler : this.lineSampler);
    gl.drawArrays(gl.TRIANGLES, range.first, range.count);
    if (division) gl.bindSampler(0, null);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    drawCalls++;
    const useArcadeNotes = pack !== null && this.arcadeNotes !== null;
    const noteZMax = useArcadeNotes ? PASSED_NOTE_Z_MAX
      : SPACE.Z_JUDGE + (state.snapshot.mode === 'autoplay' ? 2 : 14);
    drawCalls += this.judgeRangePass.draw(state, visualFrame, speedValue,
      wallEnabled ? Math.max(SPACE.VISIBILITY_Z_MIN, wallZ) : SPACE.VISIBILITY_Z_MIN,
      noteZMax, useArcadeNotes, this.camera.viewProj, vp.height, this.viewport.height);

    // =========================================================================
    // PASS 4: Barlines & Beat Subdivisions ('barline_<color>' at Y=0.03, Z_half=1.45)
    // =========================================================================
    const chart = this.chart;
    if (chart && chart.barLines.length > 0) {
      let blCount = 0;
      const lines = chart.barLines;
      for (let i = 0; i < lines.length && blCount < MAX_BARLINES; i++) {
        const bl = lines[i];
        const df = getEffectiveDeltaFrame(chart, bl.timelineId, visualMs, bl.msec);
        const dcm = getDcmMultiplier(chart, visualFrame, df, opts.applyOffsetA, opts.applyDcm);
        const z = calcPosZ(df, speedValue, dcm);
        if (z < SPACE.VISIBILITY_Z_MIN || z > 40.0) continue;
        this.barlineData[blCount * 2] = z;
        this.barlineData[blCount * 2 + 1] = pack ? barlineDepthScale(z, this.camera.viewProj) : (bl.isMajor ? 1.0 : 0.0);
        blCount++;
      }
      if (blCount > 0) {
        gl.useProgram(this.barlineProg);
        gl.uniformMatrix4fv(this.uBarline.uViewProj, false, this.camera.viewProj);
        gl.uniform1f(this.uBarline.uWallZ, wallZ);
        gl.uniform1f(this.uBarline.uWallEnabled, wallEnabled);
        gl.uniform1f(this.uBarline.uWallFeather, SPACE.FIELD_WALL_FEATHER);
        gl.uniform1i(this.uBarline.uRibbonArray, 0);
        gl.uniform1f(this.uBarline.uHasAssets, hasAssets);
        gl.uniform3f(this.uBarline.uLineGeometry, BARLINE_HALF_DEPTH, 0.03, 0);
        gl.uniform1f(this.uBarline.uBarlineLayer, this.stageBarlineLayer);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);
        gl.bindVertexArray(this.barlineVao);
        gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineInstVbo);
        gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.barlineData, 0, blCount * 2);
        gl.bindSampler(0, this.lineSampler);
        gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, blCount);
        gl.bindSampler(0, null);
        drawCalls++;
      }
    }

    // =========================================================================
    // PASS 5: Layer 14 On-Track FieldInfo (Authentic Metallic Glyphs + 11f Bounce OR Procedural)
    // =========================================================================
    this.fieldInfoBatcher.reset();
    if (pack) {
      this.fieldInfoBatcher.emitArcadeFieldInfo(
        pack,
        state.fieldInfoMode ?? 'COMBO',
        state.snapshot,
        state.curFrame,
        this.comboChangedFrame,
        opts.trackSkipBestScore,
      );
      // Keep the textured wall in the same premultiplied pass even without a counter.
      this.batch.reset();
      this.batch.append(this.fieldInfoBatcher, Material.GLYPH);
      if (!pack.manifest?.hideFieldWallAtLevelZero || opts.fieldWallLevel > 0) this.batch.wall(wallZ);
      if (this.batch.indexCount > 0) {
        this.bindArcade(wallZ, wallEnabled);
        gl.uniform1f(this.uArcade.uClipWall, 1);
        this.uploadArcade(this.fieldUploads[plainBackdrop ? this.fieldUploadIndex : 0]);
        if (plainBackdrop) this.fieldUploadIndex = (this.fieldUploadIndex + 1) % this.fieldUploads.length;
        gl.drawElements(gl.TRIANGLES, this.batch.indexCount, gl.UNSIGNED_INT, 0);
        drawCalls++;
      }
    } else {
      this.fieldInfoBatcher.emitFieldInfo(state.fieldInfoMode ?? 'COMBO', state.snapshot, opts.trackSkipBestScore);
      drawCalls += this.drawGlyphBatch(this.fieldInfoBatcher, wallZ, wallEnabled, 1.0, this.glyphTexture);
    }

    // =========================================================================
    // PASS 5b: Textured ddsFieldWall 3D Shutter (Before foreground geometry)
    // =========================================================================
    if (wallEnabled > 0.5 && !pack) {
      gl.disable(gl.DEPTH_TEST);
      gl.depthMask(false);
      gl.useProgram(this.wallProg);
      gl.uniformMatrix4fv(this.uWall.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uWall.uWallZ, wallZ);
      gl.uniform3fv(this.uWall.uWallTrim, palette.wallTrim);
      gl.bindVertexArray(this.wallVao);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      drawCalls++;
    }

    // =========================================================================
    // COLLECT CHART GEOMETRY (Passes 6..9)
    // =========================================================================
    let ribbonQuads = 0;
    if (pack && this.arcadeNotes) {
      const notes = this.arcadeNotes;
      const f = this.arcadeFrame;
      f.visualFrame = visualFrame;
      f.visualMs = visualMs;
      f.curFrame = state.curFrame;
      f.timeSec = timeSec;
      f.speedValue = speedValue;
      f.thickness = noteThickness;
      f.applyOffset = opts.applyOffsetA;
      f.applyDcm = opts.applyDcm;
      f.glowPhase = glowPhase;
      f.isAutoplay = state.snapshot.mode === 'autoplay';
      f.groundMask = gMask;
      f.airMask = state.input.airMask;
      f.holdLoopActive = state.snapshot.holdLoopActive;
      f.slideLoopActive = state.snapshot.slideLoopActive;
      f.airHoldLoopActive = state.snapshot.airHoldLoopActive;
      drawCalls += this.drawGoalLine();
      if (chart) {
        activeNotes = notes.collect(chart, f, animationFrame);
      }
      ribbonQuads = notes.groundRibbons.quadCount;
    } else if (chart) {
      const calls = this.drawProceduralNotes(chart, state, visualFrame, visualMs, speedValue, noteThickness, glowPhase, timeSec, wallZ, wallEnabled);
      drawCalls += calls;
      activeNotes = this.proceduralVisibleCount;
      ribbonQuads =
        this.shadowBatcher.quadCount + this.groundRibbonBatcher.quadCount + this.airRibbonBatcher.quadCount;
    }

    // =========================================================================
    // PASS 10: Hit effects (baked game effects, or procedural sparks without assets)
    // =========================================================================
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    if (pack) {
      this.effectBatcher.begin(this.camera.view);
      this.emitHeldEffects(state.curFrame);
      this.emitAirLights(state);
      this.effectPool.emit(this.effectBatcher, EffectLayer.FRONT, state.curFrame);
    } else {
      drawCalls += this.drawSparks();
    }

    // =========================================================================
    // PASS 12: 3D World-Z JudgePos Popups (Authentic Arcade Sprites OR Procedural)
    // =========================================================================
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    this.judgePopupBatcher.reset();
    if (pack) {
      this.judgePopupBatcher.emitArcadeJudgePopups(pack, state.curMs, opts);
      drawCalls += this.drawArcadeNotes(chart, state.curFrame, wallZ, wallEnabled);
    } else {
      this.judgePopupBatcher.emitJudgePopups(state.curMs, opts);
      drawCalls += this.drawGlyphBatch(this.judgePopupBatcher, wallZ, wallEnabled, 0.0, this.glyphTexture);
    }

    gl.bindVertexArray(null);
    gl.depthMask(true);
    gl.disable(gl.SCISSOR_TEST);

    gl.invalidateFramebuffer?.(gl.FRAMEBUFFER, target ? this.depthAttachment : this.defaultDepthAttachment);
    if (reduced) {
      const dst = this.viewport;
      if (msaa) {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, resolve);
        gl.blitFramebuffer(0, 0, vp.width, vp.height, 0, 0, vp.width, vp.height,
          gl.COLOR_BUFFER_BIT, gl.NEAREST);
        gl.invalidateFramebuffer?.(gl.READ_FRAMEBUFFER, this.colorAttachment);
      }
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, resolve);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      if (dst.width !== this.bufferWidth || dst.height !== this.bufferHeight) {
        gl.clearColor(0.01, 0.012, 0.02, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
      }
      gl.blitFramebuffer(0, 0, vp.width, vp.height, dst.x, dst.y, dst.x + dst.width, dst.y + dst.height,
        gl.COLOR_BUFFER_BIT, gl.LINEAR);
      gl.invalidateFramebuffer?.(gl.READ_FRAMEBUFFER, this.colorAttachment);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    } else if (msaa) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, msaa.framebuffer);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, null);
      gl.blitFramebuffer(
        0, 0, this.bufferWidth, this.bufferHeight,
        0, 0, this.bufferWidth, this.bufferHeight,
        gl.COLOR_BUFFER_BIT,
        gl.NEAREST,
      );
      gl.invalidateFramebuffer?.(gl.READ_FRAMEBUFFER, this.colorAttachment);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }
    // Blending leaves alpha below 1 in places, through which the page would show.
    gl.colorMask(false, false, false, true);
    // Both the field and stage set clear alpha to 1.
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.colorMask(true, true, true, true);

    if (timeGpu) this.gpuTimer.end();
    this.telemetry.renderWidth = vp.width;
    this.telemetry.renderHeight = vp.height;
    this.telemetry.msaaSamples = msaa?.samples ?? 0;
    this.telemetry.stageWidth = liveStage ? (reduced ? this.stageViewport.width : this.bufferWidth) : 0;
    this.telemetry.stageHeight = liveStage ? (reduced ? this.stageViewport.height : this.bufferHeight) : 0;
    this.telemetry.drawCalls = drawCalls;
    this.telemetry.activeNotes = activeNotes;
    this.telemetry.activeRibbonQuads = ribbonQuads;
  }

  private hasSeenParticleTick(tickId: number): boolean {
    for (let i = 0; i < this.seenParticleTicks.length; i++) {
      if (this.seenParticleTicks[i] === tickId) return true;
    }
    return false;
  }

  private emitEffectsFromJudges(state: RenderFrameState, pack: GameAssetPack | null): void {
    const judges = state.recentJudges;
    if (judges.length === 0) return;

    const MAX_SPAWNS_PER_FRAME = 48;
    let spawnedThisFrame = 0;

    for (let i = 0; i < judges.length; i++) {
      const ev = judges[i];
      if (this.hasSeenParticleTick(ev.tickId)) continue;
      this.seenParticleTicks[this.seenParticleCursor] = ev.tickId;
      this.seenParticleCursor = (this.seenParticleCursor + 1) & 63;

      this.arcadeNotes?.markJudge(ev);
      // An avoided Mine bursts like a Tap (NotesEffectTable gives both the same row); a touched one sparks.
      if (ev.grade === GRADE_GUILTY && ev.category !== 'MINE') continue;

      if (spawnedThisFrame >= MAX_SPAWNS_PER_FRAME) continue;

      const x = calcPosXCenter(ev.lane, ev.width);
      const y = ev.height > 1.0 ? airHeightToWorldY(ev.height) : 0.4;
      const w = ev.width * SPACE.LANE_WIDTH;

      if (pack && this.effects) {
        this.spawnHitEffects(ev, this.effects, state.snapshot.mode === 'autoplay');
      } else {
        // Procedural fallback bursts
        if (ev.category === 'EXTAP') {
          const note = this.chart?.notes[ev.noteId];
          const exDir = note && note.id === ev.noteId ? note.exDirection : undefined;
          spawnedThisFrame += this.particlePool.emitExTapBurst(x, y, SPACE.Z_JUDGE, w, exDir ?? 'UP');
        } else if (ev.category === 'FLICK') {
          spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 0.35, 0.9, 1.0, 9, 0.44, 1.05, 1.0);
        } else if (ev.category === 'AIR' || ev.category === 'AIR_ACTION') {
          spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 0.22, 0.98, 0.62, 8, 0.42, 1.0, 1.0);
        } else if (
          ev.category === 'HOLD_TICK' ||
          ev.category === 'SLIDE_TICK' ||
          ev.category === 'AIR_HOLD_TICK' ||
          ev.category === 'AIR_SLIDE_TICK' ||
          ev.category === 'AIR_CRUSH_TICK'
        ) {
          spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 1.0, 0.84, 0.32, 3, 0.28, 0.78, 0.78);
        } else {
          spawnedThisFrame += this.particlePool.emitHitBurst(x, y, SPACE.Z_JUDGE, w, 1.0, 0.42, 0.52, 7, 0.42, 1.0, 1.0);
        }
      }
    }
  }

  private isGroundMaskTouchingSpan(groundMask32: number, lane: number, width: number): boolean {
    if (groundMask32 === 0) return false;
    const lo = Math.max(0, Math.floor(lane - 0.5));
    const hi = Math.min(15, Math.ceil(lane + width + 0.5) - 1);
    for (let l = lo; l <= hi; l++) {
      if (((groundMask32 >>> (l * 2)) & 3) !== 0) return true;
    }
    return false;
  }

  private proceduralVisibleCount = 0;

  /** Notes, ribbons and Air chevrons without game assets. */
  private drawProceduralNotes(
    chart: ChartIR,
    state: RenderFrameState,
    visualFrame: number,
    visualMs: number,
    speedValue: number,
    noteThickness: number,
    glowPhase: number,
    timeSec: number,
    wallZ: number,
    wallEnabled: number,
  ): number {
    const gl = this.gl;
    const { options, snapshot, input } = state;
    let drawCalls = 0;
    this.shadowBatcher.reset();
    this.groundRibbonBatcher.reset();
    this.airRibbonBatcher.reset();
    this.curGroundNoteCount = 0;
    this.curAirBarCount = 0;
    this.curChevronCount = 0;
    this.curStemCount = 0;
    this.proceduralVisibleCount = 0;
    for (let i = 0; i < chart.notes.length; i++) {
      this.proceduralVisibleCount += this.collectNoteGeometry(
        chart,
        chart.notes[i],
        visualFrame,
        visualMs,
        speedValue,
        options.applyOffsetA,
        options.applyDcm,
        glowPhase,
        snapshot.mode === 'autoplay',
        input.groundMask,
        input.airMask,
        snapshot.holdLoopActive,
        snapshot.slideLoopActive,
        snapshot.airHoldLoopActive,
      );
    }

    gl.enable(gl.CULL_FACE);
    drawCalls += this.drawRibbonBatch(this.shadowBatcher, wallZ, wallEnabled, 0);
    drawCalls += this.drawRibbonBatch(this.groundRibbonBatcher, wallZ, wallEnabled, 0);
    gl.disable(gl.CULL_FACE);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    if (this.curGroundNoteCount > 0) {
      gl.useProgram(this.noteProg);
      gl.uniformMatrix4fv(this.uNote.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uNote.uNoteThickness, noteThickness);
      gl.uniform1f(this.uNote.uTime, timeSec);
      gl.uniform1f(this.uNote.uWallZ, wallZ);
      gl.uniform1f(this.uNote.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uNote.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.noteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.noteInstData, 0, this.curGroundNoteCount * NOTE_INSTANCE_FLOATS);
      gl.drawElementsInstanced(gl.TRIANGLES, this.noteIndexCount, gl.UNSIGNED_SHORT, 0, this.curGroundNoteCount);
      drawCalls++;
    }

    gl.depthMask(false);
    gl.enable(gl.CULL_FACE);
    drawCalls += this.drawRibbonBatch(this.airRibbonBatcher, wallZ, wallEnabled, 0);
    gl.disable(gl.CULL_FACE);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);

    // Procedural fallback Air stems, AirAction bars, & Air chevrons
    if (this.curStemCount > 0) {
      gl.useProgram(this.chevronProg);
      gl.uniformMatrix4fv(this.uChevron.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uChevron.uWallZ, wallZ);
      gl.uniform1f(this.uChevron.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uChevron.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.stemVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.stemInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stemInstData, 0, this.curStemCount * AIR_INSTANCE_FLOATS);
      gl.drawElementsInstanced(gl.TRIANGLES, this.stemIndexCount, gl.UNSIGNED_SHORT, 0, this.curStemCount);
      drawCalls++;
    }

    gl.depthMask(true);
    if (this.curAirBarCount > 0) {
      gl.useProgram(this.noteProg);
      gl.uniformMatrix4fv(this.uNote.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uNote.uNoteThickness, noteThickness * 0.72);
      gl.uniform1f(this.uNote.uTime, timeSec);
      gl.uniform1f(this.uNote.uWallZ, wallZ);
      gl.uniform1f(this.uNote.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uNote.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.noteVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.noteInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.airBarInstData, 0, this.curAirBarCount * NOTE_INSTANCE_FLOATS);
      gl.drawElementsInstanced(gl.TRIANGLES, this.noteIndexCount, gl.UNSIGNED_SHORT, 0, this.curAirBarCount);
      drawCalls++;
    }

    if (this.curChevronCount > 0) {
      gl.useProgram(this.chevronProg);
      gl.uniformMatrix4fv(this.uChevron.uViewProj, false, this.camera.viewProj);
      gl.uniform1f(this.uChevron.uWallZ, wallZ);
      gl.uniform1f(this.uChevron.uWallEnabled, wallEnabled);
      gl.uniform1f(this.uChevron.uWallFeather, SPACE.FIELD_WALL_FEATHER);
      gl.bindVertexArray(this.chevronVao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.chevronInstVbo);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.chevronInstData, 0, this.curChevronCount * AIR_INSTANCE_FLOATS);
      gl.drawElementsInstanced(gl.TRIANGLES, this.chevronIndexCount, gl.UNSIGNED_SHORT, 0, this.curChevronCount);
      drawCalls++;
    }
    return drawCalls;
  }

  /** The judge line lies below the Hold / Slide bodies, which add their light onto it. */
  private drawGoalLine(): number {
    const gl = this.gl;
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.barlineProg);
    gl.uniformMatrix4fv(this.uBarline.uViewProj, false, this.camera.viewProj);
    gl.uniform1f(this.uBarline.uWallEnabled, 0);
    gl.uniform1i(this.uBarline.uRibbonArray, 0);
    gl.uniform1f(this.uBarline.uHasAssets, 1);
    gl.uniform3f(this.uBarline.uLineGeometry, GOAL_LINE_HALF_DEPTH, 0.0001, GOAL_LINE_V_INSET);
    gl.uniform1f(this.uBarline.uBarlineLayer, GOAL_LINE_LAYER);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.texRibbonArray);
    gl.bindVertexArray(this.barlineVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.barlineInstVbo);
    this.barlineData[0] = SPACE.Z_JUDGE;
    this.barlineData[1] = 1; // The goal line always uses its native SVO depth.
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.barlineData, 0, 2);
    gl.bindSampler(0, this.lineSampler);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, 1);
    gl.bindSampler(0, null);
    return 1;
  }

  /** Loops the ring and lightning of every held Slide at the judge line; Holds have none. */
  private emitHeldEffects(curFrame: number): void {
    const keep = this.effects?.slideKeep;
    const notes = this.arcadeNotes;
    if (!keep || !notes) return;
    for (let i = 0; i < notes.heldCount; i++) {
      const o = i * HELD_SPAN_FLOATS;
      const spans = notes.heldSpans;
      if (spans[o + 3] !== HeldKind.SLIDE) continue;
      const age = Math.max(0, curFrame - spans[o + 4]) % keep.frames;
      this.effectBatcher.emit(keep, 0, age, calcPosXCenter(spans[o], spans[o + 1]), 0, SPACE.Z_JUDGE);
    }
  }

  private resetEffects(): void {
    this.effectPool.reset();
    this.lastBackgroundFrame = -9999;
    this.flickMirrored = false;
    this.airLights.fill(0);
  }

  /** Infrared sensor lights while a hand is in the air, fading in and out like their game effects. */
  private emitAirLights(state: RenderFrameState): void {
    const effects = this.effects;
    if (!effects) return;
    const airMask = state.input.airMask;
    // Autoplay has no hand to show.
    const held = state.snapshot.mode !== 'autoplay' && (airMask !== 0 || (this.arcadeNotes?.isAirHeld ?? false));
    let beams = 0;
    if (held) {
      const sensor = airMask === 0 ? 0 : 31 - Math.clz32(airMask);
      beams = AIR_BEAMS_BY_SENSOR[Math.min(sensor, AIR_BEAMS_BY_SENSOR.length - 1)];
    }
    const step = Math.max(0, state.curFrame - this.airLightsFrame);
    this.airLightsFrame = state.curFrame;

    const lights = this.airLights;
    for (let i = 0; i < lights.length; i++) {
      const lit = i < 2 ? held : (beams & (1 << (i - 2))) !== 0;
      const delta = step / (i === 1 ? AIR_KEEP_FADE_FRAMES : AIR_BEAM_FADE_FRAMES);
      // The glow plane appears at once and only its end fades.
      lights[i] = lit ? (i === 0 ? 1 : Math.min(1, lights[i] + delta)) : Math.max(0, lights[i] - delta);
      const effect = i === 0 ? effects.airFloat : i === 1 ? effects.airKeep : effects.airBeams[i - 2];
      if (!effect || lights[i] <= 0) continue;
      // Only the track glow is authored at the origin.
      const y = i === 1 ? STANDARD_AIR_WORLD_Y : 0;
      this.effectBatcher.emit(effect, 0, 0, 0, y, i === 1 ? SPACE.Z_JUDGE : 0, 1, lights[i]);
    }
  }

  private drawSparks(): number {
    const live = this.liveSparks;
    if (live === 0) return 0;
    const gl = this.gl;
    const view = this.camera.view;
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(this.particleProg);
    gl.uniformMatrix4fv(this.uParticle.uViewProj, false, this.camera.viewProj);
    gl.uniform3f(this.uParticle.uCamRight, view[0], view[4], view[8]);
    gl.uniform3f(this.uParticle.uCamUp, view[1], view[5], view[9]);
    gl.bindVertexArray(this.particleVao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.particleInstVbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.particlePool.instanceData, 0, live * PARTICLE_INSTANCE_FLOATS);
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, live);
    return 1;
  }

  private spawnHitEffects(ev: JudgeEvent, effects: EffectLibrary, isAutoplay: boolean): void {
    const grade = ev.grade >= GRADE_JCR ? 0 : ev.grade === GRADE_JUSTICE ? 1 : 2;
    const pool = this.effectPool;
    const start = ev.frame + (isAutoplay ? AUTOPLAY_EFFECT_DELAY : 0);
    const x = calcPosXCenter(ev.lane, ev.width);
    const z = SPACE.Z_JUDGE;
    const front = EffectLayer.FRONT;
    const note = this.chart?.notes[ev.noteId];
    const source = note && note.id === ev.noteId ? note : undefined;
    let effect: CompiledEffect | null = null;
    let y = 0;
    let scaleX = 1;

    // Which effects a judgement starts follows the game's NotesEffectTable; an avoided Mine starts those of a Tap.
    switch (ev.category === 'MINE' && ev.grade !== GRADE_GUILTY ? 'TAP' : ev.category) {
      case 'MINE':
        effect = effects.mine;
        break;
      case 'HOLD_TICK':
      case 'SLIDE_TICK':
        effect = effects.tap[grade];
        break;
      case 'AIR_HOLD_TICK':
        effect = effects.tap[grade];
        y = STANDARD_AIR_WORLD_Y;
        break;
      case 'AIR_SLIDE_TICK':
        return;
      case 'AIR': {
        const direction = source?.airDirection;
        effect = effects.air(direction === 'ADW' || direction === 'ADL' || direction === 'ADR', grade, ev.width);
        scaleX = effects.airScale(ev.width);
        break;
      }
      case 'AIR_ACTION':
        effect = isLastAirAction(ev, source, this.chart?.judgeTicks[ev.tickId]) ? effects.airAction[grade] : effects.tap[grade];
        // Only Air Slides carry a height of their own.
        y = source?.airType === 8 ? airHeightToWorldY(ev.height) : STANDARD_AIR_WORLD_Y;
        pool.spawn(
          effects.airSection(ev.width), front, start, ev.tickId,
          x, y + AIR_SECTION_Y - STANDARD_AIR_WORLD_Y, z, effects.airSectionScale(ev.width),
        );
        pool.spawn(effects.airKeyBeam, front, ev.frame, ev.tickId, x, y - 2 * STANDARD_AIR_WORLD_Y, z);
        break;
      case 'AIR_CRUSH_TICK':
        // chu_ef_airlad_bombfin: 120 (Justice) and 130 (Attack) are empty.
        // Only 110 has drawable descendants. Judgement text is independent.
        if (ev.grade < GRADE_JCR) return;
        // The effect is authored around the standard Air height.
        effect = effects.airCrush;
        y = airHeightToWorldY(ev.height) - STANDARD_AIR_WORLD_Y;
        break;
      case 'FLICK': {
        // 0x1c1ee14 maps state 3 to FlickNone, then 4/5 to FlickLeft/Right.
        if (!isAutoplay && ev.flickMotion === 'NONE') {
          effect = effects.tap[grade];
          break;
        }
        const mirrored = isAutoplay ? this.flickMirrored : (ev.flickMotion ?? source?.flickDirection) === 'R';
        if (isAutoplay) this.flickMirrored = !this.flickMirrored;
        effect = effects.flick[grade];
        scaleX = mirrored ? -1 : 1;
        this.flipbookPool?.spawn(FLICK_SHEETS[grade], start, x, 0, z, mirrored);
        break;
      }
      default:
        this.flipbookPool?.spawn(TAP_SHEETS[grade], start, x, 0, z);
        // The EX flag also selects Chara for long heads (0xc4e521 and 0xc32cad).
        const exHead = (ev.category === 'HOLD_HEAD' || ev.category === 'SLIDE_HEAD') && source?.isEx;
        if (ev.category !== 'EXTAP' && !exHead) {
          effect = effects.tap[grade];
          break;
        }
        effect = effects.exTap;
        // Background effects carry their own world position; chords share one.
        if (ev.frame - this.lastBackgroundFrame >= BACKGROUND_INTERVAL_FRAMES) {
          this.lastBackgroundFrame = ev.frame;
          const background = effects.exTapBackground[source?.exDirection ?? 'UP'];
          pool.spawn(background, EffectLayer.BACK, start, ev.tickId, 0, 0, 0);
        }
    }
    pool.spawn(effect, front, start, ev.tickId, x, y, z, scaleX);
  }

  private collectNoteGeometry(
    chart: ChartData,
    note: NoteData,
    visualFrame: number,
    visualMs: number,
    speedValue: number,
    applyOffset: boolean,
    applyDcm: boolean,
    glowPhase: number,
    isAutoplay: boolean,
    groundMask32: number,
    airMask: number,
    holdLoopActive: boolean,
    slideLoopActive: boolean,
    airHoldLoopActive: boolean,
  ): number {
    let visibleCount = 0;
    const singleNoteZMax = isAutoplay ? SPACE.Z_JUDGE + 2.0 : SPACE.Z_JUDGE + 14.0;

    // 1. Standalone AirCrush (ALD)
    if (note.noteType === 9) {
      const dfStart = getEffectiveDeltaFrame(chart, note.timelineId, visualMs, note.msec);
      const dfEnd = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec);
      const zStart = calcPosZ(dfStart, speedValue, getDcmMultiplier(chart, visualFrame, dfStart, applyOffset, applyDcm));
      const zEnd = calcPosZ(dfEnd, speedValue, getDcmMultiplier(chart, visualFrame, dfEnd, applyOffset, applyDcm));

      if (Math.min(zStart, zEnd) <= SPACE.RIBBON_CLIP_Z_MAX && Math.max(zStart, zEnd) >= SPACE.RIBBON_CLIP_Z_MIN) {
        const railZMax = visualMs >= note.msec ? SPACE.Z_JUDGE : SPACE.RIBBON_CLIP_Z_MAX;
        this.airRibbonBatcher.emitAirCrushRails(
          chart,
          note,
          visualFrame,
          visualMs,
          speedValue,
          applyOffset,
          applyDcm,
          SPACE.RIBBON_CLIP_Z_MIN,
          railZMax,
        );

        const nodes = note.airCrushNodes;
        if (nodes && nodes.length >= 2) {
          const hex = AIR_COLOR_PALETTE[note.airCrushColor ?? 'DEF'] ?? AIR_COLOR_PALETTE.DEF;
          unpackRgbHex(note.airCrushColor === 'NON' ? 0x00d8ff : hex, this.colorScratch);
          const ticks = note.airCrushTicks;
          if (ticks && ticks.length > 0) {
            let seg = 0;
            const lastSeg = nodes.length - 2;
            for (let k = 0; k < ticks.length; k++) {
              const rt = ticks[k];
              while (seg < lastSeg && rt > nodes[seg + 1].resTick) {
                seg++;
              }
              const a = nodes[seg];
              const b = nodes[seg + 1];
              const segSpan = Math.max(1, b.resTick - a.resTick);
              const u = Math.max(0, Math.min(1, (rt - a.resTick) / segSpan));
              const tMs = a.msec + (b.msec - a.msec) * u;
              const tDf = getEffectiveDeltaFrame(chart, a.timelineId, visualMs, tMs);
              const tz = calcPosZ(tDf, speedValue, getDcmMultiplier(chart, visualFrame, tDf, applyOffset, applyDcm));
              if (tz < SPACE.VISIBILITY_Z_MIN || tz > singleNoteZMax) continue;
              const lane = a.lane + (b.lane - a.lane) * u;
              const width = a.width + (b.width - a.width) * u;
              const height = a.height + (b.height - a.height) * u;
              const fadePast = tz > SPACE.Z_JUDGE ? Math.max(0, 1 - (tz - SPACE.Z_JUDGE) / 14.0) : 1.0;

              this.curAirBarCount = this.pushNoteInstance(
                this.airBarInstData,
                this.curAirBarCount,
                MAX_AIR_INSTANCES,
                calcPosXCenter(lane, width),
                airHeightToWorldYBar(height),
                tz,
                width * SPACE.LANE_WIDTH * 0.5,
                NOTE_STYLE.AIR_ACTION,
                0.68,
                0.8,
                1.25,
                this.colorScratch[0],
                this.colorScratch[1],
                this.colorScratch[2],
                0.95 * fadePast,
              );
              visibleCount++;
            }
          }
        }
      }
      return visibleCount;
    }

    // 2. Ground Note head / body / tail
    const dfHead = getEffectiveDeltaFrame(chart, note.timelineId, visualMs, note.msec);
    const zHead = calcPosZ(dfHead, speedValue, getDcmMultiplier(chart, visualFrame, dfHead, applyOffset, applyDcm));

    const dfTail =
      note.endMsec !== note.msec
        ? getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.endMsec)
        : dfHead;
    const zTail =
      note.endMsec !== note.msec
        ? calcPosZ(dfTail, speedValue, getDcmMultiplier(chart, visualFrame, dfTail, applyOffset, applyDcm))
        : zHead;

    const minGroundZ = Math.min(zHead, zTail);
    const maxGroundZ = Math.max(zHead, zTail);

    if (minGroundZ <= SPACE.RIBBON_CLIP_Z_MAX && maxGroundZ >= SPACE.RIBBON_CLIP_Z_MIN) {
      const headVisible = zHead >= SPACE.VISIBILITY_Z_MIN && zHead <= singleNoteZMax;
      const tailVisible = zTail >= SPACE.VISIBILITY_Z_MIN && zTail <= singleNoteZMax;
      const headAlpha = zHead > SPACE.Z_JUDGE ? Math.max(0, 1 - (zHead - SPACE.Z_JUDGE) / 14.0) : 1.0;
      const tailAlpha = zTail > SPACE.Z_JUDGE ? Math.max(0, 1 - (zTail - SPACE.Z_JUDGE) / 14.0) : 1.0;

      if (note.noteType === 0) {
        // TAP / ExTap / Ground parent with attached AirHold/AirSlide (`ntt_ahtap_XX`)
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.isEx ? NOTE_STYLE.EXTAP : NOTE_STYLE.TAP,
            1.0,
            1.0,
            note.isEx ? 1.25 : 1.0,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 4) {
        // FLICK (`ntt_flick_XX` metallic silver pill + cyan center block, NO directional arrow!)
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.flickDirection === 'R' ? NOTE_STYLE.FLICK_R : NOTE_STYLE.FLICK_L,
            1.05,
            1.0,
            1.1,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 11) {
        // MINE / DAMAGE (`ntt_dmg_XX` + tilted -30 deg crackling lightning `ntt_dmg_biri04` & `ntt_dmg_birief01`)
        if (headVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.05,
            zHead,
            note.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.MINE,
            0.85,
            0.9,
            1.0,
            1, 1, 1, headAlpha,
          );
          visibleCount++;
        }
      } else if (note.noteType === 1) {
        // HOLD / ExHold
        const inProgress = visualMs >= note.msec && visualMs <= note.endMsec;
        const isHeld =
          inProgress &&
          (isAutoplay ||
            (groundMask32 !== 0
              ? this.isGroundMaskTouchingSpan(groundMask32, note.lane, note.width)
              : holdLoopActive));
        const clipAtJudge = isHeld;
        this.groundRibbonBatcher.emitGroundHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, clipAtJudge,
        );

        const headZDraw = inProgress ? SPACE.Z_JUDGE : zHead;
        if (headZDraw >= SPACE.VISIBILITY_Z_MIN && headZDraw <= singleNoteZMax) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.lane, note.width),
            0.08,
            headZDraw,
            note.width * SPACE.LANE_WIDTH * 0.5,
            note.isEx && !inProgress ? NOTE_STYLE.EXTAP : NOTE_STYLE.HOLD,
            1.0,
            1.0,
            isHeld ? calcActiveHoldGlow(glowPhase) : 1.0,
            1, 1, 1, inProgress && !isHeld ? 0.55 : headAlpha,
          );
          visibleCount++;
        }
        if (tailVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            0.08,
            zTail,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.HOLD,
            0.72,
            0.68,
            1.0,
            1, 1, 1, tailAlpha,
          );
        }
      } else if (note.noteType === 2) {
        // SLIDE (SLD / SXD / SLC / SXC)
        const inProgress = visualMs >= note.msec && visualMs <= note.endMsec;
        let headLane = note.lane;
        let headWidth = note.width;
        if (inProgress && note.slideNodes && note.slideNodes.length > 0) {
          sampleSlideLaneWidthInto(note.slideNodes, visualMs, this.slideSampleScratch);
          headLane = this.slideSampleScratch.lane;
          headWidth = this.slideSampleScratch.width;
        }
        const isHeld =
          inProgress &&
          (isAutoplay ||
            (groundMask32 !== 0
              ? this.isGroundMaskTouchingSpan(groundMask32, headLane, headWidth)
              : slideLoopActive));
        const clipAtJudge = isHeld;
        this.groundRibbonBatcher.emitGroundSlide(
          chart,
          note,
          visualFrame,
          visualMs,
          speedValue,
          applyOffset,
          applyDcm,
          isHeld,
          glowPhase,
          clipAtJudge,
        );

        const headZDraw = inProgress ? SPACE.Z_JUDGE : zHead;
        if (headZDraw >= SPACE.VISIBILITY_Z_MIN && headZDraw <= singleNoteZMax) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(headLane, headWidth),
            0.08,
            headZDraw,
            headWidth * SPACE.LANE_WIDTH * 0.5,
            note.isEx && !inProgress ? NOTE_STYLE.EXTAP : NOTE_STYLE.SLIDE,
            1.0,
            1.0,
            isHeld ? calcActiveHoldGlow(glowPhase) : 1.0,
            1, 1, 1, inProgress && !isHeld ? 0.55 : headAlpha,
          );
          visibleCount++;
        }

        if (tailVisible) {
          this.curGroundNoteCount = this.pushNoteInstance(
            this.noteInstData,
            this.curGroundNoteCount,
            MAX_NOTE_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            0.08,
            zTail,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.SLIDE,
            0.72,
            0.68,
            1.0,
            1, 1, 1, tailAlpha,
          );
        }
      }
    }

    // 3. Attached Air (airType 3 = AIR, 5 = AHD/AHX, 8 = ASD/ASC)
    if (note.airType !== 0) {
      const airStartZ = zTail;
      if (airStartZ >= SPACE.VISIBILITY_Z_MIN && airStartZ <= singleNoteZMax) {
        const dirParams = getAirDirectionParams(note.airDirection);
        const centerX = calcPosXCenter(note.endLane, note.endWidth);
        const noteW = note.endWidth * SPACE.LANE_WIDTH;
        const airFade = airStartZ > SPACE.Z_JUDGE ? Math.max(0, 1 - (airStartZ - SPACE.Z_JUDGE) / 14.0) : 1.0;

        // Procedural fallback Air stems & chevrons
        const defaultHex = dirParams.flipY < 0 ? 0xff2ea6 : 0x1ce878;
        const customHex = note.airColor && note.airColor !== 'DEF' ? AIR_COLOR_PALETTE[note.airColor] : undefined;
        unpackRgbHex(customHex ?? defaultHex, this.colorScratch);
        const cr = this.colorScratch[0];
        const cg = this.colorScratch[1];
        const cb = this.colorScratch[2];

        const chevY =
          note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length > 0
            ? Math.max(4.5, airHeightToWorldY(note.airSlideNodes[0].height))
            : note.airType === 5
              ? STANDARD_AIR_WORLD_Y * 0.65
              : STANDARD_AIR_WORLD_Y * 0.58;
        const stemH =
          note.airType === 5 ? STANDARD_AIR_WORLD_Y - 0.2 : Math.max(2.5, chevY - 1.2);

        this.curStemCount = this.pushAirInstance(
          this.stemInstData,
          this.curStemCount,
          MAX_AIR_INSTANCES,
          centerX,
          0.2,
          airStartZ,
          0,
          Math.max(0.55, noteW * 0.08),
          stemH,
          0.55,
          1,
          cr, cg, cb, 0.78 * airFade,
        );

        this.curChevronCount = this.pushAirInstance(
          this.chevronInstData,
          this.curChevronCount,
          MAX_AIR_INSTANCES,
          centerX,
          chevY,
          airStartZ,
          dirParams.tiltRad,
          Math.max(3.4, noteW * 0.72),
          6.8,
          1.0,
          dirParams.flipY,
          cr, cg, cb, 0.96 * airFade,
        );
        visibleCount++;
      }

      if (note.airType === 5 && note.airEndMsec !== undefined) {
        const inProgress = visualMs >= note.endMsec && visualMs <= note.airEndMsec;
        const isHeld =
          inProgress && (isAutoplay || (airMask !== 0 ? true : airHoldLoopActive));
        const clipAtJudge = visualMs >= note.endMsec;
        this.shadowBatcher.emitAirHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, true, false, clipAtJudge,
        );
        this.airRibbonBatcher.emitAirHold(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, false, true, clipAtJudge,
        );

        const hex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0xff2ea6;
        unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? hex : 0xff42b8, this.colorScratch);
        const yBar = STANDARD_AIR_WORLD_Y + SPACE.AIR_BAR_Y_OFFSET;

        if (inProgress) {
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(note.endLane, note.endWidth),
            yBar,
            SPACE.Z_JUDGE,
            note.endWidth * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            isHeld ? calcActiveHoldGlow(glowPhase) : 0.9,
            this.colorScratch[0], this.colorScratch[1], this.colorScratch[2],
            isHeld ? 0.96 : 0.52,
          );
          visibleCount++;
        }

        if (note.airHoldNodes) {
          for (let j = 0; j < note.airHoldNodes.length; j++) {
            const ahn = note.airHoldNodes[j];
            if (!ahn.hasAction) continue;
            const dfA = getEffectiveDeltaFrame(chart, ahn.timelineId, visualMs, ahn.msec);
            const zA = calcPosZ(dfA, speedValue, getDcmMultiplier(chart, visualFrame, dfA, applyOffset, applyDcm));
            if (zA < SPACE.VISIBILITY_Z_MIN || zA > singleNoteZMax) continue;
            this.curAirBarCount = this.pushNoteInstance(
              this.airBarInstData,
              this.curAirBarCount,
              MAX_AIR_INSTANCES,
              calcPosXCenter(note.endLane, note.endWidth),
              yBar,
              zA,
              note.endWidth * SPACE.LANE_WIDTH * 0.5,
              NOTE_STYLE.AIR_ACTION,
              0.72,
              0.85,
              1.2,
              this.colorScratch[0], this.colorScratch[1], this.colorScratch[2], 0.96,
            );
          }
        }
        if (note.airEndAction) {
          const dfE = getEffectiveDeltaFrame(chart, note.endTimelineId, visualMs, note.airEndMsec);
          const zE = calcPosZ(dfE, speedValue, getDcmMultiplier(chart, visualFrame, dfE, applyOffset, applyDcm));
          if (zE >= SPACE.VISIBILITY_Z_MIN && zE <= singleNoteZMax) {
            this.curAirBarCount = this.pushNoteInstance(
              this.airBarInstData,
              this.curAirBarCount,
              MAX_AIR_INSTANCES,
              calcPosXCenter(note.endLane, note.endWidth),
              yBar,
              zE,
              note.endWidth * SPACE.LANE_WIDTH * 0.5,
              NOTE_STYLE.AIR_ACTION,
              0.72,
              0.85,
              1.2,
              this.colorScratch[0], this.colorScratch[1], this.colorScratch[2], 0.96,
            );
          }
        }
      } else if (note.airType === 8 && note.airSlideNodes && note.airSlideNodes.length >= 2) {
        const airEnd = note.airEndMsec ?? note.airSlideNodes[note.airSlideNodes.length - 1].msec;
        const inProgress = visualMs >= note.endMsec && visualMs <= airEnd;
        const isHeld =
          inProgress && (isAutoplay || (airMask !== 0 ? true : airHoldLoopActive));
        const clipAtJudge = visualMs >= note.endMsec;
        this.shadowBatcher.emitAirSlide(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, true, false, clipAtJudge,
        );
        this.airRibbonBatcher.emitAirSlide(
          chart, note, visualFrame, visualMs, speedValue, applyOffset, applyDcm, isHeld, glowPhase, false, true, clipAtJudge,
        );

        const hex = AIR_COLOR_PALETTE[note.airColor ?? 'DEF'] ?? 0xff42b8;
        unpackRgbHex(note.airColor && note.airColor !== 'DEF' ? hex : 0xff42b8, this.colorScratch);
        const nodes = note.airSlideNodes;

        if (inProgress) {
          sampleAirSlideStateInto(nodes, visualMs, this.airSlideSampleScratch);
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(this.airSlideSampleScratch.lane, this.airSlideSampleScratch.width),
            airHeightToWorldYBar(this.airSlideSampleScratch.height),
            SPACE.Z_JUDGE,
            this.airSlideSampleScratch.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            isHeld ? calcActiveHoldGlow(glowPhase) : 0.9,
            this.colorScratch[0], this.colorScratch[1], this.colorScratch[2],
            isHeld ? 0.96 : 0.52,
          );
          visibleCount++;
        }

        for (let j = 1; j < nodes.length; j++) {
          const asn = nodes[j];
          if (!asn.isRelay) continue;
          const dfA = getEffectiveDeltaFrame(chart, asn.timelineId, visualMs, asn.msec);
          const zA = calcPosZ(dfA, speedValue, getDcmMultiplier(chart, visualFrame, dfA, applyOffset, applyDcm));
          if (zA < SPACE.VISIBILITY_Z_MIN || zA > singleNoteZMax) continue;
          this.curAirBarCount = this.pushNoteInstance(
            this.airBarInstData,
            this.curAirBarCount,
            MAX_AIR_INSTANCES,
            calcPosXCenter(asn.lane, asn.width),
            airHeightToWorldYBar(asn.height),
            zA,
            asn.width * SPACE.LANE_WIDTH * 0.5,
            NOTE_STYLE.AIR_ACTION,
            0.72,
            0.85,
            1.2,
            this.colorScratch[0], this.colorScratch[1], this.colorScratch[2], 0.96,
          );
        }
      }
    }

    return visibleCount;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const gl = this.gl;

    this.releaseMsaa(this.fullMsaa);
    this.releaseMsaa(this.mediumMsaa);

    this.gpuTimer.dispose();
    this.mediumTarget?.dispose();
    this.lowTarget?.dispose();
    this.minimalTarget?.dispose();
    this.stageSceneRenderer.dispose();
    this.judgeRangePass.dispose();
    gl.deleteProgram(this.backdropProg);
    gl.deleteProgram(this.stageParticleProg);
    gl.deleteProgram(this.deckProg);
    gl.deleteProgram(this.barlineProg);
    gl.deleteProgram(this.ribbonProg);
    gl.deleteProgram(this.noteProg);
    gl.deleteProgram(this.arcadeProg);
    gl.deleteProgram(this.chevronProg);
    gl.deleteProgram(this.wallProg);
    gl.deleteProgram(this.glyphProg);
    gl.deleteProgram(this.particleProg);

    gl.deleteVertexArray(this.emptyVao);
    gl.deleteVertexArray(this.stageParticleVao);
    gl.deleteVertexArray(this.deckVao);
    gl.deleteVertexArray(this.wallVao);
    gl.deleteVertexArray(this.barlineVao);
    gl.deleteVertexArray(this.ribbonVao);
    gl.deleteVertexArray(this.noteVao);
    for (const upload of [...this.noteUploads, this.backUpload, ...this.fieldUploads]) {
      gl.deleteVertexArray(upload.vao);
      gl.deleteBuffer(upload.vbo);
      gl.deleteBuffer(upload.ibo);
    }
    gl.deleteVertexArray(this.chevronVao);
    gl.deleteVertexArray(this.stemVao);
    gl.deleteVertexArray(this.glyphVao);
    gl.deleteVertexArray(this.particleVao);

    gl.deleteBuffer(this.stageParticleVbo);
    gl.deleteBuffer(this.deckVbo);
    gl.deleteBuffer(this.wallVbo);
    gl.deleteBuffer(this.barlineQuadVbo);
    gl.deleteBuffer(this.barlineInstVbo);
    gl.deleteBuffer(this.ribbonVbo);
    gl.deleteBuffer(this.ribbonIbo);
    gl.deleteBuffer(this.noteMeshVbo);
    gl.deleteBuffer(this.noteMeshIbo);
    gl.deleteBuffer(this.noteInstVbo);
    gl.deleteBuffer(this.chevronMeshVbo);
    gl.deleteBuffer(this.chevronMeshIbo);
    gl.deleteBuffer(this.chevronInstVbo);
    gl.deleteBuffer(this.stemMeshVbo);
    gl.deleteBuffer(this.stemMeshIbo);
    gl.deleteBuffer(this.stemInstVbo);
    gl.deleteBuffer(this.glyphVbo);
    gl.deleteBuffer(this.glyphIbo);
    gl.deleteBuffer(this.particleQuadVbo);
    gl.deleteBuffer(this.particleInstVbo);

    gl.deleteTexture(this.glyphTexture);
    gl.deleteTexture(this.texStageBackdrop);
    gl.deleteTexture(this.texFieldWall);
    gl.deleteTexture(this.texDeck);
    gl.deleteTexture(this.texStageParticles);
    gl.deleteTexture(this.texNotesAtlas);
    gl.deleteSampler(this.lineSampler);
    gl.deleteSampler(this.guide8Sampler);
    gl.deleteTexture(this.texRibbonArray);
    gl.deleteTexture(this.texFlipbookArray);
    gl.deleteTexture(this.texFxSprites);
    gl.deleteTexture(this.texArcadeGlyphs);
  }
}
