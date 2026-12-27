import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sayBack } from '../public/js/pages/connect-words.mjs';
import { keyCovers } from '../src/core/keys.mjs';
import { addResidents, claimAll, openBase, runningWorld } from './helpers.mjs';

const NOW = new Date(2026, 11, 27, 10).getTime();

// Every kind of work there is: rounds in an ordinary world and in one with research copies, a round to host, and
// assignments with and without a resident.
async function everything(context) {
  const base = openBase(context);
  const { id: free, residents } = await runningWorld(base, 2, { name: '雨夜的客棧', template: 'freeform', config: { setting: '一間客棧' } });
  for (const { key, taskId } of await claimAll(base, residents, free)) await base.agent(key, 'act', { task_id: taskId, action: { kind: 'intent', do: '等著' } });
  const { id: harbor, residents: [player] } = await runningWorld(base, 1, { name: '河口市集', template: 'harbor' });
  const { world: { id: study } } = await base.must('POST', '/api/worlds', { name: '記憶對照', template: 'harbor', residents, research: { condition: 'full' } });
  await base.must('POST', `/api/worlds/${study}/start`);
  await base.must('POST', '/api/tasks', { title: '寫一段介紹', brief: '寫三句話。', resident_id: player });
  await base.must('POST', '/api/tasks', { title: '整理筆記', brief: '寫三句話。' });
  const tasks = await base.store.list('tasks');
  assert.deepEqual([...new Set(tasks.map(({ kind }) => kind))].toSorted(), ['assignment', 'host', 'turn']);
  const [{ worlds }, { residents: people }] = [await base.must('GET', '/api/worlds/names'), await base.must('GET', '/api/life')];
  return { base, free, harbor, study, player, tasks, choices: { worlds, residents: people } };
}

test('the sentence promises what the server allows, for every kind of connection', async (t) => {
  const { base, free, harbor, study, player, tasks, choices } = await everything(t);
  assert.deepEqual(choices.worlds.map(({ id, hosted, study: apart }) => [id, hosted, apart]), [[study, false, true], [harbor, false, false], [free, true, false]]);
  const promise = { turn: /做決定|扮演/, host: /當.*主持人/, assignment: /交辦/ };
  const kinds = [
    { type: 'all' }, { type: 'assignment' }, { type: 'host' }, { type: 'life' }, { type: 'resident', resident_id: player },
    ...[free, harbor, study].map((id) => ({ type: 'world', world_id: id })),
  ];
  for (const scope of kinds) {
    const { key } = await base.must('POST', '/api/keys', { label: '我的 AI', scope });
    const row = await base.store.get('keys', { id: key.id });
    const covered = tasks.filter((task) => keyCovers(row, task));
    const said = sayBack(choices, { person: 'any', steps: 5, label: '我的 AI', days: 30, ...scope }, NOW);
    const [may, mayNot = ''] = said.split('不能');
    for (const [kind, words] of Object.entries(promise)) assert.equal(words.test(may), covered.some((task) => task.kind === kind), `${kind}: ${said}`);
    assert.equal(may.includes('過日子'), scope.type === 'life', said);
    assert.equal(mayNot.includes('過日子'), scope.type === 'all', said);
    assert.equal(said.includes('研究副本'), scope.type === 'all', said);
    assert.equal(covered.some((task) => task.world_id === study), scope.world_id === study, 'only a connection for that very world reaches it');
    assert.match(said, /^「我的 AI」/);
    assert.match(said, /1 月 26 日之後失效，隨時可以收回。$/);
  }
});

test('a promise is only made where there is something to keep it for', async (t) => {
  const base = openBase(t);
  const [resident] = await addResidents(base.ctx, 1);
  const choices = { worlds: [], residents: (await base.must('GET', '/api/life')).residents };
  const say = (values) => sayBack(choices, { label: '', days: 30, ...values }, NOW);
  assert.equal(say({ type: 'all' }), '「這條連線」可以替世界裡的居民做決定，也能做你交辦的事。不能陪居民過日子，需要的話另外建立一條。2027 年 1 月 26 日之後失效，隨時可以收回。');
  assert.equal(say({ type: 'resident', resident_id: resident, days: 3 }), '「這條連線」只能扮演「居民1」，也做你交辦給他的事。12 月 30 日之後失效，隨時可以收回。');
  for (const [values, words] of [[{ type: 'world', world_id: '' }, '只能參加你選的那個世界'], [{ type: 'resident', resident_id: '' }, '只能扮演你選的那位居民']]) {
    assert.ok(say(values).includes(words), 'nothing is picked yet');
  }
  assert.doesNotMatch(say({ type: 'all', days: undefined }), /失效|NaN/, 'no date while the field is empty');
});

