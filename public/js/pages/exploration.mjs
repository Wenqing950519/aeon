// The server decides when work can begin and end. The clock only displays its last answer.
import { button, copyField, emptyState, facts, loading, notice } from '../components.mjs';
import { explorationBrief } from '../exploration-brief.mjs';
import { selectField } from '../forms.mjs';
import { createRegion } from '../live.mjs';
import { confirmAction, openDrawer, runAction, toast } from '../overlay.mjs';
import { isResearch } from '../space.mjs';
import { loadStyles } from '../styles.mjs';
import { fill, formatDate, h } from '../ui.mjs';
import { capabilityTable } from './exploration-capability.mjs';
import { explorationForm } from './exploration-form.mjs';
import { explorationReport } from './exploration-report.mjs';

const loadExploration = async () => loadStyles('exploration');

const title = '開始限時探索';
const labels = { waiting: '等待雲端接入', active: '探索中', wrapping: '收尾中', ended: '探索已結束' };
const reasons = {
  deadline: '依時限結束', stopped: '立即停止', early_wrap: '提前收尾', budget_end: '步數用完',
  revoked: '連線已收回', expired: '連線已失效', never_started: '未啟動',
};
const path = (id) => `/explorations/${encodeURIComponent(id)}`;
const read = (ctx, api) => ctx.api.get(api, { signal: ctx.signal });

async function configure(ctx, buttonNode, previous) {
  await runAction(buttonNode, async () => {
    const [life, { era }, settings] = await Promise.all([
      read(ctx, '/life'), read(ctx, '/eras/living'), previous || read(ctx, '/explorations').then(({ sessions }) => sessions[0]),
      loadExploration(),
    ]);
    if (ctx.signal.aborted) return;
    if (!life.residents.length) throw new Error('還沒有可選的居民，請先加入居民。');
    const batches = new Map(era.members.map(({ id, batch }) => [id, batch]));
    const residents = life.residents.map((r) => ({ ...r, batch: batches.get(r.resident_id) }));
    const defaults = previous ?? { ...settings, search: false, instructions: {} };
    explorationForm(ctx, { ...life, residents }, defaults, (made) => showSession(ctx, made.session.id, made));
  });
}

function completion(start, reason) {
  return h('p.soft', null, !start && reason !== 'never_started' && '未啟動 · ', reasons[reason] ?? '已截止');
}

function waitingText(session) {
  const { server_now: now, remaining_seconds: seconds, minutes } = session;
  if (seconds >= minutes * 60) return `首次領到居民才開始計時，共 ${minutes} 分鐘。關閉網頁不影響計時。`;
  const wrap = new Date(Date.parse(now) + (seconds - Math.min(600, seconds / 10)) * 1000);
  return `若現在領到居民，因連線即將失效，最多可用 ${Math.floor(seconds / 60)} 分鐘，預計 ${formatDate(wrap)} 開始收尾。`;
}

function used(session) {
  const { steps_used, step_limit, funded, grant_used, grant, parallelism, web_used, web_limit, reading_hint } = session;
  return [
    ['已用步數', `${steps_used} / ${Math.min(funded, step_limit)} 步`],
    !session.time_first && grant > 0 && ['其中本場加給', `已用 ${grant_used} 步，每位最多 ${grant} 步`],
    ['同時最多', `${parallelism} 位`],
    ['網路次數', `${web_used} / ${web_limit} 次`],
    reading_hint && ['本場閱讀方向', reading_hint],
  ];
}

function progress(session) {
  const { status, started_at: start, paused, reason, ended_at: end, settled_at: settled, last_seen: seen } = session;
  const ended = status === 'ended';
  const waiting = status === 'waiting';
  return h('section.stack', null,
    h('div.row-wide', null, h('h3', null, labels[status]), !waiting && !ended && h('strong.num.explore-clock')),
    paused && !ended && notice({ tone: 'amber', text: start ? '紀元暫停中，時間仍會計算。' : '紀元暫停中，恢復運作後才能領取居民。' }),
    waiting && h('p.soft', null, waitingText(session)),
    ended && completion(start, reason),
    facts([
      ['建立時間', formatDate(session.created_at)],
      waiting && session.code_until && ['代碼有效至', formatDate(session.code_until)],
      waiting && ['連線有效至', formatDate(session.expires_at)],
      start && ['開始時間', formatDate(start)],
      session.wrap_at && (!end || end >= session.wrap_at) && ['收尾時間', formatDate(session.wrap_at)],
      !waiting && [ended ? '截止時間' : '預定結束', formatDate(end ?? session.ends_at)],
      settled && ['報告產生時間', formatDate(settled)],
      ['最後連線', seen ? formatDate(seen) : '尚未連線'],
      ['已參與', `${session.participant_count} / ${session.resident_ids.length} 位`],
      ...used(session),
    ]));
}

function countdown(node, seconds, since) {
  const clock = node.querySelector('.explore-clock');
  if (!clock) return;
  const left = Math.max(0, seconds - Math.floor((performance.now() - since) / 1000));
  const parts = [Math.floor(left / 3600), Math.floor(left / 60) % 60, left % 60];
  clock.textContent = left ? `剩餘 ${parts.map((x) => String(x).padStart(2, '0')).join(':')}` : '已截止，等待確認';
}

