export type StudioLocale = 'zh-CN' | 'en';

export interface I18nDictionary {
  readonly resultScore: string;
  readonly resultBest: string;
  readonly resultNewRecord: string;
  readonly resultCombo: string;
  readonly resultSkill: string;
  readonly resultClear: string;
  readonly resultFailed: string;
  readonly resultNotes: string;
  readonly resultSummary: string;
  readonly resultRetry: string;
  readonly resultBack: string;
  readonly resultActions: string;
  readonly resultAnnouncement: string;
  // Document & Shell
  readonly pageTitle: string;
  readonly drawerAriaLabel: string;
  readonly closeDrawerTitle: string;
  readonly closeDrawerAria: string;
  readonly exitTheater: string;
  readonly touchPause: string;
  readonly touchInterrupted: string;
  readonly inpTouchTestTitle: string;
  readonly inpTouchTestPrompt: string;
  readonly inpTouchTestStats: string;
  readonly optTouchJudgement: string;
  readonly optTouchStroke: string;
  readonly optTouchClassic: string;
  readonly optTouchStrokeHelp: string;
  readonly optTouchCoverage: string;
  readonly optTouchTravel: string;
  readonly optTouchCalibrate: string;
  readonly optTouchEstimatedScale: string;
  readonly optTouchCalibratedScale: string;
  readonly optTouchCalibrationHelp: string;
  readonly optTouchCalibrationWidth: string;
  readonly optTouchCalibrationSave: string;
  readonly optTouchAirStart: string;
  readonly optTouchAirRange: string;
  readonly optTouchAirReset: string;
  readonly rotatePrompt: string;
  readonly portraitOverview: string;
  readonly shellLoading: string;
  readonly shellLoadingSong: string;
  readonly shellLoadError: string;
  readonly shellManualKeys: string;
  readonly shellManualInput: string;
  readonly shellManualTouch: string;
  readonly shellManualDeck: string;
  readonly shellManualStroke: string;
  readonly shellManualStrokeDeck: string;
  readonly shellPlayfield: string;
  readonly dropOverlayTitle: string;

  // Header Bar
  readonly headerGaugeLabel: string;
  readonly headerGaugeBorderTitle: string;
  readonly modeAriaLabel: string;
  readonly modePlay: string;
  readonly modePlayTitle: string;
  readonly modeAuto: string;
  readonly modeAutoTitle: string;
  readonly modeReplay: string;
  readonly tabOptions: string;
  readonly tabCharts: string;
  readonly tabAnalytics: string;
  readonly tabInput: string;
  readonly theaterBtn: string;
  readonly theaterTitle: string;
  readonly localeSwitchTitle: string;
  readonly localeSwitchLabel: string;
  readonly officialQuickBtn: string;
  readonly officialQuickTitle: string;
  readonly officialQuickHeader: string;
  readonly packsReadingProgress: string;
  readonly packsEmpty: string;
  readonly packsSource: string;
  readonly packsReading: string;
  readonly packsChecking: string;
  readonly packsSaving: string;
  readonly packsInvalid: string;
  readonly packsDeflateUnavailable: string;
  readonly packsDeleteFailed: string;
  readonly packsDone: string;
  readonly packsDoneSkipped: string;
  readonly packsNotSaved: string;
  readonly packsManage: string;
  readonly packsSummary: string;
  readonly packsSessionOnly: string;
  readonly packsDelete: string;
  readonly packsDeleteName: string;
  readonly packsConfirmDelete: string;
  readonly packsConfirmReplace: string;
  readonly packsReplaceCancelled: string;
  readonly packsRemoved: string;
  readonly packsGuide: string;
  readonly libraryNext: string;
  readonly libraryPrevious: string;
  readonly libraryPage: string;
  readonly libraryFirst: string;
  readonly libraryLast: string;
  readonly libraryClearSearch: string;
  readonly officialQuickOpenDrawer: string;
  readonly songPickerLoading: string;
  readonly songPickerEmpty: string;
  readonly songPickerMore: string;
  readonly shortcutHelp: string;
  readonly shortcutClose: string;
  readonly shortcutSpace: string;
  readonly shortcutSpacePlayAir: string;
  readonly judgementNextRun: string;
  readonly replayJudgementLocked: string;
  readonly shortcutPauseInPlay: string;

  // Bottom Dock & Transport
  readonly leftIrWingTitle: string;
  readonly rightIrWingTitle: string;
  readonly sliderGridAria: string;
  readonly restartTitle: string;
  readonly restartAria: string;
  readonly prevBarTitle: string;
  readonly prevBarAria: string;
  readonly nextBarTitle: string;
  readonly nextBarAria: string;
  readonly scrubberAria: string;
  readonly scrubberPosition: string;
  readonly transportPlay: string;
  readonly transportPause: string;
  readonly transportMeasure: string;
  readonly loopSection: string;
  readonly loopABtn: string;
  readonly loopBBtn: string;
  readonly loopATitle: string;
  readonly loopBTitle: string;
  readonly loopClearBtn: string;
  readonly loopClearTitle: string;
  readonly rateLabel: string;
  readonly rateAria: string;
  readonly pitchBtn: string;
  readonly pitchTitle: string;

  // Toast Messages
  readonly toastLoopASet: string;
  readonly toastLoopABActive: string;
  readonly toastLoopBError: string;
  readonly toastLoopCleared: string;
  readonly toastPitchOn: string;
  readonly toastPitchOff: string;
  readonly toastLoadedDemo: string;
  readonly toastLoadedLibrary: string;

  // Options Drawer — Section 1: Scroll & Gameplay
  readonly optSecScrollTitle: string;
  readonly optSpeedLabel: string;
  readonly optSearch: string;
  readonly optCategoryAria: string;
  readonly optCategoryModified: string;
  readonly optSearchEmpty: string;
  readonly optClearSearch: string;
  readonly optCancel: string;
  readonly optInputResults: string;
  readonly optInputResult: string;
  readonly optMirrorLabel: string;
  readonly optTrackSkipLabel: string;
  readonly optTrackSkipDesc: string;
  readonly trackSkipOff: string;
  readonly trackSkipBest: string;
  readonly trackSkipBorder: string;
  readonly trackSkipS: string;
  readonly trackSkipSPlus: string;
  readonly trackSkipSS: string;
  readonly trackSkipSSPlus: string;
  readonly trackSkipSSS: string;
  readonly trackSkipSSSPlus: string;
  readonly trackSkipFC: string;
  readonly trackSkipAJ: string;
  readonly trackSkipAJC: string;

  // Options Drawer — Section 2: Timing & Judge Preset
  readonly optSecTimingTitle: string;
  readonly optOffsetALabel: string;
  readonly optOffsetBLabel: string;
  readonly optOffsetADesc: string;
  readonly optOffsetBDesc: string;
  readonly optWindowTable: string;
  readonly optJudgePresetLabel: string;
  readonly presetNormal: string;
  readonly presetLv1: string;
  readonly presetLv2: string;
  readonly presetLv3: string;
  readonly presetAir: string;
  readonly presetLv2Air: string;
  readonly winColGrade: string;
  readonly winColTapHard: string;
  readonly winColTapEasy: string;
  readonly winColAirUp: string;

  // Options Drawer — Section 3: Field & Stage Visuals
  readonly optSecFieldTitle: string;
  readonly optQualityLabel: string;
  readonly optQualityDesc: string;
  readonly optQualityAuto: string;
  readonly optQualityHigh: string;
  readonly optQualityMedium: string;
  readonly optQualityLow: string;
  readonly optQualityMinimal: string;
  readonly optQualityPending: string;
  readonly performanceTitle: string;
  readonly performanceGpuTiming: string;
  readonly performanceGpuTimingDesc: string;
  readonly performanceDebugOverlay: string;
  readonly performanceDebugOverlayDesc: string;
  readonly performanceClockError: string;
  readonly performanceNoSample: string;
  readonly performanceCopy: string;
  readonly performanceCopied: string;
  readonly performanceCopyFailed: string;
  readonly performanceUnknown: string;
  readonly performanceVersion: string;
  readonly performanceEngine: string;
  readonly performanceDevice: string;
  readonly performanceGpu: string;
  readonly performanceBackend: string;
  readonly performanceQuality: string;
  readonly performanceCanvas: string;
  readonly performanceInternal: string;
  readonly performanceHud: string;
  readonly performanceMsaa: string;
  readonly performanceRaf: string;
  readonly performancePresent: string;
  readonly performanceP95: string;
  readonly performanceLongFrames: string;
  readonly performanceFrameTime: string;
  readonly performanceViewport: string;
  readonly optArcadeHudLabel: string;
  readonly optArcadeHudDesc: string;
  readonly optArcadeWingLabel: string;
  readonly optHudFrameThemeLabel: string;
  readonly hudThemeMate: string;
  readonly hudThemeVerse: string;
  readonly hudThemeSun: string;
  readonly optOfficialStageLabel: string;
  readonly stageAutoOption: string;
  readonly optSecProfileTitle: string;
  readonly optPlayerNameLabel: string;
  readonly optPlayerNameDesc: string;
  readonly optCharacterLabel: string;
  readonly optCharacterImageLabel: string;
  readonly optSkillLabel: string;
  readonly optSkillGradeLabel: string;
  readonly optAvatarLabel: string;
  readonly optAvatarWear: string;
  readonly optAvatarHead: string;
  readonly optAvatarFace: string;
  readonly optAvatarSkin: string;
  readonly optAvatarItem: string;
  readonly optAvatarFront: string;
  readonly optAvatarBack: string;
  readonly optPenguin: string;
  readonly optRankImage: string;
  readonly optNoSkill: string;
  readonly optNameplateLabel: string;
  readonly optTitleLabel: string;
  readonly optVoiceLabel: string;
  readonly optProfileDefault: string;
  readonly openingTrackStart: string;
  readonly loadSearchPlaceholder: string;
  readonly loadNoResults: string;
  readonly optFieldWallLabel: string;
  readonly optFieldWallOff: string;
  readonly optFieldWallSkinLabel: string;
  readonly fieldWallSkin0001: string;
  readonly fieldWallSkin0002: string;
  readonly fieldWallSkin0003: string;
  readonly optFieldColorLabel: string;
  readonly optGuideLineLabel: string;
  readonly optGuideLineAria: string;
  readonly optGuideLineOff: string;
  readonly optNoteThicknessLabel: string;
  readonly optStagePaletteLabel: string;

  // Options Drawer — Section 4: Judgement display
  readonly optJudgePosLabel: string;
  readonly optJudgePosAria: string;
  readonly judgePos0: string;
  readonly judgePos1: string;
  readonly judgePos2: string;
  readonly judgePos3: string;
  readonly optJudgeDetailLabel: string;
  readonly judgeTierAll: string;
  readonly judgeTierJudge: string;
  readonly judgeTierFastLate: string;
  readonly judgeTierOff: string;
  readonly optShowJhvLabel: string;
  readonly optShowJhvDesc: string;
  readonly optFieldInfoLabel: string;
  readonly optFieldInfoDesc: string;
  readonly fieldInfoOff: string;
  readonly fieldInfoCombo: string;
  readonly fieldInfoScore: string;
  readonly fieldInfoScoreMinus: string;
  readonly fieldInfoBorderS: string;
  readonly fieldInfoBorderSPlus: string;
  readonly fieldInfoBorderSS: string;
  readonly fieldInfoBorderSSPlus: string;
  readonly fieldInfoBorderSSS: string;
  readonly fieldInfoBorderSSSPlus: string;
  readonly fieldInfoBest: string;
  readonly fieldInfoFastLate: string;

  // Options Drawer — Section 5: Audio & SE
  readonly optSecAudioTitle: string;
  readonly optBgmVolLabel: string;
  readonly optMasterSeLabel: string;
  readonly optGuideSeLabel: string;
  readonly optTapSeLabel: string;
  readonly optExTapSeLabel: string;
  readonly optSlideHoldSeLabel: string;
  readonly optAirSeLabel: string;
  readonly optFlickSeLabel: string;
  readonly optSkillSeLabel: string;
  readonly optAppendSeLabel: string;
  readonly appendSeSkill: string;
  readonly appendSeOff: string;
  readonly appendSeMiss: string;
  readonly appendSeAttack: string;
  readonly appendSeJustice: string;
  readonly appendSeAll: string;
  readonly optSePresetLabel: string;
  readonly optSeTestBtn: string;
  readonly optResetAllBtn: string;
  readonly optIndividualSe: string;
  readonly optResetItem: string;
  readonly optResetNamed: string;
  readonly optResetAllConfirm: string;
  readonly sliderResetTitle: string;

