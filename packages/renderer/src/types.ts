import type { HudClipAtlas } from './hud/clip-atlas.js';
import type { ChartData, JudgeEvent, JudgeRangeTable, PlayOptions, SimulationSnapshot } from '@muniplay/core';
import type { StageEmitterSpec } from './webgl2/stage-emitters.js';
import type { StageTonemap } from './webgl2/stage-tonemap.js';

/** Alias for `@muniplay/core`'s ChartData IR to match the shared renderer contract. */
export type ChartIR = ChartData;

export type RendererBackendType = 'auto' | 'webgl2' | 'canvas2d';
export type AspectMode = 'locked-16-9' | 'wide-optical' | 'fit-field';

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
  /** r, g, b per vertex of models with coloured vertices. */
  tint?: number[];
  /** Drawn without blending and before the other parts; hides what lies behind it. */
  opaque?: boolean;
  /** Sampling of the texture as its material sets it: mip offset and number of mip levels. */
  lodBias?: number;
  levels?: number;
  /** Second texture that multiplies the first one, with its own u, v per vertex. */
  layerRect?: [number, number, number, number];
  layerUv?: number[];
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
  /** Offsets into the optional ribbon bundle, with an exclusive end. */
  byteRange?: [number, number];
  source: string;
  origWidth: number;
  origHeight: number;
  /** One tile has origWidth by origHeight texels in the array. */
  tiled?: boolean;
  /** Centre of the nontransparent column of the eight-division guide, in array UV. */
  guide8U?: number;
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
  /** Concatenated WebP images. Each layer also has a standalone file. */
  bundle?: string;
  byName: Record<string, number>;
  airLadderColorV: Record<string, AirLadderColorEntry>;
}

export interface FlipbookSheetMeta {
  /** First array layer of a vertical strip of native frames. Absent on legacy square sheets. */
  firstLayer?: number;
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
  sheets: Partial<Record<FlipbookSheetName, FlipbookSheetMeta>>;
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
  /** Sheet of cells: columns, rows, cells played, frames per cell, 1 when a random cell comes first. */
  cells?: [number, number, number, number, number] | null;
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
  /** Premultiplied r, g, b per vertex; white when absent. */
  colors?: number[];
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
  deckMipmaps?: boolean;
  /** Six FieldColor states in a 3 by 2 grid of multiply/add pairs. */
  deckStates?: boolean;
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
  /** Defaults to opaque only for legacy scenes. Explicit AFNC overrides can write while blending. */
  depthWrite?: boolean;
  blend: number; // 0 opaque, 1 alpha and additive (per vertex flag), 3 subtractive, 4 multiply
  twoSided: boolean;
  start: number;
  count: number;
}

/** Tracks run in one state of their node (`s`), or all the time when `s` is -1. */
export interface StageTransformOp {
  s: number;
  k: number; // 0 constant, 1 linear, 2 swing, 3 eased goals, 4 curves, 5 fixed 3x4 matrix (row-major)
  p: number; // 0 translation, 1 rotation in degrees, 2 scale
  /** Constant [xyz]; linear [velocity, acceleration]; swing [end a, end b]; goals [xyz, frames, ease, power]*. */
  v: number[];
  period?: number;
  from?: number;
  to?: number;
  /** Goals start over after the last one. */
  loop?: boolean;
  /** Track 106 +20 keeps the completed translation as the base of the next cycle. */
  accumulate?: boolean;
  channels?: (number[] | null)[];
}

export interface StageColorTrack {
  s: number;
  mask: number;
  /** [r, g, b, a, frames, pulse period] per key; every key fades from the colour before it. */
  keys: number[];
  /** Second endpoint of a single mode-5 key. Omitted in older packs. */
  pulseFrom?: number[];
  /** Mode 6 holds the previous state's destination before the fade. */
  hold?: boolean;
  /** Second RGBA byte endpoint per random key, [] holds the previous value, null is fixed. */
  roll?: (number[] | null)[];
  loop?: boolean;
  init?: number[];
}

