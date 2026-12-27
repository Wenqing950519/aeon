// The days of the activity log, as the calendar of the person who looks has them.
const BACK = { today: 0, yesterday: 1, week: 6 }; // how many days ago the first of them is
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

const dayAt = (now, back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);

// A day so many days ago, the way a date field writes it: '2026-12-26'
export function dateOf(back = 0, now = new Date()) {
  const date = dayAt(now, back);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
}

// day: 'today', 'yesterday', 'week' (the last seven days) or a date. The first and the last moment of it. What still
// goes on has no last one, and anything else no bounds at all.
export function boundsOf(day, now = new Date()) {
  const [, year, month, date] = DATE.exec(day) ?? [];
  const first = year ? new Date(year, month - 1, date) : day in BACK && dayAt(now, BACK[day]);
  if (!first) return {};
  const next = new Date(first.getFullYear(), first.getMonth(), first.getDate() + 1);
  return { since: first.toISOString(), ...(day !== 'week' && next <= now && { until: new Date(next - 1).toISOString() }) };
}