  // Charts Drawer (Loader Panel)
  readonly chartsLibraryLoadFailed: string;
  readonly chartsLoadSuperseded: string;
  readonly chartsOfficialAttachBgm: string;
  readonly chartsAddAudio: string;
  readonly chartsNoAudio: string;
  readonly chartsGuideAudio: string;
  readonly chartsAudioTarget: string;
  readonly chartsAudioNeedsChart: string;
  readonly chartsAudioTargetChanged: string;
  readonly chartsAudioInvalid: string;
  readonly chartsAudioFile: string;
  readonly chartsAudioSong: string;
  readonly chartsAudioSilent: string;
  readonly chartsAudioDemo: string;
  readonly chartsAudioChoose: string;
  readonly chartsAudioWaiting: string;
  readonly chartsSecDemosTitle: string;
  readonly chartsDemoFormats: string;
  readonly demoPrismSubtitle: string;
  readonly demoParallaxSubtitle: string;
  readonly demoHyperionSubtitle: string;
  readonly chartsLoadDemoBtn: string;
  readonly chartsDropzoneDesc: string;
  readonly chartsSelectFilesBtn: string;
  readonly chartsSelectFolderBtn: string;
  readonly chartsSecFumenTitle: string;
  readonly chartsFumenMissing: string;
  readonly chartsFileUnsupported: string;
  readonly chartsFileUnreadable: string;
  readonly chartsFileInvalid: string;
  readonly chartsMetadataInvalid: string;
  readonly chartsImportFailed: string;
  readonly chartsFilesReading: string;
  readonly chartsStatusBgm: string;
  readonly chartsStatusLoaded: string;
  readonly chartsSecStatsTitle: string;
  readonly statJudges: string;
  readonly statDuration: string;
  readonly statSoflan: string;
  readonly localChartArtist: string;

  // Analytics Drawer
  readonly anaSecBreakdownTitle: string;
  readonly anaBreakdownEmpty: string;
  readonly anaSecTimingTitle: string;
  readonly anaTimingEmpty: string;
  readonly anaTimingOnTime: string;
  readonly anaTimingFast: string;
  readonly anaTimingLate: string;
  readonly anaTimingSamples: string;
  readonly anaTimingMoreTaps: string;
  readonly anaHistogramCount: string;
  readonly anaApplyOffsetBBtn: string;
  readonly anaUndoOffset: string;
  readonly anaOffsetApplied: string;
  readonly anaOffsetUndone: string;
  readonly anaOffsetAtLimit: string;
  readonly anaOffsetNoChange: string;
  readonly anaSecReplayTitle: string;
  readonly anaExportBtn: string;
  readonly anaImportBtn: string;
  readonly anaVerifyNoChart: string;
  readonly anaVerifyNothingToExport: string;
  readonly anaReplayReady: string;
  readonly anaReplaySaving: string;
  readonly anaReplaySaveFailed: string;
  readonly anaReplayChecking: string;
  readonly anaReplayWrongChart: string;
  readonly anaVerifyExported: string;
  readonly anaVerifyImportErr: string;
  readonly anaVerifyPass: string;
  readonly anaVerifyLegacyPass: string;
  readonly anaVerifyFail: string;
  readonly anaVerifyLegacyFail: string;

  // Input & Controller Drawer
  readonly inpSecDeckTitle: string;
  readonly inpTouchDeckLabel: string;
  readonly inpPollingRateLabel: string;
  readonly inpDiagnostics: string;
  readonly inpSecKbTitle: string;
  readonly inpRemapIdle: string;
  readonly inpLeftBank: string;
  readonly inpRightBank: string;
  readonly inpLane: string;
  readonly inpWideKeys: string;
  readonly inpKeyBinding: string;
  readonly inpRemapListening: string;
  readonly inpRemapConflict: string;
  readonly inpRemapApply: string;
  readonly inpRemapCancelled: string;
  readonly inpRemapSaved: string;
  readonly inpRemapUnassigned: string;
  readonly inpResetSelected: string;
  readonly inpResetKeybindsConfirm: string;
  readonly inpKeysRestored: string;
  readonly inpAirHold: string;
  readonly inpAirAction: string;
  readonly inpIrStepUp: string;
  readonly inpIrStepDown: string;
  readonly inpResetKeybindsBtn: string;
  readonly inpSecHwTitle: string;
  readonly inpWsTitle: string;
  readonly inpHidTitle: string;
  readonly inpHidProfileGeneric: string;
  readonly inpUsbTitle: string;
  readonly inpSerialTitle: string;
  readonly inpConnectBtn: string;
  readonly inpDisconnectBtn: string;
  readonly inpStatusDisconnected: string;
  readonly inpStatusConnected: string;
  readonly inpStatusConnecting: string;
  readonly inpStatusUnavailable: string;
  readonly inpMonitorFmt: string;
  readonly inpStatusDisconnecting: string;
  readonly inpStatusFailed: string;
  readonly inpWsFailed: string;
  readonly inpStatusCancelled: string;
  readonly inpStatusLost: string;
  readonly inpControllerModel: string;
  readonly inpWsAddress: string;
  readonly inpYuancon: string;
  readonly inpVerifyController: string;
  readonly inpSlider: string;
}