export interface StageSceneNode {
  parent: number;
  /** World joint of the parent model, optionally stripped of rotation and scale. */
  locator?: { rig: number; joint: number; translate: boolean };
  /** MomTurnCamera. Mode 0 rotates local Z to the eye. Mode 1 keeps camera up. */
  turnCamera?: 0 | 1;
  turnAt?: number;
  /** Interleaved world Z and RGBA bytes, MomMaterialInterlocked. */
  zColor?: { s: number; keys: number[] };
  faceEye?: number;
  /** Node this one is carried along by, with its rotation if `turns`; it comes earlier in the list. */
  follow?: number;
  turns?: boolean;
  /** [frame, state] pairs in time order. */
  states?: number[];
  /** Track 750 multiplier and first frame back at normal speed, or null for a constant rate. */
  rate?: [number, number | null];
  /** First update on which this instance has been removed. */
  stop?: number;
  /** First update of a delayed or repeated generation in stage frames. */
  birth?: number;
  /** Track 105 clears basis (bit 0) and selected translation axes (bits 1..3). */
  reset?: number;
  ops?: StageTransformOp[];
  color: number[];
  colors?: StageColorTrack[];
}

export interface StageTrackPlay {
  s: number;
  speed: number;
  from: number;
  to: number; // -1: the clip's end
  /** Isolated AFNC stream for random motion entry and negative start frame. */
  seed?: number[];
  starts?: number[];
  randomStart?: boolean;
  fullLoop?: boolean;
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
  /** Light group, 0 when absent; see `masks`. */
  group?: number;
  uv?: {
    s: number; k: number; layer?: number; v: number[];
    pattern?: { first: number; last: number; roll: boolean; mode: number; start: number; loop: boolean };
  }[];
  /** Material 300 choices in texture-list order, for picture or quad track 401. */
  patternTextures?: number[];
  /** Layers 2 and 3 of `uv` scroll the highlight and normal map on their own. */
  mapScroll?: boolean;
  clip?: {
    plays: StageTrackPlay[];
    length: number;
    layers: [(number[] | null)[] | null, (number[] | null)[] | null];
  };
  /** Material constants; the defaults are no highlight and full rim light. */
  surface?: {
    /** Highlight colour and exponent. */
    specular?: number[];
    /** Share of the rim lights. */
    rim?: number;
    /** Drawn regardless of the depth buffer. */
    overlay?: boolean;
    /** Factor of the lit colour. */
    scale?: number;
    /** Light of its own, added last. */
    emissive?: number[];
    /** Texture layer of a tangent space normal map. */
    normal?: number;
    /** Texture layer of a sphere map, added in proportion to the highlight colour or the alpha of its mask; below 0: minus the first of six cube faces, less one. */
    environment?: number;
    maskAlpha?: boolean;
    /** Highlight mask of a surface that already uses both base textures. */
    highlightMap?: number;
    /** Texture layer of its own light plus one, negative on the second uv set. */
    emissionMap?: number;
    /** Alpha below which an alpha tested surface is cut away, of 255; default 25. */
    alphaRef?: number;
    /** Scale, bias and power of the transparency towards grazing angles. */
    edge?: number[];
    /** Moves in the wind; the red vertex colour is the share of it a vertex withstands. */
    sways?: boolean;
  };
}

export interface StageSceneSprite {
  node: number;
  slot: number;
  image: number;
  blend: number;
  /** Top left corner, width and height on a 1920x1080 screen. */
  rect: number[];
  /** Part of the image covered, e.g. one cell of a sheet. */
  uv: number[];
  /** Fills the screen whatever its node does. */
  full?: boolean;
  /** Particles, a trail or a solid in this place instead of a picture; `rect` is unused. */
  emitter?: StageEmitterSpec;
  /** Drawn before this mesh bucket; `buckets.length` puts it over the whole 3D scene. Ascending. */
  bucket: number;
}

