import {
  DEFAULT_PLAY_OPTIONS,
  FIELD_COLOR_TINTS,
  FIELD_WALL_Z_TABLE,
  JUDGE_POS_Z_OFFSETS,
  JUDGE_TIMING_PRESETS,
  type JudgeAppendSeMode,
  type JudgePresetName,
  MS_PER_FRAME,
  PLAY_OPTION_SPEED_TABLE,
  SE_VOLUME_CURVE,
  SPACE,
  type SpeedOption,
  type TrackSkipMode,
  resolveSpeedValue,
} from '@muniplay/core';
import { type FieldInfoMode, SE_PRESETS, type SePresetId } from '@muniplay/player';
import { STAGE_PALETTES } from '@muniplay/renderer';
import {
  type JudgeTierDetail,
  type StudioState,
  type StudioStore,
  noteThicknessStepToMultiplier,
} from '../store.js';
import {
  type SegmentedControl,
  type SelectControl,
  type SliderControl,
  type SwitchControl,
  createButton,
  createSection,
  createSegmented,
  createSelect,
  createSlider,
  createSwitch,
} from '../ui/primitives.js';

export interface OptionsPanelCallbacks {
  onPreviewSe: (preset: SePresetId) => void;
}

function speedToTableIndex(speed: SpeedOption): number {
  if (speed === 'SONIC') return PLAY_OPTION_SPEED_TABLE.length - 1;
  for (let i = 0; i < PLAY_OPTION_SPEED_TABLE.length; i++) {
    if (PLAY_OPTION_SPEED_TABLE[i].display === speed) return i;
  }
  return 20; // 6.00
}

function rgbTupleCss(rgb: readonly [number, number, number]): string {
  return `rgb(${Math.round(rgb[0] * 255)}, ${Math.round(rgb[1] * 255)}, ${Math.round(rgb[2] * 255)})`;
}

const JUDGE_POS_LABELS = [
  { value: 0, label: '下 Low', title: 'World Z = -65.0' },
  { value: 1, label: '中 Mid', title: 'World Z = -105.0' },
  { value: 2, label: '上 High', title: 'World Z = -145.0' },
  { value: 3, label: '天 Sky', title: 'World Z = -165.0' },
] as const;

const TRACK_SKIP_OPTIONS: ReadonlyArray<{ value: TrackSkipMode; label: string }> = [
  { value: 'OFF', label: 'OFF' },
  { value: 'BORDER', label: 'Clear Border (70%)' },
  { value: 'S', label: 'Rank S (975,000)' },
  { value: 'S+', label: 'Rank S+ (990,000)' },
  { value: 'SS', label: 'Rank SS (1,000,000)' },
  { value: 'SS+', label: 'Rank SS+ (1,005,000)' },
  { value: 'SSS', label: 'Rank SSS (1,007,500)' },
  { value: 'SSS+', label: 'Rank SSS+ (1,009,000)' },
  { value: 'FC', label: 'Full Combo (FC)' },
  { value: 'AJ', label: 'All Justice (AJ)' },
  { value: 'AJC', label: 'All Justice Critical (AJC)' },
];

const JUDGE_PRESET_OPTIONS: ReadonlyArray<{ value: JudgePresetName; label: string }> = [
  { value: 'normal', label: 'Normal (Arcade Standard)' },
  { value: 'lv1', label: 'Lv.1 (Strict Tap 1.5f)' },
  { value: 'lv2', label: 'Lv.2 (Strict Tap 1.0f)' },
  { value: 'lv3', label: 'Lv.3 (Ultra Tap 0.5f)' },
  { value: 'air', label: 'Air (Strict Air)' },
  { value: 'lv2air', label: 'Lv.2 + Strict Air' },
];

const FIELD_INFO_OPTIONS: ReadonlyArray<{ value: FieldInfoMode; label: string }> = [
  { value: 'OFF', label: 'OFF' },
  { value: 'COMBO', label: 'Combo' },
  { value: 'SCORE', label: 'Score (+)' },
  { value: 'SCORE_MINUS', label: 'Score Minus (-)' },
  { value: 'BORDER_S', label: 'Border S (975k)' },
  { value: 'BORDER_S_PLUS', label: 'Border S+ (990k)' },
  { value: 'BORDER_SS', label: 'Border SS (1,000k)' },
  { value: 'BORDER_SS_PLUS', label: 'Border SS+ (1,005k)' },
  { value: 'BORDER_SSS', label: 'Border SSS (1,007.5k)' },
  { value: 'BORDER_SSS_PLUS', label: 'Border SSS+ (1,009k)' },
  { value: 'FAST_LATE', label: 'FAST / LATE Count' },
];

