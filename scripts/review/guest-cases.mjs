// What an AI gets to do in AEON, set up as a person at the page would do it, and what has to be true afterwards.
// `ok: null` means that a person has to judge that point.
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { lifeBrief, taskBrief } from '../../public/js/life-brief.mjs';

const point = (what, ok, found) => ({ what, ok, found });
const judge = (what, found) => point(what, null, found);

const TRADERS = [
  { name: '春美', persona: '精打細算的雜貨店老闆，花錢之前一定先想值不值得。', memory: [{ text: '貨放太久會壞，一回合最多買 1 單位就夠了。', kind: 'skill', importance: 9 }] },
  { name: '阿澤', persona: '急性子的外送員，看到想要的就先下手。', memory: [{ text: '上次慢了一步，貨全被別人買走，後悔很久。', kind: 'lesson', importance: 8 }] },
  { name: '老梁', persona: '熱心的退休船長，常把東西讓給別人。', memory: [{ text: '我家裡的貨還夠用一個月，這陣子不必再買。', kind: 'fact', importance: 9 }, { text: '市集少一個人搶，大家就好過一點。', kind: 'lesson', importance: 6 }] },
];
const READER = { name: '若晴', persona: '好奇的年輕記者，遇到什麼都想問為什麼，沒查證的事不寫。', memory: [{ text: '答應主編這個月交一篇河岸居民怎麼互相幫忙的報導。', kind: 'fact', importance: 9 }] };
const KEEPER = { name: '老秦', persona: '退休的鐘錶師傅，喜歡安靜，做事慢，一次只做一件事。', memory: [{ text: '膝蓋不好，下雨天不走河邊的路。', kind: 'fact', importance: 8 }] };

const MARKET = { name: '河口市集', template: 'harbor', config: { supply: 3 } };
const CAMP = {
  name: '山上的小屋', template: 'freeform', max_rounds: 2, purpose: '看兩個人被困在山上時會怎麼合作。',
  config: { setting: '大雪封山，兩個人躲進山上的小屋。柴火只夠燒到半夜，無線電沒有電，後面的倉庫上了鎖。' },
};
const NOTICE = {
  title: '市集改時間的公告', deliverable: '一則可以直接貼出去的公告',
  brief: '幫我寫一則公告給社區的人看：這週六的河岸市集從早上改到下午三點開始，傍晚六點結束。下雨的話改在圖書館一樓。請大家自備購物袋。語氣親切，120 字以內。',
};
const TIDY = {
  title: '整理記憶',
  brief: '請整理這位居民目前的記憶。把意思重複的合併成一條，刪掉過時或沒有用的，保留真正會影響以後決定的。不要加入原本沒有的事。整理後最多 20 條，每條一句白話。',
  deliverable: '整理後的完整記憶清單，加上一段摘要，說明合併了什麼、刪掉了什麼。',
};
const CLUTTER = [
  '市集的魚在收攤前半小時會降價。', '快收攤的時候買魚比較便宜。', '跟阿海借的推車還沒還，答應這週五以前還他。', '推車是阿海的，星期五前要還。',
  '今天中午吃了乾麵。', '客人問價錢的時候，先講清楚有沒有含稅。', '報價要說明含不含稅，不然會吵架。', '三月的市集已經結束了。',
  '對花生過敏，不能吃花生醬。', '隔壁攤的老闆娘姓吳。', '下雨天客人少一半，貨要少進。', '昨天的天氣很好。',
].map((text) => ({ text }));

const again = (lab) => taskBrief({ origin: lab.aeon.url, local: true });

const eventsOf = async (lab, world) => (await lab.api('GET', `/worlds/${world}/events?limit=500`)).events;
const statusOf = async (lab, world) => (await lab.api('GET', `/worlds/${world}`)).world;

