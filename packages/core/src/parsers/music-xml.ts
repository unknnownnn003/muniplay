import type { FumenSlot, MusicMetadata } from '../types.js';

function decodeXmlEntities(str: string): string {
  return str.replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_m, ent: string) => {
    switch (ent) {
      case 'amp':
        return '&';
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case 'apos':
        return "'";
      default:
        if (ent.startsWith('#x') || ent.startsWith('#X')) {
          const code = parseInt(ent.slice(2), 16);
          return Number.isFinite(code) ? String.fromCodePoint(code) : '';
        }
        if (ent.startsWith('#')) {
          const code = parseInt(ent.slice(1), 10);
          return Number.isFinite(code) ? String.fromCodePoint(code) : '';
        }
        return '';
    }
  });
}

function extractTagContent(xml: string, tag: string): string | null {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`);
  const match = re.exec(xml);
  return match ? match[1] : null;
}

function extractTagText(xml: string, tag: string, fallback = ''): string {
  const content = extractTagContent(xml, tag);
  return content === null ? fallback : decodeXmlEntities(content.trim());
}

function extractTagInt(xml: string, tag: string, fallback = 0): number {
  const txt = extractTagText(xml, tag, '');
  if (!txt) return fallback;
  const n = parseInt(txt, 10);
  return Number.isFinite(n) ? n : fallback;
}

function extractTagFloat(xml: string, tag: string, fallback = 0): number {
  const txt = extractTagText(xml, tag, '');
  if (!txt) return fallback;
  const n = parseFloat(txt);
  return Number.isFinite(n) ? n : fallback;
}

function extractTagBool(xml: string, tag: string, fallback = false): boolean {
  const txt = extractTagText(xml, tag, '').toLowerCase();
  if (txt === 'true' || txt === '1') return true;
  if (txt === 'false' || txt === '0') return false;
  return fallback;
}

function extractStringId(xml: string, parentTag: string): { id: number; str: string; data: string } {
  const block = extractTagContent(xml, parentTag);
  if (!block) return { id: -1, str: '', data: '' };
  return {
    id: extractTagInt(block, 'id', -1),
    str: extractTagText(block, 'str', ''),
    data: extractTagText(block, 'data', ''),
  };
}

/**
 * Zero-dependency parser for SDHD `Music.xml` metadata files.
 * Extracts song metadata and enabled `MusicFumenData` difficulty slots (0..5).
 */
export function parseMusicXml(xml: string): MusicMetadata {
  const dataName = extractTagText(xml, 'dataName', '');
  const nameEntry = extractStringId(xml, 'name');
  const artistEntry = extractStringId(xml, 'artistName');
  const cueEntry = extractStringId(xml, 'cueFileName');
  const stageEntry = extractStringId(xml, 'stageName');
  const weEntry = extractStringId(xml, 'worldsEndTagName');
  const releaseTagEntry = extractStringId(xml, 'releaseTagName');

  // Note: SDHD Music.xml uses `<jaketFile>` (original spelling); also accept `<jacketFile>`
  const jacketBlock = extractTagContent(xml, 'jaketFile') ?? extractTagContent(xml, 'jacketFile');
  const jacketFile = jacketBlock ? extractTagText(jacketBlock, 'path', '') : '';

  const genres: string[] = [];
  const genreBlock = extractTagContent(xml, 'genreNames');
  if (genreBlock) {
    const sidRe = /<StringID>([\s\S]*?)<\/StringID>/g;
    let m: RegExpExecArray | null;
    while ((m = sidRe.exec(genreBlock)) !== null) {
      const s = extractTagText(m[1], 'str', '');
      if (s) genres.push(s);
    }
  }

  const fumens: FumenSlot[] = [];
  const fumensBlock = extractTagContent(xml, 'fumens');
  if (fumensBlock) {
    const slotRe = /<MusicFumenData>([\s\S]*?)<\/MusicFumenData>/g;
    let m: RegExpExecArray | null;
    while ((m = slotRe.exec(fumensBlock)) !== null) {
      const block = m[1];
      const enable = extractTagBool(block, 'enable', false);
      if (!enable) continue;

      const typeEntry = extractStringId(block, 'type');
      const fileBlock = extractTagContent(block, 'file');
      const file = fileBlock ? extractTagText(fileBlock, 'path', '') : '';
      const levelInt = extractTagInt(block, 'level', 0);
      const levelDecimal = extractTagInt(block, 'levelDecimal', 0);
      const level = Math.round((levelInt + levelDecimal / 100) * 100) / 100;

      fumens.push({
        typeId: typeEntry.id,
        typeName: typeEntry.data || typeEntry.str,
        enable,
        file,
        level,
        levelInt,
        levelDecimal,
        notesDesigner: extractTagText(block, 'notesDesigner', ''),
        defaultBpm: extractTagFloat(block, 'defaultBpm', 0),
      });
    }
  }

  return {
    dataName,
    musicId: nameEntry.id >= 0 ? nameEntry.id : parseInt(dataName.replace(/\D+/g, ''), 10) || 0,
    title: nameEntry.str,
    sortName: extractTagText(xml, 'sortName', ''),
    artist: artistEntry.str,
    genres,
    cueId: cueEntry.id,
    cueName: cueEntry.str,
    stageId: stageEntry.id,
    stageName: stageEntry.str,
    exType: extractTagInt(xml, 'exType', 0),
    disableFlag: extractTagBool(xml, 'disableFlag', false),
    enableUltima: extractTagBool(xml, 'enableUltima', false),
    worldsEndTagId: weEntry.id,
    worldsEndTagName: weEntry.str,
    starDifType: extractTagInt(xml, 'starDifType', 0),
    jacketFile,
    releaseDate: extractTagText(xml, 'releaseDate', ''),
    releaseTagId: releaseTagEntry.id,
    releaseTagName: releaseTagEntry.str,
    fumens,
  };
}
