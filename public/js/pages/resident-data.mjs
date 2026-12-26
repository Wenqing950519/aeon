// What residents have done, read from the activity logs. Shared by the residents, resident and lessons pages.
import { describeAction } from '../activity.mjs';
import { aeonActivity, worldLog } from '../feeds.mjs';
import { outcomeOf } from '../rounds.mjs';
import { countPerDay, dayTrack } from '../time-series.mjs';

const TEXT = { skipped: '沒有交，這回合被略過', reported: (title) => `交回「${title}」的報告`, tasks: '每天完成的任務' };
const DECISIONS = ['decision', 'step'];

// A procurement step only counts as a finished task when it was the last one; a skipped round never does.
const describeDecision = (event, people) => ({
  resident: event.data.resident_id,
  world: event.world_id,
  round: event.round,
  at: event.at,
  outcome: outcomeOf(event.data),
  isTask: event.kind === 'step' ? Boolean(event.data.done) : !event.data.forced,
  text: event.data.forced ? TEXT.skipped : describeAction(event.data.action, people),
});

const describeReport = ({ data, at }) => ({ resident: data.resident_id, world: null, round: null, at, outcome: 'acted', isTask: true, text: TEXT.reported(data.title) });

// Everything done in these worlds and in assignments, from old to new.
export async function readWork(worlds) {
  const [aeon, ...feeds] = await Promise.all([aeonActivity(), ...worlds.map(worldLog)]);
  const decisions = feeds.flatMap(({ events, people }) => events.filter(({ kind }) => DECISIONS.includes(kind)).map((event) => describeDecision(event, people)));
  const reports = aeon.events.filter(({ kind, data }) => kind === 'assignment_reported' && data.resident_id).map(describeReport);
  return [...decisions, ...reports].toSorted((left, right) => left.at.localeCompare(right.at));
}

// Finished tasks per day, oldest first: [{ label: '12/26', value }]
export const tasksPerDay = (work) => countPerDay(work.filter(({ isTask }) => isTask).map(({ at }) => at));

export const taskTrack = (days, options) => dayTrack(days, { label: TEXT.tasks, color: 'var(--task)', ...options });
