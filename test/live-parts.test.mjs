// What keeps moving on a page: parts that ask again, windows, menus, the state at the top, and where the keyboard is.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { smallPage } from './small-page.mjs';

const page = smallPage();
const { createRegion, createRegions } = await import('../public/js/live.mjs');
const { menuButton, openOverlay } = await import('../public/js/overlay.mjs');
const { createShell } = await import('../public/js/shell.mjs');
const { markStops } = await import('../public/js/stops.mjs');
const { pager, table } = await import('../public/js/components.mjs');
const { letGo } = await import('../public/js/focus.mjs');
const { fill, h, refill } = await import('../public/js/ui.mjs');

const failure = (code, message) => Object.assign(new Error(message), { code });
const settled = () => new Promise(setImmediate);

// Requests that a test answers in the order it likes.
function asked() {
  const requests = [];
  const region = createRegion({ load: () => { const request = Promise.withResolvers(); requests.push(request); return request.promise; }, draw: (text) => text });
  return { requests, region, ask: () => { region.refresh(); return requests.at(-1); }, shown: () => region.node.textContent };
}

// Two requests are on their way at once. What may be on the screen before, and what may become of each of them:
const BEFORE = [null, { text: '原本的內容' }, { text: '原本的錯誤', code: 'unreadable' }];
const ENDS = [
  () => ({ text: '原本的內容' }),
  (turn) => ({ text: `第 ${turn} 次的內容` }),
  (turn) => ({ text: `第 ${turn} 次的錯誤`, code: 'unreadable' }),
  (turn) => ({ text: `第 ${turn} 次連不上`, code: 'unreachable' }),
  () => ({ text: '', name: 'AbortError' }),
];
const finish = (request, end) => (end.code || end.name ? request.reject(Object.assign(new Error(end.text), end)) : request.resolve(end.text));

// A request that was given up says nothing, and one that did not reach AEON leaves the content where it is.
const shownAfter = (screen, end) => (end.name || (end.code === 'unreachable' && screen && !screen.code) ? screen : end);
const textOf = (screen) => (screen ? screen.text + (screen.code ? '再試一次' : '') : '');

test('whatever was asked last decides, whatever was there, whatever becomes of both requests and whichever ends first', async () => {
  let count = 0;
  for (const before of BEFORE) for (const [one, two] of ENDS.flatMap((left) => ENDS.map((right) => [left(1), right(2)]))) for (const isReversed of [false, true]) {
    const { ask, region, requests, shown } = asked();
    if (before) finish(ask(), before);
    await settled();
    const [first, second] = [region.refresh(), region.refresh()];
    const [left, right] = requests.slice(-2);
    const order = [[left, one], [right, two]];
    // When the second one ends first, the first no longer counts, unless the second was given up.
    const counts = !isReversed || Boolean(two.name);
    const expected = shownAfter(counts ? shownAfter(before, one) : before, two);
    for (const [request, end] of isReversed ? order.reverse() : order) {
      finish(request, end);
      await settled();
    }
    const story = JSON.stringify({ before, one, two, isReversed });
    assert.equal(shown(), textOf(expected), story);
    assert.deepEqual([await first === false, await second === false], [counts && one.code === 'unreachable', two.code === 'unreachable'], `what the bar at the top hears: ${story}`);
    count += 1;
  }
  assert.equal(count, 150);
});

test('while AEON is out of reach the page keeps what it has, and takes the next answer', async () => {
  const { ask, shown } = asked();
  ask().resolve('有內容');
  await settled();
  ask().reject(failure('unreachable', '連不上'));
  await settled();
  assert.equal(shown(), '有內容');
  ask().resolve('新的內容');
  await settled();
  assert.equal(shown(), '新的內容');
});

test('what belongs to a window is not asked again once the window is closed', async () => {
  const regions = createRegions();
  let questions = 0;
  const live = () => { const region = createRegion({ load: async () => { questions += 1; return questions; }, draw: String }); regions.add(region, region.refresh()); return region.node; };
  page.body.append(live());
  for (let count = 0; count < 20; count += 1) {
    const { close } = openOverlay({ title: '視窗', body: live() });
    if (count % 2) await regions.refresh();
    close();
  }
  await regions.refresh();
  await regions.refresh();
  questions = 0;
  assert.equal(await regions.refresh(), true);
  assert.deepEqual([regions.size, questions, (await regions.firstAnswers()).length], [1, 1, 1]);
});

