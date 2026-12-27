// One world: its state and controls, the board of its template, its residents and what happened.
import { segmentBar } from '../charts.mjs';
import { mark, notice, pageFrame } from '../components.mjs';
import { worldActivity } from '../feeds.mjs';
import { isEpisode, progressTrack, worldState } from '../rounds.mjs';
import { h } from '../ui.mjs';
import { CONDITION, PERSON_STATUS } from '../words.mjs';
import { worldRounds } from './round-list.mjs';
import { whoDoes } from './task-words.mjs';
import { createBoard } from './world-board.mjs';
import { worldCapacity } from './world-capacity.mjs';
import { worldControls } from './world-controls.mjs';
import { logTabs } from './world-log.mjs';
import { peoplePanel } from './world-people.mjs';

const TEXT = {
  title: '世界', back: '所有世界', roundNow: '這回合', everyone: '居民的進度',
  round: '回合', ofRounds: (limit) => `/ ${limit}`, finished: '做完的居民',
  paused: (reason) => `世界暫停中：${reason}`,
  alerts: (count) => `${count} 則警示`,
};
const TRACK_HEIGHT = 40;
const SHARES = {
  submitted: 'var(--done)',
  working: 'var(--running)',
  waiting: 'var(--waiting)',
  skipped: 'var(--outline)',
  cancelled: 'var(--outline)',
  resting: 'var(--line-2)',
};

async function load(ctx) {
  const { id } = ctx.params;
  const [detail, { events }] = await Promise.all([ctx.api.get(`/worlds/${id}`), worldActivity(id)]);
  return { ...detail, events };
}

function roundStrip(ctx, { world, people }) {
  const [label, value, limit] = isEpisode(world) ? [TEXT.finished, world.progress.done, world.progress.all] : [TEXT.round, world.round, world.limits.max_rounds];
  const count = (status) => people.filter(({ round_status: own }) => own === status).length;
  const parts = Object.entries(SHARES).map(([status, color]) => ({ label: PERSON_STATUS[status].label, value: count(status), color })).filter((part) => part.value > 0);
  return h('div.round-strip', null,
    h('div', null, h('span.tiny.quiet', null, label), h('span.round-now.num', null, value, h('small', null, TEXT.ofRounds(limit)))),
    h('div.round-figure', null, progressTrack(world, { height: TRACK_HEIGHT, isAlone: true }), world.round > 0 && !isEpisode(world) && worldRounds(ctx, world)),
    world.round > 0 && h('div', null, h('span.tiny.quiet', null, isEpisode(world) ? TEXT.everyone : TEXT.roundNow), segmentBar(parts, { label: TEXT.roundNow })));
}

const alertLink = (count) => h('a.link', { href: '#/alerts' }, mark({ label: TEXT.alerts(count), mark: 'attention', tone: 'amber' }));

function draw(ctx, board, data) {
  const { world } = data;
  const study = world.research;
  ctx.setTitle(world.name);
  board.update({ ...data, reload: ctx.refresh });
  return pageFrame({
    title: world.name,
    crumb: { label: TEXT.back, href: '#/worlds' },
    aside: h('span.row.small.world-state', null, mark(worldState(world)), h('span.quiet', null, world.template_name), world.open_alerts > 0 && alertLink(world.open_alerts)),
    actions: worldControls(ctx, data),
    body: h('div.world', null,
      h('div.world-top', null, roundStrip(ctx, data),
        worldCapacity(ctx, data),
        study && h('div.study-label.row-wide', null,
          h('span', null, `研究副本 · ${CONDITION[study.condition]} · ${study.learning ? '可學習' : '固定記憶'} · 不改寫本人`)),
        whoDoes(data.helpers, { world: world.id }),
        world.status === 'paused' && notice({ tone: 'amber', text: TEXT.paused(world.pause_reason) })),
      board.node,
      h('div.world-side', null, peoplePanel(data), logTabs(ctx, data))),
  });
}

export default {
  id: 'world',
  parent: 'worlds',
  route: '/worlds/:id',
  title: TEXT.title,
  styles: 'worlds',
  render(ctx) {
    const board = createBoard();
    return ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, board, data) });
  },
};