const JUDGE_APPEND_SE_OPTIONS: ReadonlyArray<{ value: JudgeAppendSeMode; label: string }> = [
  { value: 'OFF', label: 'OFF' },
  { value: 'MISS', label: 'MISS Only' },
  { value: 'ATTACK', label: 'ATTACK & Below' },
  { value: 'JUSTICE', label: 'JUSTICE & Below' },
  { value: 'ALL', label: 'All Non-JHV' },
];

const JUDGE_TIER_OPTIONS: ReadonlyArray<{ value: JudgeTierDetail; label: string }> = [
  { value: 'ALL', label: 'All' },
  { value: 'JUDGE', label: 'Judge' },
  { value: 'FASTLATE', label: 'F/L' },
  { value: 'OFF', label: 'OFF' },
];

export class OptionsPanel {
  readonly element: HTMLDivElement;

  private readonly speedSlider: SliderControl;
  private readonly speedSonicBtn: HTMLButtonElement;
  private readonly mirrorSwitch: SwitchControl;
  private readonly trackSkipSelect: SelectControl<TrackSkipMode>;

  private readonly offsetASlider: SliderControl;
  private readonly offsetBSlider: SliderControl;
  private readonly presetSelect: SelectControl<JudgePresetName>;
  private readonly windowTableBody: HTMLTableSectionElement;

  private readonly fieldWallSlider: SliderControl;
  private readonly fieldColorSlider: SliderControl;
  private readonly guideLineSeg: SegmentedControl<number>;
  private readonly thicknessSlider: SliderControl;
  private readonly paletteButtons: HTMLButtonElement[] = [];

  private readonly judgePosSeg: SegmentedControl<number>;
  private readonly judgePosTag: HTMLSpanElement | null;
  private readonly detailJcrSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailJusSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailAtkSeg: SegmentedControl<JudgeTierDetail>;
  private readonly showJhvSwitch: SwitchControl;
  private readonly fieldInfoSelect: SelectControl<FieldInfoMode>;

  private readonly bgmVolSlider: SliderControl;
  private readonly masterSeSlider: SliderControl;
  private readonly guideSeSlider: SliderControl;
  private readonly tapSeSlider: SliderControl;
  private readonly appendSeSelect: SelectControl<JudgeAppendSeMode>;
  private readonly sePresetSelect: SelectControl<SePresetId>;

