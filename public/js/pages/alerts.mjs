// 警示: what AEON noticed, what it did about it, and the rules it watches with.
import { barChart } from '../plots.mjs';
import { rankBars } from '../charts.mjs';
import { button, emptyState, mark, markOnly, notice, pageFrame, panel, rows, table, tabs } from '../components.mjs';
import { worldActivity } from '../feeds.mjs';
import { openForm, switchField, numberField, textField } from '../forms.mjs';
import { confirmAction, openDrawer } from '../overlay.mjs';
import { countPerDay } from '../time-series.mjs';
import { formatMoment, h, timeAgo } from '../ui.mjs';
import { SEVERITY } from '../words.mjs';

const TEXT = {
  title: '警示',
  tabs: { open: '待處理', acked: '已處理', rules: '偵測規則' },
  noneOpen: '目前沒有需要處理的警示。',
  seeRules: '看偵測規則',
  noneAcked: '還沒有處理過的警示。',
  noHistory: '還沒有警示，有了就會畫在這裡。',
  perDay: '每天的警示',
  perRule: '哪一種最常出現',
  unit: ' 則',
  times: (count) => `發生 ${count} 次`,
  ack: '我知道了',
  ackTitle: '處理這則警示',
  ackDone: '警示處理好了。',
  note: '備註',
  noteHelp: '寫下你怎麼處理的，之後查得到。',
  quote: '看原文',
  quoteTitle: '觸發警示的原文',
  lesson: '審核心得',
  columns: { level: '等級', what: '發生什麼', where: '世界', note: '你的備註', when: '處理時間' },
  noNote: '沒有寫備註',
  wholeAeon: '整個紀元',
  pausedNow: (count) => `紀元暫停中。還有 ${count} 則嚴重警示沒處理，處理完才能恢復紀元。`,
  before: (count) => `有 ${count} 則嚴重警示沒處理。離整個紀元自動暫停`,
  after: '。暫停之後，要先處理完嚴重警示才能恢復。',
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
    other: '已記下來，沒有擋下任何動作',
  },
  extraRules: { ai_report: 'AI 主動回報', host_flag: '主持人提醒', text_cut: '內容太長沒檢查完' },
  ruleOther: '其他',
  threshold: (value, unit) => `滿 ${value} ${unit}`,
  changeThreshold: '改門檻',
  thresholdTitle: (label) => `「${label}」的門檻`,
  thresholdLabel: (unit) => `滿幾${unit}就發出警示`,
  thresholdHelp: (min, max) => `可以填 ${min} 到 ${max}。`,
  save: '儲存門檻',
  saved: '規則改好了。',
  watching: '偵測中',
  off: '已關閉',
  offTitle: (label) => `要關掉「${label}」嗎？`,
  offText: '這是嚴重等級的規則。關掉後，再發生同樣的事，紀元不會通知你，也不會自動暫停世界。',
  offAction: '關掉這條規則',
};

const LEVELS = ['critical', 'warn', 'info'];
const LEVEL_COLOR = { critical: 'var(--red)', warn: 'var(--amber-mark)', info: 'var(--waiting)' };
const MINUTE = 60_000;

// ---- Data ----

// The world's own log says whether this alert really stopped it.
async function wasPaused({ severity, world_id: id, summary, created_at: at }) {
  if (severity !== 'critical' || !id) return false;
  const { events } = await worldActivity(id);
  return events.some((event) => event.kind === 'world_paused' && event.actor.kind === 'system' && event.at >= at && event.data.reason.endsWith(summary));
}

function whatBaseDid(alert, paused, world) {
  if (paused) return world?.status === 'paused' ? TEXT.did.paused : TEXT.did.resumed;
  if (alert.detail.lesson_id) return TEXT.did.lesson;
  return TEXT.did[alert.rule] ?? TEXT.did.other;
}

async function load(ctx) {
  const [{ alerts }, { rules }, { settings }] = await Promise.all(['/alerts', '/rules', '/aeon/settings'].map((path) => ctx.api.get(path)));
  const overview = await ctx.readOverview();
  const worlds = new Map(overview.worlds.map((world) => [world.id, world]));
  const items = await Promise.all(alerts.map(async (alert) => {
    const world = worlds.get(alert.world_id);
    return {
      ...alert,
      world_name: world?.name,
      did: whatBaseDid(alert, await wasPaused(alert), world),
    };
  }));
  return { items, rules, limit: settings.auto_pause_minutes, paused: overview.aeon.paused, today: new Date().toDateString() };
}

// ---- Open alerts ----

const worldLink = ({ world_id: id, world_name: name }) => (name ? h('a.link', { href: `#/worlds/${id}` }, name) : TEXT.wholeAeon);

