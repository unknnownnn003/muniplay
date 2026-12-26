import type { MuniPlayer, MuniPlayerElement } from '@muniplay/player';
import type {
  ArcadeHudPlayerProfile,
  ArcadeHudSongInfo,
  FieldWallId,
  GameAssetPack,
} from '@muniplay/renderer';
import type { StudioLocale } from './i18n/index.js';

/**
 * Forward-compatible surface for optional arcade-asset & HUD methods on `MuniPlayer`.
 * Falls back cleanly to `player.getRenderer()` when `MuniPlayer` does not expose a
 * direct convenience wrapper yet.
 */
interface MuniPlayerArcadeSurface {
  setAssetPack?(pack: GameAssetPack | null): void;
  setStageId?(stageId: string | null): void;
  setFieldWallId?(wallId: FieldWallId): void;
  setHudSongInfo?(info: ArcadeHudSongInfo): void;
  setHudVisible?(visible: boolean): void;
  setArcadeHudVisible?(visible: boolean): void;
  setHudPlayerProfile?(profile: ArcadeHudPlayerProfile): void;
  setArcadeHudProfile?(profile: ArcadeHudPlayerProfile): void;
  setLocale?(locale: StudioLocale): void;
}

interface MuniPlayerElementLocaleSurface {
  setLocale?(locale: StudioLocale): void;
}

function asSurface(player: MuniPlayer): MuniPlayerArcadeSurface {
  return player as unknown as MuniPlayerArcadeSurface;
}

export function applyPlayerAssetPack(player: MuniPlayer, pack: GameAssetPack | null): void {
  const surface = asSurface(player);
  if (typeof surface.setAssetPack === 'function') {
    surface.setAssetPack(pack);
  } else {
    player.getRenderer().setAssetPack?.(pack);
  }
}

export function applyPlayerStageId(player: MuniPlayer, stageId: string | null): void {
  const surface = asSurface(player);
  if (typeof surface.setStageId === 'function') {
    surface.setStageId(stageId);
  } else {
    player.getRenderer().setStageId?.(stageId);
  }
}

export function applyPlayerFieldWallId(player: MuniPlayer, wallId: FieldWallId): void {
  const surface = asSurface(player);
  if (typeof surface.setFieldWallId === 'function') {
    surface.setFieldWallId(wallId);
  } else {
    player.getRenderer().setFieldWallId?.(wallId);
  }
}

export function applyPlayerHudSongInfo(player: MuniPlayer, info: ArcadeHudSongInfo): void {
  const surface = asSurface(player);
  surface.setHudSongInfo?.(info);
}

export function applyPlayerHudVisible(player: MuniPlayer, visible: boolean): void {
  const surface = asSurface(player);
  if (typeof surface.setArcadeHudVisible === 'function') {
    surface.setArcadeHudVisible(visible);
  } else {
    surface.setHudVisible?.(visible);
  }
}

export function applyPlayerHudProfile(
  player: MuniPlayer,
  profile: ArcadeHudPlayerProfile,
): void {
  const surface = asSurface(player);
  if (typeof surface.setArcadeHudProfile === 'function') {
    surface.setArcadeHudProfile(profile);
  } else {
    surface.setHudPlayerProfile?.(profile);
  }
}

export function applyPlayerLocale(
  player: MuniPlayer,
  element: MuniPlayerElement,
  locale: StudioLocale,
): void {
  const surface = asSurface(player);
  surface.setLocale?.(locale);
  const elSurface = element as unknown as MuniPlayerElementLocaleSurface;
  elSurface.setLocale?.(locale);
  element.setAttribute('lang', locale);
}
