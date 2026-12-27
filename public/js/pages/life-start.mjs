// 讓 AI 幫他選: one drawer with every way to get an AI to choose for a resident, the easiest one first.
import { isOwnComputer } from '../address.mjs';
import { button, copyField, emptyState, errorState, loading, notice } from '../components.mjs';
import { numberField, selectField } from '../forms.mjs';
import { lifeBrief } from '../life-brief.mjs';
import { createRegion } from '../live.mjs';
import { openDrawer, toast } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';
import { chatVisit } from './chat-visit.mjs';
import { LIMITED_AGAIN, stepsAfterStart } from './connect-words.mjs';
import { lifeMark, nextReason, stepsLeft } from './life-controls.mjs';
import { addResident } from './resident-form.mjs';

const TEXT = {
  one: '讓 AI 幫他選', some: '讓 AI 幫居民選',
  about: (name) => `AI 會看${name}的個性、記憶和街區的消息，替他決定接下來做什麼：讀一份資料、回想，或是休息。`,
  who: '幫誰選', waited: '最久沒輪到的排在最前面。',
  nobody: '還沒有居民。先加一位，只填名字也可以。', add: '加一位居民',
  paused: '紀元全部暫停中。恢復運作之後，才能讓 AI 幫居民選。',
  chat: '用聊天 AI 貼一次',
  chatText: '手機或網頁上的聊天 AI 都可以，不用設定。把一段話貼給它，再把回答貼回來，來回兩次。',
  chatResumed: '上次選到一半，會從那裡接著做。',
  chatGo: '開始',
  connect: '讓 AI 直接連進來選', connectText: '適合裝在電腦上、會執行指令的 AI 工具。設定一次，之後叫它一聲就會開始選，不用來回貼。', connectGo: '讓 AI 連進來',
  waiting: (label) => `「${label}」還沒接上`, waitingText: '你替它建立過連線，但是還沒有 AI 用它連進來。', waitingGo: '看怎麼接上',
  call: (label) => `請「${label}」來選`,
  callText: '它之前連上過。把下面這段話貼給它，它就會開始選：貼在同一個對話，或在同一個資料夾開新對話都可以。',
  comes: (label) => `「${label}」會自己來`,
  comesText: (every) => `它大約每${every === 1 ? '' : ` ${every} `}分鐘來看一次有沒有事做。`,
  times: '最多選幾次', timesHelp: '選一次算 1 步，選滿就停。', timesWrong: '請填 1 到 10000 之間的整數。',
  copy: '複製這段話', allow: '讓它來選',
  begin: (name, total) => `${name}還沒開始活動。按了之後，連上來的 AI 就可以替他選，一共 ${total} 步，用完就停。`,
  refill: (name, left, steps) => `${name}還有 ${left} 步。按了之後會補到 ${steps} 步。`,
  rouse: (name) => `${name}在休息。按了之後會叫醒他。`,
  already: (life) => `${life.name}${stepsLeft(life)}，${life.continuous ? '它會一直選下去。要停的話，到「活動設定」關掉。' : '用完就停。等它來就好。'}`,
};
const TIMES = 5;

const read = async (ctx, id) => {
  const { life, helpers } = await ctx.api.get(`/residents/${id}/life`, { query: { limit: 1 } });
  return { life, helpers };
};

// The drawer all of this happens in. Its parts are swapped in place, so the person stays where they are.
function openFrame(title) {
  const body = h('div.stack.life-choose', null, loading());
  const foot = h('div.row');
  const afterwards = [];
  const { node, close, lock } = openDrawer({ title, width: 560, body, foot, onClose: () => { for (const run of afterwards) run(); } });
  const footer = node.querySelector('.overlay-foot');
  footer.hidden = true;
  return {
    close, lock,
    isOpen: () => node.open,
    whenClosed: (run) => { afterwards.push(run); },
    show(content, buttons = []) {
      fill(body, content);
      fill(foot, buttons);
      footer.hidden = !buttons.length;
      node.querySelector('.overlay-body').scrollTop = 0;
    },
  };
}

// ---- The ways ----

const HELD_UP = ['busy', 'resting', 'paused'];
const standing = (life) => h('p.life-standing.small', null, lifeMark(life), h('span', null, nextReason(life)));

const way = (title, text, ...parts) => h('section.life-way', null, h('h3', null, title), h('p.soft', null, text), parts);

const isEndless = ({ enabled, continuous }) => enabled && continuous;

// What has to change before an AI can choose this many times, or null when nothing stands in its way. Nobody begins
// without a limit from here: whoever had none and was stopped gets these steps, and stops when they are used.
function opening(life, times) {
  const { name, enabled, status, continuous, remaining } = life;
  const total = isEndless(life) ? remaining : stepsAfterStart(life, times);
  const said = [
    status === 'resting' && TEXT.rouse(name),
    !enabled && TEXT.begin(name, total),
    !enabled && continuous && LIMITED_AGAIN,
    enabled && total > remaining && TEXT.refill(name, remaining, times),
  ].filter(Boolean).join('');
  return said ? { said, values: isEndless(life) ? { wake: true } : { steps: times } } : null;
}

// Nothing changes before the person takes the text away, and an AI that is with the resident is not disturbed.
async function allow(ctx, id, times) {
  const { life } = await read(ctx, id);
  const change = life.status !== 'busy' && opening(life, times);
  if (change) await ctx.api.post('/life', { residents: [id], ...change.values });
  await ctx.refresh();
}

