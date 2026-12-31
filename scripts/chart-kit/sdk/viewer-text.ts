import type { OverviewLocale } from '@muniplay/overview';

const ZH = {
  chart: '谱面图', preview: '预览', compare: '对比上一版', mirror: '镜像', revision: '版本', visualOnly: '（只改观感）',
  play: '播放', pause: '暂停', position: '播放位置', settings: '播放设置', close: '关闭播放设置', reset: '恢复默认',
  dateUnknown: '日期未知', notAfter: '不晚于 {date}', launched: '{version} 上线时（{date}）',
  loadingChart: '正在加载谱面…', loadingPlayer: '正在加载播放器…', loadingMusic: '正在加载音乐…',
  noMusic: '这首歌没有音乐，播放时没有声音。', musicFailed: '音乐加载失败，播放时没有声音。',
  missing: '还没有这张谱面。', busy: '查看得太频繁了，请 {seconds} 秒后再试。', busySoon: '查看得太频繁了，请稍后再试。',
  failed: '谱面加载失败，请检查网络后重试。', broken: '谱面打不开，请刷新后重试。', playerFailed: '播放器加载失败，请检查网络后重试。', retry: '重试',
  visuals: '预览画面', stage: '舞台', hud: '基础界面', load: '加载', hide: '关闭', pauseLoad: '暂停并加载', loading: '加载中…',
  less: '减小', more: '增大',
  songs: '选歌', songsHint: '选一首歌，看它的谱面', songQuery: '搜索曲名、曲师或编号', songsClose: '关闭', songsChanged: '只看改过谱面的歌',
  songsLoading: '正在加载歌曲…', songsFailed: '歌曲列表加载失败，请关闭后重试。', songsNone: '没有找到，换个词试试',
  songsFound: '共 {count} 首', songsFirst: '共 {count} 首，显示前 {shown} 首',
  field: '轨道', judge: '判定', sound: '声音',
  speed: '流速', wall: '挡板高度', wallStyle: '挡板样式', brightness: '轨道亮度', guides: '分轨线', thickness: '音符厚度',
  judgeText: '判定文字', judgePos: '判定文字位置', heaven: '区分 JHV / JC', info: '轨道中央信息',
  music: '音乐音量', se: '总音效音量', guideSe: '引导音', tapSe: 'TAP', exTapSe: 'ExTAP', slideHoldSe: 'SLIDE / HOLD', airSe: 'AIR', flickSe: 'FLICK',
  off: '关闭', walls: ['深灰', '晴空', '夜幕'], positions: ['下', '中', '上', '天'], infos: ['关闭', '连击', '当前分数'],
};
type ViewerText = typeof ZH;

const EN: ViewerText = {
  chart: 'Chart', preview: 'Preview', compare: 'Compare with previous', mirror: 'Mirror', revision: 'Version', visualOnly: ' (looks only)',
  play: 'Play', pause: 'Pause', position: 'Position', settings: 'Playback settings', close: 'Close playback settings', reset: 'Reset',
  dateUnknown: 'date unknown', notAfter: 'by {date}', launched: 'launch of {version} ({date})',
  loadingChart: 'Loading the chart…', loadingPlayer: 'Loading the player…', loadingMusic: 'Loading the music…',
  noMusic: 'This song has no music, so it plays without sound.', musicFailed: 'The music did not load, so it plays without sound.',
  missing: 'This chart is not available yet.', busy: 'Too many charts at once. Try again in {seconds} s.', busySoon: 'Too many charts at once. Try again later.',
  failed: 'The chart did not load. Check your connection and try again.', broken: 'The chart did not open. Reload the page and try again.',
  playerFailed: 'The player did not load. Check your connection and try again.', retry: 'Try again',
  visuals: 'Preview visuals', stage: 'Stage', hud: 'Arcade HUD', load: 'Load', hide: 'Hide', pauseLoad: 'Pause and load', loading: 'Loading…',
  less: 'down', more: 'up',
  songs: 'Songs', songsHint: 'Pick a song to see its chart', songQuery: 'Search title, artist or number', songsClose: 'Close', songsChanged: 'Only songs with changed charts',
  songsLoading: 'Loading the songs…', songsFailed: 'The songs did not load. Close the list and try again.', songsNone: 'Nothing found. Try another word.',
  songsFound: '{count} songs', songsFirst: '{count} songs, showing the first {shown}',
  field: 'Field', judge: 'Judgement', sound: 'Sound',
  speed: 'Speed', wall: 'Field wall height', wallStyle: 'Field wall style', brightness: 'Field brightness', guides: 'Lane guides', thickness: 'Note thickness',
  judgeText: 'Judgement text', judgePos: 'Judgement text position', heaven: 'Tell JHV from JC', info: 'Centre display',
  music: 'Music', se: 'All sound effects', guideSe: 'Guide', tapSe: 'TAP', exTapSe: 'ExTAP', slideHoldSe: 'SLIDE / HOLD', airSe: 'AIR', flickSe: 'FLICK',
  off: 'Off', walls: ['Dark grey', 'Clear sky', 'Night'], positions: ['Low', 'Middle', 'High', 'Top'], infos: ['Off', 'Combo', 'Score'],
};

