// A lesson as the admin reviews it: the sentence, where it came from, and the three answers.
import { button, importanceBar, mark, person } from '../components.mjs';
import { openForm, textField } from '../forms.mjs';
import { markIcon } from '../icons.mjs';
import { confirmAction } from '../overlay.mjs';
import { h, timeAgo, UNKNOWN } from '../ui.mjs';
import { LESSON_STATUS, MEMORY_KIND, VIA } from '../words.mjs';

const TEXT = {
  importanceLabel: '重要程度',
  round: (world, round) => (round ? `${world}，第 ${round} 回合` : world), worldGone: '已經刪除的世界', assignment: '交辦任務', byAdmin: '管理員寫的',
  from: '來自', by: (who) => `由${who}提出`, key: (label) => `鑰匙「${label}」`, tool: (client, model) => `自報工具 ${client}，自報模型 ${model}`,
  approve: '同意', rewrite: '改寫後同意', reject: '不採用', approved: '同意了，已寫進記憶。', rejected: '這條心得不採用。',
  rewriteTitle: '改寫後同意', rewriteAction: '同意改寫後的版本', rewriteField: '寫進記憶的句子',
  rejectTitle: '不採用這條心得', note: '備註', noteHelp: '留給自己看的理由。',
  flaggedTitle: '這條心得看起來可疑，還是要同意嗎？', flaggedText: '同意後，這位居民每次做任務都會帶著這句話。', flaggedAction: '看過了，同意',
  retired: '居民已經退休，心得不能再進記憶。',
  original: (text) => `原本寫的是「${text}」`, noted: (note) => `備註：${note}`, waiting: '待審', kept: '同意', dropped: '不採用',
};

const WARNINGS = {
  injection_like: '這句話像是在下指令。',
  outside_contact: '裡面有網址、電子郵件或電話。',
  identity_claim: '這句話自稱是真人。',
};
const OTHER_WARNING = '這句話需要你多看一眼。';

// source: from a lesson or a memory, with the name of its world.
export function describeSource(source, worldName) {
  if (source.world_id) return TEXT.round(worldName ?? TEXT.worldGone, source.round);
  if (source.via === 'admin') return TEXT.byAdmin;
  return source.task_id ? TEXT.assignment : UNKNOWN;
}

function describeProposer({ proposed_by: by, source }, keyNames) {
  if (source.via === 'script') return VIA.script;
  const who = keyNames[by] ? TEXT.key(keyNames[by]) : VIA[source.via] ?? UNKNOWN;
  return `${who}，${TEXT.tool(source.client ?? UNKNOWN, source.model ?? UNKNOWN)}`;
}

// Three shares for a segmented bar.
export const lessonParts = ({ pending, approved, rejected }) => [
  { label: TEXT.waiting, value: pending, color: 'var(--amber-mark)' },
  { label: TEXT.kept, value: approved, color: 'var(--done)' },
  { label: TEXT.dropped, value: rejected, color: 'var(--waiting)' },
];

export const namesOf = (rows, field = 'name') => Object.fromEntries(rows.map((row) => [row.id, row[field]]));

// Suspicious ones first, then the oldest.
export const sortQueue = (lessons) => lessons.toSorted((left, right) => Math.sign(right.flags.length) - Math.sign(left.flags.length) || left.created_at.localeCompare(right.created_at));

const review = (ctx, lesson, body) => ctx.api.post(`/lessons/${lesson.id}/review`, body);
const noteField = () => textField({ name: 'note', label: TEXT.note, help: TEXT.noteHelp, max: 500, optional: true });

async function approve(ctx, lesson, node) {
  const isSure = !lesson.flags.length || await confirmAction({ title: TEXT.flaggedTitle, text: TEXT.flaggedText, action: TEXT.flaggedAction });
  if (isSure) await ctx.act(node, () => review(ctx, lesson, { decision: 'approve' }), { done: TEXT.approved });
}

const openReview = (ctx, lesson, decision, options) => openForm({
  ...options,
  onSubmit: async (values) => {
    await review(ctx, lesson, { decision, ...values });
    await ctx.refresh();
  },
});

const rewrite = (ctx, lesson) => openReview(ctx, lesson, 'approve', {
  title: TEXT.rewriteTitle, action: TEXT.rewriteAction, done: TEXT.approved,
  fields: [textField({ name: 'text', label: TEXT.rewriteField, value: lesson.text, max: 500, lines: 4 }), noteField()],
});

const reject = (ctx, lesson) => openReview(ctx, lesson, 'reject', {
  title: TEXT.rejectTitle, action: TEXT.reject, done: TEXT.rejected,
  fields: [h('p.soft', null, lesson.text), noteField()],
});

const metaLine = (lesson, keyNames) => h('div.lesson-meta', null,
  h('span', null, MEMORY_KIND[lesson.kind]),
  h('span.row', null, TEXT.importanceLabel, importanceBar(lesson.importance)),
  h('span', null, `${TEXT.from} ${describeSource(lesson.source, lesson.world_name)}`),
  h('span', null, TEXT.by(describeProposer(lesson, keyNames))),
  timeAgo(lesson.created_at));

const warnings = ({ flags }) => flags.map((flag) => h('p.lesson-warning.t-amber', null, markIcon('attention'), WARNINGS[flag] ?? OTHER_WARNING));

// keyNames: { key id: label }. Pass the resident only where several residents share one list.
export function lessonCard(ctx, lesson, { keyNames, resident, isRetired }) {
  return h('li.lesson', null,
    h('div.lesson-main', null,
      resident && h('a.lesson-who', { href: `#/residents/${resident.id}` }, person(resident)),
      h('p.lesson-text', null, lesson.text), warnings(lesson), metaLine(lesson, keyNames)),
    h('div.lesson-actions', null,
      isRetired && h('p.quiet.small', null, TEXT.retired),
      !isRetired && [button(TEXT.approve, { small: true, onclick: (node) => approve(ctx, lesson, node) }), button(TEXT.rewrite, { small: true, onclick: () => rewrite(ctx, lesson) })],
      button(TEXT.reject, { small: true, variant: 'quiet', onclick: () => reject(ctx, lesson) })));
}

export function decidedLesson(lesson, keyNames) {
  const final = lesson.final_text ?? lesson.text;
  return h('li.lesson.is-decided', null,
    h('div.lesson-main', null,
      h('p.lesson-text', null, final),
      final !== lesson.text && h('p.small.soft', null, TEXT.original(lesson.text)),
      lesson.note && h('p.small.soft', null, TEXT.noted(lesson.note)),
      metaLine(lesson, keyNames)),
    h('div.lesson-decision', null, mark(LESSON_STATUS[lesson.status]), h('span.quiet.small', null, timeAgo(lesson.reviewed_at))));
}
