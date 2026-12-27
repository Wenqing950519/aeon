// How far a world has come, kept with the world itself. Each entry of the activity log that moves a world on is counted
// here in the same commit, so a list of worlds never has to read a log. FILL in store/schema.mjs says the same in SQL,
// for worlds from before this was kept.
//
// rounds: [round, how many had a turn, how many acted, passed, were skipped], the latest rounds only.
// alone:  { seat: [steps, 1 once finished] }, for worlds where everybody works on their own.
import { outcomeOf } from '../../public/js/activity.mjs';

export const LATEST_ROUNDS = 40;
const PLACE = { acted: 2, passed: 3, skipped: 4 };

function countDecision({ rounds, alone }, { round, data }) {
  const place = PLACE[outcomeOf(data)];
  return { alone, rounds: rounds.map((row) => (row[0] === round ? row.with(place, row[place] + 1) : row)) };
}

const MOVES = {
  round_opened: ({ rounds, alone }, { round, data }) => ({ alone, rounds: [...rounds, [round, data.awake?.length ?? 0, 0, 0, 0]].slice(-LATEST_ROUNDS) }),
  decision: countDecision,
  step: ({ rounds, alone }, { data }) => ({ rounds, alone: { ...alone, [data.seat]: [(alone[data.seat]?.[0] ?? 0) + 1, data.done ? 1 : 0] } }),
};

function read(progress) {
  const { rounds, alone } = progress ? JSON.parse(progress) : { rounds: [], alone: {} };
  return { alone, rounds: rounds.sort(([left], [right]) => left - right) };
}

// The progress after these entries of its log, oldest first. Null as long as nothing moved.
export function progressAfter(progress, events) {
  const moves = events.filter(({ kind }) => Object.hasOwn(MOVES, kind));
  return moves.length ? JSON.stringify(moves.reduce((now, event) => MOVES[event.kind](now, event), read(progress))) : progress;
}

// For the pages. done and all count the residents of the current round, or everybody where there are no rounds.
// There, begun counts the ones who took at least one step.
export function describeProgress({ progress, round }, seats) {
  const { rounds, alone } = read(progress);
  if (seats) {
    const begun = Object.values(alone);
    return { alone: seats.map((seat) => alone[seat] ?? [0, 0]), begun: begun.length, done: begun.filter(([, finished]) => finished).length, all: seats.length };
  }
  const [, all = null, acted = 0, passed = 0] = rounds.find(([number]) => number === round) ?? [];
  return { rounds, done: acted + passed, all };
}
