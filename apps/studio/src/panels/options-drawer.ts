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
  SE_VOLUME_GAIN,
  SPACE,
  type SpeedOption,
  type TrackSkipMode,
  resolveSpeedValue,
} from '@muniplay/core';
import {
  DEFAULT_JUDGE_RANGE_CONFIG,
  DEFAULT_TOUCH_AIR_OPTIONS,
  TOUCH_AIR_LIMITS,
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
import { JUDGE_RANGE_COPY, OFFICIAL_STAGE_OPTIONS, type StudioLocale, t } from '../i18n/index.js';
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
  createSection,
  createSegmented,
  createSelect,
  createSlider,
  createSwitch,
  setButtonLabel,
} from '../ui/primitives.js';
import { JUDGE_RANGE_TYPES, judgeRangeTint, renderJudgeRangeScales } from '../ui/judge-range-scale.js';
import { PerformancePanel, QUALITY_LABELS } from './performance-panel.js';

export interface OptionsPanelCallbacks {
  onPreviewSe: (preset: SePresetId) => void;
  onTouchAirPreview?: (mode: 'show' | 'hide' | 'flash') => void;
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
    label: copy.enabled,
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
    const dot = document.createElement('span');
    dot.className = 'judge-range-dot';
    dot.style.setProperty('--judge-range-tint', judgeRangeTint(key));
    dot.setAttribute('aria-hidden', 'true');
    const text = document.createElement('span');
    label.append(input, dot, text);
    filters.appendChild(label);
    return { key, input, text };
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
  details.append(filters, opacity.element, hint, scales);
  element.append(toggle.element, details);
  let locale: StudioLocale | undefined;
  let rendered: StudioState | undefined;
  return {
    element,
    sync(next: StudioState): void {
      if (locale !== next.locale) {
        locale = next.locale;
        const labels = JUDGE_RANGE_COPY[locale];
        toggle.setCopy(labels.enabled);
        opacity.setLabel(labels.opacity, t(locale, 'sliderResetTitle'));
        hint.textContent = labels.hint;
        for (const { key, text } of types) text.textContent = labels[key];
      }
      const config = next.judgeRanges;
      toggle.setChecked(config.enabled);
      details.hidden = !config.enabled;
      opacity.setValue(Math.round(config.opacity * 100));
      for (const { key, input } of types) input.checked = config[key];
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

function getOfficialStageSelectOptions(locale: StudioLocale): ReadonlyArray<{ value: string; label: string }> {
  return [
    { value: 'auto', label: t(locale, 'stageAutoOption') },
    ...OFFICIAL_STAGE_OPTIONS.map((st) => ({
      value: st.id,
      label: `${st.id} · ${st.name}`,
    })),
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

export class OptionsPanel {
  readonly element: HTMLDivElement;

  private locale: StudioLocale;

  // Section headings
  private readonly scrollSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly timingSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly fieldSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly hudSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };
  private readonly audioSecHead: { titleEl: HTMLHeadingElement; tagEl: HTMLSpanElement | null };

  private readonly speedSlider: SliderControl;
  private readonly speedQuickLbl: HTMLSpanElement;
  private readonly speedSonicBtn: HTMLButtonElement;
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
  private readonly judgePosTag: HTMLSpanElement | null;
  private readonly detailLbl: HTMLSpanElement;
  private readonly detailJcrSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailJusSeg: SegmentedControl<JudgeTierDetail>;
  private readonly detailAtkSeg: SegmentedControl<JudgeTierDetail>;
  private readonly jhvNoteEl: HTMLDivElement;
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
  private readonly touchAirTitle: HTMLHeadingElement;
  private readonly touchAirStart: SliderControl;
  private readonly touchAirRange: SliderControl;
  private readonly touchAirReset: HTMLButtonElement;

  // Catalog-driven profile / skill / appearance controls (populated by setCatalog).
  private catalog: StudioCatalog = EMPTY_CATALOG;
  private profileSection: HTMLElement | null = null;
  private profileControls: {
    playerName: HTMLInputElement;
    character: SelectControl<string>;
    characterImage: SelectControl<string>;
    skill: SelectControl<string>;
    skillGrade: SliderControl;
    skillDesc: HTMLDivElement;
    avatars: Array<SelectControl<string>>;
    nameplate: SelectControl<string>;
    title: SelectControl<string>;
    voice: SelectControl<string>;
  } | null = null;

  constructor(
    private readonly store: StudioStore,
    private readonly callbacks: OptionsPanelCallbacks,
  ) {
    this.element = document.createElement('div');
    this.element.className = 'drawer-panel';
    this.element.dataset.panel = 'options';
    this.element.setAttribute('role', 'tabpanel');

    const s = store.getState();
    this.locale = s.locale;

    // =========================================================================
    // 1. Scroll & Gameplay
    // =========================================================================
    const scrollSec = createSection(
      t(this.locale, 'optSecScrollTitle'),
      t(this.locale, 'optSecScrollTag'),
    );
    this.scrollSecHead = scrollSec;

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
    this.speedQuickLbl = document.createElement('span');
    this.speedQuickLbl.className = 'ctrl-desc';
    this.speedQuickLbl.textContent = t(this.locale, 'optSpeedQuickDesc');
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
    speedQuickRow.appendChild(this.speedQuickLbl);
    speedQuickRow.appendChild(quickBtns);

    this.mirrorSwitch = createSwitch({
      label: t(this.locale, 'optMirrorLabel'),
      description: t(this.locale, 'optMirrorDesc'),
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

    scrollSec.section.appendChild(this.speedSlider.element);
    scrollSec.section.appendChild(speedQuickRow);
    scrollSec.section.appendChild(this.mirrorSwitch.element);
    scrollSec.section.appendChild(this.trackSkipSelect.element);
    this.element.appendChild(scrollSec.section);

    // =========================================================================
    // 2. Timing Offsets & Judge Windows
    // =========================================================================
    const timingSec = createSection(
      t(this.locale, 'optSecTimingTitle'),
      t(this.locale, 'optSecTimingTag'),
    );
    this.timingSecHead = timingSec;

    this.offsetASlider = createSlider({
      label: t(this.locale, 'optOffsetALabel'),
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
      label: t(this.locale, 'optOffsetBLabel'),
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

    timingSec.section.appendChild(this.offsetASlider.element);
    timingSec.section.appendChild(this.offsetBSlider.element);
    timingSec.section.appendChild(this.presetSelect.element);
    timingSec.section.appendChild(table);
    this.judgeRangeControls = createJudgeRangeControls(this.store);
    timingSec.section.appendChild(this.judgeRangeControls.element);
    this.element.appendChild(timingSec.section);

    // =========================================================================
    // 3. Field & Stage Visuals (Arcade HUD, Official Stages, Field Wall Skin)
    // =========================================================================
    const fieldSec = createSection(
      t(this.locale, 'optSecFieldTitle'),
      t(this.locale, 'optSecFieldTag'),
    );
    this.fieldSecHead = fieldSec;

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
      description: t(this.locale, 'optArcadeWingDesc'),
      checked: s.arcadeHudWingVisible,
      testId: 'opt-arcade-wing',
      onChange: (v) => this.store.setArcadeHudWingVisible(v),
    });

    this.hudFrameThemeSelect = createSelect<ArcadeHudFrameTheme>({
      label: t(this.locale, 'optHudFrameThemeLabel'),
      description: t(this.locale, 'optHudFrameThemeDesc'),
      options: getHudFrameThemeOptions(this.locale),
      value: s.hudFrameTheme,
      testId: 'opt-hud-frame-theme',
      onChange: (theme) => this.store.setHudFrameTheme(theme),
    });

    this.officialStageSelect = createSelect<string>({
      label: t(this.locale, 'optOfficialStageLabel'),
      description: t(this.locale, 'optOfficialStageDesc'),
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
      formatSub: (v) => {
        const z = FIELD_WALL_Z_TABLE[Math.round(v)] ?? FIELD_WALL_Z_TABLE[0];
        return `Z = ${z.toFixed(1)}`;
      },
      onChange: (fieldWallLevel) => this.store.setPlayOptions({ fieldWallLevel }),
    });

    this.fieldWallSkinSelect = createSelect<FieldWallId>({
      label: t(this.locale, 'optFieldWallSkinLabel'),
      description: t(this.locale, 'optFieldWallSkinDesc'),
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
      formatSub: (v) => {
        const tint = FIELD_COLOR_TINTS[Math.round(v)] ?? 1.0;
        return `${Math.round(tint * 100)}% ${t(this.locale, 'optFieldColorTintSuffix')}`;
      },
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
      formatValue: (v) => `${v > 0 ? '+' : ''}${Math.round(v)}`,
      formatSub: (v) => `${noteThicknessStepToMultiplier(v).toFixed(2)}x`,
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

    this.qualityNotice.className = 'ctrl-desc';
    this.qualityNotice.dataset.testid = 'quality-pending';
    this.qualityNotice.setAttribute('role', 'status');
    this.qualityNotice.hidden = true;
    this.performance = new PerformancePanel(this.locale, {
      debugOverlay: s.debugOverlay,
      onDebugOverlay: enabled => this.store.setDebugOverlay(enabled),
      onGpuTiming: enabled => this.callbacks.onDiagnostics?.(enabled),
    });
    fieldSec.section.append(this.qualitySelect.element, this.qualityNotice, this.performance.element);
    fieldSec.section.appendChild(this.arcadeHudSwitch.element);
    fieldSec.section.appendChild(this.arcadeWingSwitch.element);
    fieldSec.section.appendChild(this.hudFrameThemeSelect.element);
    fieldSec.section.appendChild(this.officialStageSelect.element);
    fieldSec.section.appendChild(this.fieldWallSlider.element);
    fieldSec.section.appendChild(this.fieldWallSkinSelect.element);
    fieldSec.section.appendChild(this.fieldColorSlider.element);
    fieldSec.section.appendChild(guideRow);
    fieldSec.section.appendChild(this.thicknessSlider.element);
    fieldSec.section.appendChild(this.palLbl);
    fieldSec.section.appendChild(palGrid);
    this.element.appendChild(fieldSec.section);

    // =========================================================================
    // 4. Judge Position, Judge Detail & Layer 14 Field Info
    // =========================================================================
    const hudSec = createSection(t(this.locale, 'optSecHudTitle'), 'Z = -105');
    this.hudSecHead = hudSec;
    this.judgePosTag = hudSec.tagEl;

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
        { value: 0, label: t(this.locale, 'judgePos0'), title: 'World Z = -65.0', tone: 'accent' },
        { value: 1, label: t(this.locale, 'judgePos1'), title: 'World Z = -105.0', tone: 'accent' },
        { value: 2, label: t(this.locale, 'judgePos2'), title: 'World Z = -145.0', tone: 'accent' },
        { value: 3, label: t(this.locale, 'judgePos3'), title: 'World Z = -165.0', tone: 'accent' },
      ],
      onChange: (judgePosIndex) => this.store.setPlayOptions({ judgePosIndex }),
    });
    jpRow.appendChild(this.jpLbl);
    jpRow.appendChild(this.judgePosSeg.element);

    this.detailLbl = document.createElement('span');
    this.detailLbl.className = 'ctrl-label';
    this.detailLbl.textContent = t(this.locale, 'optJudgeDetailLabel');

    const detailGrid = document.createElement('div');
    detailGrid.className = 'judge-detail-grid';
    const tierOpts = getJudgeTierOptions(this.locale);

    const jcrLbl = document.createElement('span');
    jcrLbl.className = 'judge-detail-row-label';
    jcrLbl.textContent = 'JCR';
    this.detailJcrSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JCR judge detail',
      value: s.judgeDetail.jcr,
      testId: 'opt-judge-detail-jcr',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jcr) => this.store.setJudgeDetail({ jcr }),
    });

    const jusLbl = document.createElement('span');
    jusLbl.className = 'judge-detail-row-label';
    jusLbl.textContent = 'JUS';
    this.detailJusSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'JUSTICE judge detail',
      value: s.judgeDetail.jus,
      testId: 'opt-judge-detail-jus',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (jus) => this.store.setJudgeDetail({ jus }),
    });

    const atkLbl = document.createElement('span');
    atkLbl.className = 'judge-detail-row-label';
    atkLbl.textContent = 'ATK';
    this.detailAtkSeg = createSegmented<JudgeTierDetail>({
      ariaLabel: 'ATTACK judge detail',
      value: s.judgeDetail.atk,
      testId: 'opt-judge-detail-atk',
      options: tierOpts.map((o) => ({ ...o, tone: 'accent' })),
      onChange: (atk) => this.store.setJudgeDetail({ atk }),
    });

    detailGrid.appendChild(jcrLbl);
    detailGrid.appendChild(this.detailJcrSeg.element);
    detailGrid.appendChild(jusLbl);
    detailGrid.appendChild(this.detailJusSeg.element);
    detailGrid.appendChild(atkLbl);
    detailGrid.appendChild(this.detailAtkSeg.element);

    this.jhvNoteEl = document.createElement('div');
    this.jhvNoteEl.className = 'callout-note';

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

    hudSec.section.appendChild(jpRow);
    hudSec.section.appendChild(this.detailLbl);
    hudSec.section.appendChild(detailGrid);
    hudSec.section.appendChild(this.jhvNoteEl);
    hudSec.section.appendChild(this.showJhvSwitch.element);
    hudSec.section.appendChild(this.fieldInfoSelect.element);
    this.element.appendChild(hudSec.section);

    // =========================================================================
    // 5. Audio & SE Synthesizer
    // =========================================================================
    const audioSec = createSection(
      t(this.locale, 'optSecAudioTitle'),
      t(this.locale, 'optSecAudioTag'),
    );
    this.audioSecHead = audioSec;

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
      formatSub: (v) =>
        `${Math.round((SE_VOLUME_GAIN[Math.round(v)] ?? 0) * 100)}% ${t(this.locale, 'optGainSuffix')}`,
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
      formatSub: (v) =>
        `${Math.round((SE_VOLUME_GAIN[Math.round(v)] ?? 0) * 100)}% ${t(this.locale, 'optGainSuffix')}`,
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
        formatSub: (v) =>
          `${Math.round((SE_VOLUME_GAIN[Math.round(v)] ?? 0) * 100)}% ${t(this.locale, 'optGainSuffix')}`,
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

    const presetRow = document.createElement('div');
    presetRow.className = 'ctrl-row';
    this.sePresetSelect = createSelect<SePresetId>({
      label: t(this.locale, 'optSePresetLabel'),
      options: SE_PRESETS.map((p) => ({ value: p.id, label: `${p.id} · ${p.name}` })),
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
    this.sePresetSelect.element.appendChild(this.previewSeBtn);
    presetRow.appendChild(this.sePresetSelect.element);
    this.sePresetSelect.element.style.width = '100%';

    const touchAir = createSection(t(this.locale, 'optTouchAirTitle'));
    this.touchAirTitle = touchAir.titleEl;
    let dragId: number | null = null;
    const endDrag = (ev: PointerEvent) => {
      if (ev.pointerId !== dragId) return;
      dragId = null;
      window.removeEventListener('pointerup', endDrag, true);
      window.removeEventListener('pointercancel', endDrag, true);
      this.callbacks.onTouchAirPreview?.('hide');
    };
    const setUpAirSlider = (key: 'startPercent' | 'rangePercent', label: 'optTouchAirStart' | 'optTouchAirRange',
      testId: string, min: number, max: number): SliderControl => {
      const slider = createSlider({
        label: t(this.locale, label),
        min, max, step: 0.1,
        value: s.touchAirOptions[key],
        defaultValue: DEFAULT_TOUCH_AIR_OPTIONS[key],
        formatValue: v => `${v.toFixed(1)}%`,
        onChange: v => {
          this.store.setTouchAirOptions({ [key]: v });
          this.callbacks.onTouchAirPreview?.(dragId === null ? 'flash' : 'show');
        },
        testId,
      });
      slider.element.querySelector('input')!.addEventListener('pointerdown', ev => {
        if (ev.button !== 0 || dragId !== null) return;
        dragId = ev.pointerId;
        window.addEventListener('pointerup', endDrag, true);
        window.addEventListener('pointercancel', endDrag, true);
        this.callbacks.onTouchAirPreview?.('show');
      });
      return slider;
    };
    this.touchAirStart = setUpAirSlider('startPercent', 'optTouchAirStart', 'opt-touch-air-start',
      TOUCH_AIR_LIMITS.minStartPercent, TOUCH_AIR_LIMITS.maxStartPercent);
    this.touchAirRange = setUpAirSlider('rangePercent', 'optTouchAirRange', 'opt-touch-air-range',
      TOUCH_AIR_LIMITS.minRangePercent, TOUCH_AIR_LIMITS.maxRangePercent);
    this.touchAirReset = createButton({
      label: t(this.locale, 'optTouchAirReset'),
      variant: 'ghost',
      testId: 'opt-touch-air-reset',
      onClick: () => {
        this.store.setTouchAirOptions(DEFAULT_TOUCH_AIR_OPTIONS);
        this.callbacks.onTouchAirPreview?.('flash');
      },
    });
    touchAir.section.append(this.touchAirStart.element, this.touchAirRange.element, this.touchAirReset);

    const resetRow = document.createElement('div');
    resetRow.style.display = 'flex';
    resetRow.style.justifyContent = 'flex-end';
    this.resetAllBtn = createButton({
      label: t(this.locale, 'optResetAllBtn'),
      variant: 'ghost',
      testId: 'opt-reset-all',
      onClick: () => this.store.resetPlayOptions(),
    });
    resetRow.appendChild(this.resetAllBtn);

    audioSec.section.appendChild(this.bgmVolSlider.element);
    audioSec.section.appendChild(this.masterSeSlider.element);
    audioSec.section.appendChild(this.guideSeSlider.element);
    audioSec.section.appendChild(this.tapSeSlider.element);
    for (const { slider } of this.noteSeSliders) audioSec.section.appendChild(slider.element);
    audioSec.section.appendChild(this.appendSeSelect.element);
    audioSec.section.appendChild(presetRow);
    this.element.append(touchAir.section, audioSec.section);
    this.element.appendChild(resetRow);
    this.renderProfileSection();

    this.applyLocale();
    this.syncState(s);
  }

  private applyLocale(): void {
    const loc = this.locale;
    const resetTitle = t(loc, 'sliderResetTitle');

    this.scrollSecHead.titleEl.textContent = t(loc, 'optSecScrollTitle');
    if (this.scrollSecHead.tagEl) this.scrollSecHead.tagEl.textContent = t(loc, 'optSecScrollTag');
    this.speedSlider.setLabel(t(loc, 'optSpeedLabel'), resetTitle);
    this.speedQuickLbl.textContent = t(loc, 'optSpeedQuickDesc');
    this.mirrorSwitch.setCopy(t(loc, 'optMirrorLabel'), t(loc, 'optMirrorDesc'));
    this.trackSkipSelect.setCopy(t(loc, 'optTrackSkipLabel'), t(loc, 'optTrackSkipDesc'));
    this.trackSkipSelect.setOptions(getTrackSkipOptions(loc));

    this.timingSecHead.titleEl.textContent = t(loc, 'optSecTimingTitle');
    if (this.timingSecHead.tagEl) this.timingSecHead.tagEl.textContent = t(loc, 'optSecTimingTag');
    this.offsetASlider.setLabel(t(loc, 'optOffsetALabel'), resetTitle);
    this.offsetBSlider.setLabel(t(loc, 'optOffsetBLabel'), resetTitle);
    this.presetSelect.setCopy(t(loc, 'optJudgePresetLabel'));
    this.presetSelect.setOptions(getJudgePresetOptions(loc));
    this.windowTableHeadRow.innerHTML = `<th>${t(loc, 'winColGrade')}</th><th>${t(loc, 'winColTapHard')}</th><th>${t(loc, 'winColTapEasy')}</th><th>${t(loc, 'winColAirUp')}</th>`;

    this.fieldSecHead.titleEl.textContent = t(loc, 'optSecFieldTitle');
    if (this.fieldSecHead.tagEl) this.fieldSecHead.tagEl.textContent = t(loc, 'optSecFieldTag');
    this.qualitySelect.setCopy(t(loc, 'optQualityLabel'), t(loc, 'optQualityDesc'));
    this.qualitySelect.setOptions(getQualityOptions(loc));
    this.qualityNotice.textContent = t(loc, 'optQualityPending');
    this.performance.setLocale(loc);
    this.arcadeHudSwitch.setCopy(t(loc, 'optArcadeHudLabel'), t(loc, 'optArcadeHudDesc'));
    this.arcadeWingSwitch.setCopy(t(loc, 'optArcadeWingLabel'), t(loc, 'optArcadeWingDesc'));
    this.hudFrameThemeSelect.setCopy(
      t(loc, 'optHudFrameThemeLabel'),
      t(loc, 'optHudFrameThemeDesc'),
    );
    this.hudFrameThemeSelect.setOptions(getHudFrameThemeOptions(loc));
    this.officialStageSelect.setCopy(
      t(loc, 'optOfficialStageLabel'),
      t(loc, 'optOfficialStageDesc'),
    );
    this.officialStageSelect.setOptions(this.getStageOptions());
    if (this.profileControls) this.renderProfileSection();
    this.fieldWallSlider.setLabel(t(loc, 'optFieldWallLabel'), resetTitle);
    this.fieldWallSlider.refreshReadout();
    this.fieldWallSkinSelect.setCopy(
      t(loc, 'optFieldWallSkinLabel'),
      t(loc, 'optFieldWallSkinDesc'),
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

    this.hudSecHead.titleEl.textContent = t(loc, 'optSecHudTitle');
    this.jpLbl.textContent = t(loc, 'optJudgePosLabel');
    this.judgePosSeg.setLabels(
      [
        { value: 0, label: t(loc, 'judgePos0'), title: 'World Z = -65.0' },
        { value: 1, label: t(loc, 'judgePos1'), title: 'World Z = -105.0' },
        { value: 2, label: t(loc, 'judgePos2'), title: 'World Z = -145.0' },
        { value: 3, label: t(loc, 'judgePos3'), title: 'World Z = -165.0' },
      ],
      t(loc, 'optJudgePosAria'),
    );
    this.detailLbl.textContent = t(loc, 'optJudgeDetailLabel');
    const tierOpts = getJudgeTierOptions(loc);
    this.detailJcrSeg.setLabels(tierOpts);
    this.detailJusSeg.setLabels(tierOpts);
    this.detailAtkSeg.setLabels(tierOpts);
    this.jhvNoteEl.innerHTML = `<strong>${t(loc, 'jhvRuleLead')}</strong> ${t(loc, 'jhvRuleBody')}`;
    this.showJhvSwitch.setCopy(t(loc, 'optShowJhvLabel'), t(loc, 'optShowJhvDesc'));
    this.fieldInfoSelect.setCopy(t(loc, 'optFieldInfoLabel'), t(loc, 'optFieldInfoDesc'));
    this.fieldInfoSelect.setOptions(getFieldInfoOptions(loc));

    this.audioSecHead.titleEl.textContent = t(loc, 'optSecAudioTitle');
    if (this.audioSecHead.tagEl) this.audioSecHead.tagEl.textContent = t(loc, 'optSecAudioTag');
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
    setButtonLabel(this.previewSeBtn, t(loc, 'optSeTestBtn'));
    setButtonLabel(this.resetAllBtn, t(loc, 'optResetAllBtn'));
    this.touchAirTitle.textContent = t(loc, 'optTouchAirTitle');
    this.touchAirStart.setLabel(t(loc, 'optTouchAirStart'), resetTitle);
    this.touchAirRange.setLabel(t(loc, 'optTouchAirRange'), resetTitle);
    setButtonLabel(this.touchAirReset, t(loc, 'optTouchAirReset'));
  }

  setQualityPending(pending: boolean): void {
    if (this.qualityNotice.hidden === pending) this.qualityNotice.hidden = !pending;
  }

  syncState(state: StudioState): void {
    if (state.locale !== this.locale) {
      this.locale = state.locale;
      this.applyLocale();
    }

    this.touchAirStart.setValue(state.touchAirOptions.startPercent);
    this.touchAirRange.setValue(state.touchAirOptions.rangePercent);
    const o = state.playOptions;
    this.speedSlider.setValue(speedToTableIndex(o.speed));
    this.speedSonicBtn.dataset.active = String(o.speed === 'SONIC');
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
    for (const { slider, key } of this.noteSeSliders) slider.setValue(o[key] ?? 5);
    this.appendSeSelect.setValue(o.judgeAppendSe);
    this.sePresetSelect.setValue(state.sePreset);

    // Reference resolveSpeedValue so speed readout stays synced with exact SDHD table
    void resolveSpeedValue(o.speed);

    this.syncProfileControls(state);
  }

  private getStageOptions(): ReadonlyArray<{ value: string; label: string }> {
    const base: Array<{ value: string; label: string }> = [
      { value: 'auto', label: t(this.locale, 'stageAutoOption') },
    ];
    if (this.catalog.stages.length > 0) {
      for (const st of this.catalog.stages) {
        base.push({ value: st.stageId, label: `${st.stageId} · ${st.name}` });
      }
    } else {
      for (const st of OFFICIAL_STAGE_OPTIONS) {
        base.push({ value: st.id, label: `${st.id} · ${st.name}` });
      }
    }
    return base;
  }

  /** Populates the catalog-driven Character / Skill / Costume / Nameplate / Trophy / Voice controls. */
  setCatalog(catalog: StudioCatalog): void {
    this.catalog = catalog;
    this.officialStageSelect.setOptions(this.getStageOptions());
    this.renderProfileSection();
    this.syncProfileControls(this.store.getState());
  }

  private categoryLabel(category: number): string {
    const zh = ['服装 (WEAR)', '头饰 (HEAD)', '脸部 (FACE)', '皮肤 (SKIN)', '手持道具 (ITEM)', '前景 (FRONT)', '背景 (BACK)'];
    const en = ['Costume (WEAR)', 'Head (HEAD)', 'Face (FACE)', 'Skin (SKIN)', 'Item (ITEM)', 'Front (FRONT)', 'Back (BACK)'];
    const list = this.locale === 'en' ? en : zh;
    return list[Math.max(0, Math.min(6, category - 1))] ?? `#${category}`;
  }

  private characterImageOptions(characterId: string): Array<{ value: string; label: string }> {
    const ch = this.catalog.characters.find((c) => c.id === characterId);
    const def = this.catalog.characters.find((c) => c.defaultHave);
    const opts: Array<{ value: string; label: string }> = [
      { value: '', label: t(this.locale, 'optProfileDefault') },
    ];
    if (ch) {
      for (const img of ch.addImages) {
        opts.push({ value: img.imageId, label: `${img.name || img.imageId} (RANK ${img.rank})` });
      }
    } else if (def) {
      opts.push({ value: def.defaultImageId ?? '', label: def.name });
    }
    return opts;
  }

  private renderProfileSection(): void {
    if (this.profileSection) {
      this.profileSection.remove();
      this.profileSection = null;
      this.profileControls = null;
    }
    const loc = this.locale;
    const s = this.store.getState();
    const sec = createSection(t(loc, 'optSecProfileTitle'), t(loc, 'optSecProfileTag'));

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
    sec.section.append(nameRow);

    const characterOptions: Array<{ value: string; label: string }> =
      this.catalog.characters.length > 0
        ? this.catalog.characters.map((c) => ({
            value: c.id,
            label: `${c.id} · ${c.name}${c.works ? ` [${c.works}]` : ''}`,
          }))
        : [{ value: '000000', label: '000000 · チュウニペンギン' }];

    const character = createSelect<string>({
      label: t(loc, 'optCharacterLabel'),
      description: t(loc, 'optCharacterDesc'),
      options: characterOptions,
      value: s.characterId,
      testId: 'opt-character',
      onChange: (id) => {
        this.store.setCharacter(id, null);
      },
    });

    const characterImage = createSelect<string>({
      label: t(loc, 'optCharacterImageLabel'),
      options: this.characterImageOptions(s.characterId),
      value: s.characterImageId ?? '',
      testId: 'opt-character-image',
      onChange: (imageId) => {
        this.store.setCharacter(this.store.getState().characterId, imageId || null);
      },
    });

    const playableSkills = this.catalog.skills.filter(
      (sk) => sk.id === '000000' || sk.substances.length > 0,
    );
    const skillOptions: Array<{ value: string; label: string }> =
      playableSkills.length > 0
        ? playableSkills.map((sk) => ({
            value: sk.id,
            label: `${sk.name}${sk.category && sk.category !== 'None' ? ` [${sk.category}]` : ''}`,
          }))
        : [{ value: '000000', label: 'スキルなし' }];
    const skillDef = playableSkills.find((sk) => sk.id === s.skillId);

    const skill = createSelect<string>({
      label: t(loc, 'optSkillLabel'),
      description: t(loc, 'optSkillDesc'),
      options: skillOptions,
      value: s.skillId,
      testId: 'opt-skill',
      onChange: (id) => {
        this.store.setSkill(id);
        const def = this.catalog.skills.find((sk) => sk.id === id);
        if (this.profileControls) {
          this.profileControls.skillDesc.textContent = def?.description ?? '';
        }
      },
    });

    const skillGrade = createSlider({
      label: t(loc, 'optSkillGradeLabel'),
      min: 1,
      max: Math.max(1, skillDef?.maxLv ?? 500),
      step: 1,
      value: s.skillGrade,
      defaultValue: 1,
      testId: 'opt-skill-grade',
      formatValue: (v) => `GRADE ${Math.round(v)}`,
      onChange: (v) => this.store.setSkillGrade(v),
    });

    const skillDesc = document.createElement('div');
    skillDesc.className = 'ctrl-desc';
    skillDesc.dataset.testid = 'opt-skill-desc';
    skillDesc.textContent = skillDef?.description ?? '';

    sec.section.appendChild(character.element);
    sec.section.appendChild(characterImage.element);
    sec.section.appendChild(skill.element);
    sec.section.appendChild(skillDesc);
    sec.section.appendChild(skillGrade.element);

    const avatarControls: Array<SelectControl<string>> = [];
    for (let category = 1; category <= 7; category++) {
      const opts: Array<{ value: string; label: string }> = [
        { value: '', label: t(loc, 'optProfileDefault') },
      ];
      for (const av of this.catalog.avatars) {
        if (av.category !== category) continue;
        opts.push({ value: av.id, label: `${av.name} (${av.id})` });
      }
      if (opts.length <= 1) continue;
      const ctrl = createSelect<string>({
        label: `${t(loc, 'optAvatarLabel')} · ${this.categoryLabel(category)}`,
        options: opts,
        value: s.avatarSelections[category] ?? '',
        testId: `opt-avatar-${category}`,
        onChange: (id) => this.store.setAvatarPart(category, id || null),
      });
      avatarControls.push(ctrl);
      sec.section.appendChild(ctrl.element);
    }

    const nameplate = createSelect<string>({
      label: t(loc, 'optNameplateLabel'),
      options:
        this.catalog.nameplates.length > 0
          ? this.catalog.nameplates.map((n) => ({ value: n.id, label: `${n.id} · ${n.name}` }))
          : [{ value: '00000001', label: '00000001 · ノーマル' }],
      value: s.nameplateId,
      testId: 'opt-nameplate',
      onChange: (id) => this.store.setNameplateId(id),
    });

    const title = createSelect<string>({
      label: t(loc, 'optTitleLabel'),
      options:
        this.catalog.trophies.length > 0
          ? this.catalog.trophies.map((tr) => ({ value: tr.id, label: `${tr.id} · ${tr.name}` }))
          : [{ value: '000000', label: '000000 · NEW COMER' }],
      value: s.titleId,
      testId: 'opt-title',
      onChange: (id) => this.store.setTitleId(id),
    });

    const voice = createSelect<string>({
      label: t(loc, 'optVoiceLabel'),
      options:
        this.catalog.voices.length > 0
          ? this.catalog.voices.map((v) => ({ value: v.id, label: `${v.name} (${v.id})` }))
          : [{ value: '0001', label: 'チュウニペンギン (0001)' }],
      value: s.systemVoiceId,
      testId: 'opt-system-voice',
      onChange: (id) => this.store.setSystemVoiceId(id),
    });

    sec.section.appendChild(nameplate.element);
    sec.section.appendChild(title.element);
    sec.section.appendChild(voice.element);

    this.element.appendChild(sec.section);
    this.profileSection = sec.section;
    this.profileControls = {
      playerName,
      character,
      characterImage,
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
    const prevChar = pc.character.selectEl.value;
    pc.character.setValue(characterId);
    if (prevChar !== characterId || pc.characterImage.selectEl.options.length === 0) {
      pc.characterImage.setOptions(this.characterImageOptions(characterId));
    }
    pc.characterImage.setValue(profile.imageId === profile.character?.defaultImageId ? '' : profile.imageId ?? '');
    pc.skill.setValue(state.skillId);
    pc.skillGrade.setValue(state.skillGrade);
    let ai = 0;
    for (let category = 1; category <= 7; category++) {
      if (this.catalog.avatars.some((a) => a.category === category)) {
        const ctrl = pc.avatars[ai++];
        if (ctrl) {
          const id = state.avatarSelections[category];
          ctrl.setValue(this.catalog.avatars.some((item) => item.category === category && item.id === id) ? id : '');
        }
      }
    }
    pc.nameplate.setValue(profile.nameplate?.id ?? '00000001');
    pc.title.setValue(profile.trophy?.id ?? '000000');
    pc.voice.setValue(profile.voice?.id ?? '0001');
  }

  private renderWindowTable(presetName: JudgePresetName): void {
    const p = JUDGE_TIMING_PRESETS[presetName];
    const fmt = (f: number) => `±${f.toFixed(1)}f (${(f * MS_PER_FRAME).toFixed(0)}ms)`;
    const fmtAsym = (fast: number, late: number) => `${fast.toFixed(0)}/+${late.toFixed(0)}f`;

    const rows: ReadonlyArray<[string, string, string, string]> = [
      [
        'JHV',
        fmt(p.TAP.HARD.LATE_JHV),
        fmt(p.TAP.EASY.LATE_JHV),
        fmtAsym(p.AIR.TAPUP.FAST_JHV, p.AIR.TAPUP.LATE_JHV),
      ],
      [
        'JCR',
        fmt(p.TAP.HARD.LATE_JCR),
        fmt(p.TAP.EASY.LATE_JCR),
        fmtAsym(p.AIR.TAPUP.FAST_JCR, p.AIR.TAPUP.LATE_JCR),
      ],
      [
        'JUS',
        fmt(p.TAP.HARD.LATE_JUS),
        fmt(p.TAP.EASY.LATE_JUS),
        fmtAsym(p.AIR.TAPUP.FAST_JUS, p.AIR.TAPUP.LATE_JUS),
      ],
      [
        'ATK',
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