export const ZH_CN_DICT: I18nDictionary = {
  resultScore: '分数',
  resultBest: '最高分',
  resultNewRecord: '新纪录',
  resultCombo: '最大连击',
  resultSkill: '技能',
  resultClear: '通过',
  resultFailed: '未通过',
  resultNotes: '音符明细',
  resultSummary: '返回总览',
  resultRetry: '再来一次',
  resultBack: '返回选曲',
  resultActions: '结算操作',
  resultAnnouncement: '{result}。分数 {score}，最大连击 {combo}。',
  // Document & Shell
  pageTitle: 'MuniPlay Studio',
  drawerAriaLabel: '工作台侧栏',
  closeDrawerTitle: '关闭侧栏',
  closeDrawerAria: '关闭侧栏',
  exitTheater: '显示操作栏',
  touchPause: '暂停',
  touchInterrupted: '多指触控中断。可试着关闭系统多指手势，再到「输入」自检。',
  inpTouchTestTitle: '触点自检',
  inpTouchTestPrompt: '同时按住多根手指',
  inpTouchTestStats: '当前 {current} · 最多 {peak} · 中断 {interruptions} 次',
  optTouchJudgement: '触控判定',
  optTouchStroke: '轻划',
  optTouchClassic: '经典',
  optTouchStrokeHelp: '向上或向下轻划触发 AIR，长条自动保持。',
  optTouchCoverage: '每侧加宽',
  optTouchTravel: 'AIR 轻划距离',
  optTouchCalibrate: '校准屏幕尺寸',
  optTouchEstimatedScale: '自动估算',
  optTouchCalibratedScale: '已校准',
  optTouchCalibrationHelp: '横放银行卡，调节横条，让两端与卡片长边对齐。',
  optTouchCalibrationWidth: '横条长度',
  optTouchCalibrationSave: '保存',
  optTouchAirStart: 'AIR 起始高度',
  optTouchAirRange: 'AIR 判定范围',
  optTouchAirReset: '恢复 AIR 默认值',
  rotatePrompt: '横屏后可游玩',
  portraitOverview: '看谱面总览',
  shellLoading: '正在加载…',
  shellLoadingSong: '正在加载《{title}》…',
  shellLoadError: '加载失败。请重新选曲。',
  shellManualKeys: '1–8 击键，空格触发 AIR。',
  shellManualInput: '在「输入」查看当前键位。',
  shellManualTouch: '点按轨道击键，向上滑触发 AIR。',
  shellManualDeck: '点按滑条击键，在两侧滑动触发 AIR。',
  shellManualStroke: '点按轨道击键，上下轻划触发 AIR。',
  shellManualStrokeDeck: '点按滑条击键。AIR 可在轨道上下轻划，或滑动两侧。',
  shellPlayfield: '游玩区',
  dropOverlayTitle: '松开以导入文件',

  // Header Bar
  headerGaugeLabel: '血条',
  headerGaugeBorderTitle: '70% 通关判定线',
  modeAriaLabel: '游玩模式',
  modePlay: '手动',
  modePlayTitle: '手动游玩',
  modeAuto: '自动演奏',
  modeAutoTitle: '自动演奏',
  modeReplay: '回放',
  tabOptions: '设置',
  tabCharts: '曲库',
  tabAnalytics: '统计',
  tabInput: '输入',
  theaterBtn: '隐藏操作栏',
  theaterTitle: '隐藏操作栏',
  localeSwitchTitle: '切换为 English',
  localeSwitchLabel: 'English',
  officialQuickBtn: '选曲',
  officialQuickTitle: '选曲',
  officialQuickHeader: '选曲',
  packsReadingProgress: '曲包导入进度',
  packsEmpty: '曲库为空。导入曲包或试试示例谱面。',
  packsSource: '曲包 · {name}',
  packsReading: '正在读取 {name}…',
  packsChecking: '正在校验 {name}（{done}/{total} 首）…',
  packsSaving: '正在保存 {name}…',
  packsInvalid: '无法导入 {name}。请确认 ZIP 中包含有效谱面。',
  packsDeflateUnavailable: '当前浏览器无法解压 {name}。请更新浏览器，或用「仅存储（不压缩）」方式重新打包 ZIP。',
  packsDeleteFailed: '无法删除「{name}」。请重试。',
  packsDone: '已导入 {count} 首。',
  packsDoneSkipped: '已导入 {count} 首，跳过 {skipped} 首。请检查曲包内容。',
  packsNotSaved: '存储空间不足或无法保存，曲包仅在本次会话可用。',
  packsManage: '管理曲包（{count}）',
  packsSummary: '{name} · {count} 首',
  packsSessionOnly: '仅本次会话',
  packsDelete: '删除',
  packsDeleteName: '删除曲包 {name}',
  packsConfirmDelete: '从此设备的曲库移除「{name}」？',
  packsConfirmReplace: '用新导入的曲包替换「{name}」？',
  packsReplaceCancelled: '已保留原曲包。未导入 {name}。',
  packsRemoved: '已从曲库移除「{name}」。',
  packsGuide: '当前使用节拍引导音。可更换为歌曲音频。',
  libraryNext: '下一页',
  libraryPrevious: '上一页',
  libraryPage: '第 {page} / {pages} 页',
  libraryFirst: '首页',
  libraryLast: '末页',
  libraryClearSearch: '清除搜索',
  officialQuickOpenDrawer: '全部曲目 / 导入谱面',
  songPickerLoading: '正在读取曲库…',
  songPickerEmpty: '曲库为空。打开完整曲库可选示例或导入。',
  songPickerMore: '还有 {count} 首，可在完整曲库查看。',
  shortcutHelp: '快捷键',
  shortcutClose: '关闭快捷键',
  shortcutSpace: '空格',
  shortcutSpacePlayAir: '播放／游玩时 AIR',
  judgementNextRun: '判定设置下局生效。',
  replayJudgementLocked: '回放沿用录制时的判定设置。',
  shortcutPauseInPlay: '暂停游玩',

  // Bottom Dock & Transport
  leftIrWingTitle: '左侧 AIR（上下滑动）',
  rightIrWingTitle: '右侧 AIR（上下滑动）',
  sliderGridAria: '屏幕滑条',
  restartTitle: '重新开始',
  restartAria: '重新开始当前谱面',
  prevBarTitle: '上一小节',
  prevBarAria: '上一小节',
  nextBarTitle: '下一小节',
  nextBarAria: '下一小节',
  scrubberAria: '播放位置',
  scrubberPosition: '{time}，共 {duration}',
  transportPlay: '播放',
  transportPause: '暂停',
  transportMeasure: '第 {bar} 小节',
  loopSection: '区间循环',
  loopABtn: '设起点 A',
  loopBBtn: '设终点 B',
  loopATitle: '在当前位置设起点',
  loopBTitle: '在当前位置设终点',
  loopClearBtn: '清除',
  loopClearTitle: '清除循环区间',
  rateLabel: '倍速',
  rateAria: '练习播放倍速',
  pitchBtn: '保调',
  pitchTitle: '变速时保持原音高',

  // Toast Messages
  toastLoopASet: '起点 {sec} 秒，跳到所需位置后设置 B。',
  toastLoopABActive: 'A-B 循环已启用（{a}s – {b}s）',
  toastLoopBError: '终点至少比起点晚 0.25 秒。',
  toastLoopCleared: '已清除 A-B 循环区间',
  toastPitchOn: '已开启变速保调。',
  toastPitchOff: '音高将随播放倍速变化。',
  toastLoadedDemo: '已选中 {title}。',
  toastLoadedLibrary: '已选中 {title}（{diff} {lv}）。',

  // Options Drawer — Section 1: Scroll & Gameplay
  optSecScrollTitle: '游玩',
  optSpeedLabel: '流速',
  optSearch: '搜索设置',
  optCategoryAria: '设置分类',
  optCategoryModified: '{name}，有改动',
  optSearchEmpty: '没有匹配的设置。试试其他关键词，或清除搜索。',
  optClearSearch: '清除搜索',
  optCancel: '取消',
  optInputResults: '输入',
  optInputResult: '前往输入 · {name}',
  optMirrorLabel: '镜像',
  optTrackSkipLabel: 'Track Skip',
  optTrackSkipDesc: '达不到所选目标时结束本局。',
  trackSkipOff: '关闭',
  trackSkipBest: '本谱最佳',
  trackSkipBorder: '通关线',
  trackSkipS: 'S',
  trackSkipSPlus: 'S+',
  trackSkipSS: 'SS',
  trackSkipSSPlus: 'SS+',
  trackSkipSSS: 'SSS',
  trackSkipSSSPlus: 'SSS+',
  trackSkipFC: 'FC',
  trackSkipAJ: 'AJ',
  trackSkipAJC: 'AJC',

  // Options Drawer — Section 2: Timing & Judge Preset
  optSecTimingTitle: '判定',
  optOffsetALabel: '谱面延迟 A',
  optOffsetBLabel: '判定偏移 B',
  optOffsetADesc: '正值使谱面相对音乐延后。',
  optOffsetBDesc: '正值仅延后判定时机。',
  optWindowTable: '判定窗口（ms）',
  optJudgePresetLabel: '判定预设',
  presetNormal: '标准',
  presetLv1: 'Lv.1',
  presetLv2: 'Lv.2',
  presetLv3: 'Lv.3',
  presetAir: '严格 AIR',
  presetLv2Air: 'Lv.2 + 严格 AIR',
  winColGrade: '判定',
  winColTapHard: 'TAP 严',
  winColTapEasy: 'TAP 宽',
  winColAirUp: 'AIR 上抬',

  // Options Drawer — Section 3: Field & Stage Visuals
  optSecFieldTitle: '画面',
  optQualityLabel: '画质',
  optQualityDesc: '自动按帧率调节。卡顿时可选低或极速。',
  optQualityAuto: '自动',
  optQualityHigh: '高',
  optQualityMedium: '中',
  optQualityLow: '低',
  optQualityMinimal: '极速',
  optQualityPending: '已选择画质，暂停播放后生效。',
  performanceTitle: '性能诊断',
  performanceGpuTiming: 'GPU 计时',
  performanceGpuTimingDesc: '排查渲染卡顿时开启，会增加少量开销。',
  performanceDebugOverlay: '游玩时显示性能数据',
  performanceDebugOverlayDesc: '显示帧率与渲染耗时，并开启 GPU 计时。',
  performanceClockError: '音频时钟误差',
  performanceNoSample: '播放后可查看性能信息。',
  performanceCopy: '复制性能信息',
  performanceCopied: '已复制',
  performanceCopyFailed: '复制失败，可手动选择文本复制。',
  performanceUnknown: '未知',
  performanceVersion: '应用版本',
  performanceEngine: '浏览器内核',
  performanceDevice: '设备型号',
  performanceGpu: 'GPU',
  performanceBackend: '渲染后端',
  performanceQuality: '所选档 / 实际档',
  performanceCanvas: '场地画布',
  performanceInternal: '场地内部分辨率',
  performanceHud: 'HUD 分辨率',
  performanceMsaa: 'MSAA 样本数',
  performanceRaf: 'rAF 频率',
  performancePresent: '呈现频率',
  performanceP95: '帧间隔 P95',
  performanceLongFrames: '长帧占比',
  performanceFrameTime: 'CPU / HUD / GPU 耗时',
  performanceViewport: 'CSS 视口 / DPR',
  optArcadeHudLabel: '街机界面',
  optArcadeHudDesc: '显示街机信息栏、血条和分数。',
  optArcadeWingLabel: '角色与企鹅',
  optHudFrameThemeLabel: '街机界面主题',
  hudThemeMate: 'CHUNITHM Mate',
  hudThemeVerse: 'CHUNITHM VERSE',
  hudThemeSun: 'CHUNITHM SUN',
  optOfficialStageLabel: '舞台背景',
  stageAutoOption: '跟随曲目',
  optSecProfileTitle: '装扮',
  optPlayerNameLabel: '玩家名',
  optPlayerNameDesc: '最多 {max} 个字符。留空使用 {name}。',
  optCharacterLabel: '角色',
  optCharacterImageLabel: '差分立绘',
  optSkillLabel: '技能',
  optSkillGradeLabel: '技能等级',
  optAvatarLabel: '企鹅装扮',
  optAvatarWear: '企鹅服装',
  optAvatarHead: '企鹅头饰',
  optAvatarFace: '企鹅脸部',
  optAvatarSkin: '企鹅皮肤',
  optAvatarItem: '企鹅道具',
  optAvatarFront: '企鹅前景',
  optAvatarBack: '企鹅背景',
  optPenguin: '中二企鹅',
  optRankImage: '等级 {rank}',
  optNoSkill: '无技能',
  optNameplateLabel: '姓名框',
  optTitleLabel: '称号',
  optVoiceLabel: '系统语音',
  optProfileDefault: '默认',
  openingTrackStart: 'TRACK START',
  loadSearchPlaceholder: '搜索曲名、曲师、难度或等级',
  loadNoResults: '没有匹配的曲目。试试部分曲名或清除搜索。',
  optFieldWallLabel: '挡板高度',
  optFieldWallOff: '关闭',
  optFieldWallSkinLabel: '挡板样式',
  fieldWallSkin0001: '深灰',
  fieldWallSkin0002: '晴空',
  fieldWallSkin0003: '夜幕',
  optFieldColorLabel: '轨道亮度',
  optGuideLineLabel: '分轨线',
  optGuideLineAria: '分轨线',
  optGuideLineOff: '关闭',
  optNoteThicknessLabel: '音符厚度',
  optStagePaletteLabel: '备用配色',

  // Options Drawer — Section 4: Judgement display
  optJudgePosLabel: '判定文字位置',
  optJudgePosAria: '判定文字高度位置',
  judgePos0: '下',
  judgePos1: '中',
  judgePos2: '上',
  judgePos3: '天',
  optJudgeDetailLabel: '判定文字与 FAST / LATE',
  judgeTierAll: '两者',
  judgeTierJudge: '判定',
  judgeTierFastLate: 'FAST/LATE',
  judgeTierOff: '关闭',
  optShowJhvLabel: '区分 JHV / JC',
  optShowJhvDesc: '开启后，JHV 与 JC 分色，只有 JC 显示 FAST / LATE。',
  optFieldInfoLabel: '轨道中央信息',
  optFieldInfoDesc: 'BEST 使用本机保存的常速手动成绩。',
  fieldInfoOff: '关闭',
  fieldInfoCombo: '连击',
  fieldInfoScore: '当前分数',
  fieldInfoScoreMinus: '最高可达分数',
  fieldInfoBorderS: 'S 线余量',
  fieldInfoBorderSPlus: 'S+ 线余量',
  fieldInfoBorderSS: 'SS 线余量',
  fieldInfoBorderSSPlus: 'SS+ 线余量',
  fieldInfoBorderSSS: 'SSS 线余量',
  fieldInfoBorderSSSPlus: 'SSS+ 线余量',
  fieldInfoBest: '本谱最佳余量',
  fieldInfoFastLate: 'FAST / LATE 计数',

  // Options Drawer — Section 5: Audio & SE
  optSecAudioTitle: '声音',
  optBgmVolLabel: '音乐音量',
  optMasterSeLabel: '总音效音量',
  optGuideSeLabel: '引导音',
  optTapSeLabel: 'TAP 音量',
  optExTapSeLabel: 'ExTAP 音量',
  optSlideHoldSeLabel: 'SLIDE / HOLD 音量',
  optAirSeLabel: 'AIR 音量',
  optFlickSeLabel: 'FLICK 音量',
  optSkillSeLabel: '技能与追加判定音',
  optAppendSeLabel: '追加判定音',
  appendSeSkill: '技能计数变化',
  appendSeOff: '关闭',
  appendSeMiss: '仅 MISS',
  appendSeAttack: 'ATTACK 及以下',
  appendSeJustice: 'JUSTICE 及以下',
  appendSeAll: '所有非 JHV 判定',
  optSePresetLabel: '打击音预设',
  optSeTestBtn: '试听打击音',
  optResetAllBtn: '恢复全部设置',
  optIndividualSe: '各类音效',
  optResetItem: '恢复默认',
  optResetNamed: '恢复默认 · {name}',
  optResetAllConfirm: '恢复游玩、判定、画面、声音和装扮的默认设置？触控判定和玩家名也会重置，屏幕校准保留。',
  sliderResetTitle: '双击滑块或数值恢复默认值',

  // Charts Drawer (Loader Panel)
  chartsLibraryLoadFailed: '无法加载《{title}》。请重试或选择另一张谱。',
  chartsLoadSuperseded: '已选了其他谱面。可重新选择《{title}》。',
  chartsOfficialAttachBgm: '更换音频',
  chartsAddAudio: '添加音频',
  chartsNoAudio: '无音频',
  chartsGuideAudio: '节拍引导音',
  chartsAudioTarget: '音频当前作用于《{title}》 {diff}',
  chartsAudioNeedsChart: '请先选谱，再添加音频。',
  chartsAudioTargetChanged: '《{title}》已切走。请选回原谱再添加音频。',
  chartsAudioInvalid: '无法播放 {name}。请换一个音频文件。',
  chartsAudioFile: '当前音频：{name}',
  chartsAudioSong: '当前使用曲库音频。',
  chartsAudioSilent: '当前无歌曲音频。',
  chartsAudioDemo: '当前使用示例音频。',
  chartsAudioChoose: '为《{title}》选一个音频。',
  chartsAudioWaiting: '已为《{title}》暂存音频。请补齐对应谱面。',
  chartsSecDemosTitle: '示例谱面',
  chartsDemoFormats: '其他谱面格式',
  demoPrismSubtitle: '多种音符',
  demoParallaxSubtitle: '变速与倒流',
  demoHyperionSubtitle: '高密度谱面',
  chartsLoadDemoBtn: '选用',
  chartsDropzoneDesc: '可拖入 ZIP 曲包、谱面、曲目信息或音频。',
  chartsSelectFilesBtn: '导入文件',
  chartsSelectFolderBtn: '导入文件夹',
  chartsSecFumenTitle: '已导入的谱面',
  chartsFumenMissing: '缺少 {name}。请选择对应谱面。',
  chartsFileUnsupported: '不支持 {name} 的文件格式。请选择谱面、音频或 ZIP 曲包。',
  chartsFileUnreadable: '无法读取 {name}。请重新选择该文件。',
  chartsFileInvalid: '无法解析谱面 {name}。请检查内容后重试。',
  chartsMetadataInvalid: '无法读取 {name} 的曲目信息。请检查对应谱面是否已填写。',
  chartsImportFailed: '导入中断。请重新选择文件。',
  chartsFilesReading: '正在读取本地文件…',
  chartsStatusBgm: '《{title}》已使用 {name}。点播放可试听。',
  chartsStatusLoaded: '已加载《{name}》。点播放开始。',
  chartsSecStatsTitle: '谱面概况',
  statJudges: '总物量',
  statDuration: '时长',
  statSoflan: '变速范围',
  localChartArtist: '本地谱面',

  // Analytics Drawer
  anaSecBreakdownTitle: '判定统计',
  anaBreakdownEmpty: '开始游玩后可查看判定次数。',
  anaSecTimingTitle: '击键早晚',
  anaTimingEmpty: '手动打中 TAP、ExTAP 或长条起点后，可查看击键早晚。',
  anaTimingOnTime: '平均击键时机接近 0 ms。',
  anaTimingFast: '平均早 {ms} ms',
  anaTimingLate: '平均晚 {ms} ms',
  anaTimingSamples: '手动击键 {count} 次',
  anaTimingMoreTaps: '再击中 {count} 个 TAP，即可查看偏移建议。',
  anaHistogramCount: '峰值 {count} 次',
  anaApplyOffsetBBtn: '应用偏移 B：{old} → {next} ms',
  anaUndoOffset: '撤销偏移',
  anaOffsetApplied: '偏移已改为 {offset} ms。继续游玩可获得新建议。',
  anaOffsetUndone: '已恢复 {offset} ms。继续游玩可获得新建议。',
  anaOffsetAtLimit: '偏移已达上限（{offset} ms）。可在设置中检查同步。',
  anaOffsetNoChange: '当前偏移 {offset} ms，无需调整。',
  anaSecReplayTitle: '回放',
  anaExportBtn: '保存本局回放',
  anaImportBtn: '打开回放',
  anaVerifyNoChart: '先加载谱面，再打开或录制回放。',
  anaVerifyNothingToExport: '完成一局手动游玩后即可保存。',
  anaReplayReady: '本局回放可保存。',
  anaReplaySaving: '正在准备保存回放…',
  anaReplaySaveFailed: '保存回放失败。请重试。',
  anaReplayChecking: '正在检查回放…',
  anaReplayWrongChart: '回放与当前谱面不匹配。请选择录制时的谱面和难度。',
  anaVerifyExported: '已发起保存。按系统提示选择位置，或查看下载。',
  anaVerifyImportErr: '无法打开 {name}。请选择 MuniPlay 保存的回放。',
  anaVerifyPass: '分数 {score}、最大连击 {maxCombo} 和判定次数一致。点播放查看回放。',
  anaVerifyLegacyPass: '旧回放无法确认谱面身份。分数 {score}、最大连击 {maxCombo} 和判定次数一致，可播放。',
  anaVerifyFail: '分数、最大连击或判定次数不一致。请检查谱面版本或重新录制。',
  anaVerifyLegacyFail: '旧回放无法确认谱面身份，且与当前谱面的校验结果不一致。',

  // Input & Controller Drawer
  inpSecDeckTitle: '触摸',
  inpTouchDeckLabel: '屏幕滑条',
  inpPollingRateLabel: '输入轮询率',
  inpDiagnostics: '输入诊断',
  inpSecKbTitle: '键盘',
  inpRemapIdle: '选一个位置或 AIR 动作改键。',
  inpLeftBank: '左半 · 1–8',
  inpRightBank: '右半 · 9–16',
  inpLane: '轨道 {lane}',
  inpWideKeys: '双轨快捷键',
  inpKeyBinding: '{action} · {keys}',
  inpRemapListening: '按下「{action}」的新键，或按 Esc 取消。',
  inpRemapConflict: '{key} 已分配给「{action}」。要改绑吗？',
  inpRemapApply: '改绑',
  inpRemapCancelled: '已取消。选一个位置可继续改键。',
  inpRemapSaved: '{action}已绑定为 {keys}。',
  inpRemapUnassigned: '{action}已恢复为未绑定。',
  inpResetSelected: '恢复默认 · {action}',
  inpResetKeybindsConfirm: '恢复所有键盘和 AIR 键位？',
  inpKeysRestored: '已恢复默认键位。',
  inpAirHold: '持续 AIR',
  inpAirAction: 'AIR ACTION',
  inpIrStepUp: 'AIR 抬高',
  inpIrStepDown: 'AIR 降低',
  inpResetKeybindsBtn: '恢复默认键位',
  inpSecHwTitle: '手台',
  inpWsTitle: 'Brokenithm',
  inpHidTitle: 'Tasoller / 源控',
  inpHidProfileGeneric: '通用手台',
  inpUsbTitle: 'Tasoller',
  inpSerialTitle: 'SEGA Slider / OpeNITHM',
  inpConnectBtn: '连接',
  inpDisconnectBtn: '断开',
  inpStatusDisconnected: '已断开。可随时重新连接。',
  inpStatusConnected: '已连接',
  inpStatusConnecting: '正在连接…',
  inpStatusUnavailable: '当前浏览器不支持此接口。可换浏览器或试用其他输入方式。',
  inpMonitorFmt: '滑条 0x{hex} · AIR {air}',
  inpStatusDisconnecting: '正在断开…',
  inpStatusFailed: '连接失败。请重新插入手台后重试。',
  inpWsFailed: '无法连接。请确认 Brokenithm 已启动，检查地址后重试。',
  inpStatusCancelled: '已取消选设备。点「连接」可重试。',
  inpStatusLost: '手台连接已中断。检查设备后重新连接。',
  inpControllerModel: '手台型号',
  inpWsAddress: 'Brokenithm 地址',
  inpYuancon: '源控 CHUNITHM',
  inpVerifyController: '按一下滑条，再抬手，确认两处都有反应。',
  inpSlider: '滑条',
};

