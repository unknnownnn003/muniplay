import type { PlayOptions, SimulationSnapshot, SkillRuntime } from '@muniplay/core';
import type { GameAssetPack } from '../types.js';

export type ArcadeHudTrophyRarity = 'normal' | 'silver' | 'gold' | 'platinum' | 'rainbow';
/** Equippable frames `frame00000005` .. `frame00000001`, one per game version. */
export type ArcadeHudFrameTheme = 'mate' | 'verse' | 'luminous' | 'sun' | 'new';

export type ArcadeHudSkill =
  | 'none'
  | 'boost'
  | 'combo'
  | 'hard'
  | 'brave'
  | 'absolute'
  | 'catastrophy';

export interface ArcadeHudSongInfo {
  musicId?: number | string;
  title: string;
  artist: string;
  difficultyId: number;
  difficultyName?: string;
  level: number;
  levelDecimal?: number;
  levelDisplay?: string;
  /** WORLD'S END only: Music.xml `worldsEndTagName` and `starDifType` (half stars minus one, 0..9). */
  worldsEnd?: { tag: string; stars: number } | null;
  stageId?: string;
  trackNumber?: number;
  jacketImage?: CanvasImageSource | null;
  jacketUrl?: string | null;
}

/** Selected Chuni Penguin costume part textures (catalog `catalog/avatar/*_tex.png`). */
export interface ArcadeHudAvatarTextures {
  skin?: CanvasImageSource | null;
  wear?: CanvasImageSource | null;
  head?: CanvasImageSource | null;
  face?: CanvasImageSource | null;
  item?: CanvasImageSource | null;
  front?: CanvasImageSource | null;
  back?: CanvasImageSource | null;
}

/** Player card content. Omitted fields use the HUD defaults. */
export interface ArcadeHudPlayerProfile {
  playerName?: string;
  /** Omitted: `**`. */
  playerLevel?: number;
  /** Omitted: `*****`. */
  rating?: number;
  trophyText?: string;
  trophyRarity?: ArcadeHudTrophyRarity;
  /** Team bar above the title; hidden when omitted. */
  teamName?: string;
  /** Play-ticket strip under the name plate; hidden when omitted. */
  ticketName?: string;
  skill?: ArcadeHudSkill;
  credits?: number;
  frameTheme?: ArcadeHudFrameTheme;
  showCharacterWing?: boolean;
  /** Selected character bust (512x512 asset) overriding the default pack texture. */
  characterBust?: CanvasImageSource | null;
  /** Full-body ddsFile0. Null suppresses an unrelated pack default. */
  characterArt?: CanvasImageSource | null;
  /** Selected character icon (128x128 asset). */
  characterIcon?: CanvasImageSource | null;
  /** Selected nameplate image (576x228) overriding the default `nameplate` texture. */
  nameplateImage?: CanvasImageSource | null;
  /** Custom trophy title plate image (608x148) for trophies with a dedicated DDS. */
  trophyImage?: CanvasImageSource | null;
  /** Selected penguin costume textures for wear / head / face / skin / item / front / back. */
  avatarTextures?: ArcadeHudAvatarTextures | null;
}

export interface ArcadeHudFrameState {
  practice?: boolean;
  /** Absolute frame of the player result transition. Infinity suppresses the result clip. */
  resultAt?: number;
  curFrame: number;
  curMs: number;
  options: PlayOptions;
  snapshot: SimulationSnapshot;
  song: ArcadeHudSongInfo;
  profile?: ArcadeHudPlayerProfile;
}

export interface IArcadeHudRenderer {
  setSkill?(skill: SkillRuntime | null): void;
  setAssetPack(pack: GameAssetPack | null): void;
  setVisible(visible: boolean): void;
  isVisible(): boolean;
  resize(viewportWidthCss: number, viewportHeightCss: number, dpr?: number): void;
  render(state: ArcadeHudFrameState): void;
  /** Composites the final gameplay strip in the caller's 1920×1080 space. */
  renderResultHeader?(ctx: CanvasRenderingContext2D, state: ArcadeHudFrameState): void;
  /** Paints the costume at a result SRD reference cast's local origin. */
  renderResultAvatar?(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
    state: ArcadeHudFrameState, action: string, age: number): void;
  /** Lead-in the song start sequence needs before chart time 0; 0 or omitted without one. */
  readonly introLeadMs?: number;
  readonly hasSkillIntro?: boolean;
  reset(): void;
  dispose(): void;
}
