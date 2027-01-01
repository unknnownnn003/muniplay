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
  - **Field Wall (`Lane Cover`)**: Vertical 3D shutter placed directly at world `Z = wallZ` (`-460.0 .. -55.2`), `Y ∈ [0, 54]`, `X ∈ [-36, +36]` with two `0.1`-unit strips outside the left and right edges. U stays at 0 or 1 and vertex alpha falls linearly to zero (0xd66742–0xd66a35). The centre is white with full vertex alpha. Level 0 uses Z = -460.

### 1.2 Reference Camera (`nf_gamecamera.afb` Motion 0)
- `Eye = (0.0, 57.0, 44.0)`, `Target = (0.0, 3.0, -146.5)`, `Up = (0.0, 1.0, 0.0)`
- `FovY = 27.5°`, `Aspect = 16 / 9`, `Near = 1.0`, `Far = 1500.0`
- **Half-pixel offset**: the game runs on Direct3D 9, which samples pixels at their corner, so everything drawn in 3D (field, notes, effects, stage) lands half a pixel right and down of the values below. Footage confirms +0.50 / +0.50 px for lanes and stage and 0 for the 2D HUD. Renderers add it to the projection for drawing only (`offsetHalfPixel`); the landmarks are the ideal optics.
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
  - `DCM` applies an instantaneous Z-distance multiplier at `(curFrame + deltaFrame) * (1000/60) + 1.0 ms` strictly when `applyOffset && applyDcm && deltaFrame > 0 && rate !== 0`. The first active nonzero entry wins (`0x11f9975..0x11f99ad`).
  - World Z position:
    $$Z = -65.0 - (\Delta\text{Frame} + \text{drawOffsetFrames}) \times 1.5 \times \text{speedVal} \times \text{dcmMult}$$
- **Piecewise-Linear Ribbon Geometry**:
  - No runtime Bezier/Catmull-Rom spline interpolation exists in the arcade engine; curved `SLC`/`SXC`/`ASC` chains are pre-tessellated into straight quad segments that hide interior joint bars (`isRelay = false`) and accumulate continuous `V` texture coordinates.
  - Reverse-scroll segments (`Z_1 > Z_0`) flip triangle winding to preserve front-facing orientation.
  - `NCL` (`No Control Line`) hides only the `1`-lane (`halfWidth = 2.0`) center guide line while retaining all `ProgJudge` ticks.

---

## 3. `.c2s` Forward Chaining & `ProgJudge` Tick Rules

Verified across all **7,065** official `.c2s` charts (`7,065/7,065` exact timestamp parity; `7,064/7,065` exact footer judge parity, with one discrepancy on `2477_01.c2s`):

The runtime reads the footer into +0x174 (0x11fbb05–0x11fbb24), then clears and recomputes the statistics (0x11fbbc4, 0x11f5d1d–0x11f5d4c). In `2477_01.c2s` all 308 slide records survive. The forward scan (0x11fcd59–0x11fcdbc, 0x11fd681) appends 236 continuations, leaving 72 slide heads. Each head increments +0x210 exactly once (0x11f6019). Runtime TAP is 182 + 158 + 40 + 72 = 452 and ALL is 1201. The footer reports 76 slides, TAP 456 and ALL 1205. The original editor boundaries are unknown.

1. **Forward-Scan Chaining**: Slide, Air-Hold, Air-Slide, and Air-Crush segment continuations and 1-to-1 `AIR` parent attachments scan `notes[0..N-1]` **forwards** (first matching note wins).
2. **Parent Compatibility**: `HXD` shares `noteType = 1` with `HLD` (accepting `HLD`-parented Air notes); `MNE` (`noteType = 11`) is a valid ground parent for `AIR`/`AHD`/`ASD`.
3. **`PROGJUDGE_BPM` Interval**: Starts at `384` ticks and halves while `4.0 * PROGJUDGE_BPM > activeBpm` (looked up via `float32` `bpmEntry.msec <= tickMsec`).
4. **Category & Suppression Rules**:
   - Hold and Slide heads count in `T_JUDGE_TAP`.
   - Visible Slide joints (`SLD`/`SXD`) emit a mandatory joint tick and reset `ProgJudge` phase; invisible joints (`SLC`/`SXC`) continue phase seamlessly.
   - Air-Hold (`AHD`/`AHX`) and Air-Slide (`ASD`/`ASC`) suppress the **first** interior `ProgJudge` tick after start and after every Air-Action relay node, including spans that end in an Air Action (`0x11f3044..0x11f30b5`, `0x11f361b..0x11f371e`). The disabled entry still resets the keep peak to the current gap before the score gate (`0xc46548..0xc46568`).
   - `PROGJUDGE_AER` (`0.999`) disables keep ticks where `tick96 + floor(f32(interval * PROGJUDGE_AER)) >= endTick96` on Air-attached ground Holds/Slides and non-action-ending `AHX`/`ASC` tails (`0x11f3a32`, `0x11f3c69`). Disabled entries still roll the keep peak forward when consumed (`0xc325f9`, `0xc3269f`, `0xc4e1fa`, `0xc46548`, `0xc4a771`).
   - `TUTORIAL > 0` disables ground keep ticks on Air-attached notes and keep ticks strictly inside timeline-0 `SFL = 0` stops. The stop test uses timeline 0 even inside SLA zones. Both ground and air keep lists retain disabled checkpoints for gap tracking (`0x11f3c7e..0x11f3d03`).

### Legacy C2S records

- Ground SLIDE rows (`SLD`, `SLC`, `SXD`, `SXC`) inherit the start width when the destination width column is absent. A present blank or zero width resolves to 1. Note widths are limited to 1–16 before matching chains and AIR parents. `ASD` and `ASC` read their destination width independently. Tab boundaries are retained, and surrounding whitespace is removed per field.
- The archive uses tab-separated UTF-8, sometimes with a BOM. The early two-field `VERSION` header can carry `0.00.00` in its first field and a distinct editor version in its second. `ChartHeader.version` retains the first field. Symbolic `DIFFICULT` values `UNKNOWN` and `XX` leave the numeric fallback available for a caller-supplied slot.
- Short `CHR` rows default to `UP`. Short AIR, air-hold and early `ALD` rows default to color `DEF`. `STP` supplies a zero-speed interval on timeline 0 with the given length in resolution ticks. The legacy `SXD` mode `HLD` has the ordinary slide fallback. The audit also reports non-default `ALD` geometry modes, which the parser does not consume.
- Archived 1.x `CHR` records omit directions through 1.20 and use only `UP`, `DW` and `CE` thereafter. The shared direction table yields the same results on those records.
- Programs up to 1.35 attach AIR and AHD by position and time and ignore the declared parent type (`0xf70975`, `0xfa2888` for AIR; `0xf70b3a`, `0xfa2a0d` for AHD). The parser keeps the rule of the current program for every file: the archived charts where the two rules differ are used unchanged up to the current version, apart from two unlisted ones.
- Run `node scripts/verify-chart-archive.mjs --db <sqlite> [--jobs <1-3>] [--out <new-json-file>]` after building Core. The read-only audit steps autoplay from before the first judgement through the tail and reports unknown records, invalid fields and footer discrepancies by blob hash. It tallies both distinct blobs and file references per release.
- The audit fails a chart when input validation fails, a single-valued footer field repeats, autoplay fails to resolve the parsed events, or the scored autoplay total differs from `T_JUDGE_ALL`. Charts missing that total or any simulatable judgements are unverified. Exit status is 0 when a nonempty archive has only passing charts, including passes with warnings. Failures, unverified charts, empty archives and command errors return 1.
- `T_REC_*` counts source records. The archived footers exclude `AHX`, `ASC` and `ALD` from `T_REC_AHD`. They count `SLC` and `SXC` in `T_REC_SLD` from editor version 1.11 onward. The audit checks `T_NOTE_*` against parsed notes and `T_JUDGE_*` against the existing judge counts. Fields without a comparison, including `T_PROG_*`, are marked in the report.
- The audit classifies a 1.01 or 1.06 final timestamp separately when the footer's tick and milliseconds identify the same earlier judgement. It also classifies `T_LEN_*` separately when summing the truncated per-note durations with x87 timing matches the footer.

---

## 4. Judgement Windows, State Machines, Scoring & Clear Gauge

