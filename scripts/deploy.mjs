// Puts AEON on its public address, step by step. The guide in plain words is docs/deploy.md.
//   node scripts/deploy.mjs --dry-run            prints the steps and does nothing
//   node scripts/deploy.mjs --yes                runs them; steps already done are skipped
//   node scripts/deploy.mjs --yes --new-secrets  also replaces both secrets
//   node scripts/deploy.mjs --check              only asks the public address whether it answers well
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { CATCH_UP } from '../src/store/schema.mjs';
import { upgradeSpaces } from './upgrade-spaces.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const configFile = path.join(root, 'wrangler.jsonc');
const codeFile = path.join(root, '.local', 'deploy', 'setup-code.txt');
const backFile = path.join(root, '.local', 'deploy', 'way-back.json');
const PLACEHOLDER = 'REPLACE-WITH-THE-ID-FROM-D1-CREATE';
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
const SECRETS = ['AEON_SESSION_KEY', 'AEON_SETUP_CODE'];

const readConfig = () => readFileSync(configFile, 'utf8');
const [, host] = /"AEON_HOST": "([^"]+)"/.exec(readConfig());
const needsDatabase = () => readConfig().includes(PLACEHOLDER);

const explain = (text) => new Error(text);

function keep(file, text) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, text, { mode: 0o600 });
}

// Returns what the command printed. `secret` travels through standard input only, so it appears in
// no command line, no output and no error. now: how things stand online if this one fails.
function run(args, { secret, now, mayFail = false } = {}) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [wrangler, ...args], { cwd: root, encoding: 'utf8', input: secret ?? '', maxBuffer: 32 * 1024 * 1024 });
  if (error) throw error;
  if (status !== 0 && !mayFail) throw explain(`wrangler ${args.slice(0, 3).join(' ')} 沒有成功：\n${stdout}${stderr}\n${now}`);
  return { ok: status === 0, stdout, stderr };
}

const UNTOUCHED = '線上什麼都沒有改變。修好原因之後，再執行同一行就好。';
const SAME_PROGRAM = '程式還沒有換，線上的紀元照原本的樣子運作。修好原因之後，再執行同一行，做過的不會重做。';

// Which version is online before anything changes, so that the way back can be named exactly. It is kept until a version
// has passed every check: after a bad update and another try, the way back is still the one from before both.
function rememberPresent() {
  if (existsSync(backFile)) return;
  const { ok, stdout, stderr } = run(['deployments', 'status', '--json'], { mayFail: true });
  if (!ok && /no deployments|does not exist|not found/i.test(stdout + stderr)) return;
  if (!ok) throw explain(`查不到線上現在是哪一版：\n${stdout}${stderr}\n${UNTOUCHED}`);
  const { versions } = JSON.parse(stdout.slice(stdout.indexOf('{')));
  const [{ version_id: version }] = versions.toSorted((left, right) => right.percentage - left.percentage);
  keep(backFile, `${JSON.stringify({ version, at: new Date().toISOString() })}\n`);
  console.log(`線上現在是版本 ${version}，要退回時會用到。`);
}

function describeWayBack() {
  if (!existsSync(backFile)) return '';
  const { version } = JSON.parse(readFileSync(backFile, 'utf8'));
  return `\n要退回更新之前的那一版，執行下面這一行。資料表不用動，那一版可以照常使用。\nnpx.cmd wrangler rollback ${version}`;
}

function createDatabase() {
  if (!needsDatabase()) {
    console.log('資料庫已經建立過，略過。');
    return;
  }
  const { stdout } = run(['d1', 'create', 'aeon', '--update-config=false'], { now: UNTOUCHED });
  const [id] = UUID.exec(stdout) ?? [];
  if (!id) throw explain(`資料庫建好了，但找不到它的編號。請把編號填進 wrangler.jsonc 的 database_id 再執行一次：\n${stdout}`);
  writeFileSync(configFile, readConfig().replace(PLACEHOLDER, id));
  console.log('資料庫建好了，編號已經寫進 wrangler.jsonc。');
}

function updateSpaces(now, options) {
  upgradeSpaces((sql) => {
    const { stdout } = run(['d1', 'execute', 'aeon', '--remote', '--yes', '--json', '--command', sql], { now });
    return JSON.parse(stdout);
  }, options);
}

function applyMigrations() {
  run(['d1', 'migrations', 'apply', 'aeon', '--remote'], { now: SAME_PROGRAM });
  updateSpaces(SAME_PROGRAM);
  console.log('資料表是最新的。');
}

// Names only. A Worker that does not exist yet has none.
function secretsInPlace() {
  const { ok, stdout, stderr } = run(['secret', 'list', '--format', 'json'], { mayFail: true });
  if (!ok && /not found/i.test(stdout + stderr)) return [];
  if (!ok) throw explain(`查不到目前有哪些密鑰：\n${stdout}${stderr}\n${SAME_PROGRAM}`);
  return JSON.parse(stdout.slice(stdout.indexOf('['))).map(({ name }) => name);
}

function putSecrets({ renew }) {
  const present = secretsInPlace();
  for (const name of SECRETS) {
    if (present.includes(name) && !renew) {
      console.log(`${name} 已經設定過，略過。`);
      continue;
    }
    const value = randomBytes(32).toString('base64url');
    run(['secret', 'put', name], { secret: value, now: SAME_PROGRAM });
    if (name === 'AEON_SETUP_CODE') {
      keep(codeFile, `${value}\n`);
      console.log(`設定碼已經設好，也寫進 ${codeFile}。用它完成第一次設定之後，把這個檔案刪掉。`);
    } else {
      console.log(`${name} 已經設好，沒有留在任何地方。`);
    }
  }
}

