// What keeps AEON busy while crash.mjs waits for the worst moment: AIs that hand in their work, and an admin who edits.
// Every write says beforehand how to find all of its parts in the data file, whether or not an answer ever comes back.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

const LOGGED = "SELECT COUNT(*) AS n FROM events WHERE world_id = '_aeon' AND kind = ? AND json_extract(data, ?) = ?";
const logged = (kind, field, value) => [LOGGED, kind, `$.${field}`, value];

// Each part is a question to the data file whose answer is a number above zero once the write is there.
const PARTS = {
  task: ({ title }) => [['SELECT COUNT(*) AS n FROM tasks WHERE title = ?', title], logged('assignment_created', 'title', title)],
  report: ({ id, summary }) => [
    ["SELECT COUNT(*) AS n FROM tasks WHERE id = ? AND status = 'done' AND claimed_by IS NULL AND json_extract(result, '$.report.summary') = ?", id, summary],
    logged('assignment_reported', 'task_id', id),
  ],
  decision: ({ id }) => [
    ["SELECT COUNT(*) AS n FROM tasks WHERE id = ? AND status = 'done'", id],
    ["SELECT COUNT(*) AS n FROM tasks AS task JOIN events AS entry ON entry.world_id = task.world_id AND entry.round = task.round AND entry.kind = 'decision' WHERE task.id = ? AND json_extract(entry.data, '$.seat') = task.seat", id],
  ],
  lesson: ({ id, text }) => [
    ["SELECT COUNT(*) AS n FROM lessons WHERE id = ? AND status = 'approved'", id],
    ['SELECT COUNT(*) AS n FROM memory_versions WHERE instr(items, ?) > 0 AND id = (SELECT version_id FROM lessons WHERE id = ?)', text, id],
    logged('lesson_approved', 'lesson_id', id),
  ],
  resident: ({ id, persona }) => [
    logged('resident_changed', 'changed.persona', persona),
    // A later edit may have taken its place, but never an earlier one.
    ["SELECT COUNT(*) AS n FROM residents WHERE id = ? AND CAST(substr(persona, 3) AS INTEGER) >= ?", id, Number.parseInt(persona.slice(2), 10)],
  ],
  memory: ({ text }) => [
    ['SELECT COUNT(*) AS n FROM memory_versions WHERE instr(items, ?) > 0', text],
    ["SELECT COUNT(*) AS n FROM events JOIN memory_versions ON memory_versions.id = json_extract(events.data, '$.memory_version') WHERE world_id = '_aeon' AND kind = 'memory_edit' AND instr(items, ?) > 0", text],
  ],
  choice: ({ action }) => [['SELECT COUNT(*) AS n FROM life_actions WHERE action_id = ?', action], logged('life_prepared', 'action_id', action)],
  step: ({ action }) => [
    ['SELECT COUNT(*) AS n FROM life_actions WHERE action_id = ? AND committed_at IS NOT NULL', action], logged('life_committed', 'action_id', action),
  ],
};

export function howMuch(db, { kind, ...write }) {
  const found = PARTS[kind](write).map(([sql, ...values]) => db.prepare(sql).get(...values).n > 0);
  if (found.every(Boolean)) return 'whole';
  return found.some(Boolean) ? 'half' : 'none';
}

const PEOPLE = 6;
const ROUNDS = 1000;

// Everybody and everything the writers need, and nothing that slows them down.
async function setTheScene({ api }, number) {
  await api('POST', '/rules', { rate: { enabled: false } });
  const { residents } = await api('GET', '/residents/names');
  const ids = residents.filter(({ status }) => status === 'active').map(({ id }) => id).slice(0, PEOPLE);
  while (ids.length < PEOPLE) ids.push((await api('POST', '/residents', { name: `居民${number()}`, persona: '第 0 版' })).resident.id);
  await api('POST', '/life', { residents: ids, enabled: true, grant: 1000 });
  const { worlds } = await api('GET', '/worlds/names');
  let world = worlds.find(({ status }) => status === 'running')?.id;
  if (!world) {
    ({ world: { id: world } } = await api('POST', '/worlds', { name: `市集 ${number()}`, template: 'harbor', residents: ids, max_rounds: ROUNDS }));
    await api('POST', `/worlds/${world}/start`, {});
  }
  const key = async (scope) => (await api('POST', '/keys', { label: `第 ${number()} 個 AI`, scope })).secret;
  return { ids, world, key };
}

