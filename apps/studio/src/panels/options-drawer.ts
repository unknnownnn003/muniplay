import {
  DEFAULT_PLAY_OPTIONS,
  findBuiltinSkill,
  JUDGE_TIMING_PRESETS,
  type JudgeAppendSeMode,
  type JudgePresetName,
  MS_PER_FRAME,
  PLAY_OPTION_SPEED_TABLE,
  type SpeedOption,
  type TrackSkipMode,
} from '@muniplay/core';
import {
  DEFAULT_JUDGE_RANGE_CONFIG,
  type FieldInfoMode,
  SE_PRESETS,
  type SePresetId,
} from '@muniplay/player';
import {
  type ArcadeHudFrameTheme,
  type FieldWallId,
  STAGE_PALETTES,
  DEFAULT_PLAYER_NAME,
  PLAYER_NAME_MAX_LENGTH,
} from '@muniplay/renderer';
import {
  JUDGE_RANGE_COPY, OFFICIAL_STAGE_OPTIONS, SETTINGS_PALETTE_ZH, SETTINGS_SE_ZH,
  type I18nKey, type StudioLocale, t,
} from '../i18n/index.js';
import { EMPTY_CATALOG, resolveCatalogProfile, type StudioCatalog } from '../catalog.js';
import {
  type JudgeTierDetail,
  type StudioState,
  type StudioStore,
  type StudioQuality,
  noteThicknessStepToMultiplier,
} from '../store.js';
import {
  type SegmentedControl,
  type SelectControl,
  type SliderControl,
  type SwitchControl,
  createButton,
  createSegmented,
  createSelect,
  createSlider,
  createSwitch,
  setButtonLabel,
} from '../ui/primitives.js';
import { JUDGE_RANGE_TYPES, fitJudgeRangeScaleLabels, renderJudgeRangeScales } from '../ui/judge-range-scale.js';
import { addSettingReset, createSettingsConfirmation, judgeRangeSearch, OptionsNavigation } from './options-navigation.js';
import { PerformancePanel, QUALITY_LABELS } from './performance-panel.js';

export interface OptionsPanelCallbacks {
  onPreviewSe: (preset: SePresetId) => void;
  onOpenInput?: (section: 'keyboard' | 'touch' | 'hardware') => void;
  onDiagnostics?: (enabled: boolean) => void;
}

type NoteSeKey = 'exTapSeVolume' | 'slideHoldSeVolume' | 'airSeVolume' | 'flickSeVolume' | 'skillSeVolume';
type NoteSeLabel =
  | 'optExTapSeLabel'
  | 'optSlideHoldSeLabel'
  | 'optAirSeLabel'
  | 'optFlickSeLabel'
  | 'optSkillSeLabel';

const NOTE_SE_OPTIONS: ReadonlyArray<{ key: NoteSeKey; label: NoteSeLabel; testId: string }> = [
  { key: 'exTapSeVolume', label: 'optExTapSeLabel', testId: 'opt-extap-se' },
  { key: 'slideHoldSeVolume', label: 'optSlideHoldSeLabel', testId: 'opt-slidehold-se' },
  { key: 'airSeVolume', label: 'optAirSeLabel', testId: 'opt-air-se' },
  { key: 'flickSeVolume', label: 'optFlickSeLabel', testId: 'opt-flick-se' },
  { key: 'skillSeVolume', label: 'optSkillSeLabel', testId: 'opt-skill-se' },
];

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

function createJudgeRangeControls(store: StudioStore) {
  const state = store.getState();
  const copy = JUDGE_RANGE_COPY[state.locale];
  const element = document.createElement('div');
  element.className = 'judge-range-controls';
  const toggle = createSwitch({
    label: copy.inPlay,
    checked: state.judgeRanges.enabled,
    onChange: enabled => store.setJudgeRanges({ enabled }),
    testId: 'opt-judge-ranges',
  });
  const details = document.createElement('div');
  const filters = document.createElement('div');
  filters.className = 'judge-range-filters';
  const types = JUDGE_RANGE_TYPES.map(key => {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.dataset.testid = `opt-judge-ranges-${key}`;
    input.addEventListener('change', () => store.setJudgeRanges({ [key]: input.checked }));
    const text = document.createElement('span');
    label.append(input, text);
    const item = document.createElement('div');
    item.className = 'setting-item';
    item.append(label);
    const reset = addSettingReset(item, label, () => store.setJudgeRanges({ [key]: DEFAULT_JUDGE_RANGE_CONFIG[key] }));
    filters.appendChild(item);
    return { key, input, text, reset };
  });
  const opacity = createSlider({
    label: copy.opacity,
    min: 0,
    max: 100,
    step: 5,
    value: Math.round(state.judgeRanges.opacity * 100),
    defaultValue: Math.round(DEFAULT_JUDGE_RANGE_CONFIG.opacity * 100),
    onChange: value => store.setJudgeRanges({ opacity: value / 100 }),
    formatValue: value => `${value}%`,
    testId: 'opt-judge-ranges-opacity',
  });
  const hint = document.createElement('p');
  hint.className = 'judge-range-hint';
  const scales = document.createElement('div');
  scales.className = 'judge-range-scales';
  const fitLabels = () => fitJudgeRangeScaleLabels(scales);
  if (typeof ResizeObserver !== 'undefined') new ResizeObserver(fitLabels).observe(scales);
  document.fonts?.ready.then(fitLabels);
  details.className = 'option-subgroup';
  const opacityRow = document.createElement('div');
  opacityRow.className = 'setting-item';
  opacityRow.append(opacity.element);
  const opacityReset = addSettingReset(opacityRow, opacity.element,
    () => store.setJudgeRanges({ opacity: DEFAULT_JUDGE_RANGE_CONFIG.opacity }));
  const toggleRow = document.createElement('div');
  toggleRow.className = 'setting-item';
  toggleRow.append(toggle.element);
  const toggleReset = addSettingReset(toggleRow, toggle.element,
    () => store.setJudgeRanges({ enabled: DEFAULT_JUDGE_RANGE_CONFIG.enabled }));
  details.append(filters, opacityRow, hint, scales);
  element.append(toggleRow, details);
  let locale: StudioLocale | undefined;
  let rendered: StudioState | undefined;
  return {
    element,
    sync(next: StudioState): void {
      if (locale !== next.locale) {
        locale = next.locale;
        const labels = JUDGE_RANGE_COPY[locale];
        toggle.setCopy(labels.inPlay);
        opacity.setLabel(labels.opacity, t(locale, 'sliderResetTitle'));
        hint.textContent = labels.hint;
        for (const { key, text, input } of types) {
          text.textContent = labels[key];
          input.setAttribute('aria-label', labels[key]);
        }
      }
      const config = next.judgeRanges;
      toggle.setChecked(config.enabled);
      details.hidden = !config.enabled;
      opacity.setValue(Math.round(config.opacity * 100));
      toggleReset.sync(locale, config.enabled !== DEFAULT_JUDGE_RANGE_CONFIG.enabled);
      opacityReset.sync(locale, config.opacity !== DEFAULT_JUDGE_RANGE_CONFIG.opacity);
      for (const { key, input, reset } of types) {
        input.checked = config[key];
        reset.sync(locale, config[key] !== DEFAULT_JUDGE_RANGE_CONFIG[key]);
      }
      if (config.enabled && (
        !rendered || rendered.locale !== locale || rendered.playOptions.judgePreset !== next.playOptions.judgePreset ||
        rendered.playOptions.offsetB !== next.playOptions.offsetB ||
        rendered.activeChart.difficulty !== next.activeChart.difficulty ||
        JUDGE_RANGE_TYPES.some(key => rendered?.judgeRanges[key] !== config[key])
      )) {
        renderJudgeRangeScales(scales, next.playOptions.judgePreset, next.activeChart.difficulty, config, locale,
          next.playOptions.offsetB);
        rendered = next;
      }
    },
  };
}

function getQualityOptions(locale: StudioLocale): ReadonlyArray<{ value: StudioQuality; label: string }> {
  return (Object.keys(QUALITY_LABELS) as StudioQuality[]).map(value => ({
    value, label: t(locale, QUALITY_LABELS[value]),
  }));
}

