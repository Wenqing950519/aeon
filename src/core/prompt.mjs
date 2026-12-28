// Turns one task into a text that a person can carry to any chat AI. No connection, tool or account of any kind is
// assumed. The way back is in paste.mjs.
import { AeonError, mustFind } from './errors.mjs';
import { basisNow, buildPacket } from './packet.mjs';
import { COPY_CODE, DATA_NOTE, JSON_ONLY, ONE_SELF, STEP_BY_STEP, block, describeAction, describePast, describeWorld, describeYou, inline, section } from './prompt-parts.mjs';
import { decisionsOf, namesOf } from './seats.mjs';
import { textCode } from './text-code.mjs';
import { templateById } from '../templates/index.mjs';

// Only for tasks that belong to a resident: a host has nobody to learn for. Step by step, there is something to look back
// on only at the end.
const LESSON_INVITE = '如果這次有學到值得你以後記住的事，可以在同一個 JSON 物件裡多加一項 `lesson`，用一句話寫下來。沒有就不用寫。';
const LESSON_AT_END = '寫到最後一步「結束」時，如果學到值得你以後記住的事，可以在同一個 JSON 物件裡多加一項 `lesson`，用一句話寫下來。還沒做完就不要寫。';

// The invitation is only a hint. Other tasks can change before a person pastes the answer.
function canAttachLesson(world, completesRound) {
  const { meta } = templateById(world.template);
  return meta.mode === 'episode' || (completesRound && world.mode === 'auto' && !meta.hosted);
}

const RULING_FIELDS = [
  '- `public`：大家都看得到的結果，一定要寫',
  '- `private`：只給某位居民知道的事，用居民代號當名稱，可以不寫',
  '- `notes`：更新後的完整世界筆記，大家都看得到，可以不寫',
  '- `flags`：想提醒管理員的事，寫成清單，可以不寫',
].join('\n');

const howToAnswer = ({ you, actions }, { stepsExample }, code, invite) => [
  ...(stepsExample
    ? [`決定你接下來要做什麼。${JSON_ONLY}`, STEP_BY_STEP, `回答的樣子，${COPY_CODE}`, block({ for: code, steps: stepsExample })]
    : [`決定你這一次的動作。${JSON_ONLY}`, `動作前面再加一項 \`for\`，例如 ${inline({ for: code, ...actions[0].example })}。${COPY_CODE}`]),
  ...(!invite || you.learning === false ? [] : [stepsExample ? LESSON_AT_END : '只寫已經看見的事，別推測這回合的結果。' + LESSON_INVITE]),
].join('\n\n');

const TELL = {
  turn: (packet, { template, state, names, invite }, code) => [
    section('你現在看到的情況', [DATA_NOTE, ...template.tell(state, packet.you.seat, names)].join('\n\n')),
    ...describePast(packet.history, template),
    section('你可以做的動作', [
      template.stepsExample ? '「回答的樣子」是每一種動作的格式，內容請換成你自己的決定。' : '從下面挑一個。「回答的樣子」是格式，內容請換成你自己的決定。',
      ...packet.actions.map((action) => describeAction(action, template.wordsFor?.(state) ?? template.words)),
    ].join('\n\n')),
    section('怎麼回答', howToAnswer(packet, template, code, invite)),
  ],
  host: (packet, { template, state, names, decisions }, code) => [
    section('你的工作', '你是這個世界的主持人。大家已經說出想做的事，請你決定這一回合實際發生了什麼。要公平、合理，而且符合情境設定。'),
    section('目前的情況與每個人的想法', [DATA_NOTE, ...template.tellHost(state, decisions, names)].join('\n\n')),
    section('怎麼回答', [JSON_ONLY, RULING_FIELDS, `回答的樣子，${COPY_CODE}`, block({ for: code, ...template.rulingExample })].join('\n\n')),
  ],
  assignment: (packet, scene, code) => [
    section('任務說明', packet.brief),
    section('要交回什麼', packet.deliverable),
    section('怎麼回答', [
      `${JSON_ONLY} \`summary\` 是一段白話摘要，\`content\` 是完整內容。任務要求整理記憶時，再加上 \`memory_items\`，寫成 [{ "text": "…", "kind": "lesson", "importance": 5 }] 這樣的完整新清單。`,
      `回答的樣子，${COPY_CODE}`, block({ for: code, summary: '用兩三句話說完結論。', content: '完整的報告內容。' }),
      ...(packet.you && packet.you.learning !== false ? [LESSON_INVITE] : []),
      '如果沒辦法用這個格式，直接用一般文字寫報告也可以，第一段請寫摘要。',
    ].join('\n\n')),
  ],
};

// What the Chinese texts are written from: the template, its state and everyone's name.
async function readScene(store, task) {
  if (!task.world_id) return {};
  const world = await store.get('worlds', { id: task.world_id });
  const template = templateById(world.template);
  const decisions = await decisionsOf(store, world);
  const invite = canAttachLesson(world, template.awake(world.state).length === Object.keys(decisions).length + 1);
  return { template, state: world.state, names: await namesOf(store, world.id), decisions, invite };
}

function renderPrompt(task, packet, scene, code) {
  return [
    `# 任務：${task.title}`,
    `${packet.you ? ONE_SELF : '請完成下面這件任務。'}需要的資料都在這裡，不必使用任何工具。`,
    ...(packet.world ? [describeWorld(packet.world)] : []),
    ...(packet.you ? describeYou(packet.you) : []),
    ...TELL[task.kind](packet, scene, code),
  ].join('\n\n');
}

export async function taskPrompt(ctx, id) {
  const task = mustFind(await ctx.store.get('tasks', { id }), 'task');
  if (!['open', 'claimed'].includes(task.status)) throw new AeonError('task_closed');
  const basis = await basisNow(ctx.store, task);
  const packet = await buildPacket(ctx.store, task, { basis });
  const prompt = renderPrompt(task, packet, await readScene(ctx.store, task), textCode(task, packet, basis));
  // The step and the two versions come back with the answer: they tell what the copied text was made from.
  return { task_id: id, kind: task.kind, title: task.title, step: packet.next_step ?? null, ...basis, prompt };
}
