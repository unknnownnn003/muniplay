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
   - Air-Hold (`AHD`/`AHX`) and Air-Slide (`ASD`/`ASC`) suppress the **first** interior `ProgJudge` tick after start and after every Air-Action relay node, including spans that end in an Air Action (footage: music 2823 combo 206 to 213). Corpus tick counts cannot tell this apart from dropping the last tick.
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
  - `score = floor((101 * (JHV + JCR) + 100 * JUS + 50 * ATK) * 10000 / T_JUDGE_ALL)` (`NotesJudgeResultTableRecord` score weights `[0, 50, 100, 101, 101]`).
  - `deduction = ceil((1 * JUS + 51 * ATK + 101 * MIS) * 10000 / T_JUDGE_ALL)`
  - Invariant on completion: `score + deduction === 1_010_000`.
- **Clear Gauge (MATE / LUMINOUS+ 60,000-point model, decoded from `chusanApp.exe` + `ScoreGaugeNumTableRecord.bin` + `Gauge.xml`)**:
  - **Box table**: `ScoreGaugeNumTableRecord` has **20** rows: boxes 1..2 = `12,000`, 3..8 = `18,000`, 9..10 = `24,000`, 11..20 = `30,000` (cumulative `12,000 .. 480,000` on the table); `Gauge.xml` `maxGauge` caps the boxes actually reachable (set 34 MATE: 11 boxes = `210,000`, 12 boxes = `240,000` from MASTER; sets 31/32: 9 boxes, 10 from MASTER).
  - **Fumen thresholds** (`0x45427d`): a `Gauge.xml` value in hundredths of a box (`400` = 4.00 boxes) maps to `sum_{i < floor(v/100)} boxInc(i) + boxInc(floor(v/100)) * (v % 100) / 100` points. `normGauge` is the **clear threshold** (set 34 `400 -> 60,000`; set 32 `300 -> 42,000`; set 31 `200 -> 24,000`), `maxGauge` the upper clamp, and `recoveryGauge` (`400` in all sets) the **base pool** for note gains (`60,000`).
  - **Note weights** (`NotesSkillTypeTableRecord` static table `0x1c269d4` = `[100, 50, 50, 100, 100, 100, 100, 100, 100]` for Tap/Hold/Slide/Air/Chara/Flick/AirHold/AirAction/All; chart note types 0..13 map to skill-type indices `[0,1,2,3,4,5,6,7,5,7,7,8,7,7]`): **every judged tick of a Hold or Slide note, including its head tick, weighs `50`; every other tick weighs `100`**. `weightedTotal = Σ counts[i] * weight[i] / 100`.
  - **Gain per non-Guilty judgement** (`0xbb8850` + `0xbb9530`): `baseDelta = recoveryPool * gaugeWeight / totalGaugeWeight * judgeGaugeWeight / 100`, with `judgeGaugeWeight = [0, 10, 80, 100, 100]` for Guilty/Attack/Justice/JusticeCritical/JusticeHeaven (`0.1 / 0.8 / 1.0 / 1.0`). An all-JusticeCritical chart therefore adds exactly `recoveryPool` (`60,000`).
  - **Guilty damage** (`0xbb8920`, `NotesJudgeResultTableRecord` Guilty extra field `-3`): `baseDelta = -boxInc(activeBox) * 3 / 100 * gaugeWeight / 100`, where `activeBox` is taken from the **final** (skill-modified) gauge before the judgement; Hold/Slide ticks take `1.5 %`. `boxInc(p)` uses the irregular box table (`-360` in box 1, `-540` from box 4).
  - **Two gauge accumulators**: raw gauge (`+0xd8`, no skills) and final gauge (`+0xc8`, with skills, displayed / result gauge); `+0xd0` tracks the maximum final gauge reached. Both clamp to `[0, maxThreshold]`. Whenever a gauge was `<= 0` after clamping and a later update makes it `> 0`, `0.0001` is added as a float-crossing epsilon (`+0x414` / `+0x415` flags).
  - **Result fields**: `gaugeClear` (`0xbb9200`) = `trunc(finalGauge * 100) >= trunc(clearThreshold * 100)`; `gaugeStockNum` (`0x40672b`) = complete boxes with `cumulative[k] <= floor(finalGauge)`; `recover` (`0xbb9060`) = `trunc(finalGauge) - trunc(rawGauge)` when a skill is equipped (0 otherwise).
