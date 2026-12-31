import { loadGameAssetPack, loadStageBackdropImage, type GameAssetPack, type GameAssetManifest } from '@muniplay/renderer';
import { defineMuniPlayer } from '@muniplay/player';

defineMuniPlayer();

export { MuniPlayer, MuniPlayerElement } from '@muniplay/player';
export { loadGameAssetPack, type GameAssetPack };

/** Prepare a complete replacement before touching the displayed field. */
export async function previewPack(base: GameAssetPack, folder: string, stage: string | null, hud: boolean, signal: AbortSignal) {
  const manifest = { ...base.manifest };
  if (signal.aborted) return null;
  if (stage || hud) {
    const response = await fetch(base.baseUrl + '/' + folder + '/manifest.json', { signal });
    if (!response.ok) throw Error('Missing preview assets');
    const extras: Pick<GameAssetManifest, 'stages' | 'hud'> = await response.json();
    if (stage) {
      const entry = extras.stages[stage];
      if (!entry) throw Error('Missing stage');
      manifest.stages = { [stage]: entry };
      manifest.fallbackStageId = stage;
      delete manifest.noStage;
    }
    if (hud) manifest.hud = extras.hud;
  }
  if (signal.aborted) return null;
  const pack = await loadGameAssetPack(base.baseUrl, { manifest, streamWebGL: true });
  if (!pack || signal.aborted) return null;
  if (hud && (!pack.hudLayout || !pack.hudTextures.playing_00 || !(pack.hudClipAtlas || pack.hudTextures.clips))) return null;
  if (stage) {
    await loadStageBackdropImage(pack, stage);
    if (!pack.stageScenes[stage]) return null;
  }
  return pack;
}
