// The admin API. Thin: each route reads its parameters and calls one core function.
import {
  AuthError, changePassword, exportWithoutAccount, importKeepingAccount, needsSetup, sessionCookie, setUp, signIn, signOutEverywhere,
} from '../core/admin-auth.mjs';
import { acknowledgeAlert, listAlerts, pauseWhenUnattended } from '../core/alerts.mjs';
import { pauseAeon, resumeAeon, showSettings } from '../core/aeon.mjs';
import { clearDemo, seedDemo } from '../core/demo.mjs';
import { AeonError } from '../core/errors.mjs';
import { createKey, listKeys, revokeKey } from '../core/keys.mjs';
import { listLessons, reviewLesson } from '../core/lessons.mjs';
import { pasteAnswer, taskPrompt } from '../core/prompt.mjs';
import { exportRecord, verifyRecord } from '../core/record.mjs';
import { changeResidentMemory, createResident, listResidents, residentDetail, retireResident, updateResident } from '../core/residents.mjs';
import { playRound } from '../core/script-player.mjs';
import { listRules, writeOptions, writeRules } from '../core/settings.mjs';
import { cancelTask, createAssignment, returnExpiredTasks } from '../core/tasks.mjs';
import { AEON_LOG } from '../core/tx.mjs';
import { listEvents, listTasks, listWorlds, overview, taskDetail, worldDetail } from '../core/views.mjs';
import { createWorld, finishWorld, hostWorld, openRoundNow, pauseWorld, resumeWorld, settleWorld, startWorld } from '../core/worlds.mjs';
import { buildRecipes } from '../recipes.mjs';
import { listTemplates } from '../templates/index.mjs';
import { json, matchRoute, readBody } from './respond.mjs';

const MAX_BODY = 256 * 1024;
const MAX_FILE = 64 * 1024 * 1024;
const MAX_SIGN_IN = 4 * 1024;
const FILE_ROUTES = ['/api/verify', '/api/aeon/import'];
// What a public address answers before anyone has signed in. Everything else needs the admin.
export const OPEN_ROUTES = ['GET /api/admin/session', 'POST /api/admin/setup', 'POST /api/admin/login'];
const KEY_PLACEHOLDER = '<你的鑰匙>';

const readNumber = (query, name, fallback, max) => {
  const value = Number(query.get(name) ?? fallback);
  return Number.isInteger(value) && value >= 0 ? Math.min(value, max) : fallback;
};

const eventPage = (query) => ({ after: readNumber(query, 'after', 0, Number.MAX_SAFE_INTEGER), limit: readNumber(query, 'limit', 100, 500) || 100 });

// World commands answer with the world as it is now, so the page needs no second request.
const thenWorld = (command) => async ({ ctx, params: [id], body }) => {
  const outcome = await command(ctx, id, body);
  return { ...outcome, ...(await worldDetail(ctx, id)) };
};

async function newKey({ ctx, body, origin }) {
  const { secret, key } = await createKey(ctx, body);
  return { key, secret, recipes: buildRecipes({ origin, key: secret, scope: key.scope }) };
}

const newWorld = async ({ ctx, body }) => worldDetail(ctx, (await createWorld(ctx, body)).world_id);

const describeSession = async ({ auth, isAdmin, request }) => (auth
  ? { mode: 'public', setup_needed: await needsSetup(auth), signed_in: await isAdmin(request) }
  : { mode: 'local', setup_needed: false, signed_in: true });

// Sign-in commands exist only on a public address. Each answers with the session as it now is.
const signInCommand = (command) => async ({ auth, body, address, origin }) => {
  if (!auth) throw new AeonError('unknown_route');
  const session = await command(auth, body, address) ?? '';
  return json({ mode: 'public', setup_needed: false, signed_in: session !== '' }, 200, { 'set-cookie': sessionCookie(session, origin.startsWith('https:')) });
};

const TASK_FILTERS = ['status', 'world', 'kind'];

