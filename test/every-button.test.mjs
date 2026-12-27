// Presses every button on every page once, fills in every form that opens and sends it, and presses what is in the
// windows as well. Somebody who tries everything must never meet an error of the program, a button that does nothing,
// a number that only the program knows, or a name that a thing had before.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { connection } from './life-helpers.mjs';
import { nameOf, openApp } from './whole-app.mjs';

const { base, page, asked, settled, all, open, alarms, troubles } = await openApp();
const { must } = base;

// ---- What there is to see: residents who live, answer, remember and are compared; worlds of every kind; connections ----

async function openWorld(input) {
  const { world: { id } } = await must('POST', '/api/worlds', { max_rounds: 4, ...input });
  await must('POST', `/api/worlds/${id}/start`, {});
  return id;
}

// What a connection did stays when a backup is put back. The connection itself is not in the backup.
async function comeBackFromBackup() {
  const { resident } = await must('POST', '/api/residents', { name: '老船長', persona: '話不多。' });
  const world = await openWorld({ name: '從前的市集', template: 'harbor', residents: [resident.id] });
  await must('POST', '/api/tasks', { title: '從前的報告', brief: '寫一句話。' });
  const former = await base.key({ type: 'all' }, '從前的 AI');
  const say = async (step, input) => {
    const { status, body } = await base.agent(former, step, input);
    assert.equal(status, 200, JSON.stringify(body));
    return body;
  };
  for (let count = 0; count < 2; count += 1) {
    const { task: { id, kind } } = await say('next');
    if (kind === 'assignment') await say('report', { task_id: id, report: { summary: '寫好了。' } });
    else await say('act', { task_id: id, action: { kind: 'pass' } });
    if (kind === 'turn') await say('lesson', { task_id: id, text: '先看再買。' });
  }
  await must('POST', '/api/aeon/import', { backup: await must('GET', '/api/aeon/export'), replace: true });
  const { tasks } = await must('GET', '/api/tasks?status=done');
  const left = tasks.filter(({ done_by: author }) => author.label === null);
  assert.equal(left.length, 2);
  return ['lessons', `residents/${resident.id}?tab=lessons`, `worlds/${world}`, `worlds/${world}/report`, ...left.map(({ id }) => `tasks/${id}`)];
}

async function fillAeon() {
  await must('POST', '/api/aeon/seed-demo');
  const people = [];
  for (const name of ['阿寧', '小雨', '春美']) people.push((await must('POST', '/api/residents', { name, persona: '安靜，喜歡觀察。' })).resident.id);
  const [first, second] = people;
  await must('POST', `/api/residents/${first}/memory/add`, { text: '先問價錢再決定。' });
  await must('POST', '/api/life', { residents: [first], enabled: true, grant: 20 });
  const mine = connection(base, await base.key({ type: 'life', resident_id: first }, '我的 AI'), 'mine', { resident_id: first });
  await mine.read((await mine.next()).body, 'morning', 'roster', { open_question: '明天呢？', lesson: { text: '早上先看名單。' } });

  const market = await openWorld({ name: '河口市集', template: 'harbor', residents: people });
  await openWorld({ name: '第一次採購', template: 'procurement', residents: [second] });
  await openWorld({ name: '山屋', template: 'freeform', residents: [first, second], config: { setting: '一間山屋，兩個人。' } });
  await must('POST', '/api/worlds', { name: '還沒開始', template: 'harbor', residents: people });
  const visitor = await base.key({ type: 'world', world_id: market }, '小陳的 AI');
  const { body: { task } } = await base.agent(visitor, 'next');
  await base.agent(visitor, 'act', { task_id: task.id, action: { kind: 'buy', units: 1 }, lesson: '早點下單。' });

  for (const input of [{ resident_id: first }, {}]) await must('POST', '/api/tasks', { title: '整理訪談', brief: '把訪談整理成三點。', ...input });
  const { snapshot } = await must('POST', `/api/residents/${first}/snapshots`, {});
  await must('POST', `/api/residents/${first}/comparisons`, { snapshot_id: snapshot.id, name: '對照', seed: 5 });
  await base.key({ type: 'assignment' }, '還沒用過');
  return people;
}

