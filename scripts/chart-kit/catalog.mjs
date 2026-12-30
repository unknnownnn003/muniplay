/** `14.8` reads 14+ from CHUNITHM NEW on: the constant's tenths decide, and the game's own label wins when present. */
function levelText(cell) {
  if (cell?.level) return String(cell.level);
  const constant = cell?.constant_hundredths;
  return Number.isInteger(constant) ? `${Math.floor(constant / 100)}${constant % 100 >= 50 ? '+' : ''}` : '';
}

function chartLevel(chart, versions) {
  const cells = versions.map(({ name }) => chart.levels?.[name]).filter(Boolean);
  const cell = cells[cells.length - 1];
  const text = chart.difficulty === 5 && cell ? [cell.tag, cell.stars && '☆'.repeat(cell.stars)].filter(Boolean).join(' ') : levelText(cell);
  const designer = cells.map((item) => item.designer).filter(Boolean).pop() ?? '';
  return { text, designer };
}

export const CATALOG_VERSION = 2;

/** The part of the archive index that a browser may see: no file hashes, sources or notes on missing files. */
export function publicCatalog(index, { published, musicOf }) {
  const songs = [];
  const details = [];
  const ids = new Set();
  for (const song of index.songs) {
    const charts = [];
    for (const chart of song.charts) {
      const difficulty = Number(chart.id.slice(-2));
      const revisions = (chart.revisions ?? []).filter(({ revision }) => published.has(JSON.stringify([chart.id, String(revision)])))
        .map(({ revision, start, category }) => ({
          revision: String(revision), version: start.version, date: start.date ?? null, precision: start.precision ?? null, impact: category ?? null,
        }));
      if (!revisions.length) continue;
      const { text, designer } = chartLevel({ ...chart, difficulty }, index.versions);
      charts.push({ id: chart.id, difficulty, level: text, designer, revisions });
    }
    if (!charts.length) continue;
    charts.sort((a, b) => a.difficulty - b.difficulty);
    const id = charts[0].id.slice(0, charts[0].id.lastIndexOf('_'));
    if (!/^\d{4,}$/.test(id) || ids.has(id)) throw new Error('Invalid or duplicate catalog song ID');
    ids.add(id);
    const last = song.lifecycle?.[song.lifecycle.length - 1];
    const summary = { id, title: song.title, artist: song.artist ?? '', music: musicOf(id), removed: last?.kind === 'removed' };
    songs.push({
      ...summary,
      charts: charts.map(({ id, difficulty, level, revisions }) => ({ id, difficulty, level, revisionCount: revisions.length })),
    });
    details.push({ ...summary, charts });
  }
  return { catalog: { version: CATALOG_VERSION, songs }, details };
}
