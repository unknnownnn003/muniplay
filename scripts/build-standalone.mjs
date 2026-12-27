// Inlines the asset-free Studio build into one HTML file that opens from disk with a double click.
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const out = process.argv[2];
if (!out) {
  console.error('Usage: node scripts/build-standalone.mjs <out.html>  (after build:engine)');
  process.exit(1);
}
const dist = fileURLToPath(new URL('../apps/studio/dist-engine', import.meta.url));
let html = await readFile(join(dist, 'index.html'), 'utf8');
const style = /<link rel="stylesheet"[^>]*href="(\.?\/assets\/[^"]+)"[^>]*>/.exec(html);
const script = /<script type="module"[^>]*src="(\.?\/assets\/[^"]+)"[^>]*><\/script>/.exec(html);
if (!style || !script) throw new Error('Unexpected index.html in dist-engine');
const css = await readFile(join(dist, style[1]), 'utf8');
const js = (await readFile(join(dist, script[1]), 'utf8')).replaceAll('</script', '<\\/script');
html = html.replace(style[0], () => `<style>${css}</style>`).replace(script[0], '')
  .replace('</body>', () => `<script type="module">${js}</script></body>`);
await writeFile(out, html);
console.log(`${out}: ${Buffer.byteLength(html)} bytes`);
