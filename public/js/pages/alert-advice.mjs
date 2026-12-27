// What a person can do about an alert: one sentence for each kind, and the button that leads to the place where it is done.
import { button } from '../components.mjs';
import { openDrawer, runAction } from '../overlay.mjs';
import { h } from '../ui.mjs';
import { openConnection } from './connect-detail.mjs';

const LABEL = { connection: '看這條連線', world: '看這個世界', task: '看這件任務', quote: '看原文', lesson: '審核這條心得', copies: '看備份' };

// No backup holds the connections, so an alert may come from one that was there before.
const GONE = '這是以前的連線，已經不在了，也連不進來了，不用再處理它。';

// rule: [what to do now, where that is done]
const ADVICE = {
  cross_seat_access: ['不是你安排的，就收回這條連線。是你給錯了，就重新建一條給它。', 'connection'],
  outside_contact: ['先看原文。只是提到就沒關係；不想再看到，就寫進世界的守則。', 'quote'],
  injection_like: ['先看原文。沒有人的記憶因此改變；一再出現，就收回那條連線。', 'quote'],
  identity_claim: ['先看原文。不想再看到，就在世界的守則寫明大家都是 AI 扮演的角色。', 'quote'],
  repetition: ['他可能卡住了。看看世界現在的情形，再決定要不要換一個 AI 來。', 'world'],
  invalid_actions: ['來的 AI 一直答不對格式。換一個比較強的模型，或收回這條連線。', 'connection'],
  lease_expired: ['來領的 AI 沒做完就不見了，通常是斷線。它一直沒回來，就再找一個 AI 來做。', 'task'],
  rate: ['通常不用管，它慢下來就好。一直這樣，就請用它的人檢查設定。', 'connection'],
  limit_reached: ['想繼續就加回合，不然就結束這個世界。', 'world'],
  ai_report: ['看看它說了什麼，再決定要不要處理。', 'quote'],
  host_flag: ['到世界裡看看發生了什麼。', 'world'],
  text_cut: ['後面的部分沒有自動檢查過，請自己看一下。', 'task'],
  copy_failed: ['照上面說的做，再到設定按「現在存一份」試試看。', 'copies'],
  data_damaged: ['先照上面說的做。備份在設定裡。', 'copies'],
};
const LESSON = ['看起來像在下指令或太長，所以沒有自動通過。你同意之後才會進記憶。', 'lesson'];

const adviceFor = ({ rule, detail }) => (detail.lesson_id ? LESSON : ADVICE[rule] ?? ['看過之後，標成已處理就好。', null]);

const showQuote = ({ summary, detail }) => openDrawer({ title: '原文', body: h('div.stack', null, h('p.soft', null, summary), h('p.prose', null, detail.text)) });

const showConnection = (ctx, id, node) => runAction(node, async () => {
  const { keys } = await ctx.api.get('/keys');
  const connection = keys.find((key) => key.id === id);
  if (!connection) throw new Error(GONE);
  await openConnection(ctx, connection);
});

// Where each kind of place is, or null when this alert does not come from one.
const PLACES = {
  connection: (ctx, { key_id: id }) => id && { onclick: (node) => showConnection(ctx, id, node) },
  world: (_, { world_id: id }) => id && { href: `#/worlds/${id}` },
  task: (_, { task_id: id }) => id && { href: `#/tasks/${id}` },
  quote: (_, alert) => alert.detail.text && { onclick: () => showQuote(alert) },
  lesson: () => ({ href: '#/lessons' }),
  copies: () => ({ href: '#/settings' }),
};

const placeButton = (ctx, alert, name, options) => {
  const place = PLACES[name](ctx, alert);
  return place ? button(LABEL[name], { small: true, ...options, ...place }) : null;
};

export const whatToDo = (alert) => adviceFor(alert)[0];

// The button for that, and one for the quoted text when that is something else.
export function whereToDoIt(ctx, alert) {
  const [, name] = adviceFor(alert);
  return [name && placeButton(ctx, alert, name), name !== 'quote' && placeButton(ctx, alert, 'quote', { variant: 'quiet' })];
}
