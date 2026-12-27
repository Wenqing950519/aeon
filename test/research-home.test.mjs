// A research tab uses the same pages and response shapes but cannot start daily activities.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { populateSpace } from '../src/core/space-people.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { firstMorning, successful } from './life-helpers.mjs';
import { smallPage } from './small-page.mjs';

const page = smallPage();
globalThis.location.search = '?space=study';
const { default: home } = await import('../public/js/pages/life.mjs');
const { default: person } = await import('../public/js/pages/resident.mjs');
const { default: connect } = await import('../public/js/pages/connect.mjs');
const { openInvite } = await import('../public/js/pages/connect-invite.mjs');
const { openConnection } = await import('../public/js/pages/connect-detail.mjs');
const { openWay } = await import('../public/js/pages/connect-recipes.mjs');
const { startCompare } = await import('../public/js/pages/overview-compare.mjs');
const { sourceLink } = await import('../public/js/pages/resident-lessons.mjs');

function tab(t) {
  t.after(() => page.querySelectorAll('dialog').forEach((dialog) => dialog.close()));
  const base = openBase(t);
  const get = (path) => base.must('GET', '/api' + path);
  const ctx = {
    api: { get }, query: {}, signal: new AbortController().signal, params: {}, setTitle() {},
    readOverview: () => get('/overview'),
    live: async ({ load, draw }) => draw(await load()),
  };
  return { ctx, base };
}

test('research home keeps the next actions, actual counts, pending work and news together', async (t) => {
  const { ctx, base } = tab(t);
  const empty = await home.render(ctx);
  assert.doesNotMatch(empty.textContent, /過日子|幫居民選|開始活動|先看看示範/);
  const links = empty.querySelectorAll('a').map((node) => node.getAttribute('href'));
  for (const href of ['#/residents', '#/worlds?new=1', '#/tasks?new=1', '#/lab', '#/activity']) assert.ok(links.includes(href), href);
  assert.match(empty.textContent, /空白.*可控.*日常居民副本/);
  const residents = await addResidents(base.ctx, 3);
  await base.must('POST', '/api/worlds', { residents, template: 'harbor', name: '同一個市集' });
  await base.must('POST', '/api/tasks', { title: '觀察結果', brief: '比較買法' });
  const updated = await home.render(ctx);
  assert.deepEqual(updated.querySelectorAll('.tile-value').map((value) => value.textContent), ['3位', '1個', '1件', '1件']);
  assert.match(updated.querySelector('.home-waiting').textContent, /同一個市集/);
  assert.match(updated.querySelector('.home-news').textContent, /觀察結果/);
  assert.doesNotMatch(updated.textContent, /活動設定|留言板|幫.*選一件事/);
});

test('a research resident opens on memory, even from a daily link, and can still compare', async (t) => {
  const { ctx, base } = tab(t);
  [ctx.params.id] = await addResidents(base.ctx, 1);
  ctx.query = { tab: 'life', choose: '1' };
  const node = await person.render(ctx);
  assert.equal(node.querySelector('[role="tabpanel"]').getAttribute('aria-label'), '記憶');
  assert.doesNotMatch(node.textContent, /讓 AI 幫他選|活動設定|最近是誰陪他/);
  assert.equal(page.querySelector('dialog'), null);
  assert.equal(sourceLink({ via: 'life', step: 2 }, null, ctx.params.id), '生活第 2 步');
  ctx.query = { tab: 'lab' };
  assert.match((await person.render(ctx)).textContent, /開始比較/);
  await startCompare(ctx);
  const prompt = page.querySelector('dialog');
  assert.doesNotMatch(prompt.textContent, /讓 AI 幫居民選/);
  prompt.close();
});

test('a daily copy with a question but no recorded steps or memories can enter the comparison', async (t) => {
  const daily = await firstMorning(t);
  const reader = await daily.key('read');
  await reader.read(await successful(reader.next()), 'read-once', 'roster', { open_question: '最早的班次是幾點？' });
  const { ctx, base } = tab(t);
  const { members: [copy] } = await populateSpace(base.ctx, daily.base.ctx, { kind: 'copy', ids: [daily.id] });
  let opened;
  ctx.go = (...args) => { opened = args; };
  await startCompare(ctx);
  assert.deepEqual(opened, ['/residents/' + copy.id, { tab: 'lab' }]);
});

async function connections(ctx) {
  let region;
  connect.render({ ...ctx, live: (options) => { region = options; return null; } });
  const { load, draw } = region;
  const data = await load();
  return { node: draw(data), recipes: data.recipes };
}

test('a research connection offers work, even when an old link asks for a daily visit', async (t) => {
  const { ctx, base } = tab(t);
  await addResidents(base.ctx, 1);
  const { node, recipes } = await connections(ctx);
  assert.doesNotMatch(node.textContent, /替居民選一件事/);
  openWay(recipes.find(({ links }) => links));
  const instructions = page.querySelector('dialog');
  assert.doesNotMatch(instructions.textContent, /或一位居民|看居民/);
  instructions.close();
  await openInvite(ctx, { life: '1' });
  const form = page.querySelector('dialog');
  assert.equal(form.querySelector('input:checked').value, 'all');
  assert.doesNotMatch(form.textContent, /過日子|陪誰|活動設定/);
  assert.match(form.textContent, /扮演同一位居民/);
  form.close();
});

test('a restored daily connection can be reviewed and revoked without inviting an AI back', async (t) => {
  const { ctx, base } = tab(t);
  await base.key({ type: 'life' });
  const { node } = await connections(ctx);
  assert.match(node.textContent, /還能用 0.*已失效 1/);
  const { keys: [key] } = await ctx.api.get('/keys');
  await openConnection(ctx, key);
  const details = page.querySelector('dialog');
  assert.match(details.textContent, /僅供查閱/);
  assert.match(details.textContent, /收回/);
  assert.doesNotMatch(details.textContent, /請它回來|重新拿代碼|再建立一條/);
  details.close();
});
