// A beginner does one job on a fresh AEON through a browser. Whether it was done is read from AEON's own data afterwards.
// Every run has its own program files, port, data and browser, so several can go on side by side.
import { once } from 'node:events';
import { mkdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { openChat } from './chat.mjs';
import { writeHistory } from './history.mjs';
import { journeys } from './journeys.mjs';
import { callReviewer, openBrowser } from './reviewer.mjs';
import { startAeon } from './server.mjs';

async function freePort() {
  const probe = createServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const { port } = probe.address();
  probe.close();
  await once(probe, 'close');
  return port;
}

// Another run may take the same free port in the moment before this one does. Then AEON says so and ends.
export async function startFresh({ site, out, history }) {
  const data = path.join(out, 'data');
  rmSync(data, { recursive: true, force: true });
  if (history) await writeHistory(data, history);
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await startAeon({ program: site, data, port: await freePort() });
    } catch (error) {
      if (attempt === 3) throw error;
    }
  }
}

async function closeAll(undo, cause) {
  const errors = [];
  for (const step of undo.reverse()) {
    try {
      await step();
    } catch (error) {
      errors.push(error);
    }
  }
  if (errors.length) throw new AggregateError(cause ? [cause, ...errors] : errors, '新手環境收尾未完成');
}

export async function runTrial({ job, name, site, out, instructions, taskText, effort, schema, minutes, readAnswer }) {
  const { history, setup, meanwhile, check } = journeys[job];
  const folder = path.join(out, 'empty');
  const shots = path.join(out, 'shots');
  const downloads = path.join(out, 'downloads');
  const temp = path.join(out, 'browser');
  for (const wanted of [folder, shots, downloads, temp]) mkdirSync(wanted, { recursive: true });
  const aeon = await startFresh({ site, out, history });
  const chat = await openChat({ out, port: 0 });
  const undo = [aeon.stop, chat.close];
  let cause;
  try {
    const facts = { ...(await setup?.(aeon)), downloads, chats: chat.log };
    const browser = await openBrowser({ out, places: { name, shots, downloads, temp }, url: `${aeon.url}/`, chat: chat.url });
    let guard;
    undo.push(async () => { guard ??= await browser.close(); });
    const task = taskText.replaceAll('{chat}', chat.url);
    const prompt = `${instructions}\n## 網址\n\n系統：${aeon.url}/\n你平常用的聊天 AI（叫「小幫手」，在另一個分頁打開）：${chat.url}\n\n## 主管交代的工作\n\n${task}`;
    const colleagues = meanwhile?.(aeon, facts);
    if (colleagues) undo.push(colleagues.stop);
    const result = await callReviewer({ access: 'browser', folder, out, prompt, effort, schema, minutes, values: browser.values });
    await colleagues?.stop();
    guard = await browser.close();
    const checks = await check(aeon, { ...facts, answer: readAnswer(result.text) });
    return { ...result, prompt, checks, chats: chat.log, browser: browser.engine, guard };
  } catch (error) {
    cause = error;
    throw error;
  } finally {
    await closeAll(undo, cause);
  }
}