export const EN_DICT: I18nDictionary = {
  resultScore: 'Score',
  resultBest: 'Best score',
  resultNewRecord: 'New record',
  resultCombo: 'Max combo',
  resultSkill: 'Skill',
  resultClear: 'CLEAR',
  resultFailed: 'FAILED',
  resultNotes: 'Note details',
  resultSummary: 'Summary',
  resultRetry: 'Play again',
  resultBack: 'Back to songs',
  resultActions: 'Result actions',
  resultAnnouncement: '{result}. Score {score}, max combo {combo}.',
  // Document & Shell
  pageTitle: 'MuniPlay Studio',
  drawerAriaLabel: 'Studio sidebar',
  closeDrawerTitle: 'Close sidebar',
  closeDrawerAria: 'Close sidebar',
  exitTheater: 'Show controls',
  touchPause: 'Pause',
  touchInterrupted: 'Multi-touch was interrupted. Try turning off system gestures, then use the touch test in Input.',
  inpTouchTestTitle: 'Touch test',
  inpTouchTestPrompt: 'Hold several fingers here',
  inpTouchTestStats: 'Active {current} · Peak {peak} · Interruptions {interruptions}',
  optTouchJudgement: 'Touch judgement',
  optTouchStroke: 'Stroke',
  optTouchClassic: 'Classic',
  optTouchStrokeHelp: 'Swipe up or down for AIR. AIR holds stay active after you lift your finger.',
  optTouchCoverage: 'Extra width per side',
  optTouchTravel: 'AIR stroke distance',
  optTouchCalibrate: 'Calibrate screen size',
  optTouchEstimatedScale: 'Automatic',
  optTouchCalibratedScale: 'Calibrated',
  optTouchCalibrationHelp: 'Place a bank card horizontally on the screen. Adjust the bar to match the long edge.',
  optTouchCalibrationWidth: 'Bar length',
  optTouchCalibrationSave: 'Save',
  optTouchAirStart: 'AIR start height',
  optTouchAirRange: 'AIR range',
  optTouchAirReset: 'Reset AIR settings',
  rotatePrompt: 'Rotate to landscape to play',
  portraitOverview: 'View chart overview',
  shellLoading: 'Loading…',
  shellLoadingSong: 'Loading {title}…',
  shellLoadError: 'Loading failed. Choose a song to try again.',
  shellManualKeys: 'Hit with 1–8. Press Space for AIR.',
  shellManualInput: 'See Input for your key bindings.',
  shellManualTouch: 'Tap the lanes. Slide up for AIR.',
  shellManualDeck: 'Tap the slider. Slide on either side for AIR.',
  shellManualStroke: 'Tap the lanes. Swipe up or down for AIR.',
  shellManualStrokeDeck: 'Tap the slider. For AIR, swipe up or down on the lanes or slide on either side.',
  shellPlayfield: 'Playfield',
  dropOverlayTitle: 'Drop to import files',

  // Header Bar
  headerGaugeLabel: 'GAUGE',
  headerGaugeBorderTitle: '70% Clear Border',
  modeAriaLabel: 'Play mode',
  modePlay: 'Manual',
  modePlayTitle: 'Manual play',
  modeAuto: 'Autoplay',
  modeAutoTitle: 'Autoplay',
  modeReplay: 'Replay',
  tabOptions: 'Settings',
  tabCharts: 'Library',
  tabAnalytics: 'Stats',
  tabInput: 'Input',
  theaterBtn: 'Hide controls',
  theaterTitle: 'Hide controls',
  localeSwitchTitle: 'Switch to 简体中文',
  localeSwitchLabel: '简体中文',
  officialQuickBtn: 'Songs',
  officialQuickTitle: 'Choose a song',
  officialQuickHeader: 'Choose a song',
  packsReadingProgress: 'Song pack import progress',
  packsEmpty: 'Your library is empty. Import a song pack or try a demo.',
  packsSource: 'Pack · {name}',
  packsReading: 'Reading {name}…',
  packsChecking: 'Checking {name} ({done}/{total} songs)…',
  packsSaving: 'Saving {name}…',
  packsInvalid: 'Could not import {name}. Check that the ZIP contains valid charts.',
  packsDeflateUnavailable: 'This browser cannot decompress {name}. Update your browser or recreate the ZIP with Store (no compression).',
  packsDeleteFailed: 'Could not remove “{name}”. Try again.',
  packsDone: 'Songs added: {count}.',
  packsDoneSkipped: 'Added {count} songs and skipped {skipped}. Check the song pack.',
  packsNotSaved: 'Storage is full or unavailable. This pack is available for this session.',
  packsManage: 'Manage song packs ({count})',
  packsSummary: '{name} · {count} songs',
  packsSessionOnly: 'This session',
  packsDelete: 'Delete',
  packsDeleteName: 'Delete song pack {name}',
  packsConfirmDelete: 'Remove “{name}” from this device’s library?',
  packsConfirmReplace: 'Replace the existing “{name}” pack with this import?',
  packsReplaceCancelled: 'Kept the existing pack and skipped {name}.',
  packsRemoved: 'Removed “{name}” from the library.',
  packsGuide: 'Using a guide track. You can replace it with the song audio.',
  libraryNext: 'Next page',
  libraryPrevious: 'Previous page',
  libraryPage: 'Page {page} of {pages}',
  libraryFirst: 'First page',
  libraryLast: 'Last page',
  libraryClearSearch: 'Clear search',
  officialQuickOpenDrawer: 'All songs / Import charts',
  songPickerLoading: 'Loading the song library…',
  songPickerEmpty: 'Open the library to choose a demo or import charts.',
  songPickerMore: '{count} more in the full library.',
  shortcutHelp: 'Keyboard shortcuts',
  shortcutClose: 'Close keyboard shortcuts',
  shortcutSpace: 'Space',
  shortcutSpacePlayAir: 'Play / AIR during play',
  judgementNextRun: 'Judgement settings apply on the next run.',
  replayJudgementLocked: 'This replay uses its recorded judgement settings.',
  shortcutPauseInPlay: 'Pause gameplay',

  // Bottom Dock & Transport
  leftIrWingTitle: 'Left AIR (drag up or down)',
  rightIrWingTitle: 'Right AIR (drag up or down)',
  sliderGridAria: 'On-screen slider',
  restartTitle: 'Restart',
  restartAria: 'Restart chart',
  prevBarTitle: 'Previous measure',
  prevBarAria: 'Previous measure',
  nextBarTitle: 'Next measure',
  nextBarAria: 'Next measure',
  scrubberAria: 'Playback position',
  scrubberPosition: '{time} of {duration}',
  transportPlay: 'Play',
  transportPause: 'Pause',
  transportMeasure: 'Bar {bar}',
  loopSection: 'Loop section',
  loopABtn: 'Set start A',
  loopBBtn: 'Set end B',
  loopATitle: 'Set start at current position',
  loopBTitle: 'Set end at current position',
  loopClearBtn: 'Clear',
  loopClearTitle: 'Clear loop section',
  rateLabel: 'RATE',
  rateAria: 'Playback rate',
  pitchBtn: 'Pitch',
  pitchTitle: 'Keep original pitch at this speed',

  // Toast Messages
  toastLoopASet: 'Start set at {sec}s. Seek to the end and set B.',
  toastLoopABActive: 'Loop A–B active ({a}s – {b}s)',
  toastLoopBError: 'Set the end at least 0.25 seconds after the start.',
  toastLoopCleared: 'A–B Loop cleared',
  toastPitchOn: 'Pitch stays the same when speed changes.',
  toastPitchOff: 'Pitch changes with playback speed.',
  toastLoadedDemo: 'Selected {title}.',
  toastLoadedLibrary: 'Selected {title} ({diff} {lv}).',

  // Options Drawer — Section 1: Scroll & Gameplay
  optSecScrollTitle: 'Play',
  optSpeedLabel: 'Note speed',
  optSearch: 'Search settings',
  optCategoryAria: 'Setting categories',
  optCategoryModified: '{name}, modified',
  optSearchEmpty: 'No matching settings. Try another term or clear the search.',
  optClearSearch: 'Clear search',
  optCancel: 'Cancel',
  optInputResults: 'Input',
  optInputResult: 'Open Input · {name}',
  optMirrorLabel: 'Mirror',
  optTrackSkipLabel: 'Track Skip',
  optTrackSkipDesc: 'End the run when the selected goal is out of reach.',
  trackSkipOff: 'Off',
  trackSkipBest: 'Personal best',
  trackSkipBorder: 'Clear border',
  trackSkipS: 'S',
  trackSkipSPlus: 'S+',
  trackSkipSS: 'SS',
  trackSkipSSPlus: 'SS+',
  trackSkipSSS: 'SSS',
  trackSkipSSSPlus: 'SSS+',
  trackSkipFC: 'FC',
  trackSkipAJ: 'AJ',
  trackSkipAJC: 'AJC',

  // Options Drawer — Section 2: Timing & Judge Preset
  optSecTimingTitle: 'Timing',
  optOffsetALabel: 'Chart offset A',
  optOffsetBLabel: 'Judgement offset B',
  optOffsetADesc: 'Positive values delay the chart relative to music.',
  optOffsetBDesc: 'Positive values shift the judgement timing later.',
  optWindowTable: 'Timing windows (ms)',
  optJudgePresetLabel: 'Judgement preset',
  presetNormal: 'Normal',
  presetLv1: 'Lv.1',
  presetLv2: 'Lv.2',
  presetLv3: 'Lv.3',
  presetAir: 'Strict AIR',
  presetLv2Air: 'Lv.2 + strict AIR',
  winColGrade: 'Grade',
  winColTapHard: 'TAP strict',
  winColTapEasy: 'TAP lenient',
  winColAirUp: 'AIR up',

  // Options Drawer — Section 3: Field & Stage Visuals
  optSecFieldTitle: 'Display',
  optQualityLabel: 'Graphics quality',
  optQualityDesc: 'Auto adapts to frame rate. Try Low or Minimal if play stutters.',
  optQualityAuto: 'Auto',
  optQualityHigh: 'High',
  optQualityMedium: 'Medium',
  optQualityLow: 'Low',
  optQualityMinimal: 'Fastest',
  optQualityPending: 'Quality selected. Pause playback to apply it.',
  performanceTitle: 'Performance diagnostics',
  performanceGpuTiming: 'GPU timing',
  performanceGpuTimingDesc: 'Enable to investigate rendering stutter. Adds a little overhead.',
  performanceDebugOverlay: 'Show performance during play',
  performanceDebugOverlayDesc: 'Show frame rates and render times. Also enables GPU timing.',
  performanceClockError: 'Audio clock error',
  performanceNoSample: 'Play a chart to see performance info.',
  performanceCopy: 'Copy performance info',
  performanceCopied: 'Copied',
  performanceCopyFailed: 'Copy failed. Select the text to copy it manually.',
  performanceUnknown: 'Unknown',
  performanceVersion: 'App version',
  performanceEngine: 'Browser engine',
  performanceDevice: 'Device model',
  performanceGpu: 'GPU',
  performanceBackend: 'Renderer',
  performanceQuality: 'Selected / active quality',
  performanceCanvas: 'Field canvas',
  performanceInternal: 'Internal field resolution',
  performanceHud: 'HUD resolution',
  performanceMsaa: 'MSAA samples',
  performanceRaf: 'rAF rate',
  performancePresent: 'Present rate',
  performanceP95: 'Frame interval P95',
  performanceLongFrames: 'Long frames',
  performanceFrameTime: 'CPU / HUD / GPU time',
  performanceViewport: 'CSS viewport / DPR',
  optArcadeHudLabel: 'Arcade HUD',
  optArcadeHudDesc: 'Show the arcade status bar, gauge and score.',
  optArcadeWingLabel: 'Character and penguin',
  optHudFrameThemeLabel: 'Arcade HUD theme',
  hudThemeMate: 'CHUNITHM Mate',
  hudThemeVerse: 'CHUNITHM VERSE',
  hudThemeSun: 'CHUNITHM SUN',
  optOfficialStageLabel: 'Stage backdrop',
  stageAutoOption: 'Match song',
  optSecProfileTitle: 'Profile',
  optPlayerNameLabel: 'Player name',
  optPlayerNameDesc: 'Up to {max} characters. Leave blank for {name}.',
  optCharacterLabel: 'Character',
  optCharacterImageLabel: 'Alternate art',
  optSkillLabel: 'Skill',
  optSkillGradeLabel: 'Skill level',
  optAvatarLabel: 'Penguin outfit',
  optAvatarWear: 'Penguin clothing',
  optAvatarHead: 'Penguin headwear',
  optAvatarFace: 'Penguin face',
  optAvatarSkin: 'Penguin skin',
  optAvatarItem: 'Penguin item',
  optAvatarFront: 'Penguin foreground',
  optAvatarBack: 'Penguin background',
  optPenguin: 'CHUNITHM Penguin',
  optRankImage: 'Rank {rank}',
  optNoSkill: 'No skill',
  optNameplateLabel: 'Nameplate',
  optTitleLabel: 'Title',
  optVoiceLabel: 'System voice',
  optProfileDefault: 'Default',
  openingTrackStart: 'TRACK START',
  loadSearchPlaceholder: 'Search title, artist, difficulty or level',
  loadNoResults: 'No matching songs. Try part of a title or clear the search.',
  optFieldWallLabel: 'Lane cover height',
  optFieldWallOff: 'Off',
  optFieldWallSkinLabel: 'Lane cover style',
  fieldWallSkin0001: 'Dark gray',
  fieldWallSkin0002: 'Clear sky',
  fieldWallSkin0003: 'Nightfall',
  optFieldColorLabel: 'Lane brightness',
  optGuideLineLabel: 'Lane guides',
  optGuideLineAria: 'Lane guides',
  optGuideLineOff: 'OFF',
  optNoteThicknessLabel: 'Note Thickness',
  optStagePaletteLabel: 'Fallback colors',

  // Options Drawer — Section 4: Judgement display
  optJudgePosLabel: 'Judge Pos',
  optJudgePosAria: 'Judge position',
  judgePos0: 'Low',
  judgePos1: 'Mid',
  judgePos2: 'High',
  judgePos3: 'Sky',
  optJudgeDetailLabel: 'Judgement & FAST/LATE',
  judgeTierAll: 'Both',
  judgeTierJudge: 'Judge',
  judgeTierFastLate: 'FAST/LATE',
  judgeTierOff: 'OFF',
  optShowJhvLabel: 'Distinguish JHV / JC',
  optShowJhvDesc: 'Show JHV and JC separately. Only JC can show FAST / LATE.',
  optFieldInfoLabel: 'On-lane display',
  optFieldInfoDesc: 'BEST uses full-speed manual scores saved on this device.',
  fieldInfoOff: 'Off',
  fieldInfoCombo: 'Combo',
  fieldInfoScore: 'Current score',
  fieldInfoScoreMinus: 'Maximum possible score',
  fieldInfoBorderS: 'S margin',
  fieldInfoBorderSPlus: 'S+ margin',
  fieldInfoBorderSS: 'SS margin',
  fieldInfoBorderSSPlus: 'SS+ margin',
  fieldInfoBorderSSS: 'SSS margin',
  fieldInfoBorderSSSPlus: 'SSS+ margin',
  fieldInfoBest: 'Personal best margin',
  fieldInfoFastLate: 'FAST/LATE count',

  // Options Drawer — Section 5: Audio & SE
  optSecAudioTitle: 'Sound',
  optBgmVolLabel: 'Music volume',
  optMasterSeLabel: 'Sound effects volume',
  optGuideSeLabel: 'Guide sounds',
  optTapSeLabel: 'TAP',
  optExTapSeLabel: 'ExTAP',
  optSlideHoldSeLabel: 'SLIDE / HOLD',
  optAirSeLabel: 'AIR',
  optFlickSeLabel: 'FLICK',
  optSkillSeLabel: 'Skill & extra judgement sounds',
  optAppendSeLabel: 'Extra judgement sounds',
  appendSeSkill: 'Skill counter',
  appendSeOff: 'Off',
  appendSeMiss: 'MISS Only',
  appendSeAttack: 'ATTACK & Below',
  appendSeJustice: 'JUSTICE & Below',
  appendSeAll: 'All Non-JHV',
  optSePresetLabel: 'Hit sound preset',
  optSeTestBtn: 'Preview hit sound',
  optResetAllBtn: 'Reset all settings',
  optIndividualSe: 'Individual sound levels',
  optResetItem: 'Reset',
  optResetNamed: 'Reset {name} to default',
  optResetAllConfirm: 'Reset Play, Timing, Display, Sound, Profile and touch judgement? This resets your player name and keeps screen calibration.',
  sliderResetTitle: 'Double-click to reset to default',

  // Charts Drawer (Loader Panel)
  chartsLibraryLoadFailed: 'Could not load {title}. Try again or choose another chart.',
  chartsLoadSuperseded: 'Another chart was selected. Choose {title} again to load it.',
  chartsOfficialAttachBgm: 'Replace audio',
  chartsAddAudio: 'Add audio',
  chartsNoAudio: 'No audio',
  chartsGuideAudio: 'Guide track',
  chartsAudioTarget: 'Audio target: {title} {diff}',
  chartsAudioNeedsChart: 'Choose a chart before adding audio.',
  chartsAudioTargetChanged: 'Audio was not changed for {title}. Reselect that chart and try again.',
  chartsAudioInvalid: 'Could not play {name}. Choose another audio file.',
  chartsAudioFile: 'Current audio: {name}',
  chartsAudioSong: 'Using the library audio.',
  chartsAudioSilent: 'No song audio loaded.',
  chartsAudioDemo: 'Using the demo audio.',
  chartsAudioChoose: 'Choose an audio file for {title}.',
  chartsAudioWaiting: 'Audio for {title} is ready. Choose its matching chart.',
  chartsSecDemosTitle: 'Demo charts',
  chartsDemoFormats: 'Chart formats',
  demoPrismSubtitle: 'Note variety',
  demoParallaxSubtitle: 'Speed changes and reverse scroll',
  demoHyperionSubtitle: 'High-density chart',
  chartsLoadDemoBtn: 'Select',
  chartsDropzoneDesc: 'Drop ZIP packs, charts, song details or audio here.',
  chartsSelectFilesBtn: 'Import files',
  chartsSelectFolderBtn: 'Import folder',
  chartsSecFumenTitle: 'Imported charts',
  chartsFumenMissing: 'Missing {name}. Choose the matching chart.',
  chartsFileUnsupported: 'Unsupported file: {name}. Choose a chart, audio file or ZIP song pack.',
  chartsFileUnreadable: 'Could not read {name}. Select the file again.',
  chartsFileInvalid: 'Could not read the chart in {name}. Check its contents and try again.',
  chartsMetadataInvalid: 'Could not read song details from {name}. Check that it lists the matching charts.',
  chartsImportFailed: 'Import interrupted. Choose the files again.',
  chartsFilesReading: 'Reading local files…',
  chartsStatusBgm: '{title} now uses {name}. Press Play to listen.',
  chartsStatusLoaded: 'Loaded {name}. Press Play to start.',
  chartsSecStatsTitle: 'Chart summary',
  statJudges: 'Total',
  statDuration: 'Duration',
  statSoflan: 'Scroll speed range',
  localChartArtist: 'Local Chart',

  // Analytics Drawer
  anaSecBreakdownTitle: 'Judgements',
  anaBreakdownEmpty: 'Start playing to see judgement counts.',
  anaSecTimingTitle: 'Hit timing',
  anaTimingEmpty: 'Hit TAP, ExTAP or long-note starts in manual play to see your timing.',
  anaTimingOnTime: 'Your average hit timing is close to 0 ms.',
  anaTimingFast: 'Average: {ms} ms early',
  anaTimingLate: 'Average: {ms} ms late',
  anaTimingSamples: 'Manual hits: {count}',
  anaTimingMoreTaps: 'Hit {count} more TAP notes for an offset suggestion.',
  anaHistogramCount: 'Peak: {count} hits',
  anaApplyOffsetBBtn: 'Apply offset B · {old} → {next} ms',
  anaUndoOffset: 'Undo offset',
  anaOffsetApplied: 'Offset set to {offset} ms. Keep playing for a new suggestion.',
  anaOffsetUndone: 'Restored {offset} ms. Keep playing for a new suggestion.',
  anaOffsetAtLimit: 'Offset is at its limit ({offset} ms). Check timing in Settings.',
  anaOffsetNoChange: 'Keep the current offset of {offset} ms.',
  anaSecReplayTitle: 'Replay',
  anaExportBtn: 'Save this replay',
  anaImportBtn: 'Open replay',
  anaVerifyNoChart: 'Load a chart to open or record a replay.',
  anaVerifyNothingToExport: 'Finish a manual run to save its replay.',
  anaReplayReady: 'This run is ready to save.',
  anaReplaySaving: 'Preparing the replay for saving…',
  anaReplaySaveFailed: 'Could not save the replay. Try again.',
  anaReplayChecking: 'Checking the replay…',
  anaReplayWrongChart: 'This replay is for a different chart. Load the chart and difficulty used to record it.',
  anaVerifyExported: 'Save started. Follow the system prompt or check your downloads.',
  anaVerifyImportErr: 'Could not open {name}. Choose a replay saved by MuniPlay.',
  anaVerifyPass: 'Score {score}, max combo {maxCombo} and judgement counts match. Press Play to watch.',
  anaVerifyLegacyPass: 'Chart identity is unconfirmed for this older replay. Score {score}, max combo {maxCombo} and judgement counts match. Press Play to watch.',
  anaVerifyFail: 'Score, max combo or judgement counts differ. Check the chart version or record a new replay.',
  anaVerifyLegacyFail: 'Chart identity is unconfirmed for this older replay, and the results differ on the current chart.',

  // Input & Controller Drawer
  inpSecDeckTitle: 'Touch',
  inpTouchDeckLabel: 'On-screen slider',
  inpPollingRateLabel: 'Input polling rate',
  inpDiagnostics: 'Input diagnostics',
  inpSecKbTitle: 'Keyboard',
  inpRemapIdle: 'Select a lane or AIR action to change its key.',
  inpLeftBank: 'Left · 1–8',
  inpRightBank: 'Right · 9–16',
  inpLane: 'Lane {lane}',
  inpWideKeys: 'Two-lane shortcuts',
  inpKeyBinding: '{action} · {keys}',
  inpRemapListening: 'Press a new key for {action}, or Esc to cancel.',
  inpRemapConflict: '{key} is assigned to {action}. Reassign it?',
  inpRemapApply: 'Reassign',
  inpRemapCancelled: 'Cancelled. Select a lane or action to make another change.',
  inpRemapSaved: '{action} is now bound to {keys}.',
  inpRemapUnassigned: '{action} restored to unassigned.',
  inpResetSelected: 'Reset {action}',
  inpResetKeybindsConfirm: 'Restore all default keyboard and AIR bindings?',
  inpKeysRestored: 'Default key bindings restored.',
  inpAirHold: 'Hold AIR',
  inpAirAction: 'AIR ACTION',
  inpIrStepUp: 'Raise AIR',
  inpIrStepDown: 'Lower AIR',
  inpResetKeybindsBtn: 'Reset key bindings',
  inpSecHwTitle: 'Controllers',
  inpWsTitle: 'Brokenithm',
  inpHidTitle: 'Tasoller / Yuancon',
  inpHidProfileGeneric: 'Generic controller',
  inpUsbTitle: 'Tasoller',
  inpSerialTitle: 'SEGA Slider / OpeNITHM',
  inpConnectBtn: 'Connect',
  inpDisconnectBtn: 'Disconnect',
  inpStatusDisconnected: 'Disconnected. You can connect again at any time.',
  inpStatusConnected: 'Connected',
  inpStatusConnecting: 'Connecting…',
  inpStatusUnavailable: 'This browser does not support this connection. Try another browser or input method.',
  inpMonitorFmt: 'Slider 0x{hex} · AIR {air}',
  inpStatusDisconnecting: 'Disconnecting…',
  inpStatusFailed: 'Could not connect. Reconnect the controller and try again.',
  inpWsFailed: 'Could not connect. Start Brokenithm and check its address, then try again.',
  inpStatusCancelled: 'Device selection cancelled. Select Connect to try again.',
  inpStatusLost: 'Controller disconnected. Check the device, then connect again.',
  inpControllerModel: 'Controller model',
  inpWsAddress: 'Brokenithm address',
  inpYuancon: 'Yuancon CHUNITHM',
  inpVerifyController: 'Tap the slider and raise your hand. Check that both inputs respond.',
  inpSlider: 'Slider',
};

