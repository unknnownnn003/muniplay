import { paginateHudAtlas, prepareHudAtlas, type HudClipAtlas } from '../hud/clip-atlas.js';
import { prepareCanvasImage } from './canvas-image.js';

import type {
  ArcadeGlyphsMetadata,
  AssetImageSource,
  FieldWallId,
  FlipbookSheetName,
  FlipbooksMetadata,
  FxSpritesMetadata,
  GameAssetManifest,
  GameAssetPack,
  HudLayoutMetadata,
  NoteAtlasRect,
  NotesAtlasMetadata,
  RibbonLayerMap,
  StageSceneAsset,
  StageSceneMetadata,
  UvcCurveBank,
} from '../types.js';

export { prepareCanvasImage } from './canvas-image.js';

export const DEFAULT_STAGE_ID = '000012';

/** Format of `scene.json`; older packs fall back to the still. */
const STAGE_SCENE_VERSION = 7;

export const FLIPBOOK_SHEET_ORDER: readonly FlipbookSheetName[] = [
  'tap_atk',
  'tap_jcr',
  'tap_jus',
  'flick_jus',
  'flick_atk',
  'flick_jcr',
] as const;

const FIELD_WALL_IDS: readonly FieldWallId[] = ['0001', '0002', '0003'] as const;

/** Exact naming quirks for width-06 entries inside `atlases/notes-atlas.json`. */
const NOTE_ATLAS_WIDTH06_ALIASES: Record<string, string> = {
  ntt_extap_06: 'ntt_extap_06_sub1',
  ntt_dmg_06: 'ntt_dmg_06_sub2',
  ntt_ahsdw_06: 'ntt_ahsdw_06_sub1',
};

/** Exact 50-frame 8-step `ntt_dmg.uvc` spark U-offset fallback LUT (60fps, looping). */
const DMG_SPARK_U_LUT = new Float32Array([
  0.0, 0.0, 0.0,
  0.124969, 0.124969, 0.124969,
  0.249969, 0.249969, 0.249969,
  0.374969, 0.374969, 0.374969,
  0.499969, 0.499969, 0.499969,
  0.624969, 0.624969, 0.624969,
  0.749969, 0.749969, 0.749969,
  0.874969, 0.874969, 0.874969,
  0.0, 0.0, 0.0,
  0.124969, 0.124969, 0.124969,
  0.249969, 0.249969, 0.249969,
  0.374969, 0.374969, 0.374969,
  0.499969, 0.499969, 0.499969,
  0.624969, 0.624969, 0.624969,
  0.749969, 0.749969, 0.749969,
  0.874969, 0.874969, 0.874969,
  0.0, 0.0,
]);

/**
 * Exact AirLadder (`ntt_airlad_line`) DirectX V coordinates from `chusanApp.exe` `0x0190f198`.
 * `'NON'` intentionally returns `-1` so invisible ladders are skipped.
 */
const AIR_LADDER_COLOR_V_FALLBACK: Record<string, number> = {
  DEF: 0.15625,
  RED: 0.96875,
  ORN: 0.90625,
  YEL: 0.84375,
  LIM: 0.78125,
  LME: 0.78125,
  GRN: 0.71875,
  AQA: 0.65625,
  CYN: 0.59375,
  SKY: 0.59375,
  DGR: 0.53125,
  BLU: 0.46875,
  PPL: 0.40625,
  VLT: 0.34375,
  PNK: 0.28125,
  GRY: 0.09375,
  WHT: 0.09375,
  BLK: 0.03125,
  NON: -1,
};

/** Chart color alias -> canonical key in `ribbons.json` `airLadderColorV`. */
const AIR_LADDER_COLOR_CANONICAL: Record<string, string> = {
  LME: 'LIM',
  SKY: 'CYN',
  WHT: 'GRY',
};

/** Per-atlas zero-GC cache: familyPrefix -> 17-entry array indexed by clamped laneWidth (1..16). */
const noteRectLookupCache = new WeakMap<
  Record<string, NoteAtlasRect>,
  Map<string, (NoteAtlasRect | null)[]>
>();

/** Shares each stage load, including failures, for the lifetime of the pack. */
const stageLoadCache = new WeakMap<
  GameAssetPack,
  Map<string, Promise<AssetImageSource | null>>
>();

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.replace(/\/+$/, '');
}

