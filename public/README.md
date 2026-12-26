# Interface guide for page engineers

Plain ES modules, HTML and CSS. No build step, no dependencies, nothing loaded from other sites. Open `#/kit` to see every component and chart in both themes. The words on screen come from section one of `docs/glossary.md`.

The exports below are stable. Extend them by adding; do not rename or change a signature. Do not edit shared files to suit one page: put page-specific code in your own files.

## Files

| File | What it holds |
|---|---|
| `css/tokens.css` | colours, type, space. `base.css` helpers, `components.css`, `charts.css`, `shell.css` |
| `css/pages/<name>.css` | one page's own layout, loaded by that page |
| `js/app.mjs`, `shell.mjs`, `live.mjs`, `theme.mjs`, `styles.mjs` | router, refresh loop, frame. Pages never import these |
| `js/ui.mjs` | DOM helper and formatters |
| `js/brand.mjs`, `brand/*.svg` | the official logo, in the top bar only; never redraw or recolour it |
| `js/api.mjs`, `feeds.mjs` | admin API client; activity logs read incrementally |
| `js/words.mjs`, `activity.mjs` | names of every status and kind; sentences for activity entries |
| `js/rounds.mjs`, `time-series.mjs`, `files.mjs` | rounds and progress of a world; counts per day or hour; saving a file |
| `js/components.mjs`, `overlay.mjs`, `forms.mjs` | components; dialogs, drawers, toasts; form fields |
| `js/charts.mjs`, `plots.mjs`, `icons.mjs` | small figures; plots with axes; icons |
| `js/pages/*.mjs` | one module per page, registered in `pages/index.mjs` |
| `js/templates/index.mjs` | world boards: `async renderBoard({ world, detail, events, reload })` |

## Page contract

```js
import { button, pageFrame, table } from '../components.mjs';

const TEXT = { title: '居民', add: '加一位居民' };   // every string of the page lives here

export default {
  id: 'residents',
  route: '/residents',              // '/residents/:id' fills ctx.params.id
  also: ['/residents/:id'],         // optional: more addresses of the same page
  title: TEXT.title,
  nav: { label: TEXT.title, icon: 'resident' },   // sidebar entry; detail pages use `parent: 'residents'` instead
  styles: 'residents',              // optional: loads css/pages/residents.css before the first render
  render: (ctx) => ctx.live({ selector: 'div.whole', load: () => load(ctx), draw: (data) => draw(ctx, data) }),
  refresh(ctx) {},                  // optional: runs after every refresh; rarely needed with ctx.live
};
```

`render(ctx)` returns a node or a promise of one. An error thrown there shows a message with 再試一次. Keep `id`, `route`, `nav` and `parent` as the stub had them.

| `ctx` | Meaning |
|---|---|
| `params`, `query` | from the address: `#/worlds/wld_1?tab=log` gives `{ id }` and `{ tab }` |
| `api` | `get(path, { query, signal })`, `post(path, body)`, `patch(path, body)`. Paths leave out `/api` |
| `readOverview()` | the same answer, waiting for the first one if needed. Use this in `load` |
| `overview` | the latest `/api/overview` answer, renewed every 4 seconds; null until the first one arrives |
| `live({ load, draw, selector })` | returns a node that keeps itself current. `load` runs on every refresh and must resolve to plain JSON; `draw(data)` runs only when that JSON changed |
| `act(button, work, { done })` | runs a command: blocks double clicks, shows the error or the `done` toast, refreshes. Resolves to the answer, or null on failure |
| `refresh()` | reload everything now, for example after `openForm` submits |
| `go(path, query)` | open another page: `ctx.go('/worlds/wld_1')` |
| `setQuery({ tab })` | remember something in the address without redrawing |
| `setTitle(text)` | browser tab title |
| `signal` | aborts when the admin leaves the page |

Redraws keep scroll and focus for elements that carry `data-scroll="name"` or `data-focus="name"`. `panel({ scroll: true })`, `table`, `tabs` and `choice` set them already. Text being typed is not kept, so put forms in `openForm`, outside the live region. Module-level variables hold page state such as the chosen filter.

