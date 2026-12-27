// A lesson as the admin reviews it: the sentence, where it came from, and the three answers.
import { button, importanceBar, mark, person } from '../components.mjs';
import { openForm, textField } from '../forms.mjs';
import { markIcon } from '../icons.mjs';
import { confirmAction } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { h, timeAgo, UNKNOWN } from '../ui.mjs';
import { LESSON_STATUS, MEMORY_KIND, VIA, connectionName } from '../words.mjs';

const TEXT = {
  importanceLabel: '重要程度',
  round: (world, round) => (round ? `${world}，第 ${round} 回合` : world), worldGone: '已經刪除的世界', assignment: '交辦任務', byAdmin: '管理員寫的',
  from: '來自', by: (who) => `由${who}提出`, key: (label) => `連線「${label}」`, tool: '自報的工具', model: '模型',
  approve: '同意', rewrite: '改寫後同意', reject: '不採用', approved: (name) => `同意了，已寫進${name}的記憶。`, rejected: '這條心得不採用。', afterAll: '改成同意', seeMemory: '看他的記憶',
  rewriteTitle: '改寫後同意', rewriteAction: '同意改寫後的版本', rewriteField: '寫進記憶的句子',
  rejectTitle: '不採用這條心得', note: '備註', noteHelp: '留給自己看的理由。',
  flaggedTitle: '這條心得看起來可疑，還是要同意嗎？', flaggedText: '同意後，這位居民每次做事都會帶著這句話。', flaggedAction: '看過了，同意',
  retired: '居民已經退休，心得不能再進記憶。',
  original: (text) => `原本寫的是「${text}」`, noted: (note) => `備註：${note}`, waiting: '待審', kept: '同意', dropped: '不採用',
  copy: (name) => `${name} · 研究副本`,
};

const WARNINGS = {
  injection_like: '這句話像是在下指令。',
  outside_contact: '裡面有網址、電子郵件或電話。',
  identity_claim: '這句話自稱是真人。',
};
const OTHER_WARNING = '這句話需要你多看一眼。';

const RATINGS = {
  belief: ['信念', '認同'],
  impression: ['品牌與工具印象', '好感'],
  relation: ['人際關係', '信任'],
};

// These scores belong to the original proposal. Only their reason changes if the lesson is rewritten.
export function lessonChanges({ source: { ops }, relation_name: name, status, resident_status: state }, rewriting = false) {
  if (!Array.isArray(ops) || !ops.length) return null;
  const title = status === 'approved' ? '同意時一併更新' : state === 'retired' ? '未採用的評分' : '同意後一併更新';
  return h('span.stack-tight.prose.small.soft', null,
    h('span', null, h('strong', null, title), '（評分從 −5 到 +5）'),
    ops.map(({ kind, subject, score, confidence }) => {
      const [label, scale] = RATINGS[kind];
      return h('span', null, label, ' · ', h('bdi', null, kind === 'relation' ? name ?? '未具名居民' : subject),
        ` · ${scale} ${score > 0 ? '+' : ''}${score}，把握 ${confidence}%`);
    }),
    rewriting && h('span', null, '改寫後的句子會成為評分理由，分數不變。'));
}

// source: from a lesson or a memory, with the name of its world.
function describeSource(source, worldName) {
  if (source.world_id) return TEXT.round(worldName ?? TEXT.worldGone, source.round);
  if (source.via === 'admin') return TEXT.byAdmin;
  if (source.via === 'sample') return '取樣時的記憶';
  if (source.via === 'life') {
    const step = source.step ? `生活第 ${source.step} 步` : '生活經歷';
    if (source.verification === 'library_curated') return `${step} · 〈${source.title}〉第 ${source.page} 頁`;
    const label = ['reported', 'reported_web'].includes(source.verification) ? '網頁回報，待查證' : source.title;
    return label ? `${step} · ${label}` : step;
  }
  return source.task_id ? TEXT.assignment : UNKNOWN;
}

export function sourceLink(source, worldName, residentId) {
  const text = describeSource(source, worldName);
  if (isResearch || source.via !== 'life' || !source.step) return text;
  return h('a.lesson-source', { href: `#/residents/${residentId}?step=${source.step}` }, text);
}

// Which tool and model it was is only what the AI said of itself, and it may have said nothing.
function describeProposer({ key_label: label, proposed_by: author, source: { via, client, model } }) {
  if (!label && !author.startsWith('key_')) return via === 'life' ? VIA.paste : [VIA[via] ?? UNKNOWN, client].filter(Boolean).join('，');
  return [connectionName(label, TEXT.key), client && `${TEXT.tool} ${client}`, model && `${TEXT.model} ${model}`].filter(Boolean).join('，');
}