function resolveAssetUrl(baseUrl: string, relativePath: string): string {
  const cleanRel = relativePath.replace(/^\/+/, '');
  return baseUrl ? `${baseUrl}/${cleanRel}` : cleanRel;
}

async function fetchJson<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} fetching ${url}`);
  }
  return (await response.json()) as T;
}

export async function loadAssetImage(url: string, signal?: AbortSignal): Promise<AssetImageSource> {
  if (typeof createImageBitmap === 'function' && typeof fetch === 'function') {
    const response = await (signal ? fetch(url, { signal }) : fetch(url));
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} fetching image ${url}`);
    }
    const blob = await response.blob();
    try {
      // The shaders multiply by alpha themselves; the default would premultiply a second time.
      return await createImageBitmap(blob, { premultiplyAlpha: 'none' });
    } catch (err) {
      if (typeof Image !== 'function') {
        throw err;
      }
    }
  }

  if (typeof Image === 'function') {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error(`Failed to decode image ${url}`));
      img.src = url;
    });
  }

  throw new Error('No image decoder available in this environment');
}

async function loadCanvasSource(url: string, signal?: AbortSignal): Promise<AssetImageSource> {
  try {
    return await loadAssetImage(url, signal);
  } catch (error) {
    if (signal?.aborted || typeof Image !== 'function') throw error;
    // Canvas-only images can be used without CORS when no pixels are read back.
    return new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      const finish = () => {
        image.onload = image.onerror = null;
        signal?.removeEventListener('abort', abort);
      };
      const abort = () => {
        finish();
        image.removeAttribute('src');
        reject(new DOMException('Image loading aborted', 'AbortError'));
      };
      image.onload = () => { finish(); resolve(image); };
      image.onerror = () => { finish(); reject(error); };
      signal?.addEventListener('abort', abort, { once: true });
      image.src = url;
    });
  }
}

export async function loadCanvasImage(url: string, signal?: AbortSignal): Promise<CanvasImageSource> {
  const image = await loadCanvasSource(url, signal);
  if (signal?.aborted) {
    if ('close' in image) image.close();
    throw new DOMException('Image loading aborted', 'AbortError');
  }
  const surface = prepareCanvasImage(image);
  if (surface !== image && 'close' in image) image.close();
  return surface;
}

export async function loadCanvasAtlas(url: string, rects: ReadonlyArray<readonly number[]>,
  signal?: AbortSignal): Promise<HudClipAtlas | null> {
  const image = await loadCanvasSource(url, signal);
  let atlas: HudClipAtlas | null = null;
  try {
    if (!signal?.aborted) atlas = await paginateHudAtlas(rects, image);
  } finally {
    if (!atlas?.pages.includes(image) && 'close' in image) image.close();
  }
  return atlas;
}

const avatarAtlases = new WeakMap<GameAssetPack, HudClipAtlas>();

export function getHudAvatarAtlas(pack: GameAssetPack): HudClipAtlas | null {
  const cached = avatarAtlases.get(pack);
  if (cached) return cached;
  const image = pack.hudTextures.avatar;
  const rects = pack.hudLayout?.avatarSprites;
  const atlas = image && rects ? prepareHudAtlas(rects, image) : null;
  if (atlas) avatarAtlases.set(pack, atlas);
  return atlas;
}

function mapWidthBucket7(laneWidth: number): string {
  if (laneWidth <= 1) return '01';
  if (laneWidth === 2) return '02';
  if (laneWidth === 3) return '03';
  if (laneWidth === 4) return '04';
  if (laneWidth <= 6) return '06';
  if (laneWidth <= 8) return '08';
  return '16';
}

function mapWidthBucket11(laneWidth: number): string {
  if (laneWidth <= 1) return '01';
  if (laneWidth === 2) return '02';
  if (laneWidth === 3) return '03';
  if (laneWidth === 4) return '04';
  if (laneWidth === 5) return '05';
  if (laneWidth === 6) return '06';
  if (laneWidth <= 8) return '08';
  if (laneWidth <= 10) return '10';
  if (laneWidth <= 12) return '12';
  if (laneWidth <= 14) return '14';
  return '16';
}

