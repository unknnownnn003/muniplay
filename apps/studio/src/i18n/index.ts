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
  readonly optTouchAirTitle: string;
  readonly optTouchAirStart: string;
  readonly optTouchAirRange: string;
  readonly optTouchAirReset: string;
  readonly rotatePrompt: string;
  readonly shellLoading: string;
  readonly shellLoadingSong: string;
  readonly shellLoadError: string;
  readonly shellManualKeys: string;
  readonly shellManualInput: string;
  readonly shellManualTouch: string;
  readonly shellManualDeck: string;
  readonly shellPlayfield: string;
  readonly dropOverlayTitle: string;
  readonly dropOverlaySub: string;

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
  readonly packsImport: string;
  readonly packsEmpty: string;
  readonly packsSource: string;
  readonly packsStorageUnavailable: string;
  readonly packsReading: string;
  readonly packsChecking: string;
  readonly packsSaving: string;
  readonly packsInvalid: string;
  readonly packsDeflateUnavailable: string;
  readonly packsDeleteFailed: string;
  readonly packsDone: string;
  readonly packsNotSaved: string;
  readonly packsManage: string;
  readonly packsSummary: string;
  readonly packsSessionOnly: string;
  readonly packsDelete: string;
  readonly packsDeleteName: string;
  readonly packsGuide: string;
  readonly packsLoaded: string;
  readonly packsLoadError: string;
  readonly libraryNext: string;
  readonly libraryPrevious: string;
  readonly libraryPage: string;
  readonly officialQuickOpenDrawer: string;
  readonly songPickerLoading: string;
  readonly songPickerEmpty: string;
  readonly songPickerMore: string;
  readonly shortcutHelp: string;
  readonly shortcutClose: string;
  readonly shortcutSpace: string;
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
  readonly toastLoadedOfficial: string;
  readonly toastLoadedLocal: string;
  readonly toastAttachedBgm: string;
  readonly shellAudioError: string;
  readonly shellAudioChartChanged: string;
  readonly shellReplayWrongChart: string;
  readonly shellReplayInvalid: string;
  readonly toastAppliedOffsetB: string;
  readonly toastLoadedReplay: string;
  readonly toastOfficialLoadError: string;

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
  readonly loadShowMore: string;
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
  readonly chartsSecOfficialTitle: string;
  readonly chartsSecOfficialTag: string;
  readonly chartsOfficialLoading: string;
  readonly chartsOfficialAttachBgm: string;
  readonly chartsOfficialBgmReady: string;
  readonly chartsOfficialGuideAudio: string;
  readonly chartsOfficialDesignerPrefix: string;
  readonly chartsSecDemosTitle: string;
  readonly chartsSecDemosTag: string;
  readonly chartsLoadDemoBtn: string;
  readonly chartsSecLocalTitle: string;
  readonly chartsSecLocalTag: string;
  readonly chartsDropzoneDesc: string;
  readonly chartsSelectFilesBtn: string;
  readonly chartsSelectFolderBtn: string;
  readonly chartsSecFumenTitle: string;
  readonly chartsSecFumenTag: string;
  readonly chartsFumenMissing: string;
  readonly chartsFolderCount: string;
  readonly chartsStatusBgm: string;
  readonly chartsStatusLoaded: string;
  readonly chartsStatusXmlOnly: string;
  readonly chartsStatusNoneFound: string;
  readonly chartsSecStatsTitle: string;
  readonly chartsSecStatsTag: string;
  readonly statJudges: string;
  readonly statNotes: string;
  readonly statDuration: string;
  readonly statBpmSegs: string;
  readonly statSoflan: string;
  readonly statDcmGates: string;
  readonly localChartArtist: string;

  // Analytics Drawer
  readonly anaSecBreakdownTitle: string;
  readonly anaSecBreakdownTag: string;
  readonly anaCeilingSummary: string;
  readonly anaSecTimingTitle: string;
  readonly anaSecTimingTag: string;
  readonly anaMeanOffset: string;
  readonly anaStdDev: string;
  readonly anaSamples: string;
  readonly anaApplyOffsetBBtn: string;
  readonly anaSecReplayTitle: string;
  readonly anaSecReplayTag: string;
  readonly anaExportBtn: string;
  readonly anaImportBtn: string;
  readonly anaVerifyBtn: string;
  readonly anaVerifyIdle: string;
  readonly anaVerifyNoReplay: string;
  readonly anaVerifyNoChart: string;
  readonly anaVerifyNothingToExport: string;
  readonly anaVerifyExported: string;
  readonly anaVerifyImportErr: string;
  readonly anaVerifyPass: string;
  readonly anaVerifyFail: string;

  // Input & Controller Drawer
  readonly inpSecDeckTitle: string;
  readonly inpTouchDeckLabel: string;
  readonly inpPollingRateLabel: string;
  readonly inpTouchHint: string;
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
  optTouchAirTitle: '触摸 AIR',
  optTouchAirStart: 'AIR 起始高度',
  optTouchAirRange: 'AIR 判定范围',
  optTouchAirReset: '恢复 AIR 默认值',
  rotatePrompt: '横屏后可游玩',
  shellLoading: '正在加载，请稍候…',
  shellLoadingSong: '正在加载《{title}》…',
  shellLoadError: '加载失败。请重新选曲。',
  shellManualKeys: '1–8 击键，空格触发 AIR。',
  shellManualInput: '在「输入」查看当前键位。',
  shellManualTouch: '点按轨道击键，向上滑触发 AIR。',
  shellManualDeck: '点按滑条击键，在两侧滑动触发 AIR。',
  shellPlayfield: '游玩区',
  dropOverlayTitle: '拖入 ZIP 曲包、CHUNITHM 谱面或音频文件',
  dropOverlaySub: '.zip · .c2s · .sus · .ugc · Music.xml · .mp3 / .ogg / .wav / .flac / .m4a',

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
  packsImport: '导入曲包 (.zip)',
  packsEmpty: '选择或拖入 ZIP 曲包，即可把歌曲加入曲库。',
  packsSource: '曲包 · {name}',
  packsStorageUnavailable: '此处无法使用持久存储，导入的曲包仅在本次会话可用。',
  packsReading: '正在读取 {name}…',
  packsChecking: '正在校验 {name}（{done}/{total} 首）…',
  packsSaving: '正在保存 {name}…',
  packsInvalid: '无法读取 {name}。请检查 ZIP 和 songs.json（如有）。',
  packsDeflateUnavailable: '当前浏览器无法解压 {name}。请更新浏览器，或用「仅存储（不压缩）」方式重新打包 ZIP。',
  packsDeleteFailed: '无法删除曲包 {name}。',
  packsDone: '已导入 {count} 首，跳过 {skipped} 首。',
  packsNotSaved: '存储空间不足或无法保存，曲包仅在本次会话可用。',
  packsManage: '管理曲包（{count}）',
  packsSummary: '{name} · {count} 首',
  packsSessionOnly: '仅本次会话',
  packsDelete: '删除',
  packsDeleteName: '删除曲包 {name}',
  packsGuide: '音频缺失或无法播放，已使用节拍引导音。',
  packsLoaded: '已加载谱面：{title} [{diff} {lv}]',
  packsLoadError: '无法加载曲包谱面。',
  libraryNext: '下一页',
  libraryPrevious: '上一页',
  libraryPage: '第 {page} / {pages} 页',
  officialQuickOpenDrawer: '全部曲目 / 导入谱面',
  songPickerLoading: '正在读取曲库…',
  songPickerEmpty: '曲库为空。打开完整曲库可选示例或导入。',
  songPickerMore: '还有 {count} 首，可在完整曲库查看。',
  shortcutHelp: '快捷键',
  shortcutClose: '关闭快捷键',
  shortcutSpace: '空格',
  shortcutPauseInPlay: '暂停游玩',

  // Bottom Dock & Transport
  leftIrWingTitle: '左侧 6 光束红外 AIR 感应区（上下拖动抬手）',
  rightIrWingTitle: '右侧 6 光束红外 AIR 感应区（上下拖动抬手）',
  sliderGridAria: '16×2 电容滑条触控区',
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
  toastPitchOn: '变速保调：开启',
  toastPitchOff: '变速模式：跟随变调 (Varispeed)',
  toastLoadedDemo: '已加载《{title}》。',
  toastLoadedOfficial: '已加载官方谱面：{title} [{diff} {lv}]',
  toastLoadedLocal: '已加载《{name}》。',
  toastAttachedBgm: '已更换音频，按播放继续。',
  shellAudioError: '无法更换音频。请重新选择音频。',
  shellAudioChartChanged: '曲目已切换。请选好谱面后再添加音频。',
  shellReplayWrongChart: '请先打开录制时使用的谱面。',
  shellReplayInvalid: '回放校验失败。请重新导入有效回放。',
  toastAppliedOffsetB: '已应用判定偏移 B = {val}f',
  toastLoadedReplay: '回放已就绪，按播放开始。',
  toastOfficialLoadError: '无法加载谱面。请重试或另选一首。',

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
  loadSearchPlaceholder: '搜索曲名 / 曲师 / 曲包 / ID…',
  loadShowMore: '加载更多 ({count})',
  loadNoResults: '没有匹配的曲目',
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
  judgeTierFastLate: '快慢',
  judgeTierOff: '关闭',
  optShowJhvLabel: '区分 JHV / JC',
  optShowJhvDesc: 'JHV 与 JC 分色，FAST / LATE 仅随 JC 显示。',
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
  optResetAllConfirm: '恢复游玩、判定、画面、声音和装扮的默认设置？玩家名也会恢复默认。',
  sliderResetTitle: '双击滑块或数值恢复默认值',

  // Charts Drawer (Loader Panel)
  chartsSecOfficialTitle: '曲库',
  chartsSecOfficialTag: '选曲',
  chartsOfficialLoading: '正在加载 CHUNITHM MATE 官方示例谱面目录...',
  chartsOfficialAttachBgm: '挂载原曲音频',
  chartsOfficialBgmReady: '已挂载原曲',
  chartsOfficialGuideAudio: '合成节拍引导音',
  chartsOfficialDesignerPrefix: '谱师',
  chartsSecDemosTitle: '内置测试谱面',
  chartsSecDemosTag: '3 首内置',
  chartsLoadDemoBtn: '加载谱面',
  chartsSecLocalTitle: '本地谱面与音频加载',
  chartsSecLocalTag: '.C2S / .SUS / .UGC / XML',
  chartsDropzoneDesc: '拖入 .zip 曲包、.c2s、.sus、.ugc、Music.xml 或音频（.mp3/.ogg/.wav/.flac/.m4a），支持整目录拖入。',
  chartsSelectFilesBtn: '选择文件',
  chartsSelectFolderBtn: '选择曲目文件夹',
  chartsSecFumenTitle: 'Music.xml 多难度列表',
  chartsSecFumenTag: '多难度切换',
  chartsFumenMissing: '缺少谱面',
  chartsFolderCount: '目录内共 {count} 张谱面',
  chartsStatusBgm: '已加载背景音频：{name}',
  chartsStatusLoaded: '已加载 {name}',
  chartsStatusXmlOnly: '已解析 Music.xml（{title}）— 请拖入对应的 .c2s 文件以游玩。',
  chartsStatusNoneFound: '未检测到受支持的 .c2s / .sus / .ugc / Music.xml 或音频文件。',
  chartsSecStatsTitle: '当前谱面结构概览',
  chartsSecStatsTag: 'IR 统计',
  statJudges: '总物量',
  statNotes: '音符对象',
  statDuration: '谱面时长',
  statBpmSegs: 'BPM 段数',
  statSoflan: '变速区间',
  statDcmGates: 'DCM 门控',
  localChartArtist: '本地谱面',

  // Analytics Drawer
  anaSecBreakdownTitle: '实时判定分布',
  anaSecBreakdownTag: '实时统计',
  anaCeilingSummary: '理论上限：{ceiling} · 扣分：-{deduction} · 连击 {combo}/{maxCombo}',
  anaSecTimingTitle: '打击偏移分布图',
  anaSecTimingTag: '2ms 分桶',
  anaMeanOffset: '平均偏移',
  anaStdDev: '标准差',
  anaSamples: '有效样本',
  anaApplyOffsetBBtn: '一键应用推荐判定偏移 B',
  anaSecReplayTitle: '确定性回放校验',
  anaSecReplayTag: 'VERIFYREPLAY()',
  anaExportBtn: '导出 .json',
  anaImportBtn: '导入 .json',
  anaVerifyBtn: '校验回放',
  anaVerifyIdle: '在「手动游玩」模式游玩或导入 .json 回放文件后，即可执行逐帧确定性校验。',
  anaVerifyNoReplay: '当前暂无已录制或导入的回放数据。',
  anaVerifyNoChart: '请先加载谱面后再执行回放校验。',
  anaVerifyNothingToExport: '暂无可导出的回放，请先加载谱面。',
  anaVerifyExported: '已导出回放（共 {inputs} 帧输入，分数 {score}）。',
  anaVerifyImportErr: '导入失败：{msg}',
  anaVerifyPass: '校验通过 · 分数 {score} · 最大连击 {maxCombo} · 逐位完全一致',
  anaVerifyFail: '校验未通过 · {reason}（实测 {actual} / 预期 {expected}）',

  // Input & Controller Drawer
  inpSecDeckTitle: '触摸',
  inpTouchDeckLabel: '屏幕滑条',
  inpPollingRateLabel: '输入轮询率',
  inpTouchHint: '点按轨道击键，向上滑触发 AIR。',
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
  optTouchAirTitle: 'Touch AIR',
  optTouchAirStart: 'AIR start height',
  optTouchAirRange: 'AIR range',
  optTouchAirReset: 'Reset AIR settings',
  rotatePrompt: 'Rotate to landscape to play',
  shellLoading: 'Loading. Please wait…',
  shellLoadingSong: 'Loading {title}…',
  shellLoadError: 'Loading failed. Choose a song to try again.',
  shellManualKeys: 'Hit with 1–8. Press Space for AIR.',
  shellManualInput: 'See Input for your key bindings.',
  shellManualTouch: 'Tap the lanes. Slide up for AIR.',
  shellManualDeck: 'Tap the slider. Slide on either side for AIR.',
  shellPlayfield: 'Playfield',
  dropOverlayTitle: 'Drop a ZIP Song Pack, CHUNITHM Chart, or Audio',
  dropOverlaySub: '.zip · .c2s · .sus · .ugc · Music.xml · .mp3 / .ogg / .wav / .flac / .m4a',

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
  packsImport: 'Import song pack (.zip)',
  packsEmpty: 'Choose or drop a ZIP song pack to add its songs to your library.',
  packsSource: 'Pack · {name}',
  packsStorageUnavailable: 'Persistent storage is unavailable. Imported packs are available for this session.',
  packsReading: 'Reading {name}…',
  packsChecking: 'Checking {name} ({done}/{total} songs)…',
  packsSaving: 'Saving {name}…',
  packsInvalid: 'Could not read {name}. Check the ZIP and songs.json, if included.',
  packsDeflateUnavailable: 'This browser cannot decompress {name}. Update your browser or recreate the ZIP with Store (no compression).',
  packsDeleteFailed: 'Could not delete {name}.',
  packsDone: 'Imported {count} songs, skipped {skipped}.',
  packsNotSaved: 'Storage is full or unavailable. This pack is available for this session.',
  packsManage: 'Manage song packs ({count})',
  packsSummary: '{name} · {count} songs',
  packsSessionOnly: 'This session',
  packsDelete: 'Delete',
  packsDeleteName: 'Delete song pack {name}',
  packsGuide: 'Using guide audio. The song audio is missing or could not play.',
  packsLoaded: 'Loaded chart: {title} [{diff} {lv}]',
  packsLoadError: 'Could not load the song pack chart.',
  libraryNext: 'Next page',
  libraryPrevious: 'Previous page',
  libraryPage: 'Page {page} of {pages}',
  officialQuickOpenDrawer: 'All songs / Import charts',
  songPickerLoading: 'Loading the song library…',
  songPickerEmpty: 'Open the library to choose a demo or import charts.',
  songPickerMore: '{count} more in the full library.',
  shortcutHelp: 'Keyboard shortcuts',
  shortcutClose: 'Close keyboard shortcuts',
  shortcutSpace: 'Space',
  shortcutPauseInPlay: 'Pause gameplay',

  // Bottom Dock & Transport
  leftIrWingTitle: 'Left 6-Beam IR Air Sensor (drag vertically)',
  rightIrWingTitle: 'Right 6-Beam IR Air Sensor (drag vertically)',
  sliderGridAria: '16x2 Capacitive Touch Slider',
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
  toastPitchOn: 'Pitch Preservation ON',
  toastPitchOff: 'Varispeed Mode',
  toastLoadedDemo: 'Loaded {title}.',
  toastLoadedOfficial: 'Loaded Official: {title} [{diff} {lv}]',
  toastLoadedLocal: 'Loaded {name}.',
  toastAttachedBgm: 'Audio replaced. Press Play to continue.',
  shellAudioError: 'Could not replace audio. Choose the audio file again.',
  shellAudioChartChanged: 'The song changed. Select the chart before adding audio.',
  shellReplayWrongChart: 'Open the chart used for this replay first.',
  shellReplayInvalid: 'Replay verification failed. Import a valid replay.',
  toastAppliedOffsetB: 'Applied Offset B = {val}f',
  toastLoadedReplay: 'Replay ready. Press Play to start.',
  toastOfficialLoadError: 'Could not load the chart. Try again or choose another song.',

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
  loadSearchPlaceholder: 'Search title / artist / pack / ID…',
  loadShowMore: 'Show more ({count})',
  loadNoResults: 'No matching songs',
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
  judgeTierFastLate: 'F/L',
  judgeTierOff: 'OFF',
  optShowJhvLabel: 'Distinguish JHV / JC',
  optShowJhvDesc: 'Use separate colors for JHV and JC. Between these grades, FAST/LATE applies to JC.',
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
  optResetAllConfirm: 'Reset Play, Timing, Display, Sound and Profile to defaults? This includes your player name.',
  sliderResetTitle: 'Double-click to reset to default',

  // Charts Drawer (Loader Panel)
  chartsSecOfficialTitle: 'Song Library',
  chartsSecOfficialTag: 'CHARTS',
  chartsOfficialLoading: 'Loading CHUNITHM MATE official showcase catalog...',
  chartsOfficialAttachBgm: 'Attach BGM',
  chartsOfficialBgmReady: 'BGM Attached',
  chartsOfficialGuideAudio: 'Synth Guide Track',
  chartsOfficialDesignerPrefix: 'Chart',
  chartsSecDemosTitle: 'Clean-Room Showcase Demos',
  chartsSecDemosTag: '3 BUILT-IN',
  chartsLoadDemoBtn: 'Load Demo',
  chartsSecLocalTitle: 'Local Chart & Audio Loader',
  chartsSecLocalTag: '.C2S / .SUS / .UGC / XML',
  chartsDropzoneDesc: 'Drop a .zip song pack, .c2s, .sus, .ugc, Music.xml, or audio (.mp3/.ogg/.wav/.flac/.m4a) files or an entire song folder.',
  chartsSelectFilesBtn: 'Select Files',
  chartsSelectFolderBtn: 'Select Folder',
  chartsSecFumenTitle: 'Music.xml Difficulties',
  chartsSecFumenTag: 'MULTI-CHART',
  chartsFumenMissing: 'missing',
  chartsFolderCount: '{count} charts in folder',
  chartsStatusBgm: 'Loaded BGM: {name}',
  chartsStatusLoaded: 'Loaded {name}',
  chartsStatusXmlOnly: 'Parsed Music.xml ({title}) — drop matching .c2s files to play.',
  chartsStatusNoneFound: 'No supported .c2s/.sus/.ugc/Music.xml/audio files found.',
  chartsSecStatsTitle: 'Active Chart Telemetry',
  chartsSecStatsTag: 'IR SUMMARY',
  statJudges: 'Judges',
  statNotes: 'Notes',
  statDuration: 'Duration',
  statBpmSegs: 'BPM Segs',
  statSoflan: 'Soflan',
  statDcmGates: 'DCM Gates',
  localChartArtist: 'Local Chart',

  // Analytics Drawer
  anaSecBreakdownTitle: 'Judgement Breakdown',
  anaSecBreakdownTag: 'LIVE COUNTS',
  anaCeilingSummary: 'Ceiling: {ceiling} · Deduction: -{deduction} · Combo {combo}/{maxCombo}',
  anaSecTimingTitle: 'Timing Offset Distribution',
  anaSecTimingTag: '2MS BINS',
  anaMeanOffset: 'Mean Offset',
  anaStdDev: 'Std Dev',
  anaSamples: 'Samples',
  anaApplyOffsetBBtn: 'Apply Suggested Offset B',
  anaSecReplayTitle: 'Deterministic Replay',
  anaSecReplayTag: 'VERIFYREPLAY()',
  anaExportBtn: 'Export .json',
  anaImportBtn: 'Import .json',
  anaVerifyBtn: 'verifyReplay()',
  anaVerifyIdle: 'Play in PLAY mode or import a .json replay to verify determinism.',
  anaVerifyNoReplay: 'No replay recorded or imported yet.',
  anaVerifyNoChart: 'Load a chart before running verifyReplay().',
  anaVerifyNothingToExport: 'Nothing to export — load a chart first.',
  anaVerifyExported: 'Exported replay ({inputs} input frames, score {score}).',
  anaVerifyImportErr: 'Import error: {msg}',
  anaVerifyPass: 'PASS · Score {score} · MaxCombo {maxCombo} · Exact bit-for-bit match',
  anaVerifyFail: 'FAIL · {reason} (actual {actual} vs expected {expected})',

  // Input & Controller Drawer
  inpSecDeckTitle: 'Touch',
  inpTouchDeckLabel: 'On-screen slider',
  inpPollingRateLabel: 'Input polling rate',
  inpTouchHint: 'Tap the lanes to hit notes. Slide up for AIR.',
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
  inpResetKeybindsBtn: 'Reset Default Keybinds',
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
  readonly lineColor: string;
}> = Object.freeze([
  { id: '000012', name: 'CHUNITHM Mate', lineColor: 'orange' },
  { id: '000011', name: 'CHUNITHM VERSE', lineColor: 'skyblue' },
  { id: '000057', name: 'Metaverse 【2】', lineColor: 'white' },
  { id: '000055', name: 'アニマリア 【1】', lineColor: 'orange' },
  { id: '000510', name: 'Linked VERSE 裏ボス', lineColor: 'white' },
  { id: '000052', name: 'Metaverse 【1】', lineColor: 'blue' },
  { id: '000050', name: 'SeelischTact 【1】', lineColor: 'white' },
  { id: '000059', name: 'Genesis Of Destiny 【2】', lineColor: 'orange' },
  { id: '000009', name: 'CHUNITHM SUN', lineColor: 'skyblue' },
]);

