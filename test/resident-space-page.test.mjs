import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPeople } from '../src/core/people-list.mjs';
import { smallPage } from './small-page.mjs';

const member = (id, name) => ({ id, name, days: [], status: 'active', worlds: { total: 0, latest: [] },
  memory_count: 0, memory_limit: 20, tasks_done: 0, pending_lessons: 0 });

async function pageFor() {
  const page = smallPage();
  globalThis.location.search = '?space=spc_test';
  const { default: residentsPage } = await import('../public/js/pages/residents.mjs');
  const panel = page.querySelector('#app');
  const residents = [member('res_local', 'Maya Chen')];
  const kinds = {};
  const daily = [member('res_daily', 'Alexandria Francesca Bennett')];
  const posts = [];
  const gets = new Map([
    ['/life', () => ({ residents: [] })], ['/eras', () => ({ eras: [{ id: 'living', name: '本紀元居民', kind: 'living', count: residents.length, version: 1 }] })],
    ['/space-people', () => ({ kinds })], ['/space-people/daily', () => ({ residents: daily })],
    ['/residents', () => ({ residents, lessons: { pending: 0 } })],
  ]);
  const add = (kind, name) => {
    const person = member(`res_${residents.length}`, name);
    residents.push(person);
    kinds[person.id] = kind;
    return person;
  };
  const create = new Map([
    ['/space-people', ({ kind, count, ids }) => {
      const members = ids ? daily.filter(({ id }) => ids.includes(id)).map(({ name }) => add(kind, name)) :
        Array.from({ length: count }, (_, i) => add(kind, `空白 ${i + 1}`));
      return { added: members.length, members };
    }],
    ['/residents/read', ({ text }) => readPeople(text)],
    ['/eras/living/import', ({ profiles }) => ({ members: profiles.map(({ name }) => add('controlled', name)) })],
  ]);
  let refresh;
  const ctx = {
    query: {}, signal: new AbortController().signal,
    api: { get: async (path) => gets.get(path)(), post: async (path, body) => { posts.push([path, body]); return create.get(path)(body); } },
    live: ({ draw, load }) => { refresh = async () => panel.replaceChildren(draw(await load())); return panel; },
    refresh: () => refresh(),
  };
  residentsPage.render(ctx);
  await refresh();
  const all = (selector) => page.querySelectorAll(selector);
  const press = async (label) => {
    const node = all('button').findLast((item) => item.textContent.trim() === label);
    assert.ok(node, `找不到「${label}」`);
    node.click();
    await new Promise(setImmediate);
  };
  return { all, panel, posts, press };
}

test('research residents can mix blank, controlled and daily copies without starting daily activity', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const page = await pageFor();
  assert.match(page.panel.textContent, /Maya Chen.*可控居民/s);
  await page.press('加入居民');
  await page.press('增加空白居民');
  const count = page.all('dialog [name="count"]')[0];
  assert.equal(count.getAttribute('max'), '144');
  count.value = '2';
  await page.press('增加');
  assert.deepEqual(page.posts.at(-1), ['/space-people', { kind: 'blank', count: 2 }]);
  assert.match(page.panel.textContent, /空白 2.*空白居民/s);

  await page.press('加入居民');
  await page.press('複製日常居民');
  const box = page.all('dialog input[type="checkbox"]')[0];
  box.checked = true;
  box.dispatchEvent(new Event('change'));
  await page.press('複製選取的居民');
  assert.deepEqual(page.posts.at(-1), ['/space-people', { kind: 'copy', ids: ['res_daily'] }]);
  assert.match(page.panel.textContent, /Alexandria Francesca Bennett.*日常居民副本/s);

  await page.press('加入居民');
  await page.press('貼上名單');
  page.all('dialog textarea')[0].value = 'Name: Personality\nJordan Lake: Patient and precise';
  await page.press('下一步：核對');
  await page.press('加入這 1 位');
  const [path, body] = page.posts.at(-1);
  assert.equal(path, '/eras/living/import');
  assert.deepEqual(body.profiles.map(({ name, persona }) => [name, persona]), [['Jordan Lake', 'Patient and precise']]);
  assert.match(page.panel.textContent, /Jordan Lake.*可控居民/s);
  assert.equal(page.all('dialog').length, 0);
  assert.ok(page.posts.every(([path]) => path !== '/life'));
});
