# MuniPlay Ground-Truth Engine Specification

This document records the primary-source mechanics implemented in `@muniplay/core`, `@muniplay/renderer`, and `@muniplay/player`, verified against SDHD 2.50.00 runtime machine code, binary configuration tables (`*TableRecord.bin`), `JudgeTiming*.ini`, `.svo` / `.afb` spatial assets, and 100% of the 7,065 official `.c2s` charts.

---

## 1. 3D Playfield Coordinate System & Camera Optics

### 1.1 Right-Handed World Coordinates (`+X` Right, `+Y` Up, `-Z` Into Screen)
- **Playfield Width**: 16 lanes (`0..15`) span `X ∈ [-32.0, +32.0]` (`64.0` world units total, `4.0` units/lane):
  - `X_edge(lane) = (lane - 8.0) * 4.0`
  - `X_center(lane, width) = (lane + width * 0.5 - 8.0) * 4.0`
- **Air Height (`Y`)**:
  - `Y_world(h) = (h - 1.0) * 3.8935` (`h = 1.0 -> 0.0`, standard Air/AirHold `h = 5.0 -> 15.574`).
  - Floating Air-Action / Air-Slide / Air-Crush bars sit at `Y_bar(h) = (h - 1.0) * 3.8935 + 0.15`.
- **Key `Z` Planes**:
  - **Judge Line (`GoalLine`)**: `Z_judge = -65.0` (mesh extent `Z ∈ [-67.6829, -62.3171]`).
  - **Deck Extent**: `Z ∈ [-692.2, -65.0]`.
  - **Note Visibility**: `Z ∈ [-550.0, +550.0]`; Ribbon clip bounds: `Z ∈ [-600.0, +50.0]` (active passing ribbons clip cleanly at `Z_judge = -65.0`).
  - **Field Wall (`Lane Cover`)**: Vertical 3D shutter placed directly at world `Z = wallZ` (`-460.0 .. -55.2`), `Y ∈ [0, 54]`, `X ∈ [-36, +36]` with `0.1`-unit edge feathering.

### 1.2 Reference Camera (`nf_gamecamera.afb` Motion 0)
- `Eye = (0.0, 57.0, 44.0)`, `Target = (0.0, 3.0, -146.5)`, `Up = (0.0, 1.0, 0.0)`
- `FovY = 27.5°`, `Aspect = 16 / 9`, `Near = 1.0`, `Far = 1500.0`
- **1920×1080 Golden Pixel Landmarks**:
  - Judge Line Center `(0, 0, -65)` -> `(960.00, 1000.24)`
  - Judge Line Left / Right `(±32, 0, -65)` -> `(373.54, 1000.24)` / `(1546.46, 1000.24)`
  - Standard Air at Judge Line `(0, 15.574, -65)` -> `(960.00, 732.43)`
  - Far Spawn `(0, 0, -550)` -> `(960.00, 137.17)`

---

## 2. IEEE-754 `float32` Timing & Scroll Kinematics

- **Fixed Measure Resolution**: 1 measure is always `4` quarter-note beats = `384` ticks (`96` ticks/beat), regardless of `MET` / `MET_DEF` `(denominator, numerator)` barline signatures.
- **Canonical Frame Unit**: `1.0` frame = `1 / 60 s` (`16.6666667 ms`) across both 60fps and 120fps modes.
- **Purely Time-Based Scroll (`calcPosZ`)**:
  - **BPM changes never alter visual scroll speed**; BPM only maps `(bar, tick) -> msec` and determines `PROGJUDGE_BPM` tick density.
  - Both `SFL` (timeline `0`) and `SLP` (timeline `patternId`, assigned per note head/tail via `SLA` full lane containment with highest `patternId` precedence) define piecewise-constant speed multipliers integrated over `[curMs, noteMs]`.
  - `DCM` applies an instantaneous Z-distance multiplier at `(curFrame + deltaFrame) * (1000/60) + 1.0 ms` strictly when `applyOffset && applyDcm && deltaFrame > 0 && rate !== 0`.
  - World Z position:
    $$Z = -65.0 - (\Delta\text{Frame} + \text{drawOffsetFrames}) \times 1.5 \times \text{speedVal} \times \text{dcmMult}$$
- **Piecewise-Linear Ribbon Geometry**:
  - No runtime Bezier/Catmull-Rom spline interpolation exists in the arcade engine; curved `SLC`/`SXC`/`ASC` chains are pre-tessellated into straight quad segments that hide interior joint bars (`isRelay = false`) and accumulate continuous `V` texture coordinates.
  - Reverse-scroll segments (`Z_1 > Z_0`) flip triangle winding to preserve front-facing orientation.
  - `NCL` (`No Control Line`) hides only the `1`-lane (`halfWidth = 2.0`) center guide line while retaining all `ProgJudge` ticks.

---

## 3. `.c2s` Forward Chaining & `ProgJudge` Tick Rules

Verified across all **7,065** official `.c2s` charts (`7,065/7,065` exact timestamp parity; `7,064/7,065` exact footer judge parity + 1 proven pre-export editor footer artifact on `2477_01.c2s` where runtime `T_JUDGE_ALL = 1201`):

