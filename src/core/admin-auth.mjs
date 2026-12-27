// The admin's sign-in on a public address, and the counters that slow down guessing.
//
// `auth` is { ctx, secrets: { sessionKey, setupCode } }. Three rows of the settings table belong to
// this file; a backup never carries them out, and restoring one never replaces them.
//   admin_account   { salt, hash, iterations, generation }
//   admin_tries     wrong and unfinished guesses of the last 15 minutes, at most 300
//   admin_strangers requests without a valid key in the current minute, counted per caller
import { exportAeon } from './backup.mjs';
import { sha256 } from './canonical.mjs';
import { restoreCopy } from './copies.mjs';
import { newId } from './random.mjs';
import { ADMIN, SYSTEM, changeSetting } from './settings.mjs';
import { tryCopy, tryFile } from './trial.mjs';
import { AEON_LOG, transact } from './tx.mjs';

const ACCOUNT = 'admin_account';
const TRIES = 'admin_tries';
const STRANGERS = 'admin_strangers';
const OWN_ROWS = [ACCOUNT, TRIES, STRANGERS];

const SHORTEST_SECRET = 32;
const PASSWORD = { min: 12, max: 200 };
const ITERATIONS = 100_000; // The most a Cloudflare Worker allows.
const SESSION_SECONDS = 7 * 86_400;
const TRY_WINDOW = 15 * 60_000;
const TRIES_PER_CALLER = 5;
const TRIES_PER_NETWORK = 20;
const TRIES_OVERALL = 300; // High enough that a few strangers cannot keep the admin out.
const STRANGER_REQUESTS = 30;
const STRANGER_CALLERS = 1000;

const REFUSALS = {
  sign_in_needed: { status: 401, zh: '請先登入。' },
  signed_out: { status: 401, zh: '有人登出或換了密碼，請重新登入。' },
  setup_needed: { status: 409, zh: '還沒有設定密碼，請先完成第一次設定。' },
  setup_done: { status: 409, zh: '第一次設定已經完成，請直接登入。' },
  wrong_code: { status: 403, zh: '設定碼不正確。' },
  wrong_password: { status: 403, zh: '密碼不正確。' },
  password_length: { status: 422, zh: `密碼至少要 ${PASSWORD.min} 個字，最多 ${PASSWORD.max} 個字。` },
  too_many_tries: { status: 429, zh: '錯誤次數太多，請等 15 分鐘再試。' },
};

export class AuthError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
    this.status = REFUSALS[code].status;
    this.zh = REFUSALS[code].zh;
  }
}

export function checkSecrets(secrets) {
  for (const name of ['sessionKey', 'setupCode']) {
    const value = secrets?.[name];
    if (typeof value !== 'string' || value.length < SHORTEST_SECRET) throw new Error(`Public mode needs secrets.${name} with at least ${SHORTEST_SECRET} characters.`);
  }
  if (secrets.sessionKey === secrets.setupCode) throw new Error('Public mode needs two different secrets.');
}

// Cryptography, all of it WebCrypto

const bytesOf = (text) => new TextEncoder().encode(text);
const toHex = (bytes) => [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
const fromHex = (hex) => Uint8Array.from(hex.match(/../g), (pair) => Number.parseInt(pair, 16));

// Compares fingerprints of equal length in full, so the time taken tells nothing about either text.
async function sameText(left, right) {
  const [one, other] = await Promise.all([sha256(left), sha256(right)]);
  let difference = 0;
  for (let index = 0; index < one.length; index += 1) difference |= one.charCodeAt(index) ^ other.charCodeAt(index);
  return difference === 0;
}

async function hashPassword(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', bytesOf(password), 'PBKDF2', false, ['deriveBits']);
  return toHex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(salt), iterations }, key, 256));
}

async function newPassword(ctx, password) {
  const salt = toHex(ctx.random(16));
  return { salt, hash: await hashPassword(password, salt, ITERATIONS), iterations: ITERATIONS };
}

const matchesPassword = async (account, password) =>
  sameText(await hashPassword(password, account.salt, account.iterations), account.hash);

