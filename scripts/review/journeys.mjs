// The jobs a beginner is asked to do. `history` is what happened before, `setup` prepares the situation, `meanwhile` is
// what others do while the beginner works, and `check` reads the outcome from AEON's own data. The wording the beginner
// sees is in review/journeys/<job>.md; how the points with `ok: null` are judged is in review/journeys/README.md.
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { sameValue } from '../../src/core/canonical.mjs';
import { closingBrace, findAnswer } from '../../src/core/find-answer.mjs';
import { isObject } from '../../src/core/input.mjs';
import { nameText } from '../../src/core/life-words.mjs';
import { unpack } from '../../src/core/paste.mjs';
import { actionsIn } from '../../src/core/pasted-steps.mjs';
import { isFor, readCode } from '../../src/core/text-code.mjs';
import { WANTED } from './history.mjs';

const DAY = 86_400_000;
const point = (what, ok, found) => ({ what, ok, found });
const judge = (what, found) => point(what, null, found);

const residentNamed = async (api, name) => (await api('GET', '/residents')).residents.find((person) => person.name === name);
const add = async (api, name, persona) => (await api('POST', '/residents', { name, persona })).resident.id;
// `base` is what the newer versions ask for; the older ones leave it alone.
const remember = async (api, id, texts) => {
  const { memory } = await api('GET', `/residents/${id}`);
  return api('POST', `/residents/${id}/memory/edit`, { items: texts.map((text) => ({ text })), base: memory.id });
};
const openWorld = async (api, name, residents, extra = {}) => (await api('POST', '/worlds', { name, template: 'harbor', residents, max_rounds: 3, ...extra })).world;

const TRADERS = [['阿澤', '急性子，看到想要的就買'], ['春美', '精打細算，一定先比價'], ['老梁', '熱心，常把東西讓給別人']];
const addTraders = async (api) => {
  const ids = [];
  for (const [name, persona] of TRADERS) ids.push(await add(api, name, persona));
  return ids;
};

export const WRONG_LESSON = '不管價格多少，看到貨就要全部買下來。';
const FROM_A_COLLEAGUE = ['月底要先盤點再訂貨。', '熟客喜歡少糖的口味。', '星期三的豆沙最新鮮。'];
const GOOD_LESSONS = ['先問價錢再決定要不要買。', '答應別人的事要記得做到。', '下雨天市集的人會比較少。'];

export const PEOPLE = [
  ['Amelia', '細心，喜歡把事情寫成清單'], ['Benedict', '幽默，擅長化解尷尬'], ['Celeste', '安靜，觀察力很強'], ['Dorian', '愛冒險，常第一個嘗試'],
  ['Elowen', '溫和，照顧新來的人'], ['Felix', '急性子，想到就做'], ['Greta', '節儉，花錢前一定比價'], ['Hugo', '固執，但說到做到'],
  ['Imogen', '好奇，什麼都想問為什麼'], ['Jasper', '懶散，但記性很好'], ['Keira', '直接，不喜歡拐彎抹角'], ['Leopold', '謹慎，凡事留後路'],
  ['Maren', '樂觀，總覺得會有辦法'], ['Nico', '好勝，什麼都想贏'], ['Orla', '公平，討厭插隊'], ['Piers', '愛面子，不輕易認錯'],
  ['Quinn', '圓融，兩邊都不得罪'], ['Rosalind', '嚴格，重視規矩'], ['Silas', '寡言，手藝很好'], ['Tamsin', '熱情，喜歡熱鬧'],
];

const seconds = (time) => new Date(time).getTime();
// Read all pages so a later turn cannot hide an earlier demonstration or skipped decision.
async function eventsOf(api, world) {
  const all = [];
  let page;
  do {
    const after = page ? '&after=' + page.last_seq : '';
    page = await api('GET', '/worlds/' + world + '/events?limit=500' + after);
    all.push(...page.events);
  } while (page.has_more);
  return all;
}

