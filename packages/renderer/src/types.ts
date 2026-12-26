import type { ChartData, JudgeEvent, PlayOptions, SimulationSnapshot } from '@muniplay/core';

/** Alias for `@muniplay/core`'s ChartData IR to match the shared renderer contract. */
export type ChartIR = ChartData;

export type RendererBackendType = 'auto' | 'webgl2' | 'canvas2d';
export type AspectMode = 'locked-16-9' | 'wide-optical';

/** Official SDHD field-wall texture identifiers (`data/A000/ddsFieldWall`). */
export type FieldWallId = '0001' | '0002' | '0003';

/** Decoded image source compatible with both WebGL2 (`TexImageSource`) and Canvas2D (`CanvasImageSource`). */
export type AssetImageSource = HTMLImageElement | ImageBitmap;

export type FlipbookSheetName =
  | 'tap_atk'
  | 'tap_jcr'
  | 'tap_jus'
  | 'flick_jus'
  | 'flick_atk'
  | 'flick_jcr';

export interface NoteAtlasRect {
  x: number;
  y: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
  baseLaneWidth: number;
  worldHalfWidth: number;
}

export type NoteAirColor = string | undefined;

/** One textured shape of a note model (`x, y, z, u, v, alpha` per vertex, judge line at z = 0). */
export interface NoteModelPartData {
  role: string;
  blend: 'alpha' | 'additive' | 'multiply';
  rect: [number, number, number, number];
  verts: number[];
  indices: number[];
}

export interface NotesAtlasMetadata {
  image: string;
  width: number;
  height: number;
  padding: number;
  uniqueTextures: number;
  entryCount: number;
  rects: Record<string, NoteAtlasRect>;
  /** Model family -> lane-width bucket -> parts. */
  meshes: Record<string, Record<string, NoteModelPartData[]>>;
}

export interface RibbonLayerEntry {
  name: string;
  layerIndex: number;
  file: string;
  source: string;
  origWidth: number;
  origHeight: number;
}

export interface AirLadderColorEntry {
  band: number;
  v0: number;
  v1: number;
  vCenter: number;
  rgb: [number, number, number];
}

export interface RibbonLayerMap {
  layerWidth: number;
  layerHeight: number;
  layerCount: number;
  layers: RibbonLayerEntry[];
  byName: Record<string, number>;
  airLadderColorV: Record<string, AirLadderColorEntry>;
}

export interface FlipbookSheetMeta {
  file: string;
  width: number;
  height: number;
  cols: number;
  /** Sheet cell shown on each 60 fps frame; -1 is an empty frame. */
  sequence: number[];
  worldSize: number;
  yOffset: number;
}

export interface FlipbooksMetadata {
  sheets: Record<FlipbookSheetName, FlipbookSheetMeta> & Record<string, FlipbookSheetMeta>;
}

