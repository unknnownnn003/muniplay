# MuniPlay

High-precision CHUNITHM chart rendering and gameplay simulation engine, embeddable Web SDK (`<muni-player>`), and standalone interactive workbench.

MuniPlay is a TypeScript implementation targeting 1:1 arcade reproduction, verified against primary arcade runtime behavior and the full 7,065-chart official `.c2s` corpus, with zero runtime framework dependencies.

---

## Architecture & Packages

| Package | Role | Runtime Dependencies |
| :--- | :--- | :--- |
| **`@muniplay/core`** (`packages/core`) | Headless parsers (`.c2s`, `.sus`, `.ugc` v8, `Music.xml`), IEEE-754 `float32` timing & `ProgJudge` engine, multi-timeline `SFL`/`SLP`/`SLA` & `DCM` scroll kinematics, 6 `JudgeTiming` presets, overlap `CUT`/`MINIMALIZE`/`FIX` & FIFO arbiter, exact 64-bit `1,010,000` scoring, exact 60,000-point Clear Gauge + `Skill.xml` modifiers (Boost / Combo / Death Penalty / end bonuses), mirror involution, and deterministic replay verification. | None (`0` DOM / WebGL / WebAudio) |
| **`@muniplay/renderer`** (`packages/renderer`) | 120fps+ zero-GC WebGL2 3D perspective field renderer with live 3D animated stage replay (`StageSceneRenderer`), (exact right-handed `nf_gamecamera` optics, 9-slice beveled 3D notes, piecewise-linear ribbons with reverse-scroll winding flip, 16-color `ALD` Air-Crush rails, `FieldWall` 3D shutter, Layer 14 `FieldInfo`, 3D world-Z `JudgePos` popups) + `Canvas2DFallbackRenderer`. | `@muniplay/core` |
| **`@muniplay/player`** (`packages/player`) | Embeddable imperative `MuniPlayer` controller, `<muni-player>` Shadow DOM Custom Element, 2nd-order PI `PllAudioClock`, 10 procedural WebAudio SE presets (`A..J`) + extracted CRI HCA SE/voice playback, and `InputHub` (multi-touch canvas, 16×2 capacitive slider + 6-IR touch deck, keyboard, Brokenithm WebSocket, WebHID, WebUSB, WebSerial). | `@muniplay/core`, `@muniplay/renderer` |
| **`@muniplay/studio`** (`apps/studio`) | Standalone browser workbench with 3 built-in showcase charts, deterministic stereo DSP music synthesizer, live Play Options inspector, multi-difficulty folder/file drag-and-drop loader, 2ms timing histogram analytics, and replay verifier. | Workspace packages only |

---

## Local Studio release pack

Generate the pack from a complete extracted `game-assets` directory and build Studio with it.

```sh
npm run pack:release -- --out ./release-game-assets
MUNIPLAY_RELEASE_PACK_DIR=./release-game-assets npm --workspace @muniplay/studio run build:release
```

The generator reads `apps/studio/public/game-assets` by default. Pass `--source <directory>` to use another local copy and choose a new output directory. It writes `release-files.json` with the asset paths and sizes. Studio copies that pack into `apps/studio/dist-release/game-assets`. The usual Studio build still uses `public/`.

The pack includes the playfield, note and judgement graphics, fonts, HUD, opening and result/skill assets, and all gameplay SE and TAP presets. It includes one fallback stage, penguin profile, normal outfit, nameplate, title, and voice. Songs, charts, jackets, and BGM are excluded by default. Add `--songs 3030,2999` to include selected songs, all their charts and jackets, and any BGM already present in the source pack.

The release pack may include the official game assets needed for gameplay and may be published with them.

## Standalone builds

These build without game assets and contain only this repository's code, its procedural graphics and the built-in demo songs. Players can import their own songs from a ZIP, see [`docs/SONG_PACK.md`](./docs/SONG_PACK.md).

```sh
npm --workspace @muniplay/studio run build:engine
node scripts/build-standalone.mjs ./MuniPlay.html          # one file, opens with a double click
node scripts/build-standalone.mjs ./personal.html <pack>    # same, with an asset pack inside
android/build.sh apps/studio/dist-engine ./MuniPlay.apk    # needs the Android SDK, see the script
```

## Quick Start

```bash
# Install dependencies (Node.js 22+)
npm install

# Launch MuniPlay Studio dev server
npm run dev

# Typecheck & build all packages + Studio bundle
npm run build

# Run Tier 1 & Tier 3 unit + oracle test suite (Vitest)
npm test

# Run zero-allocation & frame-step benchmarks
npm run bench

# Run real WebGL2 browser E2E suite (Playwright)
npm run test:e2e
```

