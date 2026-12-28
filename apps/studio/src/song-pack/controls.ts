import type { StudioLocale } from '../i18n/index.js';
import { t } from '../i18n/index.js';
import { createButton } from '../ui/primitives.js';
import { type PackSong } from './indexer.js';
import { SongPackLibrary } from './library.js';
import { ZipDeflateUnavailable } from './zip.js';

type PackIssue = { type: 'invalid' | 'deflateUnavailable' | 'cancelled'; name: string };
type Status =
  | { type: 'reading' | 'saving' | 'deleteFailed' | 'removed'; name: string }
  | { type: 'checking'; name: string; done: number; total: number }
  | { type: 'done'; count: number; skipped: number; temporary: boolean; issues: PackIssue[] };

export function isSongPackFile(file: File): boolean {
  return /\.zip$/i.test(file.name) || /^(application\/zip|application\/x-zip-compressed)$/i.test(file.type);
}

export class SongPackControls {
  readonly library = new SongPackLibrary();
  private readonly views: SongPackView[] = [];
  private readonly listeners: Array<() => void> = [];
  private status: Status | null = null;
  private busy = false;
  private queue: Promise<void> = Promise.resolve();

  constructor() {
    void this.library.ready.then(() => {
      this.catalogChanged();
    });
  }

  get songs(): PackSong[] {
    return this.library.list().flatMap((pack) => pack.songs);
  }

  onCatalogChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  createView(locale: StudioLocale): SongPackView {
    const view = new SongPackView(locale, (id, name, language) => {
      if (window.confirm(t(language, 'packsConfirmDelete', { name }))) {
        void this.schedule(() => this.remove(id, name));
      }
    });
    this.views.push(view);
    this.render();
    return view;
  }

  importFiles(files: File[]): Promise<void> {
    return this.schedule(() => this.importNow(files));
  }

  private schedule(work: () => Promise<void>): Promise<void> {
    const result = this.queue.then(work);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async importNow(files: File[]): Promise<void> {
    this.busy = true;
    let count = 0;
    let skipped = 0;
    let temporary = false;
    const issues: PackIssue[] = [];
    for (const file of files) {
      this.status = { type: 'reading', name: file.name };
      this.render(false);
      let lastUpdate = -Infinity;
      try {
        const { pack, saved, cancelled } = await this.library.import(file, ({ done, total }) => {
          const now = performance.now();
          if (done !== total && now - lastUpdate < 90) return;
          lastUpdate = now;
          this.status = { type: 'checking', name: file.name, done, total };
          this.render(false);
        }, () => {
          this.status = { type: 'saving', name: file.name };
          this.render(false);
        }, (existing) => window.confirm(t(this.views[0]?.language ?? 'zh-CN', 'packsConfirmReplace', {
          name: existing.name,
        })));
        if (cancelled || !pack.songs.length) {
          issues.push({ type: cancelled ? 'cancelled' : 'invalid', name: file.name });
        } else {
          count += pack.songs.length;
          skipped += pack.skipped;
          temporary ||= !saved;
        }
      } catch (error) {
        issues.push({
          type: error instanceof ZipDeflateUnavailable ? 'deflateUnavailable' : 'invalid',
          name: file.name,
        });
      }
    }
    this.busy = false;
    this.status = { type: 'done', count, skipped, temporary, issues };
    if (count) this.catalogChanged();
    else this.render();
  }

  private async remove(id: string, name: string): Promise<void> {
    this.busy = true;
    this.status = null;
    this.render();
    try {
      await this.library.delete(id);
      this.status = { type: 'removed', name };
    } catch {
      this.status = { type: 'deleteFailed', name };
    }
    this.busy = false;
    this.catalogChanged();
  }

  private catalogChanged(): void {
    this.render();
    for (const listener of this.listeners) listener();
  }

  private render(manage = true): void {
    for (const view of this.views) view.update(this.library, this.status, this.busy, manage);
  }
}

class SongPackView {
  readonly feedback = document.createElement('div');
  readonly management = document.createElement('details');
  private readonly progress = document.createElement('progress');
  private readonly status = document.createElement('div');
  private readonly summary = document.createElement('summary');
  private readonly rows = document.createElement('div');
  private refreshLocale?: () => void;

  constructor(
    private locale: StudioLocale,
    private readonly remove: (id: string, name: string, locale: StudioLocale) => void,
  ) {
    this.feedback.className = 'pack-feedback';
    this.progress.style.width = '100%';
    this.status.className = 'ctrl-desc';
    this.status.setAttribute('role', 'status');
    this.status.dataset.testid = 'song-pack-status';
    this.feedback.append(this.progress, this.status);
    this.management.className = 'pack-management';
    this.summary.className = 'ctrl-label';
    this.management.append(this.summary, this.rows);
  }

  setLocale(locale: StudioLocale): void {
    this.locale = locale;
    this.refreshLocale?.();
  }

  get language(): StudioLocale {
    return this.locale;
  }

  update(library: SongPackLibrary, status: Status | null, busy: boolean, manage: boolean): void {
    this.refreshLocale = () => this.update(library, status, busy, true);
    const loc = this.locale;
    this.progress.hidden = status?.type !== 'reading' && status?.type !== 'checking' && status?.type !== 'saving';
    this.progress.setAttribute('aria-label', t(loc, 'packsReadingProgress'));
    this.progress.removeAttribute('value');

    let message = '';
    switch (status?.type) {
      case 'reading': message = t(loc, 'packsReading', status); break;
      case 'checking':
        this.progress.max = Math.max(1, status.total);
        this.progress.value = status.done;
        message = t(loc, 'packsChecking', status);
        break;
      case 'saving': message = t(loc, 'packsSaving', status); break;
      case 'deleteFailed': message = t(loc, 'packsDeleteFailed', status); break;
      case 'removed': message = t(loc, 'packsRemoved', status); break;
      case 'done':
        if (status.count) {
          message = t(loc, status.skipped ? 'packsDoneSkipped' : 'packsDone', {
            count: status.count, skipped: status.skipped,
          });
        }
        if (status.temporary) message += ' ' + t(loc, 'packsNotSaved');
        for (const issue of status.issues) {
          const key = issue.type === 'invalid' ? 'packsInvalid' :
            issue.type === 'cancelled' ? 'packsReplaceCancelled' : 'packsDeflateUnavailable';
          message += (message ? '\n' : '') + t(loc, key, issue);
        }
        break;
    }
    if (this.status.textContent !== message) this.status.textContent = message;

    this.feedback.hidden = !message && this.progress.hidden;
    if (!manage) return;
    const packs = library.list();
    this.management.hidden = packs.length === 0;
    this.summary.textContent = t(loc, 'packsManage', { count: packs.length });
    this.rows.replaceChildren();
    for (const pack of packs) {
      const row = document.createElement('div');
      row.className = 'official-meta-row';
      const label = document.createElement('span');
      label.className = 'ctrl-desc';
      label.textContent = t(loc, 'packsSummary', { name: pack.name, count: pack.songs.length });
      if (!library.isSaved(pack)) label.textContent += ' · ' + t(loc, 'packsSessionOnly');
      const button = createButton({
        label: t(loc, 'packsDelete'), variant: 'ghost', onClick: () => this.remove(pack.id, pack.name, loc),
      });
      button.setAttribute('aria-label', t(loc, 'packsDeleteName', { name: pack.name }));
      button.style.minHeight = '40px';
      button.style.minWidth = '40px';
      button.disabled = busy;
      row.append(label, button);
      this.rows.appendChild(row);
    }
  }
}