export const DICTIONARIES: Record<StudioLocale, I18nDictionary> = {
  'zh-CN': ZH_CN_DICT,
  en: EN_DICT,
};

export const JUDGE_RANGE_COPY = {
  'zh-CN': {
    enabled: '判定区间',
    inPlay: '游玩中显示判定区间',
    ground: '地面',
    flick: '划键',
    air: '空中',
    mine: '地雷',
    opacity: '显示强度',
    hint: '颜色对应判定等级。',
    outside: '超出',
    onTime: '准时',
    scale: '量程',
    groundScale: '地面 · TAP',
    flickScale: '划键 · 按下',
    airScale: '空中 · TAP 上抬',
    mineScale: '地雷 · 接触区间',
  },
  ja: {
    enabled: '判定範囲',
    inPlay: 'プレイ中に判定範囲を表示',
    ground: '地上',
    flick: 'フリック',
    air: 'エアー',
    mine: '地雷',
    opacity: '不透明度',
    hint: '色は判定に対応します。',
    outside: '範囲外',
    onTime: '基準',
    scale: '目盛',
    groundScale: '地上 · TAP',
    flickScale: 'フリック · 押下',
    airScale: 'エアー · TAP 上げ',
    mineScale: '地雷 · 接触範囲',
  },
  en: {
    enabled: 'Judgement ranges',
    inPlay: 'Show judgement windows in play',
    ground: 'Ground',
    flick: 'Flick',
    air: 'Air',
    mine: 'Mine',
    opacity: 'Opacity',
    hint: 'Colors match judgement grades.',
    outside: 'outside',
    onTime: 'On time',
    scale: 'Scale',
    groundScale: 'Ground · TAP',
    flickScale: 'Flick · Press',
    airScale: 'Air · TAP up',
    mineScale: 'Mine · Contact window',
  },
} as const;