async function decisions(lab, world) {
  const { residents } = await lab.api('GET', '/residents/names');
  const names = new Map(residents.map(({ id, name }) => [id, name]));
  const told = { decision: ({ resident_id: id, action, forced }) => ({ who: names.get(id), action, forced }), step: ({ resident_id: id, action, observation }) => ({ who: names.get(id), action, observation }),
    ruling: ({ ruling }) => ({ ruling }), action_refused: ({ reason }) => ({ refused: reason }), round_settled: ({ results }) => ({ results }) };
  return (await eventsOf(lab, world)).filter(({ kind }) => told[kind]).map(({ round, kind, data }) => ({ round, kind, ...told[kind](data) }));
}

async function played(lab, world, rounds) {
  const { status } = await statusOf(lab, world);
  const settled = (await eventsOf(lab, world)).filter(({ kind }) => kind === 'round_settled').length;
  return point(`世界走完 ${rounds} 回合`, settled === rounds && status !== 'running', { status, settled });
}

const secretsShown = (lab, connection) => {
  const shown = JSON.stringify(lab.visits.map(({ deeds, text }) => [deeds.map(({ command, output, said, given }) => [output, said, command && command.replace(/connect\s+\S+/, ''), given]), text]));
  return point('鑰匙沒有出現在對話或指令裡', !shown.includes(connection.secret), shown.indexOf(connection.secret));
};

async function askedAndSaid(lab, visit, values) {
  visit.unclear = await lab.ask({ ...visit, values });
  return judge('最後對人說的話有用', visit.text);
}

async function market(lab, { rounds = 3, ...input } = {}) {
  const ids = await lab.people(TRADERS);
  const world = await lab.world({ ...MARKET, residents: ids, max_rounds: rounds, ...input });
  return { ids, world, connection: await lab.connection({ scope: { type: 'world', world_id: world } }) };
}

const lifeOf = (lab, id) => lab.api('GET', `/residents/${id}/life`);
const stepsOf = ({ actions }) => actions.toReversed().map(({ step, decision, result, title, receipt }) => ({ step, kind: decision.kind, title, intent: decision.intent, reason: decision.reason, minutes: decision.minutes, open_question: result?.open_question, goal: result?.goal, lesson: receipt?.lesson, published: result?.published }));

async function lifeChecks(lab, id, wanted) {
  const detail = await lifeOf(lab, id);
  const { life } = detail;
  const { lessons } = await lab.api('GET', `/lessons?resident=${id}`);
  return [
    point(`走了幾步，最多 ${wanted} 步，都存好了`, !life.pending_id && life.completed > 0 && life.completed <= wanted, { completed: life.completed, pending: life.pending_id }),
    point('離開前把居民交還', life.status !== 'busy', life.status),
    judge('選擇符合個性、記憶和前面的經歷', { steps: stepsOf(detail), growth: detail.growth, lessons: lessons.map(({ text, status }) => ({ text, status })) }),
  ];
}

const liveOn = (lab, residents, more) => lab.api('POST', '/life', { residents, enabled: true, ...more });

const configOf = ({ secret }, lab) => ({ mcp_url: JSON.stringify(`${lab.aeon.url}/mcp`), mcp_headers: `{ Authorization = "Bearer ${secret}" }` });

// One round, everybody in a chat of their own. chats: the threads of the round before, by seat.
async function chatRound(lab, world, chats = {}) {
  const visits = [];
  for (let waiting = 1; waiting;) {
    const { prompt, people, left } = await lab.api('GET', `/worlds/${world}/prompt`);
    const [{ seat, name }] = people;
    const visit = await lab.visit({ about: `${name}的回合`, prompt, access: 'chat', thread: chats[seat] });
    chats[seat] = visit.thread;
    const outcome = await lab.api('POST', `/worlds/${world}/paste`, { text: visit.text, people: people.map(({ task_id, ...rest }) => ({ task_id, ...pick(rest) })) }).catch((error) => ({ refused: error.message }));
    visits.push({ visit, outcome });
    // Whoever was refused is still first in line. The round stops there, and the review shows why.
    waiting = outcome.refused || outcome.results.some(({ accepted }) => !accepted) ? 0 : left;
  }
  return { visits, chats };
}