export const ADMIN_ROUTES = [
  ['GET', '/api/admin/session', describeSession],
  ['POST', '/api/admin/setup', signInCommand(setUp)],
  ['POST', '/api/admin/login', signInCommand(signIn)],
  ['POST', '/api/admin/logout', signInCommand((auth, body, address) => signOutEverywhere(auth, address))],
  ['POST', '/api/admin/password', signInCommand(changePassword)],

  ['GET', '/api/overview', ({ ctx }) => overview(ctx)],

  ['GET', '/api/residents', ({ ctx }) => listResidents(ctx)],
  ['POST', '/api/residents', ({ ctx, body }) => createResident(ctx, body)],
  ['GET', '/api/residents/:id', ({ ctx, params: [id] }) => residentDetail(ctx, id)],
  ['PATCH', '/api/residents/:id', ({ ctx, params: [id], body }) => updateResident(ctx, id, body)],
  ['POST', '/api/residents/:id/retire', ({ ctx, params: [id] }) => retireResident(ctx, id)],
  ...['restore', 'reset', 'edit'].map((change) =>
    ['POST', `/api/residents/:id/memory/${change}`, ({ ctx, params: [id], body }) => changeResidentMemory(ctx, id, change, body)]),
  ['GET', '/api/lessons', ({ ctx, query }) => listLessons(ctx, query.get('status'))],
  ['POST', '/api/lessons/:id/review', ({ ctx, params: [id], body }) => reviewLesson(ctx, id, body)],

  ['GET', '/api/templates', () => listTemplates()],
  ['GET', '/api/worlds', ({ ctx }) => listWorlds(ctx)],
  ['POST', '/api/worlds', newWorld],
  ['GET', '/api/worlds/:id', ({ ctx, params: [id] }) => worldDetail(ctx, id)],
  ['GET', '/api/worlds/:id/events', ({ ctx, params: [id], query }) => listEvents(ctx, id, eventPage(query))],
  ['POST', '/api/worlds/:id/start', thenWorld(startWorld)],
  ['POST', '/api/worlds/:id/open-round', thenWorld(openRoundNow)],
  ['POST', '/api/worlds/:id/settle', thenWorld(settleWorld)],
  ['POST', '/api/worlds/:id/pause', thenWorld(pauseWorld)],
  ['POST', '/api/worlds/:id/resume', thenWorld(resumeWorld)],
  ['POST', '/api/worlds/:id/finish', thenWorld(finishWorld)],
  ['POST', '/api/worlds/:id/demo-round', thenWorld((ctx, id) => playRound(ctx, id))],
  ['POST', '/api/worlds/:id/host', thenWorld((ctx, id, body) => hostWorld(ctx, id, body))],
  ['GET', '/api/worlds/:id/export', ({ ctx, params: [id] }) => exportRecord(ctx, id)],
  ['POST', '/api/verify', ({ ctx, body }) => verifyRecord(ctx, body)],

  ['GET', '/api/tasks', ({ ctx, query }) => listTasks(ctx, Object.fromEntries(TASK_FILTERS.map((name) => [name, query.get(name)])))],
  ['POST', '/api/tasks', async ({ ctx, body }) => taskDetail(ctx, (await createAssignment(ctx, body)).task_id)],
  ['GET', '/api/tasks/:id', ({ ctx, params: [id] }) => taskDetail(ctx, id)],
  ['POST', '/api/tasks/:id/cancel', async ({ ctx, params: [id] }) => taskDetail(ctx, (await cancelTask(ctx, id)).task_id)],
  ['GET', '/api/tasks/:id/prompt', ({ ctx, params: [id] }) => taskPrompt(ctx, id)],
  ['POST', '/api/tasks/:id/paste', ({ ctx, params: [id], body }) => pasteAnswer(ctx, id, body)],

  ['GET', '/api/keys', ({ ctx }) => listKeys(ctx)],
  ['POST', '/api/keys', newKey],
  ['POST', '/api/keys/:id/revoke', ({ ctx, params: [id] }) => revokeKey(ctx, id)],
  ['GET', '/api/recipes', ({ origin }) => ({ recipes: buildRecipes({ origin, key: KEY_PLACEHOLDER, scope: { type: 'all' } }) })],

  ['GET', '/api/alerts', ({ ctx, query }) => listAlerts(ctx, query.get('status'))],
  ['POST', '/api/alerts/:id/ack', ({ ctx, params: [id], body }) => acknowledgeAlert(ctx, id, body)],
  ['GET', '/api/rules', ({ ctx }) => listRules(ctx)],
  ['POST', '/api/rules', ({ ctx, body }) => writeRules(ctx, body)],

  ['POST', '/api/aeon/pause', ({ ctx, body }) => pauseAeon(ctx, body)],
  ['POST', '/api/aeon/resume', ({ ctx }) => resumeAeon(ctx)],
  ['GET', '/api/aeon/settings', ({ ctx }) => showSettings(ctx)],
  ['POST', '/api/aeon/settings', ({ ctx, body }) => writeOptions(ctx, body)],
  ['GET', '/api/aeon/events', ({ ctx, query }) => listEvents(ctx, AEON_LOG, eventPage(query))],
  ['POST', '/api/aeon/seed-demo', ({ ctx }) => seedDemo(ctx)],
  ['POST', '/api/aeon/clear-demo', ({ ctx }) => clearDemo(ctx)],
  ['GET', '/api/aeon/export', ({ ctx }) => exportWithoutAccount(ctx)],
  ['POST', '/api/aeon/import', ({ ctx, body }) => importKeepingAccount(ctx, body)],
  ['GET', '/api/glossary', async ({ readGlossary }) => ({ markdown: await readGlossary() })],
  ['GET', '/api/guide', async ({ readGuide }) => ({ markdown: await readGuide() })],
];