function resolveNoteRectForWidth(
  rects: Record<string, NoteAtlasRect>,
  familyPrefix: string,
  clampedWidth: number,
): NoteAtlasRect | null {
  const bucket =
    familyPrefix === 'ntt_slideend'
      ? mapWidthBucket11(clampedWidth)
      : mapWidthBucket7(clampedWidth);

  const directKey = `${familyPrefix}_${bucket}`;
  const direct = rects[directKey];
  if (direct) return direct;

  const aliasKey = NOTE_ATLAS_WIDTH06_ALIASES[directKey];
  if (aliasKey) {
    const aliased = rects[aliasKey];
    if (aliased) return aliased;
  }

  // Handle additive air-arrow prefixes passed as e.g. 'ntt_airup_add' -> 'ntt_airup_04_add'
  if (familyPrefix.endsWith('_add')) {
    const stem = familyPrefix.slice(0, -4);
    const addKey = `${stem}_${bucket}_add`;
    const addRect = rects[addKey];
    if (addRect) return addRect;
  }

  // Direct non-bucketed key fallback (e.g. 'chu_goalline_v10_1', 'ntt_dmg_biri04')
  return rects[familyPrefix] ?? null;
}

/**
 * Loads the extracted SDHD game-asset pack (`manifest.json`, atlases, 39 ribbon layers,
 * 6 flipbooks, FX sprites, arcade glyphs, UVC curves, 3 field walls, HUD textures, and
 * default stage `'000012'`).
 *
 * Returns `null` cleanly without throwing if `manifest.json` returns 404 or asset loading
 * fails in offline/headless environments.
 */
type FieldImageMetadata = Pick<GameAssetPack, 'baseUrl' | 'manifest' | 'notesAtlas' | 'ribbons' |
  'flipbooks' | 'fxSprites' | 'arcadeGlyphs'>;

async function loadRibbonImages(baseUrl: string, ribbons: RibbonLayerMap): Promise<AssetImageSource[]> {
  const layers = [...ribbons.layers].sort((a, b) => a.layerIndex - b.layerIndex);
  // Every layer also has a file of its own, which covers a bundle that is missing or damaged.
  const bundle = ribbons.bundle && typeof createImageBitmap === 'function' ? await fetch(resolveAssetUrl(baseUrl, ribbons.bundle))
    .then((response) => response.ok ? response.blob() : null).catch(() => null) : null;

  const images = new Array<AssetImageSource>(ribbons.layerCount);
  await Promise.all(layers.map(async ({ layerIndex, file, byteRange }) => {
    const packed = bundle && byteRange
      ? await createImageBitmap(bundle.slice(...byteRange, 'image/webp'), { premultiplyAlpha: 'none' }).catch(() => null) : null;
    images[layerIndex] = packed ?? await loadAssetImage(resolveAssetUrl(baseUrl, file));
  }));
  return images;
}

async function loadFieldImages(info: FieldImageMetadata) {
  const { baseUrl: normalizedBase, manifest, notesAtlas, ribbons, flipbooks, fxSprites, arcadeGlyphs } = info;

  const [
    notesAtlasImage,
    ribbonImages,
    flipbookImages,
    fxSpritesImage,
    arcadeGlyphsImage,
    fieldWallLoaded,
  ] = await Promise.all([
    loadAssetImage(resolveAssetUrl(normalizedBase, notesAtlas.image || manifest.atlases.notes.image)),
    loadRibbonImages(normalizedBase, ribbons),
    Promise.all(
      FLIPBOOK_SHEET_ORDER.map((sheetName) => {
        const sheet = flipbooks.sheets[sheetName];
        return sheet && loadAssetImage(resolveAssetUrl(normalizedBase, sheet.file));
      }),
    ),
    loadAssetImage(resolveAssetUrl(normalizedBase, fxSprites.image || manifest.fxSprites.image)),
    loadAssetImage(
      resolveAssetUrl(normalizedBase, arcadeGlyphs.image || manifest.arcadeGlyphs.image),
    ),
    Promise.all(
      FIELD_WALL_IDS.map(async (wallId) => {
        const wallEntry = manifest.fieldWalls[wallId];
        if (!wallEntry) {
          throw new Error(`Missing fieldWall metadata: ${wallId}`);
        }
        return [wallId, await loadAssetImage(resolveAssetUrl(normalizedBase, wallEntry.file))] as const;
      }),
    ),
  ]);

  const fieldWallImages = {} as Record<FieldWallId, AssetImageSource>;
  for (let i = 0; i < fieldWallLoaded.length; i++) {
    const [wallId, img] = fieldWallLoaded[i];
    fieldWallImages[wallId] = img;
  }

  return { notesAtlasImage, ribbonImages, flipbookImages, fxSpritesImage, arcadeGlyphsImage, fieldWallImages };
}

