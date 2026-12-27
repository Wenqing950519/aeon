// Words and small facts about tasks that the queue, the single task and the world they belong to share.
import { describeAction, withNames } from '../activity.mjs';
import { isOwnComputer } from '../address.mjs';
import { avatar, entity } from '../components.mjs';
import { taskBrief } from '../life-brief.mjs';
import { h } from '../ui.mjs';
import { whoComes } from './who-comes.mjs';

const TEXT = {
  decision: (name) => `${name}的決定`,
  ruling: '主持人決定結果',
  round: (world, round) => `${world}，第 ${round} 回合`,
  forResident: (name) => `交辦給${name}`,
  forAnyone: '交辦任務，不指定居民',
  held: (minutes) => `還保留 ${minutes} 分鐘，沒交就讓給別人`,
  lastMinute: '保留時間剩不到 1 分鐘，沒交就讓給別人',
  steps: (count) => `做了 ${count} 步`,
};

export const isWaiting = ({ status }) => status === 'open';
export const isHeld = ({ status }) => status === 'claimed';
export const isDone = ({ status }) => status === 'done';

export function taskTitle(task) {
  if (task.kind === 'turn') return TEXT.decision(task.resident_name);
  return task.kind === 'host' ? TEXT.ruling : task.title;
}

export function taskPlace(task) {
  if (task.world_id) return TEXT.round(task.world_name, task.round);
  return task.resident_name ? TEXT.forResident(task.resident_name) : TEXT.forAnyone;
}

// What came back, in one line: the choice, how many steps, or the first words of the text.
export function taskOutcome({ outcome, people }) {
  const { action, steps, text } = outcome ?? {};
  if (steps !== undefined) return TEXT.steps(steps);
  if (action) return describeAction(action, people);
  return text && withNames(text, people);
}

// A resident's portrait, or the icon of what the task belongs to.
export const taskFace = (task) => (task.resident_id ? avatar({ name: task.resident_name, color: task.resident_color }) : h('span.task-face', null, entity(task.world_id ? 'world' : 'task')));

// Who will do what waits, for one world or for all of them. others: what else a person can do when nobody comes by itself.
export const whoDoes = (helpers, { world, others } = {}) => whoComes(helpers, {
  words: taskBrief({ origin: location.origin, local: isOwnComputer(location.hostname) }),
  invite: `#/connect?new=1${world ? `&world=${world}` : ''}`, others,
});

// people: { code: { name } } as the API gives it, to { code: name }
export const namesOf = (people) => Object.fromEntries(Object.entries(people).map(([code, { name }]) => [code, name]));

// Which of the four ways finished it, a key of VIA.
export const viaOf = ({ done_by: doneBy }) => doneBy?.via ?? null;

const MINUTE = 60_000;

// Whole minutes, so a live region redraws once a minute and not on every refresh.
export const minutesLeft = ({ lease_until: until }) => (until ? Math.max(0, Math.floor((new Date(until) - Date.now()) / MINUTE)) : null);

export const holdText = (minutes) => (minutes ? TEXT.held(minutes) : TEXT.lastMinute);
