// 警示: what AEON noticed, what it did about it, and the rules it watches with.
import { barChart } from '../plots.mjs';
import { rankBars } from '../charts.mjs';
import { button, emptyState, mark, markOnly, notice, pageFrame, panel, rows, table, tabs } from '../components.mjs';
import { openForm, switchField, numberField, textField } from '../forms.mjs';
import { confirmAction, toast } from '../overlay.mjs';
import { countPerDay, momentsOf } from '../time-series.mjs';
import { formatMoment, h, timeAgo } from '../ui.mjs';
import { SEVERITY } from '../words.mjs';
import { whatToDo, whereToDoIt } from './alert-advice.mjs';
import { listPager } from './paging.mjs';
import { afterAlert } from './standstill.mjs';

const TEXT = {
  title: '警示',
  tabs: { open: '待處理', acked: '已處理', rules: '要通知我的事' },
  noneOpen: '目前沒有需要處理的警示。',
  seeRules: '看紀元會通知哪些事',
  noneAcked: '還沒有處理過的警示。',
  noHistory: '最近 14 天沒有警示。',
  perDay: '每天的警示',
  perRule: '哪一種最常出現',
  unit: ' 則',
  times: (count) => `發生 ${count} 次`,
  ack: '標成已處理',
  ackTitle: '標成已處理',
  ackMoves: '這則會移到「已處理」，之後都查得到。',
  ackWorld: (name) => `「${name}」還是停著。標好之後，會問你要不要恢復。`,
  ackKey: '不會動到任何連線。要擋住這個 AI，請先收回它的連線。',
  ackMany: (count) => `這頁的 ${count} 則都標成已處理`,
  ackManyTitle: (count) => `把 ${count} 則標成已處理`,
  ackManyText: '包含這一頁的「注意」和「提醒」，同一段備註會寫在每一則上。「嚴重」的要一則一則看過，不包含在內。',
  ackManyDone: (count) => `${count} 則標成已處理了。`,
  note: '備註',
  noteHelp: '寫下你怎麼處理的，之後查得到。',
  columns: { level: '等級', what: '發生什麼', where: '世界', note: '你的備註', when: '處理時間' },
  noNote: '沒有寫備註',
  wholeAeon: '整個紀元',
  pausedNow: (count) => `紀元暫停中。還有 ${count} 則嚴重警示沒處理，處理完才能恢復紀元。`,
  before: (count) => `有 ${count} 則嚴重警示等你處理。沒有人處理，整個紀元會自動暫停，`,
  after: '。',
  did: {
    paused: '已自動暫停這個世界',
    resumed: '已自動暫停這個世界，後來恢復了',
    lesson: '心得已留給你審核',
    cross_seat_access: '已擋下這次請求',
    rate: '超過的請求已擋下',
    lease_expired: '任務已放回去，等別的 AI 來領',
    limit_reached: '世界已停在這裡',
    invalid_actions: '已退回，請 AI 重新回答',
    text_cut: '內容照樣收下了，後面的部分請自己看過',
    copy_failed: '先前的備份都還在，一小時內會再試一次',
    data_damaged: '先前的備份都還在',
    other: '已記下來，沒有擋下任何動作',
  },
  extraRules: { ai_report: 'AI 主動回報', host_flag: '主持人提醒', text_cut: '內容太長沒檢查完', copy_failed: '自動備份沒有存成', data_damaged: '資料檔可能損壞' },
  ruleOther: '其他',
  threshold: (value, unit) => `滿 ${value} ${unit}才通知`,
  changeThreshold: '修改',
  thresholdTitle: (label) => `「${label}」要多久才通知`,
  thresholdLabel: (unit) => `滿幾${unit}才通知`,
  thresholdHelp: (min, max) => `可以填 ${min} 到 ${max}。數字小，早一點知道，也比較常被打擾。`,
  save: '儲存',
  saved: '改好了。',
  watching: '會通知',
  off: '不通知',
  rulesText: '紀元一直在看這些事，發生的時候寫一則警示給你。「嚴重」的會先停下那個世界，等你看過。',
  offTitle: (label) => `「${label}」不再通知嗎？`,
  offText: '這是嚴重的事。關掉之後再發生，紀元不會通知你，也不會先停下世界。',
  offAction: '不再通知',
};

const LEVEL_COLOR = { critical: 'var(--red)', warn: 'var(--amber-mark)', info: 'var(--waiting)' };

// ---- Data ----

async function load(ctx) {
  const { open, acked } = ctx.query;
  const [board, { rules }, { settings }, { aeon }] = await Promise.all([
    ctx.api.get('/alerts/board', { query: { open, acked } }), ctx.api.get('/rules'), ctx.api.get('/aeon/settings'), ctx.readOverview(),
  ]);
  return { ...board, rules, minutes: settings.auto_pause_minutes, paused: aeon.paused, today: new Date().toDateString() };
}

