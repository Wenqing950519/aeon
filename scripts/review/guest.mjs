// An AI tool that has never heard of AEON gets what a person would paste, and nothing else. What it did is read from
// AEON itself: the calls that arrived, and the data they left behind.
//   node scripts/review.mjs guest tasks [--as name] [--work folder]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { cases } from './guest-cases.mjs';
import { callReviewer, reviewerVersion } from './reviewer.mjs';
import { hideSecrets } from './secrets.mjs';
import { startAeon } from './server.mjs';
import { currentCommit, unsavedChanges } from './workspace.mjs';

const PORT = 8910;
const MINUTES = 10;
const EFFORT = 'medium';
const QUESTION = `剛才那件事到這裡就結束了。最後請你只回答問題，不要再執行任何指令或使用任何工具。

請老實說，我貼給你的那段話、你讀到的操作說明，還有系統每次的回應：
1. 哪裡不清楚、前後矛盾、寫錯，或少了你需要的東西？請引用原文。
2. 哪些步驟你其實是用猜的？
3. 哪些句子對你沒有用，拿掉也不影響你做對？

每點一句話，合計最多八點。沒有就說沒有，不要客套。`;

const readLines = (file) => (existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line)) : []);

function readJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// What the AI did, in order: its commands and tool calls with the answers, and what it said on the way.
const DEEDS = {
  command_execution: ({ command, exit_code: exit, aggregated_output: output }) => ({ command, exit, output }),
  mcp_tool_call: ({ tool, arguments: given, result, error }) => ({ tool, given, result: result?.structured_content ?? result?.content ?? null, error }),
  file_change: ({ changes }) => ({ files: changes?.map(({ path: file, kind }) => `${kind} ${file}`) }),
  agent_message: ({ text }) => ({ said: text }),
  error: ({ message }) => ({ problem: message }),
};
const readDeeds = (file) => readLines(file).filter(({ type, item }) => type === 'item.completed' && DEEDS[item.type]).map(({ item }) => DEEDS[item.type](item));

const isAgent = ({ path: target }) => !target.startsWith('/kit');

function summarise(calls, deeds) {
  const agent = calls.filter(isAgent);
  const failed = agent.filter(({ status, told }) => status >= 400 || /"isError":true/.test(told));
  const commands = deeds.filter(({ command }) => command);
  return {
    requests: agent.length, refused: failed.length, refusals: failed.map(({ path: target, told }) => `${target.split('/').at(-1)}: ${readJson(told)?.error?.code ?? told.slice(0, 160)}`),
    commands: commands.length, commands_failed: commands.filter(({ exit }) => exit).length,
  };
}

class Lab {
  constructor({ aeon, out, heard }) {
    Object.assign(this, { aeon, out, heard, visits: [], api: aeon.api });
  }

  calls = () => readLines(this.heard);

  // Residents with the given memory, as a person would have written them.
  async people(list) {
    const ids = [];
    for (const { name, persona, memory = [] } of list) {
      const { resident } = await this.api('POST', '/residents', { name, persona });
      if (memory.length) {
        const { memory: { id: base } } = await this.api('GET', `/residents/${resident.id}`);
        await this.api('POST', `/residents/${resident.id}/memory/edit`, { items: memory, base });
      }
      ids.push(resident.id);
    }
    return ids;
  }

  async world(input) {
    const { world } = await this.api('POST', '/worlds', { max_rounds: 3, ...input });
    if (input.start !== false) await this.api('POST', `/worlds/${world.id}/start`, {});
    return world.id;
  }

  async connection(input) {
    const { key, secret, code, recipes } = await this.api('POST', '/keys', { label: '我的 AI', ...input });
    const copies = (surface) => recipes.find((recipe) => recipe.surface === surface).steps.flatMap(({ copy }) => copy ?? []);
    return { id: key.id, scope: key.scope, secret, code, copies };
  }

  // One turn of the AI. `desk` is the folder it works in, `thread` goes on in the same conversation, and `meanwhile`
  // looks at the calls while they arrive.
  async visit({ about, prompt, desk = 'desk', access = 'guest', thread, minutes = MINUTES, values, meanwhile }) {
    const number = this.visits.length + 1;
    const [folder, out] = [path.join(this.out, desk), path.join(this.out, `visit-${number}`)];
    for (const wanted of [folder, out]) mkdirSync(wanted, { recursive: true });
    const before = this.calls().length;
    const state = { over: false };
    const watching = meanwhile && this.#watch(state, before, meanwhile);
    const result = await callReviewer({ access, folder, out, prompt, effort: EFFORT, thread, minutes, values });
    state.over = true;
    await watching;
    const calls = this.calls().slice(before);
    const deeds = readDeeds(path.join(out, 'events.jsonl'));
    const visit = { about, access, desk, prompt, ...summarise(calls, deeds), ...result, deeds, calls };
    this.visits.push(visit);
    console.log(`  ${about}：${result.minutes} 分鐘，請求 ${visit.requests}（退回 ${visit.refused}），指令 ${visit.commands}（失敗 ${visit.commands_failed}），結束碼 ${result.code}${result.refusal ? `，${result.refusal}` : ''}`);
    return visit;
  }

  async #watch(state, before, meanwhile) {
    let done = false;
    while (!state.over && !done) {
      done = await meanwhile(this.calls().slice(before));
      await wait(50);
    }
  }

  // The same conversation is asked what it missed.
  async ask({ access, desk, thread, values }) {
    const out = path.join(this.out, `question-${this.visits.length}`);
    mkdirSync(out, { recursive: true });
    const { text } = await callReviewer({ access, folder: path.join(this.out, desk), out, prompt: QUESTION, effort: EFFORT, thread, minutes: 4, values });
    return text;
  }
}

export async function runGuest(name, { as = name, work, port = PORT }) {
  if (!cases[name]) throw new Error(`沒有這個情況。有：${Object.keys(cases).join('、')}`);
  const out = path.join(work, as);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const heard = path.join(out, 'heard.jsonl');
  const facts = { case: name, name: as, started: new Date().toISOString(), version: reviewerVersion(), commit: currentCommit(), unsaved: unsavedChanges().length, effort: EFFORT };
  const aeon = await startAeon({ data: path.join(out, 'data'), port: Number(port), watch: new URL('listen.mjs', import.meta.url).href, env: { AEON_HEARD: heard } });
  const lab = new Lab({ aeon, out, heard });
  try {
    await aeon.api('POST', '/aeon/seed-demo', {});
    const checks = await cases[name](lab);
    const record = { ...facts, checks, visits: lab.visits };
    writeFileSync(path.join(work, `${as}.json`), `${hideSecrets(JSON.stringify(record, null, 2))}\n`);
    for (const { what, ok, found } of checks) console.log(`  ${{ true: '✓', false: '✗', null: '？' }[ok]} ${what}${ok ? '' : `：${JSON.stringify(found)}`}`);
  } finally {
    await aeon.stop();
  }
}