function getTrackSkipOptions(locale: StudioLocale): ReadonlyArray<{ value: TrackSkipMode; label: string }> {
  return [
    { value: 'OFF', label: t(locale, 'trackSkipOff') },
    { value: 'BEST', label: t(locale, 'trackSkipBest') },
    { value: 'BORDER', label: t(locale, 'trackSkipBorder') },
    { value: 'S', label: t(locale, 'trackSkipS') },
    { value: 'S+', label: t(locale, 'trackSkipSPlus') },
    { value: 'SS', label: t(locale, 'trackSkipSS') },
    { value: 'SS+', label: t(locale, 'trackSkipSSPlus') },
    { value: 'SSS', label: t(locale, 'trackSkipSSS') },
    { value: 'SSS+', label: t(locale, 'trackSkipSSSPlus') },
    { value: 'FC', label: t(locale, 'trackSkipFC') },
    { value: 'AJ', label: t(locale, 'trackSkipAJ') },
    { value: 'AJC', label: t(locale, 'trackSkipAJC') },
  ];
}

function getJudgePresetOptions(locale: StudioLocale): ReadonlyArray<{ value: JudgePresetName; label: string }> {
  return [
    { value: 'normal', label: t(locale, 'presetNormal') },
    { value: 'lv1', label: t(locale, 'presetLv1') },
    { value: 'lv2', label: t(locale, 'presetLv2') },
    { value: 'lv3', label: t(locale, 'presetLv3') },
    { value: 'air', label: t(locale, 'presetAir') },
    { value: 'lv2air', label: t(locale, 'presetLv2Air') },
  ];
}

function getFieldWallSkinOptions(locale: StudioLocale): ReadonlyArray<{ value: FieldWallId; label: string }> {
  return [
    { value: '0001', label: t(locale, 'fieldWallSkin0001') },
    { value: '0002', label: t(locale, 'fieldWallSkin0002') },
    { value: '0003', label: t(locale, 'fieldWallSkin0003') },
  ];
}

function getHudFrameThemeOptions(
  locale: StudioLocale,
): ReadonlyArray<{ value: ArcadeHudFrameTheme; label: string }> {
  return [
    { value: 'mate', label: t(locale, 'hudThemeMate') },
    { value: 'verse', label: t(locale, 'hudThemeVerse') },
    { value: 'sun', label: t(locale, 'hudThemeSun') },
  ];
}

function getFieldInfoOptions(locale: StudioLocale): ReadonlyArray<{ value: FieldInfoMode; label: string }> {
  return [
    { value: 'OFF', label: t(locale, 'fieldInfoOff') },
    { value: 'COMBO', label: t(locale, 'fieldInfoCombo') },
    { value: 'SCORE', label: t(locale, 'fieldInfoScore') },
    { value: 'SCORE_MINUS', label: t(locale, 'fieldInfoScoreMinus') },
    { value: 'BORDER_S', label: t(locale, 'fieldInfoBorderS') },
    { value: 'BORDER_S_PLUS', label: t(locale, 'fieldInfoBorderSPlus') },
    { value: 'BORDER_SS', label: t(locale, 'fieldInfoBorderSS') },
    { value: 'BORDER_SS_PLUS', label: t(locale, 'fieldInfoBorderSSPlus') },
    { value: 'BORDER_SSS', label: t(locale, 'fieldInfoBorderSSS') },
    { value: 'BORDER_SSS_PLUS', label: t(locale, 'fieldInfoBorderSSSPlus') },
    { value: 'BORDER_BEST', label: t(locale, 'fieldInfoBest') },
    { value: 'FAST_LATE', label: t(locale, 'fieldInfoFastLate') },
  ];
}

function getJudgeAppendSeOptions(
  locale: StudioLocale,
): ReadonlyArray<{ value: JudgeAppendSeMode; label: string }> {
  return [
    { value: 'SKILL', label: t(locale, 'appendSeSkill') },
    { value: 'OFF', label: t(locale, 'appendSeOff') },
    { value: 'MISS', label: t(locale, 'appendSeMiss') },
    { value: 'ATTACK', label: t(locale, 'appendSeAttack') },
    { value: 'JUSTICE', label: t(locale, 'appendSeJustice') },
    { value: 'ALL', label: t(locale, 'appendSeAll') },
  ];
}

function getJudgeTierOptions(
  locale: StudioLocale,
): ReadonlyArray<{ value: JudgeTierDetail; label: string }> {
  return [
    { value: 'JUDGE', label: t(locale, 'judgeTierJudge') },
    { value: 'ALL', label: t(locale, 'judgeTierAll') },
    { value: 'FASTLATE', label: t(locale, 'judgeTierFastLate') },
    { value: 'OFF', label: t(locale, 'judgeTierOff') },
  ];
}

function getSePresetOptions(locale: StudioLocale): ReadonlyArray<{ value: SePresetId; label: string }> {
  return SE_PRESETS.map(({ id, name }) => ({ value: id, label: locale === 'zh-CN' ? SETTINGS_SE_ZH[id] ?? name : name }));
}

function localizedOptions(
  locale: StudioLocale, title: I18nKey, options: ReadonlyArray<{ label: string }>, description?: I18nKey,
): string {
  return [t(locale, title), description && t(locale, description), ...options.map(option => option.label)].join(' ');
}

export class OptionsPanel {
  readonly element: HTMLDivElement;

  private locale: StudioLocale;

  private readonly navigation: OptionsNavigation;
  private readonly speedSlider: SliderControl;
  private readonly speedButtons = new Map<SpeedOption, HTMLButtonElement>();
  private readonly mirrorSwitch: SwitchControl;
  private readonly trackSkipSelect: SelectControl<TrackSkipMode>;

  private readonly offsetASlider: SliderControl;
  private readonly offsetBSlider: SliderControl;
  private readonly presetSelect: SelectControl<JudgePresetName>;
  private readonly windowTableHeadRow: HTMLTableRowElement;
  private readonly windowTableBody: HTMLTableSectionElement;
  private readonly judgeRangeControls: ReturnType<typeof createJudgeRangeControls>;

  // Arcade Visual Controls
  private readonly qualitySelect: SelectControl<StudioQuality>;
  private readonly qualityNotice = document.createElement('div');
  readonly performance: PerformancePanel;
  private readonly arcadeHudSwitch: SwitchControl;
  private readonly arcadeWingSwitch: SwitchControl;
  private readonly hudFrameThemeSelect: SelectControl<ArcadeHudFrameTheme>;
  private readonly officialStageSelect: SelectControl<string>;
  private readonly fieldWallSkinSelect: SelectControl<FieldWallId>;

  private readonly fieldWallSlider: SliderControl;
  private readonly fieldColorSlider: SliderControl;
  private readonly guideLbl: HTMLSpanElement;
  private readonly guideLineSeg: SegmentedControl<number>;
  private readonly thicknessSlider: SliderControl;
  private readonly palLbl: HTMLSpanElement;
  private readonly paletteButtons: HTMLButtonElement[] = [];

  private readonly jpLbl: HTMLSpanElement;
  private readonly judgePosSeg: SegmentedControl<number>;
  private readonly detailLbl: HTMLSpanElement;
  private readonly detailJcrSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailJusSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailAtkSeg: SegmentedControl<JudgeTierDetail>;
  private readonly showJhvSwitch: SwitchControl;
  private readonly fieldInfoSelect: SelectControl<FieldInfoMode>;

  private readonly bgmVolSlider: SliderControl;
  private readonly masterSeSlider: SliderControl;
  private readonly guideSeSlider: SliderControl;
  private readonly tapSeSlider: SliderControl;
  private readonly noteSeSliders: ReadonlyArray<{
    key: NoteSeKey;
    label: NoteSeLabel;
    slider: SliderControl;
  }>;
  private readonly appendSeSelect: SelectControl<JudgeAppendSeMode>;
  private readonly sePresetSelect: SelectControl<SePresetId>;
  private readonly previewSeBtn: HTMLButtonElement;
  private readonly resetAllBtn: HTMLButtonElement;
  private readonly resetConfirm = createSettingsConfirmation('opt-reset-confirm');
  private readonly noteSounds = document.createElement('details');
  private readonly noteSoundsTitle = document.createElement('summary');
  private readonly windowDetails = document.createElement('details');
  private readonly windowSummary = document.createElement('summary');
  private hasAssetPack = false;
  private renderedPreset: JudgePresetName | undefined;

