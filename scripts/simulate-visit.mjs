// A bounded, offline-only client. It never opens SQLite or needs the admin cookie.
import { parseArgs } from 'node:util';
import { explore } from './demo-decisions.mjs';
import { exchange, pauseBetween, visitReason } from './life-transport.mjs';

async function run() {
  const { values } = parseArgs({ options: {
    steps: { type: 'string', default: '5' }, resident: { type: 'string' }, interval: { type: 'string', default: '5' },
    'request-id': { type: 'string' }, help: { type: 'boolean' },
  } });
  if (values.help) {
    console.log('僅供隔離測試使用。');
    return;
  }
  const steps = Number(values.steps);
  const delay = Number(values.interval);
  if (!Number.isInteger(delay) || delay < 0 || delay > 86400) throw new Error('請用 0 到 86400 之間的整數設定間隔秒數。');
  const { AEON_URL: origin, AEON_KEY: secret } = process.env;
  if (!origin || !secret) throw new Error('請先在執行環境設定紀元的網址和鑰匙。');
  if (new URL(origin).hostname !== '127.0.0.1') throw new Error('僅供本機測試使用。');
  const send = exchange(origin, secret);
  const stop = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => stop.abort());
  let unknown = 0;
  const onSaved = ({ name, remaining, outcome }) => {
    if (outcome !== 'ok') unknown++;
    const status = outcome === 'ok' ? '已完成一步' : '已保留中斷紀錄，結果未明';
    console.log(`${name} ${status}，還有 ${remaining} 步。`);
  };
  const result = await explore(send, {
    steps, resident: values.resident, request: values['request-id'], onSaved, signal: stop.signal,
    between: pauseBetween(delay, stop.signal),
  });
  console.log(`本次已完成 ${result.saved - unknown} 步，結果未明 ${unknown} 步。${visitReason(result.status)}`);
  if (result.status === 'release_failed') process.exitCode = 1;
}

try {
  await run();
} catch (error) {
  // Invalid command-line input, URLs and upstream failures may contain private data.
  console.error(/^[\p{Script=Han} 0-9，、。]+$/u.test(error.message) ? error.message : '無法繼續，請檢查設定，並到居民頁看走到哪一步。');
  process.exitCode = 1;
}