function acknowledge(ctx, alert) {
  openForm({
    title: TEXT.ackTitle,
    fields: [h('p.soft', null, alert.summary), textField({ name: 'note', label: TEXT.note, help: TEXT.noteHelp, optional: true, max: 500, lines: 3 })],
    action: TEXT.ack,
    done: TEXT.ackDone,
    onSubmit: async (values) => {
      await ctx.api.post(`/alerts/${alert.id}/ack`, values);
      await ctx.refresh();
    },
  });
}

function alertRow(ctx, alert) {
  const quote = alert.detail.text;
  return h('li.alert-row', null,
    mark(SEVERITY[alert.severity]),
    h('div.stack', null,
      h('strong', null, alert.summary),
      quote && h('q.clip.soft.small', null, quote),
      h('div.alert-facts.small.quiet', null,
        h('span', null, worldLink(alert)),
        alert.resident_id && h('span', null, h('a.link', { href: `#/residents/${alert.resident_id}` }, alert.resident_name)),
        timeAgo(alert.last_at),
        alert.count > 1 && h('span', null, TEXT.times(alert.count)),
        h('span.soft', null, alert.did))),
    h('div.row', null,
      quote && button(TEXT.quote, { variant: 'quiet', small: true, onclick: () => openDrawer({ title: TEXT.quoteTitle, body: h('p.prose', null, quote) }) }),
      alert.detail.lesson_id && button(TEXT.lesson, { small: true, href: '#/lessons' }),
      button(TEXT.ack, { small: true, onclick: () => acknowledge(ctx, alert) })));
}

function criticalNotice({ items, limit, paused }) {
  const urgent = items.filter(({ status, severity }) => status === 'open' && severity === 'critical');
  if (!urgent.length) return null;
  if (paused) return notice({ tone: 'red', text: TEXT.pausedNow(urgent.length) });
  const oldest = Math.min(...urgent.map((alert) => Date.parse(alert.created_at)));
  return notice({ tone: 'red', text: [TEXT.before(urgent.length), timeAgo(new Date(oldest + limit * MINUTE).toISOString()), TEXT.after] });
}

// ---- History ----

function dayChart(items) {
  const levels = LEVELS.toReversed().map((level) => ({ level, days: countPerDay(items.filter(({ severity }) => severity === level).map(({ created_at: at }) => at)) }));
  return barChart({
    label: TEXT.perDay, stacked: true, x: levels[0].days.map(({ label }) => label),
    series: levels.map(({ level, days }) => ({ name: SEVERITY[level].label, color: LEVEL_COLOR[level], values: days.map(({ value }) => value) })),
  });
}

function ruleBars(items, rules) {
  const names = { ...Object.fromEntries(rules.map(({ id, label }) => [id, label])), ...TEXT.extraRules };
  const groups = [...Map.groupBy(items, ({ rule }) => rule)].map(([rule, list]) => ({ label: names[rule] ?? TEXT.ruleOther, value: list.length, color: LEVEL_COLOR[list[0].severity] }));
  return rankBars(groups.toSorted((left, right) => right.value - left.value).slice(0, 6), { label: TEXT.perRule, unit: TEXT.unit });
}

function history({ items, rules }) {
  if (!items.length) return emptyState({ text: TEXT.noHistory });
  return h('div.alert-history', null, panel({ title: TEXT.perDay, body: dayChart(items) }), panel({ title: TEXT.perRule, scroll: true, body: ruleBars(items, rules) }));
}

function openTab(ctx, data, open) {
  const list = open.length ? rows(open.map((alert) => alertRow(ctx, alert))) : emptyState({ text: TEXT.noneOpen, action: button(TEXT.seeRules, { onclick: () => ctx.go('/alerts', { tab: 'rules' }) }) });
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
  const byLevel = (left, right) => LEVELS.indexOf(left.severity) - LEVELS.indexOf(right.severity);
  const open = data.items.filter(({ status }) => status === 'open').toSorted(byLevel);
  const acked = data.items.filter(({ status }) => status === 'acked');
  return pageFrame({
    title: TEXT.title,
    body: h('div.alerts', null, criticalNotice(data), tabs({
      label: TEXT.title,
      selected: ctx.query.tab,
      onSelect: (tab) => ctx.setQuery({ tab }),
      items: [
        { id: 'open', label: TEXT.tabs.open, count: open.length, draw: () => openTab(ctx, data, open) },
        { id: 'acked', label: TEXT.tabs.acked, count: acked.length, draw: () => ackedTab(acked) },
        { id: 'rules', label: TEXT.tabs.rules, draw: () => h('div.scroll', { 'data-scroll': 'rules' }, rows(data.rules.map((rule) => ruleRow(ctx, rule)))) },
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
