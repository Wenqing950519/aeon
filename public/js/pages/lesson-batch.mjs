// Many lessons at once. Every sentence stands there to be read, and only the ones that stay ticked get the answer.
import { button, rows } from '../components.mjs';
import { pickField, readForm } from '../forms.mjs';
import { openOverlay, toast } from '../overlay.mjs';
import { formatNumber, h } from '../ui.mjs';
import { MEMORY_KIND } from '../words.mjs';
import { authorOf, lessonChanges } from './resident-lessons.mjs';

const TEXT = {
  open: (count) => `一次看過這 ${formatNumber(count)} 條`,
  title: '一次看過多條心得', which: '打勾的會一起處理',
  text: '看過一遍，不確定的先把勾拿掉，它會留著等你。同意的會寫進各自的記憶。',
  alone: (count) => `另外有 ${formatNumber(count)} 條看起來可疑，要回到清單一條一條看。`,
  kind: (kind, importance) => `${MEMORY_KIND[kind]}，重要程度 ${importance}`,
  approve: (count) => `同意這 ${formatNumber(count)} 條`, reject: (count) => `不採用這 ${formatNumber(count)} 條`,
  approved: (count) => `同意了 ${formatNumber(count)} 條，都寫進記憶了。`, rejected: (count) => `${formatNumber(count)} 條心得不採用。`,
  before: (count) => `有 ${formatNumber(count)} 條剛才已經有人決定過了，維持原來的決定。`,
  leftTitle: (done, left) => (done ? `同意了 ${formatNumber(done)} 條，還有 ${formatNumber(left)} 條留著` : `這 ${formatNumber(left)} 條還沒有寫進記憶`), seen: '知道了',
};

function sentence(lesson) {
  const { text, kind, importance, resident_name: name, resident_color: color, research } = lesson;
  return h('div.stack', null, h('span', null, text), lessonChanges(lesson),
    h('span.row.small.quiet', null, authorOf({ name, color, research }), TEXT.kind(kind, importance)));
}

// The ones this can be used for: nothing suspicious, and somebody who can still remember it.
const suitable = (lessons) => lessons.filter(({ flags, resident_status: status }) => !flags.length && status !== 'retired');

function tellWhatIsLeft({ done, left }, lessons) {
  openOverlay({
    title: TEXT.leftTitle(done, left.length), width: 560,
    body: rows(left.map(({ id, reason }) => h('div.stack', null, h('span', null, lessons.find((lesson) => lesson.id === id).text), h('span.small.soft', null, reason))), { tight: true }),
    foot: ({ close }) => button(TEXT.seen, { variant: 'primary', onclick: close }),
  });
}

function reviewTogether(ctx, lessons) {
  const some = suitable(lessons);
  const suspicious = lessons.filter(({ flags }) => flags.length).length;
  const form = h('form.form', null, h('p.soft', null, TEXT.text, suspicious > 0 && TEXT.alone(suspicious)),
    pickField({ name: 'ids', label: TEXT.which, multiple: true, value: some.map(({ id }) => id), options: some.map((lesson) => ({ value: lesson.id, content: sentence(lesson) })) }));
  const chosen = () => readForm(form).ids;
  const answer = (decision, label, said) => button(label(some.length), {
    variant: decision === 'approve' && 'primary',
    onclick: async (node) => {
      const result = await ctx.act(node, () => ctx.api.post('/lessons/review', { ids: chosen(), decision }));
      if (!result) return;
      overlay.close();
      if (result.left.length) tellWhatIsLeft(result, lessons);
      else toast([result.done > 0 && said(result.done), result.before > 0 && TEXT.before(result.before)].filter(Boolean).join(''));
    },
  });
  const answers = [[TEXT.reject, answer('reject', TEXT.reject, TEXT.rejected)], [TEXT.approve, answer('approve', TEXT.approve, TEXT.approved)]];
  form.addEventListener('change', () => {
    const { length } = chosen();
    for (const [label, node] of answers) {
      node.textContent = label(length);
      node.disabled = !length;
    }
  });
  const overlay = openOverlay({ title: TEXT.title, width: 720, body: form, foot: answers.map(([, node]) => node) });
}

// Only worth a button where there are several.
export function togetherButton(ctx, lessons) {
  const { length } = suitable(lessons);
  return length > 1 && button(TEXT.open(length), { small: true, onclick: () => reviewTogether(ctx, lessons) });
}