- **Timing tables.** The installed MATE `bin/JudgeTiming.ini` sets TAP.EASY and TAP.HARD JHV to ±1. The executable opens this file at `0xc535b4` and has separate fallback values including ±0.5 for Tap JHV (`0x4dbba0`, `0xc54b46`, `0xc54c75`). Special charts overlay INI fields.
- **Tap.** Compare the binary32 elapsed frame with shifted half-open windows (`0xc3c510`). Check Heaven, Critical, Justice and Attack in order. Normal HARD uses ±1, ±2, ±4 and ±5, with ±6 for EASY Attack. Difficulty slots 0 and 1 select EASY. Heaven suppresses the side. Attack continues combo, Guilty resets both combo and the Heaven streak. Each caps at 99,999.
- **ExTap and overlaps.** CHR and EX heads use EXT. The outer eligibility interval still applies. CUT uses half the target separation on shared lanes, bounded by FIX. MINIMALIZE propagates the tightest cut across the note. When the shifted Justice and Critical bounds on one side differ by less than `1e-5f` after clipping, that side’s Heaven bound becomes the Critical bound (`0xc3c2a0`). The priority pass takes the lowest eligible truncated target frame on each lane before resolving any heads (`0x11f0cd0`, `0xb44510`).
- **Keep.** Track the peak gap since the preceding checkpoint, including gaps followed by re-entry. Carry the still-open gap forward. Require at least one held sample. Grade by inclusive thresholds, normally 3/3/6/9 on ground and 12/12/24/36 in air. Ground ticks compare the play frame directly to the shifted target. Air ticks subtract AIRHOLD.OFFSET first. The sampling origin includes offset B for ground keeps and Air Hold. Air Slide uses the unshifted origin. In local frames, sampling begins at the fast limit plus the keep offset. The keep offset also sets the gap lower bound and shifts the sample cap at the tail (`0xc3cf68..0xc3cfa6`, `0xc3d1d9..0xc3d21d`, `0xc3d940`). Slide can register contact before its centre. Hold, Air Hold and Air Slide feed unheld samples before their centres in manual play (`0xc3236d`, `0xc4dfa6`, `0xc46476`, `0xc4a4cb`). Hold uses its lane span. Slide tests lane-centre crossing times with the AREA margins (`0xb3e884`, `0xc321c0`). A free sample arms a sensor. A contact accepted on the previous sample and still held arms the occupied sensors in that lane. Slide clears the flags outside TRIG (`0xc32280..0xc32330`, `0xc4dee6..0xc4df69`).
- **Slide guide.** The plan shows a one-hand contact band of up to five keys and optional whole-contact extensions. The selected SLIDE and affected nearby ground judgements must all replay at or above the selected grade (JHV by default, or Justice) on the 120 Hz grid and both 60 Hz phases for a ready plan. Minimize interference first in nearby heads’ cut JHV/JC windows, then in their full press or Flick windows. Interference occurs when a press uses a head’s keys or the other hand lacks two adjacent keys free throughout the window, or its sole key for a one-key head. Next minimize heads whose key coverage changes in the JHV/JC window, then in the full window, before minimizing edge travel and regrips. The coverage windows include the uncut playing margins and exclude the initial landing and final release. Compare a retimed stroke or a new stationary grip with the verified incumbent under the same priorities. A coverage change alone does not mark the route tight. Detours must fit the available time at a chart-derived hand speed. Indicate whether the body withstands either one-frame shift, with both required for a cheaper Justice plan. The default route must also meet the selected grade on the SLIDE without helper input. Extensions count both edges at half-key crossings throughout the stroke, respect the hand width, preserve clearance and any two-sided one-frame margin, and use a separate full-row indication only when no other hand needs space. Prefer natural grips and a one-frame margin in both directions for shorter two-hand alternatives that meet the speed limit, pass all overlapping ground judgements in full-chart replay without helpers, and fail a SLIDE checkpoint when the hand pressing HOLD keys in the active SLIDE trigger is omitted.
- **Ground input.** Detect rising edges per sensor before merging the two rows into lanes (`0xc52295..0xc524d6`). InputHub and replay retain the interleaved 32-bit `touch.groundMask` (bit `2 * lane + row`). A lane-only input represents a single row.
- **AIR.** The parent selects KEEP for Hold/Slide, FLICK for Flick and TAP for Tap/ExTap/Mine (`0xc3d080`). A direction selects its table. Motion qualifies by absolute, upward or downward travel reaching the corresponding threshold, with single deltas over 50 discarded at both rates. Before the centre an eligible event is saved for later comparison (`0xc3be50`). Air Hold and Slide latch after an out-of-band sample or ACTION motion, and require an in-band sample for keep. AirCrush uses LADDER timing and ACTION motion.
- **Flick.** The initial press uses the original span. The slash uses the expanded span, retaining independent centroid minima and maxima for the union and each row until timeout (`0xc44831..0xc44a56`). The centroid rounds the division of the lane-index sum by the contact count to binary32, then rounds again after adding 0.5 (`0xc448ca..0xc448d6`). Either direction qualifies. A release after edge contact on an edge note can supply -0.5 or 16.5. The grade table at `0x1c1ee08` maps JUS + JUS to JUS and either stage at JHV with the other at least JUS to JHV. An unslashed press becomes Attack.
- **Mine.** Accumulate contact duration clipped to IN..OUT using the current sample. Starting at the centre, award Heaven when even full remaining contact cannot reach NG. Reaching NG gives Guilty (`0xc4321c..0xc43305`).
- **Exact Integer Score (`1,010,000` max)**:
  - `score = floor((101 * (JHV + JCR) + 100 * JUS + 50 * ATK) * 10000 / T_JUDGE_ALL)` (`NotesJudgeResultTableRecord` score weights `[0, 50, 100, 101, 101]`).
  - `deduction = ceil((1 * JUS + 51 * ATK + 101 * MIS) * 10000 / T_JUDGE_ALL)`
  - Invariant on completion: `score + deduction === 1_010_000`.
- **Clear Gauge (MATE / LUMINOUS+ 60,000-point model, decoded from `chusanApp.exe` + `ScoreGaugeNumTableRecord.bin` + `Gauge.xml`)**:
  - **Box table**: `ScoreGaugeNumTableRecord` has **20** rows: boxes 1..2 = `12,000`, 3..8 = `18,000`, 9..10 = `24,000`, 11..20 = `30,000` (cumulative `12,000 .. 480,000` on the table); `Gauge.xml` `maxGauge` caps the boxes actually reachable (set 34 MATE: 11 boxes = `210,000`, 12 boxes = `240,000` from MASTER; sets 31/32: 9 boxes, 10 from MASTER).
  - **Fumen thresholds** (`0x45427d`): a `Gauge.xml` value in hundredths of a box (`400` = 4.00 boxes) maps to `sum_{i < floor(v/100)} boxInc(i) + boxInc(floor(v/100)) * (v % 100) / 100` points. `normGauge` is the **clear threshold** (set 34 `400 -> 60,000`; set 32 `300 -> 42,000`; set 31 `200 -> 24,000`), `maxGauge` the upper clamp, and `recoveryGauge` (`400` in all sets) the **base pool** for note gains (`60,000`).
  - **Note weights** (`NotesSkillTypeTableRecord` static table `0x1c269d4` = `[100, 50, 50, 100, 100, 100, 100, 100, 100]` for Tap/Hold/Slide/Air/Chara/Flick/AirHold/AirAction/All; chart note types 0..13 map to skill-type indices `[0,1,2,3,4,5,6,7,5,7,7,8,7,7]`): Hold and Slide each contribute one Tap or Chara head of weight `100` (0xdd1f3e–0xdd1f68, 0xdd1fae–0xdd1fd8). Only the Hold/Slide body judgements weigh `50`. All other ticks weigh `100`. `weightedTotal = Σ counts[i] * weight[i] / 100`.
- The result AJC lamp accepts grade 3 or 4 on every judgement (0xbb19e4, 0xbb2865–0xbb2929, 0xcf5b10). Both grades count in the JUSTICE CRITICAL display. Only grade 4 increments the Heaven streak.
  - **Gain per non-Guilty judgement** (`0xbb8850` + `0xbb9530`): `baseDelta = recoveryPool * gaugeWeight / totalGaugeWeight * judgeGaugeWeight / 100`, with `judgeGaugeWeight = [0, 10, 80, 100, 100]` for Guilty/Attack/Justice/JusticeCritical/JusticeHeaven (`0.1 / 0.8 / 1.0 / 1.0`). The nominal all-Critical gain is `recoveryPool` before floating-point rounding and zero-crossing adjustments.
  - **Guilty damage** (`0xbb8920`, `NotesJudgeResultTableRecord` Guilty extra field `-3`): `baseDelta = -boxInc(activeBox) * 3 / 100 * gaugeWeight / 100`, where the final and raw gauges each select their own pre-hit box (`0xbb88d0`, `0xbb849f`). Hold/Slide ticks take `1.5 %`. Full damage is 360 in boxes 1 and 2 and 540 in boxes 3 through 8.
  - **Two gauge accumulators**: raw gauge (`+0xd8`, no skills) and final gauge (`+0xc8`, with skills, displayed / result gauge); `+0xd0` tracks the maximum final gauge reached. Both clamp to `[0, maxThreshold]`. Whenever a gauge was `<= 0` after clamping and a later update makes it `> 0`, `0.0001` is added as a float-crossing epsilon (`+0x414` / `+0x415` flags). The raw update clamps both values before the final update, arming the final crossing flag on the first judgement (`0xbb84eb`).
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
  - **deathPenalty** (`0xbb5b90`): counts judgements with `grade <= notesJudgeResultID` (Guilty id 0 = misses only; Justice id 2 = Guilty + Attack + Justice), or triggers on `enableGaugeNum` (output gauge below threshold / `<= 0`), `enableLostScoreNum` (deduction at least the threshold), or an unreachable possible max combo after a miss. On trigger the final gauge is forced to `0` and the song ends immediately (subsequent judgements are not processed; `gaugeState+0x2a8 = 1`). Examples: オーバージャッジ 10 Guilty, 嘆きのしるし 300 Justice-or-worse, 天地創造 10 Justice-or-worse.
  - All 12 playable MATE skills (plus the empty skill) have built-in mirrors in `@muniplay/core` (`BUILTIN_SKILLS`, including `growthExLv`) and are overridden by the extracted catalog when present.

---

### Canvas touch input

Studio and the SDK default to Stroke for canvas touches, with vertical gestures for AIR, automatic AIR sustain and adjustable ground coverage. Choose Classic under Input → Touch or set `touchStroke: false` to use AIR bands. The stroke clock starts on touch contact. A resting finger leaves native AIR timing unchanged. Early strokes use the same AIR priority comparison as native motion, so a better stroke can still win. Only fingers that hit a HOLD or SLIDE head can extend its contact area, subject to the sensor rules in section 4. Crossing the field edge suspends the extra width until that finger returns or lifts. Replays store the changes to each note’s extended contacts alongside the input samples and stroke intervals. Recordings without stroke data use Classic behaviour.

In Classic, touches reconcile against the surface's active contact list and map to the ground at `y = 0`, freezing the projected lane boundaries at `VISIBILITY_Z_MIN` beyond the visible field and limiting a resting fingertip to at most three columns. Vertical motion preserves the held ground sensors while AIR reads six projected beam thresholds scaled between the configured start height and range above the judge line, as percentages of the optical frame height. One finger drives the beams at a time: the last one whose beam changed, once the previous one has rested for 80 ms. A handover adds no height motion and frees disabled beams; a finger left in the air takes over again so that an AIR-HOLD continues.

### Solo skill and interruption state

