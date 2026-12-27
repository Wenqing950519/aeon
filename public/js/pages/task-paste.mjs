// One task and a chat AI: the three steps, and what became of the answer that was carried back.
import { mark, panel } from '../components.mjs';
import { toast } from '../overlay.mjs';
import { fill, formatNumber, h } from '../ui.mjs';
import { lessonNotice, pasteSteps } from './paste-steps.mjs';

const TEXT = {
  title: '用聊天 AI 貼一次',
  again: '再貼一次就能接著做：上面的文字已經換成下一段了。',
  asIs: '照原文整段交回',
  part: { all: '整段文字', answer: '裡面那份回答' },
  length: { all: (count) => `報告就是全部 ${count} 個字`, answer: (count) => (count === '0' ? '只有摘要，沒有報告內容' : `報告有 ${count} 個字`) },
  summary: '摘要：',
  hand: { all: '交回整段', answer: '只交回這一份' },
};

const lookAt = (part, { summary, content, length }) => [
  h('h4', null, TEXT.part[part]),
  h('p.small.soft', null, TEXT.length[part](formatNumber(length))),
  h('p', null, TEXT.summary, h('strong', null, summary)),
  content && content !== summary && h('p.quiet.small', null, content),
];

// Refusals that leave a choice: a report may be ordinary writing, so its whole text can always be handed in.
function offers({ code, parts }) {
  if (code === 'which_part') return ['all', 'answer'].map((part) => ({ label: TEXT.hand[part], more: { take: part }, about: lookAt(part, parts[part]) }));
  return ['many_answers', 'answer_unreadable'].includes(code) ? [{ label: TEXT.asIs, more: { take: 'all' } }] : [];
}

const taken = { mark: 'done', tone: 'done' };
const refused = { mark: 'attention', tone: 'amber' };

// The steps one answer brought, and what the shop said to the last of them.
const stepMarks = (steps, isRefused) => h('ul.paste-steps', null, steps.map(({ text }, index) => h('li', null,
  mark({ ...(isRefused && index === steps.length - 1 ? refused : taken), label: text }))));

const cameBack = ({ steps, refused: isRefused, replayed, message, done }) => steps && h('div.paste-came', null,
  stepMarks(steps, isRefused), h('p.small', null, done || isRefused || replayed ? message : TEXT.again));

// Returns { node, learned, update }. learned stays after the panel is gone and tells what became of the last answer.
// update({ open, prompt, step, memory_version, profile_version }) shows the panel only while the task waits, with the
// newest text to copy.
export function pastePanel(ctx, { id, kind, resident_id: residentId }) {
  const learned = h('div', { 'aria-live': 'polite' });
  async function deliver(values, { basis, more }) {
    const answer = await ctx.api.post(`/tasks/${id}/paste`, { ...values, ...basis, ...more });
    toast(answer.message, { tone: answer.refused && 'red' });
    fill(learned, cameBack(answer), lessonNotice(answer, residentId));
    await ctx.refresh();
  }
  const isReport = kind === 'assignment';
  let waiting = false;
  const showDraft = () => { node.hidden = !waiting && !(isReport && steps.hasDraft()); };
  const steps = pasteSteps({ id, deliver, offers: isReport ? offers : undefined, isReport, onDraft: showDraft });
  const node = panel({ title: TEXT.title, scroll: true, body: steps.node });
  node.hidden = true;

  function update({ open, prompt, step, memory_version, profile_version }) {
    waiting = open;
    showDraft();
    if (open) steps.show(prompt, { step, memory_version, profile_version });
  }
  return { node, learned, update };
}
