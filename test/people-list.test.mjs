// The lists people really have, and what AEON makes of them before anybody is added.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPeople } from '../src/core/people-list.mjs';
import { openBase } from './helpers.mjs';

const plain = ({ people }) => people.map(({ name, persona }) => [name, persona]);
const SMALL = [['小滿', '膽子小，但很努力'], ['老周', '退休的帳房：花錢前先算一遍'], ['Maya Chen', '好奇，什麼都想問為什麼']];
const same = (text, wanted = SMALL) => assert.deepEqual(plain(readPeople(text)), wanted, text);

test('one person on each line, however the line is written', () => {
  same('小滿：膽子小，但很努力\n老周：退休的帳房：花錢前先算一遍\nMaya Chen：好奇，什麼都想問為什麼');
  same('- 小滿：膽子小，但很努力\r\n- 老周: 退休的帳房：花錢前先算一遍\r\n\r\n- **Maya Chen**：好奇，什麼都想問為什麼\r\n');
  same('1. 小滿 - 膽子小，但很努力\n2、老周：退休的帳房：花錢前先算一遍\n（3）Maya Chen — 好奇，什麼都想問為什麼');
  same('1.\t小滿：膽子小，但很努力\n2.\t老周：退休的帳房：花錢前先算一遍\n3.\tMaya Chen：好奇，什麼都想問為什麼');
  same('小滿，膽子小，但很努力\n老周（退休的帳房：花錢前先算一遍）\nMaya Chen  好奇，什麼都想問為什麼');
  same('Amelia 細心，喜歡把事情寫成清單\n阿岳 話少但可靠\n陳 大文', [['Amelia', '細心，喜歡把事情寫成清單'], ['阿岳', '話少但可靠'], ['陳 大文', '']]);
  same('小滿、老周、小雨', [['小滿', ''], ['老周', ''], ['小雨', '']]);
  same('Amelia, Benedict, Celeste', [['Amelia', ''], ['Benedict', ''], ['Celeste', '']]);
  same('小滿\n老周\nMaya Chen', [['小滿', ''], ['老周', ''], ['Maya Chen', '']]);
});

test('a few lines for each person, the way a chat AI answers', () => {
  const { people, skipped, problems } = readPeople(['以下是三位居民的名單：', '', '### 1. **小滿**', '- 個性：膽子小，但很努力', '- 角色：學徒', '- 底線：不懂就問', '',
    '### 2. **老周**', '- 個性：退休的帳房', '', '希望這份名單對你有幫助！'].join('\n'));
  assert.deepEqual(people.map(({ line, name, persona, core }) => [line, name, persona, core]), [
    [3, '小滿', '膽子小，但很努力', { role: '學徒', boundaries: '不懂就問' }], [8, '老周', '退休的帳房', undefined]]);
  assert.deepEqual([skipped.map(({ line }) => line), problems], [[1, 11], []]);

  const labelled = readPeople('名字：小滿\n個性：膽子小\n不過很努力\n\n名字：老周，個性：愛算帳，偏好：先看總價；不賒帳');
  assert.deepEqual(plain(labelled), [['小滿', '膽子小\n不過很努力'], ['老周', '愛算帳']]);
  assert.deepEqual(labelled.people[1].preferences, ['先看總價', '不賒帳']);
});

test('a table copied from a spreadsheet, from a chat, or saved as a file', () => {
  same('小滿\t膽子小，但很努力\n老周\t退休的帳房：花錢前先算一遍\nMaya Chen\t好奇，什麼都想問為什麼\n');
  same('編號\t姓名\t個性\r\n1\t小滿\t膽子小，但很努力\r\n2\t老周\t退休的帳房：花錢前先算一遍\r\n3\tMaya Chen\t好奇，什麼都想問為什麼\r\n');
  same('這是整理好的表格\n\n| 名字 | 個性 |\n|---|:---:|\n| 小滿 | 膽子小，但很努力 |\n| **老周** | 退休的帳房：花錢前先算一遍 |\n| Maya Chen | 好奇，什麼都想問為什麼 |\n');
  same('| 小滿 | 膽子小，但很努力 |\n| 老周 | 退休的帳房：花錢前先算一遍 |\n| Maya Chen | 好奇，什麼都想問為什麼 |');
  same('名字,個性\n小滿,"膽子小，但很努力"\n老周,退休的帳房：花錢前先算一遍\nMaya Chen,好奇，什麼都想問為什麼');

  const { people, ignored, problems } = readPeople('姓名\t部門\t性格\t職業\n小滿\t倉儲\t"膽子小\n說話""很""小聲"\t學徒\n\t倉儲\t愛笑\t\n老周\t會計\t\t帳房');
  assert.deepEqual(people.map(({ line, name, persona, core }) => [line, name, persona, core]), [[2, '小滿', '膽子小\n說話"很"小聲', { role: '學徒' }], [5, '老周', '', { role: '帳房' }]]);
  assert.deepEqual(ignored, ['部門'], 'a column that has no place here is named, not lost without a word');
  assert.deepEqual(problems, [{ line: 4, text: '倉儲 愛笑', zh: '這一行沒有名字。' }]);
});

