// 比較: whether what a resident went through changes what they decide. Everything starts from a sample of one moment.
import { button, facts, mark } from '../components.mjs';
import { formatDate, h } from '../ui.mjs';
import { CONDITION, WORLD_STATUS } from '../words.mjs';
import { compareWith, comparisons } from './resident-compare.mjs';

const ABOUT = '紀元會記下他現在的樣子，複製成三份研究副本：帶著完整經歷、拿掉偏好、只留身分。讓三份各自去買同樣的東西，再把結果排在一起，就看得出這些經歷有沒有差別。';
const APART = '本人不受影響，副本學到的東西也不會寫回來。';
const NOT_SET = '沒有寫';

export function copyNote(research) {
  if (!research) return null;
  return h('section.stack.copy-note', null, h('strong', null, '研究副本 · ', CONDITION[research.condition]),
    h('p.soft', null, research.learning ? '新的心得和記憶只留在這個副本。' : '這個副本不會有新的記憶或心得。'),
    research.snapshot_id.startsWith('era_') ? h('a.link', { href: `#/worlds/${research.world_id}` }, '回到他參加的世界') :
    h('a.link', { href: `#/residents/${research.source_id}?tab=lab` }, '回到本人的比較'));
}

function branchRow(branch) {
  const { world, learning, condition, memory_count, models, pending } = branch;
  return h('li.branch-row', null,
    h('div.row-wide', null, h('a.link.strong', { href: `#/worlds/${world.id}` }, world.name), mark(WORLD_STATUS[world.status])),
    h('p.small.soft', null, CONDITION[condition], learning ? '，會學到新的東西' : '，記憶固定不變', `，起始數字 ${world.seed}`),
    h('p.small.soft', null, `${branch.turns} 次決定交了 ${branch.decisions} 次，${memory_count} 條記憶，${pending} 條心得等你審核`),
    h('div.row-wide', null, h('span.small.soft', null, models.join('、') || '沒有說是哪個模型'),
      button('看研究副本', { href: `#/residents/${branch.resident_id}`, small: true })));
}

function sampleCard(ctx, sample, { branches, reports, resident, isRetired }) {
  const { life, profile, memory, created_at, id } = sample;
  const trials = branches.filter(({ snapshot_id }) => snapshot_id === id);
  const worlds = trials.filter((item) => !item.comparison_id);
  return h('section.sample-card', null,
    h('div.row-wide', null, h('h3', null, `${formatDate(created_at)} 的${profile.name}`),
      !isRetired && h('div.row.sample-tools', null, button('用這份樣本比較', { small: true, onclick: (node) => compareWith(ctx, node, () => sample) }),
        button('用這份樣本開世界', { href: `#/worlds?new=1&source=${resident.id}&sample=${id}`, small: true }))),
    h('p.soft.small', null, `走過 ${life.completed} 步，記憶第 ${memory.number} 版，${sample.contents.chosen + sample.contents.imported} 項偏好`),
    h('details', null, h('summary', null, '樣本裡有什麼'), facts([
      ['個性', profile.persona || NOT_SET], ['核心', Object.values(profile.core).filter(Boolean).join('、') || NOT_SET],
      ['記憶', memory.texts.join('、') || '還沒有記憶'],
      ['還想弄清楚', life.open_question || '沒有留下問題'], life.web_question && ['要上網才查得到', life.web_question],
      ['最近的經歷', `${life.evidence.length} 步`], life.pending_id && ['上一步', '還沒回顧，不帶進比較'],
    ])),
    comparisons(ctx, trials, reports), worlds.length > 0 && h('ul', null, worlds.map(branchRow)));
}

// The sample is what the page shows right now. Whoever changed the resident meanwhile gets a clear refusal.
async function sampleNow(ctx, { life, memory, resident, profile_version }) {
  const path = `/residents/${resident.id}/snapshots`;
  const { snapshot } = await ctx.api.post(path, { revision: life.revision, memory_version: memory.id, profile_version });
  const { snapshots } = await ctx.api.get(path);
  return snapshots.find(({ id }) => id === snapshot.id);
}

export function labTab(ctx, data) {
  const { snapshots, isRetired } = data;
  const start = button('開始比較', { icon: 'chart', variant: 'primary', onclick: (node) => compareWith(ctx, node, () => sampleNow(ctx, data)) });
  return h('div.scroll.life-record.stack', { 'data-scroll': 'samples' },
    h('header.row-wide', null, h('h3', null, '這些經歷，會讓他做出不同的決定嗎？'), !isRetired && start),
    h('p.soft', null, ABOUT), h('p.small.soft', null, APART),
    snapshots.map((item) => sampleCard(ctx, item, data)));
}
