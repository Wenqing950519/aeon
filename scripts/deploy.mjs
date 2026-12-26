// Puts AEON on its public address, step by step. The guide in plain words is docs/deploy.md.
//   node scripts/deploy.mjs --dry-run            prints the steps and does nothing
//   node scripts/deploy.mjs --yes                runs them; steps already done are skipped
//   node scripts/deploy.mjs --yes --new-secrets  also replaces both secrets
//   node scripts/deploy.mjs --check              only asks the public address whether it answers well
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const wrangler = path.join(root, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
const configFile = path.join(root, 'wrangler.jsonc');
const codeFile = path.join(root, '.local', 'deploy', 'setup-code.txt');
const PLACEHOLDER = 'REPLACE-WITH-THE-ID-FROM-D1-CREATE';
const UUID = /[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/;
const SECRETS = ['AEON_SESSION_KEY', 'AEON_SETUP_CODE'];

const readConfig = () => readFileSync(configFile, 'utf8');
const [, host] = /"AEON_HOST": "([^"]+)"/.exec(readConfig());
const needsDatabase = () => readConfig().includes(PLACEHOLDER);

const explain = (text) => new Error(text);

// Returns what the command printed. `secret` travels through standard input only, so it appears in
// no command line, no output and no error.
function run(args, { secret, mayFail = false } = {}) {
  const { status, stdout, stderr, error } = spawnSync(process.execPath, [wrangler, ...args], { cwd: root, encoding: 'utf8', input: secret ?? '', maxBuffer: 32 * 1024 * 1024 });
  if (error) throw error;
  if (status !== 0 && !mayFail) throw explain(`wrangler ${args.join(' ')} 沒有成功：\n${stdout}${stderr}`);
  return { ok: status === 0, stdout, stderr };
}

function createDatabase() {
  if (!needsDatabase()) {
    console.log('資料庫已經建立過，略過。');
    return;
  }
  const { stdout } = run(['d1', 'create', 'aeon', '--update-config=false']);
  const [id] = UUID.exec(stdout) ?? [];
  if (!id) throw explain(`資料庫建好了，但找不到它的編號。請把編號填進 wrangler.jsonc 的 database_id 再執行一次：\n${stdout}`);
  writeFileSync(configFile, readConfig().replace(PLACEHOLDER, id));
  console.log('資料庫建好了，編號已經寫進 wrangler.jsonc。');
}

function applyMigrations() {
  run(['d1', 'migrations', 'apply', 'aeon', '--remote']);
  console.log('資料表是最新的。');
}

// Names only. A Worker that does not exist yet has none.
function secretsInPlace() {
  const { ok, stdout, stderr } = run(['secret', 'list', '--format', 'json'], { mayFail: true });
  if (!ok && /not found/i.test(stdout + stderr)) return [];
  if (!ok) throw explain(`查不到目前有哪些密鑰：\n${stdout}${stderr}`);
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
    run(['secret', 'put', name], { secret: value });
    if (name === 'AEON_SETUP_CODE') {
      mkdirSync(path.dirname(codeFile), { recursive: true });
      writeFileSync(codeFile, `${value}\n`, { mode: 0o600 });
      console.log(`設定碼已經設好，也寫進 ${codeFile}。用它完成第一次設定之後，把這個檔案刪掉。`);
    } else {
      console.log(`${name} 已經設好，沒有留在任何地方。`);
    }
  }
}

function deploy() {
  run(['deploy']);
  console.log(`程式已經上線：https://${host}/`);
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
  if (!isGood) throw explain('有項目不對。剛上線的網址有時要等幾分鐘，請稍後執行 node scripts/deploy.mjs --check 再看一次。');
}

// Done by hand. The password must never travel unencrypted, so https is forced before it is chosen.
const BEFORE = '先在 Cloudflare 網頁上打開 Always Use HTTPS，位置見 docs/deploy.md。這樣第一次設定的密碼才不會用沒有加密的連線送出。';
const AFTER = `馬上打開 https://${host}/ 完成第一次設定。設定好密碼之前，任何拿到設定碼的人都能成為管理員。`;

const STEPS = [
  ['建立資料庫（只有第一次）', 'wrangler d1 create aeon', createDatabase],
  ['建立或更新資料表', 'wrangler d1 migrations apply aeon --remote', applyMigrations],
  ['產生兩個密鑰，直接交給 Cloudflare，不顯示在畫面上（已經有就略過）', SECRETS.map((name) => `wrangler secret put ${name}`).join('\n   '), putSecrets],
  ['放上程式與儀表板', 'wrangler deploy', deploy],
  ['檢查公開網址', `GET https://${host}/ 等 ${EXPECTED.length} 個位址`, check],
];

async function main(flags) {
  if (flags.has('--check')) {
    await check();
    return;
  }
  if (flags.has('--dry-run')) {
    console.log(`開始之前：${BEFORE}`);
    STEPS.forEach(([title, command], index) => console.log(`${index + 1}. ${title}\n   ${command}`));
    console.log(`完成之後：${AFTER}`);
    console.log('以上只是預覽，什麼都沒有執行。');
    return;
  }
  if (!flags.has('--yes')) throw explain('這會更動線上的紀元。先用 --dry-run 看會做什麼，確定要執行再加上 --yes。');
  console.log(`開始之前：${BEFORE}`);
  for (const [index, [title, , work]] of STEPS.entries()) {
    console.log(`\n${index + 1}/${STEPS.length} ${title}`);
    await work({ renew: flags.has('--new-secrets') });
  }
  console.log(`\n${AFTER}已經設定過就不用再做。`);
}

try {
  await main(new Set(process.argv.slice(2)));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  rmSync(path.join(root, '.wrangler', 'tmp'), { recursive: true, force: true });
}