- Every supported substance of type 0 through 3 contributes a start entry (0xdb64e0–0xdb6780). Only eligible scene 1 assists contribute start points. Scene 2 accumulates per rule (0xbb642f, 0xbb4eff). End entries require eligible scene 2 or 3 and a nonzero amount (0xdb74ef–0xdb76ac). Scene 2 can also add a flat award to the accumulated amount for FC (1), AJ (3) or all grades at least Justice Critical (4). Scene 3 adds its flat value once regardless of the award check (0xdb7562–0xdb762c). Both groups sum integer hundredths, convert once and apply a single 0.0001 epsilon when recovering from zero (0xd02a64, 0xd03665, 0x7f1660, 0xbb8390, 0xbb9548). The HUD requests one window per group, waits 500 ms before the request, sums the entries after the 800 ms timer, and waits 500 ms after character completion (0xd028cc–0xd02afa, 0xd034ec–0xd036d5).
- Countdown skills use Skill.xml counterType 2 and useNum. A qualifying grade checks the inclusive count limit and consumes one use. With enableSkillCounterZero the depleted counter independently triggers death (0xbb5c64–0xbb5cb5, 0xbb7d86). Each activated penalty increments the action count, including nonfatal decrements. The loop finishes the current judgement before the skip check (0xbb55eb–0xbb55fb, 0xbb566c). The live icon refreshes on counter or activation changes (0xd07c91–0xd07cf5). The default SKILL append mode requests one danger sound per update with a changed counter, including simultaneous deductions (0xd0b577–0xd0b61f). OFF remains available.
- The gauge stock timer holds for 25/15 updates (0xd07755, 0xd078af, 0xd07b3c, 0xd07b65, 0x7dfa70). The bar resumes on the following update. The HUD models this via `gaugeUpdateHz` (default 120, also supports 60) independently of the 60 Hz clip keys. Rebuilt HUD packs include the additive normal and success effects from `L_Playing_gauge_stock_box` (0xd076c0–0xd07717).
- A WORLD'S END song (`exType` 2) hides the level number and shows its attribute character and star strip. The strip frame is `starDifType`, one half star per step (0xd05d37..0xd05dc9, 0xb70ca0). Its gauge is set 34 at 4 of 12 boxes, like MASTER.
- A solo failure stops both music slots at PlayFinish (0xdd29fd). PlayFinish still updates chart presentation time via 0xdda772 and 0xdd7760–0xdd77b8. The SDK advances the field and HUD using the interruption clock and retains the terminal scoring snapshot. The skip path selects SoundCue0 record 0x1d2 and layer 4. The death path selects skill sound 3 and layer 12 (0xd06834–0xd06913). The ordinary timer is 3000 ms (0xd0341d). HUD state 5 requests the active exit clip and the gauge result (0xe11554, 0xd02500–0xd02685).
- SDK timing assumptions at 60 Hz place the 200-frame character clip between the two waits before READY or after the gauge decision. The Playing_01 wing enters when its child state is requested (0xd02bd1), following this group if present. The engine exposes the final gauge immediately for replay consumers. The HUD defers the displayed bonus until the group timer expires. The player uses the later of the music tail and the completed group for its result phase. The solo result selects SoundCue0 0x67 on clear and 0xa1 on failure (0xceb880–0xceb8ae). In the SDK interruption path, the gauge result and exit clip start at frame 180, and the result handoff and cue follow the 20-frame exit. Practice loops keep their own clock.

## 5. Complete Play Options Reference

- **Speed**: `1.00..15.00` (step `0.25`) -> `display * 0.8`; `16..19` -> `14.0, 16.0, 18.0, 20.0`; `SONIC` -> `60.0`.
- **Mirror**: `lane' = 16 - lane - width` across notes, segments, and `SLA` zones; `AUR <-> AUL`, `ADR <-> ADL`; `ExTap` `RC <-> LC`, `RS <-> LS`.
- **Track Skip.** `PlayOptionTrackSkipTableRecord.bin` includes `OFF`, `S`..`SSS+` and `BEST`. After mode checks, `0xbb5690..0xbb5726` tests `deduction >= 1,010,000 - targetScore + 1`. A skip clears final gauge and stops scoring. Supply `trackSkipBestScore` for the current chart. BORDER, AJ, AJC and FC are core extensions.
- **Offset A (`PlayTimingOffset`)**: `-2.0..+2.0` frames (step `0.1f = 1.667 ms`); `curFrame = musicFrame - OffsetA` in the executable. Both renderers and the core convert media frames using this play clock (0xb4430c). Disabling `applyOffsetA` bypasses A throughout. Events retain their original media timestamps.
- **Offset B (`JudgeTimingOffset`)**: `-2.0..+2.0` frames (step `0.1f`); adds `+OffsetB` to judgement window bounds & center without moving visuals.
- **Judge Preset**: `Normal`, `Lv1`, `Lv2`, `Lv3`, `Air`, `Lv2Air` (from official `iniFile000000..000004` tables).
- **Field Wall / Field Color / Guide Line / Note Thickness**: 17 world-Z shutter steps (`-460.0..-55.2`), 6 deck states (`0..5`), `OFF/2/4/8/16` lane dividers, `0.50x..1.50x` SDK scale range.
- **Judge Pos & Judge Detail** use world-Z offsets 0, -40, -80 and -100. The three grade options independently select judgement, both, timing only or off (0xc406a4–0xc40816). The three fields of `PlayOptions.judgeDetail` (jcr, jus, atk) use JUDGE, ALL, FASTLATE and OFF in table order. The tables default to JUDGE. Grade 4 uses jcr for its main text and has no timing label. MISS remains visible. With no matrix the SDK keeps both legacy filters and their existing defaults.
- **Judgement ranges (SDK)** show unexpired input windows for pending notes within the visible track, including beyond the judgement line's immediate vicinity. The filters cover Ground, Flick tap, Air (including Actions and Crush), and Mine. Ranges disappear on resolution or expiry. A successful Flick press clears its tap window when the slash phase begins. Visibility follows the corresponding note, including the field wall. During manual play a late window can remain after the note body leaves the track. Window edges use offset B and the judgement table's lane cuts and project on the note's scroll timeline, including stops, reversals and DCM. Hold, Slide and Air keep ticks use release history and have no band.
  Ground, Flick tap and Mine use a projected inset of up to one pixel on exposed sides. Adjacent rows of the same note share an outline wherever their windows meet. Grade colours match the judgement text, with 3.25 px sides, 1.5 px grade dividers and 2 px outer caps near the judgement line. The ground interior uses 25% grade colour over a 12% dark underlay, both scaled by overlay opacity. Equal-rank heads on the same timeline can divide overlapping lanes. Open windows take precedence over previews within that rank, with shared lanes assigned in arbiter order. Mines keep their own exposure within the rank. A window that projects to one depth during a stop becomes a horizontal centre-grade line.
  Air windows keep a transparent interior and their own height. Crush windows translate in world Z to follow the bar's interpolated position while expiry uses the judgement clock. At equal target times, adjoining or overlapping spans with matching height, projected anchor, timeline and grade bounds share an outline. The right graded strip is 10% of the span up to two ninths of a lane, with a projected three-pixel minimum where space allows. The left strip is half as wide, and approximately 1 px caps connect them. Air strokes soften with distance along the track and remain visible at the far end. Frames closer to the judgement line mask overlapping geometry at the same height. Exposed sections retain their original grade bounds. If the band buffer fills, windows nearest the judgement line have priority across all filters.
- **Field Info** IDs 0–10 in `PlayOptionFieldInfoTableRecord.bin` are OFF, COMBO, SCORE, SCORE MINUS, six rank borders and BORDER BEST. FAST_LATE is an SDK extension. BORDER_BEST selects label row 0 (0xd6abe0) and subtracts the same chart record as TRACK SKIP (`trackSkipBestScore`) from the ceiling. Zero is visible and negative margins disappear. Supply a new target with `setBestScore` or the element's `best-score` when changing charts. Studio stores records locally per difficulty after complete manual runs at normal speed without skips, skill death, seeking or loops.

---

## 6. Visual Asset Pack & SDHD 2.50.00 Rendering Mechanics

Primary-verified against `chusanApp.exe` (SDHD 2.50.00), `data/svo/*.svo` (`AVTS`/`YABX`), `data/dds/*.dds`, `data/uvc/*.uvc` (`CVU\0`), `data/acroarts/*.afb` (`AFRC`), `data/surfboard/texture/*.dds`, and `data/A000/{stage,ddsFieldWall,frame}`.

### 6.1 Note Models and Air Notes
- Note families have one model file per lane width `01..16`, packed in `atlases/notes-atlas.png` (`4096x3072`).
- Note textures use trilinear filtering with `_lodBias` -1.5 on most note faces and 0 on arrows, ExTap light and lines, and only the mip levels stored in the DDS (three for note faces, none for arrows, AirCrush and lightning). The atlas keeps both per part (`lodBias`, `levels`) and the shader picks the level itself. The FieldLine and barline DDS files have just level zero. Bar lines and divisions 02/04/16 request 16x anisotropy. Division 08 uses bilinear filtering. The guide pass applies the SVO alpha reference of 25 after filtering [F]. Barlines have a reference of zero. FieldLine uses the identity transform (0xd69b10), so the near V endpoint lies at Z=0. The eight-division mesh has three rows at Z=-630/-315/0 and U=5/16, 7.5/16, 10/16 across each guide. The other meshes span Z=-627.2 to 0 with UV seams every four world units. The final deck pass submits the guide triangles after the floor with the same draw call.
- **Texture aliases**: `ntt_extap_06 -> ntt_extap_06_sub1`, `ntt_dmg_06 -> ntt_dmg_06_sub2`, `ntt_ahsdw_06 -> ntt_ahsdw_06_sub1`.

**Verified (exe / HDD data; items marked [F] also checked against footage)**