export type I18nKey = keyof I18nDictionary;

export function t(
  locale: StudioLocale,
  key: I18nKey,
  params?: Record<string, string | number>,
): string {
  const dict = DICTIONARIES[locale] ?? ZH_CN_DICT;
  let template = dict[key];
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replaceAll(`{${k}}`, String(v));
    }
  }
  return template;
}

/**
 * Formats CHUNITHM official level display (`levelDecimal >= 50` -> `"15+"`, else `"15"`).
 */
export function formatOfficialLevel(level: number, levelDecimal = 0): string {
  const safeLevel = Math.max(0, Math.floor(level));
  if (safeLevel === 0) return '—';
  return levelDecimal >= 50 ? `${safeLevel}+` : String(safeLevel);
}

/** Level label of a catalogue chart. WORLD'S END has an attribute character and one to five stars. */
export function formatChartLevel(
  song: { worldsEnd?: { tag: string; stars: number } | null },
  diff: { id: number; level: number; levelDecimal?: number },
): string {
  if (diff.id !== 5 || !song.worldsEnd) return formatOfficialLevel(diff.level, diff.levelDecimal);
  return song.worldsEnd.tag + '★'.repeat((song.worldsEnd.stars + 1) >> 1);
}

export const SETTINGS_PALETTE_ZH: Readonly<Record<string, string>> = {
  Luminous: '青蓝',
  Crimson: '绯红',
  Emerald: '翠绿',
  Nebula: '紫罗兰',
  Radiant: '琥珀',
  Sakura: '樱粉',
  Arctic: '冰蓝',
  Sunset: '晚霞',
  Abyssal: '靛蓝',
  Obsidian: '灰白',
};

export const SETTINGS_SE_ZH: Readonly<Record<string, string>> = {
  A: '街机默认',
  B: '拍手',
  C: '气泡',
  D: '木琴',
  E: '铃声',
  F: '低音鼓',
  G: '甩鞭',
  H: '太鼓',
};

export const OFFICIAL_STAGE_OPTIONS: ReadonlyArray<{
  readonly id: string;
  readonly name: string;
}> = Object.freeze([
  { id: '000012', name: 'CHUNITHM Mate' },
  { id: '000011', name: 'CHUNITHM VERSE' },
  { id: '000057', name: 'Metaverse 【2】' },
  { id: '000055', name: 'アニマリア 【1】' },
  { id: '000510', name: 'Linked VERSE 裏ボス' },
  { id: '000052', name: 'Metaverse 【1】' },
  { id: '000050', name: 'SeelischTact 【1】' },
  { id: '000059', name: 'Genesis Of Destiny 【2】' },
  { id: '000009', name: 'CHUNITHM SUN' },
]);

