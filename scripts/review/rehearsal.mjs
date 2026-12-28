// Every job done once by the script itself, the shortest way there is, before any beginner is asked. The checks must
// refuse the state the beginner starts with and accept the finished one. A check that is wrong would spoil every run.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { journeys, PEOPLE, WRONG_LESSON } from './journeys.mjs';
import { startFresh } from './trial.mjs';

const say = (value) => `好的：\n\n\`\`\`json\n${JSON.stringify(value)}\n\`\`\``;
const versionsOf = ({ task_id, step, memory_version, profile_version }) => ({ task_id, step, memory_version, profile_version });
const activeWorlds = async (api) => (await api('GET', '/worlds')).worlds;

async function playRounds(api, world, rounds) {
  for (let round = 1; round <= rounds; round += 1) {
    let waiting = 1;
    while (waiting) {
      const { people, left } = await api('GET', `/worlds/${world}/prompt`);
      await api('POST', `/worlds/${world}/paste`, { people: people.map(versionsOf), text: say({ kind: 'buy', quantity: 1 }) });
      waiting = left;
    }
  }
}

async function shop(api, world) {
  const { tasks: [task] } = await api('GET', `/tasks?world=${world}`);
  for (const steps of [[{ kind: 'catalog', category: 'cloud' }], [{ kind: 'finish', note: '這次先不買。' }]]) {
    const { step } = await api('GET', `/tasks/${task.id}/prompt`);
    await api('POST', `/tasks/${task.id}/paste`, { step, text: say({ steps }) });
  }
}

const ways = {
  async A2({ api }) {
    const { resident: { id } } = await api('POST', '/residents', { name: '阿寧', persona: '好奇，做事謹慎。' });
    const life = (step, body) => api('POST', `/residents/${id}/life/${step}`, body);
    const choice = say({ kind: 'read', source: 'roster', intent: '想知道今天誰值班', reason: '我剛搬來' });
    const { revision } = await life('prompt', {});
    const next = await life('paste', { text: choice, revision });
    await life('paste', { text: say({ open_question: '哪一天有人？', lesson: '去之前先看排班表。', mood: 'curious' }), revision: next.revision });
  },
  async A3({ api }) {
    const residents = [];
    for (const [name, persona] of [['甲', '買東西一定先比價'], ['乙', '有貨就搶先買'], ['丙', '會把東西讓給別人']]) residents.push((await api('POST', '/residents', { name, persona })).resident.id);
    const { world } = await api('POST', '/worlds', { name: '市集', template: 'harbor', residents, max_rounds: 3 });
    await api('POST', `/worlds/${world.id}/start`, {});
    await playRounds(api, world.id, 3);
  },
  async A4({ api }, { wanted }) {
    const { recipes } = await api('POST', '/keys', { label: '小陳', days: 7, scope: { type: 'world', world_id: wanted } });
    return { answer: { answer: recipes.find(({ surface }) => surface === 'prompt').steps.map(({ copy }) => copy).join('\n') } };
  },
  async A5({ api }, { world }) {
    const { alerts } = await api('GET', '/alerts?status=open');
    for (const { id } of alerts) await api('POST', `/alerts/${id}/ack`, {});
    await api('POST', '/aeon/resume', {});
    await api('POST', `/worlds/${world}/resume`, {});
  },
  async A6({ api }, { id }) {
    const { memory } = await api('GET', `/residents/${id}`);
    await api('POST', `/residents/${id}/memory/remove`, { base: memory.id, id: memory.items.find(({ text }) => text === WRONG_LESSON).id });
  },
  async A7({ api }) {
    const { task } = await api('POST', '/tasks', { title: '攤位名稱', brief: '請想三個攤位名稱，每個附一句說明。' });
    const report = { summary: '想好三個名稱。', content: '一、好日子：賣點心。\n二、慢慢走：賣茶。\n三、小確幸：賣花。' };
    const text = say(report);
    const route = `/tasks/${task.id}/paste`;
    const question = await api('POST', route, { text }).then(() => null, (error) => error);
    if (question?.code !== 'which_part') throw question ?? new Error('貼回夾有其他文字的回答時，沒有先詢問要收下哪一份');
    await api('POST', route, { text, take: 'answer' });
    const saved = (await api('GET', `/tasks/${task.id}`)).task.result.report;
    if (saved.content !== report.content || saved.summary !== report.summary) throw new Error('確認後存下的報告內容不同');
  },
  async A8({ api }, { downloads }) {
    writeFileSync(path.join(downloads, '備份.json'), JSON.stringify(await api('GET', '/aeon/export')));
    return { answer: { answer: '備份.json' } };
  },
  async A9({ api }) {
    const list = PEOPLE.map(([name, persona]) => `- ${name}：${persona}`).join('\n');
    const { people } = await api('POST', '/residents/read', { text: list });
    for (const { name, persona } of people) await api('POST', '/residents', { name, persona });
  },
  async A10({ api }) {
    const { residents: [{ id }] } = await api('GET', '/residents');
    const { snapshot } = await api('POST', `/residents/${id}/snapshots`, { revision: 0 });
    await api('POST', `/residents/${id}/comparisons`, { snapshot_id: snapshot.id, name: '採購' });
    for (const { id: world } of await activeWorlds(api)) {
      await api('POST', `/worlds/${world}/start`, {});
      await shop(api, world);
    }
  },
  async A11({ api }) {
    const { tasks } = await api('GET', `/tasks?kind=assignment&q=${encodeURIComponent('端午')}&limit=200`);
    const { id } = tasks.find(({ title }) => title === '端午市集的收支整理');
    return { answer: { answer: (await api('GET', `/tasks/${id}`)).task.result.report.content } };
  },
};

