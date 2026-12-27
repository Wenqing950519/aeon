// Lists the way people really paste them. Each case says who is read from it, and what the page points out before anybody is
// added: 「2 小滿：膽子小」 is a person from line 2, a ※ behind it that there is something to look at, 「第 3 行：…」 a problem,
// and 「略過 1」 a line that names nobody.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readPeople } from '../src/core/people-list.mjs';
import { openBase } from './helpers.mjs';

const TWO = ['1 小滿：膽子小', '2 老周：愛算帳'];
const BELOW = ['2 小滿：膽子小', '3 老周：愛算帳']; // The same two under a heading.
const NAMELESS = (line) => `第 ${line} 行：這一行沒有名字。`;

const WRITTEN = {
  'a line that says what stands where is nobody': [
    ['名字：個性\n甲：安靜\n乙：活潑', ['2 甲：安靜', '3 乙：活潑']],
    ['姓名: 個性\n小滿: 膽子小\n老周: 愛算帳', BELOW],
    ['名字（必填）：個性（一句話）\n小滿：膽子小\n老周：愛算帳', BELOW],
    ['- **名字**：**個性**\n- **小滿**：膽子小\n- **老周**：愛算帳', BELOW],
    ['角色名稱：人格特質\n小滿：膽子小\n老周：愛算帳', BELOW],
    ['Name: Personality\nAmelia: careful\nBen: funny', ['2 Amelia：careful', '3 Ben：funny']],
    ['名字和個性\n小滿：膽子小\n老周：愛算帳', BELOW],
    ['【名字】個性\n【小滿】膽子小\n【老周】愛算帳', BELOW],
    ['格式：名字：個性\n例如：小滿：膽子小\n老周：愛算帳', BELOW],
    ['名字,個性\n小滿,膽子小\n老周,愛算帳', BELOW],
    ['名字，個性\n小滿，膽子小\n老周，愛算帳', BELOW],
    ['名字、個性\n小滿、膽子小\n老周、愛算帳', BELOW],
    ['姓名 個性\n小滿 膽子小\n老周 愛算帳', BELOW],
    ['這是名單，請幫我加：\n名字：個性\n小滿：膽子小\n老周：愛算帳', ['3 小滿：膽子小', '4 老周：愛算帳', '略過 1']],
    ['姓名／個性／角色\n小滿／膽子小／學徒\n老周／愛算帳／帳房', ['2 小滿：膽子小（學徒）', '3 老周：愛算帳（帳房）']],
    ['名字：風格\n小滿：膽子小', ['1 風格：※', '2 小滿：膽子小※']],
  ],
  'labels for one person do not swallow the plain lines below': [
    ['姓名：小滿\n個性：勤快\n老周：愛笑\n小雨：害羞', ['1 小滿：勤快', '3 老周：愛笑※', '4 小雨：害羞※']],
    ['名字：小滿\n個性：勤快\n\n老周\n個性：愛笑', ['1 小滿：勤快', '4 老周：愛笑※']],
    ['名字：小滿\n老周\n小雨', ['1 小滿：', '2 老周：※', '3 小雨：※']],
    ['名字：小滿\n個性：膽子小\n必殺技：裝死\n\n名字：老周\n個性：愛算帳\n必殺技：心算', ['1 小滿：膽子小／必殺技：裝死', '5 老周：愛算帳／必殺技：心算']],
    ['名字：小滿\n角色：學生\n個性：膽子小', ['1 小滿：膽子小（學生）']],
    ['名字：小滿，膽子小\n名字：老周（愛算帳）', TWO],
    ['姓名：\n小滿\n老周', ['2 小滿：', '3 老周：']],
  ],
  'a line without a name is pointed out': [
    ['甲：勤快\n：漏名字\n乙：愛笑', ['1 甲：勤快', '3 乙：愛笑', NAMELESS(2)]],
    ['名字：小滿\n個性：膽子小\n\n名字：\n個性：勤快', ['1 小滿：膽子小', NAMELESS(4)]],
    ['姓名\t個性\n甲\t愛笑\n\t話少\n乙\t仔細', ['2 甲：愛笑', '4 乙：仔細', NAMELESS(3)]],
    ['名字,個性\n甲,愛笑\n,話少', ['2 甲：愛笑', NAMELESS(3)]],
    ['個性：膽子小\n小滿：愛笑', ['2 小滿：愛笑', '第 1 行：前面沒有名字，不知道這是誰的。']],
  ],
  'copied from a spreadsheet or a web page': [
    ['小滿\t膽子小\n老周\t愛算帳\n', TWO],
    ['名字\t個性\r\n小滿\t膽子小\r\n老周\t愛算帳\r\n', BELOW],
    ['姓名\n小滿\n老周', ['2 小滿：', '3 老周：']],
    ['小滿\t膽子小\n老周\t', ['1 小滿：膽子小', '2 老周：']],
    ['倉儲\t小滿\t膽子小\n倉儲\t老周\t愛算帳', ['1 小滿：倉儲／膽子小※', '2 老周：倉儲／愛算帳']],
    ['名字\n個性\n小滿\n膽子小\n老周\n愛算帳', ['3 小滿：膽子小', '5 老周：愛算帳']],
    ['名字\t個性', ['第 1 行：只有標題，下面沒有人。']],
  ],
  'copied from a chat or a document': [
    ['• 小滿：膽子小\n• 老周：愛算帳', TWO], ['👉 小滿：膽子小\n✅ 老周：愛算帳', TWO], ['一、小滿：膽子小\n二、老周：愛算帳', TWO],
    ['１．小滿：膽子小\n２．老周：愛算帳', TWO], ['1 小滿：膽子小\n2 老周：愛算帳', TWO], ['小滿-膽子小\n老周－愛算帳', TWO], ['> 小滿：膽子小\n> 老周：愛算帳', TWO],
    ['第 1 位：小滿，膽子小\n第 2 位：老周，愛算帳', TWO],
    ['10:23 小陳 小滿：膽子小\n10:24 小陳 老周：愛算帳', TWO],
    ['小陳  [10:23 AM]\n小滿：膽子小\n老周：愛算帳', [...BELOW, '略過 1']],
    ['居民 1：小滿，膽子小\n居民 2：老周，愛算帳', ['1 小滿：膽子小※', '2 老周：愛算帳']],
    ['### 居民 1\n- 名字：小滿\n- 個性：膽子小\n\n### 居民 2\n- 名字：老周\n- 個性：愛算帳', ['2 小滿：膽子小', '6 老周：愛算帳']],
    ['居民1：第一位\n居民2：愛笑的人', ['1 居民1：第一位', '2 居民2：愛笑的人']],
  ],
  'a name on one line and more about it below': [
    ['- 小滿\n  - 膽子小\n  - 很努力\n- 老周\n  - 愛算帳', ['1 小滿：膽子小／很努力', '4 老周：愛算帳']],
    ['### 小滿\n- 膽子小\n\n### 老周\n- 愛算帳', ['1 小滿：膽子小', '4 老周：愛算帳']],
    ['**小滿**\n膽子小，很努力\n\n**老周**\n愛算帳，不愛說話', ['1 小滿：膽子小，很努力', '4 老周：愛算帳，不愛說話']],
    ['小滿\n膽子小，但很努力\n老周\n愛算帳，不愛說話', ['1 小滿：膽子小，但很努力', '3 老周：愛算帳，不愛說話']],
    ['小滿：膽子小，\n但很努力\n老周：愛算帳', ['1 小滿：膽子小，／但很努力', '3 老周：愛算帳']],
    ['小滿：膽子小\n  老周：愛算帳\n  小雨：愛笑', [...TWO, '3 小雨：愛笑']],
    ['財務部\n  小滿：膽子小\n  老周：愛算帳\n倉儲部\n  小雨：愛笑', [...BELOW, '5 小雨：愛笑', '略過 1', '略過 4']],
  ],
  'what could be read in two ways says so': [
    ['小滿：膽子小\n老周：愛算帳\n小滿：另一位', [...TWO, '3 小滿：另一位※']],
    ['小滿：膽子小\n興趣：釣魚\n老周：愛算帳\n興趣：下棋\n老周：另一位', ['1 小滿：膽子小／興趣：釣魚', '3 老周：愛算帳／興趣：下棋', '5 老周：另一位※']],
    ['小滿：口頭禪：沒問題\n老周：他說：先算再買', ['1 小滿：口頭禪：沒問題', '2 老周：他說：先算再買']],
    ['小滿 膽小\n老周 愛錢', ['1 小滿：膽小※', '2 老周：愛錢※']],
    ['小滿是一個膽子小但很努力的女孩。', ['1 小滿：是一個膽子小但很努力的女孩。※']],
    ['小滿，老周，小雨', ['1 小滿：※', '1 老周：', '1 小雨：']],
    ['Amelia：細心\n小滿：膽子小\nJean-Luc：愛喝茶\nMaya Chen：好奇', ['1 Amelia：細心', '2 小滿：膽子小', '3 Jean-Luc：愛喝茶', '4 Maya Chen：好奇']],
  ],
};