// An AI that comes by itself only needs to be let in. Any other one is called with a text. held: the line that says why
// nobody can choose now, which is over as soon as an AI is let in.
function callWay(ctx, life, { label, state, every }, frame, held) {
  const { resident_id: id } = life;
  const comes = state === 'regular';
  // One that comes by itself uses up whatever steps there are, so a number only means something where there are none.
  const hasNumber = !comes || (!life.remaining && !isEndless(life));
  let now = life;
  const request = crypto.randomUUID();
  const times = numberField({ name: 'steps', label: TEXT.times, help: TEXT.timesHelp, value: TIMES, min: 1, max: 10000 });
  const input = times.querySelector('input');
  const text = h('div.stack');
  // Once the text is on its way, the line that said what would change shows the AI coming.
  const watch = createRegion({ load: () => read(ctx, id), draw: (data) => {
    now = data.life;
    return standing(now);
  } });
  const letIn = (steps, note) => () => allow(ctx, id, steps).then(() => {
    ctx.regions.add(watch);
    note.replaceWith(watch.node);
    if (held) held.remove();
    return watch.refresh();
  }).catch((error) => toast(error.message, { tone: 'red' }));
  function write() {
    const steps = hasNumber ? input.valueAsNumber : 1;
    if (hasNumber && !input.checkValidity()) return fill(text, h('p.field-error', { role: 'alert' }, TEXT.timesWrong));
    const change = opening(now, steps);
    const note = h('p.small.soft', null, change ? change.said : comes && TEXT.already(now));
    const brief = () => lifeBrief({ origin: location.origin, local: isOwnComputer(location.hostname), resident: id, steps, request });
    const go = comes ? change && button(TEXT.allow, { variant: 'primary', onclick: letIn(steps, note) }) : copyField(brief(), { label: TEXT.copy, variant: 'primary', onCopy: letIn(steps, note) });
    fill(text, go, note);
  }
  input.addEventListener('input', write);
  frame.whenClosed(() => ctx.regions.delete(watch));
  write();
  return way(comes ? TEXT.comes(label) : TEXT.call(label), comes ? TEXT.comesText(every) : TEXT.callText, hasNumber && times, text);
}

function connectWay(id, waiting) {
  if (waiting) return way(TEXT.waiting(waiting.label), TEXT.waitingText, button(TEXT.waitingGo, { href: `#/connect?open=${waiting.key_id}` }));
  return way(TEXT.connect, TEXT.connectText, button(TEXT.connectGo, { icon: 'connect', href: `#/connect?new=1&life=1&resident=${id}` }));
}

// The result belongs on the resident's own page, so the chat way always happens there.
function startChat(ctx, life, frame) {
  const { resident_id: id } = life;
  if (ctx.params.id === id) return chatVisit(ctx, { id, name: life.name }, frame);
  return ctx.go(`/residents/${id}`, { choose: 1 });
}

function drawWays(ctx, { life, helpers }, frame) {
  const [first] = helpers.named;
  const isKnown = first && first.state !== 'new';
  const held = HELD_UP.includes(life.status) && standing(life);
  const chat = way(TEXT.chat, [TEXT.chatText, life.pending_id && TEXT.chatResumed],
    button(TEXT.chatGo, { variant: !isKnown && 'primary', onclick: () => startChat(ctx, life, frame) }));
  // While an AI is with the resident, there is nobody to call.
  return [h('p', null, TEXT.about(life.name)), held, h('div.life-ways', null,
    isKnown && life.status !== 'busy' && callWay(ctx, life, first, frame, held), chat, !isKnown && connectWay(life.resident_id, first))];
}

// ---- Whom to choose for ----

const waitedLongest = (a, b) => HELD_UP.includes(a.status) - HELD_UP.includes(b.status) || a.demo - b.demo
  || (a.last_claim_at ?? '').localeCompare(b.last_claim_at ?? '') || a.completed - b.completed;

async function pickResident(ctx, frame, showWays) {
  const { residents } = await ctx.api.get('/life');
  if (!residents.length) {
    const add = () => { frame.close(); addResident(ctx); };
    return frame.show(emptyState({ text: TEXT.nobody, action: button(TEXT.add, { variant: 'primary', onclick: add }) }));
  }
  const inTurn = residents.toSorted(waitedLongest);
  const field = selectField({ name: 'resident', label: TEXT.who, help: inTurn.length > 1 && TEXT.waited, options: inTurn.map(({ resident_id: value, name }) => ({ value, label: name })) });
  const select = field.querySelector('select');
  const ways = h('div.stack');
  const change = () => showWays(select.value, (content) => fill(ways, content));
  select.addEventListener('change', change);
  frame.show([field, ways]);
  return change();
}

// id: the resident this is about, or nothing to let the person choose one. isChat: go on with a chat AI at once.
export async function startExploration(ctx, id, { isChat = false } = {}) {
  const frame = openFrame(id ? TEXT.one : TEXT.some);
  let turn = 0;
  async function showWays(resident, show) {
    const mine = turn += 1;
    show(loading());
    try {
      const data = await read(ctx, resident);
      if (mine === turn && frame.isOpen()) show(drawWays(ctx, data, frame));
    } catch (error) {
      if (mine === turn) show(errorState(error, () => showWays(resident, show)));
    }
  }
  async function begin() {
    if (ctx.overview?.aeon.paused) return frame.show(notice({ tone: 'amber', text: TEXT.paused }));
    if (!id) return pickResident(ctx, frame, showWays);
    if (isChat) return startChat(ctx, (await read(ctx, id)).life, frame);
    return showWays(id, frame.show);
  }
  try {
    await begin();
  } catch (error) {
    frame.show(errorState(error, () => { frame.close(); startExploration(ctx, id, { isChat }); }));
  }
}
