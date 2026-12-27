// A matched study is three separate, ordinary procurement worlds. All observations
// below come from server-recorded actions, including unfinished or forced outcomes.
import { button, mark, notice } from '../components.mjs';
import { saveFile } from '../files.mjs';
import { numberField, openForm, textField } from '../forms.mjs';
import { runAction, toast } from '../overlay.mjs';
import { STEP_NAMES } from '../templates/procurement.mjs';
import { formatNumber, h } from '../ui.mjs';
import { CONDITION, VIA, WORLD_STATUS } from '../words.mjs';
import { configField, readConfig } from './world-config.mjs';

const TEXT = {
  title: '讓三份副本各買一次東西', action: '開始',
  about: '三份研究副本去同一家模擬商店，拿一樣的預算，買一樣的東西。一份帶著完整經歷，一份拿掉偏好，一份只留取樣時的身分。買法不同，就看得出這些經歷有沒有影響。',
  cost: '用的是虛擬點數，不會真的下單。每一份要有 AI 來替它決定，會用到那個 AI 工具的額度。',
  name: '這次比較的名字', named: '採購對照', more: '更多設定',
  seed: '起始數字', seedHelp: '三份用同一個，商店的狀況就一樣。留空由紀元選。',
  started: '三個世界都開始了，等 AI 來替它們買。', left: (count) => `還有 ${count} 個世界沒開始。`, start: '開始',
};

// Two groups that get the same text cannot tell anybody anything about preferences.
const SAME = {
  same_without_preferences: '「完整經歷」和「拿掉偏好」收到的內容一樣，看不出偏好有沒有影響',
  same_as_baseline: '「拿掉偏好」和「只留取樣時的身分」收到的內容一樣，看不出其他經歷有沒有影響',
};

const EMPTY_LIFE = '「拿掉偏好」和「只留取樣時的身分」都沒有其他經歷可比較。「拿掉偏好」多收到「這位居民最近的生活」這段說明，裡面沒有實際經歷';

const preferences = ({ chosen, imported }) => [
  chosen && `從選擇看出的偏好 ${chosen} 項`, imported && `匯入時填的偏好 ${imported} 條`,
].filter(Boolean).join('、');

function whatDiffers({ same, empty_life_only, ...contents }) {
  const taken = preferences(contents);
  const limitations = [...same.map((name) => SAME[name]), ...(empty_life_only ? [EMPTY_LIFE] : [])];
  return [taken && h('p.small.soft', null, `「拿掉偏好」這一份會拿掉${taken}。`), ...limitations.map((text) => notice({ tone: 'amber', text: text + '。' }))];
}

// The three worlds exist by now. One that does not start keeps its place in the list, with a button of its own.
async function startAll(ctx, ids) {
  try {
    for (const id of ids) await ctx.api.post(`/worlds/${id}/start`);
    toast(TEXT.started);
  } catch (error) {
    toast(error.message, { tone: 'red' });
  }
  await ctx.refresh();
}

async function setup(ctx, sample) {
  const { templates } = await ctx.api.get('/templates', { signal: ctx.signal });
  if (ctx.signal.aborted) return;
  const template = templates.find((t) => t.id === 'procurement');
  openForm({
    title: TEXT.title, action: TEXT.action, kind: 'drawer', width: 520,
    fields: [
      h('p', null, TEXT.about), h('p.small.soft', null, TEXT.cost), whatDiffers(sample.contents),
      textField({ name: 'name', label: TEXT.name, value: TEXT.named, max: 48 }),
      h('details', null, h('summary', null, TEXT.more), h('div.form', null,
        template.config.map((field) => configField(field, [], {}, template.id)),
        numberField({ name: 'seed', label: TEXT.seed, min: 1, max: 2147483648, optional: true, help: TEXT.seedHelp }))),
    ],
    onSubmit: async (values) => {
      const { worlds } = await ctx.api.post(`/residents/${sample.resident_id}/comparisons`,
        { name: values.name, snapshot_id: sample.id, seed: values.seed, config: readConfig(template, values) });
      await startAll(ctx, worlds.map((world) => world.world_id));
    },
  });
}