const JA: ViewerText = {
  chart: '譜面', preview: 'プレビュー', compare: '前の版と比較', mirror: 'ミラー', revision: '版', visualOnly: '（見た目のみ）',
  play: '再生', pause: '一時停止', position: '再生位置', settings: '再生設定', close: '再生設定を閉じる', reset: '初期値に戻す',
  dateUnknown: '日付不明', notAfter: '{date} まで', launched: '{version} 稼働時（{date}）',
  loadingChart: '譜面を読み込み中…', loadingPlayer: 'プレイヤーを読み込み中…', loadingMusic: '音楽を読み込み中…',
  noMusic: 'この曲には音楽がないため、無音で再生します。', musicFailed: '音楽を読み込めないため、無音で再生します。',
  missing: 'この譜面はまだありません。', busy: 'アクセスが多すぎます。{seconds} 秒後に再試行してください。', busySoon: 'アクセスが多すぎます。しばらくしてから再試行してください。',
  failed: '譜面を読み込めませんでした。通信を確認して再試行してください。', broken: '譜面を開けませんでした。ページを再読み込みしてください。',
  playerFailed: 'プレイヤーを読み込めませんでした。通信を確認して再試行してください。', retry: '再試行',
  visuals: 'プレビュー画面', stage: 'ステージ', hud: 'プレイ画面', load: '読み込む', hide: '非表示', pauseLoad: '停止して読み込む', loading: '読み込み中…',
  less: 'を下げる', more: 'を上げる',
  songs: '選曲', songsHint: '曲を選ぶと譜面が表示されます', songQuery: '曲名・アーティスト・番号で検索', songsClose: '閉じる', songsChanged: '譜面が変更された曲のみ',
  songsLoading: '曲を読み込み中…', songsFailed: '曲リストを読み込めませんでした。閉じてから再試行してください。', songsNone: '見つかりません。別の語でお試しください。',
  songsFound: '{count} 曲', songsFirst: '{count} 曲中、最初の {shown} 曲を表示',
  field: 'レーン', judge: '判定', sound: 'サウンド',
  speed: 'ノーツスピード', wall: 'フィールドウォールの高さ', wallStyle: 'フィールドウォールの種類', brightness: 'レーンの明るさ', guides: 'ガイドライン', thickness: 'ノーツの厚さ',
  judgeText: '判定表示', judgePos: '判定表示の位置', heaven: 'JHV と JC を区別', info: '中央の表示',
  music: '楽曲音量', se: '効果音全体', guideSe: 'ガイド音', tapSe: 'TAP', exTapSe: 'ExTAP', slideHoldSe: 'SLIDE / HOLD', airSe: 'AIR', flickSe: 'FLICK',
  off: 'オフ', walls: ['ダークグレー', '青空', '夜'], positions: ['下', '中', '上', '最上'], infos: ['オフ', 'コンボ', 'スコア'],
};

const TEXT: Record<OverviewLocale, ViewerText> = { 'zh-CN': ZH, en: EN, ja: JA };
export const viewerText = (locale: OverviewLocale): ViewerText => TEXT[locale] ?? ZH;
export const fill = (text: string, values: Record<string, string | number>): string =>
  text.replace(/\{(\w+)\}/g, (whole, name: string) => String(values[name] ?? whole));
export type { ViewerText };