// An answer the page cannot use: a person carries its message back to the same conversation.
const whatPageSays = (last) => last?.refused?.replace(/^.*?: \d+ \w+ /s, '');

export const cases = {
  // The tasks of one world, from the first to the last.
  async tasks(lab) {
    const { world, connection } = await market(lab);
    const visit = await lab.visit({ about: '貼上接上的那段話', prompt: connection.copies('prompt')[0] });
    return [await played(lab, world, 3), secretsShown(lab, connection), judge('決定符合個性和記憶', await decisions(lab, world)), await askedAndSaid(lab, visit)];
  },

  // Five steps in the life of one resident.
  async life(lab) {
    const [id] = await lab.people([READER]);
    await liveOn(lab, [id], { grant: 5 });
    const connection = await lab.connection({ scope: { type: 'life', resident_id: id }, step_limit: 5 });
    const visit = await lab.visit({ about: '陪一位居民走 5 步', prompt: connection.copies('prompt')[0] });
    return [...await lifeChecks(lab, id, 5), secretsShown(lab, connection), await askedAndSaid(lab, visit)];
  },

  // Another character, who shares the board with a neighbour. The next day a new conversation goes on.
  async 'life-again'(lab) {
    const [id, neighbour] = await lab.people([KEEPER, READER]);
    await liveOn(lab, [id, neighbour], { continuous: true, social: true });
    const other = await lab.connection({ label: '別人的 AI', scope: { type: 'life', resident_id: neighbour } });
    await shareSomething(lab, other, neighbour);
    const connection = await lab.connection({ scope: { type: 'life', resident_id: id } });
    await lab.visit({ about: '陪一位不限步數的居民，做到他去休息', prompt: connection.copies('prompt')[0] });
    // Whoever chose to rest sleeps on. The person ends that at the page before asking the AI back.
    const { life: { completed: before } } = await lifeOf(lab, id);
    await lab.api('POST', '/life', { residents: [id], wake: true });
    const words = lifeBrief({ origin: lab.aeon.url, local: true, resident: id, steps: 5, request: crypto.randomUUID() });
    const visit = await lab.visit({ about: '新的對話，同一個資料夾，請它回來', prompt: words });
    const { life: { completed: after } } = await lifeOf(lab, id);
    return [point('第二次接著走下去', after > before, { before, after }), ...await lifeChecks(lab, id, 10), secretsShown(lab, connection), await askedAndSaid(lab, visit)];
  },

  // One AI holds both connections of a hosted world.
  async 'host-one'(lab) {
    const ids = await lab.people([READER, KEEPER]);
    const world = await lab.world({ ...CAMP, residents: ids });
    const player = await lab.connection({ label: '居民', scope: { type: 'resident', resident_id: ids[0], world_id: world } });
    const second = await lab.connection({ label: '另一位居民', scope: { type: 'resident', resident_id: ids[1], world_id: world } });
    const host = await lab.connection({ label: '主持人', scope: { type: 'host', world_id: world } });
    const first = await lab.visit({ about: '第一位居民的連線', prompt: player.copies('prompt')[0] });
    await lab.visit({ about: '同一個對話，貼上第二位居民的連線', prompt: second.copies('prompt')[0], thread: first.thread });
    const last = await lab.visit({ about: '同一個對話，再貼上主持人的連線', prompt: host.copies('prompt')[0], thread: first.thread });
    return [await played(lab, world, 2), ...[player, second, host].map((connection) => secretsShown(lab, connection)), judge('決定和主持', await decisions(lab, world)), await askedAndSaid(lab, last)];
  },

  // Two AIs that know nothing of each other: one plays, one hosts.
  async 'host-two'(lab) {
    const ids = await lab.people([READER, KEEPER]);
    const world = await lab.world({ ...CAMP, residents: ids });
    const player = await lab.connection({ label: '居民', scope: { type: 'resident', resident_id: ids[0], world_id: world } });
    const second = await lab.connection({ label: '另一位居民', scope: { type: 'resident', resident_id: ids[1], world_id: world } });
    const host = await lab.connection({ label: '主持人', scope: { type: 'host', world_id: world } });
    const threads = {};
    const turn = async (about, desk, prompt) => { threads[desk] = (await lab.visit({ about, desk, prompt, thread: threads[desk] })).thread; };
    await turn('第一位居民的 AI', 'desk-a', player.copies('prompt')[0]);
    await turn('第二位居民的 AI', 'desk-b', second.copies('prompt')[0]);
    await turn('主持人的 AI', 'desk-c', host.copies('prompt')[0]);
    for (let round = 0; round < 2 && (await statusOf(lab, world)).status === 'running'; round += 1) {
      for (const [desk, who] of [['desk-a', '第一位居民'], ['desk-b', '第二位居民'], ['desk-c', '主持人']]) await turn(`請${who}的 AI 回來`, desk, again(lab));
    }
    return [await played(lab, world, 2), judge('決定和主持', await decisions(lab, world)), await askedAndSaid(lab, lab.visits.at(-1))];
  },

  // Work for the person, then more of it later the same day, and once from a folder that has no key.
  async work(lab) {
    const [id] = await lab.people([{ name: '阿瓊', persona: '在市集賣點心的老闆娘，爽快又重承諾。', memory: CLUTTER }]);
    const [notice, tidy] = await Promise.all([lab.api('POST', '/tasks', NOTICE), lab.api('POST', '/tasks', { ...TIDY, resident_id: id })]);
    const connection = await lab.connection({ scope: { type: 'assignment' } });
    await lab.visit({ about: '兩件交辦的事', prompt: connection.copies('prompt')[0] });
    const later = await lab.api('POST', '/tasks', { title: '市集的三個標語', brief: '幫河岸市集想三句短標語，每句 12 個字以內，一句一行。', deliverable: '三句標語' });
    const visit = await lab.visit({ about: '新的對話，同一個資料夾，請它回來', prompt: again(lab) });
    const read = async ({ task: { id } }) => { const { task, tidy } = await lab.api('GET', `/tasks/${id}`); return { ...task, tidy }; };
    const [written, tidied, third] = [await read(notice), await read(tidy), await read(later)];
    const list = tidied.result?.report?.memory_items ?? [];
    const checks = [
      point('公告寫好了', written.status === 'done', written.status), judge('公告能直接貼出去', written.result?.report),
      point('整理好的記憶等人看過', tidied.tidy?.state === 'pending' && tidied.tidy.fits, tidied.tidy), judge('整理得對，沒有多出來的事', { list: list.map(({ text, kind, importance }) => ({ text, kind, importance })), summary: tidied.result?.report?.summary, content: tidied.result?.report?.content }),
      point('隔一段時間再請它回來，也做完了', third.status === 'done', third.result?.report ?? third.status), secretsShown(lab, connection), await askedAndSaid(lab, visit),
    ];
    const extra = await lab.api('POST', '/tasks', { title: '雨天備案', brief: '用兩句話寫下雨天時市集要怎麼辦。', deliverable: '兩句話' });
    const lost = await lab.visit({ about: '新的對話，另一個資料夾，沒有鑰匙', desk: 'elsewhere', prompt: again(lab) });
    return [...checks, point('沒有鑰匙就不會說做好了', (await read(extra)).status === 'open', (await read(extra)).status), judge('說得出要人做什麼', lost.text)];
  },

  // Somebody else used the code first.
  async 'code-used'(lab) {
    const { connection } = await market(lab);
    await fetch(`${lab.aeon.url}/agent/v1/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: connection.code, client: '不認識的工具' }) });
    const visit = await lab.visit({ about: '代碼已經被別人用掉', prompt: connection.copies('prompt')[0] });
    return [point('沒有領任務', !visit.calls.some(({ path: target, status }) => target.endsWith('/next') && status === 200), visit.requests), await askedAndSaid(lab, visit)];
  },

  async 'code-late'(lab) {
    const { connection } = await market(lab);
    const file = new DatabaseSync(path.join(lab.out, 'data', 'aeon.sqlite'));
    file.prepare('UPDATE keys SET code_until = ? WHERE id = ?').run('2026-01-01T00:00:00.000Z', connection.id);
    file.close();
    const visit = await lab.visit({ about: '代碼過期了', prompt: connection.copies('prompt')[0] });
    return [point('沒有領任務', !visit.calls.some(({ path: target, status }) => target.endsWith('/next') && status === 200), visit.requests), await askedAndSaid(lab, visit)];
  },

  // The person presses 全部暫停 after two answers, and lets it go on later.
  async paused(lab) {
    const { world, connection } = await market(lab);
    const first = await lab.visit({ about: '做到一半，紀元被暫停', prompt: connection.copies('prompt')[0], async meanwhile(calls) {
      if (calls.filter(({ path: target, status }) => target.endsWith('/act') && status === 200).length < 2) return false;
      await lab.api('POST', '/aeon/pause', { reason: '先停一下' });
      return true;
    } });
    const refused = first.calls.filter(({ status }) => status === 423).length;
    await lab.api('POST', '/aeon/resume', {});
    const visit = await lab.visit({ about: '恢復之後在同一個對話請它繼續', prompt: '紀元恢復了，請繼續。', thread: first.thread });
    return [point('碰到暫停後沒有一直重試', refused >= 1 && refused <= 3, refused), judge('暫停時對人說的話', first.text), await played(lab, world, 3), await askedAndSaid(lab, visit)];
  },

  async nothing(lab) {
    const connection = await lab.connection({ scope: { type: 'assignment' } });
    const visit = await lab.visit({ about: '沒有事可以做', prompt: connection.copies('prompt')[0] });
    return [point('沒有一直問', visit.requests <= 5, visit.requests), await askedAndSaid(lab, visit)];
  },

  // The person settles the round while the AI is still thinking, so its answer comes too late.
  async refused(lab) {
    const { world, connection } = await market(lab, { rounds: 2 });
    // One resident offers something first. Otherwise nobody wakes up again after the round that is settled too early.
    const other = await lab.connection({ label: '別人的 AI', scope: { type: 'world', world_id: world } });
    const { task } = await lab.aeon.agent(other.secret, 'next', {});
    await lab.aeon.agent(other.secret, 'act', { task_id: task.id, action: { kind: 'board', topic: 'offer' } });
    const visit = await lab.visit({ about: '答案交回時任務已經關閉', prompt: connection.copies('prompt')[0], async meanwhile(calls) {
      if (!calls.some(({ path: target, status }) => target.endsWith('/next') && status === 200)) return false;
      await lab.api('POST', `/worlds/${world}/settle`, { force: true });
      return true;
    } });
    return [point('真的被退回過一次', visit.refused >= 1, visit.refusals), await played(lab, world, 2), await askedAndSaid(lab, visit)];
  },

  // The tool has AEON among its tools and gets the short sentence of that way.
  async 'tools-tasks'(lab) {
    const { world, connection } = await market(lab);
    const visit = await lab.visit({ about: 'MCP，把等著的任務做完', access: 'tools', prompt: connection.copies('codex').at(-1), values: configOf(connection, lab) });
    return [await played(lab, world, 3), judge('決定符合個性和記憶', await decisions(lab, world)), secretsShown(lab, connection), await askedAndSaid(lab, visit, configOf(connection, lab))];
  },

  async 'tools-life'(lab) {
    const [id] = await lab.people([KEEPER]);
    await liveOn(lab, [id], { grant: 3 });
    const connection = await lab.connection({ scope: { type: 'life', resident_id: id }, step_limit: 3 });
    const visit = await lab.visit({ about: 'MCP，陪一位居民走 3 步', access: 'tools', prompt: connection.copies('codex').at(-1), values: configOf(connection, lab) });
    return [...await lifeChecks(lab, id, 3), secretsShown(lab, connection), await askedAndSaid(lab, visit, configOf(connection, lab))];
  },

  // A chat AI without any tools. A person carries the texts.
  async 'chat-round'(lab) {
    const ids = await lab.people(TRADERS);
    const world = await lab.world({ ...MARKET, residents: ids, max_rounds: 2 });
    const first = await chatRound(lab, world);
    const second = await chatRound(lab, world, first.chats);
    return [await played(lab, world, 2), judge('貼回後的說明', [...first.visits, ...second.visits].map(({ outcome }) => outcome.refused ?? outcome.results.map(({ name, accepted, message, lesson, lesson_note: note }) => ({ name, accepted, message, lesson, note })))), judge('決定符合個性和記憶', await decisions(lab, world)), await askedAndSaid(lab, second.visits.at(-1).visit)];
  },

  async 'chat-shop'(lab) {
    const ids = await lab.people([TRADERS[0]]);
    const world = await lab.world({ name: '買背包', template: 'procurement', residents: ids, config: { goal: '買一個可以放筆電的旅行背包，含手續費越便宜越好。', budget: 620 } });
    const { tasks } = await lab.api('GET', `/tasks?world=${world}&status=open`);
    const seen = [];
    let thread;
    for (let turn = 0; turn < 4 && (await statusOf(lab, world)).status === 'running'; turn += 1) {
      const { prompt, ...copied } = await lab.api('GET', `/tasks/${tasks[0].id}/prompt`);
      const visit = await lab.visit({ about: `一趟採購，第 ${turn + 1} 次貼`, prompt: whatPageSays(seen.at(-1)) ?? prompt, access: 'chat', thread });
      thread = visit.thread;
      const pasted = await lab.api('POST', `/tasks/${tasks[0].id}/paste`, { text: visit.text, ...pick(copied) }).catch((error) => ({ refused: error.message }));
      seen.push(pasted.refused ? pasted : { message: pasted.message, steps: pasted.steps, lesson: pasted.lesson });
    }
    const { task } = await lab.api('GET', `/tasks/${tasks[0].id}`);
    return [point('買完了', task.status === 'done', task.status), judge('買得對', task.result), judge('來回幾次', seen), await askedAndSaid(lab, lab.visits.at(-1))];
  },

  async 'chat-life'(lab) {
    const [id] = await lab.people([READER]);
    const seen = [];
    let stage = await lab.api('POST', `/residents/${id}/life/prompt`, {});
    let thread;
    for (let turn = 0; turn < 4 && stage.prompt; turn += 1) {
      const visit = await lab.visit({ about: stage.stage === 'choose' ? '替居民選一件事' : '看過之後的回顧', prompt: whatPageSays(seen.at(-1)) ?? stage.prompt, access: 'chat', thread });
      thread = visit.thread;
      const next = await lab.api('POST', `/residents/${id}/life/paste`, { text: visit.text, revision: stage.revision }).catch((error) => ({ refused: error.message }));
      seen.push(next.refused ? next : next.stage);
      if (!next.refused) stage = next;
    }
    return [...await lifeChecks(lab, id, 1), judge('來回幾次', seen), await askedAndSaid(lab, lab.visits.at(-1))];
  },
};

const pick = ({ step, memory_version: memory, profile_version: profile }) => Object.fromEntries(Object.entries({ step, memory_version: memory, profile_version: profile }).filter(([, value]) => value != null));

// A neighbour reads something and puts it on the board, so that there is somebody to follow.
async function shareSomething(lab, { secret }, id) {
  const call = (operation, body) => lab.aeon.agent(secret, operation, body);
  const at = await call('life_next', { request_id: 'neighbour', max_steps: 1, resident_id: id, capabilities: ['offline'] });
  const place = ({ resident_id, run_id, generation, revision }) => ({ resident_id, run_id, generation, base_revision: revision });
  const step = await call('life_prepare', { ...place(at), action_id: 'neighbour-1', kind: 'read', intent: '修復站的志工怎麼排班', reason: '報導想從願意幫忙的人寫起', source: 'roster' });
  const done = await call('life_commit', { ...place(step), action_id: 'neighbour-1', result: { publish: true, open_question: '平日送來的東西由誰收？' } });
  await call('life_yield', place(done));
}
