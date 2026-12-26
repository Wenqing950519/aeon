// 手動轉貼: carry a task to any chat AI and bring the answer back. The panel lives outside the live
// regions, so what the admin typed or pasted stays put while the page keeps refreshing.
import { button, copyField, notice, panel } from '../components.mjs';
import { readForm, textField } from '../forms.mjs';
import { toast } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  title: '手動轉貼',
  copyTitle: '複製任務', copy: '複製任務',
  carryTitle: '貼到任何一個聊天 AI，等它回答', carry: '不用設定，也不用登入紀元。',
  answer: '貼上 AI 的回答', answerHelp: '整段貼上就好，多餘的話不用刪。',
  source: '這是哪個 AI 回答的', sourcePlaceholder: '例如：手機上的聊天 AI',
  send: '交回',
  accepted: '收下了，已經記錄下來。',
  lesson: { waiting: 'AI 也寫了一條心得，等你審核。', flagged: 'AI 也寫了一條心得。它看起來可疑，所以留下來等你審核。', kept: 'AI 也寫了一條心得，已經自動寫進記憶。' },
  review: '審核心得', seeMemory: '看記憶',
};

const step = (number, ...content) => h('li', null, h('span.task-number.num', { 'aria-hidden': true }, number), h('div.task-step', null, content));

// What to say about the learning that came with an answer. Nothing when there was none.
function lessonNotice({ lesson, lesson_note: note }, residentId) {
  if (!lesson && !note) return null;
  if (!lesson) return notice({ text: note });
  const isWaiting = lesson.status === 'pending';
  const text = isWaiting ? TEXT.lesson[lesson.flagged ? 'flagged' : 'waiting'] : TEXT.lesson.kept;
  return notice({
    tone: isWaiting && lesson.flagged ? 'amber' : 'neutral',
    text: [text, note],
    action: isWaiting ? button(TEXT.review, { small: true, href: '#/lessons' }) : button(TEXT.seeMemory, { small: true, href: `#/residents/${residentId}` }),
  });
}

// Returns { node, learned, update }. learned stays after the panel is gone and tells about a lesson that came back.
// update({ open, prompt }) shows the panel only while the task waits, with the newest text to copy.
export function pastePanel(ctx, { id, resident_id: residentId }) {
  let copied = null;
  const learned = h('div', { 'aria-live': 'polite' });
  const source = h('div');
  const problem = h('p.field-error', { role: 'alert' });
  const send = button(TEXT.send, { variant: 'primary', type: 'submit' });
  const form = h('form.form.task-paste', null,
    textField({ name: 'text', label: TEXT.answer, help: TEXT.answerHelp, lines: 3 }),
    h('div.task-send', null, textField({ name: 'ai_label', label: TEXT.source, placeholder: TEXT.sourcePlaceholder, optional: true, max: 80 }), send),
    problem);

  async function submit(event) {
    event.preventDefault();
    send.disabled = true;
    fill(problem);
    try {
      const answer = await ctx.api.post(`/tasks/${id}/paste`, readForm(form));
      const { done, refused, message } = answer;
      form.elements.text.value = '';
      toast(done && !refused ? TEXT.accepted : message, { tone: refused && 'red' });
      fill(learned, lessonNotice(answer, residentId));
      await ctx.refresh();
    } catch (error) {
      if (!error.code) throw error;
      fill(problem, error.message);
    } finally {
      send.disabled = false;
    }
  }
  form.addEventListener('submit', submit);

  const node = panel({
    title: TEXT.title, scroll: true,
    body: h('ol.task-guide', null,
      step(1, h('h3', null, TEXT.copyTitle), source),
      step(2, h('h3', null, TEXT.carryTitle), h('p.quiet.small', null, TEXT.carry)),
      step(3, form)),
  });
  node.hidden = true;

  function update({ open, prompt }) {
    node.hidden = !open;
    if (!open || prompt === copied) return;
    copied = prompt;
    fill(source, copyField(prompt, { label: TEXT.copy }));
  }
  return { node, learned, update };
}
