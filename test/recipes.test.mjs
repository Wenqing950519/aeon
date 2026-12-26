import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRecipes } from '../src/recipes.mjs';

const PUBLIC = 'https://aeon.example.com';
const LOCAL = 'http://127.0.0.1:8800';
const KEY = `aeon_${'a'.repeat(32)}`;
const PLACEHOLDER = '<你的鑰匙>';
const LOCAL_WARNING = /雲端對話連不到/;

const build = (options) => buildRecipes({ origin: PUBLIC, key: KEY, scope: { type: 'all' }, ...options });
const bySurface = (recipes) => Object.fromEntries(recipes.map((recipe) => [recipe.surface, recipe]));
const copies = (recipe) => recipe.steps.flatMap((step) => step.copy ?? []);

test('recipes run from no setup to fully automatic, and each has something to copy', () => {
  const recipes = build();
  assert.deepEqual(recipes.map((recipe) => recipe.surface), ['paste', 'prompt', 'runner', 'mcp', 'claude-connector', 'claude-code', 'codex', 'codex-cloud']);
  assert.deepEqual(recipes.map((recipe) => recipe.group), [...Array(4).fill('general'), ...Array(4).fill('tool')]);
  for (const recipe of recipes) {
    assert.ok(Object.keys(recipe).every((field) => ['surface', 'group', 'title', 'summary', 'steps', 'note'].includes(field)), recipe.surface);
    assert.ok(recipe.title && recipe.summary && recipe.steps.every((step) => step.text), recipe.surface);
    assert.ok(copies(recipe).length, recipe.surface);
    assert.doesNotMatch(JSON.stringify(recipe), /\{(origin|host|key|prompt|work)\}|undefined/, recipe.surface);
  }
});

test('with a placeholder no real key can appear', () => {
  const text = JSON.stringify(build({ key: PLACEHOLDER }));
  assert.doesNotMatch(text, /aeon_[a-z2-7]{32}/);
  assert.ok(text.includes(PLACEHOLDER));
});

test('the key is only where it is needed', () => {
  const shown = bySurface(build());
  assert.ok(!JSON.stringify(shown.paste).includes(KEY));
  assert.ok(copies(shown.prompt)[0].includes(`${PUBLIC}/kit/AGENTS.md`));
  assert.ok(copies(shown.runner).some((text) => text.includes(`--url ${PUBLIC} --key ${KEY} --model-url`)));
  assert.deepEqual(copies(shown.mcp).slice(0, 2), [`${PUBLIC}/mcp`, `Bearer ${KEY}`]);
  assert.ok(copies(shown.codex)[1].includes(`url = "${PUBLIC}/mcp"\nhttp_headers = { "Authorization" = "Bearer ${KEY}" }`));
  assert.equal(copies(shown['claude-code'])[0], `claude mcp add --transport http aeon ${PUBLIC}/mcp --header "Authorization: Bearer ${KEY}"`);
  assert.deepEqual(copies(shown['codex-cloud']), ['aeon.example.com', copies(shown.prompt)[0]]);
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
    for (const surface of ['paste', 'prompt', 'runner', 'mcp', 'claude-code', 'codex']) assert.ok(copies(shown[surface]).length, surface);
  }
  for (const surface of ['claude-connector', 'codex-cloud']) assert.ok(bySurface(build())[surface].steps.length > 2, surface);
});

test('a public address gets complete steps and no word about this computer being the only one', () => {
  for (const recipe of build()) {
    assert.ok(recipe.steps.length >= 3, recipe.surface);
    assert.doesNotMatch(JSON.stringify(recipe), /只在這台電腦上執行|連不到，所以|先把紀元放到公開網址|127\.0\.0\.1|my own computer/, recipe.surface);
  }
});

test('the prompt names both Python commands and says what to do when a local address is refused', () => {
  const prompt = (options) => copies(bySurface(build(options)).prompt)[0];
  for (const origin of [PUBLIC, LOCAL]) assert.match(prompt({ origin }), /python3 aeon\.py next" or "python aeon\.py next/);
  assert.match(prompt({ origin: LOCAL }), /approve running the command outside the sandbox/);
  assert.match(prompt({ origin: PUBLIC }), /which domain to allow/);
});

test('without the product steps the four general recipes remain', () => {
  const recipes = build({ clients: [] });
  assert.deepEqual(recipes.map((recipe) => recipe.surface), ['paste', 'prompt', 'runner', 'mcp']);
  assert.doesNotMatch(JSON.stringify(recipes), /claude|codex/i);
});

test('the text names what this key may do, says who it suits, and stays in plain words', () => {
  assert.match(bySurface(build({ scope: { type: 'host' } })).prompt.summary, /主持人/);
  for (const origin of [PUBLIC, LOCAL]) for (const { surface, summary } of build({ origin })) assert.match(summary, /^適合.+的人/, surface);
  const shown = build().map(({ title, summary, note, steps }) => [title, summary, note, steps.map((step) => step.text)]);
  assert.doesNotMatch(JSON.stringify(shown), /雜湊|權限範圍|席位|租約|環境變數|相容介面|Chat Completions|Streamable|伺服器|網域|\bCLI\b|\bIDE\b|443|\btoken\b|(?<!--)\bscope\b/i);
});