export interface FxSpriteRect {
  x: number;
  y: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

/** Particle emitter of a baked effect; lengths in world units, times in 60 fps frames. */
export interface EffectEmitterData {
  /** [frame, rgba, rgba] keys over a particle's age; each particle mixes the two colours. */
  colors: number[][];
  /** [frame, width factor, height factor] keys. */
  sizes: number[][];
  /** [min xyz, max xyz, type] per entry; type 1 accelerates. */
  velocity: number[][];
  /** [min xyz, max xyz] per entry, not affected by the speed curve. */
  drift: number[][];
  /** [frame, velocity factor] keys. */
  speed: number[][];
  /** 0 sphere, 1 upper hemisphere, 2 box, 3 ring. */
  shape: number;
  extent: number[];
  max: number;
  interval: number;
  count: number;
  /** Frames the emitter stays active, or -1. */
  emitFrames: number;
  /** Particle lifetime, or -1. */
  life: number;
  size: number[];
  height: number[] | null;
  rotation: number[];
  local: boolean;
}

/** One textured mesh or emitter of an effect with its baked per-frame transform, uv and colour. */
export interface EffectLeafData {
  rect: [number, number, number, number];
  start: number;
  records: number[];
  verts?: number[];
  indices?: number[];
  emitter?: EffectEmitterData;
}

export interface FxSpritesMetadata {
  image: string;
  width: number;
  height: number;
  spriteCount: number;
  sprites: Record<string, FxSpriteRect>;
  /** Effect -> random variants -> leaves. */
  effects?: Record<string, EffectLeafData[][]>;
}

export interface ArcadeGlyphSubRect {
  x: number;
  y: number;
  w: number;
  h: number;
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

export interface ArcadeGlyphEntry extends ArcadeGlyphSubRect {
  digits?: number;
  subRects?: Record<string, ArcadeGlyphSubRect>;
}

export interface ArcadeGlyphsMetadata {
  image: string;
  width: number;
  height: number;
  glyphCount: number;
  glyphs: Record<string, ArcadeGlyphEntry>;
}

export interface UvcHermiteKeyframe {
  frame: number;
  value: number;
  slope: number;
}

export interface UvcHermiteTrack {
  type: 'hermiteU16' | 'hermiteF32';
  keyframes: UvcHermiteKeyframe[];
}

export interface UvcLutTrack {
  type: 'lutU16' | 'lutF32';
  values: number[];
}

export type UvcTrack = UvcHermiteTrack | UvcLutTrack;

export interface UvcCurveData {
  name: string;
  fps: number;
  loop: boolean;
  durationFrames: number;
  targets: string[];
  tracks: UvcTrack[];
  luts: Record<string, number[]>;
}

export interface UvcCurveBank {
  fps: number;
  curves: Record<string, UvcCurveData>;
}

export interface FieldWallManifestEntry {
  file: string;
  width: number;
  height: number;
}

/** Colours and textures of the lane deck model that belongs to a stage. */
/** Lane deck of a stage: colours for the shared deck model, or a baked image of its own one. */
export interface StageFieldLook {
  sideTint: [number, number, number];
  mainTint: [number, number, number];
  deck: string | null;
  /** The deck darkens the stage behind it instead of hiding it (all but a few stages; default true). */
  multiply?: boolean;
}

/** Endless particle emitters of a stage with the camera they are seen through (column-major). */
export interface StageParticlesData {
  image: string;
  view: number[];
  projection: number[];
  emitters: {
    rect: [number, number, number, number];
    record: number[];
    opacity: number;
    additive: boolean;
    emitter: EffectEmitterData;
  }[];
}

/** Live 3D stage scene files (`scene.json` + `scene.bin` + `scene/tex_*.png`). */
export interface StageSceneRef {
  metadata: string;
  bin: string;
  loopFrames?: number;
  vertexCount?: number;
  indexCount?: number;
  textures?: number;
}

export interface StageSceneBucket {
  blend: number; // 0 opaque, 1 alpha and additive (per vertex flag), 3 subtractive, 4 multiply
  twoSided: boolean;
  start: number;
  count: number;
}

/** Tracks run in one state of their node (`s`), or all the time when `s` is -1. */
export interface StageTransformOp {
  s: number;
  k: number; // 0 constant, 1 linear, 2 swing, 3 eased goals, 4 curves
  p: number; // 0 translation, 1 rotation in degrees, 2 scale
  /** Constant [xyz]; linear [velocity, acceleration]; swing [end a, end b]; goals [xyz, frames, ease, power]*. */
  v: number[];
  period?: number;
  from?: number;
  to?: number;
  channels?: (number[] | null)[];
}

export interface StageColorTrack {
  s: number;
  mask: number;
  /** [r, g, b, a, frames, pulse period] per key; every key fades from the colour before it. */
  keys: number[];
  loop?: boolean;
  init?: number[];
}

export interface StageSceneNode {
  parent: number;
  /** [frame, state] pairs in time order. */
  states?: number[];
  ops?: StageTransformOp[];
  color: number[];
  colors?: StageColorTrack[];
}

export interface StageTrackPlay {
  s: number;
  speed: number;
  from: number;
  to: number; // -1: the clip's end
  loop: boolean;
}

export interface StageSceneRig {
  node: number;
  plays: StageTrackPlay[];
  length: number;
  joints: {
    parent: number;
    above?: number[];
    /** Translation, scale and quaternion of the stored pose. */
    rest: number[];
    curves?: (number[] | null)[];
  }[];
}

/** A matrix vertices attach to: a node, or a joint of a rig; `bind` is applied first. */
export interface StageScenePose {
  node?: number;
  rig?: number;
  joint?: number;
  bind?: number[];
}

export interface StageSceneSlot {
  node: number;
  uv?: { s: number; k: number; layer?: number; v: number[] }[];
  clip?: {
    plays: StageTrackPlay[];
    length: number;
    layers: [(number[] | null)[] | null, (number[] | null)[] | null];
  };
}

export interface StageSceneSprite {
  node: number;
  slot: number;
  image: number;
  blend: number;
  /** x, y, width, height on a 1920x1080 screen. */
  rect: number[];
  /** Drawn over the 3D scene instead of behind it. */
  front: boolean;
}

export interface StageSceneMetadata {
  version: number;
  vertexCount: number;
  indexCount: number;
  textures: { small: string[]; large: string[]; images: string[] };
  /** Parents come before their children. */
  nodes: StageSceneNode[];
  poses: StageScenePose[];
  rigs: StageSceneRig[];
  slots: StageSceneSlot[];
  sprites: StageSceneSprite[];
  buckets: StageSceneBucket[];
  camera: { eye: number; target: number; fov: number };
  ambient: number | null;
  lights: number[];
  rims: { node: number; power: number; intensity: number }[];
  fog: { node: number; params: number[] } | null;
  /** Saturation, brightness, contrast, gamma, power. */
  filter: number[];
  /** Threshold and intensity of the glow. */
  bloom: [number, number] | null;
}

/** Decoded live stage scene ready for GPU upload. */
export interface StageSceneAsset {
  meta: StageSceneMetadata;
  bin: ArrayBuffer;
  textures: { small: AssetImageSource[]; large: AssetImageSource[]; images: AssetImageSource[] };
}

export interface StageManifestEntry {
  particles?: StageParticlesData | null;
  field?: StageFieldLook;
  name: string;
  notesFieldLine: string;
  backdrop: string;
  scene?: StageSceneRef | null;
  metadata: string;
}

export interface StageMetadata {
  stageId: string;
  name: string;
  notesFieldLine: string;
  barlineLayer: string;
  fieldLineLayer: string;
  backdrop: string;
  width: number;
  height: number;
}

/** Extracted game font: `metrics` is `advance, left, top, w, h` per entry of `codes`. */
export interface HudBitmapFontData {
  /** Pixels from the top of a line to its baseline. */
  ascent: number;
  codes: readonly number[];
  metrics: readonly number[];
  /** Base64 of 4-bit coverage, high nibble first, each glyph padded to a multiple of 3 bytes. */
  alpha: string;
}

export interface HudTextureMeta {
  file: string;
  width: number;
  height: number;
}

/** One cast of a baked Surfride animation; children compose with their parent's transform. */
export interface HudClipNode {
  /** Parent index, always lower than the node's own, or -1. */
  p: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  /** Rotation in degrees. */
  r?: number;
  /** Alpha; 1 when omitted. */
  a?: number;
  /** 1 when the parent's scale moves the cast without resizing it. */
  ns?: number;
  /** 0 when hidden by default. */
  d?: number;
  w?: number;
  h?: number;
  /** Pivot inside the image. */
  px?: number;
  py?: number;
  /** Atlas sprites selectable by crop index `c`. */
  s?: number[];
  c?: number;
  add?: number;
  /** Bit 0 mirrors horizontally, bit 1 vertically. */
  flip?: number;
  /** Wipe mask windows `[l, t, r, b]` blended by track `m`. */
  mask?: number[][];
  maskSprite?: number;
  /** Additive silhouettes whose intensity follows `k`. */
  glow?: Array<{ s: number; k: number[] }>;
  role?: string;
  /** Tracks as flattened `[frame, value, interpolation, in, out]` keys. */
  k?: Record<string, number[]>;
}

export interface HudClipData {
  length: number;
  nodes: HudClipNode[];
}

export interface HudClipSheet {
  clips: Record<string, HudClipData>;
  /** `[x, y, w, h]` in the `clips` HUD texture. */
  sprites: number[][];
}

export interface HudLayoutMetadata {
  designResolution: {
    width: number;
    height: number;
  };
  textures: Record<string, HudTextureMeta>;
  /** Game bitmap fonts keyed by point size (`14 | 18 | 24 | 32`). */
  fonts?: Record<string, HudBitmapFontData>;
  /** Song start / end animations; absent in packs extracted before they existed. */
  clips?: HudClipSheet;
}

export interface OfficialChartManifestEntry {
  musicId: string;
  title: string;
  artist: string;
  stageId: string;
  jacket: string;
  bgmFile: string | null;
  metadata: string;
  difficultyCount: number;
}

export interface OfficialChartDifficultyMeta {
  id: number;
  type: string;
  level: number;
  levelDecimal: number;
  constant: number;
  file: string;
  creator: string;
  bpmDef: number;
  totalNotes: number;
}

export interface OfficialChartMeta {
  musicId: string;
  title: string;
  artist: string;
  genre: string;
  stageId: string;
  stageName: string;
  jacket: string;
  bgmFile: string | null;
  difficulties: OfficialChartDifficultyMeta[];
}

export interface GameAssetManifest {
  schemaVersion: number;
  format: string;
  atlases: {
    notes: {
      image: string;
      metadata: string;
      width: number;
      height: number;
      uniqueTextures: number;
      entryCount: number;
    };
  };
  ribbons: {
    metadata: string;
    layerWidth: number;
    layerHeight: number;
    layerCount: number;
  };
  flipbooks: {
    metadata: string;
    count: number;
    sheets: FlipbookSheetName[];
  };
  fxSprites: {
    image: string;
    metadata: string;
    spriteCount: number;
  };
  arcadeGlyphs: {
    image: string;
    metadata: string;
    glyphCount: number;
  };
  uvcCurves: {
    metadata: string;
    count: number;
    names: string[];
  };
  fieldWalls: Record<FieldWallId, FieldWallManifestEntry>;
  stages: Record<string, StageManifestEntry>;
  hud: {
    metadata: string;
    textures: Record<string, string>;
  };
  officialCharts: OfficialChartManifestEntry[];
  seManifest: string | null;
  catalog?: {
    songs?: { file: string; count?: number };
    stages?: { file: string; count?: number };
    characters?: { file: string; count?: number };
    avatars?: { file: string; count?: number };
    nameplates?: { file: string; count?: number };
    trophies?: { file: string; count?: number };
    voices?: { file: string; count?: number };
  };
  skills?: { catalog: string; count?: number };
  gauges?: { catalog: string; count?: number };
}

export interface GameAssetPack {
  readonly baseUrl: string;
  readonly manifest: GameAssetManifest;
  readonly notesAtlas: NotesAtlasMetadata;
  readonly notesAtlasImage: AssetImageSource;
  readonly ribbons: RibbonLayerMap;
  /** All 39 ribbon layer images ordered 0..38 matching `RibbonLayerEntry.layerIndex`. */
  readonly ribbonImages: AssetImageSource[];
  readonly flipbooks: FlipbooksMetadata;
  /** Canonical sheet order matching `flipbookImages[0..5]`. */
  readonly flipbookOrder: readonly FlipbookSheetName[];
  /** All 6 flipbook images ordered 0..5: tap_atk, tap_jcr, tap_jus, flick_jus, flick_atk, flick_jcr. */
  readonly flipbookImages: AssetImageSource[];
  readonly fxSprites: FxSpritesMetadata;
  readonly fxSpritesImage: AssetImageSource;
  readonly arcadeGlyphs: ArcadeGlyphsMetadata;
  readonly arcadeGlyphsImage: AssetImageSource;
  readonly uvcCurves: UvcCurveBank;
  readonly fieldWallImages: Record<FieldWallId, AssetImageSource>;
  readonly hudLayout: HudLayoutMetadata | null;
  readonly hudTextures: Record<string, CanvasImageSource>;
  readonly stages: Record<string, StageManifestEntry>;
  /** Cache of loaded stage backdrop images keyed by stageId (default `'000012'` pre-loaded). */
  readonly stageImages: Record<string, AssetImageSource>;
  /** Cache of loaded live 3D stage scenes keyed by stageId. */
  readonly stageScenes: Record<string, StageSceneAsset | undefined>;
  readonly officialCharts: OfficialChartManifestEntry[];
}

/**
 * All 11 SDHD Layer 14 on-track FieldInfo display modes.
 */
export type FieldInfoMode =
  | 'OFF'
  | 'COMBO'
  | 'SCORE'
  | 'SCORE_MINUS'
  | 'BORDER_S'
  | 'BORDER_S_PLUS'
  | 'BORDER_SS'
  | 'BORDER_SS_PLUS'
  | 'BORDER_SSS'
  | 'BORDER_SSS_PLUS'
  | 'FAST_LATE';

export interface FieldRendererOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  backend?: RendererBackendType;
  maxDpr?: number;
  stagePalette?: number; // 0..9
  aspectMode?: AspectMode;
}

export interface RenderInputVisualState {
  /** 32-bit bitmask: bit (lane * 2 + row), lane 0..15 left-to-right, row 0=upper, 1=lower */
  groundMask: number;
  /** Optional 32-element normalized pressure [0..1] */
  groundPressure?: Float32Array;
  /** 6-bit IR air beam mask: bit 0 (lowest) .. bit 5 (highest) */
  airMask: number;
}

export interface RenderFrameState {
  curFrame: number;
  curMs: number;
  options: PlayOptions;
  snapshot: SimulationSnapshot;
  recentJudges: readonly JudgeEvent[];
  input: RenderInputVisualState;
  stagePalette?: number;
  /** Optional Layer 14 on-track FieldInfo mode (defaults to 'COMBO'). */
  fieldInfoMode?: FieldInfoMode;
  /** Optional note Z-thickness multiplier (defaults to 1.0). */
  noteThickness?: number;
}

export interface RendererTelemetry {
  backend: 'webgl2' | 'canvas2d';
  drawCalls: number;
  activeNotes: number;
  activeRibbonQuads: number;
  resourceAllocCount: number;
}

export interface PointerUnprojection {
  /** Continuous lane coordinate [0..16] (clamped or unclamped rawLane) */
  rawLane: number;
  /** Discrete lane 0..15, or -1 if outside field */
  lane: number;
  /** 0 = upper half, 1 = lower half */
  row: 0 | 1;
  /** 0 = ground zone, 1..6 = air IR beam zone */
  airZone: number;
}

export interface ProjectedPoint {
  x: number;
  y: number;
  z: number;
  w: number;
  ndcX: number;
  ndcY: number;
  ndcZ: number;
  visible: boolean;
}

export interface OpticalViewport {
  x: number;
  y: number;
  width: number;
  height: number;
  aspect: number;
}

export interface IFieldRenderer {
  readonly backend: 'webgl2' | 'canvas2d';
  setChart(chart: ChartIR | null): void;
  setAssetPack?(pack: GameAssetPack | null): void;
  setStageId?(stageId: string | null): void;
  setFieldWallId?(wallId: FieldWallId): void;
  resize(widthCssPx: number, heightCssPx: number, dpr?: number): void;
  render(state: RenderFrameState): void;
  unprojectPointer(normX: number, normY: number): PointerUnprojection;
  getTelemetry(): RendererTelemetry;
  dispose(): void;
}