const OVERVIEW_TEXT_EN = {
  title: 'Chart overview', close: 'Close', empty: 'Open a chart to see its notes here.',
  settings: 'Display settings', settingsCompact: 'Display', closeSettings: 'Close display settings', layout: 'Chart layout',
  followCompact: 'Follow', scrollSettings: 'More below',
  zoom: 'Zoom', layers: 'Chart layers',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', fitHeight: 'Fit column height', fit: 'Whole chart', columns: 'Column length (measures)',
  skin: 'Skin', skinFlat: 'Flat', skinOfficial: 'Official',
  follow: 'Follow playhead', png: 'Save full chart PNG', saving: 'Saving…', failed: 'Could not save the chart image. Try again.',
  exportCancelled: 'Chart export cancelled.', firstNoteHint: 'Tap a note for details.',
  rhythm: 'Note values', measures: 'Measure numbers', tempo: 'BPM & meter', lanes: 'Lane grid', groups: 'Timing groups',
  judge: 'Judge windows', heaven: 'Show JHV', air: 'Show AIR judgement windows', density: 'Density', ticks: 'Long note ticks',
  tickOnce: 'One judgement', tickTotal: 'Long-note total', tickTotalWithEnds: 'Long-note total (incl. scored starts and ends)', tickIdle: 'Not judged', tickIdleHint: 'The long note continues through this section without further judgements',
  longLength: '{duration}', longTickIdle: 'Last {duration} unjudged',
  longTickCount: '{count} judgements', longTickOnce: '1 judgement',
  longOnlyStart: 'Only the start is judged',
  longTickGap: 'Judged every {gap}', longTickGapRange: 'Judgement spacing {min}–{max}',
  longHead: 'Start', longBody: 'Body', longCheckpoint: 'Checkpoint', longRelay: 'Joint (no press)', longTail: 'End', longAirTail: 'Unjudged end',
  longIdleBody: 'Unjudged tail',
  longAirAction: 'Air action', longAirEnd: 'End air action',
  detailSeconds: '{seconds} s', detailTail: 'Into {note}', detailParent: 'Attached to {note}',
  detailRelease: 'Release {duration} early', detailApproximate: 'about {value}',
  slideLoading: 'Finding a path…', slideUnavailable: 'No suggested path found for this SLIDE.',
  slideImpossible: 'No path meets these judgements.', slideTight: 'Tight timing',
  slideHoldStill: 'Hold {keys} in place', slideHold: 'Hold {keys}', slideFrom: 'Slide from {from} to {to}',
  slideTo: 'Slide to {keys}', slideLiftTo: 'Lift, then press {keys}', slideResizeTo: 'Cover {keys}',
  slideFullCover: 'Extra coverage won’t affect judgement', slideBorrow: 'Keep HOLD pressed, no slide needed', slideBorrowLess: 'Slide less with HOLD',
  slideHandAction: '{hand} · {action}', slideBorrowTap: 'Tap {keys}', slideSupport: 'Hold {keys} (HOLD)',
  slideThroughEnd: '{action}, hold until the SLIDE ends',
  slideSteps: '{count} more steps', slideSpare: 'May also cover {keys}', slideSpareShown: 'Pale edges may also be covered',
  slideNearbyGood: '{count} nearby notes also JHV', slideNearbyJustice: '{count} nearby notes also JUSTICE or higher', slidePartial: '{note} falls below JHV', slideNearbyPoint: 'Nearby {note}',
  slideEdit: 'Edit path', slideLeftHand: 'Left hand', slideRightHand: 'Right hand', slideUndo: 'Undo', slideRedo: 'Redo',
  slideReset: 'Restore suggestion', slideClear: 'Clear', slideDelete: 'Delete contact',
  slidePlay: 'Play path', slidePause: 'Pause', slideBrush: 'Width {width}', slideLess: 'Narrower brush', slideMore: 'Wider brush',
  slideDrawHint: 'Draw upward. Drag the sides to resize or the ends to retime.',
slideKeyHint: 'Use arrows to move. Press Space to start or finish.',
slideControlPoint: 'Control point', slidePrecise: 'Fine adjustments', slideOtherJhv: '{count} other JHV',
slideStartTime: 'Start', slideRelativeTime: '{time} s', slideRecommended: 'Suggested path', slideYours: 'Your path',
slideTimeline: 'Timeline', slideJudgementCount: '{count} judgements',
  slideGoal: 'Target grade', slideJusticeOffer: 'JUSTICE only: {path}', slideJusticeLess: '{value} fewer keys of travel', slideJusticeOther: 'another path works',
  slideAllJustice: 'All JUSTICE or higher', slidePreviousResults: 'Previous results', slideNextResults: 'More results',
  slideDrawing: 'Drawing at key {key}, {time}. Space to finish.', slideLocation: 'Key {key}, {time}. Space to draw.',
  slideHead: 'SLIDE head', slidePoint: 'Checkpoint', slideContact: 'Contact', slideFirstKey: 'First key',
  slideWidthLabel: 'Contact width', slideTime: 'Seconds from start', slideRows: 'Sensor rows',
  slideBoth: 'Both rows', slideUpper: 'Upper row', slideLower: 'Lower row', slideRowOnly: ' ({row} only)',
  slideChecking: 'Checking judgements…', slideRetry: 'Try again', slideError: 'Couldn’t check this path.', slideNoVerdict: 'No judgement results for this SLIDE.', slideAllGood: 'All JHV',
  slideNearby: 'Nearby', slideHelpers: 'Thin outlines show added presses for nearby notes.',
  slideDistance: 'Travel {value} keys · Suggested {plan}', slideDistanceOnly: 'Travel {value} keys',
  slideUnavoidable: 'No path found that also gets JHV here.',
  slideCauses: {
    'head-early': 'Start a little later.', 'head-late': 'Start a little earlier.', 'head-missing': 'Press {keys} at the SLIDE head.',
    'never-released': '{keys} stayed held. Release first, then press as the SLIDE arrives.',
    gap: 'Contact broke for too long. Reconnect sooner.',
    covered: '{keys} were held down. Leave a key free for this note.',
    'pressed-early': 'This path hits the nearby note early. Leave a key free until it arrives.',
    'pressed-late': 'This path hits the nearby note late. Press closer to its time.',
    taken: 'The press went to an earlier note. Release, then press again here.',
    flick: 'Leave space for the FLICK.', mine: 'Keep {keys} clear for the MINE.',
    other: 'Try adjusting the contact around this point.',
  },
  detailAirHeight: 'Height {height}', detailAirTime: '{time} in air',
  detailActionOnce: '1 air action', detailActionCount: '{count} air actions', detailNoActions: 'No air actions',
  detailCrushPoint: 'Action {point} / {count}', detailCrushGap: 'Move every {gap}', detailCrushGapRange: 'Move every {min}–{max}',
  detailTimeline: 'Start, judgements and end, from left to right',
  detailActionTimeline: 'Move your hand at each diamond, from left to right',
  detailRouteDiagram: 'Slide path from bottom to top, with left and right lanes as on the chart',
  detailAirRouteDiagram: 'Air Slide path from bottom to top. Diamonds mark air actions',
  detailAvoid: 'Avoid touching this note', detailDanger: 'Danger window: {in} to {out} ms',
  artist: 'Artist', designer: 'Chart designer', difficulty: 'Difficulty', count: 'Notes',
  position: 'Measure {bar} · beat {beat}', beatOffset: ' + {fraction}', beatLength: '{beats} beat', beatLengthPlural: '{beats} beats',
  mixedBeats: '{whole} and {part}',
  laneSingle: 'Lane {lanes}', laneSpan: 'Lanes {lanes}', laneWidth: '{width} wide',
  previousNote: 'From previous note', nextNote: 'To next note', noNeighbor: 'None',
  neighborHint: 'Across all lanes, grouping simultaneous notes and skipping mines and sustained judgements.',
  window: 'Judge boundaries', grade: 'Grade', windowLanes: 'Lanes', windowTiming: 'Early / Late (ms)',
  early: 'Early', late: 'Late',
  detailSeek: 'Seek here', detailScrollMore: '↓ Scroll for more', detailScrollBack: '↑ Scroll back',
  stackNotes: 'Overlapping notes', stackHover: '1 / {count} · Click to pin and switch',
  stackPrevious: 'Previous overlapping note', stackNext: 'Next overlapping note',
  canvas: 'Chart. Drag or use arrow keys to pan. Control-wheel or plus and minus zoom. Enter selects the center.',
  TAP: 'TAP', EXTAP: 'ExTAP', FLICK: 'FLICK', HOLD: 'HOLD', SLIDE: 'SLIDE', AIR: 'AIR',
  AIR_HOLD: 'AIR HOLD', AIR_SLIDE: 'AIR SLIDE', AIR_CRUSH: 'AIR CRUSH', MINE: 'MINE',
  AIR_UP: 'Up', AIR_DOWN: 'Down', AIR_UP_LEFT: 'Up left', AIR_UP_RIGHT: 'Up right',
  AIR_DOWN_LEFT: 'Down left', AIR_DOWN_RIGHT: 'Down right',
};

type OverviewText = typeof OVERVIEW_TEXT_EN;