// read: resolves to the sample to compare with.
export const compareWith = (ctx, node, read) => runAction(node, async () => setup(ctx, await read()));

const ENDED = { finished: '自己結束', step_limit: '步數用完' };

function summary(item) {
  if (!item.observation) return h('p.match-results.small.soft', null, '還沒有動作');
  const { first, steps, spent, orders, refusals, ended, forced } = item.observation;
  const how = item.channels.map((channel) => VIA[channel]).filter(Boolean);
  return h('div.match-results', null,
    h('p.small', null, `先${STEP_NAMES[first]}，走了 ${steps} 步，${forced ? '由管理員結束' : ENDED[ended] ?? '還沒買完'}`),
    h('p.small', null, orders ? `買了 ${orders} 次，花了 ${formatNumber(spent)} 點` : '沒有買', refusals > 0 && `，商店拒絕了 ${refusals} 次`),
    h('p.small.soft', null, [...how, ...item.models].join(' · ') || '沒有說是哪個 AI'));
}

const LIMITS = {
  ...SAME, empty_life_only: EMPTY_LIFE, imported_left: '這次比較建立得比較早，「拿掉偏好」那一份還帶著匯入時填的偏好',
  forced: '有些步驟是管理員代為結束的', non_ai: '有些步驟不是連線的 AI 做的',
  unreported: '有些步驟沒有說是哪個 AI 工具或模型', mixed_clients: '三份用了不同的 AI 工具', mixed_models: '三份用了不同的模型',
};

// What may be concluded from it, in the order a person needs to know.
function verdict({ limitations }) {
  if (limitations.includes('incomplete')) return h('p', null, '還沒有全部買完，先不要下結論。');
  if (!limitations.length) return h('p', null, '三份每一步用的都是同一個 AI 工具和模型，買法的差別可能來自這些經歷。只做一次也可能是碰巧，多做幾次比較準。');
  return [h('p', null, '這次還不能說差別是偏好造成的：'), h('ul.match-limits.small', null, limitations.map((reason) => h('li', null, LIMITS[reason])))];
}

function trio(ctx, group, report) {
  const order = Object.keys(CONDITION);
  const rows = group.toSorted((a, b) => order.indexOf(a.condition) - order.indexOf(b.condition));
  const drafts = rows.map(({ world }) => world).filter((world) => world.status === 'draft');
  const taken = preferences(report.removed);
  const download = () => saveFile(`紀元採購對照-${report.comparison_id}.json`, report);
  return h('section.comparison', null,
    h('div.row-wide', null, h('strong', null, TEXT.named), h('span.small.soft', null, `三份裡有 ${report.completed} 份買完了，起始數字 ${rows[0].world.seed}`)),
    drafts.length > 0 && h('div.row', null, h('span', null, TEXT.left(drafts.length)),
      button(TEXT.start, { icon: 'start', small: true, onclick: (node) => runAction(node, () => startAll(ctx, drafts.map(({ id }) => id))) })),
    h('ul.match-rows', null, rows.map((item) => h('li', null,
      h('div.match-subject', null, h('strong', null, CONDITION[item.condition]),
        h('a.link.small', { href: `#/worlds/${item.world.id}` }, item.world.name)),
      summary(item),
      h('div.match-actions', null, mark(WORLD_STATUS[item.world.status]),
        h('a.link.small', { href: `#/residents/${item.resident_id}` }, '看研究副本'))))),
    verdict(report),
    taken && h('p.small.soft', null, `「拿掉偏好」這一份拿掉了${taken}。`),
    h('div.row', null, button('匯出結果', { icon: 'download', small: true, onclick: download }),
      h('span.tiny.quiet', null, '有每一步的結果、AI 工具和模型，沒有居民的名字和記憶。')));
}

export function comparisons(ctx, branches, reports) {
  const groups = Map.groupBy(branches.filter((item) => item.comparison_id), (item) => item.comparison_id);
  return reports.filter((report) => groups.has(report.comparison_id)).map((report) => trio(ctx, groups.get(report.comparison_id), report));
}