  constructor(
    private readonly store: StudioStore,
    private readonly callbacks: OptionsPanelCallbacks,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'options';
    this.element.setAttribute('role', 'tabpanel');

    const s = store.getState();

    // =========================================================================
    // 1. Scroll & Gameplay
    // =========================================================================
    const scrollSec = createSection('Scroll & Gameplay', 'SPEED / MIRROR');

    this.speedSlider = createSlider({
      label: 'Note Speed',
      min: 0,
      max: PLAY_OPTION_SPEED_TABLE.length - 1,
      step: 1,
      value: speedToTableIndex(s.playOptions.speed),
      defaultValue: speedToTableIndex(DEFAULT_PLAY_OPTIONS.speed),
      testId: 'opt-speed',
      formatValue: (idx) => {
        const entry = PLAY_OPTION_SPEED_TABLE[Math.round(idx)] ?? PLAY_OPTION_SPEED_TABLE[20];
        return entry.label;
      },
      formatSub: (idx) => {
        const entry = PLAY_OPTION_SPEED_TABLE[Math.round(idx)] ?? PLAY_OPTION_SPEED_TABLE[20];
        const worldPerFrame = entry.value * SPACE.SCROLL_BASE_FACTOR;
        const worldPerSec = worldPerFrame * 60;
        return `${worldPerSec.toFixed(0)} u/s (${worldPerFrame.toFixed(1)} u/f)`;
      },
      onChange: (idx) => {
        const entry = PLAY_OPTION_SPEED_TABLE[Math.round(idx)];
        if (entry) {
          this.store.setPlayOptions({ speed: entry.display });
        }
      },
    });

    const speedQuickRow = document.createElement('div');
    speedQuickRow.className = 'ctrl-row';
    const quickLbl = document.createElement('span');
    quickLbl.className = 'ctrl-desc';
    quickLbl.textContent = 'Quick presets (1.00..15.00 / 16..19 / SONIC)';
    const quickBtns = document.createElement('div');
    quickBtns.style.display = 'flex';
    quickBtns.style.gap = '4px';

    for (const preset of [6.0, 9.0, 12.0] as const) {
      quickBtns.appendChild(
        createButton({
          label: preset.toFixed(0),
          variant: 'ghost',
          onClick: () => this.store.setPlayOptions({ speed: preset }),
        }),
      );
    }
    this.speedSonicBtn = createButton({
      label: 'SONIC',
      variant: 'ghost',
      testId: 'opt-speed-sonic',
      onClick: () => this.store.setPlayOptions({ speed: 'SONIC' }),
    });
    quickBtns.appendChild(this.speedSonicBtn);
    speedQuickRow.appendChild(quickLbl);
    speedQuickRow.appendChild(quickBtns);

    this.mirrorSwitch = createSwitch({
      label: 'Mirror Field',
      description: 'Lossless horizontal involution (16 - lane - width)',
      checked: s.playOptions.mirror,
      testId: 'opt-mirror',
      onChange: (mirror) => this.store.setPlayOptions({ mirror }),
    });

    this.trackSkipSelect = createSelect<TrackSkipMode>({
      label: 'Track Skip',
      description: 'Triggers when ceiling score cannot reach target',
      options: TRACK_SKIP_OPTIONS,
      value: s.playOptions.trackSkip,
      testId: 'opt-track-skip',
      onChange: (trackSkip) => this.store.setPlayOptions({ trackSkip }),
    });

    scrollSec.section.appendChild(this.speedSlider.element);
    scrollSec.section.appendChild(speedQuickRow);
    scrollSec.section.appendChild(this.mirrorSwitch.element);
    scrollSec.section.appendChild(this.trackSkipSelect.element);
    this.element.appendChild(scrollSec.section);

    // =========================================================================
    // 2. Timing Offsets & Judge Windows
    // =========================================================================
    const timingSec = createSection('Timing & Judge Preset', 'FRAMES / MS');

    this.offsetASlider = createSlider({
      label: 'Offset A (Visual)',
      min: -2.0,
      max: 2.0,
      step: 0.1,
      value: s.playOptions.offsetA,
      defaultValue: 0.0,
      testId: 'opt-offset-a',
      formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}f`,
      formatSub: (v) => `${v >= 0 ? '+' : ''}${(v * MS_PER_FRAME).toFixed(1)} ms`,
      onChange: (offsetA) => this.store.setPlayOptions({ offsetA }),
    });

    this.offsetBSlider = createSlider({
      label: 'Offset B (Judgement)',
      min: -2.0,
      max: 2.0,
      step: 0.1,
      value: s.playOptions.offsetB,
      defaultValue: 0.0,
      testId: 'opt-offset-b',
      formatValue: (v) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}f`,
      formatSub: (v) => `${v >= 0 ? '+' : ''}${(v * MS_PER_FRAME).toFixed(1)} ms`,
      onChange: (offsetB) => this.store.setPlayOptions({ offsetB }),
    });

    this.presetSelect = createSelect<JudgePresetName>({
      label: 'Judge Preset',
      options: JUDGE_PRESET_OPTIONS,
      value: s.playOptions.judgePreset,
      testId: 'opt-judge-preset',
      onChange: (judgePreset) => this.store.setPlayOptions({ judgePreset }),
    });

    const table = document.createElement('table');
    table.className = 'window-table';
    table.innerHTML =
      '<thead><tr><th>Grade</th><th>Tap Hard</th><th>Tap Easy</th><th>Air Up</th></tr></thead>';
    this.windowTableBody = document.createElement('tbody');
    table.appendChild(this.windowTableBody);

    timingSec.section.appendChild(this.offsetASlider.element);
    timingSec.section.appendChild(this.offsetBSlider.element);
    timingSec.section.appendChild(this.presetSelect.element);
    timingSec.section.appendChild(table);
    this.element.appendChild(timingSec.section);

