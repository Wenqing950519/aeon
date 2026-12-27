// What the pages of the tasks tell a person: who will do what waits, what they can do about it, and what came of it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addResidents, openBase, runningWorld } from './helpers.mjs';
import { openApp } from './whole-app.mjs';

const { all, open, press, settled, use } = await openApp();

// Another AEON for every test, and nothing left from the page before.
async function begin(t) {
  const base = openBase(t);
  use(base);
  await open('#/glossary');
  return base;
}
const comes = () => all('main .who-comes').map((node) => ({
  says: node.querySelector('.mark').textContent, ways: node.querySelectorAll('a, button').map((way) => [way.textContent, way.getAttribute('href')]),
}));
const assign = async (base, more) => (await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '介紹自己。', ...more })).task.id;

test('the board and the task say whether an AI will come, and what to do when none will', async (t) => {
  const base = await begin(t);
  const id = await assign(base);
  const nobody = '現在沒有 AI 會來做。';
  await open('#/tasks');
  assert.deepEqual(comes(), [{ says: nobody, ways: [['讓 AI 連進來', '#/connect?new=1'], ['用聊天 AI 貼一次', `#/tasks/${id}`]] }]);
  await open(`#/tasks/${id}`);
  assert.deepEqual(comes(), [{ says: nobody, ways: [['讓 AI 連進來', '#/connect?new=1']] }], 'the three steps with a chat AI are right below');
  assert.equal(all('main .panel-head h2').at(-1).textContent, '用聊天 AI 貼一次');

  const secret = await base.key({ type: 'all' }, '桌上的助手');
  await open('#/tasks');
  assert.deepEqual(comes()[0].says, '「桌上的助手」還沒接上，接上之後才會做。');
  await base.agent(secret, 'status');
  base.clock.minutes(30);
  await open(`#/tasks/${id}`);
  assert.deepEqual(comes(), [{ says: '「桌上的助手」已經離開，要請它回來才會做。', ways: [['請它回來', null]] }]);
  await press('請它回來');
  const words = all('dialog pre')[0].textContent;
  assert.deepEqual([/把等著的任務一件一件做完/.test(words), words.includes(secret)], [true, false]);
});

test('nobody uses a tidied memory without having seen what is not in it', async (t) => {
  const base = await begin(t);
  const [resident] = await addResidents(base.ctx, 1);
  for (const text of ['先看價錢', '不可以把客戶的電話給別人', '老闆花生過敏']) await base.must('POST', `/api/residents/${resident}/memory/add`, { text });
  const id = await assign(base, { resident_id: resident });
  await base.must('POST', `/api/tasks/${id}/paste`, { text: JSON.stringify({ summary: '整理好了', memory_items: [{ text: '先看價錢', kind: 'skill', importance: 8 }] }) });
  await open(`#/tasks/${id}`);
  assert.match(all('main')[0].textContent, /現在的記憶有 2 條沒有寫進這份清單。更新時會列出來，讓你決定要不要留下。/);

  await press('更新居民1的記憶');
  const boxes = all('dialog input').filter(({ type }) => type === 'checkbox');
  assert.deepEqual(boxes.map((box) => [box.closest('label').textContent, box.checked]), [['不可以把客戶的電話給別人經驗，重要程度 5', false], ['老闆花生過敏經驗，重要程度 5', false]]);
  boxes[0].checked = true;
  all('dialog form')[0].dispatchEvent(new Event('submit', { cancelable: true }));
  await settled();
  const { memory: { items } } = await base.must('GET', `/api/residents/${resident}`);
  assert.deepEqual(items.map(({ text }) => text), ['先看價錢', '不可以把客戶的電話給別人']);
  assert.match(all('main')[0].textContent, /這份清單已經採用，寫進記憶了。/);
});

test('in a world, the connection that is let in is one for that world', async (t) => {
  const base = await begin(t);
  const { id } = await runningWorld(base, 2, { template: 'harbor' });
  const { tasks: [task] } = await base.must('GET', '/api/tasks?status=open');
  await open(`#/tasks/${task.id}`);
  assert.deepEqual(comes()[0].ways, [['讓 AI 連進來', `#/connect?new=1&world=${id}`]]);
  await base.must('POST', `/api/worlds/${id}/pause`, { reason: '吃個飯' });
  await open('#/tasks');
  assert.deepEqual(comes(), [], 'nobody could take anything from a paused world');
});

test('an AI at work goes on by itself, so nobody is asked to do anything', async (t) => {
  const base = await begin(t);
  const [resident] = await addResidents(base.ctx, 1);
  const [first, second] = [await assign(base, { resident_id: resident }), await assign(base)];
  const secret = await base.key({ type: 'all' }, '桌上的助手');
  await base.agent(secret, 'next');
  await open('#/tasks');
  assert.deepEqual(comes(), [{ says: '「桌上的助手」正在做另一件，做完會接著做。', ways: [] }]);
  await open(`#/tasks/${first}`);
  assert.deepEqual(comes(), [], 'this one is being done');
  await base.agent(secret, 'report', { task_id: first, report: { summary: '好了' } });
  await base.agent(secret, 'next');
  await base.agent(secret, 'report', { task_id: second, report: { summary: '也好了' } });
  await open('#/tasks');
  assert.deepEqual(comes(), [], 'nothing waits any more');
});
