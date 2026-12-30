import type { GameAssetManifest, NotesAtlasMetadata, RibbonLayerMap } from '@muniplay/renderer';
import type { OverviewAssets } from './host.js';

/** Reads the descriptions of the note and ribbon art. The panel loads the images it needs by itself. */
export async function loadOverviewAssets(baseUrl: string): Promise<OverviewAssets | null> {
  const base = baseUrl.replace(/\/+$/, '');
  const read = async <T>(path: string): Promise<T> => {
    const response = await fetch(`${base}/${path.replace(/^\/+/, '')}`);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.json() as Promise<T>;
  };
  try {
    const manifest = await read<GameAssetManifest>('manifest.json');
    const [notesAtlas, ribbons] = await Promise.all([
      read<NotesAtlasMetadata>((manifest.atlases.picture ?? manifest.atlases.notes).metadata), read<RibbonLayerMap>(manifest.ribbons.metadata),
    ]);
    return { baseUrl: base, manifest, notesAtlas, ribbons };
  } catch {
    return null;
  }
}
