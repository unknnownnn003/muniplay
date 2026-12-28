import { t, type StudioLocale } from '../i18n/index.js';
import type { ActiveChartMetadata } from '../store.js';
import { createButton, getDifficultyCode, setButtonLabel } from '../ui/primitives.js';

export class PortraitSong {
  readonly element = document.createElement('div');
  readonly picker: HTMLButtonElement;
  private readonly details = document.createElement('div');
  private readonly jacket = document.createElement('img');
  private readonly title = document.createElement('h2');
  private readonly artist = document.createElement('p');
  private readonly difficulty = document.createElement('span');
  private readonly status = document.createElement('p');
  private readonly hint = document.createElement('p');
  private readonly overview: HTMLButtonElement;
  private jacketUrl: string | null = null;

  constructor(onOverview: (button: HTMLButtonElement) => void, onPick: (button: HTMLButtonElement) => void) {
    this.element.className = 'portrait-song';
    this.element.dataset.testid = 'portrait-song';
    this.details.className = 'portrait-song-details';
    this.title.className = 'portrait-song-title';
    this.artist.className = 'portrait-song-artist';
    this.difficulty.className = 'diff-pill';
    this.status.className = 'portrait-song-status';
    this.status.setAttribute('role', 'status');
    this.hint.className = 'portrait-song-hint';
    this.hint.dataset.testid = 'portrait-rotate-hint';
    const cover = document.createElement('div');
    cover.className = 'portrait-cover library-jacket';
    cover.setAttribute('aria-hidden', 'true');
    this.jacket.alt = '';
    this.jacket.decoding = 'async';
    this.jacket.className = 'library-jacket-image';
    this.jacket.addEventListener('load', () => { this.jacket.dataset.loaded = 'true'; });
    this.jacket.addEventListener('error', () => { delete this.jacket.dataset.loaded; });
    cover.appendChild(this.jacket);
    this.details.append(cover, this.title, this.artist, this.difficulty);
    const actions = document.createElement('div');
    actions.className = 'portrait-song-actions';
    this.overview = createButton({
      variant: 'primary', testId: 'portrait-overview', onClick: () => onOverview(this.overview),
    });
    this.picker = createButton({
      variant: 'ghost', testId: 'portrait-song-picker', onClick: () => onPick(this.picker),
    });
    actions.append(this.overview, this.picker);
    this.element.append(this.details, this.status, actions, this.hint);
  }

  update(meta: ActiveChartMetadata | null, locale: StudioLocale, status: string, available: boolean): void {
    this.details.hidden = !meta;
    this.overview.hidden = !meta;
    this.overview.disabled = !available;
    this.hint.hidden = !meta;
    if (this.status.textContent !== status) this.status.textContent = status;
    if (meta) {
      this.title.textContent = meta.title;
      this.artist.textContent = meta.artist;
      this.difficulty.dataset.diff = String(meta.difficulty);
      const level = meta.levelDisplay || (meta.level > 0 ? meta.level.toFixed(1) : '');
      this.difficulty.textContent = [getDifficultyCode(meta.difficulty), level].filter(Boolean).join(' ');
    }
    const url = meta?.jacketUrl || null;
    if (url !== this.jacketUrl) {
      this.jacketUrl = url;
      delete this.jacket.dataset.loaded;
      if (url) this.jacket.src = url;
      else this.jacket.removeAttribute('src');
    }
    setButtonLabel(this.overview, t(locale, 'portraitOverview'));
    setButtonLabel(this.picker, t(locale, 'officialQuickTitle'));
    this.hint.textContent = t(locale, 'rotatePrompt');
  }
}
