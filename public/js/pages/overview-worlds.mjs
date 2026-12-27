// One line per world: where it stands, and what its residents did in every round so far.
import { mark } from '../components.mjs';
import { isEpisode, progressTrack, worldState } from '../rounds.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  round: (now, limit) => `第 ${now} / ${limit} 回合`,
  noRound: (limit) => `共 ${limit} 回合`,
  alone: (done, all) => `${done} / ${all} 位做完`,
};

function progressText(world) {
  if (isEpisode(world)) return TEXT.alone(world.progress.done, world.progress.all);
  return world.round ? TEXT.round(world.round, world.limits.max_rounds) : TEXT.noRound(world.limits.max_rounds);
}

export const worldRow = (world) => h('a.overview-row', { href: `#/worlds/${world.id}`, 'data-focus': world.id },
  h('div.overview-name', null, h('span.strong.clip', null, world.name), h('span.tiny.quiet.clip', null, world.research && '研究副本 · ', world.template_name)),
  progressTrack(world),
  h('div.overview-state', null, h('span.small', null, mark(worldState(world))), h('span.tiny.quiet', null, progressText(world))));