const NO_NAME_IN = (line) => `第 ${line} 行：這一位沒有名字。`;
const JSON_LISTS = [
  ['[\n  {"name":"乙"},\n  {"persona":"開朗"},\n  {"name":"甲"}\n]', ['2 乙：', '4 甲：', NO_NAME_IN(3)]],
  ['好的，這是名單：\n```json\n{\n  "batch": "第一批",\n  "residents": [\n    {\n      "name": "小滿",\n      "persona": "膽子小"\n    },\n    {\n      "persona": "愛笑"\n    },\n    {},\n    {\n      "core": { "role": "帳房" },\n      "name": "老周"\n    }\n  ]\n}\n```',
    ['6 小滿：膽子小', '14 老周：（帳房）', NO_NAME_IN(10), NO_NAME_IN(13)]],
  ['[\n  {"name": "乙", "persona": "開朗"},\n  {"persona": "沒有名字的人"},\n  {"name": "甲, "persona": "安靜"}\n]', ['2 乙：開朗', '4 甲：安靜※', NO_NAME_IN(3)]],
  ['{"name": "小滿"}\n{"persona": "愛笑"}\n{"name": "老周"}', ['1 小滿：', '3 老周：', NO_NAME_IN(2)]],
  ['[\n  “小滿”,\n  {“name”: “老周”},\n]', ['2 小滿：', '3 老周：']],
  ['{\n  "小滿": "老周",\n  "老周": "愛算帳"\n}', ['2 小滿：老周', '3 老周：愛算帳']],
  ['{\n  "小滿": {"個性": "膽子小", "角色": "學徒"},\n  "老周": {"個性": "愛算帳"}\n}', ['2 小滿：膽子小（學徒）', '3 老周：愛算帳']],
  ['["小滿", "老周"]', ['1 小滿：', '1 老周：']],
];