function invite(session, code) {
  if (session.status === 'wrapping') return h('p.small.soft', null, session.reason === 'budget_end'
    ? '步數用完，只能交回已經選好的行動。' : '已停止新增探索，只能交回已經選好的行動。');
  if (session.code_until && session.code_until <= session.server_now) return h('p.small.soft', null, '一次性代碼已過期，請重新拿代碼。');
  if (!code && session.code_until) return h('p.small.soft', null, '原代碼只顯示一次。若沒有保留接入說明，請重新拿代碼。');
  return h('div.stack', null,
    h('p.small.soft', null, code ? '含一次性代碼，只交給這次要接上的 AI。關閉後不會再顯示代碼。' : '使用已接上的連線繼續。換用其他工具可重新拿代碼。'),
    copyField(explorationBrief(session, code, location.origin), { what: '接入說明' }));
}

async function autoCopy(session, code) {
  try {
    await navigator.clipboard.writeText(explorationBrief(session, code, location.origin));
    toast('已複製接入說明。');
  } catch {
    toast('未能自動複製，請按「複製接入說明」。', { tone: 'red' });
  }
}

const confirms = {
  stop: { title: '立即停止這場探索？', action: '確認停止', danger: true,
    text: '停止新增工作，只用已保存的紀錄產生報告。已送到雲端的請求可能仍會計費。' },
  renew: { title: '重新拿代碼？', action: '確認更換', danger: true,
    text: '舊代碼和原本的連線會立刻失效，進行中的工作可能中斷。時間和額度不會重算。' },
};

function showSession(ctx, id, made) {
  let code;
  let validUntil;
  const panel = h('div.explore.stack', null, loading());
  let session = made?.session;
  let since = performance.now();
  let snapshot;
  let requested = false;
  const tick = () => countdown(panel, session?.remaining_seconds, since);
  const clock = setInterval(tick, 1000);
  function stopWatching() {
    code = null;
    clearInterval(clock);
    ctx.regions.delete(view);
  }
  const overlay = openDrawer({ title: '限時探索', width: 580, body: panel, onClose: stopWatching });
  function accept(next) {
    if (!overlay.node.open) return;
    code = next.code;
    validUntil = next.session.code_until;
    overlay.lock();
    autoCopy(next.session, code);
  }
  async function act(op, node) {
    if (confirms[op] && !await confirmAction(confirms[op])) return;
    await runAction(node, async () => {
      const result = await ctx.api.post(`${path(id)}/${op}`, {});
      if (op === 'renew') accept(result);
      await ctx.refresh();
    });
  }
  function buttons(data) {
    const control = (label, op, variant) => button(label, { variant, onclick: (node) => act(op, node) });
    if (data.status === 'ended') return button('接續這批居民', { variant: 'primary', onclick: (node) => {
      overlay.close();
      configure(ctx, node, data);
    } });
    return h('div.row', null, data.status === 'active' && control('提前收尾', 'wrap'), control('立即停止', 'stop', 'danger'),
      data.status !== 'wrapping' && control('重新拿代碼', 'renew', 'quiet'));
  }
  async function load() {
    const manual = requested;
    requested = false;
    if (!manual) {
      const { sessions } = await read(ctx, '/explorations');
      const current = sessions.find((row) => row.id === id);
      if (current && current.status !== 'ended') return { session: current };
    }
    return read(ctx, path(id));
  }
  function currentReport(ended) {
    const when = snapshot?.session.server_now;
    const ask = (node) => runAction(node, async () => { requested = true; await view.refresh(); });
    return [
      !ended && button(when ? '更新目前進展' : '查看目前進展', { onclick: ask }),
      !ended && h('p.small.soft', null, when ? `以下進展截至 ${formatDate(when)}。` : '查看進展可核對接通紀錄與實際使用次數。'),
      capabilityTable(snapshot?.report.capabilities ?? session.capabilities ?? {}, session.search_scope),
      snapshot && explorationReport(snapshot.report, ended),
    ];
  }
  const view = createRegion({
    load,
    draw: (data) => {
      session = data.session;
      if (data.report) snapshot = data;
      since = performance.now();
      if (!session.code_until || session.code_until !== validUntil || session.code_until <= session.server_now) code = null;
      if (session.status === 'ended') stopWatching();
      queueMicrotask(tick);
      return h('div.stack', null, progress(session), buttons(session),
        session.status !== 'ended' && invite(session, code),
        currentReport(session.status === 'ended'));
    },
  });
  fill(panel, view.node);
  ctx.regions.add(view);
  if (made) accept(made);
  view.refresh();
  return overlay;
}

async function historyDrawer(ctx, node) {
  await runAction(node, async () => {
    const [{ sessions }] = await Promise.all([read(ctx, '/explorations'), loadExploration()]);
    if (ctx.signal.aborted) return;
    if (!sessions.length) return openDrawer({ title: '探索紀錄', body: emptyState({ text: '還沒有限時探索的紀錄。' }) });
    function open(id) {
      const overlay = showSession(ctx, id);
      if (sessions.length === 1) return;
      const chooser = selectField({ name: 'session', label: '選擇場次', value: id, options: sessions.map((s, i) => ({
        value: s.id, label: `最近第 ${i + 1} 場 · ${formatDate(s.created_at)} · ${s.resident_ids.length} 位`,
      })) });
      chooser.addEventListener('change', (event) => { overlay.close(); open(event.target.value); });
      overlay.node.querySelector('.explore').prepend(chooser);
    }
    open(sessions[0].id);
  });
}

export const exploreButton = (ctx) => button(title, { icon: 'start', variant: 'primary', onclick: (node) => configure(ctx, node) });

export function explorationActions(ctx, hasPeople) {
  if (isResearch) return [];
  if (ctx.query.exploration) {
    const id = ctx.query.exploration;
    ctx.setQuery({ exploration: null });
    loadExploration().then(() => { if (!ctx.signal.aborted) showSession(ctx, id); });
  }
  return [
    button('探索紀錄', { onclick: (node) => historyDrawer(ctx, node) }),
    hasPeople && exploreButton(ctx),
  ];
}