const OVERVIEW_TEXT_EN = {
  title: 'Chart overview', close: 'Close', empty: 'Open a chart to see its notes here.',
  settings: 'Display settings', settingsCompact: 'Display', closeSettings: 'Close display settings', layout: 'Chart layout',
  fitCompact: 'Fit chart', fitHeightCompact: 'Fit height', followCompact: 'Follow', scrollSettings: 'More below',
  zoom: 'Zoom', layers: 'Chart layers',
  zoomIn: 'Zoom in', zoomOut: 'Zoom out', fitHeight: 'Fit height', fit: 'Fit chart', columns: 'Column length (measures)',
  skin: 'Skin', skinFlat: 'Flat', skinOfficial: 'Official',
  follow: 'Follow playhead', png: 'Save PNG', saving: 'Saving…', failed: 'Could not save the chart image.',
  rhythm: 'Note values', measures: 'Measure numbers', tempo: 'BPM & meter', lanes: 'Lane grid', groups: 'Timing groups',
  judge: 'Judge windows', heaven: 'Show JHV', air: 'Show AIR', density: 'Density', ticks: 'Long note ticks',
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
  slideLoading: 'Finding a hand path…', slideUnavailable: 'No hand path found.',
  slideImpossible: 'No single-hand path for all JHV.', slideTight: 'Tight timing',
  slideHoldStill: 'Hold {keys} in place', slideHold: 'Hold {keys}', slideHoldEnd: 'Hold to the end',
  slideFrom: 'Slide {from} to {to}', slideTo: 'Slide to {keys}', slideStart: 'Start at {keys}',
  slideMoveFrom: 'Lift {from} → {to}', slideMove: 'Lift to {keys}', slideRepress: 'Re-press {keys}',
  slideTurns: '{count} turns across {width} keys', slideMany: '{count} slides across {width} keys',
  slideManyMoves: 'Lift {count} times along the path',
  slideKeyHeld: 'Held', slideKeyOpen: 'Counts', slideKeyWait: 'Wait',
  slideRule: 'Clear each key as blue nears. Early holds don’t count.',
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

type OverviewText = Record<keyof typeof OVERVIEW_TEXT_EN, string>;

const OVERVIEW_TEXT: Record<StudioLocale | 'ja', OverviewText> = {
  en: OVERVIEW_TEXT_EN,
  'zh-CN': {
    title: '谱面总览', close: '关闭', empty: '打开谱面后，可在这里查看音符。',
    settings: '显示设置', settingsCompact: '显示设置', closeSettings: '关闭显示设置', layout: '谱面布局',
    fitCompact: '适应屏幕', fitHeightCompact: '适应高度', followCompact: '跟随播放', scrollSettings: '向下滑动查看更多',
    zoom: '缩放', layers: '谱面图层',
    zoomIn: '放大', zoomOut: '缩小', fitHeight: '适应高度', fit: '适应屏幕', columns: '列长（按小节）',
    skin: '皮肤', skinFlat: '扁平', skinOfficial: '官方',
    follow: '跟随播放', png: '保存 PNG', saving: '正在保存…', failed: '无法保存谱面图片。',
    rhythm: '音分', measures: '小节号', tempo: 'BPM 与拍号', lanes: '轨道网格', groups: '时间组',
    judge: '判定区间', heaven: '显示 JHV', air: '显示 AIR', density: '物量密度', ticks: '长条判定点',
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
    slideLoading: '正在找划法…', slideUnavailable: '暂未找到推荐划法。',
    slideImpossible: '这根 SLIDE 无法单手全 JHV。', slideTight: '较紧',
    slideHoldStill: '按住 {keys} 不动', slideHold: '按住 {keys}', slideHoldEnd: '按住到尾',
    slideFrom: '{from} 滑到 {to}', slideTo: '滑到 {keys}', slideStart: '从 {keys} 起',
    slideMoveFrom: '{from} 松手，换到 {to}', slideMove: '换手位到 {keys}', slideRepress: '松手后重按 {keys}',
    slideTurns: '左右折返 {count} 次，跨度 {width} 键', slideMany: '分 {count} 段滑，跨度 {width} 键',
    slideManyMoves: '中途松手 {count} 次',
    slideKeyHeld: '按住', slideKeyOpen: '算数', slideKeyWait: '先空着',
    slideRule: '蓝条快到时，键要先空一下。一直按着不算。',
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
    fitCompact: '全体表示', fitHeightCompact: '高さに調整', followCompact: '再生追従', scrollSettings: '下にスクロール',
    zoom: 'ズーム', layers: '譜面レイヤー',
    zoomIn: '拡大', zoomOut: '縮小', fitHeight: '高さに合わせる', fit: '画面に合わせる', columns: '列の長さ（小節）',
    skin: 'スキン', skinFlat: 'フラット', skinOfficial: '公式',
    follow: '再生位置を追従', png: 'PNG を保存', saving: '保存中…', failed: '譜面画像を保存できませんでした。',
    rhythm: '音価', measures: '小節番号', tempo: 'BPM と拍子', lanes: 'レーンの目盛', groups: '速度グループ',
    judge: '判定範囲', heaven: 'JHV を表示', air: 'AIR を表示', density: 'ノーツ密度', ticks: 'ロングノーツの判定点',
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
    slideLoading: '押さえ方を確認中…', slideUnavailable: '押さえ方が見つかりませんでした。',
    slideImpossible: '片手ではすべて JHV にできません。', slideTight: 'タイミング厳しめ',
    slideHoldStill: '{keys} を押したまま', slideHold: '{keys} を押さえる', slideHoldEnd: '終点までキープ',
    slideFrom: '{from} から {to} へ滑らせる', slideTo: '{keys} へ滑らせる', slideStart: '{keys} から始める',
    slideMoveFrom: '{from} で離して {to} へ', slideMove: '手を離して {keys} へ', slideRepress: '{keys} を押し直す',
    slideTurns: '左右に {count} 回切り返す（幅 {width} 鍵）', slideMany: '{count} 段階で滑らせる（幅 {width} 鍵）',
    slideManyMoves: '途中で {count} 回手を離す',
    slideKeyHeld: '押す', slideKeyOpen: '判定', slideKeyWait: '待つ',
    slideRule: '青い帯が来る直前に一度離しておくと、押したときに判定されます。',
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