interface StreamingAssets {
  sceneEnabled: boolean;
  uploaded: boolean;
  resident?: string;
  decoded: Set<string>;
  loading?: Promise<void>;
}

const streamingAssets = new WeakMap<GameAssetPack, StreamingAssets>();

function releaseImage(image: AssetImageSource): void {
  if ('close' in image) image.close();
  else image.removeAttribute('src');
}

/** Opt-in packs have one GPU owner. Shared/custom packs keep their original source lifetime. */
export function releaseUploadedFieldImages(pack: GameAssetPack): void {
  const state = streamingAssets.get(pack);
  if (!state || state.uploaded) return;
  state.uploaded = true;
  for (const image of [pack.notesAtlasImage, pack.fxSpritesImage, pack.arcadeGlyphsImage,
    ...pack.ribbonImages, ...pack.flipbookImages]) if (image) releaseImage(image);
}

export function reloadUploadedFieldImages(pack: GameAssetPack): Promise<void> | undefined {
  const state = streamingAssets.get(pack);
  if (!state?.uploaded) return;
  state.loading ??= loadFieldImages(pack).then(images => {
    Object.assign(pack, images);
    state.uploaded = false;
    resetUploadedStage(pack);
  }).finally(() => { state.loading = undefined; });
  return state.loading;
}

export function setStreamingStageMode(pack: GameAssetPack, enabled: boolean): void {
  const state = streamingAssets.get(pack);
  if (!state || state.sceneEnabled === enabled) return;
  state.sceneEnabled = enabled;
  resetUploadedStage(pack);
}

export function resetUploadedStage(pack: GameAssetPack): void {
  const state = streamingAssets.get(pack);
  if (!state) return;
  state.resident = undefined;
  for (const id of state.decoded) stageLoadCache.get(pack)?.delete(id);
  state.decoded.clear();
}

/** Once copied to GL, retain only the current deck sheet (colour variants use subrect uploads). */
export function releaseUploadedStage(pack: GameAssetPack, stageId: string): void {
  const state = streamingAssets.get(pack);
  if (!state) return;
  state.resident = stageId;
  const deck = pack.stages[stageId]?.field?.deck;
  const retained = deck ? pack.stageImages[deck] : undefined;
  const released = new Set<AssetImageSource>();
  for (const [key, image] of Object.entries(pack.stageImages)) {
    if (image === retained) continue;
    released.add(image);
    delete pack.stageImages[key];
  }
  const scenes = new Set(Object.values(pack.stageScenes));
  for (const scene of scenes) {
    if (!scene) continue;
    for (const image of [...scene.textures.small, ...scene.textures.large, ...scene.textures.images]) {
      if (image !== retained) released.add(image);
    }
    // StageSceneRenderer retains only meta and its own uploaded graph after transfer.
    Object.assign(scene, { bin: new ArrayBuffer(0), textures: { small: [], large: [], images: [] } });
  }
  for (const id of Object.keys(pack.stageScenes)) delete pack.stageScenes[id];
  for (const image of released) releaseImage(image);
  // Keep failures cached. Successful nonresident stages may be decoded again if selected.
  for (const id of state.decoded) if (id !== stageId) {
    stageLoadCache.get(pack)?.delete(id);
    state.decoded.delete(id);
  }
}