test('daily life says who, how often, whom it sets going, and what makes it stop', async () => {
  const row = (name, more) => ({ resident_id: name, name, status: 'ready', enabled: true, continuous: false, remaining: 0, ...more });
  const [fresh, spent, free, half] = [row('林潮', { enabled: false, status: 'closed' }), row('米洛', { status: 'budget_end' }), row('阿岑', { continuous: true }), row('蘇晴', { remaining: 3 })];
  const last = row('小虎', { status: 'busy' });
  const say = (residents, values) => sayBack({ worlds: [], residents }, { type: 'life', label: '甲', person: 'any', steps: 5, ...values }, NOW);

  assert.equal(say([free, half]), '「甲」會輪流陪居民過日子，最多選 5 次。');
  assert.equal(say([fresh, free]), '「甲」會輪流陪居民過日子，最多選 5 次。', 'whoever has not started is left alone while others can go on');
  assert.equal(say([fresh]), '「甲」會輪流陪居民過日子，最多選 5 次。建立之後，林潮就可以開始活動，先給 5 步。');
  assert.equal(say([fresh, free], { person: '林潮', web: true }), '「甲」會陪林潮過日子，最多選 5 次，也可以讀你核准的網頁。建立之後，林潮就可以開始活動，先給 5 步。');
  assert.equal(say([spent, free], { person: '米洛' }), '「甲」會陪米洛過日子，最多選 5 次。米洛的步數用完了，會再給 5 步。');
  assert.equal(say([spent, half]), '「甲」會輪流陪居民過日子，最多選 5 次。米洛的步數用完了，會再給 5 步。');
  assert.equal(say([half, last]), '「甲」會輪流陪居民過日子，最多選 5 次。他們一共還有 3 步，用完就停。');
  assert.equal(say([half], { person: '蘇晴', steps: 3 }), '「甲」會陪蘇晴過日子，最多選 3 次。');
  assert.equal(say([half], { person: '蘇晴' }), '「甲」會陪蘇晴過日子，最多選 5 次。蘇晴還有 3 步，用完就停。');

  const [some, once] = [row('阿福', { enabled: false, status: 'closed', remaining: 2 }), row('小雨', { enabled: false, status: 'closed', continuous: true })];
  assert.equal(say([some]), '「甲」會輪流陪居民過日子，最多選 5 次。建立之後，阿福就可以開始活動，一共 5 步。');
  assert.equal(say([some], { steps: 1 }), '「甲」會輪流陪居民過日子，最多選 1 次。建立之後，阿福就可以開始活動，一共 2 步。');
  assert.equal(say([fresh, some], { person: 'group', residents: ['林潮', '阿福'] }), '「甲」會陪林潮、阿福過日子，最多選 5 次。建立之後，林潮、阿福就可以開始活動，他們一共 10 步。');

  const endless = (residents, values) => say(residents, { endless: true, ...values });
  assert.equal(endless([once]), '「甲」會輪流陪居民過日子，不限次數。建立之後，小雨就可以開始活動，先給 5 步，用完就停。原本設的「不限步數」會關掉。');
  assert.equal(endless([fresh, spent, free, half], { person: 'group', residents: ['林潮', '米洛', '阿岑'] }),
    '「甲」會陪林潮、米洛、阿岑過日子，不限次數。建立之後，林潮、米洛就可以開始活動，每位先給 5 步，用完就停。阿岑不限步數，會一直選到你收回為止，可能一直產生 AI 的費用。');
  assert.equal(endless([spent], { person: '米洛' }), '「甲」會陪米洛過日子，不限次數。米洛的步數用完了，會再給 5 步，用完就停。');
  assert.equal(endless([half], { person: '蘇晴' }), '「甲」會陪蘇晴過日子，不限次數。蘇晴還有 3 步，用完就停。');
  assert.equal(endless([free]), '「甲」會輪流陪居民過日子，不限次數。阿岑不限步數，會一直選到你收回為止，可能一直產生 AI 的費用。');

  const asleep = row('春美', { status: 'resting', remaining: 9, wake_at: '2027-01-02T04:00:00.000Z' });
  assert.match(say([asleep]), /最多選 5 次。春美還在休息，.*2.* 之後才會繼續。$/);
  assert.doesNotMatch(say([asleep, half]), /休息/, 'somebody else is awake');
  assert.match(say([{ ...asleep, remaining: 0 }]), /春美的步數用完了，會再給 5 步。$/, 'whoever is given steps wakes up');

  assert.match(say([fresh], { person: 'group', residents: [] }), /^「甲」會陪你挑的居民過日子，最多選 5 次。$/);
  assert.equal(say([fresh], { steps: undefined }), '「甲」會輪流陪居民過日子。建立之後，林潮就可以開始活動，先給幾步。', 'an empty number is not the same as no limit');
  const many = Array.from({ length: 6 }, (_, index) => row(`居民${index}`, { enabled: false }));
  assert.match(say(many, { person: 'group', residents: many.map(({ resident_id: id }) => id) }), /會陪居民0、居民1等 6 位過日子.*建立之後，居民0、居民1等 6 位就可以開始活動，每位先給 5 步。/);
});
