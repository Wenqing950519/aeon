import { describeActivity } from '../activity.mjs';

const RECENT_LIMIT = 5;
const FRESH_EVENT = 12_000;
const MOTION_DURATION = 3_000;
const MARKET = new Set(['buy', 'catalog', 'quote', 'commit', 'orders', 'finish']);
const SIGNAL = new Set(['message', 'board', 'handoff']);
const STEPS = new Set(['catalog', 'quote', 'commit', 'orders']);
const TASK_EVENTS = new Set(['decision', 'step', 'ruling', 'assignment_reported', 'lease_expired', 'assignment_created', 'assignment_cancelled', 'action_refused']);

function taskActivity({ kind, data }) {
  if (data.forced) return { label: '略過', tone: 'waiting', action: null };
  if (kind === 'lease_expired') return { label: '放回等待', tone: 'waiting', action: null };
  if (kind === 'assignment_cancelled') return { label: '取消', tone: 'waiting', action: null };
  const done = ['decision', 'ruling', 'assignment_reported'].includes(kind) || (kind === 'step' && Boolean(data.done));
  const step = data.action?.kind;
  const site = kind === 'assignment_reported' || SIGNAL.has(step) ? 'signal' : MARKET.has(step) ? 'market' : 'tower';
  const action = done ? 'finish' : kind === 'step' && STEPS.has(step) ? step : null;
  return { label: done ? '已完成' : '任務活動', tone: done ? 'done' : 'neutral', site, action: data.observation?.ok === false ? null : action };
}

// tasks: how many there are by status. recent: the latest entries of the activity logs.
export function islandSnapshot({ paused, tasks, recent }) {
  const events = recent.filter(({ kind }) => TASK_EVENTS.has(kind)).map((event) => ({
    key: `${event.world_id}/${event.seq}/${event.at}`,
    at: event.at,
    world: event.world_name,
    text: describeActivity(event, event.people).text,
    ...taskActivity(event),
  }));
  return { paused, counts: tasks, events: events.slice(0, RECENT_LIMIT) };
}

export function newestIslandCue(previous, next, now) {
  const seen = new Set(previous?.events.map(({ key }) => key));
  const event = next.events.find(({ action, key, at }) => {
    const age = now - Date.parse(at);
    return action && !seen.has(key) && age >= 0 && age <= FRESH_EVENT;
  });
  return event ? { ...event, starts: now } : null;
}

export function islandFrame(cue, { now, time, playing, reduced }) {
  const age = cue ? now - cue.starts : null;
  const active = playing && !reduced && cue && age >= 0 && age < MOTION_DURATION;
  const site = active ? cue.site : 'idle';
  return {
    time, phase: active ? age / MOTION_DURATION : 0, site, from: site,
    action: active ? cue.action : 'idle', playing: playing && !reduced, reduced, compact: true,
  };
}