// The tables are new before the program is, so for a moment the earlier program writes on them, and after a way back it
// did so for longer. What it did not know about is added once the new program is there.
function deploy() {
  run(['deploy'], { now: '程式沒有換成，線上還是原本那一版，它在新的資料表上可以照常使用。修好原因之後，再執行同一行，做過的不會重做。' });
  console.log(`程式已經上線：https://${host}/`);
  const now = '新的程式已經上線，只差補齊舊程式寫進去的資料。再執行同一行就會補上。';
  run(['d1', 'execute', 'aeon', '--remote', '--yes', '--command', CATCH_UP.join(';\n')], { now });
  updateSpaces(now, { includeOriginal: true });
  console.log('舊程式寫進去的資料也補齊了。');
}

const EXPECTED = [
  ['/', 200, '儀表板打得開'],
  ['/api/overview', 401, '沒登入的人看不到資料'],
  ['/agent/v1/status', 401, '沒有鑰匙的 AI 進不來'],
  ['/kit/AGENTS.md', 200, 'AI 拿得到接入說明'],
  ['/.well-known/oauth-protected-resource', 404, '不會被誤認成有另一種登入方式'],
  ['/README.md', 404, '內部檔案沒有放上去'],
];

const ask = (address) => fetch(address, { redirect: 'manual', signal: AbortSignal.timeout(15_000) });

async function statusOf(target) {
  try {
    return (await ask(`https://${host}${target}`)).status;
  } catch (error) {
    return error.cause?.code ?? error.name;
  }
}

const redirectOf = (address) => ask(address).then((response) => response.headers.get('location') ?? '', () => '');

// A new domain needs a moment before its certificate is ready.
async function check() {
  for (let attempt = 0; attempt < 12 && typeof await statusOf('/') !== 'number'; attempt += 1) await wait(10_000);
  let isGood = true;
  for (const [target, wanted, meaning] of EXPECTED) {
    const status = await statusOf(target);
    if (status !== wanted) isGood = false;
    console.log(`${status === wanted ? '通過' : '不對'}：${meaning}（${target} 回 ${status}，應該是 ${wanted}）`);
  }
  const redirect = await redirectOf(`http://${host}/`);
  const isEncrypted = redirect.startsWith('https://');
  if (!isEncrypted) isGood = false;
  console.log(isEncrypted ? '通過：沒有加密的網址會轉到 https' : '不對：http:// 開頭的網址沒有轉到 https。先不要設定密碼，打開 Always Use HTTPS 再繼續，位置見 docs/deploy.md');
  if (!isGood) throw explain(`有項目不對。剛上線的網址有時要等幾分鐘，請稍後執行 node scripts/deploy.mjs --check 再看一次。${describeWayBack()}`);
  rmSync(backFile, { force: true });
}

// Done by hand. The password must never travel unencrypted, so https is forced before it is chosen.
const BEFORE = '先在 Cloudflare 網頁上打開 Always Use HTTPS，位置見 docs/deploy.md。這樣第一次設定的密碼才不會用沒有加密的連線送出。';
const AFTER = `馬上打開 https://${host}/ 完成第一次設定。設定好密碼之前，任何拿到設定碼的人都能成為管理員。`;

const STEPS = [
  ['建立資料庫（只有第一次）', 'wrangler d1 create aeon', createDatabase],
  ['建立或更新資料表，含已封存的紀元', 'wrangler d1 migrations apply aeon --remote\n   wrangler d1 execute aeon --remote', applyMigrations],
  ['產生兩個密鑰，直接交給 Cloudflare，不顯示在畫面上（已經有就略過）', SECRETS.map((name) => `wrangler secret put ${name}`).join('\n   '), putSecrets],
  ['放上程式與儀表板，再補齊舊程式寫進去的資料', 'wrangler deploy\n   wrangler d1 execute aeon --remote', deploy],
  ['檢查公開網址', `GET https://${host}/ 等 ${EXPECTED.length} 個位址`, check],
];

async function main(flags) {
  if (flags.has('--check')) {
    await check();
    return;
  }
  if (flags.has('--dry-run')) {
    console.log(`開始之前：${BEFORE}`);
    console.log('先記下線上現在是哪一版，要退回時會用到。\n   wrangler deployments status');
    STEPS.forEach(([title, command], index) => console.log(`${index + 1}. ${title}\n   ${command}`));
    console.log(`完成之後：${AFTER}`);
    console.log('以上只是預覽，什麼都沒有執行。');
    return;
  }
  if (!flags.has('--yes')) throw explain('這會更動線上的紀元。先用 --dry-run 看會做什麼，確定要執行再加上 --yes。');
  console.log(`開始之前：${BEFORE}`);
  try {
    rememberPresent();
    for (const [index, [title, , work]] of STEPS.entries()) {
      console.log(`\n${index + 1}/${STEPS.length} ${title}`);
      await work({ renew: flags.has('--new-secrets') });
    }
  } finally {
    rmSync(path.join(root, '.wrangler', 'tmp'), { recursive: true, force: true });
  }
  console.log(`\n${AFTER}已經設定過就不用再做。`);
}

try {
  await main(new Set(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
