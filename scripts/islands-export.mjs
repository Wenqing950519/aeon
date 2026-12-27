import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { IslandsSourceChangedError, openIslandsSource } from '../src/store/islands-sqlite.mjs';
import { procurementDemo } from './islands-demo.mjs';
import { projectCompletion, validateSnapshot } from './islands-snapshot.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const defaultOutput = resolve(root, 'public/islands/latest.json');
const defaultState = resolve(root, 'test-results/islands-export');
const USAGE = 'node scripts/islands-export.mjs (--source <SQLite> [--watch] | --demo) [--output <JSON>] [--state-directory <private directory>]';

function readJson(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new Error('公開回放或匯出狀態的格式不正確。');
  }
}

function atomicJson(path, value, staging = dirname(path)) {
  const temp = resolve(staging, `${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { flag: 'wx', flush: true, mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

const readSnapshot = (path) => {
  const data = readJson(path);
  return data === undefined ? null : validateSnapshot(data);
};

function isWithin(directory, path) {
  const loc = relative(directory, path);
  return !isAbsolute(loc) && loc !== '..' && !loc.startsWith(`..${sep}`);
}

function preparedState(directory, output) {
  const normalized = process.platform === 'win32' ? output.toLowerCase() : output;
  const name = createHash('sha256').update(normalized).digest('hex');
  const publicRoot = realpathSync(resolve(root, 'public'));
  const outputDirectory = realpathSync(dirname(output));
  const checkLocation = (path) => {
    if ([publicRoot, outputDirectory].some((base) => isWithin(base, path))) throw new Error('匯出狀態必須放在公開目錄之外。');
  };
  checkLocation(directory);
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  checkLocation(realpathSync(directory));
  if (statSync(directory).dev !== statSync(outputDirectory).dev) {
    throw new Error('請將私有匯出狀態目錄設在與公開回放相同的磁碟。');
  }
  return resolve(directory, `${name}.json`);
}

function withLock(state, work) {
  // SQLite releases this lock even if the process is interrupted before writing the public file.
  const lock = new DatabaseSync(`${state}.lock.sqlite`, { timeout: 5000 });
  try {
    lock.exec('BEGIN IMMEDIATE');
    return work();
  } finally {
    lock.close();
  }
}

function readState(path) {
  const state = readJson(path);
  if (state === undefined) return null;
  if (typeof state?.cursor !== 'string' || !/^[a-f0-9]{64}$/.test(state.cursor)) throw new Error('匯出狀態的格式不正確。');
  return { cursor: state.cursor, snapshot: validateSnapshot(state.snapshot) };
}

function exportLatest({ source, output, statePath }) {
  const staging = dirname(statePath);
  return withLock(statePath, () => {
    const state = readState(statePath);
    const published = readSnapshot(output);
    if (state && published && published.edition > state.snapshot.edition) throw new Error('公開回放比匯出狀態新。');
    const db = openIslandsSource(source);
    try {
      const next = db.latestCompletion(state?.cursor);
      if (next) {
        const edition = Math.max(state?.snapshot.edition ?? 0, published?.edition ?? 0) + 1;
        const snapshot = projectCompletion(next, edition, false);
        // Journal the completed publication first so a failed rename can be retried.
        atomicJson(statePath, { cursor: next.cursor, snapshot });
        atomicJson(output, snapshot, staging);
        return edition;
      }
      if (state && (!published || published.edition < state.snapshot.edition)) {
        atomicJson(output, state.snapshot, staging);
        return state.snapshot.edition;
      }
      return null;
    } finally {
      db.close();
    }
  });
}

function ensureDistinctSource(source, output) {
  const origin = statSync(source, { throwIfNoEntry: false });
  if (!origin?.isFile()) throw new Error('找不到指定的 SQLite 檔案。');
  const target = statSync(output, { throwIfNoEntry: false });
  if (target && target.dev === origin.dev && target.ino === origin.ino) {
    throw new Error('來源檔與公開回放必須使用不同位置。');
  }
}

async function writeDemo(output, statePath) {
  const { snapshot, note } = await procurementDemo(1);
  withLock(statePath, () => {
    const published = readSnapshot(output);
    if (published && !published.demo) throw new Error('這個位置已有完成任務的回放。');
    if (published && JSON.stringify(published.events) === JSON.stringify(snapshot.events)) return;
    atomicJson(output, { ...snapshot, edition: (published?.edition ?? 0) + 1 }, dirname(statePath));
  });
  console.log(note);
}

async function sync(settings, watch) {
  let reportedError = null;
  do {
    try {
      const edition = exportLatest(settings);
      if (edition) console.log(`已更新回放（第 ${edition} 版）。`);
      reportedError = null;
    } catch (error) {
      if (!watch) throw error;
      const message = error instanceof IslandsSourceChangedError ? error.message : '無法更新回放，將再試一次。';
      if (message !== reportedError) console.error(message);
      reportedError = message;
    }
    if (watch) await delay(1000);
  } while (watch);
}

async function main() {
  const { values } = parseArgs({ options: {
    source: { type: 'string' }, output: { type: 'string' }, 'state-directory': { type: 'string' },
    demo: { type: 'boolean' }, watch: { type: 'boolean' }, help: { type: 'boolean' },
  } });
  if (values.help) return console.log(USAGE);
  if (Boolean(values.demo) === Boolean(values.source) || (values.demo && values.watch)) throw new Error(USAGE);
  const source = values.source && resolve(values.source);
  const output = resolve(values.output ?? defaultOutput);
  if (source) ensureDistinctSource(source, output);
  mkdirSync(dirname(output), { recursive: true });
  const statePath = preparedState(resolve(values['state-directory'] ?? defaultState), output);
  if (values.demo) return writeDemo(output, statePath);
  return sync({ source, output, statePath }, values.watch);
}

try {
  await main();
} catch (error) {
  // System errors may contain private absolute paths and SQLite details.
  console.error(error.code ? '無法匯出回放。請檢查指定的檔案與目錄。' : error.message);
  process.exitCode = 1;
}
