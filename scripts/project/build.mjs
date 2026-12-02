// Finishes dist/ for a strict Content-Security-Policy and offline install. Run by scripts/project/build.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const dist = process.argv[2] || 'dist';
const fail = message => { console.error(`build: ${message}`); process.exit(1); };
const sha256 = text => createHash('sha256').update(text).digest('base64');

// Inline code moves into files, so the policy needs no 'unsafe-inline'. Browsers only read import maps inline, so
// those stay and vercel.json lists their hashes. The source index.html keeps its inline code for local editing.
let html = readFileSync(join(dist, 'index.html'), 'utf8');
let count = 0;
const inlineHashes = [];
html = html.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/g, (tag, attrs, body) => {
  if (/\bsrc\s*=/.test(attrs) || !body.trim()) return tag;
  if (/\btype\s*=\s*["']?importmap\b/.test(attrs)) { inlineHashes.push(`'sha256-${sha256(body)}'`); return tag; }
  const file = `index.${++count}.js`;
  writeFileSync(join(dist, file), body);
  return `<script${attrs} src="${file}"></script>`;
});
html = html.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/g, (tag, attrs, body, at, page) => {
  // A <link> inside inline SVG is not a stylesheet, so moving SVG styles out would silently drop them.
  const before = page.slice(0, at);
  if (before.lastIndexOf('<svg') > before.lastIndexOf('</svg>')) fail('move <style> out of inline <svg> into the page <style>');
  const file = `index.${++count}.css`;
  writeFileSync(join(dist, file), body);
  return `<link rel="stylesheet" href="${file}"${attrs}>`;
});
writeFileSync(join(dist, 'index.html'), html);

// The policy must allow exactly the inline import maps that remain.
const vercel = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8'));
const csp = (vercel.headers || []).flatMap(rule => rule.headers).find(h => h.key === 'Content-Security-Policy')?.value;
if (!csp) fail('vercel.json sets no Content-Security-Policy');
for (const hash of inlineHashes) if (!csp.includes(hash)) fail(`the inline import map changed: put ${hash} in script-src in vercel.json`);
for (const hash of csp.match(/'sha256-[^']+'/g) || []) if (!inlineHashes.includes(hash)) fail(`remove the unused ${hash} from vercel.json`);

// Precache everything shipped. The cache name is a content hash, so each deploy replaces the previous cache.
const walk = dir => readdirSync(join(dist, dir), { withFileTypes: true })
  .flatMap(entry => entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]);
const assets = walk('').map(file => file.split('\\').join('/')).filter(file => file !== 'sw.js').sort();
const content = createHash('sha256');
for (const file of assets) content.update(file).update('\0').update(readFileSync(join(dist, file)));
const version = content.digest('hex').slice(0, 12);
const source = readFileSync(join(dist, 'sw.js'), 'utf8');
const worker = source.replace("const VERSION = 'dev';", () => `const VERSION = '${version}';`)
  .replace('const ASSETS = [];', () => `const ASSETS = ${JSON.stringify(assets)};`);
if (!worker.includes(`'${version}'`) || worker.includes('const ASSETS = [];')) fail('sw.js placeholders changed; update scripts/project/build.mjs');
writeFileSync(join(dist, 'sw.js'), worker);
console.log(`dist: ${assets.length} files precached as semi-sim-${version}`);
