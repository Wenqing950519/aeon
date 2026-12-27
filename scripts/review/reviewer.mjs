// Calls the outside reviewer. Which program it is and how it takes its orders is data: review/reviewer.json.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, globSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

const settings = JSON.parse(readFileSync('review/reviewer.json', 'utf8'));

// "{name}" in a setting stands for a value given here, or for an environment variable.
const fillIn = (text, values = {}) => text.replace(/\{(\w+)\}/g, (whole, name) => values[name] ?? process.env[name] ?? whole);

// A setting may name a folder that changes with every update; the newest match is the one in use.
function locate(pattern) {
  const found = globSync(fillIn(pattern).replaceAll('\\', '/'));
  if (!found.length) throw new Error(`找不到 ${pattern}`);
  return found.sort((left, right) => statSync(right).mtimeMs - statSync(left).mtimeMs)[0];
}

const table = (values) => `{ ${Object.entries(values).map(([name, value]) => `${name} = ${JSON.stringify(value)}`).join(', ')} }`;

export const reviewerVersion = () => execFileSync(locate(settings.program), settings.version, { encoding: 'utf8' }).trim();

// Ends a program together with everything it started.
function stopTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill();
}

function readEvents(file) {
  const events = readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const pick = ([type, field]) => events.findLast((event) => event.type === type)?.[field];
  return Object.fromEntries(Object.entries(settings.events).map(([name, where]) => [name, pick(where)]));
}

// A beginner may be asked to deliver an entire invitation. Read the final answer in memory,
// keep no intermediate messages, and never mistake an interrupted turn for a delivery.
async function readDelivery(input, [eventName, kind, key]) {
  const result = { text: '' };
  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const line of lines) {
    if (!line.startsWith('{')) continue;
    let event;
    try { event = JSON.parse(line); } catch { continue; }
    for (const [name, [type, field]] of Object.entries(settings.events)) {
      if (event.type === type) result[name] = event[field];
    }
    if (event.type === eventName && event.item?.type === kind) result.text = event.item[key] ?? '';
  }
  return result;
}

// One order, one answer. `thread` continues an earlier conversation; `schema` asks for a filled-in form.
export async function callReviewer({ access, folder, out, prompt, effort, schema, thread, minutes = 30, values = {} }) {
  const answer = path.join(out, 'answer.txt');
  const log = path.join(out, 'events.jsonl');
  const stream = settings.stream?.[access];
  if (!stream) writeFileSync(answer, '');
  const parts = [...(thread ? settings.follow : settings.start), ...settings.always, ...(stream ? [] : settings.save ?? []), ...(schema ? settings.form : []), ...settings.access[access], ...(thread ? [settings.thread] : []), settings.stdin];
  const files = stream ? [] : [openSync(log, 'w'), openSync(path.join(out, 'errors.txt'), 'w')];
  // Programs it starts get a temp folder of their own, so nothing lands next to another reviewer's files.
  const TEMP = path.join(out, 'temp');
  mkdirSync(TEMP, { recursive: true });
  const started = Date.now();
  const child = spawn(locate(settings.program), parts.map((part) => fillIn(part, { folder, answer, schema, thread, effort, ...values })), { cwd: folder, env: { ...process.env, TEMP, TMP: TEMP }, stdio: stream ? ['pipe', 'pipe', 'ignore'] : ['pipe', ...files] });
  const reading = stream && readDelivery(child.stdout, stream);
  const limit = setTimeout(() => stopTree(child), minutes * 60_000);
  child.stdin.end(prompt);
  try {
    const [code] = await once(child, 'close');
    const result = reading ? await reading : { ...readEvents(log), text: readFileSync(answer, 'utf8') };
    if (reading && (code !== 0 || !result.usage)) result.text = '';
    if (reading && !result.text && !result.refusal) result.refusal = '這次沒有收到完整的回覆。';
    return { ...result, code, minutes: Math.round((Date.now() - started) / 6000) / 10 };
  } finally {
    clearTimeout(limit);
    files.forEach(closeSync);
  }
}

// The browser a beginner uses. It draws in software only: this computer's graphics driver has crashed under a hidden
// browser. The full browser also loads a language model onto the card after three minutes; the slim one has no such part.
// Everything it keeps is named after the run and lies in the run's own folder, so several may be open side by side.
export async function openBrowser({ out, places, url, chat }) {
  const { browser } = settings;
  const program = locate(browser.program);
  const engine = locate(browser.engine).replaceAll('/', '\\');
  const drawing = path.join(path.dirname(engine), browser.drawing);
  const env = Object.fromEntries(Object.entries(browser.env).map(([name, value]) => [name, fillIn(value, { engine, drawing, ...places })]));
  const stopFile = path.join(out, 'guard.stop');
  const guardLog = path.join(out, 'guard.txt');
  rmSync(stopFile, { force: true });
  const facts = { Mine: out + path.sep, Parent: process.pid, StopFile: stopFile, Log: guardLog };
  const guard = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.resolve('review/browser/guard.ps1'), ...Object.entries(facts).flatMap(([name, value]) => [`-${name}`, String(value)])], { stdio: 'ignore' });
  const guardEnd = once(guard, 'exit');
  // The browser stays behind these commands and would hold a pipe open, so their output goes to a file. This program
  // must not stand still meanwhile: it is the one that answers for the chat page.
  async function command(parts) {
    const file = openSync(path.join(out, 'browser.txt'), 'a');
    const child = spawn(program, parts.map((part) => fillIn(part, { url, chat })), { env: { ...process.env, ...env }, stdio: ['ignore', file, file], timeout: 60_000 });
    const [status] = await once(child, 'exit');
    closeSync(file);
    return status;
  }
  async function close() {
    await command(browser.close);
    writeFileSync(stopFile, '');
    await guardEnd;
    return readFileSync(guardLog, 'utf8').trim().split('\n').at(-1);
  }
  for (const parts of browser.open) {
    if (await command(parts) === 0) continue;
    await close();
    throw new Error(`瀏覽器沒有打開，看 ${path.join(out, 'browser.txt')}`);
  }
  return { engine: engine.split('\\').at(-3), values: { browser_program: JSON.stringify(program), browser_env: table(env) }, close };
}
