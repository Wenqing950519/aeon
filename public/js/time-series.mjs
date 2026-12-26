// Counting moments per day or per hour, and the small day chart that several pages show.
import { track } from './charts.mjs';

const RECENT_DAYS = 14;
const HOURS = 24;

const count = (times, isWithin) => times.filter((at) => isWithin(new Date(at))).length;

// times: ISO strings or milliseconds. Oldest first: [{ label: '12/26', value }]
export function countPerDay(times, days = RECENT_DAYS) {
  return Array.from({ length: days }, (_, index) => {
    const date = new Date();
    date.setDate(date.getDate() - (days - 1 - index));
    return { label: `${date.getMonth() + 1}/${date.getDate()}`, value: count(times, (at) => at.toDateString() === date.toDateString()) };
  });
}

export function countPerHour(times, hours = HOURS) {
  return Array.from({ length: hours }, (_, index) => {
    const date = new Date();
    date.setHours(date.getHours() - (hours - 1 - index), 0, 0, 0);
    const end = date.getTime() + 3_600_000;
    return { label: `${date.getHours()}:00`, value: count(times, (at) => at >= date && at.getTime() < end) };
  });
}

// One slot per day on a quiet baseline. full is the value that fills a column, so several charts can share one scale.
export const dayTrack = (days, { label, color, height, full }) => track(
  days.map((day) => ({ label: day.label, state: 'past', parts: [{ label, value: day.value, color }] })),
  { label, height, full, baseline: 'var(--line-2)' },
);