export async function loadGameAssetPack(
  baseUrl = '/game-assets',
  options: { preloadHudClips?: boolean; streamWebGL?: boolean; loadStageScenes?: boolean; manifest?: GameAssetManifest } = {},
): Promise<GameAssetPack | null> {
  if (typeof fetch !== 'function') {
    return null;
  }

  const normalizedBase = normalizeBaseUrl(baseUrl);

  try {
    const manifest = options.manifest ?? await fetchJson<GameAssetManifest>(
      resolveAssetUrl(normalizedBase, 'manifest.json'),
    );

    const [
      notesAtlas,
      ribbons,
      flipbooks,
      fxSprites,
      arcadeGlyphs,
      uvcCurves,
      hudLayout,
    ] = await Promise.all([
      fetchJson<NotesAtlasMetadata>(resolveAssetUrl(normalizedBase, manifest.atlases.notes.metadata)),
      fetchJson<RibbonLayerMap>(resolveAssetUrl(normalizedBase, manifest.ribbons.metadata)),
      fetchJson<FlipbooksMetadata>(resolveAssetUrl(normalizedBase, manifest.flipbooks.metadata)),
      fetchJson<FxSpritesMetadata>(resolveAssetUrl(normalizedBase, manifest.fxSprites.metadata)),
      fetchJson<ArcadeGlyphsMetadata>(resolveAssetUrl(normalizedBase, manifest.arcadeGlyphs.metadata)),
      fetchJson<UvcCurveBank>(resolveAssetUrl(normalizedBase, manifest.uvcCurves.metadata)),
      manifest.hud?.metadata
        ? fetchJson<HudLayoutMetadata>(resolveAssetUrl(normalizedBase, manifest.hud.metadata)).catch(
            () => null,
          )
        : Promise.resolve(null),
    ]);

    const avatarSprites = hudLayout?.avatarSprites;
    const avatarPath = manifest.hud?.textures.avatar;
    const hudEntries = Object.entries(manifest.hud?.textures ?? {})
      .filter(([key]) => key !== 'clips' && (key !== 'avatar' || !avatarSprites?.length));
    const [fieldImages, hudSettled, avatarAtlas] = await Promise.all([
      loadFieldImages({ baseUrl: normalizedBase, manifest, notesAtlas, ribbons, flipbooks, fxSprites, arcadeGlyphs }),
      Promise.allSettled(hudEntries.map(async ([key, relPath]) => [
        key, await loadCanvasImage(resolveAssetUrl(normalizedBase, relPath)),
      ] as const)),
      avatarPath && avatarSprites?.length
        ? loadCanvasAtlas(resolveAssetUrl(normalizedBase, avatarPath), avatarSprites).catch(() => null)
        : null,
    ]);

    const hudTextures: Record<string, CanvasImageSource> = {};
    for (let i = 0; i < hudSettled.length; i++) {
      const item = hudSettled[i];
      if (item.status === 'fulfilled') {
        const [key, img] = item.value;
        hudTextures[key] = img;
      }
    }

    const pack: GameAssetPack = {
      baseUrl: normalizedBase,
      manifest,
      notesAtlas,
      ribbons,
      flipbooks,
      flipbookOrder: FLIPBOOK_SHEET_ORDER,
      fxSprites,
      arcadeGlyphs,
      uvcCurves,
      ...fieldImages,
      hudLayout,
      hudTextures,
      stages: manifest.stages ?? {},
      stageImages: {},
      stageScenes: {},
      officialCharts: manifest.officialCharts ?? [],
    };

    if (avatarAtlas) {
      avatarAtlases.set(pack, avatarAtlas);
      if (avatarAtlas.pages.length === 1 && avatarAtlas.rects === avatarSprites) hudTextures.avatar = avatarAtlas.pages[0];
    }
    if (options.streamWebGL) streamingAssets.set(pack, {
      sceneEnabled: options.loadStageScenes !== false, uploaded: false, decoded: new Set(),
    });
    if (options.preloadHudClips !== false) await loadHudClipPages(pack);
    if (!options.streamWebGL) await loadStageBackdropImage(pack, resolveStageId(pack));

    return pack;
  } catch {
    return null;
  }
}

const hudClipLoads = new WeakMap<GameAssetPack, Promise<boolean>>();

/** Load the animation sheet on demand before starting playback. */
export function loadHudClipPages(pack: GameAssetPack): Promise<boolean> {
  if (pack.hudClipAtlas || pack.hudTextures.clips) return Promise.resolve(true);
  const pending = hudClipLoads.get(pack);
  if (pending) return pending;
  const path = pack.manifest?.hud?.textures.clips;
  if (!path) return Promise.resolve(false);
  const load = (async () => {
    const url = resolveAssetUrl(pack.baseUrl, path);
    const sheet = pack.hudLayout?.clips;
    if (sheet) {
      const atlas = await loadCanvasAtlas(url, sheet.sprites);
      if (!atlas) return false;
      Object.assign(pack, { hudClipAtlas: atlas });
    } else {
      pack.hudTextures.clips = await loadCanvasImage(url);
    }
    return true;
  })().catch(() => false);
  hudClipLoads.set(pack, load);
  return load;
}

