// A world of every kind there is, from making it to putting it back somewhere else. A template is known in several
// places. Whoever adds one and forgets a place hears about it here, in the words of the person who would run into it.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { designBrief } from '../public/js/design-brief.mjs';
import { addResidents, openBase } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const { base, all, open, press, alarms } = await openApp();
const { must } = base;
const read = (name) => readFileSync(new URL(`../docs/${name}`, import.meta.url), 'utf8').replaceAll('\r\n', '\n');
const main = () => all('main')[0].textContent;

// The page about a task shows what the AI got to see. These parts say nothing to a person, or stand elsewhere on the page.
const NOT_SHOWN = ['seat', 'seats', 'people', 'round', 'tick', 'currency', 'steps_used'];
const isThere = (value) => value != null && value !== '' && (typeof value !== 'object' || Object.keys(value).length > 0);

async function openWorld({ id: template, name, config }) {
  const required = config.filter((field) => field.required).map(({ key }) => [key, '看看大家怎麼做。']);
  const { world: { id } } = await must('POST', '/api/worlds', { name, template, residents: await addResidents(base.ctx, 3), max_rounds: 2, seed: 7, config: Object.fromEntries(required) });
  await must('POST', `/api/worlds/${id}/start`, {});
  return id;
}

for (const template of (await must('GET', '/api/templates')).templates) {
  test(`${template.name}: a world of this kind can be played, read, handed on, checked and put back`, async (t) => {
    const id = await openWorld(template);
    const [task] = (await must('GET', `/api/worlds/${id}`)).tasks;
    const { packet: { view, actions } } = await must('GET', `/api/tasks/${task.id}`);

    await t.test('the page about a task says what the resident sees and everything they can do', async () => {
      await open(`#/tasks/${task.id}`);
      const [seen, shown] = [Object.keys(view).filter((key) => !NOT_SHOWN.includes(key) && isThere(view[key])), all('.task-packet dt').map(({ textContent }) => textContent)];
      assert.equal(shown.length, seen.length, `the AI sees ${seen}, the page shows ${shown}`);
      await press('可以做的事');
      assert.equal(all('.task-move').length, actions.length, `the AI can choose ${actions.map(({ kind }) => kind)}, the page says ${all('.task-move').map(({ textContent }) => textContent)}`);
    });

    await t.test('somebody without an AI can watch it move, and the activity says what everybody did', async () => {
      await must('POST', `/api/worlds/${id}/demo-round`, {});
      for (const address of [`worlds/${id}`, `activity?world=${id}`]) {
        await open(`#/${address}`);
        assert.deepEqual(alarms(), [], address);
        assert.doesNotMatch(main(), /做了一個決定/, address);
      }
    });

    await t.test('the result can be handed on', async () => {
      await open(`#/worlds/${id}/report`);
      assert.deepEqual(alarms(), []);
      assert.match(main(), /居民/);
    });

    await t.test('the record can be checked, and a backup brings the world back as it was', async () => {
      assert.equal((await must('POST', '/api/verify', await must('GET', `/api/worlds/${id}/export`))).ok, true);
      const other = openBase(t);
      await other.must('POST', '/api/aeon/import', { backup: await must('GET', '/api/aeon/export') });
      const report = `/api/worlds/${id}/report`;
      assert.deepEqual(await other.must('GET', report), await must('GET', report));
    });

    await t.test('the documents say what can be done in it, and how to ask an AI for one', () => {
      const [, about] = read('templates.md').split(`\n## ${template.name} \`${template.id}\`\n`);
      assert.ok(about, 'docs/templates.md has a part about it');
      for (const { kind } of actions) assert.ok(about.split('\n## ')[0].includes(`| \`${kind}\` |`), `docs/templates.md explains ${kind}`);
      assert.ok(designBrief().includes(`For "${template.id}"`), 'the text for an AI that designs worlds');
      assert.ok(read('designs.md').includes(`\`${template.id}\``), 'docs/designs.md');
    });
  });
}
