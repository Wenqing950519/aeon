// 用聊天 AI 貼一次: copy a text, carry it to any chat AI, bring the answer back. The three steps live outside the live
// regions, so what was pasted stays put while the page keeps refreshing.
import { button, copyField, notice } from '../components.mjs';
import { sendWith, textField } from '../forms.mjs';
import { fill, h } from '../ui.mjs';
import { copiedFor, forgetCopy, rememberCopy } from './last-copy.mjs';

const TEXT = {
  copy: '複製任務',
  carryTitle: '貼到任何一個聊天 AI，等它回答', carry: '不用設定，也不用登入紀元。',
  answer: '貼上 AI 的回答', answerHelp: '整段貼上就好，多餘的話不用刪。',
  source: '這是哪個 AI 回答的', sourcePlaceholder: '例如：手機上的聊天 AI',
  send: '交回',
  draftChanged: '送出後文字有改動。請核對目前的內容，再交回。',
  lesson: { waiting: 'AI 也寫了一條心得，等你審核。', flagged: 'AI 也寫了一條心得。它看起來可疑，所以留下來等你審核。', kept: 'AI 也寫了一條心得，已經自動寫進記憶。' },
  review: '審核心得', seeMemory: '看記憶',
  from: { now: '照上面這段文字寫的，交回', before: '照任務剛開出時的內容寫的，交回' },
};

const step = (number, ...content) => h('li', null, h('span.task-number.num', { 'aria-hidden': true }, number), h('div.task-step', null, content));

// What to say about the learning that came with an answer. Nothing when there was none, or when it was turned down since.
export function lessonNotice({ lesson, lesson_note: note }, residentId) {
  if (lesson?.status === 'rejected' || (!lesson && !note)) return null;
  if (!lesson) return notice({ text: note });
  const isWaiting = lesson.status === 'pending';
  const text = isWaiting ? TEXT.lesson[lesson.flagged ? 'flagged' : 'waiting'] : TEXT.lesson.kept;
  return notice({
    tone: isWaiting && lesson.flagged ? 'amber' : 'neutral',
    text: [text, note],
    action: isWaiting ? button(TEXT.review, { small: true, href: '#/lessons' }) : button(TEXT.seeMemory, { small: true, href: `#/residents/${residentId}` }),
  });
}

// One way out of a refusal. `about` shows what the person would hand in, so that two of them can be compared.
const choice = ({ label, about }, press) => (about ? h('section.paste-version', null, about, button(label, { small: true, onclick: press })) : button(label, { small: true, onclick: press }));

// deliver({ text, ai_label }, { basis, more }) hands the answer in; its own words are shown when it is refused. `basis` is
// null when nobody knows which text was copied, and `more` holds what the person said about it after a refusal.
// offers(error) lists what they can say then: [{ label, more, about }]. `id` is the task the answer is for.
// Returns { node, show }. show(prompt, basis) puts in the newest text, and what it was made from.
export function pasteSteps({ id, deliver, offers = () => [], isReport = false, onDraft = () => {} }) {
  let shown = null;
  let current = null;
  // The answer on its way: { text, basis, more }. If the reply gets lost, or the person had to say something about it
  // first, the same text goes out again for the same step, not for the next one.
  let sent = null;
  const source = h('div');
  const problem = h('p.field-error', { role: 'alert' });
  const choices = h('div.paste-choices');
  const send = button(TEXT.send, { variant: 'primary', type: 'submit' });
  const form = h('form.form.task-paste', null,
    textField({ name: 'text', label: TEXT.answer, help: TEXT.answerHelp, lines: 3 }),
    h('div.task-send', null, textField({ name: 'ai_label', label: TEXT.source, placeholder: TEXT.sourcePlaceholder, optional: true, max: 80 }), send),
    problem, choices);
  const draft = form.elements.text;

  // The answer belongs to the text that was copied, however much changed while the AI was thinking.
  async function work(values) {
    if (isReport) values.text = draft.value;
    if (sent?.text !== values.text) sent = { text: values.text, basis: copiedFor(id), more: {} };
    const submitted = sent;
    fill(choices);
    await deliver(values, submitted);
    sent = null;
    forgetCopy(id);
    if (!isReport || draft.value === submitted.text) draft.value = '';
    onDraft();
    send.disabled = false;
  }

  // What the page shows now counts only when the person says so.
  function say(more) {
    const { written_from: from } = more;
    sent = { ...sent, more: { ...sent.more, ...more }, ...(from && { basis: from === 'now' ? current : null }) };
    form.requestSubmit();
  }

  function onProblem(error) {
    if (isReport && sent && sent.text !== draft.value) {
      fill(problem, TEXT.draftChanged);
      return;
    }
    const ways = error.code === 'which_copy' ? error.ways.map((from) => ({ label: TEXT.from[from], more: { written_from: from } })) : offers(error);
    fill(choices, ways.map((way) => choice(way, () => say(way.more))));
  }
  sendWith(form, { problem, button: send, work, onProblem });
  draft.addEventListener('input', () => { fill(problem); fill(choices); onDraft(); });

  function show(prompt, basis) {
    current = basis;
    if (prompt === shown) return;
    shown = prompt;
    fill(source, copyField(prompt, { label: TEXT.copy, onCopy: () => rememberCopy(id, basis) }));
  }
  const node = h('ol.task-guide', null,
    step(1, h('h3', null, TEXT.copy), source),
    step(2, h('h3', null, TEXT.carryTitle), h('p.quiet.small', null, TEXT.carry)),
    step(3, form));
  return { node, show, hasDraft: () => Boolean(draft.value) };
}
