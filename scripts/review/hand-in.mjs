// Many AIs in one world that all hand in at the same moment. How long does the last one wait, is anybody turned away, and
// does a page still answer meanwhile? The first part of `crowd`.
import { Refused } from './server.mjs';

const CROWDS = [1, 5, 10, 25, 50]; // Together no more than there are residents, so all of it happens in one round.
const SEATS = CROWDS.reduce((sum, size) => sum + size);

async function openMarket({ api }) {
  await api('POST', '/rules', { rate: { enabled: false } });
  const residents = [];
  for (let number = 1; number <= SEATS + 1; number += 1) residents.push((await api('POST', '/residents', { name: `居民${number}`, persona: '做事謹慎，喜歡先問清楚再決定。' })).resident.id);
  const { world: { id } } = await api('POST', '/worlds', { name: '很多人的市集', template: 'harbor', residents, max_rounds: 5, parallelism: SEATS });
  await api('POST', `/worlds/${id}/start`, {});
  return id;
}

async function invite({ api, agent }, world, number) {
  const { secret } = await api('POST', '/keys', { label: `第 ${number} 個 AI`, scope: { type: 'world', world_id: world } });
  const { task } = await agent(secret, 'next');
  return () => agent(secret, 'act', { task_id: task.id, action: { kind: 'buy', quantity: 1 } });
}

// Seconds until the answer, and why there was none.
async function timed(call) {
  const started = performance.now();
  let refusal = null;
  try {
    await call();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    refusal = error.message;
  }
  return { seconds: Math.round(performance.now() - started) / 1000, refusal };
}

export async function handInTogether(aeon, show) {
  const world = await openMarket(aeon);
  const results = [];
  for (const size of CROWDS) {
    const handIn = [];
    while (handIn.length < size) handIn.push(await invite(aeon, world, handIn.length + 1));
    const [page, ...answers] = await Promise.all([() => aeon.api('GET', '/overview'), ...handIn].map(timed));
    const seconds = answers.map((answer) => answer.seconds).sort((one, other) => one - other);
    const refused = answers.filter(({ refusal }) => refusal);
    results.push({ 同時交回: size, 中位數秒: seconds[Math.floor(size / 2)], 最後一位秒: seconds.at(-1), 被拒絕: refused.length, 原因: refused[0]?.refusal, 同時打開首頁秒: page.seconds });
    show(results.at(-1));
  }
  return results;
}