async function everyAddress([lively, quiet]) {
  const { worlds } = await must('GET', '/api/worlds');
  const [waiting, done] = await Promise.all(['open', 'done'].map((status) => must('GET', `/api/tasks?status=${status}`)));
  return [
    'overview', 'residents', 'worlds', 'tasks', 'lab', 'lessons', 'alerts', 'activity', 'connect', 'settings', 'guide',
    ...['', '?tab=memory', '?tab=versions', '?tab=lessons', '?tab=worlds', '?tab=lab'].map((part) => `residents/${lively}${part}`), `residents/${quiet}`,
    ...worlds.flatMap(({ id }) => [`worlds/${id}`, `worlds/${id}/report`]), ...[...waiting.tasks, ...done.tasks.slice(0, 3)].map(({ id }) => `tasks/${id}`),
  ];
}

// ---- What a person must not meet ----

// What the glossary says a thing was called before. Three of them are ordinary words that still have their own meaning.
const ORDINARY = ['生活', '居民近況', '我知道了'];
const BEFORE = [...readFileSync(new URL('../docs/glossary.md', import.meta.url), 'utf8').matchAll(/以前叫((?:「[^」]+」)+)/g)]
  .flatMap(([, names]) => names.match(/[^「」]+/g)).filter((name) => !ORDINARY.includes(name));