test('a menu carries the name of its button, the arrows walk through it, and the button says whether it is open', () => {
  const chosen = [];
  const button = menuButton('更多', () => [{ label: '改名', icon: 'edit', run: () => chosen.push('改名') }, false, { label: '刪除', icon: 'close', run: (node) => chosen.push(node) }]);
  fill(page.body, button);
  const isOpen = () => button.getAttribute('aria-expanded');
  assert.deepEqual([button.getAttribute('aria-haspopup'), isOpen()], ['menu', 'false']);
  button.click();
  const menu = page.querySelector('[role="menu"]');
  const [first, last] = menu.children;
  assert.deepEqual([menu.getAttribute('aria-label'), isOpen(), menu.children.length], ['更多', 'true', 2]);
  assert.equal(page.activeElement, first);
  for (const [key, expected] of [['ArrowDown', last], ['ArrowDown', first], ['ArrowUp', last], ['Home', first], ['End', last]]) {
    assert.equal(menu.press(key).defaultPrevented, true);
    assert.equal(page.activeElement, expected, key);
  }
  assert.equal(menu.press('a').defaultPrevented, false);
  last.click();
  assert.deepEqual([chosen, isOpen(), page.querySelector('[role="menu"]')], [[button], 'false', null]);
  assert.equal(page.activeElement, button);
});

test('an open menu stays with its button when the page is drawn again, and closes when the button is gone', async () => {
  const chosen = [];
  const main = h('main', { tabindex: -1 });
  const draw = (...names) => fill(main, names.map((name) => menuButton(name, [{ label: '結束', icon: 'close', run: (node) => chosen.push(node, page.activeElement) }])));
  const menu = () => page.querySelector('[role="menu"]');
  const state = () => main.children.map((node) => node.getAttribute('aria-expanded'));
  fill(page.body, main);
  draw('更多', '切換');
  main.children[0].click();
  const [choice] = menu().children;
  draw('更多', '切換');
  draw('新的', '更多', '切換');
  assert.deepEqual(state(), ['false', 'true', 'false']);
  assert.equal(page.activeElement, choice, 'the keyboard stays in the menu');
  const { hidePopover } = menu();
  menu().hidePopover = function later() { queueMicrotask(() => hidePopover.call(this)); }; // a browser tells it later, too
  choice.click();
  assert.equal(chosen[0], main.children[1], 'the command blocks the button that can be seen');
  assert.equal(chosen[1], main.children[1], 'and knows where the keyboard goes afterwards');
  await settled();
  assert.deepEqual([menu(), state()], [null, ['false', 'false', 'false']]);
  main.children[1].click();
  draw('更多');
  menu().hidePopover();
  assert.equal(page.activeElement, main.children[0], 'closing without a choice gives the keyboard to the new button');
  draw('更多');
  assert.deepEqual([menu(), state()], [null, ['false']]);
  main.children[0].click();
  draw('切換', '別的');
  assert.deepEqual([menu(), state()], [null, ['false', 'false']]);
  assert.equal(page.activeElement, main);
  main.children[0].click();
  letGo();
  assert.equal(menu(), null, 'another page has other things to choose from');
});

test('what somebody has unfolded stays open when the page is drawn again, and what is new comes as the page wants it', () => {
  const list = h('div');
  const part = (title, open) => h('details', { open }, h('summary', null, title), h('p', null, '內容'));
  const state = () => list.querySelectorAll('details').map(({ open }) => open);
  fill(page.body, list);
  refill(list, part('當時的消息'), part('留言板，3 則'), h('ul', null, h('li', { 'data-focus': 'a' }, part('記憶')), h('li', { 'data-focus': 'b' }, part('記憶'))), part('設定', true));
  const [, posts, , memory, settings] = list.querySelectorAll('details');
  Object.assign(posts, { open: true });
  Object.assign(memory, { open: true });
  Object.assign(settings, { open: false });
  refill(list, part('新的', true), part('當時的消息'), part('留言板，4 則'), h('ul', null, h('li', { 'data-focus': 'b' }, part('記憶')), h('li', { 'data-focus': 'a' }, part('記憶'))), part('設定', true));
  assert.deepEqual(state(), [true, false, true, true, false, false]);
});

test('closing a window gives the keyboard back to its button, also when the page was drawn again meanwhile', () => {
  const main = h('main', { tabindex: -1 });
  const draw = (...names) => fill(main, names.map((name) => h('button', null, name)));
  fill(page.body, main);
  draw('開始', '更多');
  main.children[1].focus();
  const first = openOverlay({ title: '視窗', body: h('p', null, '內容') });
  draw('開始', '更多');
  first.close();
  assert.equal(page.activeElement, main.children[1]);
  const second = openOverlay({ title: '視窗', body: h('p', null, '內容') });
  draw('開始');
  second.close();
  assert.equal(page.activeElement, main, 'without the button the keyboard goes on from the main area');
});