// Keys never open this door, and a write must come from AEON's own page. `auth` is there only on a
// public address, where being the admin means having signed in.
async function guard(request, url, { auth, isAdmin, isOpen }) {
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.has('authorization') || (!auth && !(await isAdmin(request)))) throw new AeonError('admin_only');
  if (site === 'cross-site' || (auth && site === 'same-site')) throw new AeonError('bad_origin');
  if (auth && !isOpen && !(await isAdmin(request))) throw new AuthError('sign_in_needed');
  if (request.method === 'GET') return;
  if (request.headers.get('origin') !== url.origin || request.headers.get('x-aeon') !== '1') throw new AeonError('bad_origin');
}

function largestBody(path) {
  if (path.startsWith('/api/admin/')) return MAX_SIGN_IN;
  return FILE_ROUTES.includes(path) ? MAX_FILE : MAX_BODY;
}

function describeError(error) {
  const known = error instanceof AeonError || error instanceof AuthError ? error : new AeonError('internal');
  if (known !== error) console.error(error);
  return json({ error: { code: known.code, message: known.zh } }, known.status);
}

export async function handleAdmin({ ctx, auth, isAdmin, clientAddress, readGlossary, readGuide }, request, url) {
  const isOpen = OPEN_ROUTES.includes(`${request.method} ${url.pathname}`);
  try {
    await guard(request, url, { auth, isAdmin, isOpen });
    const { handler, params } = matchRoute(ADMIN_ROUTES, request.method, url.pathname);
    const body = request.method === 'GET' ? {} : await readBody(request, largestBody(url.pathname));
    if (!isOpen) {
      await returnExpiredTasks(ctx);
      await pauseWhenUnattended(ctx);
    }
    const answer = await handler({ ctx, auth, isAdmin, request, address: clientAddress?.(request), params, body, query: url.searchParams, origin: url.origin, readGlossary, readGuide });
    return answer instanceof Response ? answer : json(answer);
  } catch (error) {
    return describeError(error);
  }
}