function whatAeonDid({ stopped_world: stopped, world_status: status, detail, rule }) {
  if (stopped) return status === 'paused' ? TEXT.did.paused : TEXT.did.resumed;
  if (detail.lesson_id) return TEXT.did.lesson;
  return TEXT.did[rule] ?? TEXT.did.other;
}

// ---- Open alerts ----

const worldLink = ({ world_id: id, world_name: name }) => (name ? h('a.link', { href: `#/worlds/${id}` }, name) : TEXT.wholeAeon);

// send() stores it; after() says what that did and what is left to do.
function openAck(ctx, { title, text, send, after }) {
  let answer = null;
  const { node } = openForm({
    title,
    fields: [text, textField({ name: 'note', label: TEXT.note, help: TEXT.noteHelp, optional: true, max: 500, lines: 3 })],
    action: TEXT.ack,
    onSubmit: async (values) => {
      answer = await send(values);
      await ctx.refresh();
    },
  });
  node.addEventListener('close', () => { if (answer) after(answer); });
}

function acknowledge(ctx, alert) {
  const isStopped = alert.world_status === 'paused';
  openAck(ctx, {
    title: TEXT.ackTitle,
    text: h('div.stack', null, h('p', null, alert.summary), h('ul.alert-effects.small.soft', null,
      [TEXT.ackMoves, isStopped && TEXT.ackWorld(alert.world_name), alert.key_id && TEXT.ackKey].filter(Boolean).map((line) => h('li', null, line)))),
    send: (values) => ctx.api.post(`/alerts/${alert.id}/ack`, values),
    after: ({ still }) => afterAlert(ctx, still, alert.world_id),
  });
}

// The ones that stop nothing can go together.
function ackMany(ctx, alerts) {
  const ids = alerts.filter(({ severity }) => severity !== 'critical').map(({ id }) => id);
  if (ids.length < 2) return null;
  const send = (values) => ctx.api.post('/alerts/ack', { ids, ...values });
  const open = () => openAck(ctx, { title: TEXT.ackManyTitle(ids.length), text: h('p.soft', null, TEXT.ackManyText), send, after: ({ handled }) => toast(TEXT.ackManyDone(handled)) });
  return button(TEXT.ackMany(ids.length), { variant: 'quiet', small: true, onclick: open });
}

function alertRow(ctx, alert) {
  const quote = alert.detail.text;
  return h('li.alert-row', null,
    mark(SEVERITY[alert.severity]),
    h('div.stack', null,
      h('strong', null, alert.summary),
      quote && h('q.clip.soft.small', null, quote),
      h('p.small', null, `${whatAeonDid(alert)}。${whatToDo(alert)}`),
      h('div.alert-facts.small.quiet', null,
        h('span', null, worldLink(alert)),
        alert.resident_id && h('span', null, h('a.link', { href: `#/residents/${alert.resident_id}` }, alert.resident_name)),
        timeAgo(alert.last_at),
        alert.count > 1 && h('span', null, TEXT.times(alert.count)))),
    h('div.alert-actions', null, whereToDoIt(ctx, alert), button(TEXT.ack, { small: true, variant: 'quiet', onclick: () => acknowledge(ctx, alert) })));
}

function criticalNotice({ urgent: { count, since }, minutes, paused }) {
  if (!count) return null;
  if (paused) return notice({ tone: 'red', text: TEXT.pausedNow(count) });
  return notice({ tone: 'red', text: [TEXT.before(count), timeAgo(new Date(Date.parse(since) + minutes * 60_000).toISOString()), TEXT.after] });
}

// ---- History ----

// recent: per level, the most serious first, { severity, hours, rules } of the last two weeks.
function dayChart(recent) {
  const levels = recent.toReversed().map(({ severity, hours }) => ({ level: severity, days: countPerDay(momentsOf(hours)) }));
  return barChart({
    label: TEXT.perDay, stacked: true, x: levels[0].days.map(({ label }) => label),
    series: levels.map(({ level, days }) => ({ name: SEVERITY[level].label, color: LEVEL_COLOR[level], values: days.map(({ value }) => value) })),
  });
}

function ruleBars(recent, rules) {
  const names = { ...Object.fromEntries(rules.map(({ id, label }) => [id, label])), ...TEXT.extraRules };
  const counts = recent.flatMap(({ severity, rules: found }) => Object.entries(found).map(([rule, value]) => ({ rule, value, color: LEVEL_COLOR[severity] })));
  const bars = [...Map.groupBy(counts, ({ rule }) => rule)].map(([rule, parts]) => ({ label: names[rule] ?? TEXT.ruleOther, value: parts.reduce((sum, { value }) => sum + value, 0), color: parts[0].color }));
  return rankBars(bars.toSorted((left, right) => right.value - left.value).slice(0, 6), { label: TEXT.perRule, unit: TEXT.unit });
}

