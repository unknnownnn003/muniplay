# Video export

Renders a chart, or a part of it, to an MP4 or WebM file with the player's own picture and sound. Every picture and
every sound is placed on the clock of the file, so a slow device takes longer but drops nothing.

## From a shell

```sh
node scripts/export-video.mjs --chart 0003_03.c2s --music 0003.mp3 --assets <game-assets> \
  --from 30 --to 45 --size 1920x1080 --fps 60 --out clip.mp4
```

Needs the packages of this repository (`npm install`) and an installed Chrome, or `--browser <path>`. No build is
required. On success it prints one line of JSON with the file, size, frame rate, duration and codecs. Otherwise it
prints the reason to stderr and exits with 1. `--help` lists every option.

`--settings` takes a JSON file or JSON text:

```json
{
  "player": { "stageId": "000012", "playbackRate": 0.5, "playOptions": { "mirror": true } },
  "song": { "title": "Example", "artist": "Example", "difficultyName": "MASTER", "level": 13, "levelDisplay": "13+" },
  "judgeRanges": { "enabled": true }
}
```

`player` is the option of the same name below. `song` and `judgeRanges` go to `setHudSongInfo()` and `setJudgeRanges()`.

Pictures are drawn in software unless `--gpu` is given, so a machine without a graphics card works too, slowly.
`renderer` in the result names what drew them. On a laptop with two graphics cards `--gpu` may pick the slower one;
`--gpu --angle vulkan` picks the NVIDIA card with Chrome on Windows.

## From a page

```ts
import { exportVideo } from '@muniplay/player/video-export';

const { blob } = await exportVideo({
  chart, music: '/music/0003.mp3', assets: '/game-assets',
  startMs: 30_000, endMs: 45_000,
  player: { playOptions: { mirror: true } },
  configure: (player) => player.setHudSongInfo({ title, artist, jacketUrl }),
  onProgress: (progress) => { bar.value = progress; },
  signal: controller.signal,
});
```

| Option | Use |
| --- | --- |
| `chart` | Address, text (`{ text, filename }`) or parsed chart. |
| `music` | Address, `Blob`, `ArrayBuffer` or `AudioBuffer`. Without it only the note sounds are heard. |
| `assets` | Address of a game asset folder, or a loaded pack that no other player has used. Without it the built-in graphics and sounds are used. |
| `startMs`, `endMs` | The part to export, in chart time. Without `startMs` the clip starts with the song, including the opening when the arcade HUD is shown. Without `endMs` it goes on to the end of the song. Notes before `startMs` count as played. |
| `width`, `height`, `fps` | Even pixel numbers. Default 1920 × 1080 at 60. |
| `format`, `videoBitrate` | `'mp4'` (default) or `'webm'`. The bitrate defaults to 0.1 bit per pixel. |
| `player` | Player settings: `mode`, `playOptions`, `quality`, `stageId`, `fieldWallId`, `aspectMode`, `arcadeHudVisible`, `noteThickness`, `sePreset`, `playbackRate`, `bgmVolume`, `masterSeVolume` and so on. Autoplay at high quality by default. |
| `configure(player)` | For what has a method instead of an option, such as `setSkill`, `setJudgeRanges` or `setMode('replay', replay)`. |
| `onProgress`, `signal` | Progress from 0 to 1, and cancelling. |

The result has `blob`, `width`, `height`, `fps`, `durationMs`, `videoCodec` and `audioCodec`.

- The page needs WebCodecs for video and audio, and HTTPS or `localhost`. It may be in the background.
- MP4 holds H.264 and AAC where the browser can encode them. Chromium on Linux has no AAC encoder, so a page there
  falls back to Opus, which some players cannot read. The shell command brings its own AAC encoder.
- A playback rate other than 1 changes the pitch of the music.
- The result screen after the song is not part of the video.
- The whole file is kept in memory: about 90 MB a minute at the default size.
