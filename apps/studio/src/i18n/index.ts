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
  readonly modeReplayTitle: string;
  readonly tabOptions: string;
  readonly tabCharts: string;
  readonly tabAnalytics: string;
  readonly tabInput: string;
  readonly theaterBtn: string;
  readonly theaterTitle: string;
  readonly localeSwitchTitle: string;
  readonly officialQuickBtn: string;
  readonly officialQuickTitle: string;
  readonly officialQuickHeader: string;
  readonly officialQuickEmpty: string;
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

  // Bottom Dock & Transport
  readonly leftIrWingTitle: string;
  readonly rightIrWingTitle: string;
  readonly sliderGridAria: string;
  readonly playPauseTitle: string;
  readonly playPauseAria: string;
  readonly restartTitle: string;
  readonly restartAria: string;
  readonly prevBarTitle: string;
  readonly prevBarAria: string;
  readonly nextBarTitle: string;
  readonly nextBarAria: string;
  readonly scrubberAria: string;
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
  readonly toastAppliedOffsetB: string;
  readonly toastLoadedReplay: string;
  readonly toastOfficialLoadError: string;

  // Options Drawer — Section 1: Scroll & Gameplay
  readonly optSecScrollTitle: string;
  readonly optSecScrollTag: string;
  readonly optSpeedLabel: string;
  readonly optSpeedQuickDesc: string;
  readonly optMirrorLabel: string;
  readonly optMirrorDesc: string;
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
  readonly optSecTimingTag: string;
  readonly optOffsetALabel: string;
  readonly optOffsetBLabel: string;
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
  readonly optSecFieldTag: string;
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
  readonly optArcadeWingDesc: string;
  readonly optHudFrameThemeLabel: string;
  readonly optHudFrameThemeDesc: string;
  readonly hudThemeMate: string;
  readonly hudThemeVerse: string;
  readonly hudThemeSun: string;
  readonly optOfficialStageLabel: string;
  readonly optOfficialStageDesc: string;
  readonly stageAutoOption: string;
  readonly optSecProfileTitle: string;
  readonly optSecProfileTag: string;
  readonly optPlayerNameLabel: string;
  readonly optPlayerNameDesc: string;
  readonly optCharacterLabel: string;
  readonly optCharacterDesc: string;
  readonly optCharacterImageLabel: string;
  readonly optSkillLabel: string;
  readonly optSkillDesc: string;
  readonly optSkillGradeLabel: string;
  readonly optAvatarLabel: string;
  readonly optNameplateLabel: string;
  readonly optTitleLabel: string;
  readonly optVoiceLabel: string;
  readonly optProfileDefault: string;
  readonly openingTrackStart: string;
  readonly openingSkipHint: string;
  readonly loadSearchPlaceholder: string;
  readonly loadShowMore: string;
  readonly loadNoResults: string;
  readonly optFieldWallLabel: string;
  readonly optFieldWallOff: string;
  readonly optFieldWallSkinLabel: string;
  readonly optFieldWallSkinDesc: string;
  readonly fieldWallSkin0001: string;
  readonly fieldWallSkin0002: string;
  readonly fieldWallSkin0003: string;
  readonly optFieldColorLabel: string;
  readonly optFieldColorTintSuffix: string;
  readonly optGuideLineLabel: string;
  readonly optGuideLineAria: string;
  readonly optGuideLineOff: string;
  readonly optNoteThicknessLabel: string;
  readonly optStagePaletteLabel: string;

  // Options Drawer — Section 4: Judgement & Layer 14 Field Info
  readonly optSecHudTitle: string;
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
  readonly jhvRuleLead: string;
  readonly jhvRuleBody: string;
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
  readonly optSecAudioTag: string;
  readonly optBgmVolLabel: string;
  readonly optMasterSeLabel: string;
  readonly optGuideSeLabel: string;
  readonly optTapSeLabel: string;
  readonly optExTapSeLabel: string;
  readonly optSlideHoldSeLabel: string;
  readonly optAirSeLabel: string;
  readonly optFlickSeLabel: string;
  readonly optSkillSeLabel: string;
  readonly optGainSuffix: string;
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
  readonly inpSecDeckTag: string;
  readonly inpTouchDeckLabel: string;
  readonly inpTouchDeckDesc: string;
  readonly inpPollingRateLabel: string;
  readonly inpPollingRateAria: string;
  readonly inpSecKbTitle: string;
  readonly inpSecKbTag: string;
  readonly inpRemapIdle: string;
  readonly inpRemapListeningLane: string;
  readonly inpRemapListeningAir: string;
  readonly inpAirHold: string;
  readonly inpAirAction: string;
  readonly inpIrStepUp: string;
  readonly inpIrStepDown: string;
  readonly inpResetKeybindsBtn: string;
  readonly inpSecHwTitle: string;
  readonly inpSecHwTag: string;
  readonly inpWsTitle: string;
  readonly inpHidTitle: string;
  readonly inpHidProfileLabel: string;
  readonly inpHidProfileGeneric: string;
  readonly inpHidConnectBtn: string;
  readonly inpUsbTitle: string;
  readonly inpUsbConnectBtn: string;
  readonly inpSerialTitle: string;
  readonly inpSerialProtocolLabel: string;
  readonly inpSerialConnectBtn: string;
  readonly inpConnectBtn: string;
  readonly inpDisconnectBtn: string;
  readonly inpStatusDisconnected: string;
  readonly inpStatusConnected: string;
  readonly inpStatusConnecting: string;
  readonly inpStatusReady: string;
  readonly inpStatusUnavailable: string;
  readonly inpMonitorFmt: string;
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
  resultBack: '返回',
  resultActions: '结算操作',
  // Document & Shell
  pageTitle: 'MuniPlay Studio — 中二节奏 (CHUNITHM) 街机谱面游玩与仿真工作台',
  drawerAriaLabel: '工作台侧边栏面板',
  closeDrawerTitle: '关闭面板 (Esc)',
  closeDrawerAria: '关闭面板',
  exitTheater: '退出影院',
  touchPause: '暂停',
  touchInterrupted: '系统手势打断了多指触控，请在手机设置里关闭三指截屏等多指手势，或把本应用加入游戏模式',
  inpTouchTestTitle: '触点自检',
  inpTouchTestPrompt: '在这里同时放下多根手指',
  inpTouchTestStats: '当前 {current} · 本次最多 {peak} · 被系统打断 {interruptions} 次',
  optTouchAirTitle: '触摸 AIR（占 16:9 画框高度）',
  optTouchAirStart: 'AIR 起始高度',
  optTouchAirRange: 'AIR 判定范围',
  optTouchAirReset: '恢复默认',
  rotatePrompt: '请横屏',
  dropOverlayTitle: '拖入 ZIP 曲包、CHUNITHM 谱面或音频文件',
  dropOverlaySub: '.zip · .c2s · .sus · .ugc · Music.xml · .mp3 / .ogg / .wav / .flac / .m4a',

  // Header Bar
  headerGaugeLabel: '血条',
  headerGaugeBorderTitle: '70% 通关判定线',
  modeAriaLabel: '仿真模式切换',
  modePlay: '手动游玩',
  modePlayTitle: '实时交互手动游玩模式',
  modeAuto: '自动演奏',
  modeAutoTitle: '理论值 AJC 自动演示模式',
  modeReplay: '回放校验',
  modeReplayTitle: '确定性回放重演与校验模式',
  tabOptions: '选项',
  tabCharts: '谱面',
  tabAnalytics: '分析',
  tabInput: '输入',
  theaterBtn: '影院',
  theaterTitle: '切换沉浸式影院模式 (F)',
  localeSwitchTitle: '切换界面语言 (中文 / English)',
  officialQuickBtn: '官方谱面',
  officialQuickTitle: '快速选曲与导入曲包',
  officialQuickHeader: '快速选曲',
  officialQuickEmpty: '未检测到本地街机资源包 (/game-assets/)',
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
  officialQuickOpenDrawer: '打开完整选曲抽屉',

  // Bottom Dock & Transport
  leftIrWingTitle: '左侧 6 光束红外 AIR 感应区（上下拖动抬手）',
  rightIrWingTitle: '右侧 6 光束红外 AIR 感应区（上下拖动抬手）',
  sliderGridAria: '16×2 电容滑条触控区',
  playPauseTitle: '播放 / 暂停（Space · 手动模式下按 Esc 或 P 暂停）',
  playPauseAria: '播放或暂停',
  restartTitle: '重新开始 (R)',
  restartAria: '重新开始当前谱面',
  prevBarTitle: '后退 1 小节 (←)',
  prevBarAria: '上一小节',
  nextBarTitle: '前进 1 小节 (→)',
  nextBarAria: '下一小节',
  scrubberAria: '谱面密度与变速时间轴进度条',
  loopATitle: '设置 A-B 循环起点 ([)',
  loopBTitle: '设置 A-B 循环终点 (])',
  loopClearBtn: '清除',
  loopClearTitle: '清除 A-B 循环 (\\)',
  rateLabel: '倍速',
  rateAria: '练习播放倍速',
  pitchBtn: '保调',
  pitchTitle: '切换变速保调 (Pitch Preservation) 练习模式',

  // Toast Messages
  toastLoopASet: '已设置 A-B 循环起点：{sec}s',
  toastLoopABActive: 'A-B 循环已启用（{a}s – {b}s）',
  toastLoopBError: '循环终点 B 必须晚于起点 A',
  toastLoopCleared: '已清除 A-B 循环区间',
  toastPitchOn: '变速保调：开启',
  toastPitchOff: '变速模式：跟随变调 (Varispeed)',
  toastLoadedDemo: '已加载测试谱面：{title} (.{fmt})',
  toastLoadedOfficial: '已加载官方谱面：{title} [{diff} {lv}]',
  toastLoadedLocal: '已加载本地谱面：{name}',
  toastAttachedBgm: '已挂载原曲音频：{name}',
  toastAppliedOffsetB: '已应用判定偏移 B = {val}f',
  toastLoadedReplay: '已导入回放记录（{count} 帧输入）',
  toastOfficialLoadError: '加载官方谱面失败：{msg}',

  // Options Drawer — Section 1: Scroll & Gameplay
  optSecScrollTitle: '流速与玩法设置',
  optSecScrollTag: '流速 / 镜像',
  optSpeedLabel: '流速 (Note Speed)',
  optSpeedQuickDesc: '快捷流速预设（1.00–15.00 / 16–19 / SONIC）',
  optMirrorLabel: '镜像 (Mirror)',
  optMirrorDesc: '无损水平镜像翻转 (16 - lane - width)',
  optTrackSkipLabel: '提前跳过 (Track Skip)',
  optTrackSkipDesc: '当理论最高分低于目标线时立即结束',
  trackSkipOff: '关闭 (OFF)',
  trackSkipBest: '本谱本地最佳 (BEST)',
  trackSkipBorder: '通关线 Clear Border (70%)',
  trackSkipS: 'Rank S (975,000)',
  trackSkipSPlus: 'Rank S+ (990,000)',
  trackSkipSS: 'Rank SS (1,000,000)',
  trackSkipSSPlus: 'Rank SS+ (1,005,000)',
  trackSkipSSS: 'Rank SSS (1,007,500)',
  trackSkipSSSPlus: 'Rank SSS+ (1,009,000)',
  trackSkipFC: '全连 Full Combo (FC)',
  trackSkipAJ: '全正义 All Justice (AJ)',
  trackSkipAJC: '理论值 All Justice Critical (AJC)',

  // Options Drawer — Section 2: Timing & Judge Preset
  optSecTimingTitle: '延时偏移与判定预设',
  optSecTimingTag: '帧 / 毫秒',
  optOffsetALabel: '谱面延时 A（画面同步）',
  optOffsetBLabel: '判定偏移 B（判定窗口）',
  optJudgePresetLabel: '判定严苛预设',
  presetNormal: 'Normal（街机标准判定）',
  presetLv1: 'Lv.1（严格 Tap ±1.5f）',
  presetLv2: 'Lv.2（严格 Tap ±1.0f）',
  presetLv3: 'Lv.3（极限 Tap ±0.5f）',
  presetAir: 'Air（严格抬手判定）',
  presetLv2Air: 'Lv.2 + 严格抬手判定',
  winColGrade: '判定',
  winColTapHard: 'Tap 严',
  winColTapEasy: 'Tap 宽',
  winColAirUp: 'Air 上抬',

  // Options Drawer — Section 3: Field & Stage Visuals
  optSecFieldTitle: '场地与舞台视觉',
  optSecFieldTag: '3D 舞台 / 挡板',
  optQualityLabel: '画质',
  optQualityDesc: '自动按帧时间调节画质。低档上限 1280×720，极速档上限 960×540。两档均关闭抗锯齿并简化 HUD。',
  optQualityAuto: '自动',
  optQualityHigh: '高',
  optQualityMedium: '中',
  optQualityLow: '低',
  optQualityMinimal: '极速',
  optQualityPending: '暂停后生效',
  performanceTitle: '性能信息',
  performanceGpuTiming: 'GPU 计时',
  performanceGpuTimingDesc: 'GPU 计时本身有少量开销。',
  performanceDebugOverlay: '调试信息',
  performanceDebugOverlayDesc: '游玩时显示帧率和渲染数据，并开启 GPU 计时。',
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
  optArcadeHudLabel: '街机游玩界面 (Arcade HUD)',
  optArcadeHudDesc: '显示原版 1920×1080 街机顶部信息栏、血条与分数框',
  optArcadeWingLabel: '角色与企鹅伴侣',
  optArcadeWingDesc: '显示左下角角色立绘名牌与右下角中二企鹅形象',
  optHudFrameThemeLabel: '界面主题框',
  optHudFrameThemeDesc: '切换 CHUNITHM 世代街机顶框装饰样式',
  hudThemeMate: 'CHUNITHM Mate',
  hudThemeVerse: 'CHUNITHM VERSE',
  hudThemeSun: 'CHUNITHM SUN',
  optOfficialStageLabel: '官方舞台背景',
  optOfficialStageDesc: '使用官方实机提取的 3D 舞台背景与轨道配色',
  stageAutoOption: '跟随曲目 (Auto)',
  optSecProfileTitle: '角色 · 技能 · 外观',
  optSecProfileTag: 'SKILL / LOOK',
  optPlayerNameLabel: '玩家名',
  optPlayerNameDesc: '最多 {max} 个全角字符。留空使用 {name}。',
  optCharacterLabel: '角色',
  optCharacterDesc: '选择 HUD 角色立绘与头像 (Chara.xml 全量目录)',
  optCharacterImageLabel: '角色差分立绘',
  optSkillLabel: '角色技能 (Skill.xml)',
  optSkillDesc: '技能按官方 Gauge Assist / Damage Guard / Death Penalty 规则影响血条',
  optSkillGradeLabel: '技能等级 (GRADE)',
  optAvatarLabel: '企鹅装扮',
  optNameplateLabel: '姓名框 (NamePlate)',
  optTitleLabel: '称号 (Trophy)',
  optVoiceLabel: '系统语音 (System Voice)',
  optProfileDefault: '默认',
  openingTrackStart: 'TRACK START',
  openingSkipHint: '点击 / 按任意键跳过开场演出',
  loadSearchPlaceholder: '搜索曲名 / 曲师 / 曲包 / ID…',
  loadShowMore: '加载更多 ({count})',
  loadNoResults: '没有匹配的曲目',
  optFieldWallLabel: '挡板高度 (Field Wall)',
  optFieldWallOff: '关闭 (0)',
  optFieldWallSkinLabel: '挡板贴图样式',
  optFieldWallSkinDesc: '切换官方 ddsFieldWall 实体挡板纹理',
  fieldWallSkin0001: '0001 默认深灰',
  fieldWallSkin0002: '0002 晴空浅蓝',
  fieldWallSkin0003: '0003 夜幕深紫',
  optFieldColorLabel: '轨道亮度 (Field Color)',
  optFieldColorTintSuffix: '亮度',
  optGuideLineLabel: '分轨线 (Guide Line)',
  optGuideLineAria: '分轨线等分数',
  optGuideLineOff: '关闭',
  optNoteThicknessLabel: '音符厚度',
  optStagePaletteLabel: '程序化回退配色（无资源包时生效）',

  // Options Drawer — Section 4: Judgement & Layer 14 Field Info
  optSecHudTitle: '判定文字与轨道中央信息',
  optJudgePosLabel: '判定文字位置',
  optJudgePosAria: '判定文字高度位置',
  judgePos0: '下',
  judgePos1: '中',
  judgePos2: '上',
  judgePos3: '天',
  optJudgeDetailLabel: '判定详情矩阵（JCR / JUS / ATK）',
  judgeTierAll: '两者',
  judgeTierJudge: '仅判定',
  judgeTierFastLate: '仅快慢',
  judgeTierOff: '关闭',
  jhvRuleLead: 'JHV (±1.0f) 规则：',
  jhvRuleBody: 'JHV 与 JCR 共用主字开关，JHV 永不显示快慢。三类判定分别设置，MISS 始终显示。',
  optShowJhvLabel: '区分 Justice Heaven (JHV)',
  optShowJhvDesc: '将 ±1.0f 的 JHV 与 ±2.0f 的 JCR 分色显示',
  optFieldInfoLabel: '轨道中央信息 (Layer 14)',
  optFieldInfoDesc: 'BEST 使用本机该谱面的常速完整手动成绩，缺记录时目标为 0',
  fieldInfoOff: '关闭 (OFF)',
  fieldInfoCombo: '连击数 (Combo)',
  fieldInfoScore: '当前分数 (Score +)',
  fieldInfoScoreMinus: '剩余理论分 (Score -)',
  fieldInfoBorderS: 'S 线余量 (975k)',
  fieldInfoBorderSPlus: 'S+ 线余量 (990k)',
  fieldInfoBorderSS: 'SS 线余量 (1,000k)',
  fieldInfoBorderSSPlus: 'SS+ 线余量 (1,005k)',
  fieldInfoBorderSSS: 'SSS 线余量 (1,007.5k)',
  fieldInfoBorderSSSPlus: 'SSS+ 线余量 (1,009k)',
  fieldInfoBest: '本谱本地最佳余量 (BORDER BEST)',
  fieldInfoFastLate: 'FAST / LATE 计数',

  // Options Drawer — Section 5: Audio & SE
  optSecAudioTitle: '音频与打击音合成',
  optSecAudioTag: '预设 A–J',
  optBgmVolLabel: '背景音乐音量 (BGM)',
  optMasterSeLabel: '总打击音音量 (Master SE)',
  optGuideSeLabel: '导引音音量 (Guide SE)',
  optTapSeLabel: 'TAP 音量 (Tap SE)',
  optExTapSeLabel: 'ExTAP 音量 (ExTap SE)',
  optSlideHoldSeLabel: 'SLIDE / HOLD 音量 (Slide/Hold SE)',
  optAirSeLabel: 'AIR 音量 (Air SE)',
  optFlickSeLabel: 'FLICK 音量 (Flick SE)',
  optSkillSeLabel: '技能发动与追加判定音量',
  optGainSuffix: '增益',
  optAppendSeLabel: '判定附加音效',
  appendSeSkill: '技能计数变化',
  appendSeOff: '关闭 (OFF)',
  appendSeMiss: '仅 MISS',
  appendSeAttack: 'ATTACK 及以下',
  appendSeJustice: 'JUSTICE 及以下',
  appendSeAll: '所有非 JHV 判定',
  optSePresetLabel: '打击音预设',
  optSeTestBtn: '试听',
  optResetAllBtn: '恢复全部默认选项',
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
  inpSecDeckTitle: '虚拟触控条与轮询率',
  inpSecDeckTag: '60 / 120 HZ',
  inpTouchDeckLabel: '光学 16×2 触控滑条与红外翼',
  inpTouchDeckDesc: '在 16:9 舞台下方停靠多点触控滑条与双侧抬手感应条',
  inpPollingRateLabel: 'AirInput 轮询率',
  inpPollingRateAria: '输入轮询频率',
  inpSecKbTitle: '键盘映射与改键',
  inpSecKbTag: '16 轨 + AIR',
  inpRemapIdle: '点击任意轨道或 AIR 动作，再按下目标按键即可改键（按 Esc 取消）。',
  inpRemapListeningLane: '请按下轨道 {lane} 的绑定按键...（按 Esc 取消）',
  inpRemapListeningAir: '请按下「{action}」的绑定按键...（按 Esc 取消）',
  inpAirHold: '持续抬手 (Air Hold)',
  inpAirAction: '拍打判定 (Air Action)',
  inpIrStepUp: '红外上移 (IR Up)',
  inpIrStepDown: '红外下移 (IR Down)',
  inpResetKeybindsBtn: '恢复默认键位',
  inpSecHwTitle: '硬件手台接入',
  inpSecHwTag: 'WS / HID / USB / 串口',
  inpWsTitle: 'Brokenithm WebSocket',
  inpHidTitle: 'WebHID 手台 (Tasoller / 源控)',
  inpHidProfileLabel: '手台配置',
  inpHidProfileGeneric: '通用 32 键电容滑条',
  inpHidConnectBtn: '连接 HID',
  inpUsbTitle: 'WebUSB 手台 (Tasoller Bulk)',
  inpUsbConnectBtn: '连接 USB',
  inpSerialTitle: 'WebSerial 串口 (SEGA / OpeNITHM)',
  inpSerialProtocolLabel: '通讯协议',
  inpSerialConnectBtn: '连接串口',
  inpConnectBtn: '连接',
  inpDisconnectBtn: '断开',
  inpStatusDisconnected: '未连接',
  inpStatusConnected: '已连接',
  inpStatusConnecting: '连接中',
  inpStatusReady: '就绪',
  inpStatusUnavailable: '浏览器不支持',
  inpMonitorFmt: '滑条掩码: 0x{hex} · 红外 IR: {air} · 设备数: {slots}',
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
  resultBack: 'Back',
  resultActions: 'Result actions',
  // Document & Shell
  pageTitle: 'MuniPlay Studio — CHUNITHM Arcade Chart Workbench',
  drawerAriaLabel: 'Workbench inspector drawer',
  closeDrawerTitle: 'Close Drawer (Esc)',
  closeDrawerAria: 'Close drawer',
  exitTheater: 'Exit Theater',
  touchPause: 'Pause',
  touchInterrupted: 'A system gesture interrupted multi-touch. Turn off gestures such as three-finger screenshots in your phone settings, or add this app to Game Mode.',
  inpTouchTestTitle: 'Multi-touch test',
  inpTouchTestPrompt: 'Place several fingers here at once',
  inpTouchTestStats: 'Active {current} · Peak {peak} · System interruptions {interruptions}',
  optTouchAirTitle: 'Touch AIR (% of 16:9 frame height)',
  optTouchAirStart: 'AIR start height',
  optTouchAirRange: 'AIR detection range',
  optTouchAirReset: 'Restore defaults',
  rotatePrompt: 'Please rotate to landscape',
  dropOverlayTitle: 'Drop a ZIP Song Pack, CHUNITHM Chart, or Audio',
  dropOverlaySub: '.zip · .c2s · .sus · .ugc · Music.xml · .mp3 / .ogg / .wav / .flac / .m4a',

  // Header Bar
  headerGaugeLabel: 'GAUGE',
  headerGaugeBorderTitle: '70% Clear Border',
  modeAriaLabel: 'Simulation mode',
  modePlay: 'PLAY',
  modePlayTitle: 'Interactive gameplay mode',
  modeAuto: 'AUTO',
  modeAutoTitle: 'Perfect AJC Autoplay mode',
  modeReplay: 'REPLAY',
  modeReplayTitle: 'Deterministic Replay playback',
  tabOptions: 'Options',
  tabCharts: 'Charts',
  tabAnalytics: 'Analytics',
  tabInput: 'Input',
  theaterBtn: 'Theater',
  theaterTitle: 'Toggle distraction-free Theater mode (F)',
  localeSwitchTitle: 'Switch UI language (中文 / English)',
  officialQuickBtn: 'Official',
  officialQuickTitle: 'Quick song selection and pack import',
  officialQuickHeader: 'Quick Song Selection',
  officialQuickEmpty: 'No local game-asset pack found (/game-assets/)',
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
  officialQuickOpenDrawer: 'Open Full Charts Drawer',

  // Bottom Dock & Transport
  leftIrWingTitle: 'Left 6-Beam IR Air Sensor (drag vertically)',
  rightIrWingTitle: 'Right 6-Beam IR Air Sensor (drag vertically)',
  sliderGridAria: '16x2 Capacitive Touch Slider',
  playPauseTitle: 'Play / Pause (Space · Esc or P pauses in PLAY mode)',
  playPauseAria: 'Play or Pause',
  restartTitle: 'Restart (R)',
  restartAria: 'Restart chart',
  prevBarTitle: 'Step -1 Measure (←)',
  prevBarAria: 'Previous measure',
  nextBarTitle: 'Step +1 Measure (→)',
  nextBarAria: 'Next measure',
  scrubberAria: 'Timeline minimap scrubber',
  loopATitle: 'Set A-B loop start ([)',
  loopBTitle: 'Set A-B loop end (])',
  loopClearBtn: 'Clr',
  loopClearTitle: 'Clear A-B loop (\\)',
  rateLabel: 'RATE',
  rateAria: 'Playback rate',
  pitchBtn: 'Pitch',
  pitchTitle: 'Toggle Pitch Preservation for practice rates',

  // Toast Messages
  toastLoopASet: 'Loop A set at {sec}s',
  toastLoopABActive: 'Loop A–B active ({a}s – {b}s)',
  toastLoopBError: 'Loop B must be after Loop A',
  toastLoopCleared: 'A–B Loop cleared',
  toastPitchOn: 'Pitch Preservation ON',
  toastPitchOff: 'Varispeed Mode',
  toastLoadedDemo: 'Loaded {title} (.{fmt})',
  toastLoadedOfficial: 'Loaded Official: {title} [{diff} {lv}]',
  toastLoadedLocal: 'Loaded {name}',
  toastAttachedBgm: 'Attached BGM: {name}',
  toastAppliedOffsetB: 'Applied Offset B = {val}f',
  toastLoadedReplay: 'Loaded Replay ({count} inputs)',
  toastOfficialLoadError: 'Failed to load official chart: {msg}',

  // Options Drawer — Section 1: Scroll & Gameplay
  optSecScrollTitle: 'Scroll & Gameplay',
  optSecScrollTag: 'SPEED / MIRROR',
  optSpeedLabel: 'Note Speed',
  optSpeedQuickDesc: 'Quick presets (1.00..15.00 / 16..19 / SONIC)',
  optMirrorLabel: 'Mirror Field',
  optMirrorDesc: 'Lossless horizontal involution (16 - lane - width)',
  optTrackSkipLabel: 'Track Skip',
  optTrackSkipDesc: 'Triggers when ceiling score cannot reach target',
  trackSkipOff: 'OFF',
  trackSkipBest: 'BEST · local chart record',
  trackSkipBorder: 'Clear Border (70%)',
  trackSkipS: 'Rank S (975,000)',
  trackSkipSPlus: 'Rank S+ (990,000)',
  trackSkipSS: 'Rank SS (1,000,000)',
  trackSkipSSPlus: 'Rank SS+ (1,005,000)',
  trackSkipSSS: 'Rank SSS (1,007,500)',
  trackSkipSSSPlus: 'Rank SSS+ (1,009,000)',
  trackSkipFC: 'Full Combo (FC)',
  trackSkipAJ: 'All Justice (AJ)',
  trackSkipAJC: 'All Justice Critical (AJC)',

  // Options Drawer — Section 2: Timing & Judge Preset
  optSecTimingTitle: 'Timing & Judge Preset',
  optSecTimingTag: 'FRAMES / MS',
  optOffsetALabel: 'Offset A (Visual)',
  optOffsetBLabel: 'Offset B (Judgement)',
  optJudgePresetLabel: 'Judge Preset',
  presetNormal: 'Normal (Arcade Standard)',
  presetLv1: 'Lv.1 (Strict Tap 1.5f)',
  presetLv2: 'Lv.2 (Strict Tap 1.0f)',
  presetLv3: 'Lv.3 (Ultra Tap 0.5f)',
  presetAir: 'Air (Strict Air)',
  presetLv2Air: 'Lv.2 + Strict Air',
  winColGrade: 'Grade',
  winColTapHard: 'Tap Hard',
  winColTapEasy: 'Tap Easy',
  winColAirUp: 'Air Up',

  // Options Drawer — Section 3: Field & Stage Visuals
  optSecFieldTitle: 'Field & Stage Visuals',
  optSecFieldTag: 'STAGE / WALL',
  optQualityLabel: 'Graphics quality',
  optQualityDesc: 'Auto adjusts to frame times. Low caps resolution at 1280×720 and Fastest at 960×540. Both disable MSAA and simplify the HUD.',
  optQualityAuto: 'Auto',
  optQualityHigh: 'High',
  optQualityMedium: 'Medium',
  optQualityLow: 'Low',
  optQualityMinimal: 'Fastest',
  optQualityPending: 'Applies when paused',
  performanceTitle: 'Performance info',
  performanceGpuTiming: 'GPU timing',
  performanceGpuTimingDesc: 'GPU timing adds a small amount of overhead.',
  performanceDebugOverlay: 'Debug overlay',
  performanceDebugOverlayDesc: 'Show frame rates and rendering metrics during play, with GPU timing enabled.',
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
  optArcadeHudDesc: 'Show authentic 1920×1080 Surfboard top bar, Clear Gauge & Score frame',
  optArcadeWingLabel: 'Character & Penguin Wing',
  optArcadeWingDesc: 'Show bottom-left character nameplate and bottom-right Chuni Penguin avatar',
  optHudFrameThemeLabel: 'HUD Theme Frame',
  optHudFrameThemeDesc: 'Switch CHUNITHM arcade header frame artwork',
  hudThemeMate: 'CHUNITHM Mate',
  hudThemeVerse: 'CHUNITHM VERSE',
  hudThemeSun: 'CHUNITHM SUN',
  optOfficialStageLabel: 'Official Stage',
  optOfficialStageDesc: 'Use extracted official 3D stage backdrop and lane line colors',
  stageAutoOption: 'Auto (Follow Song)',
  optSecProfileTitle: 'Character · Skill · Appearance',
  optSecProfileTag: 'SKILL / LOOK',
  optPlayerNameLabel: 'Player name',
  optPlayerNameDesc: 'Up to {max} full-width characters. Leave blank to use {name}.',
  optCharacterLabel: 'Character',
  optCharacterDesc: 'Select the HUD character bust & icon (full Chara.xml catalog)',
  optCharacterImageLabel: 'Character Art Variation',
  optSkillLabel: 'Character Skill (Skill.xml)',
  optSkillDesc: 'Skills modify the Clear Gauge via official Gauge Assist / Damage Guard / Death Penalty rules',
  optSkillGradeLabel: 'Skill Grade',
  optAvatarLabel: 'Chuni Penguin Costume',
  optNameplateLabel: 'Nameplate',
  optTitleLabel: 'Trophy / Title',
  optVoiceLabel: 'System Voice',
  optProfileDefault: 'Default',
  openingTrackStart: 'TRACK START',
  openingSkipHint: 'Click or press any key to skip the opening',
  loadSearchPlaceholder: 'Search title / artist / pack / ID…',
  loadShowMore: 'Show more ({count})',
  loadNoResults: 'No matching songs',
  optFieldWallLabel: 'Field Wall (Lane Cover)',
  optFieldWallOff: 'OFF (0)',
  optFieldWallSkinLabel: 'Field Wall Skin',
  optFieldWallSkinDesc: 'Switch official ddsFieldWall lane-cover texture',
  fieldWallSkin0001: '0001 Classic Dark',
  fieldWallSkin0002: '0002 Sky Light',
  fieldWallSkin0003: '0003 Night Violet',
  optFieldColorLabel: 'Field Color (Deck Brightness)',
  optFieldColorTintSuffix: 'tint',
  optGuideLineLabel: 'Guide Line',
  optGuideLineAria: 'Guide line division',
  optGuideLineOff: 'OFF',
  optNoteThicknessLabel: 'Note Thickness',
  optStagePaletteLabel: 'Fallback Stage Palette (Procedural)',

  // Options Drawer — Section 4: Judgement & Layer 14 Field Info
  optSecHudTitle: 'Judgement & Layer 14 Field Info',
  optJudgePosLabel: 'Judge Pos',
  optJudgePosAria: 'Judge position',
  judgePos0: 'Low',
  judgePos1: 'Mid',
  judgePos2: 'High',
  judgePos3: 'Sky',
  optJudgeDetailLabel: 'Judge Detail Matrix (JCR / JUS / ATK)',
  judgeTierAll: 'Both',
  judgeTierJudge: 'Judge',
  judgeTierFastLate: 'F/L',
  judgeTierOff: 'OFF',
  jhvRuleLead: 'JHV (±1.0f) Rule:',
  jhvRuleBody: 'JHV uses the JCR label setting and never shows FAST/LATE. Each grade is independent. MISS stays visible.',
  optShowJhvLabel: 'Distinguish Justice Heaven (JHV)',
  optShowJhvDesc: 'Highlight ±1.0f JHV separately from ±2.0f JCR',
  optFieldInfoLabel: 'Field Info (Layer 14)',
  optFieldInfoDesc: 'BEST uses full-speed manual runs saved on this device for this chart. The initial target is 0.',
  fieldInfoOff: 'OFF',
  fieldInfoCombo: 'Combo',
  fieldInfoScore: 'Score (+)',
  fieldInfoScoreMinus: 'Score Minus (ceiling)',
  fieldInfoBorderS: 'Border S (975k)',
  fieldInfoBorderSPlus: 'Border S+ (990k)',
  fieldInfoBorderSS: 'Border SS (1,000k)',
  fieldInfoBorderSSPlus: 'Border SS+ (1,005k)',
  fieldInfoBorderSSS: 'Border SSS (1,007.5k)',
  fieldInfoBorderSSSPlus: 'Border SSS+ (1,009k)',
  fieldInfoBest: 'BORDER BEST · local margin',
  fieldInfoFastLate: 'FAST / LATE Count',

  // Options Drawer — Section 5: Audio & SE
  optSecAudioTitle: 'Audio & SE Synthesis',
  optSecAudioTag: 'PRESETS A–J',
  optBgmVolLabel: 'BGM Volume',
  optMasterSeLabel: 'Master SE Volume',
  optGuideSeLabel: 'Guide / Answer SE',
  optTapSeLabel: 'Tap SE',
  optExTapSeLabel: 'ExTap SE',
  optSlideHoldSeLabel: 'Slide / Hold SE',
  optAirSeLabel: 'Air SE',
  optFlickSeLabel: 'Flick SE',
  optSkillSeLabel: 'Skill and extra judgement SE',
  optGainSuffix: 'gain',
  optAppendSeLabel: 'Judge Append SE',
  appendSeSkill: 'Skill counter',
  appendSeOff: 'OFF',
  appendSeMiss: 'MISS Only',
  appendSeAttack: 'ATTACK & Below',
  appendSeJustice: 'JUSTICE & Below',
  appendSeAll: 'All Non-JHV',
  optSePresetLabel: 'SE Synth Preset',
  optSeTestBtn: 'Test',
  optResetAllBtn: 'Reset All Options to Defaults',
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
  inpSecDeckTitle: 'Touch Deck & Polling',
  inpSecDeckTag: '60 / 120 HZ',
  inpTouchDeckLabel: 'Optical 16x2 Touch Deck + IR Wings',
  inpTouchDeckDesc: 'Dock multi-touch slider strip below the 16:9 stage',
  inpPollingRateLabel: 'AirInput Polling Rate',
  inpPollingRateAria: 'Input polling rate',
  inpSecKbTitle: 'Keyboard Visualizer & Remapper',
  inpSecKbTag: '16 LANES + AIR',
  inpRemapIdle: 'Click any lane or Air action, then press a key to rebind (Esc cancels).',
  inpRemapListeningLane: 'Listening for Lane {lane} key... (press Esc to cancel)',
  inpRemapListeningAir: 'Listening for {action} key... (press Esc to cancel)',
  inpAirHold: 'Air Hold',
  inpAirAction: 'Air Action',
  inpIrStepUp: 'IR Step Up',
  inpIrStepDown: 'IR Step Down',
  inpResetKeybindsBtn: 'Reset Default Keybinds',
  inpSecHwTitle: 'Hardware Controllers',
  inpSecHwTag: 'WS / HID / USB / SERIAL',
  inpWsTitle: 'Brokenithm WebSocket',
  inpHidTitle: 'WebHID (Tasoller / Yuancon)',
  inpHidProfileLabel: 'Profile',
  inpHidProfileGeneric: 'Generic 32-Cell',
  inpHidConnectBtn: 'Connect HID',
  inpUsbTitle: 'WebUSB (Tasoller Bulk)',
  inpUsbConnectBtn: 'Connect USB',
  inpSerialTitle: 'WebSerial (SEGA / OpeNITHM)',
  inpSerialProtocolLabel: 'Protocol',
  inpSerialConnectBtn: 'Connect Port',
  inpConnectBtn: 'Connect',
  inpDisconnectBtn: 'Disconnect',
  inpStatusDisconnected: 'Disconnected',
  inpStatusConnected: 'Connected',
  inpStatusConnecting: 'Connecting',
  inpStatusReady: 'Ready',
  inpStatusUnavailable: 'Unavailable',
  inpMonitorFmt: 'Ground: 0x{hex} · Air IR: {air} · Adapters: {slots}',
};