/** Resolves saved or chart stage IDs using the stages actually published by the pack. */
export function resolveStageId(pack: GameAssetPack | null, stageId?: string | null): string {
  const requested = stageId?.trim() || DEFAULT_STAGE_ID;
  const id = requested.padStart(6, '0');
  if (!pack?.stages || Object.hasOwn(pack.stages, id)) return id;
  return pack.manifest?.fallbackStageId ?? DEFAULT_STAGE_ID;
}

/**
 * Loads and caches a stage backdrop image inside `pack.stageImages[stageId]`, together with the
 * stage's lane deck and particle strip (cached under their paths), so that it can be shown at once.
 * Deduplicates concurrent requests and returns `null` cleanly if unavailable.
 */
export async function loadStageBackdropImage(
  pack: GameAssetPack,
  stageId: string,
): Promise<AssetImageSource | null> {
  if (!pack || !stageId) return null;

  const cachedDirect = pack.stageImages[stageId];
  if (cachedDirect) return cachedDirect;

  const paddedId = stageId.length < 6 ? stageId.padStart(6, '0') : stageId;
  const cachedPadded = pack.stageImages[paddedId];
  if (cachedPadded) {
    pack.stageImages[stageId] = cachedPadded;
    return cachedPadded;
  }

  const canonicalId = pack.manifest?.fallbackStageId ? resolveStageId(pack, stageId) : paddedId;
  const stream = streamingAssets.get(pack);
  if (stream?.resident === canonicalId) return null;
  const sceneEnabled = stream?.sceneEnabled ?? true;
  const stageEntry = Object.hasOwn(pack.stages, canonicalId) ? pack.stages[canonicalId] : undefined;
  if (!stageEntry || (!stageEntry.backdrop && !stageEntry.scene)) return null;

  // A scene-only stage never populates the backdrop cache.
  const cachedScene = pack.stageScenes?.[canonicalId];
  const deck = stageEntry.field?.deck;
  const particles = stageEntry.particles?.image;
  if (
    !stageEntry.backdrop && cachedScene &&
    (!deck || pack.stageImages[deck]) &&
    (!particles || pack.stageImages[particles])
  ) {
    if (paddedId === canonicalId && stageId !== canonicalId) pack.stageScenes[stageId] = cachedScene;
    return null;
  }

  let loads = stageLoadCache.get(pack);
  if (!loads) {
    loads = new Map();
    stageLoadCache.set(pack, loads);
  }

  const existing = loads.get(canonicalId);
  if (existing) return existing;

  const loadExtra = async (file: string | null | undefined) => {
    if (!file || pack.stageImages[file]) return;
    const img = await loadAssetImage(resolveAssetUrl(pack.baseUrl, file)).catch(() => null);
    if (img) pack.stageImages[file] = img;
  };
  const loadScene = async (): Promise<StageSceneAsset | null> => {
    const ref = stageEntry.scene;
    if (!ref?.metadata || !ref.bin) return null;
    try {
      const [meta, bin] = await Promise.all([
        fetchJson<StageSceneMetadata>(resolveAssetUrl(pack.baseUrl, ref.metadata)),
        fetch(resolveAssetUrl(pack.baseUrl, ref.bin)).then((r) => {
          if (!r.ok) throw new Error(`HTTP ${r.status} fetching ${ref.bin}`);
          return r.arrayBuffer();
        }),
      ]);
      if (meta.version !== STAGE_SCENE_VERSION) return null;
      const load = (paths: readonly string[]) =>
        Promise.all(paths.map((path) => loadAssetImage(resolveAssetUrl(pack.baseUrl, path))));
      const [small, large, images] = await Promise.all([
        load(meta.textures.small),
        load(meta.textures.large),
        load(meta.textures.images),
      ]);
      return { meta, bin, textures: { small, large, images } };
    } catch {
      return null;
    }
  };

  const promise = Promise.all([
    sceneEnabled && stageEntry.backdrop
      ? loadAssetImage(resolveAssetUrl(pack.baseUrl, stageEntry.backdrop)).catch(() => null)
      : Promise.resolve(null),
    loadExtra(stageEntry.field?.deck),
    sceneEnabled ? loadExtra(stageEntry.particles?.image) : Promise.resolve(),
    sceneEnabled ? loadScene() : Promise.resolve(null),
  ])
    .then(([img, , , scene]) => {
      if (img || scene || !sceneEnabled) stream?.decoded.add(canonicalId);
      if (img) {
        pack.stageImages[canonicalId] = img;
        if (paddedId === canonicalId && stageId !== canonicalId) {
          pack.stageImages[stageId] = img;
        }
      }
      if (scene) {
        pack.stageScenes[canonicalId] = scene;
        if (paddedId === canonicalId && stageId !== canonicalId) {
          pack.stageScenes[stageId] = scene;
        }
      }
      return img;
    })
    .catch(() => null);

  loads.set(canonicalId, promise);
  return promise;
}