const personSaid = ({ line, name, persona, core, notes }) => `${line} ${name}：${persona.replaceAll('\n', '／')}${core?.role ? `（${core.role}）` : ''}${notes.length ? '※' : ''}`;
function said(text) {
  const { people, problems, skipped } = readPeople(text);
  return [...people.map(personSaid), ...problems.map(({ line, zh }) => `第 ${line} 行：${zh}`), ...skipped.map(({ line }) => `略過 ${line}`)];
}

for (const [title, cases] of Object.entries(WRITTEN)) {
  test(title, () => { for (const [text, wanted] of cases) assert.deepEqual(said(text), wanted, text); });
}

test('JSON says of everybody, and of every entry without a name, in which line they begin', () => {
  for (const [text, wanted] of JSON_LISTS) assert.deepEqual(said(text), wanted, text);
});

test('every mark, every divider, with and without a heading, and with any end of a line', () => {
  const wanted = [['小滿', '膽子小，但很努力'], ['老周', '退休的帳房'], ['Maya Chen', '好奇的人']];
  const marks = [() => '', () => '- ', () => '* ', () => '• ', (at) => `${at}. `, (at) => `${at}、`, (at) => `（${at}）`, (at) => '①②③'[at - 1]];
  const dividers = ['：', ':', ': ', ' : ', '\t', ' - ', ' — ', '——', '－', '=', '|', '，', ','];
  for (const mark of marks) for (const divider of dividers) for (const end of ['\n', '\r\n', '\n\n', ' \n']) for (const heading of ['', `名字${divider}個性`]) {
    const lines = [heading, ...wanted.map(([name, persona], at) => `${mark(at + 1)}${name}${divider}${persona}`)].filter(Boolean);
    const text = lines.join(end);
    const { people, problems, skipped } = readPeople(text);
    assert.deepEqual([people.map(({ name, persona }) => [name, persona]), problems, skipped], [wanted, [], []], JSON.stringify(text));
    const step = end === '\n\n' ? 2 : 1;
    assert.deepEqual(people.map(({ line }) => line), [0, 1, 2].map((at) => (at + (heading ? 1 : 0)) * step + 1), 'each is found in the line it says');
  }
});

test('whoever the page shows can be added the way they stand there', async (t) => {
  const base = openBase(t);
  let expected = 0;
  for (const [text] of [...Object.values(WRITTEN).flat(), ...JSON_LISTS]) {
    const { people } = await base.must('POST', '/api/residents/read', { text, era: 'living' });
    if (!people.length) continue;
    await base.must('POST', '/api/eras/living/import', { version: 1, profiles: people.map(({ name, persona, core }) => ({ name, persona, core })) });
    expected += people.length;
  }
  assert.equal(await base.store.count('residents', {}), expected);
});

test('the longest text there may be is read in a reasonable time, however little sense it makes', () => {
  const full = (piece) => piece.repeat(Math.ceil(1_400_000 / piece.length));
  for (const text of [full('{"a":1 '), full('{'), full('（'), full('、'), full('，'), full('甲：乙\n'), full('- 甲\n  - 乙\n'), `小滿${full(' ')}名`]) {
    const begun = performance.now();
    readPeople(text);
    assert.ok(performance.now() - begun < 10_000, text.slice(0, 20));
  }
  const { people, problems } = readPeople(full('甲：乙\n'));
  assert.equal(people.length, 200);
  assert.deepEqual(problems.map(({ line }) => line), [201, 10_001], 'and it says from which line on nothing was read');
});