    // =========================================================================
    // 3. Field Geometry & Stage Palette
    // =========================================================================
    const fieldSec = createSection('Field & Stage Visuals', 'WORLD Z');

    this.fieldWallSlider = createSlider({
      label: 'Field Wall (Lane Cover)',
      min: 0,
      max: 16,
      step: 1,
      value: s.playOptions.fieldWallLevel,
      defaultValue: 0,
      testId: 'opt-field-wall',
      formatValue: (v) => (Math.round(v) === 0 ? 'OFF (0)' : `Lv.${Math.round(v)}`),
      formatSub: (v) => {
        const z = FIELD_WALL_Z_TABLE[Math.round(v)] ?? FIELD_WALL_Z_TABLE[0];
        return `Z = ${z.toFixed(1)}`;
      },
      onChange: (fieldWallLevel) => this.store.setPlayOptions({ fieldWallLevel }),
    });

    this.fieldColorSlider = createSlider({
      label: 'Field Color (Deck Brightness)',
      min: -5,
      max: 0,
      step: 1,
      value: s.playOptions.fieldColorLevel,
      defaultValue: 0,
      testId: 'opt-field-color',
      formatValue: (v) => `${Math.round(v)}`,
      formatSub: (v) => {
        const tint = FIELD_COLOR_TINTS[Math.round(v)] ?? 1.0;
        return `${Math.round(tint * 100)}% tint`;
      },
      onChange: (fieldColorLevel) => this.store.setPlayOptions({ fieldColorLevel }),
    });

    const guideRow = document.createElement('div');
    guideRow.className = 'ctrl-row';
    const guideLbl = document.createElement('span');
    guideLbl.className = 'ctrl-label';
    guideLbl.textContent = 'Guide Line';
    this.guideLineSeg = createSegmented<number>({
      ariaLabel: 'Guide line division',
      value: s.playOptions.guideLineDivision,
      testId: 'opt-guide-line',
      options: [
        { value: 0, label: 'OFF', tone: 'accent' },
        { value: 2, label: '2', tone: 'accent' },
        { value: 4, label: '4', tone: 'accent' },
        { value: 8, label: '8', tone: 'accent' },
        { value: 16, label: '16', tone: 'accent' },
      ],
      onChange: (guideLineDivision) => this.store.setPlayOptions({ guideLineDivision }),
    });
    guideRow.appendChild(guideLbl);
    guideRow.appendChild(this.guideLineSeg.element);