  // Catalog-driven profile / skill / appearance controls (populated by setCatalog).
  private catalog: StudioCatalog = EMPTY_CATALOG;
  private readonly profileSection = document.createElement('div');
  private readonly skillSection = document.createElement('div');
  private profileControls: {
    playerName: HTMLInputElement;
    character: SelectControl<string>;
    characterImage: SelectControl<string>;
    imageCharacterId: string;
    skill: SelectControl<string>;
    skillGrade: SliderControl;
    skillDesc: HTMLDivElement;
    avatars: Map<number, SelectControl<string>>;
    nameplate: SelectControl<string>;
    title: SelectControl<string>;
    voice: SelectControl<string>;
  } | null = null;

  constructor(
    private readonly store: StudioStore,
    private readonly callbacks: OptionsPanelCallbacks,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel settings-panel';
    this.element.dataset.panel = 'options';
    this.element.setAttribute('role', 'tabpanel');

    const s = store.getState();
    this.locale = s.locale;

    this.navigation = new OptionsNavigation(this.element, s, target => {
      this.store.setDrawerTab('input');
      this.callbacks.onOpenInput?.(target);
    });

    this.speedSlider = createSlider({
      label: t(this.locale, 'optSpeedLabel'),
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
      onChange: (idx) => {
        const entry = PLAY_OPTION_SPEED_TABLE[Math.round(idx)];
        if (entry) {
          this.store.setPlayOptions({ speed: entry.display });
        }
      },
    });

    const quickBtns = document.createElement('div');
    quickBtns.className = 'speed-presets';
    for (const preset of [6, 9, 12, 'SONIC'] as const) {
      const button = createButton({
        label: String(preset),
        variant: 'ghost',
        testId: preset === 'SONIC' ? 'opt-speed-sonic' : undefined,
        onClick: () => this.store.setPlayOptions({ speed: preset }),
      });
      this.speedButtons.set(preset, button);
      quickBtns.append(button);
    }

    this.mirrorSwitch = createSwitch({
      label: t(this.locale, 'optMirrorLabel'),
      checked: s.playOptions.mirror,
      testId: 'opt-mirror',
      onChange: (mirror) => this.store.setPlayOptions({ mirror }),
    });

    this.trackSkipSelect = createSelect<TrackSkipMode>({
      label: t(this.locale, 'optTrackSkipLabel'),
      description: t(this.locale, 'optTrackSkipDesc'),
      options: getTrackSkipOptions(this.locale),
      value: s.playOptions.trackSkip,
      testId: 'opt-track-skip',
      onChange: (trackSkip) => this.store.setPlayOptions({ trackSkip }),
    });

    this.offsetASlider = createSlider({
      label: t(this.locale, 'optOffsetALabel'),
      description: t(this.locale, 'optOffsetADesc'),
      min: -2.0,
      max: 2.0,
      step: 0.1,
      value: s.playOptions.offsetA,
      defaultValue: 0.0,
      testId: 'opt-offset-a',
      formatValue: (v) => `${v >= 0 ? '+' : ''}${(v * MS_PER_FRAME).toFixed(1)} ms`,
      onChange: (offsetA) => this.store.setPlayOptions({ offsetA }),
    });

    this.offsetBSlider = createSlider({
      label: t(this.locale, 'optOffsetBLabel'),
      description: t(this.locale, 'optOffsetBDesc'),
      min: -2.0,
      max: 2.0,
      step: 0.1,
      value: s.playOptions.offsetB,
      defaultValue: 0.0,
      testId: 'opt-offset-b',
      formatValue: (v) => `${v >= 0 ? '+' : ''}${(v * MS_PER_FRAME).toFixed(1)} ms`,
      onChange: (offsetB) => this.store.setPlayOptions({ offsetB }),
    });

    this.presetSelect = createSelect<JudgePresetName>({
      label: t(this.locale, 'optJudgePresetLabel'),
      options: getJudgePresetOptions(this.locale),
      value: s.playOptions.judgePreset,
      testId: 'opt-judge-preset',
      onChange: (judgePreset) => this.store.setPlayOptions({ judgePreset }),
    });

    const table = document.createElement('table');
    table.className = 'window-table';
    const thead = document.createElement('thead');
    this.windowTableHeadRow = document.createElement('tr');
    thead.appendChild(this.windowTableHeadRow);
    table.appendChild(thead);
    this.windowTableBody = document.createElement('tbody');
    table.appendChild(this.windowTableBody);

    this.windowDetails.className = 'setting-details';
    this.windowDetails.append(this.windowSummary, table);
    this.judgeRangeControls = createJudgeRangeControls(this.store);

    this.qualitySelect = createSelect<StudioQuality>({
      label: t(this.locale, 'optQualityLabel'),
      description: t(this.locale, 'optQualityDesc'),
      options: getQualityOptions(this.locale),
      value: s.quality,
      testId: 'opt-quality',
      onChange: (value) => this.store.setQuality(value),
    });
    this.arcadeHudSwitch = createSwitch({
      label: t(this.locale, 'optArcadeHudLabel'),
      description: t(this.locale, 'optArcadeHudDesc'),
      checked: s.arcadeHudVisible,
      testId: 'opt-arcade-hud',
      onChange: (v) => this.store.setArcadeHudVisible(v),
    });

    this.arcadeWingSwitch = createSwitch({
      label: t(this.locale, 'optArcadeWingLabel'),
      checked: s.arcadeHudWingVisible,
      testId: 'opt-arcade-wing',
      onChange: (v) => this.store.setArcadeHudWingVisible(v),
    });

    this.hudFrameThemeSelect = createSelect<ArcadeHudFrameTheme>({
      label: t(this.locale, 'optHudFrameThemeLabel'),
      options: getHudFrameThemeOptions(this.locale),
      value: s.hudFrameTheme,
      testId: 'opt-hud-frame-theme',
      onChange: (theme) => this.store.setHudFrameTheme(theme),
    });

    this.officialStageSelect = createSelect<string>({
      label: t(this.locale, 'optOfficialStageLabel'),
      options: this.getStageOptions(),
      value: s.stageIdOverride,
      testId: 'opt-official-stage',
      onChange: (stageId) => this.store.setStageIdOverride(stageId),
    });

    this.fieldWallSlider = createSlider({
      label: t(this.locale, 'optFieldWallLabel'),
      min: 0,
      max: 16,
      step: 1,
      value: s.playOptions.fieldWallLevel,
      defaultValue: 0,
      testId: 'opt-field-wall',
      formatValue: (v) =>
        Math.round(v) === 0 ? t(this.locale, 'optFieldWallOff') : `Lv.${Math.round(v)}`,
      onChange: (fieldWallLevel) => this.store.setPlayOptions({ fieldWallLevel }),
    });

    this.fieldWallSkinSelect = createSelect<FieldWallId>({
      label: t(this.locale, 'optFieldWallSkinLabel'),
      options: getFieldWallSkinOptions(this.locale),
      value: s.fieldWallTheme,
      testId: 'opt-field-wall-skin',
      onChange: (wallId) => this.store.setFieldWallTheme(wallId),
    });

    this.fieldColorSlider = createSlider({
      label: t(this.locale, 'optFieldColorLabel'),
      min: -5,
      max: 0,
      step: 1,
      value: s.playOptions.fieldColorLevel,
      defaultValue: 0,
      testId: 'opt-field-color',
      formatValue: (v) => `${Math.round(v)}`,
      onChange: (fieldColorLevel) => this.store.setPlayOptions({ fieldColorLevel }),
    });

    const guideRow = document.createElement('div');
    guideRow.className = 'ctrl-row';
    this.guideLbl = document.createElement('span');
    this.guideLbl.className = 'ctrl-label';
    this.guideLbl.textContent = t(this.locale, 'optGuideLineLabel');
    this.guideLineSeg = createSegmented<number>({
      ariaLabel: t(this.locale, 'optGuideLineAria'),
      value: s.playOptions.guideLineDivision,
      testId: 'opt-guide-line',
      options: [
        { value: 0, label: t(this.locale, 'optGuideLineOff'), tone: 'accent' },
        { value: 2, label: '2', tone: 'accent' },
        { value: 4, label: '4', tone: 'accent' },
        { value: 8, label: '8', tone: 'accent' },
        { value: 16, label: '16', tone: 'accent' },
      ],
      onChange: (guideLineDivision) => this.store.setPlayOptions({ guideLineDivision }),
    });
    guideRow.appendChild(this.guideLbl);
    guideRow.appendChild(this.guideLineSeg.element);

    this.thicknessSlider = createSlider({
      label: t(this.locale, 'optNoteThicknessLabel'),
      min: -10,
      max: 10,
      step: 1,
      value: s.noteThicknessStep,
      defaultValue: 0,
      testId: 'opt-note-thickness',
      formatValue: (v) => `${noteThicknessStepToMultiplier(v).toFixed(2)}x`,
      onChange: (step) => this.store.setNoteThicknessStep(step),
    });

    this.palLbl = document.createElement('span');
    this.palLbl.className = 'ctrl-label';
    this.palLbl.textContent = t(this.locale, 'optStagePaletteLabel');
    const palGrid = document.createElement('div');
    palGrid.className = 'palette-grid';
    palGrid.dataset.testid = 'opt-stage-palette';

    for (const pal of STAGE_PALETTES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-swatch';
      btn.dataset.paletteId = String(pal.id);

      const chip = document.createElement('span');
      chip.className = 'palette-chip';
      chip.style.backgroundColor = rgbTupleCss(pal.railTrim);

      const name = document.createElement('span');
      name.className = 'palette-name';

      btn.appendChild(chip);
      btn.appendChild(name);
      btn.addEventListener('click', () => this.store.setStagePalette(pal.id));
      this.paletteButtons.push(btn);
      palGrid.appendChild(btn);
    }

    this.qualityNotice.className = 'ctrl-desc';
    this.qualityNotice.dataset.testid = 'quality-pending';
    this.qualityNotice.setAttribute('role', 'status');
    this.qualityNotice.hidden = true;
    this.performance = new PerformancePanel(this.locale, {
      debugOverlay: s.debugOverlay,
      onDebugOverlay: enabled => this.store.setDebugOverlay(enabled),
      onGpuTiming: enabled => {
        this.callbacks.onDiagnostics?.(enabled);
        this.navigation.sync(this.store.getState());
      },
    });
    const jpRow = document.createElement('div');
    jpRow.className = 'ctrl-row';
    this.jpLbl = document.createElement('span');
    this.jpLbl.className = 'ctrl-label';
    this.jpLbl.textContent = t(this.locale, 'optJudgePosLabel');
    this.judgePosSeg = createSegmented<number>({
      ariaLabel: t(this.locale, 'optJudgePosAria'),
      value: s.playOptions.judgePosIndex,
      testId: 'opt-judge-pos',
      options: [
        { value: 0, label: t(this.locale, 'judgePos0'), tone: 'accent' },
        { value: 1, label: t(this.locale, 'judgePos1'), tone: 'accent' },
        { value: 2, label: t(this.locale, 'judgePos2'), tone: 'accent' },
        { value: 3, label: t(this.locale, 'judgePos3'), tone: 'accent' },
      ],
      onChange: (judgePosIndex) => this.store.setPlayOptions({ judgePosIndex }),
    });
    jpRow.appendChild(this.jpLbl);
    jpRow.appendChild(this.judgePosSeg.element);

    this.detailLbl = document.createElement('span');
    this.detailLbl.className = 'ctrl-label';
    this.detailLbl.textContent = t(this.locale, 'optJudgeDetailLabel');

    const detailGrid = document.createElement('div');
    detailGrid.className = 'option-subgroup';
    const tierOpts = getJudgeTierOptions(this.locale);

    const jcrLbl = document.createElement('span');
    jcrLbl.className = 'judge-detail-row-label';
    jcrLbl.textContent = 'JC';
    this.detailJcrSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JC',
      value: s.judgeDetail.jcr,
      testId: 'opt-judge-detail-jcr',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jcr) => this.store.setJudgeDetail({ jcr }),
    });

    const jusLbl = document.createElement('span');
    jusLbl.className = 'judge-detail-row-label';
    jusLbl.textContent = 'JUSTICE';
    this.detailJusSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JUSTICE',
      value: s.judgeDetail.jus,
      testId: 'opt-judge-detail-jus',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jus) => this.store.setJudgeDetail({ jus }),
    });

    const atkLbl = document.createElement('span');
    atkLbl.className = 'judge-detail-row-label';
    atkLbl.textContent = 'ATTACK';
    this.detailAtkSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'ATTACK',
      value: s.judgeDetail.atk,
      testId: 'opt-judge-detail-atk',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (atk) => this.store.setJudgeDetail({ atk }),
    });

    const detailRows = [
      { key: 'jcr', label: jcrLbl, control: this.detailJcrSeg },
      { key: 'jus', label: jusLbl, control: this.detailJusSeg },
      { key: 'atk', label: atkLbl, control: this.detailAtkSeg },
    ] as const;

    this.showJhvSwitch = createSwitch({
      label: t(this.locale, 'optShowJhvLabel'),
      description: t(this.locale, 'optShowJhvDesc'),
      checked: s.playOptions.showJusticeHeaven,
      testId: 'opt-show-jhv',
      onChange: (showJusticeHeaven) => this.store.setPlayOptions({ showJusticeHeaven }),
    });

    this.fieldInfoSelect = createSelect<FieldInfoMode>({
      label: t(this.locale, 'optFieldInfoLabel'),
      description: t(this.locale, 'optFieldInfoDesc'),
      options: getFieldInfoOptions(this.locale),
      value: s.fieldInfoMode,
      testId: 'opt-field-info',
      onChange: (mode) => this.store.setFieldInfoMode(mode),
    });

    this.bgmVolSlider = createSlider({
      label: t(this.locale, 'optBgmVolLabel'),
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
      label: t(this.locale, 'optMasterSeLabel'),
      min: 0,
      max: 100,
      step: 5,
      value: Math.round(s.masterSeVolume * 100),
      defaultValue: 85,
      testId: 'opt-se-master',
      formatValue: (v) => `${Math.round(v)}%`,
      onChange: (v) => this.store.setMasterSeVolume(v / 100),
    });

    this.guideSeSlider = createSlider({
      label: t(this.locale, 'optGuideSeLabel'),
      min: 0,
      max: 10,
      step: 1,
      value: s.playOptions.guideSeVolume,
      defaultValue: DEFAULT_PLAY_OPTIONS.guideSeVolume,
      testId: 'opt-guide-se',
      formatValue: (v) => `${Math.round(v)}`,
      onChange: (guideSeVolume) => this.store.setPlayOptions({ guideSeVolume }),
    });

    this.tapSeSlider = createSlider({
      label: t(this.locale, 'optTapSeLabel'),
      min: 0,
      max: 10,
      step: 1,
      value: s.playOptions.tapSeVolume,
      defaultValue: DEFAULT_PLAY_OPTIONS.tapSeVolume,
      testId: 'opt-tap-se',
      formatValue: (v) => `${Math.round(v)}`,
      onChange: (tapSeVolume) => this.store.setPlayOptions({ tapSeVolume }),
    });

    this.noteSeSliders = NOTE_SE_OPTIONS.map(({ key, label, testId }) => ({
      key,
      label,
      slider: createSlider({
        label: t(this.locale, label),
        min: 0,
        max: 10,
        step: 1,
        value: s.playOptions[key] ?? 5,
        defaultValue: DEFAULT_PLAY_OPTIONS[key] ?? 5,
        testId,
        formatValue: (v) => `${Math.round(v)}`,
        onChange: (step) => this.store.setPlayOptions({ [key]: step }),
      }),
    }));

    this.appendSeSelect = createSelect<JudgeAppendSeMode>({
      label: t(this.locale, 'optAppendSeLabel'),
      options: getJudgeAppendSeOptions(this.locale),
      value: s.playOptions.judgeAppendSe,
      testId: 'opt-append-se',
      onChange: (judgeAppendSe) => this.store.setPlayOptions({ judgeAppendSe }),
    });

    this.sePresetSelect = createSelect<SePresetId>({
      label: t(this.locale, 'optSePresetLabel'),
      options: getSePresetOptions(this.locale),
      value: s.sePreset,
      testId: 'opt-se-preset',
      onChange: (preset) => {
        this.store.setSePreset(preset);
        this.callbacks.onPreviewSe(preset);
      },
    });
    this.previewSeBtn = createButton({
      label: t(this.locale, 'optSeTestBtn'),
      variant: 'ghost',
      onClick: () => this.callbacks.onPreviewSe(this.store.getState().sePreset),
    });
    this.noteSounds.className = 'setting-details';
    this.noteSounds.append(this.noteSoundsTitle);
    const group = document.createElement('div');
    group.className = 'option-subgroup';
    this.noteSounds.append(group);

    const nav = this.navigation;
    const register = <K extends keyof StudioState['playOptions']>(
      category: Parameters<OptionsNavigation['add']>[0],
      key: K,
      control: HTMLElement,
      copy: Parameters<OptionsNavigation['add']>[1]['copy'],
      extra: Partial<Parameters<OptionsNavigation['add']>[1]> = {},
      parent?: HTMLElement,
    ) => {
      nav.add(category, {
        control, copy,
        changed: state => state.playOptions[key] !== DEFAULT_PLAY_OPTIONS[key],
        reset: () => this.store.setPlayOptions({ [key]: DEFAULT_PLAY_OPTIONS[key] }),
        ...extra,
      }, parent);
    };

    register('play', 'speed', this.speedSlider.element, ['optSpeedLabel'], { children: [quickBtns] });
    register('play', 'mirror', this.mirrorSwitch.element, ['optMirrorLabel']);
    register('play', 'trackSkip', this.trackSkipSelect.element,
      loc => localizedOptions(loc, 'optTrackSkipLabel', getTrackSkipOptions(loc), 'optTrackSkipDesc'));
    nav.section('play').append(this.skillSection);

    register('timing', 'offsetA', this.offsetASlider.element, ['optOffsetALabel', 'optOffsetADesc']);
    register('timing', 'offsetB', this.offsetBSlider.element, ['optOffsetBLabel', 'optOffsetBDesc']);
    register('timing', 'judgePreset', this.presetSelect.element,
      loc => localizedOptions(loc, 'optJudgePresetLabel', getJudgePresetOptions(loc)), { children: [this.windowDetails] });
    nav.add('timing', {
      control: this.judgeRangeControls.element,
      copy: judgeRangeSearch,
      changed: state => (Object.keys(DEFAULT_JUDGE_RANGE_CONFIG) as Array<keyof typeof DEFAULT_JUDGE_RANGE_CONFIG>)
        .some(key => state.judgeRanges[key] !== DEFAULT_JUDGE_RANGE_CONFIG[key]),
    });
    register('timing', 'judgePosIndex', jpRow, ['optJudgePosLabel', 'judgePos0', 'judgePos1', 'judgePos2', 'judgePos3']);
    nav.section('timing').append(detailGrid);
    detailGrid.append(this.detailLbl);
    for (const { key, label, control } of detailRows) {
      const row = document.createElement('div');
      row.className = 'ctrl-row';
      row.append(label, control.element);
      nav.add('timing', {
        control: row,
        copy: loc => localizedOptions(loc, 'optJudgeDetailLabel', getJudgeTierOptions(loc)),
        changed: state => state.judgeDetail[key] !== 'JUDGE',
        reset: () => this.store.setJudgeDetail({ [key]: 'JUDGE' }),
      }, detailGrid);
    }
    register('timing', 'showJusticeHeaven', this.showJhvSwitch.element, ['optShowJhvLabel', 'optShowJhvDesc']);
    nav.add('timing', {
      control: this.fieldInfoSelect.element,
      copy: loc => localizedOptions(loc, 'optFieldInfoLabel', getFieldInfoOptions(loc), 'optFieldInfoDesc'),
      changed: state => state.fieldInfoMode !== 'COMBO',
      reset: () => this.store.setFieldInfoMode('COMBO'),
    });

    nav.add('display', {
      control: this.qualitySelect.element, children: [this.qualityNotice],
      copy: loc => localizedOptions(loc, 'optQualityLabel', getQualityOptions(loc), 'optQualityDesc'),
      changed: state => state.quality !== 'auto', reset: () => this.store.setQuality('auto'),
    });
    nav.add('display', {
      control: this.arcadeHudSwitch.element, copy: ['optArcadeHudLabel', 'optArcadeHudDesc'],
      changed: state => !state.arcadeHudVisible, reset: () => this.store.setArcadeHudVisible(true),
    });
    nav.add('display', {
      control: this.arcadeWingSwitch.element, copy: ['optArcadeWingLabel'],
      available: state => state.arcadeHudVisible,
      changed: state => !state.arcadeHudWingVisible, reset: () => this.store.setArcadeHudWingVisible(true),
    });
    nav.add('display', {
      control: this.hudFrameThemeSelect.element,
      copy: loc => localizedOptions(loc, 'optHudFrameThemeLabel', getHudFrameThemeOptions(loc)),
      available: state => this.hasAssetPack && state.arcadeHudVisible,
      changed: state => state.hudFrameTheme !== 'mate', reset: () => this.store.setHudFrameTheme('mate'),
    });
    nav.add('display', {
      control: this.officialStageSelect.element, copy: ['optOfficialStageLabel', 'stageAutoOption'],
      available: () => this.hasAssetPack,
      changed: state => state.stageIdOverride !== 'auto', reset: () => this.store.setStageIdOverride('auto'),
    });
    register('display', 'fieldWallLevel', this.fieldWallSlider.element, ['optFieldWallLabel', 'optFieldWallOff']);
    nav.add('display', {
      control: this.fieldWallSkinSelect.element,
      copy: loc => localizedOptions(loc, 'optFieldWallSkinLabel', getFieldWallSkinOptions(loc)),
      available: state => this.hasAssetPack && state.playOptions.fieldWallLevel > 0,
      changed: state => state.fieldWallTheme !== '0001', reset: () => this.store.setFieldWallTheme('0001'),
    });
    register('display', 'fieldColorLevel', this.fieldColorSlider.element, ['optFieldColorLabel']);
    register('display', 'guideLineDivision', guideRow, ['optGuideLineLabel', 'optGuideLineOff']);
    nav.add('display', {
      control: this.thicknessSlider.element, copy: ['optNoteThicknessLabel'],
      changed: state => state.noteThicknessStep !== 0, reset: () => this.store.setNoteThicknessStep(0),
    });
    palGrid.setAttribute('role', 'group');
    const palette = document.createElement('div');
    palette.append(this.palLbl, palGrid);
    nav.add('display', {
      control: palette,
      copy: loc => localizedOptions(loc, 'optStagePaletteLabel', STAGE_PALETTES.map(({ name }) => ({
        label: loc === 'zh-CN' ? SETTINGS_PALETTE_ZH[name] ?? name : name,
      }))),
      available: () => !this.hasAssetPack,
      changed: state => state.stagePalette !== 0, reset: () => this.store.setStagePalette(0),
    });
    nav.add('display', {
      control: this.performance.element, copy: ['performanceTitle', 'performanceDebugOverlay', 'performanceGpuTiming'],
      changed: state => state.debugOverlay || this.performance.gpuTimingEnabled,
    });

    nav.add('sound', {
      control: this.bgmVolSlider.element, copy: ['optBgmVolLabel'],
      changed: state => state.bgmVolume !== 0.85, reset: () => this.store.setBgmVolume(0.85),
    });
    nav.add('sound', {
      control: this.masterSeSlider.element, copy: ['optMasterSeLabel'],
      changed: state => state.masterSeVolume !== 0.85, reset: () => this.store.setMasterSeVolume(0.85),
    });
    nav.add('sound', {
      control: this.sePresetSelect.element,
      copy: loc => localizedOptions(loc, 'optSePresetLabel', getSePresetOptions(loc), 'optSeTestBtn'),
      children: [this.previewSeBtn],
      changed: state => state.sePreset !== 'A', reset: () => this.store.setSePreset('A'),
    });
    nav.section('sound').append(this.noteSounds);
    register('sound', 'guideSeVolume', this.guideSeSlider.element, ['optGuideSeLabel'], { searchGroup: this.noteSounds }, group);
    register('sound', 'tapSeVolume', this.tapSeSlider.element, ['optTapSeLabel'], { searchGroup: this.noteSounds }, group);
    for (const { key, label, slider } of this.noteSeSliders) {
      register('sound', key, slider.element, [label], { searchGroup: this.noteSounds }, group);
    }
    register('sound', 'judgeAppendSe', this.appendSeSelect.element,
      loc => localizedOptions(loc, 'optAppendSeLabel', getJudgeAppendSeOptions(loc)), { searchGroup: this.noteSounds }, group);
    nav.section('profile').append(this.profileSection);

    this.resetAllBtn = createButton({
      label: t(this.locale, 'optResetAllBtn'),
      variant: 'ghost',
      testId: 'opt-reset-all',
      onClick: () => this.resetConfirm.show(this.locale, t(this.locale, 'optResetAllConfirm'),
        t(this.locale, 'optResetAllBtn'), this.resetAllBtn, () => {
          this.performance.resetGpuTiming();
          this.store.resetPlayOptions({ preserveInput: true });
        }),

    });
    const resetRow = document.createElement('div');
    resetRow.className = 'options-footer';
    resetRow.append(this.resetAllBtn, this.resetConfirm.element);
    this.element.append(resetRow);
    this.renderProfileSection();
    this.navigation.search.addEventListener('input', () => this.resetConfirm.dismiss());

    this.applyLocale();
    this.syncState(s);
  }

  private applyLocale(): void {
    const loc = this.locale;
    const resetTitle = t(loc, 'sliderResetTitle');

    this.speedSlider.setLabel(t(loc, 'optSpeedLabel'), resetTitle);
    this.mirrorSwitch.setCopy(t(loc, 'optMirrorLabel'));
    this.trackSkipSelect.setCopy(t(loc, 'optTrackSkipLabel'), t(loc, 'optTrackSkipDesc'));
    this.trackSkipSelect.setOptions(getTrackSkipOptions(loc));

    this.offsetASlider.setLabel(t(loc, 'optOffsetALabel'), resetTitle, t(loc, 'optOffsetADesc'));
    this.offsetBSlider.setLabel(t(loc, 'optOffsetBLabel'), resetTitle, t(loc, 'optOffsetBDesc'));
    this.presetSelect.setCopy(t(loc, 'optJudgePresetLabel'));
    this.presetSelect.setOptions(getJudgePresetOptions(loc));
    this.windowTableHeadRow.innerHTML = `<th>${t(loc, 'winColGrade')}</th><th>${t(loc, 'winColTapHard')}</th><th>${t(loc, 'winColTapEasy')}</th><th>${t(loc, 'winColAirUp')}</th>`;

    this.qualitySelect.setCopy(t(loc, 'optQualityLabel'), t(loc, 'optQualityDesc'));
    this.qualitySelect.setOptions(getQualityOptions(loc));
    this.qualityNotice.textContent = t(loc, 'optQualityPending');
    this.performance.setLocale(loc);
    this.arcadeHudSwitch.setCopy(t(loc, 'optArcadeHudLabel'), t(loc, 'optArcadeHudDesc'));
    this.arcadeWingSwitch.setCopy(t(loc, 'optArcadeWingLabel'));
    this.hudFrameThemeSelect.setCopy(
      t(loc, 'optHudFrameThemeLabel'),
    );
    this.hudFrameThemeSelect.setOptions(getHudFrameThemeOptions(loc));
    this.officialStageSelect.setCopy(
      t(loc, 'optOfficialStageLabel'),
    );
    this.officialStageSelect.setOptions(this.getStageOptions());
    this.fieldWallSlider.setLabel(t(loc, 'optFieldWallLabel'), resetTitle);
    this.fieldWallSlider.refreshReadout();
    this.fieldWallSkinSelect.setCopy(
      t(loc, 'optFieldWallSkinLabel'),
    );
    this.fieldWallSkinSelect.setOptions(getFieldWallSkinOptions(loc));
    this.fieldColorSlider.setLabel(t(loc, 'optFieldColorLabel'), resetTitle);
    this.fieldColorSlider.refreshReadout();
    this.guideLbl.textContent = t(loc, 'optGuideLineLabel');
    this.guideLineSeg.setLabels(
      [{ value: 0, label: t(loc, 'optGuideLineOff') }],
      t(loc, 'optGuideLineAria'),
    );
    this.thicknessSlider.setLabel(t(loc, 'optNoteThicknessLabel'), resetTitle);
    this.palLbl.textContent = t(loc, 'optStagePaletteLabel');
    this.palLbl.nextElementSibling?.setAttribute('aria-label', this.palLbl.textContent);
    this.paletteButtons.forEach((button, index) => {
      const name = STAGE_PALETTES[index].name;
      button.title = loc === 'zh-CN' ? SETTINGS_PALETTE_ZH[name] ?? name : name;
      button.querySelector('.palette-name')!.textContent = button.title;
    });
    this.noteSoundsTitle.textContent = t(loc, 'optIndividualSe');
    this.windowSummary.textContent = t(loc, 'optWindowTable');
    this.windowDetails.setAttribute('aria-label', this.windowSummary.textContent);
    this.navigation.setLocale(loc);

    this.jpLbl.textContent = t(loc, 'optJudgePosLabel');
    this.judgePosSeg.setLabels(
      [
        { value: 0, label: t(loc, 'judgePos0') },
        { value: 1, label: t(loc, 'judgePos1') },
        { value: 2, label: t(loc, 'judgePos2') },
        { value: 3, label: t(loc, 'judgePos3') },
      ],
      t(loc, 'optJudgePosAria'),
    );
    this.detailLbl.textContent = t(loc, 'optJudgeDetailLabel');
    const tierOpts = getJudgeTierOptions(loc);
    this.detailJcrSeg.setLabels(tierOpts);
    this.detailJusSeg.setLabels(tierOpts);
    this.detailAtkSeg.setLabels(tierOpts);
    this.showJhvSwitch.setCopy(t(loc, 'optShowJhvLabel'), t(loc, 'optShowJhvDesc'));
    this.fieldInfoSelect.setCopy(t(loc, 'optFieldInfoLabel'), t(loc, 'optFieldInfoDesc'));
    this.fieldInfoSelect.setOptions(getFieldInfoOptions(loc));

    this.bgmVolSlider.setLabel(t(loc, 'optBgmVolLabel'), resetTitle);
    this.masterSeSlider.setLabel(t(loc, 'optMasterSeLabel'), resetTitle);
    this.guideSeSlider.setLabel(t(loc, 'optGuideSeLabel'), resetTitle);
    this.guideSeSlider.refreshReadout();
    this.tapSeSlider.setLabel(t(loc, 'optTapSeLabel'), resetTitle);
    this.tapSeSlider.refreshReadout();
    for (const { slider, label } of this.noteSeSliders) {
      slider.setLabel(t(loc, label), resetTitle);
      slider.refreshReadout();
    }
    this.appendSeSelect.setCopy(t(loc, 'optAppendSeLabel'));
    this.appendSeSelect.setOptions(getJudgeAppendSeOptions(loc));
    this.sePresetSelect.setCopy(t(loc, 'optSePresetLabel'));
    this.sePresetSelect.setOptions(getSePresetOptions(loc));
    setButtonLabel(this.previewSeBtn, t(loc, 'optSeTestBtn'));
    setButtonLabel(this.resetAllBtn, t(loc, 'optResetAllBtn'));
  }

  setQualityPending(pending: boolean): void {
    if (this.qualityNotice.hidden === pending) this.qualityNotice.hidden = !pending;
  }

  syncState(state: StudioState): void {
    if (state.activeDrawerTab !== 'options') this.resetConfirm.dismiss();
    if (state.locale !== this.locale) {
      this.locale = state.locale;
      this.resetConfirm.dismiss();
      this.applyLocale();
      this.renderProfileSection();
    }

    const o = state.playOptions;
    this.speedSlider.setValue(speedToTableIndex(o.speed));
    for (const [speed, button] of this.speedButtons) {
      const selected = o.speed === speed;
      button.dataset.active = String(selected);
      button.setAttribute('aria-pressed', String(selected));
    }
    this.mirrorSwitch.setChecked(o.mirror);
    this.trackSkipSelect.setValue(o.trackSkip);

    this.offsetASlider.setValue(o.offsetA);
    this.offsetBSlider.setValue(o.offsetB);
    this.presetSelect.setValue(o.judgePreset);
    this.renderWindowTable(o.judgePreset);
    this.judgeRangeControls.sync(state);

    this.qualitySelect.setValue(state.quality);
    this.performance.setDebugOverlay(state.debugOverlay);
    this.arcadeHudSwitch.setChecked(state.arcadeHudVisible);
    this.arcadeWingSwitch.setChecked(state.arcadeHudWingVisible);
    this.hudFrameThemeSelect.setValue(state.hudFrameTheme);
    const stageId = this.catalog.stages.length > 0 && state.stageIdOverride !== 'auto' &&
      !this.catalog.stages.some((stage) => stage.stageId === state.stageIdOverride.padStart(6, '0'))
      ? 'auto'
      : state.stageIdOverride;
    this.officialStageSelect.setValue(stageId === 'auto' ? stageId : stageId.padStart(6, '0'));
    this.fieldWallSlider.setValue(o.fieldWallLevel);
    this.fieldWallSkinSelect.setValue(state.fieldWallTheme);
    this.fieldColorSlider.setValue(o.fieldColorLevel);
    this.guideLineSeg.setValue(o.guideLineDivision);
    this.thicknessSlider.setValue(state.noteThicknessStep);
    for (const btn of this.paletteButtons) {
      btn.dataset.selected = String(Number(btn.dataset.paletteId) === state.stagePalette);
    }

    this.judgePosSeg.setValue(o.judgePosIndex);
    this.detailJcrSeg.setValue(state.judgeDetail.jcr);
    this.detailJusSeg.setValue(state.judgeDetail.jus);
    this.detailAtkSeg.setValue(state.judgeDetail.atk);
    this.showJhvSwitch.setChecked(o.showJusticeHeaven);
    this.fieldInfoSelect.setValue(state.fieldInfoMode);

    this.bgmVolSlider.setValue(Math.round(state.bgmVolume * 100));
    this.masterSeSlider.setValue(Math.round(state.masterSeVolume * 100));
    this.guideSeSlider.setValue(o.guideSeVolume);
    this.tapSeSlider.setValue(o.tapSeVolume);
    for (const { slider, key } of this.noteSeSliders) slider.setValue(o[key] ?? 5);
    this.appendSeSelect.setValue(o.judgeAppendSe);
    this.sePresetSelect.setValue(state.sePreset);

    this.syncProfileControls(state);
    this.navigation.sync(state);
  }

  clearSearch(): boolean {
    if (!this.navigation.clearSearch()) return false;
    this.navigation.search.focus({ preventScroll: true });
    return true;
  }

  private getStageOptions(): ReadonlyArray<{ value: string; label: string }> {
    const base: Array<{ value: string; label: string }> = [
      { value: 'auto', label: t(this.locale, 'stageAutoOption') },
    ];
    if (this.catalog.stages.length > 0) {
      for (const st of this.catalog.stages) {
        base.push({ value: st.stageId, label: st.name });
      }
    } else {
      for (const st of OFFICIAL_STAGE_OPTIONS) {
        base.push({ value: st.id, label: st.name });
      }
    }
    return base;
  }

  /** Populates the catalog-driven Character / Skill / Costume / Nameplate / Trophy / Voice controls. */
  setCatalog(catalog: StudioCatalog, hasAssetPack = true): void {
    this.catalog = catalog;
    this.hasAssetPack = hasAssetPack;
    this.navigation.invalidateSearch();
    this.officialStageSelect.setOptions(this.getStageOptions());
    this.renderProfileSection();
    this.syncState(this.store.getState());
  }

  private characterImageOptions(characterId: string): Array<{ value: string; label: string }> {
    const ch = this.catalog.characters.find((c) => c.id === characterId);
    const opts: Array<{ value: string; label: string }> = [
      { value: '', label: t(this.locale, 'optProfileDefault') },
    ];
    if (ch) {
      for (const img of ch.addImages) {
        opts.push({ value: img.imageId, label: img.name || t(this.locale, 'optRankImage', { rank: img.rank }) });
      }
    }
    return opts;
  }

  private renderProfileSection(): void {
    const nav = this.navigation;
    nav.removeWithin('profile', this.profileSection);
    nav.removeWithin('play', this.skillSection);
    this.profileSection.replaceChildren();
    this.skillSection.replaceChildren();
    this.profileSection.className = this.skillSection.className = 'option-subgroup';
    const loc = this.locale;
    const s = this.store.getState();
    const profile = resolveCatalogProfile(this.catalog, s);

    const nameRow = document.createElement('div');
    nameRow.className = 'ctrl-row';
    const nameLabelWrap = document.createElement('div');
    nameLabelWrap.className = 'ctrl-label-wrap';
    const nameLabel = document.createElement('label');
    nameLabel.className = 'ctrl-label';
    nameLabel.htmlFor = 'opt-player-name';
    nameLabel.textContent = t(loc, 'optPlayerNameLabel');
    const nameHelp = document.createElement('span');
    nameHelp.id = 'opt-player-name-help';
    nameHelp.className = 'ctrl-desc';
    nameHelp.textContent = t(loc, 'optPlayerNameDesc', { max: PLAYER_NAME_MAX_LENGTH, name: DEFAULT_PLAYER_NAME });
    nameLabelWrap.append(nameLabel, nameHelp);
    const playerName = document.createElement('input');
    playerName.type = 'text';
    playerName.className = 'text-input';
    playerName.id = 'opt-player-name';
    playerName.dataset.testid = 'opt-player-name';
    playerName.setAttribute('aria-describedby', nameHelp.id);
    playerName.value = s.playerName;
    playerName.placeholder = DEFAULT_PLAYER_NAME;
    playerName.addEventListener('change', () => {
      this.store.setPlayerName(playerName.value);
      playerName.value = this.store.getState().playerName;
    });
    playerName.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.isComposing) playerName.blur();
    });
    nameRow.append(nameLabelWrap, playerName);
    nav.add('profile', {
      control: nameRow, copy: lang => [t(lang, 'optPlayerNameLabel'),
        t(lang, 'optPlayerNameDesc', { max: PLAYER_NAME_MAX_LENGTH, name: DEFAULT_PLAYER_NAME })].join(' '),
      changed: state => state.playerName !== DEFAULT_PLAYER_NAME,
      reset: () => this.store.setPlayerName(DEFAULT_PLAYER_NAME),
    }, this.profileSection);

    const characterOptions: Array<{ value: string; label: string }> =
      this.catalog.characters.length > 0
        ? this.catalog.characters.map((c) => ({
            value: c.id,
            label: c.name,
          }))
        : [{ value: '000000', label: t(loc, 'optPenguin') }];

    const character = createSelect<string>({
      label: t(loc, 'optCharacterLabel'),
      options: characterOptions,
      value: s.characterId,
      testId: 'opt-character',
      onChange: (id) => {
        this.store.setCharacter(id, null);
      },
    });

    const characterImage = createSelect<string>({
      label: t(loc, 'optCharacterImageLabel'),
      options: this.characterImageOptions(profile.character?.id ?? '000000'),
      value: s.characterImageId ?? '',
      testId: 'opt-character-image',
      onChange: (imageId) => {
        this.store.setCharacter(this.store.getState().characterId, imageId || null);
      },
    });

    const playableSkills = this.catalog.skills.filter(
      (sk) => sk.id === '000000' || sk.substances.length > 0,
    );
    const skillOptions = playableSkills.map(sk => ({
      value: sk.id, label: sk.id === '000000' ? t(loc, 'optNoSkill') : sk.name,
    }));
    const activeSkill = findBuiltinSkill(s.skillId);
    if (activeSkill && activeSkill.id !== '000000' && !skillOptions.some(sk => sk.value === activeSkill.id)) {
      skillOptions.push({ value: activeSkill.id, label: activeSkill.name });
    }
    if (!skillOptions.some(sk => sk.value === '000000')) {
      skillOptions.unshift({ value: '000000', label: t(loc, 'optNoSkill') });
    }

    const skill = createSelect<string>({
      label: t(loc, 'optSkillLabel'),
      options: skillOptions,
      value: s.skillId,
      testId: 'opt-skill',
      onChange: (id) => this.store.setSkill(id),
    });

    const skillGrade = createSlider({
      label: t(loc, 'optSkillGradeLabel'),
      min: 1,
      max: 500,
      step: 1,
      value: s.skillGrade,
      defaultValue: 1,
      testId: 'opt-skill-grade',
      formatValue: (v) => String(Math.round(v)),
      onChange: (v) => this.store.setSkillGrade(v),
    });

    const skillDesc = document.createElement('div');
    skillDesc.className = 'ctrl-desc';
    skillDesc.dataset.testid = 'opt-skill-desc';
    nav.add('profile', {
      control: character.element, copy: ['optCharacterLabel', 'optPenguin'],
      changed: state => state.characterId !== '000000',
      reset: () => this.store.setCharacter('000000', null),
    }, this.profileSection);
    nav.add('profile', {
      control: characterImage.element, copy: ['optCharacterImageLabel', 'optProfileDefault'],
      available: () => characterImage.selectEl.options.length > 1,
      changed: state => state.characterImageId !== null,
      reset: () => this.store.setCharacter(this.store.getState().characterId, null),
    }, this.profileSection);
    nav.add('play', {
      control: skill.element, copy: ['optSkillLabel', 'optNoSkill'], children: [skillDesc],
      changed: state => state.skillId !== '000000',
      reset: () => this.store.setSkill('000000'),
    }, this.skillSection);
    nav.add('play', {
      control: skillGrade.element, copy: ['optSkillGradeLabel'],
      available: state => state.skillId !== '000000' && !!(this.catalog.skills.find(sk => sk.id === state.skillId) ?? findBuiltinSkill(state.skillId)),
      changed: state => state.skillGrade !== 1, reset: () => this.store.setSkillGrade(1),
    }, this.skillSection);

    const avatarControls = new Map<number, SelectControl<string>>();
    const avatarLabels = ['optAvatarWear', 'optAvatarHead', 'optAvatarFace', 'optAvatarSkin',
      'optAvatarItem', 'optAvatarFront', 'optAvatarBack'] as const;
    for (let category = 1; category <= 7; category++) {
      const opts: Array<{ value: string; label: string }> = [
        { value: '', label: t(loc, 'optProfileDefault') },
      ];
      for (const av of this.catalog.avatars) {
        if (av.category !== category) continue;
        opts.push({ value: av.id, label: av.name });
      }
      if (opts.length <= 1) continue;
      const ctrl = createSelect<string>({
        label: t(loc, avatarLabels[category - 1]),
        options: opts,
        value: s.avatarSelections[category] ?? '',
        testId: `opt-avatar-${category}`,
        onChange: (id) => this.store.setAvatarPart(category, id || null),
      });
      avatarControls.set(category, ctrl);
      nav.add('profile', {
        control: ctrl.element, copy: ['optAvatarLabel', 'optProfileDefault', avatarLabels[category - 1]],
        aliases: '企鹅 qie qe penguin avatar',
        changed: state => !!state.avatarSelections[category],
        reset: () => this.store.setAvatarPart(category, null),
      }, this.profileSection);
    }

    const nameplate = createSelect<string>({
      label: t(loc, 'optNameplateLabel'),
      options:
        this.catalog.nameplates.length > 0
          ? this.catalog.nameplates.map((n) => ({ value: n.id, label: n.name }))
          : [{ value: '00000001', label: t(loc, 'optProfileDefault') }],
      value: s.nameplateId,
      testId: 'opt-nameplate',
      onChange: (id) => this.store.setNameplateId(id),
    });

    const title = createSelect<string>({
      label: t(loc, 'optTitleLabel'),
      options:
        this.catalog.trophies.length > 0
          ? this.catalog.trophies.map((tr) => ({ value: tr.id, label: tr.name }))
          : [{ value: '000000', label: 'NEW COMER' }],
      value: s.titleId,
      testId: 'opt-title',
      onChange: (id) => this.store.setTitleId(id),
    });

    const voice = createSelect<string>({
      label: t(loc, 'optVoiceLabel'),
      options:
        this.catalog.voices.length > 0
          ? this.catalog.voices.map((v) => ({ value: v.id, label: v.name }))
          : [{ value: '0001', label: t(loc, 'optPenguin') }],
      value: s.systemVoiceId,
      testId: 'opt-system-voice',
      onChange: (id) => this.store.setSystemVoiceId(id),
    });

    nav.add('profile', {
      control: nameplate.element, copy: ['optNameplateLabel', 'optProfileDefault'],
      changed: state => state.nameplateId !== '00000001', reset: () => this.store.setNameplateId('00000001'),
    }, this.profileSection);
    nav.add('profile', {
      control: title.element, copy: ['optTitleLabel'],
      changed: state => state.titleId !== '000000', reset: () => this.store.setTitleId('000000'),
    }, this.profileSection);
    nav.add('profile', {
      control: voice.element, copy: ['optVoiceLabel', 'optPenguin'],
      changed: state => state.systemVoiceId !== '0001', reset: () => this.store.setSystemVoiceId('0001'),
    }, this.profileSection);

    this.profileControls = {
      playerName,
      character,
      characterImage,
      imageCharacterId: profile.character?.id ?? '000000',
      skill,
      skillGrade,
      skillDesc,
      avatars: avatarControls,
      nameplate,
      title,
      voice,
    };
  }

  private syncProfileControls(state: StudioState): void {
    const pc = this.profileControls;
    if (!pc) return;
    if (document.activeElement !== pc.playerName) pc.playerName.value = state.playerName;
    const profile = resolveCatalogProfile(this.catalog, state);
    const characterId = profile.character?.id ?? '000000';
    pc.character.setValue(characterId);
    if (pc.imageCharacterId !== characterId) {
      pc.imageCharacterId = characterId;
      pc.characterImage.setOptions(this.characterImageOptions(characterId));
      this.navigation.invalidateSearch(pc.characterImage.element);
    }
    pc.characterImage.setValue(profile.imageId === profile.character?.defaultImageId ? '' : profile.imageId ?? '');
    const skill = this.catalog.skills.find(sk => sk.id === state.skillId) ?? findBuiltinSkill(state.skillId);
    const activeSkill = skill?.id !== '000000' ? skill : undefined;
    pc.skill.setValue(activeSkill?.id ?? '000000');
    const description = activeSkill && 'description' in activeSkill ? activeSkill.description : '';
    const skillDescription = typeof description === 'string' ? description : '';
    if (pc.skillDesc.textContent !== skillDescription) {
      pc.skillDesc.textContent = skillDescription;
      this.navigation.invalidateSearch(pc.skill.element);
    }
    pc.skillDesc.hidden = !skillDescription;
    const maxGrade = Math.max(1, Math.min(500, activeSkill?.maxLv || 1));
    pc.skillGrade.input.max = String(maxGrade);
    pc.skillGrade.setValue(Math.min(state.skillGrade, maxGrade));
    for (const [category, control] of pc.avatars) {
      const id = state.avatarSelections[category] ?? '';
      control.setValue(this.catalog.avatars.some(item => item.category === category && item.id === id) ? id : '');
    }
    pc.nameplate.setValue(profile.nameplate?.id ?? '00000001');
    pc.title.setValue(profile.trophy?.id ?? '000000');
    pc.voice.setValue(profile.voice?.id ?? '0001');
  }

  private renderWindowTable(presetName: JudgePresetName): void {
    if (this.renderedPreset === presetName) return;
    this.renderedPreset = presetName;
    const p = JUDGE_TIMING_PRESETS[presetName];
    const fmt = (f: number) => `±${(f * MS_PER_FRAME).toFixed(1)}`;
    const fmtAsym = (fast: number, late: number) => `${(fast * MS_PER_FRAME).toFixed(1)} / +${(late * MS_PER_FRAME).toFixed(1)}`;

    const rows: ReadonlyArray<[string, string, string, string]> = [
      [
        'JHV',
        fmt(p.TAP.HARD.LATE_JHV),
        fmt(p.TAP.EASY.LATE_JHV),
        fmtAsym(p.AIR.TAPUP.FAST_JHV, p.AIR.TAPUP.LATE_JHV),
      ],
      [
        'JC',
        fmt(p.TAP.HARD.LATE_JCR),
        fmt(p.TAP.EASY.LATE_JCR),
        fmtAsym(p.AIR.TAPUP.FAST_JCR, p.AIR.TAPUP.LATE_JCR),
      ],
      [
        'JUSTICE',
        fmt(p.TAP.HARD.LATE_JUS),
        fmt(p.TAP.EASY.LATE_JUS),
        fmtAsym(p.AIR.TAPUP.FAST_JUS, p.AIR.TAPUP.LATE_JUS),
      ],
      [
        'ATTACK',
        fmt(p.TAP.HARD.LATE_ATK),
        fmt(p.TAP.EASY.LATE_ATK),
        fmtAsym(p.AIR.TAPUP.FAST_ATK, p.AIR.TAPUP.LATE_ATK),
      ],
    ];

    this.windowTableBody.innerHTML = rows
      .map(
        ([grade, hard, easy, air]) =>
          `<tr><td>${grade}</td><td>${hard}</td><td>${easy}</td><td>${air}</td></tr>`,
      )
      .join('');
  }
}