const identify = ({ resident_id, run_id, generation, revision }) => ({ resident_id, run_id, generation, base_revision: revision });

// number() never gives the same number twice, not even after AEON was started again.
// write(description, call) notes a write before it is sent, and again once it is confirmed.
// share: which part of the residents this admin edits, so that the later of two edits is always the one with the higher number.
export async function startWriters(aeon, { number, write, data, share: { index, of } = { index: 0, of: 1 } }) {
  const { api, agent } = aeon;
  const { ids, world, key } = await setTheScene(aeon, number);
  const own = ids.filter((_, place) => place % of === index);

  const player = async (secret) => {
    // Another player may have settled a previous decision by this writer.
    const { reflection } = await agent(secret, 'next', { reflection: true });
    if (reflection) {
      const task_id = reflection.packet.task.id;
      await agent(secret, 'lesson', { task_id, reflection: true, text: `心得 ${number()}：先看價錢再決定。` });
    }
    const packet = await agent(secret, 'next');
    if (!packet.task) return;
    const { id } = packet.task;
    const reflect = number() % 3 === 0;
    await write({ kind: 'decision', id }, () => agent(secret, 'act', { task_id: id, reflect, action: { kind: 'buy', quantity: 1 } }));
  };
  const worker = async (secret) => {
    const title = `交辦 ${number()}`;
    await write({ kind: 'task', title }, () => api('POST', '/tasks', { title, brief: '寫一句話。' }));
    const { task } = await agent(secret, 'next');
    if (!task) return;
    const summary = `報告 ${number()}`;
    await write({ kind: 'report', id: task.id, summary }, () => agent(secret, 'report', { task_id: task.id, report: { summary, content: '內容。'.repeat(400) } }));
  };
  const reviewer = async () => {
    const { lessons } = await api('GET', '/lessons?status=pending&limit=1');
    for (const { id, text } of lessons) await write({ kind: 'lesson', id, text }, () => api('POST', `/lessons/${id}/review`, { decision: 'approve' }));
  };
  const editor = async () => {
    const [id, persona] = [own[number() % own.length], `第 ${number()} 版`];
    await write({ kind: 'resident', id, persona }, () => api('PATCH', `/residents/${id}`, { persona }));
    const text = `記住 ${number()} 這個數字。`;
    // A full memory takes nothing more in, and is emptied like a person would do it.
    const { memory } = await api('GET', `/residents/${id}`);
    if (memory.items.length > 30) await api('POST', `/residents/${id}/memory/reset`, {});
    await write({ kind: 'memory', text }, () => api('POST', `/residents/${id}/memory/add`, { text }));
  };
  const companion = async (secret) => {
    const call = (operation, body) => agent(secret, `life_${operation}`, body);
    const packet = await call('next', { request_id: `r${number()}`, max_steps: 1 });
    if (!packet.resident_id) return;
    const action = `a${number()}`;
    // The step somebody else could not finish comes first.
    const pending = packet.pending?.action_id;
    const wanted = pending ? { action_id: pending, resume: true } : { action_id: action, kind: 'read', source: 'roster', intent: '什麼時候有人？', reason: '想先問清楚。' };
    const chosen = await write({ kind: 'choice', action: pending ?? action }, () => call('prepare', { ...identify(packet), ...wanted }));
    const receipt = await write({ kind: 'step', action: chosen.action_id }, () => call('commit', { ...identify(chosen), action_id: chosen.action_id, result: { open_question: `問題 ${number()}` } }));
    await call('yield', identify(receipt));
  };
  const keeper = async () => {
    await wait(300);
    const { copies } = await api('POST', '/aeon/copies', {});
    const lost = copies.filter(({ name }) => !existsSync(path.join(data, 'backups', name)));
    if (lost.length) throw new Error(`listed, but not there: ${lost[0].name}`);
  };

  const players = await Promise.all([1, 2, 3].map(() => key({ type: 'world', world_id: world })));
  const [reporter, visitor] = [await key({ type: 'assignment' }), await key({ type: 'life' })];
  return [...players.map((secret) => () => player(secret)), () => worker(reporter), () => companion(visitor), reviewer, editor, keeper];
}
