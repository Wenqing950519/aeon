import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRecipes } from '../src/recipes.mjs';

const PUBLIC = 'https://aeon.example.com';
const LOCAL = 'http://127.0.0.1:8800';
const KEY = `aeon_${'a'.repeat(32)}`;
const CODE = 'k7m2p-q4xwz-3abcd-efgh5';
const LOCAL_WARNING = /雲端對話連不到/;
const ORDER = ['paste', 'prompt', 'mcp', 'runner', 'claude-connector', 'claude-code', 'codex', 'codex-cloud'];

const build = (options) => buildRecipes({ origin: PUBLIC, key: KEY, code: CODE, scope: { type: 'all' }, visit: 'visit_1', ...options });
const bySurface = (recipes) => Object.fromEntries(recipes.map((recipe) => [recipe.surface, recipe]));
const copies = (recipe) => recipe.steps.flatMap((step) => step.copy ?? []);

test('a key for daily life gets the same ways in, and only daily actions', () => {
  for (const type of ['life', 'life_web']) {
    const recipes = build({ scope: { type, resident_id: 'res_brief' }, limit: 7 });
    assert.deepEqual(recipes.map(({ surface }) => surface), ORDER);
    const { prompt, runner, mcp, 'codex-cloud': cloud } = bySurface(recipes);
    const [first] = copies(prompt);
    const later = [copies(mcp).at(-1), copies(cloud).at(-1)];
    assert.deepEqual([first, ...later].map((text) => text.includes(CODE)), [true, false, false], 'only a tool that has no key yet needs the code');
    for (const text of [first, ...later]) {
      assert.match(text, /\{"request_id":"visit_1","max_steps":7,"resident_id":"res_brief","capabilities":\["offline"/);
      for (const word of ['life_next', 'life_prepare', 'life_commit', 'life_yield', '這次最多走 7 步']) assert.ok(text.includes(word), word);
      assert.doesNotMatch(text, /aeon\.py next|領一件任務/);
      assert.equal(text.includes('核准的公開網頁'), type === 'life_web');
    }
    assert.ok(copies(runner)[1].startsWith(`python runner.py --url ${PUBLIC} --code ${CODE} --life --max-steps 7 --resident res_brief --model-url`));
    assert.match(runner.note, /這次最多走 7 步/);
  }
});

test('recipes run from no setup to fully automatic, and each leads on to something', () => {
  const recipes = build();
  assert.deepEqual(recipes.map((recipe) => recipe.surface), ORDER);
  assert.deepEqual(recipes.map((recipe) => recipe.group), [...Array(4).fill('general'), ...Array(4).fill('tool')]);
  for (const recipe of recipes) {
    assert.ok(Object.keys(recipe).every((field) => ['surface', 'group', 'title', 'summary', 'steps', 'links', 'note'].includes(field)), recipe.surface);
    assert.ok(recipe.title && recipe.summary && recipe.steps.every((step) => step.text), recipe.surface);
    assert.notEqual(copies(recipe).length > 0, Boolean(recipe.links), `${recipe.surface}: either something to copy or a place to go`);
    assert.doesNotMatch(JSON.stringify(recipe), /\{(origin|host|key|code|prompt|again|start|runner|cost|work)\}|undefined/, recipe.surface);
  }
});

test('before there is a connection, a step that needs one offers nothing to copy', () => {
  const shown = bySurface(build({ key: undefined, code: undefined }));
  assert.doesNotMatch(JSON.stringify(shown), /aeon_|undefined|\{\w+\}/);
  assert.deepEqual(shown.prompt.steps.map(({ later = false }) => later), [true, false, false]);
  assert.deepEqual(shown.paste, bySurface(build()).paste, 'the way that needs no connection reads the same with and without one');
  assert.ok(shown.codex.steps.some(({ later }) => later) && copies(shown.codex).length, 'the steps that need no key are complete');
  for (const recipe of build()) assert.ok(recipe.steps.every((step) => !('later' in step)), recipe.surface);
});

test('a conversation or a command line gets a code, and only the settings of a tool get the key', () => {
  const shown = bySurface(build());
  assert.ok(!JSON.stringify(shown.paste).includes(KEY));
  for (const recipe of [shown.prompt, shown.runner]) assert.ok(!JSON.stringify(recipe).includes(KEY), recipe.surface);
  const [first, ...more] = copies(shown.prompt);
  assert.ok(first.includes(`${PUBLIC}/kit/AGENTS.md`) && first.includes(`aeon.py connect ${CODE} --url ${PUBLIC}`));
  assert.deepEqual(more, [], 'one text to paste, so that nobody pastes the wrong one');
  assert.ok(copies(shown.runner).some((text) => text.includes(`--url ${PUBLIC} --code ${CODE} --model-url`)));
  assert.deepEqual(copies(shown.mcp).slice(0, 2), [`${PUBLIC}/mcp`, `Bearer ${KEY}`]);
  for (const text of [first, copies(shown.mcp).at(-1)]) assert.match(text, /一件一件做完[^]*結果怎麼樣、接下來在等什麼/, 'both ways ask for all that is waiting, and for what came out');
  assert.ok(copies(shown.codex)[1].includes(`url = "${PUBLIC}/mcp"\nhttp_headers = { "Authorization" = "Bearer ${KEY}" }`));
  assert.equal(copies(shown['claude-code'])[0], `claude mcp add --transport http aeon ${PUBLIC}/mcp --header "Authorization: Bearer ${KEY}"`);
  const [host, address, secret, again] = copies(shown['codex-cloud']);
  assert.deepEqual([host, address, secret], ['aeon.example.com', PUBLIC, KEY]);
  assert.ok(!again.includes(CODE) && !again.includes(KEY) && again.includes('aeon.py status'), 'a place that has the key needs no code');
  assert.deepEqual([again, first].map((text) => /1\. 你有紀元的工具（next_task）就直接用，從第 3 步開始/.test(text)), [true, false], 'whoever has the tools needs neither the manual nor the program');
  for (const recipe of Object.values(shown)) assert.ok(!`${recipe.title}${recipe.summary}${recipe.note}`.includes(KEY), recipe.surface);
});

test('an address on this computer adds a warning where cloud sessions are involved', () => {
  const warned = ['prompt', 'mcp', 'claude-connector', 'codex-cloud'];
  for (const origin of [LOCAL, 'http://localhost:8800', 'http://[::1]:8800']) {
    for (const { surface, note } of build({ origin })) assert.equal(LOCAL_WARNING.test(note), warned.includes(surface), `${origin} ${surface}`);
  }
  for (const { surface, note } of build()) assert.doesNotMatch(note ?? '', LOCAL_WARNING, surface);
});

test('a recipe that cannot work yet says so instead of listing its steps', () => {
  for (const origin of [LOCAL, 'http://localhost:8800']) {
    const shown = bySurface(build({ origin }));
    for (const surface of ['claude-connector', 'codex-cloud']) {
      assert.deepEqual(shown[surface].steps, [{ text: '先把紀元放到公開網址，這個接法才用得上。' }], surface);
      assert.match(shown[surface].note, /^紀元目前只在這台電腦上執行/);
    }
    for (const surface of ['prompt', 'mcp', 'runner', 'claude-code', 'codex']) assert.ok(copies(shown[surface]).length, surface);
  }
  for (const surface of ['claude-connector', 'codex-cloud']) assert.ok(bySurface(build())[surface].steps.length > 2, surface);
});

test('a public address gets complete steps and no word about this computer being the only one', () => {
  for (const recipe of build()) {
    assert.ok(recipe.steps.length >= 3, recipe.surface);
    assert.doesNotMatch(JSON.stringify(recipe), /只在這台電腦上執行|連不到，所以|先把紀元放到公開網址|127\.0\.0\.1|就在我的電腦上/, recipe.surface);
  }
});

test('the prompt names both Python commands and says what to do when a local address is refused', () => {
  const prompt = (options) => copies(bySurface(build(options)).prompt)[0];
  for (const origin of [PUBLIC, LOCAL]) assert.match(prompt({ origin }), /python3 aeon\.py next[^]*python3 常常是空殼，請改用 python|python3 常常是空殼，請改用 python[^]*python3 aeon\.py next/);
  assert.match(prompt({ origin: LOCAL }), /能不能在限制之外執行/);
  assert.match(prompt({ origin: PUBLIC }), /要允許哪個網域/);
});

test('without the product steps the four general recipes remain', () => {
  const recipes = build({ clients: [] });
  assert.deepEqual(recipes.map((recipe) => recipe.surface), ORDER.slice(0, 4));
  assert.doesNotMatch(JSON.stringify(recipes), /claude|codex/i);
});

test('the text names what this key may do, says which AI it is about, and stays in plain words', () => {
  assert.match(bySurface(build({ scope: { type: 'host' } })).prompt.summary, /主持人/);
  for (const { surface, group, title, summary } of build()) assert.match(group === 'general' ? title : summary, /AI|模型|適合.+的人/, surface);
  const shown = build().map(({ title, summary, note, steps }) => [title, summary, note, steps.map((step) => step.text)]);
  assert.doesNotMatch(JSON.stringify(shown), /雜湊|權限範圍|席位|租約|環境變數|相容介面|Chat Completions|Streamable|伺服器|網域|\bCLI\b|\bIDE\b|443|\btoken\b|(?<!--)\bscope\b/i);
});