const OF_THE_PROGRAM = /\b(?:res|wld|tsk|key|les|alt|copy|lab|mem)_[a-z0-9]{6,}|undefined|\bNaN\b|\bnull\b|\[object|未預期的錯誤/;
const SHOWN = 'main, dialog, .toast, .menu, header.topbar, nav';

// A text that is made to be copied is for an AI, and may hold such numbers.
const wordsIn = (node) => (node.data === undefined ? (node.localName === 'pre' ? [] : node.parts.flatMap(wordsIn)) : [node.data]);
const isNameless = (field) => !field.hidden && !field.getAttribute('aria-label') && !field.labels.length && !field.closest('label') && field.getAttribute('aria-hidden') !== 'true';

function stumbles() {
  const words = all(SHOWN).flatMap(wordsIn);
  return [
    ...troubles(),
    ...words.filter((text) => OF_THE_PROGRAM.test(text)),
    ...BEFORE.flatMap((name) => words.filter((text) => text.includes(name)).map((text) => `the old name 「${name}」 in 「${text}」`)),
    ...all('dialog button, .menu button').filter((node) => !nameOf(node)).map(() => 'a button of a window has no name'),
    ...all('main input, main select, main textarea, dialog input, dialog select, dialog textarea').filter(isNameless).map(({ name, type }) => `the ${type} field ${name} has no name`),
  ];
}

// ---- Pressing ----

const isChosen = (node) => node.getAttribute('aria-selected') === 'true' || (node.getAttribute('aria-pressed') === 'true' && node.closest('.choice') !== null);
const front = () => all('dialog').at(-1) ?? all('.menu').at(-1);
const isOff = (node) => node.disabled || node.getAttribute('aria-disabled') === 'true' || node.closest('[hidden]') !== null;
const inFront = () => (front() ?? all('main')[0]).querySelectorAll('button').filter((node) => !isOff(node) && !isChosen(node));

const states = () => all('[aria-pressed], [aria-expanded]').map((node) => node.getAttribute('aria-pressed') ?? node.getAttribute('aria-expanded'));
const picture = () => JSON.stringify([globalThis.location.hash, page.handed, asked.length, page.documentElement.dataset.theme, page.body.textContent, states(), all('input, select, textarea').map(({ value, checked }) => [value, checked])]);

function fillIn(form) {
  for (const field of form.elements) {
    const isChosen = form.querySelectorAll(`[name="${field.name}"]`).some(({ checked }) => checked);
    if (field.disabled || field.type === 'file') continue;
    if (['radio', 'checkbox'].includes(field.type)) field.checked ||= !isChosen && field.getAttribute('role') !== 'switch';
    else if (field.localName === 'select') field.value ||= field.options.find(({ value }) => value)?.value ?? '';
    else field.value ||= field.type === 'number' ? field.min || '1' : '測試的字';
    for (const type of ['input', 'change']) field.dispatchEvent(new Event(type));
  }
}

async function closeEverything() {
  for (const dialog of all('dialog')) dialog.close();
  for (const menu of all('.menu')) menu.hidePopover();
  await settled();
}

test('whatever somebody presses, nothing breaks, and every screen speaks plainly', async (context) => {
  const found = new Map();
  const quiet = new Map();
  let way = [];
  let count = 0;
  let isDone = false;
  context.after(() => isDone || context.diagnostic(`pressed last: ${way.join(' → ')}`));
  const look = () => { for (const what of stumbles()) if (!found.has(what)) found.set(what, way.join(' → ')); };

  async function press(node) {
    const before = picture();
    node.click();
    await settled();
    return picture() !== before;
  }

  // Presses whatever is in front and was not pressed before. The same name counts twice, for a list with many rows.
  async function pressAll(from, { most, after = () => {} }) {
    const tried = new Set();
    for (let turn = 0; turn < most; turn += 1) {
      const names = inFront().map(nameOf);
      const [next] = inFront().map((node, index) => ({ node, name: names[index], nth: names.slice(0, index).filter((name) => name === names[index]).length }))
        .filter(({ name, nth }) => nth < 2 && !['關閉', '取消'].includes(name) && !tried.has(`${name} ${nth}`));
      if (!next) return;
      tried.add(`${next.name} ${next.nth}`);
      way = [...from, next.name];
      count += 1;
      if (!await press(next.node)) quiet.set(way.join(' → '), way);
      look();
      await after(way);
    }
  }

  async function sendForm(from) {
    const form = front()?.querySelector('form');
    if (!form) return;
    fillIn(form);
    way = [...from, '(filled in and sent)'];
    form.dispatchEvent(new Event('submit', { cancelable: true }));
    await settled();
    look();
  }

  const before = await comeBackFromBackup();
  const told = [];
  for (const address of [...before, 'tasks', 'activity']) {
    await open(`#/${address}`);
    way = [address];
    look();
    if (all('main').flatMap(wordsIn).join('').includes('以前的連線')) told.push(address);
  }
  assert.deepEqual(told, [...before.filter((address) => !address.endsWith('/report')), 'tasks', 'activity']);

  for (const address of new Set([...before, ...await everyAddress(await fillAeon())])) {
    await open(`#/${address}`);
    assert.deepEqual(alarms(), [], address);
    way = [address];
    look();
    await pressAll([address], { most: 60, async after(from) {
      if (front()) await sendForm(from);
      if (front()) await pressAll(from, { most: 12 });
      await closeEverything();
      if (globalThis.location.hash !== `#/${address}`) await open(`#/${address}`);
    } });
  }

  // A button that changed nothing had perhaps nothing left to change. On a page just opened it has to.
  for (const [address, ...names] of quiet.values()) {
    await open('#/nowhere');
    await open(`#/${address}`);
    let hasWorked = false;
    for (const name of names) {
      const node = inFront().find((other) => nameOf(other) === name);
      hasWorked = !node || await press(node);
    }
    if (!hasWorked) found.set(`nothing happens: ${names.at(-1)}`, [address, ...names].join(' → '));
    await closeEverything();
  }
  assert.ok(count > 200, `only ${count} buttons`);
  assert.deepEqual([...found].map(([what, where]) => `${where}: ${what}`), []);
  isDone = true;
});
