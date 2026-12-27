import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { procurementDemo } from './islands-demo.mjs';

const publicFile = (path) => new URL(`../public/${path}`, import.meta.url);
const root = fileURLToPath(new URL('..', import.meta.url));
const files = {
  'latest.json': ['islands/latest.json', 'application/json'],
  'world.bin': ['islands/art/world.bin', 'application/octet-stream'],
  'islands.webp': ['islands/art/islands.webp', 'image/webp'],
};
const brand = ['brand/AEON.svg', 'brand/AEON-Symbol.svg'];
const styles = ['islands/view.css', 'islands/stage.css'];
const entry = 'islands/main.mjs';
const name = 'AEON-Islands';
const reference = /\b(?:src|href)\s*=\s*(['"])(.*?)\1/gi;
const networkPolicy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; connect-src data:; base-uri 'none'; form-action 'none'";

const dataUrl = (type, bytes) => `data:${type};base64,${bytes.toString('base64')}`;
const assetId = (file) => `island-asset-${file}`;

function outputDirectory(args) {
  if (args.length === 0) return fileURLToPath(new URL('../test-results/islands-demo', import.meta.url));
  if (args.length === 2 && args[0] === '--output' && args[1]) return resolve(args[1]);
  throw new Error('Usage: npm run build:islands -- [--output <directory>]');
}

function readPage() {
  const html = readFileSync(publicFile('islands.html'), 'utf8');
  const allowed = new Set([...brand, ...styles, entry].map((path) => `./${path}`));
  for (const [, , url] of html.matchAll(reference)) {
    if (!allowed.has(url)) throw new Error(`Unexpected reference in the public page: ${url}`);
  }
  return html;
}

function embeddedAssetPlugin() {
  return {
    name: 'islands-embedded-assets',
    setup(context) {
      context.onLoad({ filter: /[\\/]islands[\\/]assets\.mjs$/ }, () => ({
        contents: `const ids = ${JSON.stringify(Object.fromEntries(Object.keys(files).map((file) => [file, assetId(file)])))};
          export function asset(name) {
            if (!Object.hasOwn(ids, name)) throw new Error('Unknown island asset: ' + name);
            return document.getElementById(ids[name]).textContent;
          }`,
      }));
    },
  };
}

async function bundle(path, plugins = []) {
  const result = await build({
    absWorkingDir: root, entryPoints: [`public/${path}`], bundle: true, minify: true, write: false,
    format: 'esm', metafile: true, supported: { 'inline-script': true, 'inline-style': true }, plugins,
  });
  const [{ imports }] = Object.values(result.metafile.outputs);
  if (result.outputFiles.length !== 1 || imports.length !== 0) throw new Error(`Unexpected external dependency in ${path}.`);
  if (Object.keys(result.metafile.inputs).some((file) => !file.startsWith('public/islands/'))) {
    throw new Error(`Non-public dependency in ${path}.`);
  }
  return Buffer.from(result.outputFiles[0].contents);
}

function inlineStyles(css, id = '') {
  const text = css.toString('utf8');
  if (/<\/style/i.test(text)) throw new Error('An island stylesheet contains an HTML closing tag.');
  return `<style${id ? ` id="${id}"` : ''}>${text}</style>`;
}

function singlePage(html, script, content) {
  const data = Object.entries(files).map(([file, [path, type]]) => (
    `<script type="application/octet-stream" id="${assetId(file)}">${dataUrl(type, content.get(path))}</script>`
  ));
  // Match the source page's exact resource elements and fail if they change.
  const viewLink = /<link rel="stylesheet" href="\.\/islands\/view\.css">/;
  const stageLink = /<link\b[^>]*href="\.\/islands\/stage\.css"[^>]*>/;
  const scriptTag = /<script type="module" src="\.\/islands\/main\.mjs"><\/script>/;
  if (!viewLink.test(html) || !scriptTag.test(html) || /<\/script/i.test(script)) {
    throw new Error('The public page no longer matches the inline player template.');
  }
  return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${networkPolicy}">`)
    .replaceAll(reference, (match, quote, url) => {
      const path = url.slice(2);
      return brand.includes(path) ? match.replace(url, dataUrl('image/svg+xml', content.get(path))) : match;
    })
    .replace(stageLink, '')
    .replace(viewLink, () => [inlineStyles(content.get(styles[0])), inlineStyles(content.get(styles[1]), 'island-stage-css')].join('\n'))
    .replace(scriptTag, () => [...data, `<script type="module">${script}</script>`].join('\n'));
}

const zipPython = `
from pathlib import Path
from sys import argv
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
with ZipFile(argv[1], 'w') as archive:
    for name in argv[2:]:
        archive.writestr(ZipInfo(name), Path(name).read_bytes(), compress_type=ZIP_DEFLATED)
`;

function writeArchive(directory, html, script, content) {
  const staging = mkdtempSync(join(tmpdir(), 'aeon-islands-build-'));
  const entries = new Map([['index.html', html], [entry, script], ...content]);
  try {
    for (const [path, bytes] of entries) {
      const file = join(staging, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    execFileSync('python', ['-B', '-c', zipPython, join(directory, `${name}.zip`), ...entries.keys()], { cwd: staging, stdio: 'inherit' });
  } finally {
    rmSync(staging, { recursive: true, force: true, maxRetries: 5 });
  }
}

const directory = outputDirectory(process.argv.slice(2));
const page = readPage();
// Generate a fresh fixed demonstration. The live latest.json can contain actual activity.
const { snapshot } = await procurementDemo(1);
const content = new Map([...brand, files['world.bin'][0], files['islands.webp'][0]].map((path) => [path, readFileSync(publicFile(path))]));
content.set(files['latest.json'][0], Buffer.from(`${JSON.stringify(snapshot)}\n`));
const bundledStyles = styles.map(async (path) => [path, await bundle(path)]);
const [inlineBundle, publicBundle, sheets] = await Promise.all([
  bundle(entry, [embeddedAssetPlugin()]), bundle(entry), Promise.all(bundledStyles),
]);
for (const [path, bytes] of sheets) content.set(path, bytes);
const offlinePage = singlePage(page, inlineBundle.toString('utf8'), content);
mkdirSync(directory, { recursive: true });
writeArchive(directory, page, publicBundle, content);
writeFileSync(join(directory, `${name}.html`), offlinePage);
console.log(`群島示範已打包：${directory}`);
