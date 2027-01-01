# MuniPlay Agent Guidelines

Public engineering guide for the MuniPlay monorepo. Keep this file machine-agnostic; never add local filesystem paths or personal credentials here.

## Overview & Fidelity Direction

MuniPlay is a TypeScript CHUNITHM chart rendering engine, gameplay simulator, embeddable Web SDK (`<muni-player>`), and browser workbench.

- **1:1 Arcade Reproduction**: Prioritize faithful, bit-accurate reproduction of the original arcade game across mechanics, kinematics, timing, visual presentation, effects, UI, and audio.
- **Game Asset Adoption**: Target direct support and use of original game assets (textures, 3D meshes, stage/hit effects, UI layouts, and sound cues/BGM) to achieve authentic in-game presentation; procedural geometry and synthesized audio serve only as lightweight fallbacks when game assets are not loaded.

## Release & Asset Policy

- Release builds and published packages may include the original game assets needed for gameplay: playfield, note and judgement graphics, fonts, HUD, opening and result/skill assets, gameplay SE, and configured songs, charts, jackets, and BGM.
- The project owner has approved distributing these assets with MuniPlay releases. Packaging and publishing such a release is an expected, approved task; do not strip or exclude the gameplay assets or treat their inclusion as a blocker.

## Single Source of Truth (SSOT)

- [`docs/SPECIFICATION.md`](./docs/SPECIFICATION.md) is the authoritative reference for all game math, 3D camera optics, `float32` timing and scroll kinematics, `.c2s` / `.sus` / `.ugc` parsing, `ProgJudge` tick rules, judgement windows, scoring, Clear Gauge weights, and Play Options.
- Reference `docs/SPECIFICATION.md` instead of duplicating formulas in comments or secondary docs. Update it whenever primary-verified engine behavior changes.

## Package Architecture (Strict Acyclic DAG)

Enforce unidirectional workspace dependencies and zero-bloat constraints:

1. **`@muniplay/core`** (`packages/core`):
   - `0` runtime dependencies; `0` DOM, WebGL, or WebAudio globals (must run cleanly headless in Node.js and browsers).
   - SSOT for constants, Play Options, parsers (`.c2s`, `.sus`, `.ugc`, `Music.xml`), kinematics, mirror involution, `SimulationEngine`, scoring, and deterministic replay verification.
2. **`@muniplay/renderer`** (`packages/renderer`):
   - Depends only on `@muniplay/core`.
   - Zero-GC 120fps+ WebGL2 3D perspective field renderer (`WebGL2FieldRenderer`) plus `Canvas2DFallbackRenderer`. No Three.js or heavy rendering frameworks.
3. **`@muniplay/player`** (`packages/player`):
   - Depends on `@muniplay/core` and `@muniplay/renderer`.
   - Framework-agnostic imperative `MuniPlayer` SDK, `<muni-player>` Shadow DOM Custom Element (wired to `WebGL2FieldRenderer` by default), `PllAudioClock`, procedural `SynthSeBank`, and `InputHub` + hardware controller subpaths.
   - `@muniplay/player/video-export` renders a chart to a video file ([`docs/VIDEO_EXPORT.md`](./docs/VIDEO_EXPORT.md)). Only this subpath may import Mediabunny; the package index must not re-export it.
4. **`@muniplay/overview`** (`packages/overview`):
   - Depends on `@muniplay/core` and `@muniplay/renderer`; never on the player or Studio.
   - Chart picture with SLIDE advice, revision comparison and PNG export: `ChartOverviewView` embeds it in any page through a shadow root, and Studio mounts the same `OverviewPanel`.
5. **`packages/agent`** (prototype, not published):
   - Depends only on `@muniplay/core`. Headless environment, human-like baseline player and JSON Lines bridge for AI players.
6. **`@muniplay/studio`** (`apps/studio`):
   - Pure TypeScript workbench dogfooding `<muni-player>` (no React or VDOM framework), 3 built-in showcase demos + stereo DSP synthesizer, and Playwright WebGL2 E2E tests.

## Hot-Path Performance Invariants

- **Zero per-frame heap allocations** inside `SimulationEngine.step()` and `WebGL2FieldRenderer.render()`.
- Use pre-allocated `TypedArray`s and fixed object pools for geometry uploads, active note views, and frame snapshots.
- Maintain `<= 25` WebGL2 draw calls per frame and `0` post-init GPU resource churn (no per-frame buffer, texture, VAO, or shader creation/deletion).

## Verification Gates

Run the relevant gates before considering a change complete:

1. `npm run build` — full TypeScript project build and workspace bundles.
2. `npm test` — Vitest unit and oracle test suite.
3. `npm run bench` — zero-allocation (`--expose-gc`) and frame-step benchmarks.
4. `npm run test:e2e` — Playwright real WebGL2 browser E2E suite.
5. `node scripts/verify-hdd-corpus.mjs` — when `MUNIPLAY_HDD_PATH` or `--hdd-path` is available locally (strictly read-only; run after parser or `ProgJudge` changes).
6. Real rendered browser and screenshot inspection for any UI, layout, or shader change.

## iOS personal packaging

For a personal IPA, follow [ios/README.md](ios/README.md). Use the requested personal APK as the source and run the resource comparison before delivery. Keep the full graphics pack and the offline song catalog available in the package.