Links other pages rely on: `?new=1` on `#/residents`, `#/worlds`, `#/connect` and `#/tasks` opens the create form (`#/tasks?new=tidy&resident=<id>` prefills 整理記憶). Clear it with `ctx.setQuery({ new: null })` once the form is open.

## Helpers (`ui.mjs`, `words.mjs`, `activity.mjs`, `feeds.mjs`)

```js
h('div.row', { onclick: go, 'data-focus': 'x', style: { '--c': 'red' } }, '文字', node, [more], condition && node)
s('circle.dot', { cx: 4 })          // SVG
fill(node, ...children)             // replace the content
formatNumber(12) formatShare(0.4) formatDate(at) formatMoment(at)   // null becomes 未知
timeAgo(at)                         // node, kept fresh by the shell; works for the future too
WORLD_STATUS ROUND_STATUS PERSON_STATUS TASK_STATUS KEY_STATUS LESSON_STATUS SEVERITY   // { label, mark, tone }
TASK_KIND MEMORY_KIND WORLD_MODE VIA KEY_SCOPE                      // plain labels
describeActivity(event, people)     // { about, text, tone }; what the admin did is said as the admin's doing
describeAction(action, people)      // '想買 2 單位'
describeActor(event)                // '管理員', a key's name, …
withNames(text, people)             // codes an AI wrote, such as s02, become names
refill(node, ...children)           // like fill, but keeps scroll and focus
saveFile(name, content)             // files.mjs: downloads JSON
shared(work)                        // api.mjs: several regions share one request
await worldActivity(id)             // { events, people }; only new entries are fetched
await worldLog(world)               // the same for lists: a world that stands still is not asked again
await aeonActivity()
```

Never put API text into `innerHTML`. `h` always inserts it as text.

## Components (`components.mjs`)

```js
button('開一個世界', { icon: 'add', variant: 'primary', small, href, onclick: (node) => {}, disabled, title, type, form })   // variant: primary, danger, quiet
iconButton('edit', '修改', { small, onclick })
mark(WORLD_STATUS.running)          // shape, colour and label; markOnly() hides the label
entity('world')                     // icon in the entity's colour: resident world task lesson alert key connect
avatar({ name, color }, { size: 'l' | 'xl', away })   person(resident)   avatarGroup(residents, { max })
residentColor(resident.color)       // CSS colour for charts. Never paint resident.color itself
RESIDENT_COLORS                     // [{ value, paint }] for a colour picker
pageFrame({ title, crumb: { label, href }, aside, actions: [], body })
panel({ title, tools: [], body, scroll })
tiles(tile({ label, about, value, unit, note, chart, href, span }), …)
meter(3, 40, { text: '3 / 40 條', tone })            importanceBar(6)
rows([node, …], { tight })          facts([['範本', '港口市集'], …])
table({ label, columns: [{ label, cell: (row) => node, number } , { label, bar: (row) => 3, tone: 'world', color: (row) => css }], rows, onOpen, isSelected })
tabs({ label, items: [{ id, label, count, draw: () => node, tools: () => node }], selected: ctx.query.tab, onSelect: (tab) => ctx.setQuery({ tab }) })
choice({ label, options: [{ value, label }], value, onChange })
filterSelect({ label, options: [{ value, label }], value, onChange })             // a drop-down that filters at once
emptyState({ title, text, action, page })   errorState(error, retry)   loading()
notice({ tone: 'neutral' | 'amber' | 'red', text, action })            copyField(text, { label })
```

## Overlays and forms (`overlay.mjs`, `forms.mjs`)

```js
toast('已儲存。')   toast(message, { tone: 'red' })
openDrawer({ title, body, foot, width, onClose })      openOverlay({ … })   // body and foot may be ({ close }) => node
// Every overlay closes when the admin opens another page. const { close, lock } = openOverlay(…); lock() stops Esc and outside clicks
openMenu(anchor, [{ label, icon, run: (anchor) => {} }])
if (await confirmAction({ title: '要結束這個世界嗎？', text: '結束後不能再開新的回合。', action: '結束世界', danger: true })) …
openForm({ title, fields, action: '加入', done: '居民加入了。', kind: 'drawer', width,
  onSubmit: async (values) => { await ctx.api.post('/residents', values); await ctx.refresh(); } })
textField({ name, label, help, optional, value, placeholder, max, lines })   numberField({ …, min, max })
selectField({ …, options: [{ value, label }] })        switchField({ name, label, help, checked, onChange })
pickField({ name, label, options: [{ value, content: node, disabled }], value, multiple })
countedField({ …, max })            // a text field that shows how much of its limit is used
readForm(form)                      // { name: value }; numbers, booleans and lists are converted, empty fields left out
```