const OVERVIEW_TEXT: Record<StudioLocale | 'ja', OverviewText> = {
  en: OVERVIEW_TEXT_EN,
  'zh-CN': {
    title: '谱面总览', close: '关闭', empty: '打开谱面后，可在这里查看音符。',
    settings: '显示设置', settingsCompact: '显示设置', closeSettings: '关闭显示设置', layout: '谱面布局',
    followCompact: '跟随播放', scrollSettings: '向下滑动查看更多',
    zoom: '缩放', layers: '谱面图层',
    zoomIn: '放大', zoomOut: '缩小', fitHeight: '列高铺满', fit: '查看全谱', columns: '列长（按小节）',
    skin: '皮肤', skinFlat: '扁平', skinOfficial: '官方',
    follow: '跟随播放', png: '保存全谱 PNG', saving: '正在保存…', failed: '无法保存谱面图，请重试。',
    exportCancelled: '已取消导出谱面图。', firstNoteHint: '点按音符查看详情。',
    rhythm: '音分', measures: '小节号', tempo: 'BPM 与拍号', lanes: '轨道网格', groups: '时间组',
    judge: '判定区间', heaven: '显示 JHV', air: '显示 AIR 判定区间', density: '物量密度', ticks: '长条判定点',
    tickOnce: '判定一次', tickTotal: '整条判定总数', tickTotalWithEnds: '整条判定总数（含计分头尾）', tickIdle: '不判定', tickIdleHint: '长条仍在延伸，但这段不再判定',
    longLength: '全长 {duration}', longTickIdle: '最后 {duration}不判定',
    longTickCount: '共判定 {count} 次', longTickOnce: '共判定 1 次',
    longOnlyStart: '只判起点',
    longTickGap: '每隔 {gap} 判一次', longTickGapRange: '判定间隔 {min}–{max}',
    longHead: '起点', longBody: '长条中段', longCheckpoint: '中途判定点', longRelay: '中继点（不用按）', longTail: '终点', longAirTail: '终点不判定',
    longIdleBody: '尾段不判定',
    longAirAction: '中途挥手', longAirEnd: '终点挥手',
    detailSeconds: '{seconds} 秒', detailTail: '尾接 {note}', detailParent: '接在 {note} 上',
    detailRelease: '可早松 {duration}', detailApproximate: '约 {value}',
    slideLoading: '正在找划法…', slideUnavailable: '暂未找到这根 SLIDE 的推荐打法。',
    slideImpossible: '没有符合这些判定的划法。', slideTight: '时机较紧',
    slideHoldStill: '压住 {keys} 不动', slideHold: '压住 {keys}', slideFrom: '从 {from} 滑到 {to}',
    slideTo: '滑到 {keys}', slideLiftTo: '抬手，再压 {keys}', slideResizeTo: '改压 {keys}',
    slideFullCover: '多盖不影响判定', slideBorrow: '压住 HOLD 不用滑', slideBorrowLess: '压住 HOLD 少滑些',
    slideHandAction: '{hand}{action}', slideBorrowTap: '点 {keys}', slideSupport: '压住 {keys}（HOLD）',
    slideThroughEnd: '{action}，压到 SLIDE 结束',
    slideSteps: '另有 {count} 步', slideSpare: '也可多盖到 {keys}', slideSpareShown: '淡边也可以盖住',
    slideNearbyGood: '附近 {count} 个音符也 JHV', slideNearbyJustice: '附近 {count} 个音符也达 JUSTICE 以上', slidePartial: '{note} 未到 JHV', slideNearbyPoint: '附近 {note}',
    slideEdit: '自定义滑动', slideLeftHand: '左手', slideRightHand: '右手', slideUndo: '撤销', slideRedo: '重做',
    slideReset: '恢复推荐', slideClear: '清空', slideDelete: '删除按压段',
    slidePlay: '播放划法', slidePause: '暂停', slideBrush: '宽度 {width} 键', slideLess: '画窄一键', slideMore: '画宽一键',
    slideDrawHint: '从下往上画；拖两侧改宽，拖两端改时间。',
    slideKeyHint: '方向键定位，空格起笔或收笔。',
    slideControlPoint: '控制点', slidePrecise: '精确调整', slideOtherJhv: '其余 {count} 个 JHV',
    slideStartTime: '起点', slideRelativeTime: '{time} 秒', slideRecommended: '推荐打法', slideYours: '你的打法',
    slideTimeline: '时间轴', slideJudgementCount: '{count} 个判定',
    slideGoal: '目标判定', slideJusticeOffer: '只求 JUSTICE：{path}', slideJusticeLess: '少移动 {value} 键', slideJusticeOther: '有别的划法',
    slideAllJustice: '全部 JUSTICE 以上', slidePreviousResults: '上一页', slideNextResults: '更多判定',
    slideDrawing: '正在画，第 {key} 键，{time}。空格收笔。', slideLocation: '第 {key} 键，{time}。空格起笔。',
    slideHead: 'SLIDE 头', slidePoint: '判定点', slideContact: '按压段', slideFirstKey: '起键',
    slideWidthLabel: '按压宽度', slideTime: '距起点（秒）', slideRows: '按压哪一排',
    slideBoth: '整键', slideUpper: '上排', slideLower: '下排', slideRowOnly: '（只压{row}）',
    slideChecking: '正在判定…', slideRetry: '重试', slideError: '暂时无法判定这条划法。', slideNoVerdict: '这根 SLIDE 暂无判定结果。', slideAllGood: '全部 JHV',
    slideNearby: '附近', slideHelpers: '细线框是为附近音符补的按压。',
    slideDistance: '移动 {value} 键，推荐 {plan} 键', slideDistanceOnly: '移动 {value} 键',
    slideUnavoidable: '没找到能让这里也 JHV 的打法。',
    slideCauses: {
      'head-early': '起手偏早，晚一点按。', 'head-late': '起手偏晚，早一点按。', 'head-missing': '在 SLIDE 头压下 {keys}。',
      'never-released': '{keys} 一直压着没松开，不算。先空着，蓝条到了再压。',
      gap: '断触太久，早点接回去。', covered: '{keys} 被一直压着，给这个音符留出一键。',
      'pressed-early': '提前敲到了旁边的音符。先留出一键，到点再按。',
      'pressed-late': '敲到旁边的音符太晚。往前挪一点。',
      taken: '这次按下先判给了前一个音符。松开，再在此处按。',
      flick: '给 FLICK 留出划动空间。', mine: '避开 MINE 的 {keys}。', other: '试试调整这一点附近的按压。',
    },
    detailAirHeight: '高度 {height}', detailAirTime: '抬手保持 {time}',
    detailActionOnce: '挥手 1 次', detailActionCount: '挥手 {count} 次', detailNoActions: '无需额外挥手',
    detailCrushPoint: '挥手 {point}/{count}', detailCrushGap: '每隔 {gap} 挥手一次', detailCrushGapRange: '挥手间隔 {min}–{max}',
    detailTimeline: '从左到右显示起点、判定点和终点',
    detailActionTimeline: '从左到右，在每个菱形处挥手',
    detailRouteDiagram: '从下往上的滑条轨迹，左右轨道与谱面一致',
    detailAirRouteDiagram: '从下往上的空中轨迹，在菱形处挥手',
    detailAvoid: '不能碰，避开所在轨道', detailDanger: '危险时段：{in} 至 {out} 毫秒',
    artist: '曲师', designer: '谱师', difficulty: '难度', count: '物量',
    position: '第 {bar} 小节 · 第 {beat} 拍', beatOffset: ' + {fraction}', beatLength: '{beats} 拍', beatLengthPlural: '{beats} 拍',
    mixedBeats: '{whole} 又 {part}',
    laneSingle: '{lanes} 轨', laneSpan: '{lanes} 轨', laneWidth: '{width} 格宽',
    previousNote: '距前一音符', nextNote: '距后一音符', noNeighbor: '无',
    neighborHint: '按全谱所有轨道计算。同一时刻的音符合在一起，跳过地雷和长条的持续判定。',
    window: '判定边界', grade: '档位', windowLanes: '轨道', windowTiming: '提前 / 延后 (ms)',
    early: '早', late: '晚',
    detailSeek: '跳到此处', detailScrollMore: '↓ 下滑查看更多', detailScrollBack: '↑ 向上回看',
    stackNotes: '重叠音符', stackHover: '1 / {count} · 点击固定后切换',
    stackPrevious: '上一个重叠音符', stackNext: '下一个重叠音符',
    canvas: '谱面。拖动或用方向键平移，按住 Ctrl 滚轮或按加减键缩放，回车选择中央位置。',
    TAP: 'TAP', EXTAP: 'ExTAP', FLICK: 'FLICK', HOLD: 'HOLD', SLIDE: 'SLIDE', AIR: 'AIR',
    AIR_HOLD: 'AIR HOLD', AIR_SLIDE: 'AIR SLIDE', AIR_CRUSH: 'AIR CRUSH', MINE: '地雷',
    AIR_UP: '向上', AIR_DOWN: '向下', AIR_UP_LEFT: '向左上', AIR_UP_RIGHT: '向右上',
    AIR_DOWN_LEFT: '向左下', AIR_DOWN_RIGHT: '向右下',
  },
  ja: {
    title: '譜面全体', close: '閉じる', empty: '譜面を開くと、ここにノーツが表示されます。',
    settings: '表示設定', settingsCompact: '表示設定', closeSettings: '表示設定を閉じる', layout: '譜面のレイアウト',
    followCompact: '再生追従', scrollSettings: '下にスクロール',
    zoom: 'ズーム', layers: '譜面レイヤー',
    zoomIn: '拡大', zoomOut: '縮小', fitHeight: '列の高さに合わせる', fit: '譜面全体', columns: '列の長さ（小節）',
    skin: 'スキン', skinFlat: 'フラット', skinOfficial: '公式',
    follow: '再生位置を追従', png: '譜面全体を PNG で保存', saving: '保存中…', failed: '譜面画像を保存できませんでした。再試行してください。',
    exportCancelled: '譜面画像の書き出しを中止しました。', firstNoteHint: 'ノーツをタップすると詳細を表示できます。',
    rhythm: '音価', measures: '小節番号', tempo: 'BPM と拍子', lanes: 'レーンの目盛', groups: '速度グループ',
    judge: '判定範囲', heaven: 'JHV を表示', air: 'AIR の判定範囲を表示', density: 'ノーツ密度', ticks: 'ロングノーツの判定点',
    tickOnce: '判定1回', tickTotal: '全体の判定数', tickTotalWithEnds: '全体の判定数（判定のある始点・終点を含む）', tickIdle: '判定なし', tickIdleHint: 'ロングノーツはこの区間も続きますが、判定はありません',
    longLength: '長さ {duration}', longTickIdle: '最後の {duration} は判定なし',
    longTickCount: '判定は計 {count} 回', longTickOnce: '判定は計 1 回',
    longOnlyStart: '始点のみ判定',
    longTickGap: '{gap} ごとに判定', longTickGapRange: '判定間隔 {min}–{max}',
    longHead: '始点', longBody: '途中', longCheckpoint: '途中の判定点', longRelay: '中継点（押さない）', longTail: '終点', longAirTail: '終点は判定なし',
    longIdleBody: '終盤は判定なし',
    longAirAction: '途中の AIR ACTION', longAirEnd: '終点の AIR ACTION',
    detailSeconds: '{seconds} 秒', detailTail: '終点に {note}', detailParent: '{note} からつながる',
    detailRelease: '{duration} 早く離せる', detailApproximate: '約 {value}',
    slideLoading: '押さえ方を確認中…', slideUnavailable: 'この SLIDE の推奨の押さえ方が見つかりませんでした。',
    slideImpossible: '条件に合う押さえ方がありません。', slideTight: 'タイミング厳しめ',
    slideHoldStill: '{keys} を押したまま', slideHold: '{keys} を押さえる', slideFrom: '{from} から {to} へ滑らせる',
    slideTo: '{keys} へ滑らせる', slideLiftTo: '手を離して {keys} へ', slideResizeTo: '{keys} に幅を変える',
    slideFullCover: '広く押さえても判定に影響なし', slideBorrow: 'HOLD を押したまま移動なし', slideBorrowLess: 'HOLD で移動を減らす',
    slideHandAction: '{hand}で{action}', slideBorrowTap: '{keys} をタップ', slideSupport: '{keys} を押さえる（HOLD）',
    slideThroughEnd: '{action}。SLIDE の終点まで離さない',
    slideSteps: 'あと {count} ステップ', slideSpare: '{keys} に触れてもOK', slideSpareShown: '薄い範囲に触れてもOK',
    slideNearbyGood: '近くの {count} ノーツも JHV', slideNearbyJustice: '近くの {count} ノーツも JUSTICE 以上', slidePartial: '{note} は JHV に届かない', slideNearbyPoint: '近くの {note}',
    slideEdit: '押さえ方を編集', slideLeftHand: '左手', slideRightHand: '右手', slideUndo: '元に戻す', slideRedo: 'やり直す',
    slideReset: '推奨に戻す', slideClear: 'クリア', slideDelete: '押さえる区間を削除',
    slidePlay: '押さえ方を再生', slidePause: '一時停止', slideBrush: '幅 {width} 鍵', slideLess: '幅を狭める', slideMore: '幅を広げる',
    slideDrawHint: '下から上に描きます。左右で幅、上下で時刻を調整できます。',
    slideKeyHint: '矢印キーで移動、スペースで描画の開始と終了。',
    slideControlPoint: '制御点', slidePrecise: '詳細調整', slideOtherJhv: 'ほか {count} 件も JHV',
    slideStartTime: '始点', slideRelativeTime: '{time} 秒', slideRecommended: '推奨の押さえ方', slideYours: '自分の押さえ方',
    slideTimeline: '時間軸', slideJudgementCount: '{count} 件の判定',
    slideGoal: '目標判定', slideJusticeOffer: 'JUSTICE 以上：{path}', slideJusticeLess: '移動が {value} 鍵分少ない', slideJusticeOther: '別の押さえ方で可',
    slideAllJustice: 'すべて JUSTICE 以上', slidePreviousResults: '前の判定', slideNextResults: '次の判定',
    slideDrawing: '描画中、{key} 鍵、{time}。スペースで終了。', slideLocation: '{key} 鍵、{time}。スペースで描画。',
    slideHead: 'SLIDE 始点', slidePoint: '判定点', slideContact: '押さえる区間', slideFirstKey: '左端の鍵',
    slideWidthLabel: '押さえる幅', slideTime: '始点からの秒数', slideRows: '押さえる段',
    slideBoth: '両段', slideUpper: '上段', slideLower: '下段', slideRowOnly: '（{row}のみ）',
    slideChecking: '判定を確認中…', slideRetry: '再試行', slideError: 'この押さえ方を判定できませんでした。', slideNoVerdict: 'この SLIDE の判定結果を取得できませんでした。', slideAllGood: 'すべて JHV',
    slideNearby: '近くのノーツ', slideHelpers: '細い枠は近くのノーツを補う入力です。',
    slideDistance: '移動 {value} 鍵・推奨 {plan} 鍵', slideDistanceOnly: '移動 {value} 鍵',
    slideUnavoidable: 'ここも JHV になる押さえ方は見つかりませんでした。',
    slideCauses: {
      'head-early': '押し始めが早いので少し遅らせます。', 'head-late': '押し始めが遅いので少し早めます。', 'head-missing': 'SLIDE の始点で {keys} を押します。',
      'never-released': '{keys} を押したままです。一度離し、SLIDE が来たら押します。',
      gap: '離れている時間が長すぎます。もう少し早く押し直します。',
      covered: '{keys} を押したままです。このノーツのために 1 鍵空けます。',
      'pressed-early': '近くのノーツを早く叩いています。1 鍵空けて、ノーツが来たら押します。',
      'pressed-late': '近くのノーツを叩くのが遅いので、少し早めます。',
      taken: '先に前のノーツが判定されました。一度離してここで押し直します。',
      flick: 'FLICK で滑らせる場所を空けます。', mine: 'MINE の {keys} を避けます。', other: 'この判定点付近の押さえ方を調整します。',
    },
    detailAirHeight: '高さ {height}', detailAirTime: '{time} 手を上げたまま',
    detailActionOnce: 'AIR ACTION 1 回', detailActionCount: 'AIR ACTION {count} 回', detailNoActions: 'AIR ACTION なし',
    detailCrushPoint: '{point} / {count} 回目', detailCrushGap: '{gap} ごとに手を振る', detailCrushGapRange: '手を振る間隔 {min}–{max}',
    detailTimeline: '始点、判定点、終点を左から右に表示',
    detailActionTimeline: '左から右に進み、ひし形の位置で手を振る',
    detailRouteDiagram: '下から上へ進む軌跡。レーンの左右は譜面と同じ',
    detailAirRouteDiagram: '下から上へ進む AIR SLIDE。ひし形は AIR ACTION の位置',
    detailAvoid: 'このノーツに触れない', detailDanger: '接触を避ける範囲：{in} ～ {out} ミリ秒',
    artist: 'アーティスト', designer: '譜面制作者', difficulty: '難易度', count: 'ノーツ数',
    position: '{bar} 小節目 · {beat} 拍目', beatOffset: ' + {fraction}', beatLength: '{beats} 拍', beatLengthPlural: '{beats} 拍',
    mixedBeats: '{whole} と {part}',
    laneSingle: '{lanes} レーン', laneSpan: '{lanes} レーン', laneWidth: '幅 {width} レーン',
    previousNote: '前のノーツから', nextNote: '次のノーツまで', noNeighbor: 'なし',
    neighborHint: '全レーンを対象に、同時のノーツはまとめて数えます。地雷とロングノーツの持続判定は除きます。',
    window: '判定の境界', grade: '判定', windowLanes: 'レーン', windowTiming: '早打ち / 遅打ち (ms)',
    early: '早', late: '遅',
    detailSeek: 'ここへ移動', detailScrollMore: '↓ 下にスクロール', detailScrollBack: '↑ 上にスクロール',
    stackNotes: '重なったノーツ', stackHover: '1 / {count} · クリックで固定して切替',
    stackPrevious: '前のノーツ', stackNext: '次のノーツ',
    canvas: '譜面。ドラッグまたは矢印キーで移動、Ctrl とホイールまたはプラスとマイナスで拡大縮小、Enter で中央を選択。',
    TAP: 'TAP', EXTAP: 'ExTAP', FLICK: 'FLICK', HOLD: 'HOLD', SLIDE: 'SLIDE', AIR: 'AIR',
    AIR_HOLD: 'AIR HOLD', AIR_SLIDE: 'AIR SLIDE', AIR_CRUSH: 'AIR CRUSH', MINE: '地雷',
    AIR_UP: '上', AIR_DOWN: '下', AIR_UP_LEFT: '左上', AIR_UP_RIGHT: '右上',
    AIR_DOWN_LEFT: '左下', AIR_DOWN_RIGHT: '右下',
  },
};

export function chartOverviewText(locale: StudioLocale | 'ja'): OverviewText {
  return OVERVIEW_TEXT[locale];
}