// Three shares for a segmented bar.
export const lessonParts = ({ pending, approved, rejected }) => [
  { label: TEXT.waiting, value: pending, color: 'var(--amber-mark)' },
  { label: TEXT.kept, value: approved, color: 'var(--done)' },
  { label: TEXT.dropped, value: rejected, color: 'var(--waiting)' },
];

const review = (ctx, lesson, body) => ctx.api.post(`/lessons/${lesson.id}/review`, body);
const noteField = () => textField({ name: 'note', label: TEXT.note, help: TEXT.noteHelp, max: 500, optional: true });

// The server hears how the lesson looked here, so that a decision made elsewhere meanwhile is not undone by accident.
async function approve(ctx, lesson, node) {
  const isSure = !lesson.flags.length || await confirmAction({ title: TEXT.flaggedTitle, text: [TEXT.flaggedText, lessonChanges(lesson)], action: TEXT.flaggedAction });
  if (isSure) await ctx.act(node, () => review(ctx, lesson, { decision: 'approve', seen: lesson.status }), { done: TEXT.approved(lesson.resident_name) });
}

const openReview = (ctx, lesson, decision, options) => openForm({
  ...options,
  onSubmit: async (values) => {
    await review(ctx, lesson, { decision, ...values });
    await ctx.refresh();
  },
});

const rewrite = (ctx, lesson) => openReview(ctx, lesson, 'approve', {
  title: TEXT.rewriteTitle, action: TEXT.rewriteAction, done: TEXT.approved(lesson.resident_name),
  fields: [textField({ name: 'text', label: TEXT.rewriteField, value: lesson.text, max: 500, lines: 4 }), lessonChanges(lesson, true), noteField()],
});

const reject = (ctx, lesson) => openReview(ctx, lesson, 'reject', {
  title: TEXT.rejectTitle, action: TEXT.reject, done: TEXT.rejected,
  fields: [h('p.soft', null, lesson.text), noteField()],
});

const metaLine = (lesson) => h('div.lesson-meta', null,
  h('span', null, MEMORY_KIND[lesson.kind]),
  h('span.row', null, TEXT.importanceLabel, importanceBar(lesson.importance)),
  h('span', null, TEXT.from, ' ', sourceLink(lesson.source, lesson.world_name, lesson.resident_id)),
  lesson.research && h('strong', null, '同意後只寫進研究副本'),
  h('span', null, TEXT.by(describeProposer(lesson))),
  timeAgo(lesson.created_at));

const warnings = ({ flags }) => flags.map((flag) => h('p.lesson-warning.t-amber', null, markIcon('attention'), WARNINGS[flag] ?? OTHER_WARNING));

// Whoever wrote it. A research copy says that it is one.
export const authorOf = ({ name, color, research }) => person({ name: research ? TEXT.copy(name) : name, color });

const authorLink = ({ resident_id: id, resident_name: name, resident_color: color, research }) => h('a.lesson-who', { href: `#/residents/${id}` }, authorOf({ name, color, research }));

// withAuthor: for a list that several residents share. isClosed: nothing may enter this memory any more.
export function lessonCard(ctx, lesson, { withAuthor = false, isClosed = lesson.resident_status === 'retired' } = {}) {
  return h('li.lesson', null,
    h('div.lesson-main', null, withAuthor && authorLink(lesson), h('p.lesson-text', null, lesson.text), warnings(lesson), lessonChanges(lesson), metaLine(lesson)),
    h('div.lesson-actions', null,
      isClosed && h('p.quiet.small', null, TEXT.retired),
      !isClosed && [button(TEXT.approve, { small: true, onclick: (node) => approve(ctx, lesson, node) }), button(TEXT.rewrite, { small: true, onclick: () => rewrite(ctx, lesson) })],
      button(TEXT.reject, { small: true, variant: 'quiet', onclick: () => reject(ctx, lesson) })));
}

// What was written into the memory is changed there. What was declined can still be approved here.
export function decidedLesson(ctx, lesson, { withAuthor = false, isClosed = lesson.resident_status === 'retired' } = {}) {
  const final = lesson.final_text ?? lesson.text;
  return h('li.lesson.is-decided', null,
    h('div.lesson-main', null,
      withAuthor && authorLink(lesson),
      h('p.lesson-text', null, final),
      final !== lesson.text && h('p.small.soft', null, TEXT.original(lesson.text)),
      lesson.note && h('p.small.soft', null, TEXT.noted(lesson.note)),
      lessonChanges(lesson),
      metaLine(lesson)),
    h('div.lesson-decision', null, mark(LESSON_STATUS[lesson.status]), h('span.quiet.small', null, timeAgo(lesson.reviewed_at)),
      lesson.status === 'rejected' && !isClosed && button(TEXT.afterAll, { small: true, variant: 'quiet', onclick: (node) => approve(ctx, lesson, node) }),
      lesson.status === 'approved' && withAuthor && h('a.link.small', { href: `#/residents/${lesson.resident_id}?tab=memory` }, TEXT.seeMemory)));
}