const LISTED = SMALL.map(([name, persona]) => ({ name, persona }));

test('JSON in every form that was accepted before, and the ones a chat AI makes of it', () => {
  for (const value of [LISTED, { profiles: LISTED }, { batch: '第一批', residents: LISTED }, Object.fromEntries(SMALL)]) same(JSON.stringify(value));
  same(JSON.stringify(LISTED[0], null, 2), [SMALL[0]]);
  same(`好的，這是 [3 位] 居民的資料：\n\n\`\`\`json\n${JSON.stringify(LISTED, null, 2)}\n\`\`\`\n\n希望對你有幫助！`);
  same('[\n  {“name”: “小滿”, “persona”: “膽子小”},\n  {"名字": "老周", "個性": ["愛算帳", "話少"],},\n]', [['小滿', '膽子小'], ['老周', '愛算帳、話少']]);
  const [person] = readPeople(JSON.stringify([{ name: 'Maya', core: { role: 'Archivist', values: 'Care' }, preferences: ['Dates'], training: ['Ask twice'], age: 31 }])).people;
  assert.deepEqual([person.core, person.preferences, person.training], [{ role: 'Archivist', values: 'Care' }, ['Dates'], ['Ask twice']]);
  assert.deepEqual(readPeople('[{"name":"Maya","age":31,"core":{"role":"x"}}]').ignored, ['age']);
});

test('one broken entry is pointed out and does not cost the others', () => {
  const text = JSON.stringify(LISTED, null, 2).replace('花錢前先算一遍"', '花錢前先算一遍');
  const { people, problems } = readPeople(`\`\`\`json\n${text}\n\`\`\``);
  assert.deepEqual(plain({ people }), SMALL);
  assert.deepEqual(people.map(({ line, notes }) => [line, notes.length]), [[3, 0], [7, 1], [11, 0]], 'it says which one to look at, and in which line it begins');
  assert.deepEqual(problems, []);
  const nameless = readPeople('[\n  {"name": "小滿", "persona": "膽子小"},\n  {"persona": "沒有名字的人"}\n]');
  assert.deepEqual([plain(nameless), nameless.problems.map(({ line, zh }) => [line, zh])], [[['小滿', '膽子小']], [[3, '這一位沒有名字。']]]);
});

test('a long row of the same sign does not hold up the reading', () => {
  for (const text of ['|'.repeat(20_000), `x${'"'.repeat(20_000)}x`, `{"name":"x"\n${'好'.repeat(4000)}\n`.repeat(4), `名字：小滿 ${'，'.repeat(20_000)}好`, `小滿${'」'.repeat(20_000)}好：膽子小`]) {
    const start = performance.now();
    readPeople(text);
    const taken = Math.round(performance.now() - start);
    assert.ok(taken < 500, `${text.slice(0, 12)} took ${taken} ms`);
  }
});

test('what is wrong with somebody is said beside them, before anything is stored', () => {
  const { people } = readPeople(`小滿：膽子小\n${'很'.repeat(41)}：名字太長\n老周：${'算'.repeat(2001)}\n小滿：另一位`);
  assert.deepEqual(people.map(({ notes }) => notes), [[], ['名字最多 40 個字，這裡有 41 個，請改短。'], ['個性最多 2000 個字，這裡有 2001 個，請改短。'], ['和第 1 行同名。']]);
  const many = readPeople(Array.from({ length: 203 }, (_, index) => `居民${index + 1}：第 ${index + 1} 位`).join('\n'));
  assert.deepEqual([many.people.length, many.problems[0].line, many.problems[0].zh.includes('3 位沒有讀進來')], [200, 201, true]);
});

test('reading a list stores nothing, and what the page sends back afterwards is added as it was corrected', async (t) => {
  const base = openBase(t);
  const count = async () => (await base.must('GET', '/api/residents')).residents.length;
  await base.must('POST', '/api/residents', { name: '小滿', persona: '原本就在的人' });
  const read = await base.must('POST', '/api/residents/read', { text: '小滿：膽子小\n老周：愛算帳', era: 'living' });
  assert.deepEqual(read.people.map(({ notes }) => notes), [['已經有一位同名的居民，加入後會是兩位。'], []]);
  assert.equal(await count(), 1);
  const refused = await base.admin('POST', '/api/residents/read', { text: '好的，沒問題！' });
  assert.deepEqual([refused.status, refused.body.error.message], [422, '「內容」裡看不出有誰。每行寫一位，像「小滿：膽子小但很努力」。']);

  const wrong = await base.admin('POST', '/api/eras/living/import', { version: 1, profiles: [{ name: '阿岳' }, { name: '老周', persona: '算'.repeat(2001) }] });
  assert.equal(wrong.body.error.message, '「個性」不能超過 2000 個字。（第 2 位，老周）');
  assert.equal(await count(), 1);
  await base.must('POST', '/api/eras/living/import', { version: 1, profiles: read.people.slice(1).map(({ name, persona }) => ({ name, persona })) });
  assert.equal(await count(), 2);
});
