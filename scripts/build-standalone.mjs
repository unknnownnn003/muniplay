// Inlines the Studio build into one HTML file that opens from disk with a double click.
// With a local asset pack directory the file also carries that pack. Keep such a file to yourself.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const [out, assets] = process.argv.slice(2);
if (!out) {
  console.error('Usage: node scripts/build-standalone.mjs <out.html> [asset pack]  (after build:engine)');
  process.exit(1);
}
const dist = fileURLToPath(new URL('../apps/studio/dist-engine', import.meta.url));
let html = await readFile(join(dist, 'index.html'), 'utf8');
const style = /<link rel="stylesheet"[^>]*href="(\.?\/assets\/[^"]+)"[^>]*>/.exec(html);
const script = /<script type="module"[^>]*src="(\.?\/assets\/[^"]+)"[^>]*><\/script>/.exec(html);
if (!style || !script) throw new Error('Unexpected index.html in dist-engine');
const css = await readFile(join(dist, style[1]), 'utf8');
const js = (await readFile(join(dist, script[1]), 'utf8')).replaceAll('</script', '<\\/script');

/** Runs before Studio: answers requests below /game-assets/ from the blocks in this page. */
function serveEmbeddedAssets() {
  const base = '/game-assets/';
  const urls = new Map();
  const realFetch = window.fetch.bind(window);
  window.muniplayAssets = true;
  const read = async (path) => {
    const block = document.getElementById('asset:' + path);
    if (!block) return null;
    const packed = await (await realFetch('data:;base64,' + block.textContent)).blob();
    const type = path.endsWith('.png') ? 'image/png' : 'application/json';
    const stream = block.dataset.raw ? packed.stream() : packed.stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Response(stream, { headers: { 'Content-Type': type } });
  };
  window.fetch = async (input, init) => {
    if (typeof input !== 'string' || !input.startsWith(base)) return realFetch(input, init);
    init?.signal?.throwIfAborted();
    return await read(input.slice(base.length)) ?? new Response(null, { status: 404 });
  };
  const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  Object.defineProperty(HTMLImageElement.prototype, 'src', {
    ...src,
    set(value) {
      if (!String(value).startsWith(base)) return void src.set.call(this, value);
      let url = urls.get(value);
      if (!url) {
        url = read(value.slice(base.length)).then(async (r) => (r ? URL.createObjectURL(await r.blob()) : 'data:,'));
        urls.set(value, url);
      }
      void url.then((u) => src.set.call(this, u));
    },
  });
}

let embedded = '';
if (assets) {
  const blocks = [];
  for (const entry of await readdir(assets, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || entry.name === 'release-files.json') continue;
    const file = join(entry.parentPath, entry.name);
    const path = file.slice(join(assets, sep).length).split(sep).join('/');
    const data = await readFile(file);
    const packed = deflateRawSync(data, { level: 9 });
    const raw = packed.length > data.length * 0.97;
    blocks.push(`<script type="text/plain" id="asset:${path}"${raw ? ' data-raw="1"' : ''}>${(raw ? data : packed).toString('base64')}</script>`);
  }
  embedded = `${blocks.join('\n')}\n<script>(${serveEmbeddedAssets})()</script>`;
}
html = html.replace(style[0], () => `<style>${css}</style>`).replace(script[0], '')
  .replace('</body>', () => `${embedded}<script type="module">${js}</script></body>`);
await writeFile(out, html);
console.log(`${out}: ${Buffer.byteLength(html)} bytes`);