- Models: selected by width-1, then scaled in X by width / (lanes the model was built for, `ModelTableRecord` column 4). Those lanes are 1, 2, 3, 4, 6, 6, 8, 8, then 16 for widths 9..16; `ntt_slideend` has 1, 2, 3, 4, 5, 6, 8, 8, 10, 10, 12, 12, 14, 14, 16, 16. The exe's model ids are those of `ModelSetTableRecord`.
- The shared Z scale at 0x1c1e650 is 1.3 when the 120 Hz mode flag is set and 1 otherwise (0xdd4d6f). It scales whole ground models and standalone Air arrows. Air Hold and Air Slide arrows use 1 (0xc4876d, 0xc4c8e9). The SDK exposes this scale explicitly and defaults to 1.
- A TAP, Flick or ExTap keeps its colour under an AIR [F]. Only the end of a HOLD / SLIDE that carries an AIR, AirHold or AirSlide changes, to the green `ntt_ahtapend` [F]. `ntt_ahtap` is unused. Slide relays and ends use `ntt_slideend`.
- Scroll clock (0xb4430c–0xb44371, 0xb42370) uses play time after Offset A. Integrate that time in ms through SFL on timeline 0, multiply by 0.06 and add 216000 in float32 before sampling. The shift is a multiple of every period. Texture V: arrows 5 cycles per 120 frames [F]; downward arrows use animFrame * 0.4; Air-Action bar glow 1 cycle per 20 frames; shadow wall 3 cycles per 60 frames; AirCrush bar glow 1 cycle per 20 frames.
- Heights: node y = (h-1) * 3.8935; Air-Action bar y = node y + 0.15. The bar shadow model is scaled in Y by barY / 15.724.
- Draw layers (`LayerTableRecord`): GoalLine 13 < ComboScore 14 < HoldJoint 15 < SlideJoint 16 < HoldEnd 17 < SlideEnd 18 < AirTapNotes 19 (`ntt_ahtapend`) < NormalNotesHold 20 (Hold and Slide heads) < FlickNotesHold 21 < ExTapNotesHold 22 < NormalNotes 23 < FlickNotes 24 < ExTapNotes 25 < MineNotesHold 26 < MineNotes 27 < AirNotesShadow 28 < AirNotesLeg 29 < AirNotes 30 < AirNotesRing 31. Sort mode of each model (`ModelSetTableRecord`): ground notes and AirNotesRing near first; arrows, upright lines and Air-Action shadows far first.
- Hold and Slide bodies add their light onto the judge line; the Slide guide line covers it [F].
- Parts with `_fillType` 0 are opaque and write depth (action bar core, AirCrush bar tops and frame); `_fillType` 2 parts blend and do not write depth. The glow of AirCrush bars is the product of two textures, each with its own UV set.
- AirHold (AHD/AHX): upright line ntt_ahline at the start; ntt_ahroof_WW and ntt_ahlinetop stretched in Z over (zNear - zFar) / 4. No clipping at the judge line [F]. Roof alpha 27/255 waiting, 80/255 held [F], 3/255 lost; line alpha 1, lost 128/255.
- AirSlide (ASD/ASC): ground shadow (black, alpha 64/255, half width = width * 2 * taper 0.75..0.65 by height); roof half width = width * 2 * 0.75, u = 0.5 + 1.3 * (edge lane - centre lane of the first node), same alpha states as AirHold; centre line half width 1.96; upright line at the first node. Only relay nodes carry bars.
- AirCrush (ALD): line half width 1.96 for DEF, 0.98 for other colours, none for NON; not clipped at the judge line. Line texture V: DEF .156, RED .969, ORN .906, YEL .844, LIM .781, GRN .719, AQA .656, CYN .594, DGR .531, BLU .469, PPL .406, VLT .344, PNK .281, GRY .094, BLK .031. The first bar uses ntt_airladtop, the others ntt_airlad.

**Verified on footage only**

- Arrows lie over every line of the AirNotes layer: the upright line of their own hold and the lines and roofs of AirCrush and AirSlide that pass in front of them. The models agree: arrows have priority 255, lines 0.

**Inferred / implementation choices**

- At the same distance and layer, narrower notes lie on top: priority 15 - (w-1) for Tap, ExTap, Flick and Mine, 30 - 2(w-1) for Hold heads, 31 - 2(w-1) for Slide heads. The numbers are from the exe, their use as draw order is inferred and agrees with footage.
- The material alphaRef of 25 is not applied: footage shows the roof start fading in softly, which that threshold would cut.
- A pink AirSlide / AirHold colour is supported but was not found in the 40 charts sampled.

Asset loading: bitmaps must be decoded with premultiplyAlpha 'none', because the shaders multiply by alpha themselves.

### 6.2 Ribbon UV Laws & AirCrush 16-Color LUT
- All 39 ribbon, track, GoalLine, KeyBeam, barline, and field-line textures normalize to `256×256` layers inside a single WebGL2 `TEXTURE_2D_ARRAY` (`atlases/ribbons.json`).
- **Non-Tiling Segment Stretch UV Laws**:
  - **JointHold** (`hold_joint`, `chu_notes_holdjoint_v10.dds`): spans `V: 1.0 -> 0.0` from head to tail (non-tiling).
  - **JointSlide** (`slide_joint`, `chu_notes_slidejoint_v10.dds`): spans `V: 0.0 -> 1.0` from head to tail (non-tiling); `SLC`/`SXC` chains accumulate continuous `V` across pre-tessellated linear segments.
  - Nodes behind the judge line move on in real time; scroll changes only affect nodes ahead of it. Bar lines follow the same rule, on timeline 0 (exe `0xDD92F0`).
  - **Slide**: the segment being played is split at the judge line, held or not. Lane and `V` at the split follow time, so the gradient keeps moving while scrolling is stopped [F]. A held Slide hides everything before the split.
  - **Hold**: the body starts at the judge line only while held, or once its tail has scrolled past the line; `V` there is the share of time left. Otherwise it runs on past the line.
  - A held Hold or Slide pulses at 1.5 + 0.25 sin(2π × scrollFrame / 20) (0xc2e328, 0xc2ed92, 0xc2f145). Brightness is 1 until the head is judged, then 0.4 if missed; an unhit head stays bright through its late window [F].
  - **AirSlide arrow**: its height is scaled by (head height - 1) / 4, so it is flat and unseen at height 1.0 and taller than usual above 5.0 (exe `0xC4C86C`, [F]). AIR and AirHold arrows keep their size.
  - **AirSlide and AirCrush**: the segment being played is split at the judge line, with centre, width and height there following time (exe `0xC27DAE`, joint kinds 8 and 9). Both halves are always drawn, held or not. This shows where the two ends lie on different scroll timelines (YOUNITHM ULTIMA, bar 139); 2999 ULTIMA at 20.75 s confirms that the passed half keeps its slope [F].
- AirHold, AirSlide and AirCrush joints are part of the note models (section 6.1).
- **`NON` Hide Rule**: `NON` hides only the AirCrush line; its bars are drawn [F] and every `ProgJudge` tick counts.

### 6.3 60fps `.uvc` Animation Curves
- Extracted from all 8 `data/uvc/*.uvc` files into `uvc-curves.json` (60fps Hermite `f32`/`u16` and dense per-frame `lutF32`/`lutU16` tracks):
  - `chu_mark_number_countup_v10` is an 11-frame UVC. The field counter's own animation is in `chu_count_combo.afb` (section 6.6).
  - `ntt_dmg` models colour their sparks blue to violet through vertex colours; no other note model has coloured vertices.
  - `ntt_dmg`: 50-frame looping 8-step `sparkUOffset` (`0.0 .. 0.874969`, 3 frames per step) driving Damage note electric spark scrolling.
  - Remaining 6 curves: `chu_mark_number_v10`, `ntt_ahact`, `ntt_ahsdw`, `ntt_airlad`, `ntt_airup`, `ntt_extap_nml`.

### 6.4 Hit Effects and Judgement Text

**Verified (exe tables, .afb data, or measured in footage)**
- Effects per judgement type (NotesEffectTable):
  - Tap: Tap_bomb + Tap_reaction + Tap_text.
  - ExTap, including HXD and SXD/SXC heads (0xc4e521, 0xc32cad), selects Chara. It plays Tap_reaction + Tap_text + exnt_nml + direction background, without Tap_bomb.
  - Hold tick/end, Slide tick/chain/end: Tap_bomb + Tap_text; no reaction. Slide_Keep loops (40 f) on held Slides only; Holds have no keep effect.
  - Air / AirDown / Air Hold start: air_bomb_XX or airdown_bomb_XX + AirAction text.
  - Air Hold tick: Tap_bomb at y 15.574 + plain Tap_text. Air Slide tick: plain Tap_text only.
  - Air Hold marks the last action checker even before an AHX tail (0xc488ad, 0xc4664d). Air Slide marks the final segment (0xc4ca13, 0xc4a95b). Earlier actions play Tap_bomb + AirAction text. The marked action plays AirBounce_BombFin + AirAction text. Bomb height is 15.574 for Air Hold. Each non-miss also plays airhold_section_XX at y 15.724 and AirBounce_KeyBeam (id 400, 25 f) at y -15.574.
  - Flick uses the manual slash direction (0xc44a0b–0xc44a79, 0xc44c48, table 0x1c1ee14). Rows 14 and 15 play Flick_bomb + Flick_reaction + Tap_text, mirrored in X for rightward motion. A press without a slash times out to state 3 (0xc44755), row 16 FlickNone, with Tap_bomb + Tap_text and no reaction. Autoplay alternates, left first (0xc44558).
  - Air Crush uses plain Tap_text. Only critical and Heaven draw airlad_bombfin. The Justice and Attack commands select empty groups 120 and 130 (0xb33d84, 0xb35940, AFNC 0x754 and 0x664).
  - Mine, avoided: Tap_bomb + Tap_reaction [F]. See §6.8 for the sound request and recording discrepancy. The ordinary judgement path also requests Tap_text (MineNote 0xc433ab → 0xc43a60 → 0xc40e50 → 0xc404b0, NotesEffectTable row 17). Grade 4 uses the critical display option at 0xc406a4–0xc406d5. Option 2 or 3 changes the text grade to 5 with no timing side. No Mine-specific text suppression was found. A touched Mine plays the lightning of the Mine model (inferred, not in the recordings).
- Effect mesh vertices are 24 bytes: u, v, RGBA colour (low byte R), x, y, z. The colour multiplies the material and fades the ends of the strips of EX Tap (`line`), AirDown, Flick and Mine. Footage of music 2821 shows the faded top of the EX Tap column [F].
- Width buckets are 1, 2, 3, 4, 6, 8, 16. Air bomb x scale = width / bucket. Section x scale for widths 1..16 = 1, 1, 1, 1, float32(5/6), 1, .875, 1, .5625, .625, .6875, .75, .8125, .875, .9375, 1. Other effects are not scaled.
- Judgement texts: every judgement including each tick starts its own; at most 24, oldest replaced. Position = note centre x, z = -65 + JudgePos + type offset (Air/AirDown -30; Air Hold start, Air Hold tick, Air Slide tick, middle Air Action, Mine -40; all others 0). The note's own height does not move the text.
- MomMatrixGoal kind 5 uses powf(t, p) (0x14a3d8c, 0x14a3cf4, 0x126a49c). Clamp each normalized segment to [0,1]. Ground text rises by 18 × (age/25)^0.15. Air text starts at 7, rises by 6 × (age/8)^0.4 and then by another 6 × ((age−24)/10)^0.4.
- Ground text, 25 f: alpha 0 -> 129/255 (3 f) -> 1 (17 f) -> 0 (5 f). Air text, 30 f: alpha 0 -> 1 (3 f), hold 24 f, -> 0 (3 f); height 7 -> 13 over 8 f, rest, then 13 -> 19 over 10 f from frame 24 [F].
- Air text layout (text scale / text offset / offset with FAST or LATE; badge 12 x 9, scale / offset): JUSTICE CRITICAL 0.8 / 0 / -0.4; JUSTICE 0.8 / +0.5 / 0; ATTACK 1 / +0.445 / -0.1; MISS 1 / +0.35; FAST or LATE alone 1.25 / +0.437. Badge 0.9 / +2.2, for MISS 0.7 / +1.7 [F]; badge z -0.1.
- chu_ef_textset: v .266-.432 is LATE and .432-.598 FAST for JUSTICE and ATTACK; v .598-.799 is LATE and .799-1 FAST for JUSTICE CRITICAL.
- Air sensor lights: Airhold_Float quad 130 x 5.366 flat at (0, 15.56, -65), colour (127,255,93); Airhold_Keep quad 64 x 5.366 flat at y 15.574, colour (255,210,108) x (53,189,255), 30 f fade; five 1820 x 65 beams in 1920 x 1080 pixels at x 50, y 804/754/704/654/604, coloured red (255,0,0), pink (255,72,125), pale green (214,255,210), blue (0,136,255), blue (0,0,255), 5 f fade. The game's autoplay lights only the red beam; the player shows no sensor lights in autoplay, by choice.
- The effect list at 0x190f078 has 12-byte entries. Bomb, Reaction and Text have 24 slots each. Continue has 32, AirRing, SonicBoom and CharaNote have 16 each, CharaBG and MineBG have 4 each with interval 5.0, and Mine has 48. The normal full-list path removes the oldest entry at 0xb33270. Ground and Air text share list 2. The Heaven variant requires a text resource other than ID 26 at 0xb34053.

