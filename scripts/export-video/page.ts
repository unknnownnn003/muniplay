import { registerAacEncoder } from '@mediabunny/aac-encoder';
import { canEncodeAudio } from 'mediabunny';
import { exportVideo, type VideoExportOptions, type VideoExportResult } from '@muniplay/player/video-export';

export interface ExportJob extends Pick<VideoExportOptions, 'startMs' | 'endMs' | 'width' | 'height' | 'fps' | 'format' | 'videoBitrate' | 'player'> {
  readonly chartName: string;
  readonly music: boolean;
  readonly assets: boolean;
  readonly jacket: boolean;
  /** Arguments of the player methods of the same name. */
  readonly song?: Parameters<import('@muniplay/player').MuniPlayer['setHudSongInfo']>[0];
  readonly judgeRanges?: Parameters<import('@muniplay/player').MuniPlayer['setJudgeRanges']>[0];
}

declare global {
  interface Window {
    runExport(job: ExportJob): Promise<Omit<VideoExportResult, 'blob'> & { renderer: string }>;
    reportProgress(progress: number): void;
  }
}

/** The graphics card that draws the pictures, or the software in its place. */
function rendererName(): string {
  const gl = document.createElement('canvas').getContext('webgl2');
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  return info ? String(gl!.getParameter(info.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}

window.runExport = async ({ chartName, music, assets, jacket, song, judgeRanges, ...options }) => {
  // Chromium on Linux has no AAC encoder, and some players cannot read Opus in an MP4 file.
  if (!await canEncodeAudio('aac')) registerAacEncoder();
  const response = await fetch('/input/chart');
  let last = 0;
  const { blob, ...result } = await exportVideo({
    ...options,
    chart: { text: await response.text(), filename: chartName },
    music: music ? '/input/music' : null,
    assets: assets ? '/input/assets' : null,
    configure(player) {
      if (song || jacket) player.setHudSongInfo({ ...song, ...(jacket ? { jacketUrl: '/input/jacket' } : {}) });
      if (judgeRanges) player.setJudgeRanges(judgeRanges);
    },
    onProgress(progress) {
      if (progress < last + 0.01 && progress < 1) return;
      window.reportProgress(last = progress);
    },
  });
  const saved = await fetch('/output', { method: 'POST', body: blob });
  if (!saved.ok) throw new Error('Failed to write the video.');
  return { ...result, renderer: rendererName() };
};
