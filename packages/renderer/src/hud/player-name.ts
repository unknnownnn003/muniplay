export const DEFAULT_PLAYER_NAME = 'MUNIPLAY';
export const PLAYER_NAME_MAX_LENGTH = 8;

export function normalizePlayerName(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_PLAYER_NAME;
  const clean = value.replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, '')
    .replace(/[\uFF61-\uFF9F]+/g, (kana) => kana.normalize('NFKC'))
    .normalize('NFC')
    .trim();
  let name = '';
  let length = 0;
  for (const char of clean) {
    name += char;
    if (++length === PLAYER_NAME_MAX_LENGTH) break;
  }
  return name.trimEnd() || DEFAULT_PLAYER_NAME;
}

export function toFullWidth(text: string): string {
  return text.replace(/[ -~]/g, (c) => c === ' ' ? '\u3000' : String.fromCharCode(c.charCodeAt(0) + 0xfee0));
}