**Inferred (fitted or assumed)**
- The background interval 5.0 is in frames.
- Autoplay shows hit effects and texts 0.5 frames (one 120 Hz update) after the judgement. This was measured by comparing 60 isolated taps of `movie005001` with renders delayed by 0 to 2 frames. Manual play uses no delay. Overlapping texts are drawn oldest first, following the append order of the game's list (0xb35d60); the final sort is not confirmed.
- An emitter limited to n frames emits on n - 1 of them (from the Tap star count).
- Node flag +24 detaches a child from its parent's transform while keeping the parent's fade (one node uses it, Slide_Keep's floor glow).
- Manual play lights beams by the highest active sensor, from the exe's hand-height table; Float shows no blinking in footage although its colour key has mode 6.
- The Keep glow's 30 f fade-in is fitted from footage.

### 6.5 Stages and Lane Deck
- An asset pack stores the stage node graph (`scene.json` version 7, `scene.mesh.json`, `scene/*.png`); `stage-graph.ts` evaluates it live and `StageSceneRenderer` draws it. Older versions are ignored and fall back to the still `backdrop.png`.
- Selectable decks are baked into `deck.png`: result = stage x left half + right half, which covers every blend their layers use. `field.multiply` marks decks that multiply the stage picture. `FieldColor` levels `0..-5` select states 0..5 on label 100 of the deck AFB (0xd65588, 0xd6b3c5). With `deckStates`, six pairs occupy a 3 by 2 grid in row order. WebGL2 uploads just the selected pair (1024×2048) on first use or when the source or state changes. Its mip chain is generated from that pair alone. Older packs retain the linear tint approximation.
- `Stage.xml` `notesFieldLine` selects the field-line and barline textures.
- Barline centres pass at Z in [-550, 40] (0xdd9470). Project (0,0,Z) and intersect rays at screen Y ± 5 logical pixels with the ground. Scale the 2.9-unit SVO depth to the difference of the two intersections in Z, keeping the centre fixed (0xd661d0–0xd663e9). The goal line keeps its original depth.

**Verified (asset data, Cg sources embedded in chusanApp.exe, or footage)**
- Blend enum: 0 default, 1 zero, 2 one, 3 ratio (alpha), 4 addition, 5 subtraction, 6 modulation (multiply), 7 inversion. Most lane decks (nf_*.afb) use 6: deck colour multiplies the finished stage picture, then the guide lines are drawn over it.
- Stage normals are transformed with the linear part of the world matrix, not its inverse transpose (`DefaultVSFunc.h` `calcOuputNormal`), which shows on unevenly scaled models such as the tunnel of 000510.
- A colour track with one key: mode 0 applies the colour at once; mode 5 is a sine between the two colours of the key, `trunc((A + B + (A - B) sin θ) / 2)` per byte (`0x14b270e`, `0x14b27e2`).
- The first integer of a track list entry is a state number (-1 = always), not a frame. Track 751 is the timer that switches states; when its high and low state differ, the next state is random.
- Colour track 300: each key fades from the previous colour; a repeating track restarts from its last key. Matrix key modes 3 and 7 swing on a cosine between two values. Track 403 scrolls uv per texture layer; track 600 plays a .uvc clip (type 0 joints, 3 material).
- Lighting: rgb = texture x diffuse x scale x (ambient + sum of max(N.L, 0) x light) + highlight + rim + environment + emission. Rim = colour x intensity x `seaRimLightRate` x (1 - |N.E|)^power, not multiplied by the texture. Materials with constant lighting skip all of it.
- Every light colour (also rim and fog) is its rgb / max(alpha, 0.001), so alphas below 1 brighten it. A hemisphere light gives lerp(ground, sky, N.L x 0.5 + 0.5), ground being its second colour. Without an ambient node the ambient light is 0 when the stage has other lights, else white.
- Normal maps are plain rgb x 2 - 1 on uv set 0, tangent along +u and bitangent along -v. Sphere maps are added in proportion to the luma of the highlight colour, or to the mask's alpha for `seaSpecularMapType` 2. Edge transparency: alpha -= (1 - |N.E|)^power x scale + bias.
- Phong materials add pow(N.H, shininess) x light x material specular, times the specular map. Point lights fade as saturate((far - distance) / (far - near)).
- Second base texture (`combineTexture`): `tsLayerBlendFunction` 0 adds and 2 multiplies second x source factor and first x destination factor. The data has three pairs: SRCALPHA / INVSRCALPHA (the second covers the first), ONE / ONE adding, ONE / ONE multiplying. Only the colour is combined; alpha stays that of the first.
- Alpha test: the alpha of the first base texture alone against `_alphaRef` / 255. Environment type 8 is a sphere map read at (view normal).xy x 0.5 + 0.5; without the flag it is a six-face cube map read along the reflection. Point lights give highlights too, with their second colour. Track 403 `layer` picks base, second base, highlight or normal map (0-3, -1 all); track 6002003 exchanges a model's textures.
- Planar reflection 6001107 (stages 000500, 004401, 007101): the models are drawn again through the plane at the light's origin and local -Z, into a target of the main size divided by `g+12`, clipped at the plane. Materials with an environment map read it in screen space, shifted by tan(reflect(E, n) - reflect(E, N)).zx x refraction. When the game updates the target within a frame is unknown.
- Shadow light 6001114 (000058, 000063): two cascades of depth, uniform or light-space perspective projection, one hardware comparison per level, no softening. The far level is written first and the near one covers it. Visibility mixes in the third colour of the light (exe `0x684b30`, `0x6853c4`, `0x687b20`).
- Light groups: node 6001011 puts the models below it into group 0-9 (default 0), and node 6001012 limits the lights below it to the groups in its low ten bits (default all); an inner node replaces the outer one. Ambient, parallel, rim and point lights and fog act only on the groups they reach (exe `0x12B90D0`, `0x12B94C7`, `0x66D124`); 26 of the 125 stages use this. Within them fog does not depend on blending: additive surfaces take its colour too.
- Fog (6001104: mode, near, far, min, max; min and max are amounts of fog). Mode 1: visible share = saturate((far - distance)/(far - near)). Mode 2: clamp((far - distance) x (max - min)/(far - near) + 1 - max, 1 - max, 1 - min). The share is computed per vertex and interpolated, which matters on the long triangles of tunnels.
- `tsScatteringScale` at or near 0 switches fog off for a shape; `seaRimLightRate` at or near 0 switches its rim light off. The fog shader treats blended, additive and unlit surfaces alike.
- Material `diffuse` multiplies the texture on lit materials; with `constant` lighting the game replaces it with white.
- Skeleton and material clips (`.uvc`): the loop length is `_frameNumber`, one more than the last key. Channels without a curve take the clip's constants (translation +0x94, scale +0xA0 of the joint record), not the model's bind pose. Key interpolation 2 holds the value until the next key.
- Colour track 300, key field +12 picks the source of the colour: 3 rolls every channel between the key's two colours, once per instance; 6 keeps the material's current colour, so the white stored in such a key is never shown.
- `_blendFactorSrc/Dst` apply only when the shape is blended (fill type or node blend mode); an opaque shape with destination ONE is drawn opaque.
- Track 401 selects a material texture as well as a sheet cell. A random initial texture supplies the upper bound when that bound is zero (`0x130897b`). Random mode 2 rolls again each interval. The player replays an isolated copy of the generator, so its phase can differ from the cabinet.
- Colour filter 6001205 has 28-byte destination keys. Each interpolates the monochrome tint and five controls over its own duration, starting from the last key. The tint multiplies the luma term before the saturation mix, including saturation above one (`0x12da940`, `0x14554a0`, `0x696f26`, `DefaultPEColor2.cg`).
- Glow 6001203, per channel, on a quarter picture A and a sixteenth picture B of 1080p: B1 = blur(max(B - 2 x range, 0)); A1 = blur(max(max(A - range, 0), B1)); result += intensity x A1 + star intensity x star. The blur has a one-texel step and sigma `Atten`; the star has four arms. Nothing is clamped in half-float buffers; stages without a glow are drawn in 8 bits and clamp at white.
- Glow and colour filter have equal orders and run as listed in the file, so the filter comes first in some stages (`bloom.last`). The order is confirmed by the exe's stable sort and by footage of stage 000510, where the reverse is clearly overexposed.
- Filter 6001213 (stages 000053, 000054, 001001, 001004): automatic exposure from the log-average luma of the picture's middle, four glow levels, streaks, and the Uncharted 2 tone curve, then the colour filter. See `stage-tonemap.ts`.
- Emitter sheets (geometry +0xBC): columns, rows, mode (10 starts at a random cell), last cell or -1, frames per cell.
- Emitter node kinds: 102 two-ended trail, 103 ribbon trail, 106 solid (0 sphere, 1 box, 3 cylinder band, 4 ring), 204 loose vertices, 205 particles, 209 screen particles, 6001016 time rate, 6001019 wind. Field tables and rules live in `stage-emitters.ts`. Trails keep one matrix per 60 fps frame; mode 1 resamples them with a cubic curve.
- Basic particles 6001008 (`SglBasicParticle`, 96 stages) are born at a steady batch / interval rate, warmup included (`0x12df3bd`, `0x6c8c74`). Both sides of the quad are multiplied by the node's overall scale, billboards too (`0x12df30a..0x12df388`, `ParticleSystem.h:436`): |(row sums of the 3x3)| / sqrt(3). Colour keys share one random vector per particle, the drift force is drawn per particle, and a positive far distance other than 1000000 fades alpha by smoothstep(far, far / 2, distance).
- Copies of a node are placed by track 200 along a line (index / (count - 1), the midpoint for one copy; `0x14b3edd`), 201 on an arc (a closed arc divides by count, an open one includes both ends; `0x14b43a4`) or 6002002 on the locators of the parent model in `stevia::Tree` order (`0x12e7f85`); copies without a locator are not drawn when the stop flag is set.
- Camera track 100 names its end by material: 1 eye, 2 target, 0 the node itself (`0x1474d29`). Order does not matter; 002101 lists the target first. With geometry +44 = 0 the node's world translation is added to both ends (`0x1475703`).
- Each stage camera brings its own clip planes (geometry +16/+20, a negative value keeps the previous one; `0x1475e39`). Its field of view is truncated to a 16-bit turn (`0x1475e13`).
- State timers 751 compare before they count, so a delay of N repeats every N + 1 updates (`0x14b8e37`). Commands wait until the node's tracks have run and are then carried out in order, all of them, even when an earlier one restarts the node (`0x1265d30`, `0x1269a80`). Command classes address the first child's siblings and descendants (0), the parent's children (1), the whole tree (2), the node itself (3), its parent (4) or the node with its descendants (5) (`0x148be61`). Action 1 removes the target (`0x148bdf5`, `0x1266780`). There is no end to the timers. No input from the tempo, bars or the end of the song to the backdrop's states was found.
- Copies can be born late or in batches (`0x12859e9`, `0x1285d7e`), track 750 scales a node's local time for its transforms, colours, particles and states (`0x14b8ad4`), track 105 clears the basis or single axes of the matrix (`0x14a670c`), and colour mode 3 draws every key's colour between two endpoints again on each pass (`0x14b277e`, `0x148eca0`).
- Post filters by node kind: 6001211 morphological antialiasing (10 stages, 9 with positive threshold 0.1 and area table 170x170, one with threshold -50 and size index 0; `0x6a7190`), 6001212 FXAA3 (003501; `0x6a740d`) and 6001208 depth of field (001701; `0x6a3270`). The depth of field focuses at the camera's eye-target distance, blurs linearly over 1000 units on both sides and takes unwritten depth as the far plane.
- Track 106 with +20 set adds each finished pass to the next one (`0x14a29a5`). Tracks 302 (colour by world Z, `0x14b33ce`), 700 (random texture per copy, `0x14b85b1`), 900 (camera roll, `0x14b968e`), 250 with -3 (follows the eye, `0x14743bb`) and 120 (turns to the eye, `0x14ad2fc`) are drawn as well. Blended models write depth when their material says so (`0x1295527`).
- The stage clock at song time 0 depends on loading in the original. The player estimates 420 frames for the base lead. GameSetup awaits both the 333 ms timer and HUD completion (`0xdd3b45`–`0xdd3b58`). Scheduling the opening skill window replaces the 20-frame minimum by 30 + 200 + 30 frames. The player retains that phase when HUD visibility changes during playback.
- Models can hang from an animated joint of their parent (node +20 = 2, +24 = 1 keeps only the translation; `0x12658cf`), and contact between the sphere colliders 1001 can start a state (010201; `0x147b0a2`).
- Wind moves materials with `seaVertexShake` in world space: reach x (1 - red vertex colour) x (sin(2 pi f1 t + p) + sin(2 pi f2 t + p) - 1), p = x y z / (span x span y span z). The vertex colour of these materials is no tint. Only stage 001001 uses it.
- Colour filter 6001205 (saturation, brightness, contrast, gamma, power), per DefaultPEColor2: c = ((c+1)^power - 1)^gamma + brightness - 0.5; c = max(c x contrast + 0.5, 0); then mix with Rec.601 luma by saturation. It runs over the whole stage picture, before the lane deck and notes.
- Deck layers blend from the lowest up. The plain quads 0.1 below the models tint the stage before the models multiply it (measured on the side rails of stage 000057). Multiplying ignores alpha, so rails with alpha 0 still darken the stage.
- Stage layer -1 inherits its parent, falling back to 5 at the root. Priority is local. The sort key packs the nonzero-layer flag, seven layer bits and priority + 128 (exe `0x1268d97`, `0x12e02b1`, `0x12b40cf`).
- Pictures (kind 200): +4/+8 position and +16/+20 size in pixels, hung from the top left corner (+0 = 2: from the centre) and scaled about the middle. Without a texture they are plain colour.
- Sheet track 401: +24 columns, +28 rows (0 = as many as columns), +32 frames per cell (-1 = stay on +48), +36 first and +40 last cell. Track 402 is a uv rectangle.
- Track 250: the node is carried along by the node with id +12. It drives cameras, lights and models. Goal track 106 repeats when +16 is -1.
- About 40 of the original stage select pictures show the real stage (the rest are dummies); they confirm the picture placement, cells and deck colours.
- Goal line: chu_goalline_v10, 64 x 5.365751 units centred on z = -65 at y = 0.0001, V = 0.011315584..0.988684416, alpha blended, with a gold halo on both sides of the white core.

**Inferred (fitted or chosen from footage)**
- The base stage lead of 420 frames is an estimate. Fitting all 75 pictures of the 3030 recording gives 422-423.
- Which colours random tracks roll, and where the pale outlined particles of stage 000012 float, differ from game to game and cannot be matched.
- A material without `tsScatteringScale` takes no fog (only 9 materials of stage 000010).
- Parallel lights shine along the node's +Z, so L = -Z (sign chosen on stages 000010 and 000011).
- The stage is already running when the song starts: 376 frames in one song, 462 in another. MuniPlay uses 420.
- Node flags 16 and 32 switch off depth writing and depth testing (from the state bits they clear).
- Pictures and models draw by layer, then priority; unnumbered nodes (-1) follow the numbered layers.
- Stage 000510 only: footage shows the rainbow cylinder `st_00510_bg` behind the vignette. Nothing in the node data explains it. The bright bands near the camera are more saturated here than in footage.
- Filter 6001213: checked against the exe, not against footage. The exposure adapts per 60 fps frame and jumps to its target after a seek.
- Emitters: unlit, unfogged and depth tested without writing depth; particles with +0xA0 = 0 lie in their node's plane; the random numbers differ from the game's. Vertex order and uv of spheres, boxes and rings, and the uv direction of trails, are not verified.
- Track 250 +16: 0 passes the rotation on too, 1 only the position.
- Random state changes are resolved to one fixed sequence, so later object choices can differ from a given arcade play.

### 6.6 Surfboard `1920×1080` HUD & Selectable Profile
- Positions, sizes and text styles come from the Surfboard `.srd` layouts. Text uses the bitmap fonts `.rfz` (LZW) at 14, 18, 24 and 32 px, stored in `hud/layout.json`.
- In ordinary map play, the area selects `MapDataAreaInfo.gaugeName.id` (0x1236ed0, 0x12372f5). The difficulty selects a row of `Gauge.xml` (0xbefd89). The player accepts `gaugeSetId` 31, 32 or 34 and defaults to 34. The start sequence, stock boxes and CLEAR use the same quota as the simulation. Older snapshots lack this field and retain the level-based approximation.
- The gauge bar/stock boxes use the exact irregular 12-box point thresholds (section 4) via `computeGaugeVisualStateFromPoints`; legacy snapshots without `gaugePoints` fall back to the linear normalized helper.
- Playing_01 skips the unbound front accessory (0xd082b0, 0xc5dd66). The setup queue plays slot 18 (`019_Play_Start_00`, 50 frames) once, then restores slot 0 (`001_Default_loop`) at clip completion (0xd084fb, 0xc5e01b–0xc5e062). State 4 enables the combo update (0xd02ea7, 0xd08850). Ordinary play selects Play_04, Play_00, Play_01 and Play_02 at 0, 25, 50 and 75 percent of total notes in the current combo (0xd0b823). New misses restart Miss_00 and queue Play_04 after its 60 frames (0xd0b87d). Death has priority. The HUD samples the body and face tracks when the pack includes `avatarMotions`.
- SurfRide 2D layers negate the stored Z rotation (`0xabeb5a`). A second texture with CIMG.76 = 4 multiplies the alpha by its red channel only. The avatar's motion follows the current combo share (25/50/75%); every MISS also queues a return to the folded-arms motion 1000 ms later that later misses do not cancel (`0xc5df37`). ALL JUSTICE and FULL COMBO use their own avatar in front of the show (`0xd06a68`, `0xd06b3d`), checked frame by frame against movie005001; the lettering follows the game's texture, which differs from the movie's.
- Player name uses up to eight full-width display cells in the 32 pt, 226 × 50 px player-name cast (playerData SRD, player cast 21). Studio stores the normalized name locally and defaults to `MUNIPLAY`. The default player title is `NEW COMER` (Trophy.xml 000000, `defaultHave=true`, `rareType=0`).
- HUD profile is selectable from the extracted catalogs: character bust/icon (`catalog/characters.json` + `catalog/chara/*`), Chuni Penguin wear/head/face/skin/item/front/back (`catalog/avatars.json` + `catalog/avatar/*_tex.png`), nameplate (`catalog/nameplates.json`), trophy text/rarity/custom plate (`catalog/trophies.json`), and skill icon family.
- Without an asset pack the HUD and field use procedural fallbacks.
- Result screen (`PlayMusicResult`, `hud/result.json`): common background, then CLEAR or FAILED, the character art, the score wiped in over 60 frames (`0xcf4b8e`), the rank after 1000 ms (`0xcf5360`), FC/AJ/AJC (73 frames) before the clear lamp (63 frames) (`0xcf5aa0`) and last the judgement table (`0xcf1130`). The gameplay header stays on screen. The score is right aligned with commas on the baseline (`0xadde1a`, `0xaddee3`).
  - The penguin plays motion 31 below S, 32 from S to SS+ and 33 from SSS up, and 39 after a forced end (`0xcef440`, `0xb5fa06`). The seven timing bars are scaled to the largest count, at least 3/1000 when not zero (`0xcf074c`).
  - The start of the lettering (frame 90) and of the score (frame 270) after the background are inferred from recorded play. Rating, OVERPOWER, character level and the map need an account and are left out. The small distortion of the CLEAR transition is not drawn.
- Rendering presets are a web player feature with no arcade counterpart. `quality` is `high` (default in the SDK, the full reproduction), `medium`, `low`, `minimal` or `auto` (default in Studio). Notes, lines, judgement text, hit effects, timing, scoring and sound are the same in all of them.
  - `medium` draws the foreground at up to 1920x1080 with 2x MSAA, the stage at up to 1280x720 and 30 Hz without emitters, reflections, shadows or bloom, and the HUD at up to 1920x1080. `low` and `minimal` draw the foreground and HUD at up to 1280x720 and 960x540 respectively, with a plain background and no MSAA. When selected before play, each draws the field directly into its capped canvas. On displays of about 100 Hz or more, these tiers present at about 60 Hz during ordinary play. Their HUD updates are capped at 30 Hz. The simulation and visual event ingestion still run on every callback.
  - `auto` starts at `low` or `medium` on integrated GPUs, at `medium` on unfamiliar Android GPUs, and at `high` on discrete desktop GPUs. It can select tiers down to `minimal` using measured frame time and prepares a separate depth-equipped target for each low tier before playback. Its budget is the display's own period, at most 1/60 s, so a device that is slow from the start steps down as well. Browsers on Windows usually ignore `powerPreference`, so the user has to assign the discrete GPU in the system settings.

**Verified (game data)**
- The song start and end animations are Surfride layouts in `surfboard/play/musicInfo/CHU_UI_Playing_00_v10.srd` (VTBF chunks, 60 fps): `L_Playing_start` (`A_in`, then `A_out`) and `L_Playing_clear` (`A_perfect_action` = ALL JUSTICE, `A_fullcombo_action` = FULL COMBO, both hide their main group at key 190, with last keys 207 and 205 respectively).
- Keys are `frame, value, interpolation, in, out` (0 hold, 1 linear, 2 cubic Hermite with per-frame tangents). Tracks: 0/1 position, 5 rotation (65536 = 360 degrees), 6/7 scale, 9 colour, 10 display, 11 width, 13-16 vertex colours, 17 crop, 19 illumination, 20 second-texture window blend, 21 alpha, 22 illumination alpha. Tracks 9 and 19 write RGB only. Flags 0x200 and 0x80000 inherit colour (multiply) and illumination (saturating add) independently (0xabf604, 0xabf637). The second vertex colour is added after the first modulates the texel (SimpleShaderPS.cg 63–72).
- The HUD frame is an equippable item, `frame00000001`..`5` = NEW, SUN, LUMINOUS, VERSE, MATE.
- The field checks the current combo (+0x304) against 5 for both regular and Mini counters (0xdda85d, 0xd65d34). Field Info 0 disables both. Mini requires mode 1, while the regular counter accepts any nonzero mode (0xd65d10–0xd65dcb). The separate CHAIN comparison is 20 (0xd6713a). HUD MAX COMBO (+0x308) counts from 1.
- `chu_count_combo.afb`, nodes 201–205, track 1003, has keys at 0, 6 and 12. At frame 6 the parent translates by -2 along Z and scales X/Z by 1.10/1.15. Its child has Z offset -11.5, so the digit centre moves from -136.5 to -140.225. Node 100 selects digit count, capped at five (0xd6a74a).
- In ordinary single-player modes 2–10 the regular COMBO and a Mini readout coexist (0xd670db–0xd67130). SCORE uses score, SCORE MINUS uses the ceiling, and BORDER shows ceiling minus target, hidden below zero (0xdda8ee–0xddaa00 and 0xd659d7–0xd65b89). The Mini labels and digits come from `chu_count_score_s.afb` and `chu_count_border_s.afb`.
- `L_Playing_gauge/A_gauge_up` uses 0–1000 as progress. When points rise within a box the display advances by 20 plus 1% of the remaining difference per ordinary update, capped at the target (0xd07559). A loss within a box takes effect immediately. On stock gain/loss the main bar is held full using the success-in/hide clip lengths (last keys 25/15). `A_success_disp` and `A_success_hide` switch the base texture on keys 11 and 8. On a rising CLEAR edge, cast 6 overlays the whole bar before the leading glow. It switches to the gold crop at key 1, reaches full opacity at key 5 and full yellow illumination at key 15, then fades by key 25. Cast 53 illuminates the five CLEAR letters from white to orange to black on keys 10, 18 and 26.
- Ordinary solo play ends when the sum of graded notes reaches the five category totals (0xdd432a, 0xbb2650). PlayFinish enters the award decision two updates after the terminal judgement. Without an award the SDK starts the same wait at that point (0xd033a2, 0xd0343b). A play-mode seek beyond all judge windows reconstructs the tail age with 60 Hz no-input samples and discards their scores and events. After the award decision and any award clip the normal end path waits 2000 ms, then chooses `A_game_success` or `A_game_failed` on the gauge (0xd03393–0xd0348d). The decision precedes the grouped bonus (0xd03687). The result transition checks the updated gauge again for `A_result_success` or `A_result_failed` (0xd02525–0xd02563). The forced-end branch at 0xd033d1 requests failure separately. The ordinary FAILED cast fades in by key 15 and reaches y=70 at key 10. The shutter in `L_playing_TrackSkip` is separate from both the grade banner and skill death.

**Measured (four official recordings, 30 fps, so about 2 frames of uncertainty)**
- The 60 Hz solo model starts GameSetup at −247 (−487 with an opening skill group), `A_in` at −227, and `A_out` at −129. The 98-frame interval uses ANIM.86 = 68 plus 500 ms (0xd023bc). After the 125-frame out clip, the first combo pose is measured around −3. Audio startup is asynchronous (0xdd4270). The field stays at chart time 0 until the song starts.
- The end banner starts 1-5 frames after the last judgement (2 used). The name plate stays above its dimmer.
- An ALL JUSTICE CRITICAL run shows the ALL JUSTICE banner; no separate banner appears.
- Cast flag `0x10000`: the parent's scale moves the cast but does not resize it.
- The frame is not chosen by stage: two recordings on stage 000011 show different frames.
- The combo digit bounce spans 12 frames, peaks at frame 6 and is symmetric.

**Inferred**
- Illumination is added to the first texture before the second texture multiplies it. Including it lowers the ring colour error in all three frames checked.
- Image property 76 = 4 turns the first texture upside down. This rests only on ring colours in one recording: it fits the large ring but not the small one.
- Sampling the counter curves with the AFNC Hermite evaluator yields smoothstep on each six-frame interval.
- FULL COMBO uses the same start delay as ALL JUSTICE; no recording shows it.

### 6.7 Asset Pack Catalog & Original Audio
- Asset packs live in the git-ignored `apps/studio/public/game-assets/`. Release builds may include the official game assets needed for gameplay.
- `catalog` holds the full merged SDHD 2.50.00 content: **1,792 songs** (`charts/index.json` + all `.c2s` + 256 px jackets), **125 stages** (metadata + thumbnails), **2,456 characters** (3,285 image sets: icon 128, bust 512, default art 384), **825 avatar accessories** (icon + native-size texture), **872 nameplates** (576×228), **8,303 trophies** (text/rarity + 4 base plates + custom DDS), **65 system voices** (icon + cue).
- `skills.json` holds all **26** `Skill.xml` definitions and `gauges.json` the 3 `Gauge.xml` sets.
- The section 4 Clear Gauge / Skill algorithm was verified against the `ScoreGaugeNumTableRecord` / `NotesJudgeResultTableRecord` / `NotesSkillTypeTableRecord` tables, `Gauge.xml` thresholds, all **6,000** `infoTxtFile` grade lines of the 12 MATE skills against the `growthExLv` formula, and 17 `chusanApp.exe` routine/table byte anchors (`0xbb3460` growth, `0xbb0750` threshold wrapper, `0xbb9530` slot gain, `0xbb8850` base gain, `0xbb8920` Guilty damage, `0xbb5d20` gaugeAssist evaluator, `0xbb51e0` SkillPlaying update, `0xbb58d0` damageGuard, `0xbb5b90` deathPenalty, `0xbb7660` setup, `0xbb9200` isClear, `0xbb0a40` stock boxes, `0x1c269d4` note-type weight table).
- `audio` holds decoded original audio:
  - Gameplay, result, and skill slots in `audio/se-manifest.json` reference rendered FLAC samples or decoder fallbacks. Tap timbres A–J have three grade samples each. The SE map does not export entry or result BGM.
  - The bundled voice manifest lists 64 packs with lines 0001, 0002 and 0036. Their files have MP3 payloads.
  - Per-song BGM is optional at `charts/<musicId>/bgm.audio.json`.
- Fetch `*.audio.json` and `scene.mesh.json` as binary data. Inspect the header before renaming audio. The extension does not identify the codec.
- During negative chart time the native READY and optional skill animations own the opening. The fallback opening uses a skill or transition sound. The selected system voice supplies the achievement lines. Its preview is separate.

### 6.8 Sound Effects

Method: the original song is aligned to official movies 005001-005004 and subtracted; CRI cues rendered from `chu.acb`/`chu.acf` are correlated with the residual. The movies carry the headphone bus.

**Verified in the movies** (frames at 60 fps, relative to nominal note time; relative offsets are exact to about 1 frame)

| Event | Cue | Offset |
| --- | --- | --- |
| Guide tone: Tap, ExTap, Hold/Slide head and end, Air, Air Action; once per moment, no downbeat variant | `se_touch_answer` | -1 |
| Tap and Hold/Slide head | `se_touch_tap_jcritical_action` (timbre layer); chord = one sound | 0 (jitter up to 1 frame) |
| ExTap and EX heads | tap cue + `se_touch_chara_laser` | with the tap |
| Hold / Slide body | `se_touch_hold_loop` / `se_touch_slide_loop` (same wave), 500 ms release; every long note has its own voice: in the movies a single start gives one matched-filter peak, a simultaneous pair two equal ones about 10 ms apart | from head |
| Hold / Slide end | `se_touch_hold_jcritical` / `se_touch_slide_jcritical` | -2 |
| Air up | `se_air_cut_up` | 0 |
| Air that starts an AirHold | `se_air_hold_in` instead of air up, then `se_air_hold_loop` (350 ms release) | 0 |
| Air Action at AirHold end | `se_air_hold_beat` | 0 |
| Count-in on the beats of bar 0 | `se_count` | first about +1.5, others -1 |
| All Justice | `vo_system_003` (system voice line 0002) | about +2.5 after the final tick |

- In the no-input ULTIMA recordings of 2999 and 3078, guide tones were detected at all 164 and 338 isolated guide times, respectively. Visible Slide relays also carry guides. The measured guide delay averaged 11 ms after the note with one frame of spread.
- After song subtraction, the matched-filter peak RMS at 164 and 229 isolated ground-head timeouts was 0.50 and 1.13 dB below local random controls. Only 2999 has mines. At 95 isolated mine centres the default Tap template was 0.83 dB above controls, with no convincing detection across A..J. The guide controls were 28.82 and 29.28 dB above baseline.
- Both cues share `VolumeOptions_Tap` (category 14), independent of `VolumeOptions_Guide` (13). The recordings are consistent with muted Tap audio. Keep the executable's grade-4 Tap request for a safe mine and the miss request for an expired ground head. Their gain with Tap enabled remains unverified in these recordings.
- Interior keep ticks have no regular hit cue. The measured headphone mix shows no lane panning or chord level normalization.
- Amplitude relative to the song at option step 5 (peak-based gains of the rendered cues): guide .91, tap A .80, laser .53, Hold/Slide end .75, air up .65, AirHold in .54, AirHold beat .44, hold loop .34, AirHold loop .53, count .45. These are the plain chu.acb/chu.acf table products with no fitted factor.
- After drift correction the four official movies give the same ratios: guide .92, tap .79, laser .53, air up .65, AirHold in .53, AirHold beat .44 (within 2 % of the tables). Larger residuals of unknown origin remain for the hold loop (-5 %), count (-6 %), AirHold loop (-9 %, wide spread) and Hold/Slide end (+12 %); the table values are kept.
- The All Justice voice measures 1.00 against 1.71 from the tables. The measured level is used and the cause is unknown. SE fall to .90-.92 while the voice plays, matching ReactTable[2].

**Verified in game data**

- In SDHD 2.50 the dispatch at `0xc3f970` indexes a type table at `0x1914dd0`, channels at `0x1c1e8a0` and cue records at `0x1c1e948`. Resolve the record through `SoundCue0TableRecord` before looking up the ACB CueId.
- Tap and ExTap use `se_touch_tap_{jcritical,critical,attack,miss}`. The three successful Tap parents issue actions for a timbre cue and CueId 57. The renderer approximates these with one timbre sample. Ex accents use a separate effect lookup.
- Hold and Slide heads with over six frames remaining start a compound action for their loop and any successful Tap. A missed head can request both a low loop and the miss sound. The loop switches between 1 and 0.1 using the current gap (0xc3d9b4, 0xc3854a). The tick still uses the peak gap (§4). Grade zero suppresses regular tail sounds. Slide joints use the Slide tail family.
- Flick has a Tap on contact and a slash cue on completion. The automatic path issues both together. Air direction selects up/down, AirHold starts with hold-in on success, actions use hold-beat and Air Ladder uses cut-break. Air Ladder also registers guide events.
- Mine failure uses `se_touch_nontap_miss` (CueId 303). The grade-zero Tap miss (CueId 61) applies to ordinary missed ground heads. For success `0xc4382f` dispatches type 0, grade 4. Additional judgement sound modes Miss, Attack and Justice use `se_skill_action_danger` through SkillVolume, independent of TapVolume. The arcade default follows skill rules. MuniPlay's OFF and ALL are application modes.
- Guide bit flags at `0xb41000` merge due entries per type. The ACF defines shared limits of one for the two higher Tap action grades, for successful Hold/Slide critical tails and for Hold/Slide attack tails in separate categories. Each eligible long head requests its own channel even at the same timestamp (0xc3a334, 0xc3a3a4, 0xc34e20, 0xc47aa2). Channels 27–32 and 33–38 recycle the oldest registration in each set (0xa9bc60, 0xa9bb60). CueIds 47, 48 and 85 each retain four owners independently. Command 79 mode 0 replaces the oldest entry (0x137b32d). The simulation tracks owners in request order. Exact overlap of releases in the mixer remains unverified.
- Guide, Tap, ExTap, Slide/Hold, Air, Flick and Skill Action use steps 0–10 with default 5. The input curve is `[0,.1,.15,.2,.25,.3,.35,.4,.5,.6,.7]`. At inputs .3 and .4 the Tap graph has .996 and 1.199. The others have 1 and 1.2. Intermediate steps assume linear interpolation.
- `JudgeTiming.ini` specifies answer −1, autoplay −0.5 and keep SE −2 frames. Answer follows the play clock (0xb410c3). Tail sounds compare play minus SEOFFSET against end plus B (0xc38091, 0xc382aa). Automatic Tap uses B plus AUTOPLAY (0xc3f11d). AIR waits for its centre (0xc3ef94).
- System voice records 3 and 4 select lines 0001 and 0002 for Full Combo and All Justice. PlayFinish dispatches them after the achievement animation starts (`0xd06beb`, `0xd06c09`). The player approximates state transitions with a 50 ms delay.

**Implementation approximations**

The mix uses the unity-send Phone_1pass path at full headphone level (chu.acf BusTable[4], gain 0.5), table cue levels, a measured voice level, approximate filters and procedural fallbacks. The application does not emulate the full CRI mixer or result screen.
- A successful TAP or short head also starts cue 57 (ActionTracks 0-5 of 50/59/60), the hold body's waveform for 550 ms under the hold volume. Long heads start 47/48 instead. The movies confirm it at a third of the loop level (.016-.024 against .07, random positions 0).
- AIR HOLD / AIR SLIDE loops keep running until the last keep or action resolves; their volume is 1 while the current gap is within the first keep limit (12 frames) and 0 beyond it (`0xc46476`, `0xc4a4cb`, `0xc46718`).
- System voices are limited to one and lower the sound effects to 90% over 50 ms (chu.acf ReactTable 2). The song is not lowered.
- Count sounds: quarter notes of 96 ticks before `CLK_DEF`, merged with the explicit `CLK` entries; no `CLK_DEF` means none (`0x11ef69e`, `0x11f0940`, `0x11fc15e`).
- Loops of one kind started within 30 ms take the next of four tracks, delayed by 0, 10, 20 or 30 ms (+-1 ms) (`0x13799c3`, `0x1359455`).

### 6.9 Reference Footage
- The official movies `movie005001..005004` show BASIC autoplay at speed 1.00 of music 2494, 2823, 2821 and 2901. The game picture is the top-left 90% of each frame. They are the reference for the statements marked as footage or measured above.

---

## 7. Chart Revision Analysis

Notation uses media milliseconds rounded to the nearest 0.1 ms, below a
judgement frame and coarse enough to absorb typical float32 storage noise.
Rounding is a fixed grid, so even a smaller difference can cross a bin edge.
Author metadata, record IDs and source resolution are omitted. Field
fingerprints describe multisets, and the total fingerprint preserves field
association. Fingerprints are diagnostic and should be checked against the
canonical data before deduplication.

A revision is `gameplay` when effective targets, input windows, keep
checkpoints and consumption order, combo or gauge accounting, or music
alignment change. SDHD 2.50 sends keep checkpoints through
`0x11f1da0`, `0x11f30d0`, `0x11f36f4`, and the disabled entries are
consumed at `0xc325f9`, `0xc4e1fa`, `0xc46548`, and `0xc4a771`.
Compare each owner's enabled and disabled schedule. Compare CUT only on
intersecting input windows (`0x11f0e85…0x11f0f7e`). Keep the effective
binary32 frame for judgement (`0xc41400`). Unequal effective BPM event
tables are conservatively gameplay when a changed event can reach any note
head or body. Equal event positions and binary32 values compare equally.
Keep equivalence across the 1.06/1.10 timing change remains unverified.

A revision is `none` for ignored fields or identical decoded behavior. Header text
(`VERSION`, `MUSIC`, `SEQUENCEID`, `DIFFICULT`, `LEVEL`, `CREATOR`) has no
reader in body parsing, checkpoint generation, windows, flow or scoring in
the eight programs examined from 1.01 to 2.50 (fields written from
`0x11fc440`, copied by `0x11e8b40`), and the difficulty preset comes from
the external slot (`0xb4355a`). The search covered the chart code, not
indirect reads elsewhere.

C2S FLK ignores p5 (`0x11fca79`), a joined EX slide keeps its original
head direction (`0x11fd681…0x11fd6ae`), and omitted slide tail widths
inherit the head width (`0x11e64b7`). Compare decoded heights
(`0x11fda9b`, `0x11fce60`) and ladder colors (`0x1203d60`) before
assigning visual changes. If unknown ALD colors would affect the parser's
chain key, the archive comparison decodes them before parsing.

A revision is `visual` for verified display and guide-cue changes with
equivalent judgement. Timing-grid edits use the effective event table
(`0x11eeaf0`, `0x11ef100`), independently of the navigation grid.
Heading or geometry changes whose contact equivalence has only been shown
at offset zero are `gameplay` (`0xb3e884`, `0xc321c0`). Changes to
HOLD entrance flow are conservative (`0xb428c0`, `0x11f9950`).
Same-frame dispatch reorder is conservative (`0xb44580`). Distinct
dispatch frames can retain the same order when source rows move.

`classifyChartDiff` compares the parsed `ChartData`. Callers can supply
source evidence in its third argument. The archive script passes changes
to unsupported records, missing BPM (`0x11f46db`), records discarded
because no AIR-family parent was attached, and unresolved legacy parent
changes. It observes discarded records during parsing without adding them
to `ChartData`.
HHD and HHX are unsupported even though they enter the original keep
count branch (`0x11fd3d9`, `0x11f6a78[13]`). For unchanged effective
legacy streams, omitting an unread TargetNote yields the same first
eligible tail. AIR uses `0xef5625` in 1.25, `0xf70975` in 1.30, and
`0xfa2888` in 1.35. AHD uses `0xf70b3a` in 1.30 and `0xfa2a0d` in
1.35. No parent equivalence is inferred for unresolved mixed streams.

The diff pairs identical heads first, then searches a bounded neighborhood
for edits. Repeated long-note heads use body lengths and paths when
voting for offsets. A shift must explain onsets better than leaving them
stationary. Matches left in place are retained, and mixed stationary
and shifted edits are segmented. Shifted flow intervals can be paired
by their translated endpoints and timeline before comparing rates.
Navigation regions join starts separated by at most 500 ms on the after
clock and include individual note tails for display. Each region lists its note edits and shifts
and gives the same place on the older clock.

The archive comparison command accepts an optional `--pairs` JSONL input.
Each input row gives `music_id`, `difficulty`, `before_sha` and `after_sha`.
In this mode it uses the supplied difficulty and row order. A full archive
scan uses the original filename slot, including early WE files in slot 04.
Output rows include those four fields, `category`, the two total notation
fingerprints, and a `summary` with `counts` and `reasons`. Footer combo
deltas are reported separately from the comparison of parsed judgement.