/**
 * Resolves a `NoteAtlasRect` for a note family prefix and lane width (`1..16`), handling:
 * - 7-bucket mapping (`[1]->01, [2]->02, [3]->03, [4]->04, [5,6]->06, [7,8]->08, [9..16]->16`)
 * - 11-bucket mapping for `'ntt_slideend'` (`01,02,03,04,05,06,08,10,12,14,16`)
 * - Width-06 naming quirks (`ntt_extap_06 -> ntt_extap_06_sub1`, `ntt_dmg_06 -> ntt_dmg_06_sub2`, `ntt_ahsdw_06 -> ntt_ahsdw_06_sub1`)
 *
 * Steady-state lookups hit a per-atlas flat width cache (zero per-frame heap allocations).
 */
export function getNoteAtlasRect(
  pack: Pick<GameAssetPack, 'notesAtlas'>,
  familyPrefix: string,
  laneWidth: number,
): NoteAtlasRect | null {
  const rects = pack.notesAtlas.rects;
  const w = laneWidth <= 1 ? 1 : laneWidth >= 16 ? 16 : Math.round(laneWidth);

  let familyMap = noteRectLookupCache.get(rects);
  if (!familyMap) {
    familyMap = new Map();
    noteRectLookupCache.set(rects, familyMap);
  }

  let table = familyMap.get(familyPrefix);
  if (!table) {
    table = new Array<NoteAtlasRect | null>(17);
    table[0] = null;
    for (let width = 1; width <= 16; width++) {
      table[width] = resolveNoteRectForWidth(rects, familyPrefix, width);
    }
    familyMap.set(familyPrefix, table);
  }

  return table[w];
}

/**
 * Evaluates the exact 50-frame 8-step U offset from `ntt_dmg.uvc` (`sparkUOffset`).
 * Zero heap allocations; handles negative pre-roll frames cleanly.
 */
export function evalDmgSparkU(curFrame: number, pack?: GameAssetPack | null): number {
  const lut = pack?.uvcCurves?.curves?.ntt_dmg?.luts?.sparkUOffset;
  const table = lut && lut.length > 0 ? lut : DMG_SPARK_U_LUT;
  const len = table.length;
  const idx = ((Math.floor(curFrame) % len) + len) % len;
  return table[idx];
}

/**
 * Returns the exact DirectX V coordinate for an AirLadder (`ALD`) color code
 * from `chusanApp.exe` (`0x0190f198`), or `-1` for `'NON'` so invisible ladders are hidden.
 * Zero heap allocations on canonical uppercase codes.
 */
export function evalAirLadderColorV(
  pack: GameAssetPack | null | undefined,
  colorCode: string | undefined,
): number {
  if (!colorCode) {
    return pack?.ribbons?.airLadderColorV?.DEF?.vCenter ?? 0.15625;
  }

  if (colorCode === 'NON' || colorCode === 'non') {
    return -1;
  }

  // Fast path: check canonical uppercase key directly (zero string allocation)
  const colorMap = pack?.ribbons?.airLadderColorV;
  if (colorMap) {
    const canonical = AIR_LADDER_COLOR_CANONICAL[colorCode] ?? colorCode;
    const entry = colorMap[canonical];
    if (entry !== undefined) {
      return entry.vCenter;
    }
  }

  const fallbackDirect = AIR_LADDER_COLOR_V_FALLBACK[colorCode];
  if (fallbackDirect !== undefined) {
    return fallbackDirect;
  }

  // Case-insensitive fallback for non-uppercase chart inputs
  const upper = colorCode.toUpperCase();
  if (upper === 'NON') {
    return -1;
  }
  if (colorMap) {
    const canonical = AIR_LADDER_COLOR_CANONICAL[upper] ?? upper;
    const entry = colorMap[canonical];
    if (entry !== undefined) {
      return entry.vCenter;
    }
  }
  return AIR_LADDER_COLOR_V_FALLBACK[upper] ?? 0.15625;
}
