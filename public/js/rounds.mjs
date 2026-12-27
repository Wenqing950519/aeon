// How far a world has come: a column per round, or per resident where everybody works on their own. Every page that shows
// a world uses this, so a round looks and reads the same everywhere. AEON counts the latest rounds; see `progress` in
// the API. The rounds before them are counted from the log, by the same rule.
import { outcomeOf } from './activity.mjs';
import { legend, segmentBar, track } from './charts.mjs';
import { h } from './ui.mjs';
import { PERSON_STATUS, ROUND_STATUS, WORLD_STATUS } from './words.mjs';

const TEXT = {
  acted: '有行動', passed: '先不動', skipped: '被略過', steps: '走了幾步',
  round: (number) => `第 ${number} 回合`,
  rounds: (name) => `「${name}」每回合的決定`,
  episode: (name) => `「${name}」每位居民走了幾步`,
  done: '做完', begun: '進行中', open: '還沒開始', undecided: '還沒決定',
};
const LONGEST = 40;
const OUTCOMES = {
  acted: { label: TEXT.acted, color: 'var(--world)' },
  passed: { label: TEXT.passed, color: 'color-mix(in oklab, var(--world) 42%, var(--surface))' },
  skipped: { label: TEXT.skipped, color: 'var(--waiting)' },
};

export const isEpisode = (world) => world.template_mode === 'episode';

// Names in a sentence. A long list only says how many there are.
export const nameSome = (names, most = 4) => (names.length > most ? `${names.slice(0, most - 1).join('、')}等 ${names.length} 位` : names.join('、'));
export const outcomeLegend = () => legend(Object.values(OUTCOMES));

// The words and the colour of one outcome, or of all of them as the columns of a table.
export const outcomeMark = (id) => h('span.mark', null, h('span.key', { style: { '--c': OUTCOMES[id].color } }), OUTCOMES[id].label);
export const OUTCOME_COLUMNS = Object.keys(OUTCOMES).map((id) => ({ label: OUTCOMES[id].label, number: true, cell: (round) => round[id] }));

// Every round there has been, the latest first: [{ round, acted, passed, skipped }]
export function countRounds(events) {
  const rounds = new Map();
  for (const { kind, round, data } of events) {
    if (kind === 'round_opened') rounds.set(round, { round, acted: 0, passed: 0, skipped: 0 });
    if (kind === 'decision') rounds.get(round)[outcomeOf(data)] += 1;
  }
  return [...rounds.values()].reverse();
}

// How the world stands, for mark(). While it runs, the round says more than 進行中 does.
export const worldState = (world) => (world.status === 'running' && !isEpisode(world) ? ROUND_STATUS[world.round_status] : WORLD_STATUS[world.status]);

function slotState(world, number) {
  if (number > world.round) return 'open';
  return number === world.round && world.round_status !== 'idle' && world.status !== 'finished' ? 'now' : 'past';
}

const numbers = (first, last) => Array.from({ length: Math.max(0, last - first + 1) }, (_, index) => first + index);

// counts: { acted, passed, skipped }
const outcomeParts = (counts) => Object.entries(OUTCOMES).map(([id, outcome]) => ({ ...outcome, value: counts[id] ?? 0 }));

function roundSlots(world) {
  const last = world.limits.max_rounds;
  const first = Math.max(1, Math.min(world.round - LONGEST + 2, last - LONGEST + 1));
  const known = new Map(world.progress.rounds.map(([round, , acted, passed, skipped]) => [round, { acted, passed, skipped }]));
  return numbers(first, Math.min(last, first + LONGEST - 1)).map((number) => ({ label: TEXT.round(number), state: slotState(world, number), parts: outcomeParts(known.get(number) ?? {}) }));
}

const stateOf = ({ steps, finished }) => (finished ? 'past' : steps ? 'now' : 'open');

// A world with so many residents that nobody could be told apart only says how many are done.
function aloneFigure({ name, progress: { alone, begun, done, all } }, options) {
  const label = TEXT.episode(name);
  if (alone) return track(alone.map((person) => ({ label: person.name, state: stateOf(person), parts: [{ label: TEXT.steps, value: person.steps, color: 'var(--world)' }] })), { label, isByTime: false, ...options });
  return segmentBar([
    { label: TEXT.done, value: done, color: 'var(--done)' },
    { label: TEXT.begun, value: begun - done, color: 'var(--running)' },
    { label: TEXT.open, value: all - begun, color: 'var(--waiting)' },
  ], { label });
}

// options: { height, isAlone } as in track().
export const progressTrack = (world, options) =>
  (isEpisode(world) ? aloneFigure(world, options) : track(roundSlots(world), { label: TEXT.rounds(world.name), full: world.residents, ...options }));

// What one resident did in the latest rounds of a world. rounds: [[round, 'acted' | 'passed' | 'skipped'], …]
export function personTrack(world, rounds, options) {
  const known = new Map(rounds);
  return track(numbers(Math.max(1, world.round - LONGEST + 1), world.round).map((number) => {
    const outcome = OUTCOMES[known.get(number)];
    const isNow = world.status === 'running' && number === world.round;
    return { label: TEXT.round(number), state: isNow ? 'now' : 'past', parts: outcome ? [{ ...outcome, value: 1 }] : [], says: outcome?.label ?? (isNow ? TEXT.undecided : PERSON_STATUS.resting.label) };
  }), options);
}
