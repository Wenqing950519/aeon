// The deploy script from beginning to end, with a stand-in for wrangler and for the network. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = fileURLToPath(new URL('..', import.meta.url));
const DATABASE = '0f0f0f0f-1111-2222-3333-444444444444';
const VERSION = 'aaaaaaaa-0000-0000-0000-000000000001';
const WELL = { '/': 200, '/api/overview': 401, '/agent/v1/status': 401, '/kit/AGENTS.md': 200, '/.well-known/oauth-protected-resource': 404, '/README.md': 404 };

// Writes down what it was asked and answers as online.json says: [what the command begins with, exit code, text].
const WRANGLER = `
import { appendFileSync, readFileSync } from 'node:fs';
const args = process.argv.slice(2).join(' ');
const told = readFileSync(0, 'utf8');
appendFileSync('calls.jsonl', JSON.stringify({ args, told }) + '\\n');
const [, code, text] = JSON.parse(readFileSync('online.json', 'utf8')).answers.find(([begins]) => args.startsWith(begins)) ?? ['', 0, ''];
(code ? process.stderr : process.stdout).write(text);
process.exitCode = code;
`;
const NETWORK = `
import { readFileSync } from 'node:fs';
globalThis.fetch = async (address) => {
  const { protocol, pathname } = new URL(address);
  if (protocol === 'http:') return new Response(null, { status: 301, headers: { location: 'https://aeon.example/' } });
  return new Response(null, { status: JSON.parse(readFileSync('online.json', 'utf8')).pages[pathname] });
};
`;

const NEVER_THERE = [['deployments status', 1, 'This Worker does not exist on your account. [code: 10007]'], ['secret list', 1, 'Worker "aeon" not found.'], ['d1 create', 0, `"database_id": "${DATABASE}"`]];
const THERE = [['deployments status', 0, JSON.stringify({ versions: [{ version_id: VERSION, percentage: 100 }] })], ['secret list', 0, '[{"name":"AEON_SESSION_KEY"},{"name":"AEON_SETUP_CODE"}]']];

