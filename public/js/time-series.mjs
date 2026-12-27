// Counting moments per day or per hour, and the small day chart that several pages show. A day is one of the person's own days.
import { track } from './charts.mjs';

const TASKS = '每天完成的任務';
const RECENT_DAYS = 14;
const HOURS = 24;

// { '2026-12-27T08': 3 }, hours in UTC as AEON counts them, to moments for the two functions below.
export const momentsOf = (hours) => Object.entries(hours).map(([hour, amount]) => ({ at: `${hour}:00:00Z`, amount }));

const count = (moments, isWithin) => moments.reduce((sum, moment) => sum + (isWithin(new Date(moment.at ?? moment)) ? moment.amount ?? 1 : 0), 0);

function daysAgo(amount) {
  const date = new Date();
  date.setDate(date.getDate() - amount);
  return date;
}

const nameDay = (date) => `${date.getMonth() + 1}/${date.getDate()}`;

// times: ISO strings, milliseconds or { at, amount }. Oldest first: [{ label: '12/26', value }]
export function countPerDay(times, days = RECENT_DAYS) {
  return Array.from({ length: days }, (_, index) => {
    const date = daysAgo(days - 1 - index);
    return { label: nameDay(date), value: count(times, (at) => at.toDateString() === date.toDateString()) };
  });
}

// For the numbers AEON counts per day itself: when the first of the days begins here, and their names. counts: one number
// per day, today last.
export function firstDay() {
  const date = daysAgo(RECENT_DAYS - 1);
  date.setHours(0, 0, 0, 0);
  return date.toISOString();
}

export const nameDays = (counts) => counts.map((value, index) => ({ label: nameDay(daysAgo(counts.length - 1 - index)), value }));

export function countPerHour(times, hours = HOURS) {
  return Array.from({ length: hours }, (_, index) => {
    const date = new Date();
    date.setHours(date.getHours() - (hours - 1 - index), 0, 0, 0);
    const end = date.getTime() + 3_600_000;
    return { label: `${date.getHours()}:00`, value: count(times, (at) => at >= date && at.getTime() < end) };
  });
}

// Finished tasks, one slot per day on a quiet baseline. full is the value that fills a column, so several charts can share
// one scale. isAlone as in track().
export const taskTrack = (days, { height, full, isAlone } = {}) => track(
  days.map((day) => ({ label: day.label, state: 'past', parts: [{ label: TASKS, value: day.value, color: 'var(--task)' }] })),
  { label: TASKS, height, full, isAlone, baseline: 'var(--line-2)' },
);
