// Everybody a round still waits for, in one text: a person carries it to a chat AI once instead of once per resident.
// What all of them can see is told once. What only one of them knows stands in that one's own part.
import { mustFind } from './errors.mjs';
import { batchPackets } from './packet.mjs';
import { COPY_CODE, DATA_NOTE, JSON_ONLY, STEP_BY_STEP, describeAction, describePast, describeWorld, describeYou, inline, section } from './prompt-parts.mjs';
import { canAttachLesson, renderPrompt, taskPrompt } from './prompt.mjs';
import { textCode } from './text-code.mjs';
import { previewCommand } from './tx.mjs';
import { templateById } from '../templates/index.mjs';
import { compareSeats } from '../templates/shape.mjs';

const MOST_TOGETHER = 12;
const MOST_TEXT = 24_000; // Characters about the residents. More than that, and many chat AIs lose the thread.

const LESSONS_INVITE = '只寫已經看見的事，別推測這回合的結果。如果哪一位這次有學到值得以後記住的事，可以在他那一項裡多加 `lesson`，用一句話寫下來。沒有就不用寫。';
const LESSONS_AT_END = '哪一位寫到最後一步「結束」，而且學到值得以後記住的事，可以在他那一項裡多加 `lesson`，用一句話寫下來。還沒做完就不要寫。';

async function readPart(batch, world, task) {
  const basis = await batch.basis(task);
  const packet = batch.packet(task);
  const { you, actions, history, next_step: step = null } = packet;
  const lines = templateById(world.template).tell(world.state, task.seat, batch.names);
  return { task, packet, you, actions, history, lines, code: textCode(task, packet, basis), copied: { step, ...basis }, length: JSON.stringify([you, history, lines]).length };
}

// As many as fit into one text, and at least one.
function fitting(parts) {
  // A single chat must not be given another seat's assigned reading or ledger.
  if (parts.some(({ you }) => you.experience)) return parts.slice(0, 1);
  let length = 0;
  const end = parts.findIndex((part) => (length += part.length) > MOST_TEXT);
  return end === -1 ? parts : parts.slice(0, Math.max(1, end));
}

// Not everybody can do everything: only somebody who keeps an object can hand it over.
function tellMissing({ actions }, all, words) {
  const own = actions.map(({ kind }) => kind);
  const missing = all.filter(({ kind }) => !own.includes(kind));
  return missing.length ? [`你這次不能選的動作：${missing.map(({ kind }) => words[kind].name).join('、')}。`] : [];
}

function tellPart({ you, history, ...part }, { index, shared, all, template }) {
  const own = part.lines.filter((line) => !shared.includes(line));
  return [
    `# 第 ${index + 1} 位：${you.name}（代號 \`${you.seat}\`）`,
    ...describeYou(you),
    section('你現在看到的情況', [...own, ...tellMissing(part, all, template.words)].join('\n\n') || '就是「這幾位都知道的事」那一段，沒有別的。'),
    ...describePast(history, template),
  ].join('\n\n');
}

function tellAll(world, parts, complete) {
  const template = templateById(world.template);
  const invite = canAttachLesson(world, complete) && parts.every(({ you }) => you.learning !== false);
  const shared = parts[0].lines.filter((line) => parts.every(({ lines }) => lines.includes(line)));
  const all = [...new Map(parts.flatMap(({ actions }) => actions).map((action) => [action.kind, action])).values()];
  const example = `{${parts.map(({ you, code }) => `"${you.seat}":{"for":"${code}",${template.stepsExample ? '"steps":[…]' : '…'}}`).join(',')}}`;
  return [
    `# 任務：替 ${parts.length} 位居民決定第 ${world.round} 回合`,
    `下面有 ${parts.length} 位居民，請分別扮演他們，替每一位做決定。需要的資料都在這裡，不必使用任何工具。`,
    '一次只當一位。每一段裡的「你」就是那一位居民：替他決定的時候，只能用「這幾位都知道的事」和他自己那一段寫的事。別人那一段才有的事，他不知道。',
    describeWorld(world),
    section('這幾位都知道的事', [DATA_NOTE, ...shared].join('\n\n')),
    section('可以做的動作', ['「回答的樣子」是每一種動作的格式，內容請換成那位居民自己的決定。', ...all.map((action) => describeAction(action, template.wordsFor?.(world.state) ?? template.words))].join('\n\n')),
    ...parts.map((part, index) => tellPart(part, { index, shared, all, template })),
    ['# 怎麼回答', JSON_ONLY, ...(template.stepsExample ? [STEP_BY_STEP, `每個動作的樣子：${inline(template.stepsExample)}`] : ['每位居民選一個動作。']),
      `每位居民寫成一項，用代號當名稱，${parts.length} 位都要有。每一位的 ${COPY_CODE}\n\n\`${example}\``,
      ...(invite ? [template.stepsExample ? LESSONS_AT_END : LESSONS_INVITE] : [])].join('\n\n'),
  ].join('\n\n');
}

const personIn = ({ task, you, copied }) => ({ task_id: task.id, seat: task.seat, resident_id: task.resident_id, name: you.name, ...copied });

// { round, kind, people, left, held, prompt }. people: whose answers the text asks for, each with what it was made from.
// left: how many wait beyond this text, held: how many an AI is working on. `prompt` is null when nobody waits.
export async function roundPrompt(ctx, id) {
  const { store } = ctx;
  const world = mustFind(await store.get('worlds', { id }), 'world');
  const inRound = { world_id: id, round: world.round };
  const [waiting, held] = await Promise.all([
    store.list('tasks', { where: { ...inRound, status: 'open' } }),
    store.count('tasks', { ...inRound, status: 'claimed' }),
  ]);
  const place = { world_id: id, round: world.round, held };
  const host = waiting.find(({ kind }) => kind === 'host');
  if (host) return { ...place, kind: 'host', people: [{ task_id: host.id, seat: null, resident_id: null, name: null, step: null }], left: 0, prompt: (await taskPrompt(ctx, host.id)).prompt };
  if (!waiting.length) return { ...place, kind: 'turn', people: [], left: 0, prompt: null };

  const template = templateById(world.template);
  const limit = template.meta.individual ? 1 : MOST_TOGETHER;
  const first = waiting.sort((a, b) => compareSeats(a.seat, b.seat)).slice(0, limit);
  const batch = await previewCommand(ctx, (tx) => batchPackets(tx, world, first));
  const parts = fitting(await Promise.all(first.map((task) => readPart(batch, world, task))));
  const complete = !held && parts.length === waiting.length;
  const { task, packet, code } = parts[0];
  const prompt = parts.length > 1 ? tellAll(world, parts, complete)
    : renderPrompt(task, packet, { template, state: world.state, names: batch.names, invite: canAttachLesson(world, complete) }, code);
  return { ...place, kind: 'turn', people: parts.map(personIn), left: waiting.length - parts.length, prompt };
}