1. **Forward-Scan Chaining**: Slide, Air-Hold, Air-Slide, and Air-Crush segment continuations and 1-to-1 `AIR` parent attachments scan `notes[0..N-1]` **forwards** (first matching note wins).
2. **Parent Compatibility**: `HXD` shares `noteType = 1` with `HLD` (accepting `HLD`-parented Air notes); `MNE` (`noteType = 11`) is a valid ground parent for `AIR`/`AHD`/`ASD`.
3. **`PROGJUDGE_BPM` Interval**: Starts at `384` ticks and halves while `4.0 * PROGJUDGE_BPM > activeBpm` (looked up via `float32` `bpmEntry.msec <= tickMsec`).
4. **Category & Suppression Rules**:
   - Hold and Slide heads count in `T_JUDGE_TAP`.
   - Visible Slide joints (`SLD`/`SXD`) emit a mandatory joint tick and reset `ProgJudge` phase; invisible joints (`SLC`/`SXC`) continue phase seamlessly.
   - Air-Hold (`AHD`/`AHX`) and Air-Slide (`ASD`/`ASC`) suppress the **first** interior `ProgJudge` tick after start and after every Air-Action relay node.
   - `PROGJUDGE_AER` (`0.999`) disables keep ticks where `tick96 + floor(f32(interval * PROGJUDGE_AER)) >= endTick96` on Air-attached ground Holds/Slides and non-action-ending `AHX`/`ASC` tails.
   - `TUTORIAL > 0` disables ground keep ticks on Air-attached notes and keep ticks strictly inside timeline-0 `SFL = 0` stops.

---

## 4. Judgement Windows, State Machines, Scoring & Clear Gauge

- **Judgement Tiers**:
  - `JusticeHeaven (4)`: Inner window (Tap `[-1.0, +1.0)` frames); awards `101%` weight and **unconditionally suppresses `FAST/LATE` display** even when Critical Fast/Late display is enabled.
  - `JusticeCritical (3)`: Outer Critical window (Tap `[-2.0, +2.0)` frames); awards `101%` weight and emits `FAST`/`LATE`.
  - `Justice (2)`: Tap `[-4.0, +4.0)` frames (`100%` weight).
  - `Attack (1)`: Tap `[-5.0, +5.0)` HARD / `[-6.0, +6.0)` EASY (`50%` weight; **increments Combo**).
  - `Guilty (0)`: Miss (`0%` weight; **resets Combo to `0`**).
- **ExTap (`CHR`, `HXD`, `SXD`/`SXC`)**: Promotes the entire active hit window (`±5.0f` HARD / `±6.0f` EASY, or clamped to `FAST_MIS..LATE_MIS` in `Lv1..Lv3` strict INI presets) to `JusticeHeaven` while maintaining `MINIMALIZE = 0` per-lane overlap cuts (`FIX = ±2.0f`).
- **Hold / Slide (`JudgeKeepChecker`)**: Independent head tap check + release-gap tracking (`KEEP_JHV/JCR = 3.0f, JUS = 6.0f, ATK = 9.0f`, `AIRHOLD = 12/24/36f` with anti-camping `armed` latch). Narrow Slides expand hitbox width (`1 -> 1.9`, `2 -> 2.9`, `3 -> 3.9`, `4..16 -> w`).
- **Flick**: 2-stage `FLICK.TAP` + `FLICK.SLASH` centroid displacement (`WIDTH_MOVE = 0.5 .. 1.5` lanes) with outer-edge snap (`-0.5` / `16.5` on lanes `0`/`15`); unslashed taps degrade to `Attack (1)`.
- **Exact Integer Score (`1,010,000` max)**:
  - `score = floor((101 * (JHV + JCR) + 100 * JUS + 50 * ATK) * 10000 / T_JUDGE_ALL)`
  - `deduction = ceil((1 * JUS + 51 * ATK + 101 * MIS) * 10000 / T_JUDGE_ALL)`
  - Invariant on completion: `score + deduction === 1_010_000`.
- **Non-Uniform Clear Gauge**: `Hold` and `Slide` ticks carry weight `50` (`-1.5%` bar capacity Guilty penalty); all other 7 categories carry weight `100` (`-3.0%` Guilty penalty).

---

## 5. Complete Play Options Reference

- **Speed**: `1.00..15.00` (step `0.25`) -> `display * 0.8`; `16..19` -> `14.0, 16.0, 18.0, 20.0`; `SONIC` -> `60.0`.
- **Mirror**: `lane' = 16 - lane - width` across notes, segments, and `SLA` zones; `AUR <-> AUL`, `ADR <-> ADL`; `ExTap` `RC <-> LC`, `RS <-> LS`.
- **Track Skip**: `OFF`, `S`..`SSS+`, `AJ`, `FC`, `BEST` (triggers immediately when `1,010,000 - deduction < targetScore`).
- **Offset A (`PlayTimingOffset`)**: `-2.0..+2.0` frames (step `0.1f = 1.667 ms`); `curFrame = musicFrame - OffsetA` (shifts visuals and judgement together).
- **Offset B (`JudgeTimingOffset`)**: `-2.0..+2.0` frames (step `0.1f`); adds `+OffsetB` to judgement window bounds & center without moving visuals.
- **Judge Preset**: `Normal`, `Lv1`, `Lv2`, `Lv3`, `Air`, `Lv2Air` (from official `iniFile000000..000004` tables).
- **Field Wall / Field Color / Guide Line / Note Thickness**: 17 world-Z shutter steps (`-460.0..-55.2`), 6 linear deck brightness tints (`100%..0%`), `OFF/2/4/8/16` lane dividers, `0.50x..1.50x` Z-depth scaling (inferred runtime mesh scaling from `PlayOptionNotesThicknessTableRecord`).
- **Judge Pos & Judge Detail**: World-Z popup shift (`0, -40, -80, -100`), independent `JCR / JUS / ATK` × `Judge / All / FastLate / OFF` display matrix, and all 11 Layer 14 `FieldInfo` modes.