function place(t, { isNew = false } = {}) {
  const folder = mkdtempSync(path.join(tmpdir(), 'aeon-deploy-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = (name) => path.join(folder, name);
  for (const name of ['scripts/deploy.mjs', 'scripts/upgrade-spaces.mjs', 'src/store', 'package.json']) cpSync(path.join(project, name), file(name), { recursive: true });
  const id = isNew ? 'REPLACE-WITH-THE-ID-FROM-D1-CREATE' : DATABASE;
  writeFileSync(file('wrangler.jsonc'), `{ "vars": { "AEON_HOST": "aeon.example" }, "d1_databases": [{ "database_id": "${id}" }] }`);
  mkdirSync(file('node_modules/wrangler/bin'), { recursive: true });
  writeFileSync(file('node_modules/wrangler/bin/wrangler.js'), WRANGLER);
  writeFileSync(file('node_modules/wrangler/package.json'), '{ "type": "module" }');
  writeFileSync(file('network.mjs'), NETWORK);
  const read = (name) => readFileSync(file(name), 'utf8');
  return {
    read, has: (name) => existsSync(file(name)),
    run(flags, { answers = THERE, pages = {} } = {}) {
      const spaceList = ['d1 execute aeon --remote --yes --json --command SELECT id FROM spaces',
        0, JSON.stringify([{ success: true, results: isNew ? [] : [{ id: 'daily' }] }])];
      const upgraded = ['d1 execute aeon --remote --yes --json', 0, '[{"success":true,"results":[]}]'];
      writeFileSync(file('online.json'), JSON.stringify({ answers: [...answers, spaceList, upgraded], pages: { ...WELL, ...pages } }));
      writeFileSync(file('calls.jsonl'), '');
      const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', pathToFileURL(file('network.mjs')).href, 'scripts/deploy.mjs', ...flags], { cwd: folder, encoding: 'utf8' });
      return { status, said: stdout + stderr, calls: read('calls.jsonl').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) };
    },
  };
}

const namesOf = (calls) => calls.map(({ args }) => args.split(' ').slice(0, args.startsWith('d1 migrations') || args.startsWith('secret put') ? 3 : 2).join(' '));

test('the first time everything is made in order, and no secret is shown', (t) => {
  const aeon = place(t, { isNew: true });
  const { status, said, calls } = aeon.run(['--yes'], { answers: NEVER_THERE });
  assert.equal(status, 0, said);
  assert.deepEqual(namesOf(calls), ['deployments status', 'd1 create', 'd1 migrations apply', 'd1 execute',
    'secret list', 'secret put AEON_SESSION_KEY', 'secret put AEON_SETUP_CODE', 'deploy', 'd1 execute', 'd1 execute', 'd1 execute']);
  assert.match(calls[3].args, /SELECT id FROM spaces/);
  assert.ok(aeon.read('wrangler.jsonc').includes(DATABASE));
  const secrets = calls.filter(({ args }) => args.startsWith('secret put')).map(({ told }) => told);
  assert.ok(secrets.every((secret) => secret.length >= 40) && secrets[0] !== secrets[1]);
  for (const secret of secrets) assert.ok(!said.includes(secret) && calls.every(({ args }) => !args.includes(secret)));
  assert.equal(aeon.read('.local/deploy/setup-code.txt').trim(), secrets[1]);
  assert.ok(!aeon.has('.local/deploy/way-back.json'), 'nothing was there to go back to');
});

test('an update keeps the secrets, and makes up for what the earlier program wrote', (t) => {
  const aeon = place(t);
  const { status, said, calls } = aeon.run(['--yes']);
  assert.equal(status, 0, said);
  assert.deepEqual(namesOf(calls), ['deployments status', 'd1 migrations apply', 'd1 execute', 'd1 execute',
    'secret list', 'deploy', 'd1 execute', 'd1 execute', 'd1 execute', 'd1 execute']);
  assert.match(calls[2].args, /SELECT id FROM spaces/);
  assert.match(calls[3].args, /CREATE TABLE IF NOT EXISTS daily_library_books/);
  assert.match(calls[6].args, /--remote .*review = 'pending'.*AND review IS NULL;.*AND outcome IS NULL;.*UPDATE worlds SET progress/s);
  assert.equal(calls[7].args, calls[2].args);
  assert.match(calls[8].args, /INSERT INTO library_books/);
  assert.equal(calls[9].args, calls[3].args);
  assert.ok(!aeon.has('.local/deploy/way-back.json'), 'all is well, so the next update starts from this version');
});

test('without a sign-in nothing is changed', (t) => {
  const { status, said, calls } = place(t).run(['--yes'], { answers: [['deployments status', 1, 'You are not authenticated.']] });
  assert.equal(status, 1);
  assert.match(said, /You are not authenticated\.\n線上什麼都沒有改變/);
  assert.deepEqual(namesOf(calls), ['deployments status']);
});

test('a change of the tables that fails stops everything before the program is replaced', (t) => {
  const { status, said, calls } = place(t).run(['--yes'], { answers: [['d1 migrations apply', 1, 'near "ALTR": syntax error'], ...THERE] });
  assert.equal(status, 1);
  assert.match(said, /syntax error\n程式還沒有換，線上的紀元照原本的樣子運作/);
  assert.deepEqual(namesOf(calls), ['deployments status', 'd1 migrations apply']);
});

test('a program that could not be put online says that the earlier one is still there', (t) => {
  const { status, said, calls } = place(t).run(['--yes'], { answers: [['deploy ', 0, ''], ['deployments status', ...THERE[0].slice(1)], ['deploy', 1, 'upload failed'], ...THERE] });
  assert.equal(status, 1);
  assert.match(said, /upload failed\n程式沒有換成，線上還是原本那一版/);
  assert.equal(namesOf(calls).at(-1), 'deploy');
  assert.ok(calls.every(({ args }) => !args.includes('UPDATE worlds SET progress')));
});

test('a new version that does not answer well comes with the way back, also after another bad try', (t) => {
  const aeon = place(t);
  const bad = { pages: { '/api/overview': 500 } };
  const first = aeon.run(['--yes'], bad);
  assert.equal(first.status, 1);
  assert.match(first.said, /不對：沒登入的人看不到資料（\/api\/overview 回 500，應該是 401）/);
  assert.ok(first.said.trim().endsWith(`npx.cmd wrangler rollback ${VERSION}`), first.said);
  const broken = [['deployments status', 0, JSON.stringify({ versions: [{ version_id: 'bbbbbbbb-0000-0000-0000-000000000002', percentage: 100 }] })], ...THERE];
  assert.ok(aeon.run(['--yes'], { ...bad, answers: broken }).said.trim().endsWith(VERSION));
  assert.ok(aeon.run(['--check'], bad).said.trim().endsWith(VERSION));
  const well = aeon.run(['--check']);
  assert.equal(well.status, 0, well.said);
  assert.deepEqual(well.calls, [], 'a check changes nothing');
  assert.ok(!aeon.has('.local/deploy/way-back.json'));
});