An error from `onSubmit` stays inside the form with its message, so do not catch it.

## Charts (`charts.mjs`, `plots.mjs`)

```js
sparkline([1, 3, null, 5], { label, color, height })            // null with fewer than two values
miniBars([{ label, value, color }], { label, unit })            // for tiles
segmentBar([{ label, value, color }], { label, withLegend })    // shares of one whole
rankBars([{ label: person(r), value, color }], { label, unit })
heatGrid({ label, rows, columns, values, tone, unit })
track([{ label, state: 'past' | 'now' | 'open', parts: [{ label, value, color }] }], { label, height, full, baseline })
progressTrack(world, readProgress(world, log), height)   outcomeLegend()   worldState(world)      // rounds.mjs
personTrack(world, [{ round, outcome }], { label, height })
countPerDay(times, days)   countPerHour(times, hours)   dayTrack(days, { label, color, height, full })   // time-series.mjs
legend([{ label, color, value }], { line })
lineChart({ label, x: [1, 2], series: [{ name, values, color }], xLabel, yLabel, limit: { label, value }, height, fromZero })
barChart({ …, stacked })
boardChart(spec, { colorOf: (series) => color, height })        // one entry of the world API's board.charts
```

Plots fill their container unless `height` is given, so the container needs a height (a grid row such as `minmax(180px, 1fr)`). They return null without data: show an `emptyState`. They come with a crosshair, arrow keys and a 看數字 switch, which stays as the admin left it, by `label`. A null value is unknown and leaves a gap; do not turn it into 0. Series without a colour take `--cat-1`, `--cat-2` … in order. Residents always use `residentColor`.

## Colour, type, space

Entities: `--resident` green, `--world` blue, `--task` plum, `--neutral`. Status: `--running` blue, `--waiting` grey, `--done` green, `--amber-mark` and `--red` only for things the admin should look at. Colour goes on marks, bars and icons. Text stays in `--ink`, `--ink-2` or `--ink-3`. Classes `t-world`, `t-amber` … set `--tone` for a mark.

Sizes: `--text-xs` 12 to `--text-xl` 20, `--text-num` 26 for tile values. Class `.num` gives aligned digits. Space: `--s1` 4 to `--s10` 40. Helpers: `.row .row-wide .stack .grow .push .scroll .clip .clip-2 .quiet .soft .small .tiny .strong .prose .sr-only`.

Theme: tokens hold both values through `light-dark()`, so a page never writes a second set of colours. `/?theme=dark#/worlds` or `?theme=light` forces one for a screenshot.

## One window

The page area is 1096×618 at a 1280×670 window; inside the page padding 1048×582, minus a 36px header. Use `height: 100%` and `minmax(0, 1fr)` rows, give lists and tables their own scroll (`panel({ scroll: true })`), and move details into a drawer, a tab or a dialog. Check 1280×670, 1366×650, 1440×780 and 1920×950 in both themes. Order on a page: tiles, main chart, detail list.

## Do and don't

| Do | Don't |
|---|---|
| buttons that say what happens: 開下一回合 | 確定, 提交, OK |
| residents by name | codes such as `s04`, ids, fingerprints, `res_…` |
| page class names that start with the page's own word: `.overview-row` | names another page could also use: sheets stay loaded, so `.world-state` in one breaks the other |
| one primary button per view | badges, icon tiles, cards inside cards, emoji |
| one sentence and one action in an empty state | explanations of how the page works |
| 未知 for a missing value | 0, a dash, or an invented number |
| `npx eslint public` and `npx jscpd public` before you finish | inline styles for colours, copied blocks |

In a code sample `ctx.act` needs the button node, which `onclick` hands over: `button('開始', { onclick: (node) => ctx.act(node, () => ctx.api.post(`/worlds/${id}/start`), { done: '世界開始了。' }) })`.