    this.thicknessSlider = createSlider({
      label: 'Note Thickness',
      min: -10,
      max: 10,
      step: 1,
      value: s.noteThicknessStep,
      defaultValue: 0,
      testId: 'opt-note-thickness',
      formatValue: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}`,
      formatSub: (v) => `${noteThicknessStepToMultiplier(v).toFixed(2)}x`,
      onChange: (step) => this.store.setNoteThicknessStep(step),
    });

    const palLbl = document.createElement('span');
    palLbl.className = 'ctrl-label';
    palLbl.textContent = 'Stage Palette (10 Themes)';
    const palGrid = document.createElement('div');
    palGrid.className = 'palette-grid';
    palGrid.dataset.testid = 'opt-stage-palette';

    for (const pal of STAGE_PALETTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-swatch';
      btn.dataset.paletteId = String(pal.id);
      btn.title = `Stage ${pal.id}: ${pal.name}`;

      const chip = document.createElement('span');
      chip.className = 'palette-chip';
      chip.style.background = `linear-gradient(135deg, ${rgbTupleCss(pal.skyHorizon)}, ${rgbTupleCss(pal.skyGlow)})`;

      const name = document.createElement('span');
      name.className = 'palette-name';
      name.textContent = pal.name;

      btn.appendChild(chip);
      btn.appendChild(name);
      btn.addEventListener('click', () => this.store.setStagePalette(pal.id));
      this.paletteButtons.push(btn);
      palGrid.appendChild(btn);
    }

    fieldSec.section.appendChild(this.fieldWallSlider.element);
    fieldSec.section.appendChild(this.fieldColorSlider.element);
    fieldSec.section.appendChild(guideRow);
    fieldSec.section.appendChild(this.thicknessSlider.element);
    fieldSec.section.appendChild(palLbl);
    fieldSec.section.appendChild(palGrid);
    this.element.appendChild(fieldSec.section);

    // =========================================================================
    // 4. Judge Position, Judge Detail & Layer 14 Field Info
    // =========================================================================
    const hudSec = createSection('Judgement & Layer 14 Field Info', 'Z = -105');
    this.judgePosTag = hudSec.tagEl;

    const jpRow = document.createElement('div');
    jpRow.className = 'ctrl-row';
    const jpLbl = document.createElement('span');
    jpLbl.className = 'ctrl-label';
    jpLbl.textContent = 'Judge Pos';
    this.judgePosSeg = createSegmented<number>({
      ariaLabel: 'Judge position',
      value: s.playOptions.judgePosIndex,
      testId: 'opt-judge-pos',
      options: JUDGE_POS_LABELS.map((p) => ({
        value: p.value,
        label: p.label,
        title: p.title,
        tone: 'accent',
      })),
      onChange: (judgePosIndex) => this.store.setPlayOptions({ judgePosIndex }),
    });
    jpRow.appendChild(jpLbl);
    jpRow.appendChild(this.judgePosSeg.element);

    const detailLbl = document.createElement('span');
    detailLbl.className = 'ctrl-label';
    detailLbl.textContent = 'Judge Detail Matrix (JCR / JUS / ATK)';

    const detailGrid = document.createElement('div');
    detailGrid.className = 'judge-detail-grid';

    const jcrLbl = document.createElement('span');
    jcrLbl.className = 'judge-detail-row-label';
    jcrLbl.textContent = 'JCR';
    this.detailJcrSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JCR judge detail',
      value: s.judgeDetail.jcr,
      testId: 'opt-judge-detail-jcr',
      options: JUDGE_TIER_OPTIONS.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jcr) => this.store.setJudgeDetail({ jcr }),
    });

    const jusLbl = document.createElement('span');
    jusLbl.className = 'judge-detail-row-label';
    jusLbl.textContent = 'JUS';
    this.detailJusSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JUSTICE judge detail',
      value: s.judgeDetail.jus,
      testId: 'opt-judge-detail-jus',
      options: JUDGE_TIER_OPTIONS.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jus) => this.store.setJudgeDetail({ jus }),
    });

    const atkLbl = document.createElement('span');
    atkLbl.className = 'judge-detail-row-label';
    atkLbl.textContent = 'ATK';
    this.detailAtkSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'ATTACK judge detail',
      value: s.judgeDetail.atk,
      testId: 'opt-judge-detail-atk',
      options: JUDGE_TIER_OPTIONS.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (atk) => this.store.setJudgeDetail({ atk }),
    });

    detailGrid.appendChild(jcrLbl);
    detailGrid.appendChild(this.detailJcrSeg.element);
    detailGrid.appendChild(jusLbl);
    detailGrid.appendChild(this.detailJusSeg.element);
    detailGrid.appendChild(atkLbl);
    detailGrid.appendChild(this.detailAtkSeg.element);

    const jhvNote = document.createElement('div');
    jhvNote.className = 'callout-note';
    jhvNote.innerHTML =
      '<strong>JHV (±1.0f) Rule:</strong> Justice Heaven unconditionally suppresses FAST/LATE indicators, matching cabinet SDHD behavior.';

    this.showJhvSwitch = createSwitch({
      label: 'Distinguish Justice Heaven (JHV)',
      description: 'Highlight ±1.0f JHV separately from ±2.0f JCR',
      checked: s.playOptions.showJusticeHeaven,
      testId: 'opt-show-jhv',
      onChange: (showJusticeHeaven) => this.store.setPlayOptions({ showJusticeHeaven }),
    });

    this.fieldInfoSelect = createSelect<FieldInfoMode>({
      label: 'Field Info (Layer 14)',
      description: 'On-track center watermark display',
      options: FIELD_INFO_OPTIONS,
      value: s.fieldInfoMode,
      testId: 'opt-field-info',
      onChange: (mode) => this.store.setFieldInfoMode(mode),
    });

    hudSec.section.appendChild(jpRow);
    hudSec.section.appendChild(detailLbl);
    hudSec.section.appendChild(detailGrid);
    hudSec.section.appendChild(jhvNote);
    hudSec.section.appendChild(this.showJhvSwitch.element);
    hudSec.section.appendChild(this.fieldInfoSelect.element);
    this.element.appendChild(hudSec.section);

    // =========================================================================
    // 5. Audio & SE Synthesizer
    // =========================================================================
    const audioSec = createSection('Audio & SE Synthesis', 'PRESETS A–J');

    this.bgmVolSlider = createSlider({
      label: 'BGM Volume',
      min: 0,
      max: 100,
      step: 5,
      value: Math.round(s.bgmVolume * 100),
      defaultValue: 85,
      testId: 'opt-bgm-vol',
      formatValue: (v) => `${Math.round(v)}%`,
      onChange: (v) => this.store.setBgmVolume(v / 100),
    });

    this.masterSeSlider = createSlider({
      label: 'Master SE Volume',
      min: 0,
      max: 100,
      step: 5,
      value: Math.round(s.masterSeVolume * 100),
      defaultValue: 90,
      testId: 'opt-se-master',
      formatValue: (v) => `${Math.round(v)}%`,
      onChange: (v) => this.store.setMasterSeVolume(v / 100),
    });

    this.guideSeSlider = createSlider({
      label: 'Guide / Answer SE',
      min: 0,
      max: 10,
      step: 1,
      value: s.playOptions.guideSeVolume,
      defaultValue: DEFAULT_PLAY_OPTIONS.guideSeVolume,
      testId: 'opt-guide-se',
      formatValue: (v) => `${Math.round(v)}`,
      formatSub: (v) => `${Math.round((SE_VOLUME_CURVE[Math.round(v)] ?? 0) * 100)}% gain`,
      onChange: (guideSeVolume) => this.store.setPlayOptions({ guideSeVolume }),
    });

    this.tapSeSlider = createSlider({
      label: 'Tap / Hit SE',
      min: 0,
      max: 10,
      step: 1,
      value: s.playOptions.tapSeVolume,
      defaultValue: DEFAULT_PLAY_OPTIONS.tapSeVolume,
      testId: 'opt-tap-se',
      formatValue: (v) => `${Math.round(v)}`,
      formatSub: (v) => `${Math.round((SE_VOLUME_CURVE[Math.round(v)] ?? 0) * 100)}% gain`,
      onChange: (tapSeVolume) => this.store.setPlayOptions({ tapSeVolume }),
    });

    this.appendSeSelect = createSelect<JudgeAppendSeMode>({
      label: 'Judge Append SE',
      options: JUDGE_APPEND_SE_OPTIONS,
      value: s.playOptions.judgeAppendSe,
      testId: 'opt-append-se',
      onChange: (judgeAppendSe) => this.store.setPlayOptions({ judgeAppendSe }),
    });

    const presetRow = document.createElement('div');
    presetRow.className = 'ctrl-row';
    this.sePresetSelect = createSelect<SePresetId>({
      label: 'SE Synth Preset',
      options: SE_PRESETS.map((p) => ({ value: p.id, label: `${p.id} · ${p.name}` })),
      value: s.sePreset,
      testId: 'opt-se-preset',
      onChange: (preset) => {
        this.store.setSePreset(preset);
        this.callbacks.onPreviewSe(preset);
      },
    });
    const previewBtn = createButton({
      label: 'Test',
      variant: 'ghost',
      onClick: () => this.callbacks.onPreviewSe(this.store.getState().sePreset),
    });
    this.sePresetSelect.element.appendChild(previewBtn);
    presetRow.appendChild(this.sePresetSelect.element);
    this.sePresetSelect.element.style.width = '100%';

    const resetRow = document.createElement('div');
    resetRow.style.display = 'flex';
    resetRow.style.justifyContent = 'flex-end';
    resetRow.appendChild(
      createButton({
        label: 'Reset All Options to Defaults',
        variant: 'ghost',
        testId: 'opt-reset-all',
        onClick: () => this.store.resetPlayOptions(),
      }),
    );

    audioSec.section.appendChild(this.bgmVolSlider.element);
    audioSec.section.appendChild(this.masterSeSlider.element);
    audioSec.section.appendChild(this.guideSeSlider.element);
    audioSec.section.appendChild(this.tapSeSlider.element);
    audioSec.section.appendChild(this.appendSeSelect.element);
    audioSec.section.appendChild(presetRow);
    this.element.appendChild(audioSec.section);
    this.element.appendChild(resetRow);

    this.syncState(s);
  }

  syncState(state: StudioState): void {
    const o = state.playOptions;
    this.speedSlider.setValue(speedToTableIndex(o.speed));
    this.speedSonicBtn.dataset.active = String(o.speed === 'SONIC');
    this.mirrorSwitch.setChecked(o.mirror);
    this.trackSkipSelect.setValue(o.trackSkip);

    this.offsetASlider.setValue(o.offsetA);
    this.offsetBSlider.setValue(o.offsetB);
    this.presetSelect.setValue(o.judgePreset);
    this.renderWindowTable(o.judgePreset);

    this.fieldWallSlider.setValue(o.fieldWallLevel);
    this.fieldColorSlider.setValue(o.fieldColorLevel);
    this.guideLineSeg.setValue(o.guideLineDivision);
    this.thicknessSlider.setValue(state.noteThicknessStep);
    for (const btn of this.paletteButtons) {
      btn.dataset.selected = String(Number(btn.dataset.paletteId) === state.stagePalette);
    }

    this.judgePosSeg.setValue(o.judgePosIndex);
    if (this.judgePosTag) {
      const worldZ = SPACE.Z_JUDGE + (JUDGE_POS_Z_OFFSETS[o.judgePosIndex] ?? 0);
      this.judgePosTag.textContent = `Z = ${worldZ.toFixed(0)}`;
    }

    this.detailJcrSeg.setValue(state.judgeDetail.jcr);
    this.detailJusSeg.setValue(state.judgeDetail.jus);
    this.detailAtkSeg.setValue(state.judgeDetail.atk);
    this.showJhvSwitch.setChecked(o.showJusticeHeaven);
    this.fieldInfoSelect.setValue(state.fieldInfoMode);

    this.bgmVolSlider.setValue(Math.round(state.bgmVolume * 100));
    this.masterSeSlider.setValue(Math.round(state.masterSeVolume * 100));
    this.guideSeSlider.setValue(o.guideSeVolume);
    this.tapSeSlider.setValue(o.tapSeVolume);
    this.appendSeSelect.setValue(o.judgeAppendSe);
    this.sePresetSelect.setValue(state.sePreset);

    // Reference resolveSpeedValue so speed readout stays synced with exact SDHD table
    void resolveSpeedValue(o.speed);
  }

  private renderWindowTable(presetName: JudgePresetName): void {
    const p = JUDGE_TIMING_PRESETS[presetName];
    const fmt = (f: number) => `±${f.toFixed(1)}f (${(f * MS_PER_FRAME).toFixed(0)}ms)`;
    const fmtAsym = (fast: number, late: number) =>
      `${fast.toFixed(0)}/+${late.toFixed(0)}f`;

    const rows: ReadonlyArray<[string, string, string, string]> = [
      ['JHV', fmt(p.TAP.HARD.LATE_JHV), fmt(p.TAP.EASY.LATE_JHV), fmtAsym(p.AIR.TAPUP.FAST_JHV, p.AIR.TAPUP.LATE_JHV)],
      ['JCR', fmt(p.TAP.HARD.LATE_JCR), fmt(p.TAP.EASY.LATE_JCR), fmtAsym(p.AIR.TAPUP.FAST_JCR, p.AIR.TAPUP.LATE_JCR)],
      ['JUS', fmt(p.TAP.HARD.LATE_JUS), fmt(p.TAP.EASY.LATE_JUS), fmtAsym(p.AIR.TAPUP.FAST_JUS, p.AIR.TAPUP.LATE_JUS)],
      ['ATK', fmt(p.TAP.HARD.LATE_ATK), fmt(p.TAP.EASY.LATE_ATK), fmtAsym(p.AIR.TAPUP.FAST_ATK, p.AIR.TAPUP.LATE_ATK)],
    ];

    this.windowTableBody.innerHTML = rows
      .map(
        ([grade, hard, easy, air]) =>
          `<tr><td>${grade}</td><td>${hard}</td><td>${easy}</td><td>${air}</td></tr>`,
      )
      .join('');
  }
}
