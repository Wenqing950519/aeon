// Every round there has been, however long ago, as a table beside the page: of a world how many residents did what, of
// one resident what they decided. The small charts only have room for the latest rounds, and only for how many.
import { outcomeOf } from '../activity.mjs';
import { button, mark, table } from '../components.mjs';
import { worldActivity } from '../feeds.mjs';
import { countRounds, OUTCOME_COLUMNS, outcomeMark } from '../rounds.mjs';
import { h } from '../ui.mjs';
import { TASK_STATUS } from '../words.mjs';
import { openList, PAGE, readTasks } from './paging.mjs';
import { taskOutcome } from './task-words.mjs';

const TEXT = {
  open: '每一回合', of: (name) => `「${name}」的`, ofPerson: (person, name) => `${person}在「${name}」的`,
  round: '回合', number: (number) => `第 ${number} 回合`, turn: '這回合', did: '做了什麼', see: '看這件任務',
};

// who: whose rounds they are, in front of the words on the button, for people who only hear the button.
const roundsButton = (who, onclick) => button([h('span.sr-only', null, who), TEXT.open], { icon: 'table', variant: 'quiet', small: true, onclick });

// Pressing a round shows what happened in it, in the log on the page of the world.
const worldColumns = ({ id }) => [
  { label: TEXT.round, cell: ({ round }) => h('a.link', { href: `#/worlds/${id}?round=${round}` }, TEXT.number(round)) },
  ...OUTCOME_COLUMNS,
];

export const worldRounds = (ctx, world) => roundsButton(TEXT.of(world.name), () => openList(ctx, {
  title: TEXT.of(world.name) + TEXT.open,
  async read(from) {
    const rounds = countRounds((await worldActivity(world.id)).events);
    return { items: rounds.slice(from, from + PAGE), from, total: rounds.length };
  },
  draw: (rounds) => table({ label: TEXT.open, columns: worldColumns(world), rows: rounds }),
}));

// What came of a round looks the way it does in the chart. A round that is still going on has the state of its task.
const outcomeAt = ({ status, outcome }) => (status === 'done' ? outcomeOf(outcome) : status === 'skipped' && status);
const TURN_COLUMNS = [
  { label: TEXT.round, cell: ({ round }) => h('span.num', null, round) },
  { label: TEXT.turn, cell: (task) => (outcomeAt(task) ? outcomeMark(outcomeAt(task)) : mark(TASK_STATUS[task.status])) },
  { label: TEXT.did, cell: (task) => h('a.link', { href: `#/tasks/${task.id}` }, taskOutcome(task) || TEXT.see) },
];

export const residentRounds = (ctx, resident, world) => roundsButton(TEXT.ofPerson(resident.name, world.name), () => openList(ctx, {
  title: TEXT.ofPerson(resident.name, world.name) + TEXT.open, width: 620,
  read: (from) => readTasks(ctx, { resident: resident.id, world: world.id, kind: 'turn', from }),
  draw: (tasks) => table({ label: TEXT.open, columns: TURN_COLUMNS, rows: tasks }),
}));
