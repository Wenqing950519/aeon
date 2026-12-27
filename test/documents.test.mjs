// The documents against what they describe: links lead somewhere, commands exist, and every thing keeps its one name.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { PLACES, splitPlaces } from '../public/js/pages/guide-places.mjs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const inFolder = (folder) => readdirSync(new URL(folder, root)).filter((name) => name.endsWith('.md')).map((name) => folder + name);
const OURS = ['README.md', 'AGENTS.md', ...inFolder('docs/')];
const DOCUMENTS = [...OURS, 'public/README.md', 'review/README.md', ...inFolder('kit/')];

const found = (paths, pattern) => paths.flatMap((path) => [...read(path).matchAll(pattern)].map((match) => ({ path, match })));
// The address that a heading gets where the documents are read online.
const anchorsOf = (text) => [...text.matchAll(/^#{1,6}\s+(.*)$/gm)].map(([, heading]) => heading.toLowerCase().replaceAll(/[^\p{L}\p{N}\s_-]/gu, '').trim().replaceAll(/\s/g, '-'));

test('every link between the documents leads to a file and a heading that exist', () => {
  const broken = found(DOCUMENTS, /\]\((?!https?:|#\/)([^)\s]+)\)/g).filter(({ path, match: [, link] }) => {
    const target = new URL(link, new URL(path, root));
    const anchor = decodeURIComponent(target.hash.slice(1));
    target.hash = '';
    return !existsSync(target) || (anchor && !anchorsOf(readFileSync(target, 'utf8')).includes(anchor));
  });
  assert.deepEqual(broken.map(({ path, match: [, link] }) => `${path}: ${link}`), []);
});

test('every command in the documents is one that exists', () => {
  const { scripts } = JSON.parse(read('package.json'));
  const unknown = found(DOCUMENTS, /npm(?:\.cmd)? run ([\w:-]+)|`(test:\w+)`/g).filter(({ match: [, named, short] }) => !scripts[named ?? short]);
  const missing = found(DOCUMENTS, /(?:node|--test|python3?) ((?:scripts|test|kit)\/[\w./-]+)/g).filter(({ match: [, file] }) => !existsSync(new URL(file, root)));
  assert.deepEqual([...unknown, ...missing].map(({ path, match: [text] }) => `${path}: ${text}`), []);
});

test('the guide calls every page what the menu calls it, and each of those names is a link', async () => {
  globalThis.location = new URL('http://127.0.0.1:8800/');
  globalThis.CSS = { supports: () => false };
  const { pages } = await import('../public/js/pages/index.mjs');
  const guide = read('docs/guide.md');
  assert.deepEqual(splitPlaces('先到「設定」的「名詞表」看「任務」。'), ['先到「', '設定', '」的「', '名詞表', '」看「任務」。']);
  for (const [name, route] of Object.entries(PLACES)) assert.equal(pages.find((page) => page.route === route)?.title, name);
  const named = new Set(splitPlaces(guide).filter((_, index) => index % 2));
  assert.deepEqual([...named].sort(), Object.keys(PLACES).sort());
  const plain = pages.filter(({ title }) => guide.includes(`到「${title}」`) && !PLACES[title]);
  assert.deepEqual(plain.map(({ title }) => title), []);
});

// What the pages, the window that starts AEON and the ways to connect say.
const said = () => {
  const inFolders = ['public/js/', 'src/', 'scripts/'].flatMap((folder) => readdirSync(new URL(folder, root), { recursive: true })
    .filter((name) => name.endsWith('.mjs') && name !== 'api-docs.mjs').map((name) => folder + name.replaceAll('\\', '/')));
  return [...inFolders, 'public/index.html', 'start.cmd', 'kit/general.json', 'kit/clients.json'].map(read).join('\n');
};
const decided = () => read('docs/glossary.md').split('\n## ')[1].split('\n').filter((line) => line.startsWith('| ')).slice(1).map((line) => line.split('|')[1].trim());

test('a name that a document puts in 「」 is one that people see, unless it stands there as an example', () => {
  const forPeople = ['README.md', ...['guide', 'connect', 'life', 'eras', 'deploy', 'designs', 'templates'].map((name) => `docs/${name}.md`)];
  const known = [said(), ...decided()].join('\n');
  const unknown = found(forPeople, /(?<!例如|像)「((?:[^「」]|「[^「」]*」)+)」/g).filter(({ match: [, name] }) => !known.includes(name));
  assert.deepEqual(unknown.map(({ path, match: [text] }) => `${path}: ${text}`), []);
});

// The guide is for people who never heard of any of this. What the engineers call it stands in the other documents.
test('the guide uses no word that only an engineer knows', () => {
  const technical = /資料庫|伺服器|介面|儀表板|部署|後端|前端|[^`./]\b(?:API|MCP|JSON|HTTP|SQL|Worker|D1|token)\b/g;
  const words = read('docs/guide.md').split('\n').flatMap((line, index) => (line.match(technical) ?? []).map((word) => `${index + 1}: ${word}`));
  assert.deepEqual(words, []);
});

// Only the list of words may still say what a thing was called before.
test('the documents use none of the names that things had before', () => {
  const before = /開放生活|關閉生活|生活設定|管理生活|持續生活|自主探索|純聊天服務|手動轉貼|(?:生活|任務|發|發一把)鑰匙|接手|接入提示|換到別的地方用/g;
  const old = OURS.flatMap((path) => read(path).split('\n').flatMap((line, index) => {
    const words = path === 'docs/glossary.md' && line.includes('以前叫') ? [] : line.match(before) ?? [];
    return words.map((word) => `${path}:${index + 1} ${word}`);
  }));
  assert.deepEqual(old, []);
});
