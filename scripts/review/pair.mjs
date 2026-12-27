// Criterion E: two servers on the same data file, both busy in the same world. Nothing that either confirmed gets lost,
// and the file is sound afterwards.
//   node scripts/review.mjs pair [--times 30] [--work folder]          times: seconds
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { judgeWrites, keepBusy, openBook } from './crash-book.mjs';
import { brokenRules, examineCopies, readWhole } from './crash-check.mjs';
import { startWriters } from './crash-writers.mjs';
import { startAeon } from './server.mjs';

const PORTS = [8917, 8927];

const countBy = (list) => Object.fromEntries([...Map.groupBy(list, (entry) => entry)].map(([entry, same]) => [entry, same.length]));

export async function measurePair(subject, { work: root, times = '30' }) {
  const work = path.join(root, 'pair');
  const data = path.join(work, 'data');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(data, { recursive: true });
  const book = { last: 0, confirmed: [] };
  const { underway, number, write } = openBook(book);
  const state = { over: false, refused: 0, problems: [] };
  const slowest = [0, 0];
  const confirmed = [0, 0];

  const servers = [];
  const writers = [];
  for (const [index, port] of PORTS.entries()) {
    const aeon = await startAeon({ data, port });
    servers.push(aeon);
    const timed = async (description, call) => {
      const started = performance.now();
      const answer = await write(description, call);
      slowest[index] = Math.max(slowest[index], performance.now() - started);
      confirmed[index] += 1;
      return answer;
    };
    writers.push(...await startWriters(aeon, { number, write: timed, data, share: { index, of: PORTS.length } }));
  }
  const running = writers.map((job) => keepBusy(job, state));
  await wait(Number(times) * 1000);
  state.over = true;
  await Promise.all(running);
  const complaints = servers.flatMap(({ said }) => said);
  for (const aeon of servers) await aeon.stop();

  const file = path.join(data, 'aeon.sqlite');
  const { problems } = judgeWrites(file, { book, underway: [...underway] });
  const whole = await readWhole(file);
  const results = {
    at: new Date().toISOString(), seconds: Number(times), 兩個伺服器各自回報成功的寫入: confirmed, 其中不見或只有一半的: problems.length, 沒有做而且說明了原因的: state.refused,
    最慢的一次寫入毫秒: slowest.map(Math.round), 不該出現的錯誤: countBy(state.problems), 伺服器印出的錯誤: complaints, 資料檔違反的規則: brokenRules(file), 不完整的備份: examineCopies(data).problems,
    匯出再匯入空白紀元: `${whole.tables.events.length} 筆紀錄，檢查通過`,
  };
  writeFileSync(path.join(work, 'pair.json'), `${JSON.stringify(results, null, 1)}\n`);
  console.log(results, problems.slice(0, 3));
}
