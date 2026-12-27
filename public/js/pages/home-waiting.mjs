// What waits for the admin, the most serious first. Each line has the button that settles it.
import { button, markOnly, panel, rows } from '../components.mjs';
import { fill, formatNumber, h } from '../ui.mjs';
import { SEVERITY } from '../words.mjs';

const TEXT = {
  title: '等你處理', all: '看全部', fewer: '只看最急的',
  more: (count) => `另外還有 ${count} 件，處理完上面的就會出現。`, paused: '恢復運作後才能按',
};
const FIRST = 3;

// What the admin can do about each kind: a link, or a command that finishes the job right here.
const FIXES = {
  alert: { label: '看警示', path: () => '#/alerts' },
  pending_lesson: { label: '審核心得', path: () => '#/lessons' },
  memory_full: { label: '交辦整理', path: (id) => `#/tasks?new=tidy&resident=${id}` },
  memory_tidy: { label: '看整理結果', path: (id, { task_id: task }) => `#/tasks/${task}` },
  comparison_draft: { label: '看比較', path: (id) => `#/residents/${id}?tab=lab` },
  world_draft: { label: '開始', command: 'start', done: '世界開始了。' },
  world_paused: { label: '恢復', command: 'resume', done: '世界恢復進行了。' },
  world_limit: { label: '看世界', path: (id) => `#/worlds/${id}` },
  world_ready: { label: '結算這一回合', command: 'settle', done: '這一回合結算好了。' },
  world_host: { label: '決定結果', path: (id) => `#/worlds/${id}` },
  world_idle: { label: '開始下一回合', command: 'open-round', done: '下一回合開始了。' },
};

function waitingRow(ctx, item, paused) {
  const { kind, severity, target_id: id, text } = item;
  const { label, path, command, done } = FIXES[kind];
  const act = (node) => ctx.act(node, () => ctx.api.post(`/worlds/${id}/${command}`), { done });
  const fix = path ? button(label, { small: true, href: path(id, item) }) : button(label, { small: true, onclick: act, disabled: paused, title: paused ? TEXT.paused : null });
  fix.dataset.focus = `${kind}-${id}`;
  return h('li', null, markOnly(SEVERITY[severity]), h('span.grow.clip-2', { title: text }, text), fix);
}

// state.showsAll outlives a redraw. The title can take the focus, for whoever comes here to see this list.
export function waiting(ctx, { attention: { items, total }, paused }, state) {
  if (!total) return null;
  const node = h('div.home-waiting');
  function draw() {
    const shown = state.showsAll ? items : items.slice(0, FIRST);
    const rest = total - items.length;
    const toggle = items.length > FIRST && button(state.showsAll ? TEXT.fewer : TEXT.all, { small: true, variant: 'quiet', onclick: () => { state.showsAll = !state.showsAll; draw(); } });
    if (toggle) Object.assign(toggle.dataset, { focus: 'waiting-all' });
    const lines = shown.map((item) => waitingRow(ctx, item, paused));
    if (state.showsAll && rest > 0) lines.push(h('li', null, h('span.small.quiet', null, TEXT.more(formatNumber(rest)))));
    const list = panel({ title: `${TEXT.title} (${formatNumber(total)})`, tools: [toggle].filter(Boolean), body: rows(lines) });
    list.querySelector('h2').tabIndex = -1;
    fill(node, list);
  }
  draw();
  return node;
}
