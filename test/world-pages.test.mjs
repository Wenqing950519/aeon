// The pages of the worlds: from nothing to a world whose rounds go on, and what somebody sees on the way.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const { all, asked, open, page, press, settled, use } = await openApp();

// Another AEON for every test, and nothing left from the page before.
async function begin(t) {
  const base = openBase(t);
  use(base);
  await open('#/glossary');
  return base;
}
const field = (name, value) => all('dialog input, dialog select, dialog textarea').findLast((node) => node.name === name && (value === undefined || node.value === value));

// Whatever is around a field hears of a change in it, the way it does in a browser.
async function changed(node) {
  for (let above = node; above; above = above.parent) above.dispatchEvent(Object.defineProperty(new Event('change'), 'target', { value: node }));
  await settled();
}
function enter(name, value) {
  const node = field(name);
  node.value = value;
  return changed(node);
}
function pick(name, value) {
  const node = field(name, value);
  for (const other of all('dialog input')) if (other.name === name) other.checked = other === node;
  return changed(node);
}
const words = (selector) => all(selector).map(({ textContent }) => textContent);
const ticked = () => all('dialog [name="residents"]').filter(({ checked }) => checked).map(({ value }) => value);
const plan = () => words('dialog [aria-live="polite"]').join('');
const worlds = async (base) => (await base.must('GET', '/api/worlds')).worlds;

async function openForm() {
  await open('#/worlds');
  await press('開一個世界');
}

test('without a single resident the three kinds of world are there to see, and whoever is added on the way takes part', async (t) => {
  const base = await begin(t);
  await openForm();
  assert.equal(page.activeElement, field('template', 'harbor'));
  assert.deepEqual(all('dialog .pick')[0].querySelectorAll('strong').map(({ textContent }) => textContent), ['港口市集', '採購任務', '自由世界']);
  assert.equal(words('dialog .option-example').filter((text) => text.startsWith('例如：')).length, 3);
  assert.match(words('dialog .notice')[0], /還沒有居民。先加一位.*加一位居民/);
  await press('開這個世界');
  assert.match(words('dialog .field-error').join(''), /先按「加一位居民」/);

  await pick('template', 'procurement');
  await enter('name', '小滿的第一次採購');
  await press('加一位居民');
  await enter('name', '小滿');
  await press('加一位居民');
  const [resident] = (await base.must('GET', '/api/residents')).residents;
  assert.deepEqual([all('dialog').length, field('template', 'procurement').checked, field('name').value, ticked()], [1, true, '小滿的第一次採購', [resident.id]]);
  assert.match(plan(), /小滿各自到模擬商店採購.*做完就結束.*參加的是本人/);

  await press('開這個世界');
  const [world] = await worlds(base);
  assert.deepEqual([world.name, world.status, Boolean(world.research), globalThis.location.hash], ['小滿的第一次採購', 'running', false, `#/worlds/${world.id}`]);
  assert.deepEqual((await base.must('GET', `/api/worlds/${world.id}`)).people.map(({ resident_id: id }) => id), [resident.id]);
});

test('a whole list of people can be pasted on the way, and they are ticked at once', async (t) => {
  const base = await begin(t);
  await openForm();
  await press('貼上名單');
  await enter('text', '小滿：膽子小，但很努力\n老周：退休的帳房，花錢前先算一遍');
  await press('下一步：核對');
  await press('加入這 2 位');
  const { residents } = await base.must('GET', '/api/residents');
  assert.deepEqual(ticked().sort(), residents.map(({ id }) => id).sort());
  assert.match(plan(), /按下去就開始第一回合。(小滿、老周|老周、小滿)同時做決定.*總共 5 回合/);
});

test('the residents themselves take part, so that any connection can do their tasks, unless somebody asks for copies', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 3);
  await openForm();
  assert.match(plan(), /參加的是本人，學到的經過你同意會留下來/);
  await enter('max_rounds', 3);
  assert.match(plan(), /總共 3 回合/);
  await press('開這個世界');
  const secret = await base.key({ type: 'all' });
  assert.equal((await base.agent(secret, 'next')).body.world.name, (await worlds(base))[0].name);

  await openForm();
  await enter('condition', 'no_preferences');
  assert.match(plan(), /參加的是研究副本，本人不受影響/);
  await enter('name', '用副本');
  await press('開這個世界');
  assert.deepEqual((await worlds(base)).map(({ name, research }) => [name, research?.condition ?? null]).filter(([name]) => name === '用副本'), [['用副本', 'no_preferences']]);
});

test('a world that cannot start yet is kept, and the page says why', async (t) => {
  const base = await begin(t);
  await addResidents(base.ctx, 2);
  await openForm();
  await base.must('POST', '/api/aeon/pause', { reason: '吃個飯' });
  await press('開這個世界');
  const [world] = await worlds(base);
  assert.deepEqual([world.status, globalThis.location.hash], ['draft', `#/worlds/${world.id}`]);
  assert.match(words('.toast').join(''), /世界開好了，還沒開始：/);
});

test('before the record is downloaded somebody learns what is in it, and where the result for others is', async (t) => {
  const base = await begin(t);
  const { id } = await runningWorld(base, 2, { template: 'freeform', config: { setting: '一間山屋，兩個人。' } });
  await open(`#/worlds/${id}`);
  await press('更多');
  await press('匯出紀錄檔');
  const isAsked = () => asked.includes(`GET /worlds/${id}/export`);
  assert.match(words('dialog .overlay-body').join(''), /用來檢查和保存.*悄悄話.*只給某一位看的結果/);
  assert.deepEqual(all('dialog a').map(({ textContent, href }) => [textContent, href]), [['看結果', `#/worlds/${id}/report`]]);
  assert.equal(isAsked(), false);
  const before = page.handed;
  await press('下載');
  assert.deepEqual([isAsked(), page.handed - before, all('dialog').length], [true, 1, 0]);
});
