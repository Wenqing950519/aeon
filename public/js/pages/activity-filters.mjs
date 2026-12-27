// What narrows the activity log down: which days, who did it, which resident, where and what kind. All of it is in the
// address, so other pages link to the part they mean.
import { filterSelect } from '../components.mjs';
import { h } from '../ui.mjs';
import { ACTOR } from '../words.mjs';
import { boundsOf, dateOf } from './activity-when.mjs';
import { GROUPS } from './admin-activity.mjs';
import { turnTo } from './paging.mjs';

const TEXT = {
  day: '什麼時候', who: '誰做的', resident: '哪位居民', world: '在哪裡', kind: '哪一類',
  days: { '': '所有日期', today: '今天', yesterday: '昨天', week: '最近 7 天', date: '選一天…' }, date: '哪一天',
  everyone: '所有人', oneAi: '某一個 AI', anyone: '所有居民', everywhere: '所有地方', aeonOnly: '只看紀元', everything: '所有類別',
};
export const STEPPED_IN = '管理員介入';

const AEON = 'aeon';
const DATE = 'date';
const TOP = { from: null, until: null }; // the first page, where new entries come in

const narrow = (ctx, change) => turnTo(ctx, { ...TOP, ...change });
const worded = (words) => Object.entries(words).map(([value, label]) => ({ value, label }));
const listed = (rows) => rows.map(({ id, name, label }) => ({ value: id, label: name ?? label }));

// The address in the words of AEON.
export function wantedIn({ day, who, key, resident, world, kind, until }) {
  const bounds = boundsOf(day);
  return { who, key, resident, world, group: kind, since: bounds.since, until: until ?? bounds.until };
}

// A day that has no name is picked in a date field, which shows only then.
function dayFilter(ctx) {
  const day = ctx.query.day ?? '';
  const isNamed = day in TEXT.days;
  const field = h('input.input.filter', { type: 'date', 'aria-label': TEXT.date, max: dateOf(), value: isNamed ? dateOf(1) : day, hidden: isNamed, onchange: () => field.value && narrow(ctx, { day: field.value }) });
  const select = filterSelect({
    label: TEXT.day, options: worded(TEXT.days), value: isNamed ? day : DATE,
    onChange(value) {
      field.hidden = value !== DATE;
      narrow(ctx, { day: value === DATE ? field.value : value });
      if (value === DATE) field.focus();
    },
  });
  return [select, field];
}

function whoFilter(ctx, keys) {
  const { who, key } = ctx.query;
  const isKey = (value) => keys.some(({ id }) => id === value);
  return filterSelect({
    label: TEXT.who, value: key ?? who,
    options: [{ value: '', label: TEXT.everyone }, { value: 'stepped-in', label: STEPPED_IN }, ...worded(ACTOR), ...(keys.length ? [{ label: TEXT.oneAi, options: listed(keys) }] : [])],
    onChange: (value) => narrow(ctx, isKey(value) ? { who: null, key: value } : { who: value, key: null }),
  });
}

export async function readNames({ api, signal }) {
  const [{ worlds }, { residents }, { keys }] = await Promise.all(['/worlds/names', '/residents/names', '/keys'].map((path) => api.get(path, { signal })));
  return { worlds, residents, keys };
}

export function filters(ctx, { worlds, residents, keys }) {
  const filter = (name, options) => filterSelect({ label: TEXT[name], options, value: ctx.query[name], onChange: (value) => narrow(ctx, { [name]: value }) });
  return [
    ...dayFilter(ctx),
    whoFilter(ctx, keys),
    filter('resident', [{ value: '', label: TEXT.anyone }, ...listed(residents)]),
    filter('world', [{ value: '', label: TEXT.everywhere }, { value: AEON, label: TEXT.aeonOnly }, ...listed(worlds)]),
    filter('kind', [{ value: '', label: TEXT.everything }, ...worded(GROUPS)]),
  ];
}
