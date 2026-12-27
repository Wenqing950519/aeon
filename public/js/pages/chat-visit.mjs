// 用聊天 AI 貼一次: one choice of a resident, carried to any chat AI and back. The server writes the texts, keeps the
// place and judges every answer (src/core/life-paste.mjs). This page shows where things stand and what to do now.
import { button, copyField, errorState, facts, loading, notice } from '../components.mjs';
import { textField } from '../forms.mjs';
import { runAction, toast } from '../overlay.mjs';
import { spaceId } from '../space.mjs';
import { fill, formatDate, h } from '../ui.mjs';

const TEXT = {
  progress: '進行到哪裡', parts: ['選一件事', '回顧'], done: '，完成',
  choose: (name, step) => `${name}的第 ${step} 步`,
  copy: '複製這段話',
  carry: '貼到你常用的聊天 AI，等它回答',
  privacy: (name) => `手機或網頁上的都可以。裡面有${name}的個性、記憶和最近的經歷，請貼給你信任的 AI。`,
  carryOn: '貼到剛才那個聊天 AI，等它回答',
  answer: '把它的回答整段貼回來', answerHelp: '多餘的話不用刪。',
  blank: '先把 AI 的回答貼在這裡。',
  next: '下一步', again: '重新開始',
  chosen: (title) => `選好了：${title}`,
  resumed: '上次選到這裡，還沒回顧。接著做就好。',
  why: '再貼一次，讓 AI 看過結果，替他留下還想弄清楚的問題，或值得記住的事。不想的話，可以直接存。',
  whyThought: '再貼一次，讓 AI 替他寫下想清楚了什麼。不想的話，可以直接存。',
  keep: '存起來', skip: '不回顧，直接存',
  saved: '存好了', more: '再走一步', wake: '叫醒他，再走一步', close: '完成',
  facts: {
    title: '選了', intent: '想做什麼', reason: '為什麼', seen: '看到什麼', question: '還想弄清楚', goal: '目標', lesson: '心得', board: '留言板', rest: '休息到',
  },
  goal: { complete: '達成了', drop: '放下了' },
  lesson: { pending: '寫了一條，等你審核。', approved: '寫了一條，已經記住了。' }, review: '去審核',
  shared: '分享給其他居民了',
  busy: (name) => `有 AI 正在陪${name}`,
  busyText: (client, until) => `${client ? `「${client}」` : '它'}最晚待到 ${until}。可以等它做完再來，或現在請它停下來。它選好的事會留著，由你接著做。`,
  wait: '等它做完', stop: '請它停下來，換我選',
  resting: (name) => `${name}在休息`,
  restingText: (until) => `他自己說要休息到 ${until}。可以讓他休息，也可以現在叫醒他。`,
  letRest: '讓他休息', wakeNow: '叫醒他，現在選',
  stuck: '上一步還沒做完',
  stuckText: '上次的 AI 要讀一個公開網頁，用貼的做不到。可以等那個 AI 回來做完，也可以放下這一步：它會記成沒有得到結果，用掉的步數不會還回來。',
  letBe: '先留著', giveUp: '放下這一步，重新選', gaveUp: '放下了上一步。',
  kept: '選好的事會留著，下次從這裡接著做。',
};
// The answer cannot be used any more, but there is a newer place to go on from.
const MOVED_ON = ['life_stale', 'answer_too_late', 'post_gone'];
// Closing the page here leaves the place to others.
const HELD = ['choose', 'review', 'stuck'];

const heading = (text) => h('h3', { tabindex: -1 }, text);

function progress(stage) {
  const now = { choose: 0, review: 1, saved: 2 }[stage];
  if (now === undefined) return null;
  return h('ol.life-progress', { 'aria-label': TEXT.progress }, TEXT.parts.map((part, index) => h(`li${index < now ? '.is-done' : ''}`,
    { 'aria-current': index === now && 'step' }, part, index < now && h('span.sr-only', null, TEXT.done))));
}

const goalText = ({ action, text }) => TEXT.goal[action] ?? text;

function outcome(id, { chosen, seen, open_question: question, goal, lesson, published, wake_at: until }) {
  const { facts: label } = TEXT;
  return facts([
    chosen.intent && [label.intent, chosen.intent], [label.reason, chosen.reason], seen && [label.seen, seen],
    question && [label.question, question], goal && [label.goal, goalText(goal)],
    lesson && [label.lesson, [TEXT.lesson[lesson.status], lesson.status === 'pending' && h('a.link', { href: `#/residents/${id}?tab=lessons` }, TEXT.review)]],
    published && [label.board, TEXT.shared], until && [label.rest, formatDate(until)],
  ]);
}