test('drawing a table again leaves the keyboard on the same row, and never puts it on another one', () => {
  const slot = h('div');
  fill(page.body, slot);
  const columns = [{ label: '名稱', cell: ({ name }) => name }, { label: '收回', cell: () => h('button', { type: 'button' }, '收回') }];
  const draw = (...names) => fill(slot, table({ label: '連線', columns, rows: names.map((name) => ({ id: name.slice(0, 1), name })), onOpen: () => {} }));
  const row = (index) => slot.querySelectorAll('tr.is-link')[index];
  draw('甲 1 件', '乙 1 件');
  row(1).focus();
  draw('丙 1 件', '甲 1 件', '乙 2 件');
  assert.equal(page.activeElement, row(2), 'the same row, although it says something else and moved');
  row(2).querySelector('button').focus();
  draw('甲 1 件', '丁 1 件', '乙 2 件', '丙 1 件');
  assert.equal(page.activeElement, row(2).querySelector('button'));
  draw('甲 1 件', '丁 1 件', '丙 1 件');
  assert.equal(page.activeElement, page.body, 'the button of somebody else is not a replacement');
});

test('turning to the last page keeps the keyboard on the button, which has nothing more to turn to', () => {
  const list = h('div');
  const opened = [];
  const show = (from) => {
    opened.push(from);
    fill(list, pager({ from, shown: 50, total: 100 }, { size: 50, name: '清單', onMove: show }));
  };
  fill(page.body, list);
  show(0);
  const forward = () => list.querySelectorAll('button')[1];
  forward().click();
  assert.equal(page.activeElement, forward());
  assert.equal(forward().getAttribute('aria-disabled'), 'true');
  forward().click();
  assert.deepEqual(opened, [0, 50]);
});

test('a button that takes the place of the one that was pressed gets the keyboard, whatever it is called', () => {
  const holder = h('span');
  fill(page.body, h('button', null, '別的'), holder);
  let isOn = false;
  const show = () => fill(holder, h('button', { type: 'button', onclick: () => { isOn = !isOn; show(); } }, isOn ? '看圖' : '看數字'));
  show();
  for (const name of ['看圖', '看數字']) {
    holder.children[0].click();
    assert.equal(page.activeElement.textContent, name);
  }
});

test('buttons without a name of their own are found by what they say, unless there are more or fewer of them now', () => {
  const list = h('ul');
  fill(page.body, list);
  const draw = (...names) => fill(list, names.map((name) => h('button', null, name)));
  draw('開始', '看更多', '開始');
  list.children[2].focus();
  draw('開始', '開始', '看更多');
  assert.equal(page.activeElement, list.children[1]);
  list.children[0].focus();
  draw('開始', '看更多');
  assert.equal(page.activeElement, page.body);
});

// A part of the page that holds more than fits, or not.
const part = (tall, ...content) => Object.assign(h('div.scroll', null, content), { clientHeight: 100, scrollHeight: tall });
const saidOf = (node) => ['tabindex', 'role', 'aria-label'].map((name) => node.getAttribute(name));

test('a part that scrolls and holds nothing to press is a stop for the Tab key, called after its title', () => {
  const [log, list, short] = [part(300, h('p', null, '很長的紀錄')), part(300, h('button', null, '看更多')), part(90, h('p', null, '一句話'))];
  fill(page.body, h('section', { 'aria-label': '紀錄' }, log), h('section', { 'aria-label': '清單' }, list), h('section', { 'aria-label': '備註' }, short));
  markStops(page.body);
  assert.deepEqual([log, list, short].map(saidOf), [['0', 'group', '紀錄'], [null, null, null], [null, null, null]]);
  log.focus();
  log.scrollHeight = 90;
  markStops(page.body);
  assert.deepEqual(saidOf(log), ['0', 'group', '紀錄'], 'it stays as long as the keyboard is on it');
  list.children[0].focus();
  markStops(page.body);
  assert.deepEqual(saidOf(log), [null, null, null]);
});

test('one stop is enough for parts inside each other, and it keeps the keyboard when it is drawn again', () => {
  const slot = h('main', { tabindex: -1 });
  fill(page.body, slot);
  const draw = (text) => {
    const inner = part(300, h('p', null, text));
    fill(slot, h('section', { 'aria-label': '紀錄' }, part(300, inner)));
    return inner;
  };
  const first = draw('一筆');
  markStops(page.body);
  assert.deepEqual([first.tabIndex, first.parent.tabIndex], [0, -1]);
  first.focus();
  const second = draw('兩筆');
  assert.equal(page.activeElement, second);
});

test('the state at the top is spoken when it changes, not every time AEON answers', () => {
  const shell = createShell({ links: [], refresh: () => {} });
  const spoken = shell.node.querySelector('[role="status"]');
  const answer = (aeon) => ({ aeon: { paused: false, ...aeon }, counts: {}, needs_you: 0 });
  shell.start();
  shell.update(answer());
  const said = spoken.children[0];
  assert.equal(spoken.textContent, '紀元已連線');
  assert.match(shell.node.querySelector('.sync-time').textContent, /^上次同步 /);
  shell.update(answer());
  assert.equal(spoken.children[0], said, 'the same state is left as it is');
  shell.unreachable();
  assert.match(spoken.textContent, /^連不上紀元/);
  shell.update(answer({ paused: true, reason: '先停一下', at: '2026-12-27T08:00:00Z' }));
  assert.equal(spoken.textContent, '全部暫停中先停一下');
});