async function signature({ secrets }, expires, generation) {
  const key = await crypto.subtle.importKey('raw', bytesOf(secrets.sessionKey), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return toHex(await crypto.subtle.sign('HMAC', key, bytesOf(`aeon_admin.${expires}.${generation}`)));
}

// Callers

const isV6 = (address) => address.includes(':');

function addressParts(address) {
  if (!isV6(address)) return address.split('.');
  const [left, right] = address.split('::').map((side) => side.split(':').filter(Boolean));
  if (!right) return left;
  return [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
}

const plainAddress = (address) => (address || 'unknown').toLowerCase().replace(/^::ffff:(?=\d+\.)/, '');

// Whoever holds one IPv6 address holds the whole /64 around it, so all of it counts as one caller.
export function callerOf(address) {
  const plain = plainAddress(address);
  return isV6(plain) ? `${addressParts(plain).slice(0, 4).join(':')}::/64` : plain;
}

// One customer is often given a /48, which holds 65,536 of those callers. Null for IPv4.
const networkOf = (caller) => (caller.endsWith('::/64') ? caller.split(':').slice(0, 3).join(':') : null);

function shortAddress(address) {
  const plain = plainAddress(address);
  return addressParts(plain).slice(0, 2).join(isV6(plain) ? ':' : '.');
}

// Storage

const readAccount = async (store) => (await store.get('settings', { key: ACCOUNT }))?.value ?? null;

const log = (tx, kind, address) => tx.event(AEON_LOG, { kind, actor: ADMIN, data: { address: shortAddress(address) } });

// Guessing

// Every limit a guess by this caller falls under, as { most, applies }. The first is for everyone.
const limitsFor = (caller) => [
  { most: TRIES_OVERALL, applies: () => true },
  { most: TRIES_PER_CALLER, applies: (entry) => entry.caller === caller },
  { most: TRIES_PER_NETWORK, applies: (entry) => networkOf(caller) !== null && networkOf(entry.caller) === networkOf(caller) },
];

const recentTries = (tries, now) => (tries ?? []).filter(({ at }) => at > now - TRY_WINDOW);

// Counted before the guess is checked, so guesses sent at the same moment cannot slip past the limit.
async function reserveTry(ctx, caller) {
  const id = newId(ctx, 'try');
  await transact(ctx, (tx) => changeSetting(tx, TRIES, (tries) => {
    const recent = recentTries(tries, tx.now);
    if (limitsFor(caller).some(({ most, applies }) => recent.filter(applies).length >= most)) throw new AuthError('too_many_tries');
    return [...recent, { id, caller, at: tx.now }];
  }));
  return id;
}

const forgetTry = (ctx, id) => transact(ctx, (tx) => changeSetting(tx, TRIES, (tries) => (tries ?? []).filter((entry) => entry.id !== id)));

// Only the failure that uses up a limit is logged, so guessing cannot fill the activity log.
async function logLastTry(ctx, id, { caller, address }) {
  await transact(ctx, async (tx) => {
    const recent = recentTries((await tx.store.get('settings', { key: TRIES }))?.value, tx.now);
    const [everyone, ...own] = limitsFor(caller).map(({ most, applies }) => recent.filter(applies)[most - 1]?.id === id);
    if (everyone || own.includes(true)) tx.event(AEON_LOG, { kind: 'admin_tries_blocked', actor: SYSTEM, data: { address: shortAddress(address), everyone } });
  });
}

async function guess({ ctx }, address, { isRight, refusal }) {
  const caller = callerOf(address);
  const id = await reserveTry(ctx, caller);
  if (await isRight()) {
    await forgetTry(ctx, id);
    return;
  }
  await logLastTry(ctx, id, { caller, address });
  throw new AuthError(refusal);
}

const typed = (value) => (typeof value === 'string' ? value : '');

const guessPassword = (auth, address, { account, password }) =>
  guess(auth, address, { isRight: () => matchesPassword(account, typed(password)), refusal: 'wrong_password' });

function checkNewPassword(password) {
  const { length } = typed(password);
  if (length < PASSWORD.min || length > PASSWORD.max) throw new AuthError('password_length');
}

// Sessions. Each command that signs in answers with the value for the cookie.

async function openSession(auth, { generation }) {
  const expires = auth.ctx.now() + SESSION_SECONDS * 1000;
  return `${expires}.${generation}.${await signature(auth, expires, generation)}`;
}

// 'good', or 'ended' when somebody signed out or changed the password before its time was up. Null for anything else.
async function stateOf(auth, session) {
  const [expires, generation, signed, ...rest] = session.split('.');
  if (!signed || rest.length) return null;
  if (!(await sameText(signed, await signature(auth, expires, generation)))) return null;
  if (!(Number(expires) > auth.ctx.now())) return null;
  return String((await readAccount(auth.ctx.store))?.generation) === generation ? 'good' : 'ended';
}

async function isAny(auth, sessions, state) {
  for (const session of sessions) if (await stateOf(auth, session) === state) return true;
  return false;
}

// True when any of these holds. The rest is ignored: a stray cookie does not spoil a good one.
export const isSignedIn = (auth, sessions) => isAny(auth, sessions, 'good');

// Of a caller who is not signed in: ended on purpose, and not only run out. The page then keeps nothing.
export const wasSignedOut = (auth, sessions) => isAny(auth, sessions, 'ended');

export const needsSetup = async ({ ctx }) => !(await readAccount(ctx.store));

export async function setUp(auth, { code, password }, address) {
  const { ctx, secrets } = auth;
  if (!(await needsSetup(auth))) throw new AuthError('setup_done');
  checkNewPassword(password);
  await guess(auth, address, { isRight: () => sameText(typed(code).trim(), secrets.setupCode.trim()), refusal: 'wrong_code' });
  // Generations start at the clock: if the account is ever removed and set up again, old cookies stay dead.
  const account = { ...(await newPassword(ctx, password)), generation: ctx.now() };
  await transact(ctx, async (tx) => {
    if (await readAccount(tx.store)) throw new AuthError('setup_done');
    tx.insert('settings', { key: ACCOUNT, value: account });
    log(tx, 'admin_set_up', address);
  });
  return openSession(auth, account);
}

export async function signIn(auth, { password }, address) {
  const account = await readAccount(auth.ctx.store);
  if (!account) throw new AuthError('setup_needed');
  await guessPassword(auth, address, { account, password });
  await transact(auth.ctx, async (tx) => log(tx, 'admin_signed_in', address));
  // Signed for the account as it was checked: a password change in between leaves this cookie dead.
  return openSession(auth, account);
}

export async function signOutEverywhere({ ctx }, address) {
  await transact(ctx, async (tx) => {
    await changeSetting(tx, ACCOUNT, (account) => ({ ...account, generation: account.generation + 1 }));
    log(tx, 'admin_signed_out', address);
  });
}

export async function changePassword(auth, { current, next }, address) {
  const { ctx } = auth;
  const before = await readAccount(ctx.store);
  checkNewPassword(next);
  await guessPassword(auth, address, { account: before, password: current });
  const after = { ...(await newPassword(ctx, next)), generation: before.generation + 1 };
  await transact(ctx, async (tx) => {
    await changeSetting(tx, ACCOUNT, (account) => {
      if (account.generation !== before.generation) throw new AuthError('sign_in_needed');
      return after;
    });
    log(tx, 'admin_password_changed', address);
  });
  return openSession(auth, after);
}

// Browsers let no other site plant a cookie whose name starts with __Host-, and accept it only over
// https. The plain name is for trying the sign-in on one's own computer.
const cookieName = (isHttps) => (isHttps ? '__Host-aeon_admin' : 'aeon_admin');

export const sessionCookie = (session, isHttps) =>
  `${cookieName(isHttps)}=${session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${session ? SESSION_SECONDS : 0}${isHttps ? '; Secure' : ''}`;

// A browser sends one, and at most a stray one or two beside it. The work of checking more is not done for anybody.
const MOST_SESSIONS = 5;

export function readSessions(header, isHttps) {
  const start = `${cookieName(isHttps)}=`;
  return (header ?? '').split(';').map((part) => part.trim()).filter((part) => part.startsWith(start)).slice(0, MOST_SESSIONS).map((part) => part.slice(start.length));
}

// Requests without a valid key. `limiter.check(caller)` answers true while the caller may go on.

export async function isTooNoisy({ ctx, limiter }, address) {
  const caller = callerOf(address);
  if (limiter) return !(await limiter.check(caller));
  const minute = Math.floor(ctx.now() / 60_000);
  const countsIn = (row) => (row?.minute === minute ? row.counts : {});
  const isFull = (counts) => (counts[caller] ?? 0) >= STRANGER_REQUESTS || (!counts[caller] && Object.keys(counts).length >= STRANGER_CALLERS);
  if (isFull(countsIn((await ctx.store.get('settings', { key: STRANGERS }))?.value))) return true;
  await transact(ctx, (tx) => changeSetting(tx, STRANGERS, (row) => {
    const counts = countsIn(row);
    return { minute, counts: { ...counts, [caller]: (counts[caller] ?? 0) + 1 } };
  }));
  return false;
}

// Backups. One must not bring its own password, nor wipe the present one and so reopen the first setup.

export const exportWithoutAccount = (ctx) => exportAeon(ctx, { own: OWN_ROWS });

// The receiving side keeps its own account when it checks or restores a file.
export const placeBesideAccount = (limits) => ({ own: OWN_ROWS, limits });

export const restoreBesideAccount = (ctx, { name, seen }) => restoreCopy(ctx, name, { own: OWN_ROWS, seen });

export const tryFileWithoutAccount = (ctx, file) => tryFile(ctx, file, { own: OWN_ROWS });

export const tryCopyWithoutAccount = (ctx, name) => tryCopy(ctx, name, { own: OWN_ROWS });