### Optional: Read-Only Local HDD Corpus Verification

To verify `@muniplay/core` against a local CHUNITHM HDD + Option directory strictly in read-only mode (no files modified or copied):

```bash
node scripts/verify-hdd-corpus.mjs \
  --hdd-path "E:/path/to/HDD/data/A000/music" \
  --hdd-path "E:/path/to/option"
```

### Optional: Local Game Assets

The player and Studio run without game assets, using procedural geometry and synthesized audio. If a prepared asset pack exists in the git-ignored `apps/studio/public/game-assets/` directory, Studio loads it automatically. You can also attach your own audio per song in the Charts panel, or set `MUNIPLAY_SONGS_DIR` (for example in the git-ignored `apps/studio/.env.local`) to a folder with `<musicId>.mp3` files and their `index.json`; the dev and preview servers then load the music of every song by default. See `docs/SPECIFICATION.md` section 6.

---

## Embedding MuniPlay as an SDK

### 1. Declarative Web Component (`<muni-player>`)

```html
<script type="module">
  import '@muniplay/player/element';
</script>

<muni-player
  src="/charts/demo.c2s"
  audio="/charts/demo.ogg"
  mode="play"
  speed="7.5"
  field-wall="2"
  judge-pos="1"
  field-info="COMBO"
  controls
  touch-deck
></muni-player>
```

Canvas touch defaults to **Stroke**. Tap a lane to hit a note and swipe up or down for AIR. AIR holds continue after you lift your finger. For **Classic** AIR bands, set `touch-stroke="false"` on `<muni-player>` or choose **Input → Touch → Classic** in Studio. Removing the attribute restores the default.

### 2. Imperative TypeScript / JavaScript SDK

```ts
import { createMuniPlayer } from '@muniplay/player';

const player = createMuniPlayer(document.getElementById('stage')!, {
  mode: 'play',
  stagePalette: 0,
  playOptions: {
    speed: 9.0,
    mirror: false,
    playTimingOffset: 0.0,   // Offset A (-2.0 .. +2.0 frames @ 60Hz)
    judgeTimingOffset: 0.0,  // Offset B (-2.0 .. +2.0 frames @ 60Hz)
    judgePreset: 'normal',
    fieldWallLevel: 0,
    fieldColorLevel: 0,
    guideLine: 4,
    judgePos: 1,
  },
});

await player.load({ text: c2sText, format: 'c2s' }, audioArrayBuffer);
await player.play();

player.on('judge', (ev) => {
  console.log(ev.grade, ev.fastLate, ev.deltaMs);
});
```

`MuniPlayer` and `InputHub` accept `touchStroke: false` for Classic, `true` for Stroke, or a tuning object such as `{ minTravelMm: 3.5, coverageMm: 1 }`. Canvas adapters inherit the hub default. To switch live, use `player.setTouchStrokeOptions(false)` or `element.touchStroke = false`. The separate touch deck keeps its AIR strips. Keyboard and controller inputs keep their native sampling.

### 3. Video Export

```ts
import { exportVideo } from '@muniplay/player/video-export';

const { blob } = await exportVideo({
  chart: '/charts/0003_03.c2s', music: '/music/0003.mp3', assets: '/game-assets',
  startMs: 30_000, endMs: 45_000, width: 1920, height: 1080, fps: 60,
});
```

`node scripts/export-video.mjs` does the same from a shell. See [docs/VIDEO_EXPORT.md](./docs/VIDEO_EXPORT.md).

### 4. Headless Simulation & Deterministic Replay Verification (`@muniplay/core`)

```ts
import { parseC2s, SimulationEngine, verifyReplay } from '@muniplay/core';

const chart = parseC2s(c2sText);
const sim = new SimulationEngine(chart, { mode: 'autoplay' });
const finalSnap = sim.seek(chart.finalMsec / (1000 / 60) + 30);

console.log(finalSnap.score); // 1010000
```

---

## Ground-Truth Mechanics Specification

See [`docs/SPECIFICATION.md`](./docs/SPECIFICATION.md) for the complete mathematical and binary-verified specification of `.c2s` / `.sus` / `.ugc` parsing, 3D camera projection, scroll kinematics, `JudgeTiming` windows, `ProgJudge` tick generation, scoring, Clear Gauge weights, and Play Options.

---

## License

The code in this repository is released under the [MIT License](./LICENSE). It does not cover CHUNITHM or any other game's assets, music or charts, which belong to their owners and are not included here. This is an unofficial project, not affiliated with or endorsed by SEGA.