- **Character Skills (`Skill.xml`, extracted to `skills.json`)**:
  - **Substance dispatch** (`0xbb7660` jump table): `type 0` gaugeAssist, `type 1` gaugeKeep, `type 2` damageGuard, `type 3` deathPenalty, `type 5` changeJudgeResult (`type 4` ignored).
  - **Grade growth** (`0xbb3460`): `effective(grade) = base + Σ growth[i] * count_i`; grade 1 is the base, band `i` covers grades `[lower, upper)` with `lower` starting at 2 and `upper = growthExLv[i]` (999 if absent), counting `grade - lower + 1` inside the band and saturating at `upper - lower` once `grade >= upper`. Validated against every `infoTxtFile` grade line (Gauge Boost: grade 2 = 175.10 %, grade 400 = 214.90 %; 限界突破の証: grade 2 = 170 %, grade 101 = 269 %; 嘆きのしるし: +22.50 → +22.60 at grade 2 → +32.45 at 101 → +42.40 at 301).
  - `rateRaw` (`rateAddGauge` + growth) is a multiplier of `rateRaw / 10000` (`17500` = 175 %); `valueAdd` (`valueAddGauge` + growth) is `valueAddRaw / 100` gauge points.
  - **Pre-judgement gates** (`0xbb5d20`): `preconditionA` (`ratio` roll mod 100 and `charaLv` compare; all MATE rules are `ratio 100`, `expressionType 0`); `preconditionB` + `preconditionB2` combined by `logicalType` (`1` = AND, `2` = OR, `0xc65bd0`). `targetType 12` compares the score with `targetNum`; `expressionType` `0` = always, `1` = `>=`, `2` = `==`, `3` = `<=`, `4` = divisible.
  - **Timing**: `scene 0` rules are evaluated per judgement; `scene 1` and `scene 3` return false in the per-judgement evaluator (`0xbb5d20`); `scene 2` accumulates into the rule's `+0x58` accumulator (`0xbb4e50`); `scene 3` is the end-of-song bonus gated by `preconditionB` (Limit Break +30,000 on an exact `1,010,000`, Campaign Boost +36,000 / +18,000 / +18,000 at final score `>= 975,000 / 1,000,000 / 1,007,500`).
  - **Judge-result filter** (`notesJudgeResultRange` / `notesJudgeResultID`, ids Guilty 0, Attack 1, Justice 2, JusticeCritical 3, JusticeHeaven 4; `0xbb60f7`): range `0` = all; `1` = `grade >= id` (Attack = every non-Guilty grade, JusticeCritical = JC + JH); `2` = `grade == id`; `3` = `grade <= id` (Justice = Guilty + Attack + Justice). An `Invalid` id with a non-zero range never matches.
  - **Milestones**: `comboNum` / `jhComboNum` / `missNum` fire once when `floor(counter / N)` increases. `combo` increments on every non-Guilty judgement and resets on Guilty; `jhCombo` counts JusticeHeaven judgements since the last Guilty; `missNum` counts Guilty judgements. State is stored per rule (`+0x20` / `+0x24` / `+0x30`).
  - **`notesTypes`** (`0x401e60`): a non-empty list containing `All` (id 8) always matches and opens the `notesPos` + judge-result filter path, which triggers the rule by itself when they match; an **empty list never matches**, so the rule relies only on its milestones (Combo Extend 100-combo bonus). A failed judge-result filter preserves any milestone trigger already raised (道化師の狂気 fires on every JC/JH via its `All` + `JusticeCritical` filter and additionally at 100-combo milestones).
  - **Rule contribution** (`0xbb51e0`): a triggered rate rule adds `(rate - 1) * baseDelta + valueAdd`; otherwise a triggered value rule adds `valueAdd`. The base delta is added once for non-Guilty judgements (`>= 0`) unless a triggered rule sets `notesGaugeNoAdd`. `useNumNoAccess` rules bypass the use-count scaling (`0xbb6f50` / `0xbb7d10`); all limited-use MATE rules set it.
  - **damageGuard** (`0xbb58d0`): scales negative (Guilty) deltas on the final gauge by the graded `damageRate / 100` (`100` = identity) and only reduces damage magnitude. **gaugeKeep** (`+0x138`): raises the output gauge to the `gaugeNum` box threshold once `maxFinalGauge >= threshold > output` (inert for MATE's `gaugeNum 0`).
  - **deathPenalty** (`0xbb5b90`): counts judgements with `grade <= notesJudgeResultID` (Guilty id 0 = misses only; Justice id 2 = Guilty + Attack + Justice), or triggers on `enableGaugeNum` (output gauge below threshold / `<= 0`), `enableLostScoreNum`, etc. On trigger the final gauge is forced to `0` and the song ends immediately (subsequent judgements are not processed; `gaugeState+0x2a8 = 1`). Examples: オーバージャッジ 10 Guilty, 嘆きのしるし 300 Justice-or-worse, 天地創造 10 Justice-or-worse.
  - All 12 playable MATE skills (plus the empty skill) have built-in mirrors in `@muniplay/core` (`BUILTIN_SKILLS`, including `growthExLv`) and are overridden by the extracted catalog when present.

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

---

## 6. Visual Asset Pack & SDHD 2.50.00 Rendering Mechanics

Primary-verified against `chusanApp.exe` (SDHD 2.50.00), `data/svo/*.svo` (`AVTS`/`YABX`), `data/dds/*.dds`, `data/uvc/*.uvc` (`CVU\0`), `data/acroarts/*.afb` (`AFRC`), `data/surfboard/texture/*.dds`, and `data/A000/{stage,ddsFieldWall,frame}`.

### 6.1 Note Models and Air Notes
- All note families use one model per lane width `01..16` (no bucket scaling), packed in `atlases/notes-atlas.png` (`4096x3072`).
- **Texture aliases**: `ntt_extap_06 -> ntt_extap_06_sub1`, `ntt_dmg_06 -> ntt_dmg_06_sub2`, `ntt_ahsdw_06 -> ntt_ahsdw_06_sub1`.

**Verified (exe / HDD data; items marked [F] also checked against footage)**

- Models: every note family has its own model for each lane width 01..16, selected by width-1, scale 1. There are no width buckets.
- Scroll clock: animFrame = 0.06 * (song ms integrated through SFL on timeline 0) (+216000, a multiple of every period). Texture V: arrows 5 cycles per 120 frames [F]; downward arrows use animFrame * 0.4; Air-Action bar glow 1 cycle per 20 frames; shadow wall 3 cycles per 60 frames; AirCrush bar glow 1 cycle per 20 frames.
- Heights: node y = (h-1) * 3.8935; Air-Action bar y = node y + 0.15. The bar shadow model is scaled in Y by barY / 15.724.
- Draw layers: ComboScore < ground notes < AirNotesShadow (far first) < AirNotes (arrows, upright lines, AirSlide and AirCrush joints; far first) < AirNotesRing (AirHold roof and roof line, action bars, AirCrush bars; near first).
- AirHold (AHD/AHX): upright line ntt_ahline at the start; ntt_ahroof_WW and ntt_ahlinetop stretched in Z over (zNear - zFar) / 4. No clipping at the judge line [F]. Roof alpha 27/255 waiting, 80/255 held [F], 3/255 lost; line alpha 1, lost 128/255.
- AirSlide (ASD/ASC): ground shadow (black, alpha 64/255, half width = width * 2 * taper 0.75..0.65 by height); roof half width = width * 2 * 0.75, u = 0.5 + 1.3 * (edge lane - centre lane of the first node), same alpha states as AirHold; centre line half width 1.96; upright line at the first node. Only relay nodes carry bars.
- AirCrush (ALD): line half width 1.96 for DEF, 0.98 for other colours, none for NON; not clipped at the judge line. Line texture V: DEF .156, RED .969, ORN .906, YEL .844, LIM .781, GRN .719, AQA .656, CYN .594, DGR .531, BLU .469, PPL .406, VLT .344, PNK .281, GRY .094, BLK .031. The first bar uses ntt_airladtop, the others ntt_airlad.

**Verified on footage only**

- The arrow blends over the upright line of its own hold.

**Inferred / implementation choices**

- Depth test and write for Air notes and rings (not for shadows) are inferred from the near-first ring order. The material alphaRef of 25 is not applied: footage shows the roof start fading in softly, which that threshold would cut. A 0.01 threshold only keeps invisible texels out of the depth buffer.
- Lines are offset by 0.02 units to avoid depth fighting with the coplanar roof or arrow.
- The two-texture additive glow of AirCrush bars is approximated by the mean of the second texture.
- A pink AirSlide / AirHold colour is supported but was not found in the 40 charts sampled.

Asset loading: bitmaps must be decoded with premultiplyAlpha 'none', because the shaders multiply by alpha themselves.

### 6.2 Ribbon UV Laws & AirCrush 16-Color LUT
- All 39 ribbon, track, GoalLine, KeyBeam, barline, and field-line textures normalize to `256×256` layers inside a single WebGL2 `TEXTURE_2D_ARRAY` (`atlases/ribbons.json`).
- **Non-Tiling Segment Stretch UV Laws**:
  - **JointHold** (`hold_joint`, `chu_notes_holdjoint_v10.dds`): spans `V: 1.0 -> 0.0` from head to tail (non-tiling).
  - **JointSlide** (`slide_joint`, `chu_notes_slidejoint_v10.dds`): spans `V: 0.0 -> 1.0` from head to tail (non-tiling); `SLC`/`SXC` chains accumulate continuous `V` across pre-tessellated linear segments.
- AirHold, AirSlide and AirCrush joints are part of the note models (section 6.1).
- **`NON` Hide Rule**: `NON` hides the AirCrush geometry and keeps every `ProgJudge` tick.

### 6.3 60fps `.uvc` Animation Curves
- Extracted from all 8 `data/uvc/*.uvc` files into `uvc-curves.json` (60fps Hermite `f32`/`u16` and dense per-frame `lutF32`/`lutU16` tracks):
  - `chu_mark_number_countup_v10`: 11-frame one-shot combo count-up bounce (`translateY` peaking at `-4.0`, `scaleXY` peaking at `1.10`, `scaleZ` peaking at `1.15`).
  - `ntt_dmg`: 50-frame looping 8-step `sparkUOffset` (`0.0 .. 0.874969`, 3 frames per step) driving Damage note electric spark scrolling.
  - Remaining 6 curves: `chu_mark_number_v10`, `ntt_ahact`, `ntt_ahsdw`, `ntt_airlad`, `ntt_airup`, `ntt_extap_nml`.

### 6.4 Hit Effects and Judgement Text

**Verified (exe tables, .afb data, or measured in footage)**
- Effects per judgement type (NotesEffectTable):
  - Tap: Tap_bomb + Tap_reaction + Tap_text.
  - ExTap: Tap_reaction + Tap_text + exnt_nml + direction background; no Tap_bomb.
  - Hold tick/end, Slide tick/chain/end: Tap_bomb + Tap_text; no reaction. Slide_Keep loops (40 f) on held Slides only; Holds have no keep effect.
  - Air / AirDown / Air Hold start: air_bomb_XX or airdown_bomb_XX + AirAction text.
  - Air Hold tick: Tap_bomb at y 15.574 + plain Tap_text. Air Slide tick: plain Tap_text only.
  - Air Action, not last: Tap_bomb at y 15.574 + AirAction text. Last: AirBounce_BombFin at y 15.574 + AirAction text. Each non-miss also plays airhold_section_XX at y 15.724 and AirBounce_KeyBeam (id 400, 25 f) at y -15.574.
  - Flick: Flick_bomb + Flick_reaction + Tap_text; FlickRight is mirrored in x; autoplay alternates, left first.
  - Air Crush: airlad_bombfin + plain Tap_text.
- Width buckets are 1, 2, 3, 4, 6, 8, 16. Air bomb x scale = width / bucket. Section x scale for widths 1..16 = 1, 1, 1, 1, .8333, 1, .875, 1, .5625, .625, .6875, .75, .8125, .875, .9375, 1. Other effects are not scaled.
- Judgement texts: every judgement including each tick starts its own; at most 24, oldest replaced. Position = note centre x, z = -65 + JudgePos + type offset (Air/AirDown -30; Air Hold start, Air Hold tick, Air Slide tick, middle Air Action, Mine -40; all others 0). The note's own height does not move the text.
- Ground text, 25 f: alpha 0 -> 129/255 (3 f) -> 1 (17 f) -> 0 (5 f). Air text, 30 f: alpha 0 -> 1 (3 f), hold 24 f, -> 0 (3 f); text scale 0.8; badge 12 x 9 at scale 0.9, offset (0, +2.2, -0.1).
- chu_ef_textset: v .266-.432 is LATE and .432-.598 FAST for JUSTICE and ATTACK; v .598-.799 is LATE and .799-1 FAST for JUSTICE CRITICAL.
- Air sensor lights: Airhold_Float quad 130 x 5.366 flat at (0, 15.56, -65), colour (127,255,93); Airhold_Keep quad 64 x 5.366 flat at y 15.574, colour (255,210,108) x (53,189,255), 30 f fade; five 1820 x 65 beams in 1920 x 1080 pixels at x 50, y 804/754/704/654/604, coloured red (255,0,0), pink (255,72,125), pale green (214,255,210), blue (0,136,255), blue (0,0,255), 5 f fade. Autoplay lights only the red beam.
- Effect manager limits: Bomb, Reaction and Text 24 each; ExTap background 4 with interval 5.0.

**Inferred (fitted or assumed)**
- Ease kind 5 is t^p: y = 18 * (t/25)^0.15 for ground text; y = 7 + 6 * (t/8)^0.4, then + 6 * ((t-8)/10)^0.4, for Air text. Fits the ground text to about 4 px; the formula itself was not found in the exe.
- The background interval 5.0 is in frames.
- Autoplay shows hit effects and texts about 2 frames after the note time. Manual play uses no delay.
- An emitter limited to n frames emits on n - 1 of them (from the Tap star count).
- Node flag +24 detaches a child from its parent's transform while keeping the parent's fade (one node uses it, Slide_Keep's floor glow).
- Manual play lights beams by the highest active sensor, from the exe's hand-height table; Float shows no blinking in footage although its colour key has mode 6.
- The Keep glow's 30 f fade-in is fitted from footage.

### 6.5 Stages and Lane Deck
- An asset pack stores the stage node graph (`scene.json` version 2, `scene.mesh.json`, `scene/tex_*.png`); `stage-graph.ts` evaluates it live and `StageSceneRenderer` draws it. Version 1 scenes are ignored and fall back to the still `backdrop.png`.
- `field.multiply` marks decks that multiply the stage picture. `FieldColor` levels `0..-5` multiply the deck by `1 / 0.8 / 0.6 / 0.4 / 0.2 / 0`.
- `Stage.xml` `notesFieldLine` selects the field-line and barline textures.

**Verified (asset data, Cg sources embedded in chusanApp.exe, or footage)**
- Blend enum: 0 default, 1 zero, 2 one, 3 ratio (alpha), 4 addition, 5 subtraction, 6 modulation (multiply), 7 inversion. Most lane decks (nf_*.afb) use 6: deck colour multiplies the finished stage picture, then the guide lines are drawn over it.
- The first integer of a track list entry is a state number (-1 = always), not a frame. Track 751 is the timer that switches states; when its high and low state differ, the next state is random.
- Colour track 300: each key fades from the previous colour; a repeating track restarts from its last key. Matrix key modes 3 and 7 swing on a cosine between two values. Track 403 scrolls uv per texture layer; track 600 plays a .uvc clip (type 0 joints, 3 material).
- Lighting: rgb = texture x diffuse x (ambient + sum of max(N.L, 0) x light) + rim. Rim = colour x intensity x (1 - |N.E|)^power, not multiplied by the texture. Materials with constant lighting skip both.
- Fog (6001104: start, end, low, high): visible share = clamp((end - distance)/(end - start) + low, low, high). start > end fogs the near side.
- Colour filter 6001205 (saturation, brightness, contrast, gamma, power), per DefaultPEColor2: c = ((c+1)^power - 1)^gamma + brightness - 0.5; c = max(c x contrast + 0.5, 0); then mix with Rec.601 luma by saturation. It runs over the whole stage picture, before the lane deck and notes.
- Goal line: chu_goalline_v10, 64 x 5.366 units centred on z = -65, alpha blended, with a gold halo on both sides of the white core.

**Inferred (fitted or chosen from footage)**
- Parallel lights shine along the node's +Z, so L = -Z (sign chosen on stages 000010 and 000011).
- Glow 6001203 (threshold, intensity): per channel max(c - 1.125 x threshold, 0) x intensity, blurred and added before the colour filter. The factor 1.125 and the blur widths come from stage 000011 only; the embedded DefaultPELumExt uses a luma threshold instead, which did not fit.
- The stage is already running when the song starts: 376 frames in one song, 462 in another. MuniPlay uses 420.
- Node flag 32 is treated as "not fogged".
- Random state changes are resolved to one fixed sequence, so later object choices can differ from a given arcade play.

### 6.6 Surfboard `1920×1080` HUD & Selectable Profile
- Positions, sizes and text styles come from the Surfboard `.srd` layouts. Text uses the bitmap fonts `.rfz` (LZW) at 14, 18, 24 and 32 px, stored in `hud/layout.json`.
- The gauge bar/stock boxes use the exact irregular 12-box point thresholds (section 4) via `computeGaugeVisualStateFromPoints`; legacy snapshots without `gaugePoints` fall back to the linear normalized helper.
- HUD profile is selectable from the extracted catalogs: character bust/icon (`catalog/characters.json` + `catalog/chara/*`), Chuni Penguin wear/head/face/skin/item/front/back (`catalog/avatars.json` + `catalog/avatar/*_tex.png`), nameplate (`catalog/nameplates.json`), trophy text/rarity/custom plate (`catalog/trophies.json`), and skill icon family.
- Without an asset pack the HUD and field use procedural fallbacks.

**Verified (game data)**
- The song start and end animations are Surfride layouts in `surfboard/play/musicInfo/CHU_UI_Playing_00_v10.srd` (VTBF chunks, 60 fps): `L_Playing_start` (`A_in`, then `A_out`) and `L_Playing_clear` (`A_perfect_action` = ALL JUSTICE, `A_fullcombo_action` = FULL COMBO, 190 frames each).
- Keys are `frame, value, interpolation, in, out` (0 hold, 1 linear, 2 cubic Hermite with per-frame tangents). Tracks: 0/1 position, 5 rotation (65536 = 360 degrees), 6/7 scale, 9 colour, 10 display, 11 width, 13-16 vertex colours, 17 crop, 19 illumination, 20 second-texture window blend, 21 alpha. Colours are ARGB.
- The HUD frame is an equippable item, `frame00000001`..`5` = NEW, SUN, LUMINOUS, VERSE, MATE.
- `chu_mark_number_countup_v10.uvc`: the combo digits peak at offset -4.0, scale XY 1.10, scale Z 1.15.

**Measured (four official recordings, 30 fps, so about 2 frames of uncertainty)**
- `A_in` starts 225 frames (3.75 s) and `A_out` 127 frames (2.12 s) before chart time 0. The field stays at chart time 0 until the song starts.
- The end banner starts 1-5 frames after the last judgement (2 used). The name plate stays above its dimmer.
- An ALL JUSTICE CRITICAL run shows the ALL JUSTICE banner; no separate banner appears.
- Cast flag `0x10000`: the parent's scale moves the cast but does not resize it.
- The frame is not chosen by stage: two recordings on stage 000011 show different frames.
- The combo digit bounce spans 12 frames, peaks at frame 6 and is symmetric.

**Inferred**
- Illumination is added to the first texture before the second texture multiplies it. Including it lowers the ring colour error in all three frames checked.
- Image property 76 = 4 turns the first texture upside down. This rests only on ring colours in one recording: it fits the large ring but not the small one.
- The bounce curve between its end points is a smoothstep fitted to the uvc peak and the footage.
- FULL COMBO uses the same start delay as ALL JUSTICE; no recording shows it.

### 6.7 Asset Pack Catalog & Original Audio
- Asset packs live in the git-ignored `apps/studio/public/game-assets/`. Neither the packs nor the tools that build them are part of this repository.
- `catalog` holds the full merged SDHD 2.50.00 content: **1,792 songs** (`charts/index.json` + all `.c2s` + 256 px jackets), **125 stages** (metadata + thumbnails), **2,456 characters** (3,285 image sets: icon 128, bust 512, default art 384), **825 avatar accessories** (icon + native-size texture), **872 nameplates** (576×228), **8,303 trophies** (text/rarity + 4 base plates + custom DDS), **65 system voices** (icon + cue).
- `skills.json` holds all **26** `Skill.xml` definitions and `gauges.json` the 3 `Gauge.xml` sets.
- The section 4 Clear Gauge / Skill algorithm was verified against the `ScoreGaugeNumTableRecord` / `NotesJudgeResultTableRecord` / `NotesSkillTypeTableRecord` tables, `Gauge.xml` thresholds, all **6,000** `infoTxtFile` grade lines of the 12 MATE skills against the `growthExLv` formula, and 17 `chusanApp.exe` routine/table byte anchors (`0xbb3460` growth, `0xbb0750` threshold wrapper, `0xbb9530` slot gain, `0xbb8850` base gain, `0xbb8920` Guilty damage, `0xbb5d20` gaugeAssist evaluator, `0xbb51e0` SkillPlaying update, `0xbb58d0` damageGuard, `0xbb5b90` deathPenalty, `0xbb7660` setup, `0xbb9200` isClear, `0xbb0a40` stock boxes, `0x1c269d4` note-type weight table).
- `audio` holds decoded original audio:
  - 33 gameplay/UI cues from `data/sound/chu.acb|awb` (`se_touch_*`, `se_air_*`, `se_skill_*`, `se_result_*`, `bgm_entry_11_MATE`, `bgm_result_10_VERSE`) → `audio/se/*.audio.json` (MP3 payload) + `audio/se-manifest.json` (auto-loaded by `SynthSeBank`).
  - 64 system voices from `cueFile0100xx` → `audio/voice/*.audio.json` (MP3 payload) + `audio/voice-manifest.json`.
  - Song BGM: `charts/<musicId>/bgm.audio.json` (MP3 payload), optional per song.
- Decoded audio and binary stage meshes use a `.json` final extension (`*.audio.json`, `scene.mesh.json`); the payload is raw MP3 / mesh bytes fetched as `ArrayBuffer` (never parsed as JSON). IDM's default auto-capture list includes `.mp3`, `.wav`, `.ogg` and `.bin`, but not `.json`, so browser download managers stay quiet while loading the Studio. Rename `*.audio.json` to `.mp3` to play externally.
- Studio's opening sequence (shown when playback starts from the top) plays the selected skill-start cue and system voice and displays the jacket, difficulty, stage, character art and skill description.

### 6.8 Sound Effects

Method: the original song is aligned to official movies 005001-005004 and subtracted; CRI cues rendered from `chu.acb`/`chu.acf` are correlated with the residual. The movies carry the headphone bus.

**Verified in the movies** (frames at 60 fps, relative to nominal note time; relative offsets are exact to about 1 frame)

| Event | Cue | Offset |
| --- | --- | --- |
| Guide tone: Tap, ExTap, Hold/Slide head and end, Air, Air Action; once per moment, no downbeat variant | `se_touch_answer` | -1 |
| Tap and Hold/Slide head | `se_touch_tap_jcritical_action` (timbre layer); chord = one sound | 0 (jitter up to 1 frame) |
| ExTap and EX heads | tap cue + `se_touch_chara_laser` | with the tap |
| Hold / Slide body | `se_touch_hold_loop` / `se_touch_slide_loop` (same wave), 500 ms release; notes starting together share one voice, staggered ones get their own | from head |
| Hold / Slide end | `se_touch_hold_jcritical` / `se_touch_slide_jcritical` | -2 |
| Air up | `se_air_cut_up` | 0 |
| Air that starts an AirHold | `se_air_hold_in` instead of air up, then `se_air_hold_loop` (350 ms release) | 0 |
| Air Action at AirHold end | `se_air_hold_beat` | 0 |
| Count-in on the beats of bar 0 | `se_count` | first about +1.5, others -1 |
| All Justice | `vo_system_003` (system voice line 0002) | about +2.5 after the final tick |

- Interior Hold/Slide/AirHold ticks are silent. There is no lane panning and no chord level normalisation.
- Amplitude relative to the song at option step 5: guide .82, tap A .59, laser .48, Hold/Slide end .67, air up .58, AirHold in .48, AirHold beat .39, hold loop .30, AirHold loop .47, count .41, All Justice voice .60 (peak-based gains of the rendered cues; they include a common factor 0.9, and a further 0.82 for taps, fitted to the movies).

**Verified in game data**

- One-shot cues have a cue limit of 1 (a retrigger releases the old voice); loop cues have a limit of 4.
- Volume options (Guide, Tap, ExTap, Slide/Hold, Air, Flick) have steps 0-10, default 5. AISAC values `[0,.1,.15,.2,.25,.3,.35,.4,.5,.6,.7]` map to amplitude `[0,.4,.55,.7,.85,1,1.1,1.2,1.35,1.45,1.55]` (linear interpolation between ACF graph points is assumed).
- Tap timbres A-J: Default, Clap, Pop, Woodblock, Bell, Kick, Slap, Taiko, maimai, Ongeki.
- System voice lines: 0001 Full Combo, 0002 All Justice, 0036 "CHUNITHM".

**Inferred, not heard in the movies**

- Tap JUSTICE `se_touch_tap_critical_action`, ATTACK `se_touch_tap_attack_action`; Flick `se_touch_flick_jcritical` / `se_touch_flick_attack`; Air down `se_air_cut_down`; Air Crush `se_air_cut_break`; mine hit `se_touch_nontap_miss`; mine avoided `se_touch_nontap_jcritical`; error append `se_touch_tap_miss`; Full Combo `vo_system_002`.
- Visible Slide relay joints play the Slide end cue and a guide tone.
- Count-in length uses the first meter's numerator. Biquad filter type numbering is inferred.

**MuniPlay choices**: BGM and SE share a 0.6 headroom factor and equal default volumes, which keeps the arcade balance without clipping. Without an asset pack the procedural synth plays the same events at approximate levels.

### 6.9 Reference Footage
- The official movies `movie005001..005004` show BASIC autoplay at speed 1.00 of music 2494, 2823, 2821 and 2901. The game picture is the top-left 90% of each frame. They are the reference for the statements marked as footage or measured above.
