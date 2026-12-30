import type { MuniPlayer } from '@muniplay/player';
import { OverviewPanel, type OverviewHost, type OverviewSettings } from '@muniplay/overview';
import type { StudioState, StudioStore } from '../store.js';
import { saveFile } from '../ui/save-file.js';

const overviewSettings = (state: StudioState): OverviewSettings => ({
  skin: state.overviewNoteSkin, showHeaven: state.overviewShowHeaven, showAir: state.overviewShowAir,
});

/** The chart picture of the workbench: the shared panel, driven by the player and the Studio settings. */
export class ChartOverview {
  readonly element: HTMLDialogElement;
  private readonly panel: OverviewPanel;

  constructor(private readonly player: MuniPlayer, store: StudioStore, metadataReady: () => boolean,
    exportCancelled?: (message: string) => void) {
    const host: OverviewHost = {
      getChart: () => player.getChart(),
      getAssetPack: () => player.getAssetPack(),
      getPlayOptions: () => player.getPlayOptions(),
      getMediaMs: () => player.getAudioEngine().getMediaMs(),
      getDurationMs: () => player.getAudioEngine().getDurationMs(),
      seek: (ms) => player.seek(ms),
      getLocale: () => store.getState().locale,
      getMetadata: () => store.getState().activeChart,
      metadataReady,
      getSettings: () => overviewSettings(store.getState()),
      updateSettings: ({ skin, showHeaven, showAir }) => {
        if (skin !== undefined) store.setOverviewNoteSkin(skin);
        if (showHeaven !== undefined) store.setOverviewShowHeaven(showHeaven);
        if (showAir !== undefined) store.setOverviewShowAir(showAir);
      },
      saveFile,
      exportCancelled,
      subscribe: (listener) => {
        const releases = [
          player.on('snapshot', ({ curMs }) => listener.time(curMs)),
          player.on('seek', ({ curMs }) => listener.time(curMs)),
          player.on('load', () => listener.chart()),
          player.on('modechange', () => listener.options()),
          player.on('optionschange', () => listener.options()),
          store.subscribe((next, previous) => {
            listener.settings(overviewSettings(next), overviewSettings(previous));
            if (next.locale !== previous.locale || next.activeChart !== previous.activeChart) listener.metadata();
          }),
        ];
        return () => { for (const release of releases) release(); };
      },
    };
    this.panel = new OverviewPanel(host);
    this.element = this.panel.element as HTMLDialogElement;
  }

  open(origin: HTMLElement): void {
    // The panel covers the play field, so a manual run would only collect misses behind it.
    if (!this.panel.isOpen && this.player.getMode() === 'play') this.player.pause();
    this.panel.open(origin);
  }

  syncExport(): void {
    this.panel.syncExport();
  }
}