export const DICTIONARIES: Record<StudioLocale, I18nDictionary> = {
  'zh-CN': ZH_CN_DICT,
  en: EN_DICT,
};

export const JUDGE_RANGE_COPY = {
  'zh-CN': {
    enabled: '判定区间',
    ground: '地面',
    flick: '划键',
    air: '空中',
    mine: '地雷',
    opacity: '显示强度',
    hint: '轨道上看得见、还没判定的音符都会显示判定区间，颜色对应判定等级。',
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
    ground: '地上',
    flick: 'フリック',
    air: 'エアー',
    mine: '地雷',
    opacity: '不透明度',
    hint: 'レーン上に見えている未判定ノーツの判定範囲を表示します。色は判定に対応します。',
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
    ground: 'Ground',
    flick: 'Flick',
    air: 'Air',
    mine: 'Mine',
    opacity: 'Opacity',
    hint: 'Shows judgement windows for visible notes that are still pending. Colors match the judgement grades.',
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
  rhythm: 'Note values', measures: 'Measure numbers', tempo: 'BPM & speed', lanes: 'Lane grid',
  motionNormalRate: 'Normal speed', motionSlowRate: 'Slow', motionFastRate: 'Fast', motionStopRate: 'Stop',
  motionReverseRate: 'Reverse', motionBurstRate: 'Sudden surge', motionGroups: 'Timing group', motionDistance: 'Distance scale',
  motionNormal: 'Steady approach', motionVariable: 'Altered approach speed', motionStop: 'Stops, then moves in',
  motionReverse: 'Reverse scroll', motionSudden: 'Sudden appearance', motionGroup: 'Group {group}',
  motionTiming: '{rate} at hit · Visible for {beats} beats',
  motionTimingHint: 'Quarter-note beats from the last time the note centre enters view until its hit time.',
  judge: 'Judge windows', heaven: 'Show JHV', air: 'Show AIR', density: 'Density', ticks: 'Long note ticks',
  tickOnce: 'One judgement', tickTotal: 'Long-note total', tickTotalWithEnds: 'Long-note total (incl. scored starts and ends)', tickIdle: 'Not judged', tickIdleHint: 'The long note continues through this section without further judgements',
  longLength: '{duration}', longTickIdle: 'Last {duration} unjudged',
  longTickCount: '{count} judgements', longTickOnce: '1 judgement',
  longOnlyStart: 'Only the start is judged',
  longTickGap: 'Judged every {gap}', longTickGapRange: 'Judgement spacing {min}–{max}',
  longHead: 'Start', longBody: 'Body', longCheckpoint: 'Checkpoint', longTail: 'End', longAirTail: 'Unjudged end',
  longIdleBody: 'Unjudged tail',
  longAirAction: 'Air action', longAirEnd: 'End air action',
  detailSeconds: '{seconds} s', detailTail: 'Into {note}', detailParent: 'Attached to {note}',
  detailRelease: 'Release {duration} early', detailApproximate: 'about {value}',
  detailTurns: '{count} direction changes', detailSweep: 'Moves {width} lanes across',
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
    rhythm: '音分', measures: '小节号', tempo: 'BPM 与变速', lanes: '轨道网格',
    motionNormalRate: '正常流速', motionSlowRate: '慢速', motionFastRate: '快速', motionStopRate: '停住',
    motionReverseRate: '倒退', motionBurstRate: '极速／瞬移', motionGroups: '时间组', motionDistance: '距离缩放',
    motionNormal: '匀速接近', motionVariable: '变速接近', motionStop: '停住后冲来',
    motionReverse: '倒退而来', motionSudden: '突然出现', motionGroup: '时间组 {group}',
    motionTiming: '击打时 {rate} · 提前 {beats} 拍可见',
    motionTimingHint: '从音符中心最后一次进入可见范围算到判定时刻，以四分音符为一拍。',
    judge: '判定区间', heaven: '显示 JHV', air: '显示 AIR', density: '物量密度', ticks: '长条判定点',
    tickOnce: '判定一次', tickTotal: '整条判定总数', tickTotalWithEnds: '整条判定总数（含计分头尾）', tickIdle: '不判定', tickIdleHint: '长条仍在延伸，但这段不再判定',
    longLength: '全长 {duration}', longTickIdle: '最后 {duration}不判定',
    longTickCount: '共判定 {count} 次', longTickOnce: '共判定 1 次',
    longOnlyStart: '只判起点',
    longTickGap: '每隔 {gap} 判一次', longTickGapRange: '判定间隔 {min}–{max}',
    longHead: '起点', longBody: '长条中段', longCheckpoint: '中途判定点', longTail: '终点', longAirTail: '终点不判定',
    longIdleBody: '尾段不判定',
    longAirAction: '中途挥手', longAirEnd: '终点挥手',
    detailSeconds: '{seconds} 秒', detailTail: '尾接 {note}', detailParent: '接在 {note} 上',
    detailRelease: '可早松 {duration}', detailApproximate: '约 {value}',
    detailTurns: '左右折返 {count} 次', detailSweep: '横移 {width} 格',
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
    rhythm: '音価', measures: '小節番号', tempo: 'BPM と速度', lanes: 'レーンの目盛',
    motionNormalRate: '通常速度', motionSlowRate: '低速', motionFastRate: '高速', motionStopRate: '停止',
    motionReverseRate: '逆走', motionBurstRate: '急加速', motionGroups: '速度グループ', motionDistance: '距離倍率',
    motionNormal: '一定の速度で接近', motionVariable: '変速しながら接近', motionStop: '停止してから接近',
    motionReverse: '逆走して接近', motionSudden: '突然出現', motionGroup: 'グループ {group}',
    motionTiming: '判定直前 {rate} · {beats} 拍前に表示',
    motionTimingHint: 'ノーツの中心が最後に表示範囲に入ってから判定時刻までを、四分音符を 1 拍として表示します。',
    judge: '判定範囲', heaven: 'JHV を表示', air: 'AIR を表示', density: 'ノーツ密度', ticks: 'ロングノーツの判定点',
    tickOnce: '判定1回', tickTotal: '全体の判定数', tickTotalWithEnds: '全体の判定数（判定のある始点・終点を含む）', tickIdle: '判定なし', tickIdleHint: 'ロングノーツはこの区間も続きますが、判定はありません',
    longLength: '長さ {duration}', longTickIdle: '最後の {duration} は判定なし',
    longTickCount: '判定は計 {count} 回', longTickOnce: '判定は計 1 回',
    longOnlyStart: '始点のみ判定',
    longTickGap: '{gap} ごとに判定', longTickGapRange: '判定間隔 {min}–{max}',
    longHead: '始点', longBody: '途中', longCheckpoint: '途中の判定点', longTail: '終点', longAirTail: '終点は判定なし',
    longIdleBody: '終盤は判定なし',
    longAirAction: '途中の AIR ACTION', longAirEnd: '終点の AIR ACTION',
    detailSeconds: '{seconds} 秒', detailTail: '終点に {note}', detailParent: '{note} からつながる',
    detailRelease: '{duration} 早く離せる', detailApproximate: '約 {value}',
    detailTurns: '左右に {count} 回折り返す', detailSweep: '横に {width} レーン移動',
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