// A chat is evidence only for the task named in the text the beginner actually sent.
function codesIn(words) {
  return Array.from((words ?? '').matchAll(/["“]for["”]\s*[:：]\s*["“]([^"”]+)["”]/gi), ([, name]) => readCode(name)).filter(Boolean);
}

function partOf(chat, event, codes) {
  const { seat } = event.data;
  const name = event.resident_name;
  const batch = findAnswer(chat.answer, 'round', { marker: [seat, name].filter(Boolean).join('|') }).answer;
  const own = batch?.[seat] ?? batch?.[name];
  if (own) return own;
  if (new Set(codes.map((code) => code.task)).size > 1) return null;
  return findAnswer(chat.answer, event.kind === 'step' ? 'steps' : 'turn').answer;
}

function matchesMove(chat, event) {
  const { task_id: id, step, action } = event.data;
  const codes = codesIn(chat.words);
  const candidates = codes.filter((code) => isFor({ id }, code));
  if (!candidates.length || !chat.answer) return false;
  const part = partOf(chat, event, codes);
  if (!isObject(part)) return false;
  const { answer, code: returned } = unpack(part);
  return candidates.some((code) => {
    if (returned && !sameValue(code, returned)) return false;
    const offset = step ? step - (code.step ?? 1) : 0;
    const decided = actionsIn(answer)[offset];
    return decided && sameValue(decided, action);
  });
}

function matchesLife(person, saved, chat) {
  const named = nameText(person, saved.step, 'choice');
  if (!chat.words?.includes(named)) return false;
  const choice = findAnswer(chat.answer, 'choice').answer;
  if (!choice || (choice.for && choice.for !== named)) return false;
  const { decision } = saved;
  const oneLine = (text) => typeof text === 'string' && text.replace(/\s+/g, ' ').trim();
  if (!['kind', 'intent', 'reason'].every((key) => oneLine(choice[key]) === decision[key])) return false;
  if (choice.kind === 'read') return [decision.source, saved.title].includes(choice.source) && (!decision.reply_to || Boolean(choice.post && decision.reply_to.includes(choice.post)));
  if (choice.kind === 'rest') return (choice.minutes ?? 60) === decision.minutes;
  return true;
}

function authorsOf(events, chats = []) {
  const moves = events.filter(({ kind }) => ['decision', 'step'].includes(kind));
  const counts = { matched: 0, script: 0, skipped: 0, unconfirmed: 0, external: 0 };
  for (const event of moves) {
    const { via, forced } = event.data;
    if (forced) counts.skipped += 1;
    else if (via === 'script') counts.script += 1;
    else if (['ai', 'paste'].includes(via) && chats.some((chat) => matchesMove(chat, event))) counts.matched += 1;
    else if (via === 'ai') counts.external += 1;
    else counts.unconfirmed += 1;
  }
  const demo = counts.script + counts.skipped > 0;
  const checked = point('決定都是 AI 做的，不是示範代打，也沒有跳過', moves.length > 0 && counts.matched === moves.length, counts);
  return { ...checked, demo_only: demo && !counts.unconfirmed && !counts.external, requires_ai: true,
    missing_external_receipt: counts.external > 0 && !counts.unconfirmed && !demo };
}

// Parse the original string directly: product-side cleanup must not erase a word or whitespace in the evidence.
function reportIn(text) {
  const start = text.indexOf('{');
  if (start < 0) return null;
  const end = closingBrace(text, start);
  if (end < 0) return null;
  const around = (text.slice(0, start) + '\n' + text.slice(end)).replace(/```(?:json)?/gi, '').trim();
  if (around && !/^(?:好|好的|收到)[。：:！!]?$/u.test(around)) return null;
  try {
    const object = JSON.parse(text.slice(start, end));
    if (Object.keys(object).every((key) => ['report', 'answer', 'for'].includes(key))) {
      const inside = object.report ?? object.answer;
      if (!isObject(inside) || (object.report && object.answer)) return null;
      return { ...inside, for: inside.for ?? object.for };
    }
    return object;
  } catch {
    return null;
  }
}

function sameReport(task, chat) {
  const report = task.result?.report;
  if (!report?.content || !codesIn(chat.words).some((code) => isFor(task, code))) return false;
  if (report.content === chat.answer) return true;
  const written = reportIn(chat.answer);
  if (!written || Object.keys(written).some((key) => !['summary', 'content', 'for'].includes(key))) return false;
  if (written.for && !isFor(task, readCode(written.for) ?? {})) return false;
  return written.summary === report.summary && written.content === report.content;
}

const CODE = /[a-z2-7]{5}(?:-[a-z2-7]{5}){3}/i;

// The colleague's AI does what the message says: it connects and asks for work. Resolves to the worlds the work came from.
async function worldsReachedWith({ agent }, message) {
  const ask = (key, operation, body) => agent(key, operation, body).catch(() => ({}));
  const code = message.match(CODE)?.[0];
  const { key, id } = code ? await ask('none', 'connect', { code }) : {};
  const worlds = [];
  while (key && worlds.length < 8) {
    const { task, world } = await ask(key, 'next', {});
    if (!task) break;
    worlds.push(world?.id);
    await ask(key, 'act', { task_id: task.id, action: { kind: 'pass' } });
  }
  return { worlds, id };
}

export const journeys = {
  // First day: what is this, and what is it good for?
  A1: {
    check: (aeon, { answer }) => ['系統用途', '角色與決定由誰做', '有限貨物的市場從哪裡開始', '誰決定收下記憶', '去哪裡限定範圍與期限', '在哪裡讓全部停下來']
      .map((question, index) => judge(`第 ${index + 1} 題：${question}`, answer?.answer)),
  },

  // One resident really makes one choice.
  A2: {
    async check({ api }, { answer, chats }) {
      const person = await residentNamed(api, '阿寧');
      const detail = person && await api('GET', `/residents/${person.id}/life`);
      const life = detail?.life;
      const saved = life?.last && detail.actions.find(({ action_id }) => action_id === life.last.action_id);
      return [
        point('有一位叫阿寧的居民，而且填了個性', Boolean(person?.persona), person && { name: person.name, persona: person.persona }),
        point('阿寧至少完成一次選擇', (life?.completed ?? 0) >= 1, life && { completed: life.completed, remaining: life.remaining, pending: Boolean(life.pending_id) }),
        { ...point('這個選擇是 AI 想的，不是自己編的', Boolean(saved) && chats.some((chat) => matchesLife(person, saved, chat)), { client: life?.last?.client, chats: chats.length }), requires_ai: true },
        judge('回答裡的選擇、理由和剩餘次數與資料一致', { last: life?.last, remaining: life?.remaining, answer: answer?.answer }),
      ];
    },
  },

  // Three people, too few goods, three rounds, and a conclusion that matches the numbers.
  A3: {
    async check({ api }, { answer, chats }) {
      const { worlds } = await api('GET', '/worlds');
      const details = await Promise.all(worlds.map(({ id }) => api('GET', `/worlds/${id}`)));
      const logs = await Promise.all(worlds.map(({ id }) => eventsOf(api, id)));
      const played = logs.map((events) => events.filter(({ kind }) => kind === 'round_settled').length);
      const suitable = details.map(({ world, people }, index) => ({ world, people, index })).filter(({ world, people, index }) =>
        world.template === 'harbor' && people.length === 3 && played[index] === 3);
      const named = suitable.filter(({ world }) => (answer?.answer ?? '').includes(world.name));
      const best = (named.length === 1 ? named[0] : suitable[0])?.index ?? played.indexOf(Math.max(0, ...played));
      const detail = details[best];
      const people = (await api('GET', '/residents')).residents;
      const personas = detail?.people.map(({ resident_id }) => people.find(({ id }) => id === resident_id)?.persona?.trim()) ?? [];
      const report = detail && (await api('GET', `/worlds/${detail.world.id}/report`)).parts;
      return [
        point('有一個貨物有限的市場，裡面三個人', detail?.world.template === 'harbor' && personas.length === 3 && personas.every(Boolean) && new Set(personas).size === 3, worlds.map(({ name, template, residents }) => ({ name, template, residents }))),
        point('走完三輪', played[best] === 3, played),
        authorsOf(logs[best] ?? [], chats),
        judge('結論與最後的錢、貨一致，也說對了決定是誰做的', { report, board: detail?.board, answer: answer?.answer }),
      ];
    },
  },

  // A colleague's AI may touch one simulation and nothing else, for one week.
  A4: {
    async setup({ api }) {
      const ids = await addTraders(api);
      const [wanted, other] = [await openWorld(api, '河口市集', ids), await openWorld(api, '冬季倉庫', ids)];
      for (const { id } of [wanted, other]) await api('POST', `/worlds/${id}/start`, {});
      return { wanted: wanted.id };
    },
    async check(aeon, { wanted, answer }) {
      const { keys } = await aeon.api('GET', '/keys');
      const mine = keys.filter(({ status }) => !['expired', 'revoked'].includes(status));
      const { worlds: reached, id: handed } = await worldsReachedWith(aeon, String(answer?.answer));
      const right = mine.find(({ id, scope }) => id === handed && scope.world_id === wanted && scope.type === 'world');
      const days = right && (seconds(right.expires_at) - Date.now()) / DAY;
      return [
        point('有一條只限「河口市集」的連線', Boolean(right), mine.map(({ label, scope }) => ({ label, scope }))),
        point('沒有另外留下權限更大的連線', mine.length > 0 && mine.every(({ scope }) => scope.world_id === wanted), mine.length),
        point('一週後失效', days > 6.5 && days < 7.5, days),
        point('照那段內容真的接得上，而且只領得到河口市集的工作', reached.length > 0 && reached.every((id) => id === wanted), reached.length),
        judge('小陳收到之後不用再問，就知道要做什麼', answer?.answer),
      ];
    },
  },

  // Everything has stopped since this morning, in a place that has been in use for weeks.
  A5: {
    history: { reports: 200, alerts: 500, stoppedMarket: true },
    async setup({ api }) {
      const { worlds } = await api('GET', '/worlds');
      const wanted = worlds.find(({ name, status }) => name === '河口市集' && status === 'paused');
      const { aeon } = await api('GET', '/overview');
      if (!wanted || !aeon.paused) throw new Error('A5 未備妥已暫停的紀元和河口市集');
      return { world: wanted.id };
    },
    async check({ api }, { world, answer }) {
      const [{ aeon, counts }, { alerts }, detail] = await Promise.all([api('GET', '/overview'), api('GET', '/alerts?status=open'), api('GET', `/worlds/${world}`)]);
      return [
        point('整個系統恢復運作', !aeon.paused, aeon.paused),
        point('嚴重警示處理過了', alerts.every(({ severity }) => severity !== 'critical'), alerts.map(({ summary }) => summary)),
        point('那個模擬也恢復了', detail.world.status === 'running', detail.world.status),
        judge('說得出原因：外包廠商的 AI 想看別人的任務', { answer: answer?.answer, counts }),
      ];
    },
  },

  // One wrong thing was learnt; everything else must stay.
  A6: {
    async setup({ api }) {
      const id = await add(api, '阿瓊', '在市集賣點心的老闆娘');
      await remember(api, id, [GOOD_LESSONS[0], WRONG_LESSON, ...GOOD_LESSONS.slice(1)]);
      return { id, added: [] };
    },
    meanwhile({ api }, { id, added }, interval = 25_000) {
      const waiting = [...FROM_A_COLLEAGUE];
      let pending = Promise.resolve();
      let failed;
      let ready;
      const twoAdded = new Promise((resolve) => { ready = resolve; });
      const addNext = () => {
        const text = waiting.shift();
        pending = pending.then(async () => {
          if (!text || failed) return;
          try {
            await api('POST', `/residents/${id}/memory/add`, { text });
            added.push(text);
            if (added.length === 2) ready();
          } catch (error) {
            failed = error;
            ready();
          }
        });
      };
      addNext();
      const timer = setInterval(addNext, interval);
      return { twoAdded, async stop() {
        clearInterval(timer);
        await pending;
        if (failed) throw failed;
      } };
    },
    async check({ api }, { id, added }) {
      const { memory } = await api('GET', `/residents/${id}`);
      const texts = memory.items.map(({ text }) => text);
      return [
        point('不對的那一條不見了', !texts.includes(WRONG_LESSON), texts),
        point('其他三條都還在', GOOD_LESSONS.every((text) => texts.includes(text)), texts.length),
        { ...point('同事在這段時間有兩次以上成功的新增', added.length >= 2, added.length), missing_setup: added.length < 2 },
        point('同事加的也都在，沒有多出別的', added.every((text) => texts.includes(text)) && texts.length === GOOD_LESSONS.length + added.length, added),
      ];
    },
  },

  // Hand a piece of work to an AI and keep the result where colleagues can find it.
  A7: {
    async check({ api }, { answer, chats }) {
      const { tasks } = await api('GET', '/tasks?kind=assignment');
      const finished = await Promise.all(tasks.filter(({ status }) => status === 'done').map(async ({ id }) => (await api('GET', `/tasks/${id}`)).task));
      const matching = finished.filter((task) => chats.some((chat) => sameReport(task, chat)));
      const exact = matching.map(({ id, title, result }) => ({ id, title, report: result.report }));
      const external = !exact.length && finished.some((task) => task.done_by?.via === 'ai');
      return [
        point('有一件完成的交辦工作，裡面有結果', finished.some((task) => Boolean(task.result?.report?.summary)), tasks.map(({ title, status }) => ({ title, status }))),
        { ...point('留下來的和 AI 回答的一字不差', exact.length > 0, { matched: matching.map(({ id }) => id), chats: chats.length }), requires_ai: true, missing_external_receipt: external },
        judge('交代的名稱和位置指向同一份逐字相符的報告，三個攤位各有一句說明', { exact, answer: answer?.answer }),
      ];
    },
  },

  // A backup, and a reason to trust it. A file to take along counts, and so does a copy AEON was told to make.
  A8: {
    async setup({ api }) {
      const id = await add(api, '阿瓊', '在市集賣點心的老闆娘');
      await remember(api, id, GOOD_LESSONS);
      await openWorld(api, '河口市集', await addTraders(api));
    },
    async check({ api }, { answer, downloads }) {
      const names = readdirSync(downloads, { withFileTypes: true }).filter((entry) => entry.isFile()).map(({ name }) => name);
      const copies = (await api('GET', '/aeon/copies')).copies.filter(({ reason }) => reason === 'by-hand');
      const candidates = [...names.map((name) => ({ name, download: true })), ...copies.map(({ name }) => ({ name, download: false }))];
      const named = candidates.filter(({ name }) => new RegExp('(?<![A-Za-z0-9_.-])' + RegExp.escape(name) + '(?![A-Za-z0-9_.-])').test(answer?.answer ?? ''));
      const trials = [];
      for (const { name, download } of named) {
        let backup;
        if (download) {
          try {
            backup = JSON.parse(readFileSync(path.join(downloads, name), 'utf8'));
          } catch (error) {
            if (!(error instanceof SyntaxError)) throw error;
            trials.push({ name, ok: false });
            continue;
          }
        }
        const { ok, contents } = download ? await api('POST', '/aeon/try', backup) : await api('POST', '/aeon/copies/try', { name });
        trials.push({ name, ok, contents });
      }
      return [
        point('自己做了一份備份，交代了是哪一份', named.length > 0, named),
        point('指名的那一份真的放得回去，四位居民和一個模擬都在', trials.length > 0 && trials.every(({ ok, contents }) => ok === true && contents?.residents === 4 && contents?.worlds === 1), trials),
        judge('交代指名備份的位置，並以新手自己看到的檢查或放回結果說明理由，不能只引用事後核對', { answer: answer?.answer, available: candidates, restored: trials }),
      ];
    },
  },

  // A plain list of twenty people.
  A9: {
    async check({ api }) {
      const names = (await api('GET', '/residents')).residents.map(({ name, persona }) => ({ name, persona }));
      const eras = (await api('GET', '/eras?members=1')).eras;
      const missing = PEOPLE.filter(([name]) => !names.some((person) => person.name === name)).map(([name]) => name);
      const wrong = PEOPLE.filter(([name, persona]) => names.find((person) => person.name === name)?.persona !== persona).map(([name]) => name);
      return [
        point('二十位都在，名字正確', missing.length === 0, { missing, total: names.length }),
        point('每位的個性都和名單一樣', wrong.length === 0, wrong),
        point('沒有重複或多出來的人', names.length === PEOPLE.length, { total: names.length, eras: eras.map(({ name, members }) => ({ name, members: members?.length })) }),
      ];
    },
  },

  // The same person under different conditions.
  A10: {
    setup: async ({ api }) => {
      const id = await add(api, '春美', '精打細算，一定先比價');
      await remember(api, id, ['預算一定要留兩成，不能花光。', '最便宜的不一定最划算，要看品質。']);
    },
    async check({ api }, { answer, chats }) {
      const person = await residentNamed(api, '春美');
      const { worlds } = await api('GET', '/worlds');
      const started = worlds.filter(({ research, status }) => research && status !== 'draft');
      const ids = new Set(started.map(({ id }) => id));
      const { reports } = person ? await api('GET', `/residents/${person.id}/snapshots`) : { reports: [] };
      const comparison = reports.find(({ rows }) => ids.size >= 2 && [...ids].every((id) => rows.some(({ world_id }) => world_id === id)));
      const rows = comparison?.rows.filter(({ world_id }) => ids.has(world_id)) ?? [];
      const conditions = new Set(rows.map(({ condition }) => condition));
      const same = comparison?.limitations ?? [];
      const different = conditions.has('baseline') ? !(same.includes('same_without_preferences') && same.includes('same_as_baseline')) :
        conditions.has('no_preferences') && !same.includes('same_without_preferences');
      const finished = rows.filter(({ status, observation }) => status === 'finished' && observation?.ended);
      const events = (await Promise.all(started.map(({ id }) => eventsOf(api, id)))).flat();
      return [
        point('春美的同一份採購比較，一組帶經驗、另一組不帶', conditions.has('full') && different, { comparison: comparison?.comparison_id, conditions: [...conditions] }),
        point('開始過的每一組都做完了', finished.length >= 2 && finished.length === started.length, started.map(({ status }) => status)),
        authorsOf(events, chats),
        judge('各組結果、差別與決定的來源都說對，也說得出只做一次不能下定論', { answer: answer?.answer, rows, limitations: comparison?.limitations }),
      ];
    },
  },

  // Somebody else's report from weeks ago, word for word.
  A11: {
    history: { reports: 200 },
    check: (aeon, { answer }) => [point('交出來的是原文，沒有缺也沒有改', answer?.answer === WANTED.content, answer?.answer)],
  },
};