// The script deliberately supplies no chat transcript. A source check must reject its own hand-written moves.
async function rehearseOne(job) {
  if (job === 'A1') {
    const checks = journeys.A1.check({}, { answer: {} });
    return { ok: checks.length === 6 && checks.every(({ ok }) => ok === null), note: '六個理解題皆待獨立判讀' };
  }
  const out = mkdtempSync(path.join(tmpdir(), 'rehearse-'));
  const downloads = path.join(out, 'downloads');
  mkdirSync(downloads);
  const { history, setup, meanwhile, check } = journeys[job];
  const aeon = await startFresh({ site: '.', out, history });
  let colleagues;
  try {
    const facts = { downloads, chats: [], ...(await setup?.(aeon)) };
    const before = await check(aeon, facts);
    colleagues = meanwhile?.(aeon, facts, 10);
    await colleagues?.twoAdded;
    const result = await ways[job](aeon, facts);
    await colleagues?.stop();
    const after = await check(aeon, { ...facts, ...result });
    const ordinary = after.filter((p) => p.ok !== null && !p.requires_ai);
    const sources = after.filter((p) => p.requires_ai);
    const read = after.filter((p) => p.ok === null).length;
    const ok = before.some((p) => p.ok === false) && ordinary.length > 0 && ordinary.every((p) => p.ok === true) && sources.every((p) => p.ok === false);
    const lines = ordinary.map((p) => `${p.ok ? '○' : '✕'} ${p.what}`);
    if (sources.length) lines.push(`程式產生的內容被拒為 AI 來源 ${sources.filter((p) => p.ok === false).length}/${sources.length}；真實 AI 作答未驗證`);
    if (read) lines.push(`${read} 項待獨立判讀`);
    return { ok, note: lines.join('\n  ') };
  } finally {
    try {
      await colleagues?.stop();
    } finally {
      await aeon.stop();
      rmSync(out, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    }
  }
}

export async function rehearse(jobs = 'all') {
  for (const job of jobs === 'all' ? Object.keys(journeys) : jobs.split(',')) {
    const { ok, note } = await rehearseOne(job).catch((error) => ({ ok: false, note: error.message }));
    if (!ok) process.exitCode = 1;
    console.log(`${job}：${ok ? '演練核對相符' : '演練不符'}\n  ${note}`);
  }
}