// The three things a person does: copy, carry, paste. One button at a time is the one to press.
// report(refusal) says what was wrong and keeps the text that was pasted.
function carry(prompt, { where, privacy, action, onSend, onAgain }) {
  const copied = copyField(prompt, { label: TEXT.copy, variant: 'primary' });
  const field = textField({ name: 'answer', label: TEXT.answer, help: TEXT.answerHelp, lines: 4 });
  const input = field.querySelector('textarea');
  const problem = h('div.stack-tight', { role: 'alert' });
  const send = button(action, { onclick: submit });
  function clear() {
    fill(problem);
    input.removeAttribute('aria-invalid');
  }
  function report({ code, message }) {
    fill(problem, h('p.field-error', null, message), MOVED_ON.includes(code) && h('div', null, button(TEXT.again, { small: true, onclick: onAgain })));
    input.setAttribute('aria-invalid', 'true');
    input.focus();
  }
  async function submit() {
    clear();
    const refused = input.value.trim() ? await onSend(send, { text: input.value }) : { message: TEXT.blank };
    if (refused) report(refused);
  }
  input.addEventListener('input', () => {
    clear();
    const isPasted = Boolean(input.value.trim());
    send.classList.toggle('btn-primary', isPasted);
    copied.querySelector('.btn').classList.toggle('btn-primary', !isPasted);
  });
  const node = h('ol.life-guide', null, h('li', null, copied),
    h('li', null, h('p', null, where), privacy && h('p.small.soft', null, privacy)), h('li', null, field, problem));
  return { node, send, report };
}

export function chatVisit(ctx, { id, name }, frame) {
  const path = `/residents/${id}/life`;
  let shown = {};
  let isFirst = true;

  // Resolves to the refusal, or to nothing when it went well.
  async function send(node, values) {
    node.disabled = true;
    try {
      return show(await ctx.api.post(`${path}/paste`, { revision: shown.revision, ...values }));
    } catch (error) {
      if (!error.code) throw error;
      return error;
    } finally {
      node.disabled = false;
    }
  }

  async function ask(more) {
    frame.show(loading());
    try {
      show(await ctx.api.post(`${path}/prompt`, more));
    } catch (error) {
      frame.show(errorState(error, () => ask(more)));
      if (!error.code) throw error;
    }
  }

  const leaveIt = (label) => button(label, { onclick: frame.close });
  const again = () => ask();
  const views = {
    choose({ step, prompt }) {
      const { node, send: next } = carry(prompt, { where: TEXT.carry, privacy: TEXT.privacy(name), action: TEXT.next, onSend: send, onAgain: again });
      return { title: TEXT.choose(name, step), body: node, foot: [next] };
    },
    review(state) {
      const { node, send: keep, report } = carry(state.prompt, { where: TEXT.carryOn, action: TEXT.keep, onSend: send, onAgain: again });
      const skip = button(TEXT.skip, { onclick: async (pressed) => {
        const refused = await send(pressed, { skip: true });
        if (refused) report(refused);
      } });
      const body = [isFirst && notice({ text: TEXT.resumed }), outcome(id, state), h('p', null, state.seen ? TEXT.why : TEXT.whyThought), node];
      return { title: TEXT.chosen(state.chosen.title), body, foot: [skip, keep] };
    },
    saved(state) {
      const more = button(state.wake_at ? TEXT.wake : TEXT.more, { variant: 'primary', onclick: () => ask({ wake: Boolean(state.wake_at) }) });
      return { title: TEXT.saved, body: [h('p.strong', null, state.chosen.title), outcome(id, state)], foot: [leaveIt(TEXT.close), more] };
    },
    busy({ client, until }) {
      const stop = (node) => runAction(node, async () => {
        await ctx.api.post('/life', { residents: [id] });
        await ask();
      });
      return { title: TEXT.busy(name), body: h('p', null, TEXT.busyText(client, formatDate(until))), foot: [leaveIt(TEXT.wait), button(TEXT.stop, { onclick: stop })] };
    },
    resting({ until }) {
      return { title: TEXT.resting(name), body: h('p', null, TEXT.restingText(formatDate(until))),
        foot: [leaveIt(TEXT.letRest), button(TEXT.wakeNow, { variant: 'primary', onclick: () => ask({ wake: true }) })] };
    },
    stuck() {
      const giveUp = async (node) => {
        const refused = await send(node, { give_up: true });
        toast(refused?.message ?? TEXT.gaveUp, { tone: refused && 'red' });
        await ask();
      };
      return { title: TEXT.stuck, body: h('p', null, TEXT.stuckText), foot: [leaveIt(TEXT.letBe), button(TEXT.giveUp, { variant: 'primary', onclick: giveUp })] };
    },
  };

  function show(state) {
    if (!frame.isOpen()) return;
    const { title, body, foot } = views[state.stage](state);
    shown = state;
    isFirst = false;
    // A phone may drop the page while the person is in another app. The address brings them back to where they were.
    ctx.setQuery({ choose: HELD.includes(state.stage) ? 1 : null });
    const top = heading(title);
    frame.show([progress(state.stage), top, body], foot);
    top.focus();
    ctx.refresh();
  }

  // Whoever closes the browser instead of the page leaves the place to others too.
  const leaving = () => {
    if (!HELD.includes(shown.stage)) return;
    fetch(`/api${path}/leave`, { method: 'POST', keepalive: true, headers: { 'content-type': 'application/json', 'x-aeon': '1', 'x-aeon-space': spaceId }, body: '{}' });
  };
  addEventListener('pagehide', leaving);
  frame.lock();
  frame.whenClosed(async () => {
    removeEventListener('pagehide', leaving);
    if (!ctx.signal.aborted) ctx.setQuery({ choose: null });
    if (!HELD.includes(shown.stage)) return;
    if (shown.stage === 'review') toast(TEXT.kept);
    await ctx.api.post(`${path}/leave`);
    await ctx.refresh();
  });
  return ask();
}