export interface StageSceneMetadata {
  version: number;
  vertexCount: number;
  indexCount: number;
  textures: { small: string[]; large: string[]; images: string[] };
  /** Indexed by mesh layer, including the large array's offset of 128. */
  sampling?: Record<number, {
    width: number; height: number; levels: number; lodBias: number; wrapU: number; wrapV: number;
  }>;
  /** Parents come before their children. */
  nodes: StageSceneNode[];
  /** Optional continuation of AFNC timers, indexed in the original traversal order. */
  timers?: {
    through: number;
    lo: number;
    hi: number;
    machines: Record<number, {
      node: number; start: number; state: number; valid: number[]; fallback: number;
      actions: [state: number, delay: number, low: number, high: number, targets: number[]][];
    }>;
    contacts?: [next: number, period: number, index: number, state: number, low: number, high: number, targets: number[]][];
  };
  poses: StageScenePose[];
  rigs: StageSceneRig[];
  slots: StageSceneSlot[];
  sprites: StageSceneSprite[];
  buckets: StageSceneBucket[];
  /** With no camera node the scene keeps the last background view, including its clip planes. */
  /** MomSendParam sine key [max, min, period, phase in degrees, end]. */
  cameraRoll?: number[];
  post?: { kind: 'mlaa'; threshold: number; size: number; beforeGlow: boolean }
    | { kind: 'fxaa' }
    | { kind: 'dof'; focus: number | null; nearRate: number; nearOffset: number;
        farRate: number; farOffset: number; sky: number; divisor: number };
  camera: { eye: number; target: number; fov: number; near?: number; far?: number; inherit?: boolean };
  ambient: number | null;
  /** Parallel lights; `speculars` holds the highlight colour of each. */
  lights: number[];
  speculars?: number[][];
  /** Colour from below of each hemisphere light, null for a parallel one. */
  grounds?: (number[] | null)[];
  rims: { node: number; power: number; intensity: number }[];
  /** Point lights: full strength up to `near`, dark from `far`. */
  points?: { node: number; near: number; far: number; specular?: number[] }[];
  /** params: near, far, least and most fog; mode 1 ignores the last two. */
  fog: { node: number; params: number[]; mode?: number } | null;
  /** Groups that each light reaches, one bit per group; without it every light reaches everything. */
  masks?: { ambient?: number; lights: number[]; rims: number[]; points: number[]; fog?: number };
  /** Saturation, brightness, contrast, gamma, power. */
  filter: number[];
  /** Repeated groups of duration, five colour controls and monochrome RGB. */
  filterTrack?: { keys: number[]; loop: boolean };
  /** Glow; `last`: it follows the colour filter. Star angle in degrees, length in quarter-size texels. */
  bloom: {
    range: number;
    intensity: number;
    last: boolean;
    star: { angle: number; range: number; intensity: number; length: number; sigma: number };
  } | null;
  /** Exposure, tone curve and glow of the few stages that have them; replaces `bloom`. */
  tonemap?: StageTonemap;
  /** Per axis: how far it moves models, the distance over which its phase changes, two frequencies in Hz. */
  wind?: { reach: number[]; span: number[]; slow: number[]; fast: number[] };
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
  /** Camera-projected axes of an inclined effect plane. */
  basis?: readonly number[];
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
  /** Skip parent colour multiplication (NODE.48 bit 0x200 clear). */
  localAlpha?: number;
  /** 1 when the parent's scale moves the cast without resizing it. */
  ns?: number;
  /** 0 when hidden by default. */
  d?: number;
  w?: number;
  h?: number;
  /** Pivot inside the image. */
  px?: number;
  py?: number;
  /** Per-track loops, relative to the first key. */
  periods?: Record<string, number>;
  /** Frame-indexed atlas sprites with colour and crop baked together. */
  frames?: number[];
  /** Crop [left, top, right, bottom] on a replaceable costume texture. */
  source?: number[];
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
  /** Rectangles in hud/avatar.png for the complete Playing_01 clips. */
  avatarSprites?: number[][];
  /** Per-track repeat period followed by flattened SurfRide keys. */
  avatarMotions?: Record<string, {
    clip?: HudClipData;
    length: number;
    x: number[]; y: number[]; roll: number[];
    knee: number[]; kneeAngle: number[];
    foot0: number[]; foot1: number[];
    crest: number[]; arm0: number[]; arm1: number[];
    faceX: number[]; faceY: number[];
  }>;
  designResolution: {
    width: number;
    height: number;
  };
  textures: Record<string, HudTextureMeta>;
  /** Game bitmap fonts keyed by point size (`14 | 18 | 24 | 32`, `60` with the WORLD'S END tags only). */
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
  /** WORLD'S END attribute character and `starDifType`. */
  worldsEnd?: { tag: string; stars: number } | null;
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
    /** A smaller set of the note art for the chart picture alone. */
    picture?: { image: string; metadata: string };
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
  /** Preview packs with no HUD hide the level-zero wall panel. */
  hideFieldWallAtLevelZero?: boolean;
  /** Packs without stages draw nothing behind the field and colour its lines like this. */
  noStage?: { notesFieldLine: string };
  stages: Record<string, StageManifestEntry>;
  /** Preferred fallback when the requested stage is outside this pack. */
  fallbackStageId?: string;
  hud: {
    metadata: string;
    textures: Record<string, string>;
  };
  result?: { metadata: string; image?: string; pages?: string[] };
  officialCharts: OfficialChartManifestEntry[];
  seManifest: string | null;
  voiceManifest?: string;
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
  /** Images in canonical sheet order, with gaps for omitted sheets. */
  readonly flipbookImages: (AssetImageSource | undefined)[];
  readonly fxSprites: FxSpritesMetadata;
  readonly fxSpritesImage: AssetImageSource;
  readonly arcadeGlyphs: ArcadeGlyphsMetadata;
  readonly arcadeGlyphsImage: AssetImageSource;
  readonly uvcCurves: UvcCurveBank;
  readonly fieldWallImages: Record<FieldWallId, AssetImageSource>;
  readonly hudLayout: HudLayoutMetadata | null;
  readonly hudTextures: Record<string, CanvasImageSource>;
  /** Small playback pages prepared from the legacy clip sheet during loading. */
  readonly hudClipAtlas?: HudClipAtlas;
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
  | 'BORDER_BEST'
  | 'FAST_LATE';

export interface FieldRendererOptions {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  backend?: RendererBackendType;
  quality?: RenderQuality | 'auto';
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

/** Resolved rendering preset. Presentation only. */
export type RenderQuality = 'high' | 'medium' | 'low' | 'minimal';

export interface JudgeRangeConfig {
  readonly enabled: boolean;
  readonly ground: boolean;
  readonly flick: boolean;
  readonly air: boolean;
  readonly mine: boolean;
  readonly opacity: number;
}

export interface RenderFrameState {
  /** Defaults to high for standalone renderers. */
  quality?: RenderQuality;
  /** Wall-clock time for background cadence during the display loop. */
  presentationMs?: number;
  /** Sample this exact stage time for manual rendering or after a seek. */
  forceStageRefresh?: boolean;
  curFrame: number;
  curMs: number;
  options: PlayOptions;
  snapshot: SimulationSnapshot;
  recentJudges: readonly JudgeEvent[];
  judgeRangeState?: {
    isJudgeRangePending(tickIndex: number): boolean;
    getJudgeRangeFlickTapFrame?(tickIndex: number): number | undefined;
  };
  input: RenderInputVisualState;
  stagePalette?: number;
  /** Whether GameSetup includes the opening skill window on this timeline. */
  openingSkillWindow?: boolean;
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
  gpuFrameMs?: number | null;
  gpuSamples?: number;
  renderId?: number;
  /** IDs associate asynchronously completed queries with the frame that submitted them. */
  gpuRenderId?: number | null;
  /** CPU submission time and bytes for the last frame's arcade triangle stream. */
  arcadeUploadMs?: number;
  arcadeUploadBytes?: number;
  adapter?: string;
  canvasWidth?: number;
  canvasHeight?: number;
  /** Optical size before presentation scaling. */
  renderWidth?: number;
  renderHeight?: number;
  msaaSamples?: number;
  stageWidth?: number;
  stageHeight?: number;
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
  /** Supplies ranges built for the current, already mirrored chart. */
  setJudgeRanges?(table: JudgeRangeTable | null, config: JudgeRangeConfig): void;
  /** Explicit seek or restart, including sub-100 ms practice loops. */
  resetTimeline?(): void;
  /** Transfer CPU camera state when recreating a lost WebGL context. */
  restoreStageCamera?(previous: IFieldRenderer): void;
  setAssetPack?(pack: GameAssetPack | null): void;
  /** Switches stage/overlay metadata pack without re-uploading already resident field textures. */
  setStagePack?(pack: GameAssetPack, stageId?: string | null): void;
  setStageId?(stageId: string | null): void;
  setFieldWallId?(wallId: FieldWallId): void;
  setAspectMode?(mode: AspectMode): void;
  resize(widthCssPx: number, heightCssPx: number, dpr?: number): void;
  /** Optical rectangle in canvas buffer pixels, measured from the top left. */
  getViewportPixels?(): Readonly<OpticalViewport>;
  /** Consume time-sensitive visual state on a callback with no draw. */
  advanceEffects?(state: RenderFrameState): void;
  render(state: RenderFrameState): void;
  unprojectPointer(normX: number, normY: number): PointerUnprojection;
  getTelemetry(): RendererTelemetry;
  getGpuFrameMs?(): number | null;
  setGpuTiming?(enabled: boolean): void;
  /** Device hint for the auto controller's initial preset. */
  getInitialQuality?(): RenderQuality;
  /** Prepare targets at a layout or transport boundary. */
  prepareQuality?(quality: RenderQuality | 'auto'): void;
  supportsQuality?(quality: RenderQuality): boolean;
  whenStageReady?(): Promise<void> | undefined;
  dispose(): void;
}
