// What the activity log of one world says about its rounds: a column per round, and how far the current round has come.
// Every page that shows a world uses this, so a round looks and reads the same everywhere.
import { legend, track } from './charts.mjs';
import { ROUND_STATUS, WORLD_STATUS } from './words.mjs';

const TEXT = {
  acted: '有行動', passed: '先不動', skipped: '被略過', steps: '走了幾步',
  round: (number) => `第 ${number} 回合`,
  rounds: (name) => `「${name}」每回合的決定`,
  episode: (name) => `「${name}」每位居民走了幾步`,
};
const LONGEST = 40;
const OUTCOMES = {
  acted: { label: TEXT.acted, color: 'var(--world)' },
  passed: { label: TEXT.passed, color: 'color-mix(in oklab, var(--world) 42%, var(--surface))' },
  skipped: { label: TEXT.skipped, color: 'var(--waiting)' },
};

export const isEpisode = (world) => world.template_mode === 'episode';
export const outcomeLegend = () => legend(Object.values(OUTCOMES));

// How the world stands, for mark(). While it runs, the round says more than 進行中 does.
export const worldState = (world) => (world.status === 'running' && !isEpisode(world) ? ROUND_STATUS[world.round_status] : WORLD_STATUS[world.status]);

// data of a decision or step: 'acted', 'passed' or 'skipped'
export const outcomeOf = ({ forced, action }) => (forced && 'skipped') || (action?.kind === 'pass' ? 'passed' : 'acted');

function slotState(world, number) {
  if (number > world.round) return 'open';
  return number === world.round && world.round_status !== 'idle' && world.status !== 'finished' ? 'now' : 'past';
}

// counts: { acted, passed, skipped }
const outcomeParts = (counts) => Object.entries(OUTCOMES).map(([id, outcome]) => ({ ...outcome, value: counts[id] ?? 0 }));

function readRounds(world, events) {
  const last = world.limits.max_rounds;
  const first = Math.max(1, Math.min(world.round - LONGEST + 2, last - LONGEST + 1));
  const slots = [];
  for (let number = first; number <= Math.min(last, first + LONGEST - 1); number += 1) {
    slots.push({ number, state: slotState(world, number), counts: { acted: 0, passed: 0, skipped: 0 } });
  }
  for (const { kind, round, data } of events) {
    const slot = kind === 'decision' && slots[round - first];
    if (slot) slot.counts[outcomeOf(data)] += 1;
  }
  return slots;
}

function readSteps(events, people) {
  const residents = new Map(Object.values(people).map(({ resident_id: id, name }) => [id, { name, steps: 0, state: 'open' }]));
  for (const { kind, data } of events) {
    const resident = kind === 'step' && residents.get(data.resident_id);
    if (!resident) continue;
    resident.steps += 1;
    resident.state = data.done ? 'past' : 'now';
  }
  return [...residents.values()];
}

// Plain data, so a live region can compare it. done and all count the residents of the current round.
export function readProgress(world, { events, people }) {
  if (isEpisode(world)) {
    const slots = readSteps(events, people);
    return { slots, done: slots.filter(({ state }) => state === 'past').length, all: slots.length };
  }
  const own = events.filter(({ round }) => round === world.round);
  return {
    slots: readRounds(world, events),
    done: own.filter(({ kind, data }) => kind === 'decision' && !data.forced).length,
    all: own.find(({ kind }) => kind === 'round_opened')?.data.awake.length ?? null,
  };
}

export function progressTrack(world, { slots }, height) {
  if (isEpisode(world)) {
    const columns = slots.map(({ name, steps, state }) => ({ label: name, state, parts: [{ label: TEXT.steps, value: steps, color: 'var(--world)' }] }));
    return track(columns, { label: TEXT.episode(world.name), height });
  }
  const columns = slots.map(({ number, state, counts }) => ({ label: TEXT.round(number), state, parts: outcomeParts(counts) }));
  return track(columns, { label: TEXT.rounds(world.name), height, full: world.residents });
}

// What one resident did in each round so far. outcomes: [{ round, outcome }]
export const personTrack = (world, outcomes, options) => track(Array.from({ length: world.round }, (_, index) => {
  const own = outcomes.filter(({ round }) => round === index + 1).map(({ outcome }) => outcome);
  const counts = Object.fromEntries(Object.keys(OUTCOMES).map((id) => [id, own.filter((outcome) => outcome === id).length]));
  return { label: TEXT.round(index + 1), state: world.status === 'running' && index + 1 === world.round ? 'now' : 'past', parts: outcomeParts(counts) };
}), options);