function history({ recent, rules }) {
  if (recent.every(({ hours }) => !Object.keys(hours).length)) return emptyState({ text: TEXT.noHistory });
  return h('div.alert-history', null, panel({ title: TEXT.perDay, body: dayChart(recent) }), panel({ title: TEXT.perRule, scroll: true, body: ruleBars(recent, rules) }));
}

function openTab(ctx, data) {
  const { alerts } = data.open;
  const list = alerts.length ? rows(alerts.map((alert) => alertRow(ctx, alert))) : emptyState({ text: TEXT.noneOpen, action: button(TEXT.seeRules, { onclick: () => ctx.go('/alerts', { tab: 'rules' }) }) });
  return h('div.alert-open', null, h('div.scroll', { 'data-scroll': 'open' }, list), history(data));
}

function ackedTab(acked) {
  if (!acked.length) return emptyState({ text: TEXT.noneAcked });
  const words = TEXT.columns;
  return table({
    label: TEXT.tabs.acked,
    rows: acked,
    columns: [
      { label: words.level, cell: (alert) => mark(SEVERITY[alert.severity]) },
      { label: words.what, cell: (alert) => alert.summary },
      { label: words.where, cell: worldLink },
      { label: words.note, cell: (alert) => alert.ack_note || h('span.quiet', null, TEXT.noNote) },
      { label: words.when, cell: (alert) => formatMoment(alert.acked_at) },
    ],
  });
}

// ---- Rules ----

const saveRule = (ctx, { id }, change) => ctx.api.post('/rules', { [id]: change });

async function switchRule(ctx, rule, input) {
  const enabled = input.checked;
  const risky = !enabled && rule.severity === 'critical';
  const agreed = !risky || await confirmAction({ title: TEXT.offTitle(rule.label), text: TEXT.offText, action: TEXT.offAction, danger: true });
  const saved = agreed && await ctx.act(input, () => saveRule(ctx, rule, { enabled }), { done: TEXT.saved });
  if (!saved) input.checked = !enabled;
}

function editThreshold(ctx, rule) {
  const { min, max, unit } = rule.threshold;
  openForm({
    title: TEXT.thresholdTitle(rule.label),
    fields: [h('p.soft', null, rule.description), numberField({ name: 'value', label: TEXT.thresholdLabel(unit), help: TEXT.thresholdHelp(min, max), value: rule.value, min, max })],
    action: TEXT.save,
    done: TEXT.saved,
    onSubmit: async ({ value }) => {
      await saveRule(ctx, rule, { value });
      await ctx.refresh();
    },
  });
}

function ruleRow(ctx, rule) {
  const toggle = switchField({ label: rule.enabled ? TEXT.watching : TEXT.off, checked: rule.enabled, onChange: () => switchRule(ctx, rule, input) });
  const input = toggle.querySelector('input');
  input.setAttribute('aria-label', rule.label);
  input.dataset.focus = `rule-${rule.id}`;
  return h('li.rule-row', null,
    markOnly(SEVERITY[rule.severity]),
    h('div', null, h('strong', null, rule.label), h('p.small.soft', null, rule.description)),
    rule.threshold ? h('span.row', null, h('span.small', null, TEXT.threshold(rule.value, rule.threshold.unit)), button(TEXT.changeThreshold, { small: true, variant: 'quiet', onclick: () => editThreshold(ctx, rule) })) : h('span'),
    toggle);
}

// ---- Page ----

function draw(ctx, data) {
  const { open, acked } = data;
  const places = (name, list) => listPager(ctx, { name, label: TEXT.tabs[name], list, shown: list.alerts.length });
  return pageFrame({
    title: TEXT.title,
    body: h('div.alerts', null, criticalNotice(data), tabs({
      label: TEXT.title,
      selected: ctx.query.tab,
      onSelect: (tab) => ctx.setQuery({ tab }),
      items: [
        { id: 'open', label: TEXT.tabs.open, count: open.total, draw: () => openTab(ctx, data), tools: () => [ackMany(ctx, open.alerts), places('open', open)] },
        { id: 'acked', label: TEXT.tabs.acked, count: acked.total, draw: () => ackedTab(acked.alerts), tools: () => places('acked', acked) },
        { id: 'rules', label: TEXT.tabs.rules, draw: () => h('div.scroll', { 'data-scroll': 'rules' }, h('p.rules-about.soft.small', null, TEXT.rulesText), rows(data.rules.map((rule) => ruleRow(ctx, rule)))) },
      ],
    })),
  });
}

export default {
  id: 'alerts',
  route: '/alerts',
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'alert' },
  styles: 'admin',
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
};
