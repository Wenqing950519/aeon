// The admin API. Thin: each route reads its parameters and calls one core function.
import {
  AuthError, changePassword, exportWithoutAccount, needsSetup, placeBesideAccount, restoreBesideAccount, sessionCookie, setUp, signIn, signOutEverywhere, tryCopyWithoutAccount, tryFileWithoutAccount,
} from '../core/admin-auth.mjs';
import { listActivity, listEvents } from '../core/activity.mjs';
import { alertBoard, alertDetail, listAlerts } from '../core/alert-lists.mjs';
import { acknowledgeAlert, acknowledgeAlerts, pauseWhenUnattended } from '../core/alerts.mjs';
import { pauseAeon, resumeAeon, showSettings, whatStands } from '../core/aeon.mjs';
import { importAeon, restoreWhole, verifyFile } from '../core/backup.mjs';
import { listCopies, makeCopy } from '../core/copies.mjs';
import { freezeCorpus, listCorpora, readCorpus } from '../core/corpus.mjs';
import { clearDemo, previewClearing, seedDemo } from '../core/demo.mjs';
import { importDesign, previewDesign } from '../core/designs.mjs';
import { AeonError, readable } from '../core/errors.mjs';
import { createExperiment, experimentCsv, experimentReport, listExperiments } from '../core/experiments.mjs';
import { readText, refuseGarbled } from '../core/input.mjs';
import { createKey } from '../core/invite.mjs';
import { keepKeysOutOfContent, listKeys, renewKey, revokeKey } from '../core/keys.mjs';
import { home } from '../core/home.mjs';
import { lab, overview } from '../core/lab.mjs';
import { listLedger } from '../core/ledgers.mjs';
import { listLessons } from '../core/lesson-lists.mjs';
import { reviewLesson, reviewLessons } from '../core/lessons.mjs';
import { addBook, archiveBook, listLibrary, previewBook } from '../core/library.mjs';
import { changeEra, createEra, eraDetail, listEras } from '../core/eras.mjs';
import { configureLife, lifeDetail, lifeOverview } from '../core/life-state.mjs';
import { sharedDiscoveries } from '../core/life-board.mjs';
import { lifeLeave, lifePaste, lifePrompt } from '../core/life-paste.mjs';
import { setDistrictLimit, setWorldLimit } from '../core/parallelism.mjs';
import { pasteAnswer } from '../core/paste.mjs';
import { readPeopleList } from '../core/people-list.mjs';
import { taskPrompt } from '../core/prompt.mjs';
import { exportRecord } from '../core/record.mjs';
import { pasteRound } from '../core/round-paste.mjs';
import { roundPrompt } from '../core/round-prompt.mjs';
import { newId } from '../core/random.mjs';
import { sampleResident, samplesOf } from '../core/research.mjs';
import { listResidents, listVersions, nameResidents, residentDetail, residentWorlds } from '../core/resident-lists.mjs';
import { MEMORY_COMMANDS, changeResidentMemory, createResident, retireResident, updateResident } from '../core/residents.mjs';
import { MOST_TAKEN, ONLINE, beginRestore, clearAbandoned, finishRestore, goOn, receivePart, stopRestore } from '../core/restore.mjs';
import { playRound } from '../core/script-player.mjs';
import { listRules, writeOptions, writeRules } from '../core/settings.mjs';
import { listTasks, taskBoard } from '../core/task-lists.mjs';
import { cancelTask, createAssignment, returnExpiredTasks } from '../core/tasks.mjs';
import { reviewTidy } from '../core/tidy.mjs';
import { AEON_LOG } from '../core/tx.mjs';
import { taskDetail, worldDetail } from '../core/views.mjs';
import { listWorlds, nameWorlds } from '../core/world-lists.mjs';
import { compareSample, createWorld, finishWorld, hostWorld, openRoundNow, pauseWorld, resumeWorld, setRounds, settleWorld, startWorld } from '../core/worlds.mjs';
import { worldDecisions, worldReport } from '../core/world-report.mjs';
import { buildRecipes } from '../recipes.mjs';
import { listTemplates } from '../templates/index.mjs';
import { MAX_REQUEST, json, matchRoute, readBody, readBytes, streamed } from './respond.mjs';
import { sessionFor } from '../core/exploration.mjs';
import { SPACE_ROUTES, adminSpace, globalRoute } from './spaces.mjs';
import { answerUnlessKnown } from './unchanged.mjs';

const MOST = 200; // rows on one page
const MAX_SIGN_IN = 4 * 1024;
const IMPORT = '/api/aeon/import';
const FILE_ROUTES = ['/api/verify', '/api/aeon/try', '/api/aeon/restore/whole', IMPORT];
const PART = /^\/api\/aeon\/restore\/[^/]+\/part$/u;
// What a public address answers before anyone has signed in. Everything else needs the admin.
export const OPEN_ROUTES = ['GET /api/admin/session', 'POST /api/admin/setup', 'POST /api/admin/login'];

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

// A renewed timed connection keeps the original clock, including in every copyable recipe.
async function withRecipes(ctx, origin, { key, secret, code }) {
  const session = key.id.startsWith('timed_') ? await sessionFor(ctx, key.id) : null;
  const recipes = buildRecipes({ origin, key: secret, code, scope: key.scope, limit: key.step_limit, visit: newId(ctx, 'visit'), session });
  return { key, secret, code, recipes, ...(session && { session }) };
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

const place = (query, name) => readNumber(query, name, 0, Number.MAX_SAFE_INTEGER);
const pick = (names, read) => Object.fromEntries(names.map((name) => [name, read(name)]));

const page = (query) => ({ from: place(query, 'from'), limit: readNumber(query, 'limit', 50, MOST) || 50 });

const words = (query, names) => pick(names, (name) => query.get(name));

const readTasks = ({ ctx, query }) => listTasks(ctx, words(query, ['status', 'world', 'kind', 'resident', 'key']), page(query));
const readBoard = ({ ctx, query }) => taskBoard(ctx, words(query, ['world', 'kind']), pick(['open', 'claimed', 'done'], (name) => place(query, name)));

// largest_file: how large a backup may be, or null when nothing but the room there is limits it. largest_whole: the same
// for a file that cannot come in parts, because it is from an earlier AEON or went through an editor.
async function aboutBackups({ ctx, limits }) {
  await clearAbandoned(ctx);
  return { ...listCopies(ctx), largest_file: limits.largest, largest_whole: limits.whole };
}

export const ADMIN_ROUTES = [
  ...SPACE_ROUTES,
  ['GET', '/api/admin/session', describeSession],
  ['POST', '/api/admin/setup', signInCommand(setUp)],
  ['POST', '/api/admin/login', signInCommand(signIn)],
  ['POST', '/api/admin/logout', signInCommand((auth, body, address) => signOutEverywhere(auth, address))],
  ['POST', '/api/admin/password', signInCommand(changePassword)],

  ['GET', '/api/overview', ({ ctx }) => overview(ctx)],
  ['GET', '/api/home', ({ ctx }) => home(ctx)],
  ['GET', '/api/lab', ({ ctx }) => lab(ctx)],
  ['GET', '/api/experiments', ({ ctx }) => listExperiments(ctx)],
  ['POST', '/api/experiments', ({ ctx, body }) => createExperiment(ctx, body)],
  ['GET', '/api/experiments/:id', async ({ ctx, params: [id] }) => {
    const report = await experimentReport(ctx, id);
    return { ...report, csv: experimentCsv(report) };
  }],
  ['GET', '/api/corpora', ({ ctx }) => listCorpora(ctx)],
  ['POST', '/api/corpora', ({ ctx, body }) => freezeCorpus(ctx, body)],
  ['GET', '/api/corpora/:id', ({ ctx, params: [id] }) => readCorpus(ctx, id)],
  ['GET', '/api/residents/:id/ledger', ({ ctx, params: [id] }) => listLedger(ctx, id)],
  ['GET', '/api/activity', ({ ctx, query }) => listActivity(ctx, words(query, ['world', 'who', 'group', 'key', 'resident', 'since', 'until']), page(query))],
  ['GET', '/api/eras', ({ ctx, query }) => listEras(ctx, query.get('members') === '1')],
  ['POST', '/api/eras', ({ ctx, body }) => createEra(ctx, body)],
  ['GET', '/api/eras/:id', ({ ctx, params: [id] }) => eraDetail(ctx, id)],
  ...['import', 'extract', 'rename', 'delete'].map((op) =>
    ['POST', `/api/eras/:id/${op}`, ({ ctx, params: [id], body }) => changeEra(ctx, id, op, body)]),
  ['GET', '/api/life', ({ ctx }) => lifeOverview(ctx)],
  ['GET', '/api/library', ({ ctx }) => listLibrary(ctx)],
  ['GET', '/api/library/:id', ({ ctx, params: [id], query }) => previewBook(ctx, id, query.get('page'))],
  ['POST', '/api/library', ({ ctx, body }) => addBook(ctx, body)],
  ['POST', '/api/library/:id/archive', ({ ctx, params: [id], body }) => archiveBook(ctx, id, body)],
  ['POST', '/api/life/parallelism', ({ ctx, body }) => setDistrictLimit(ctx, body)],
  ['GET', '/api/life/board', ({ ctx, query }) => sharedDiscoveries(ctx, query.get('demo') === '1', query.get('thread'))],
  ['POST', '/api/life', ({ ctx, body }) => configureLife(ctx, body)],
  ['GET', '/api/residents/:id/life', ({ ctx, params: [id], query }) => lifeDetail(ctx, id, {
    before: readNumber(query, 'before', 0, Number.MAX_SAFE_INTEGER), preference: query.get('preference'),
    step: readNumber(query, 'step', 0, Math.floor(Number.MAX_SAFE_INTEGER / 2)),
    limit: readNumber(query, 'limit', 30, 100) || 30,
  })],
  ['POST', '/api/residents/:id/life/prompt', ({ ctx, params: [id], body }) => lifePrompt(ctx, id, body)],
  ['POST', '/api/residents/:id/life/paste', ({ ctx, params: [id], body }) => lifePaste(ctx, id, body)],
  ['POST', '/api/residents/:id/life/leave', ({ ctx, params: [id], body }) => lifeLeave(ctx, id, body)],

  ['GET', '/api/residents', ({ ctx, query }) => listResidents(ctx, words(query, ['since']))],
  ['GET', '/api/residents/names', ({ ctx }) => nameResidents(ctx)],
  ['POST', '/api/residents/:id/snapshots', ({ ctx, params: [id], body }) => sampleResident(ctx, id, body)],
  ['GET', '/api/residents/:id/snapshots', ({ ctx, params: [id] }) => samplesOf(ctx, id)],
  ['POST', '/api/residents/:id/comparisons', ({ ctx, params: [id], body }) => compareSample(ctx, id, body)],
  ['POST', '/api/residents', ({ ctx, body }) => createResident(ctx, body)],
  ['POST', '/api/residents/read', ({ ctx, body }) => readPeopleList(ctx, body)],
  ['GET', '/api/residents/:id', ({ ctx, params: [id], query }) => residentDetail(ctx, id, words(query, ['since']))],
  ['GET', '/api/residents/:id/versions', ({ ctx, params: [id], query }) => listVersions(ctx, id, page(query))],
  ['GET', '/api/residents/:id/worlds', ({ ctx, params: [id] }) => residentWorlds(ctx, id)],
  ['PATCH', '/api/residents/:id', ({ ctx, params: [id], body }) => updateResident(ctx, id, body)],
  ['POST', '/api/residents/:id/retire', ({ ctx, params: [id] }) => retireResident(ctx, id)],
  ...MEMORY_COMMANDS.map((change) =>
    ['POST', `/api/residents/:id/memory/${change}`, ({ ctx, params: [id], body }) => changeResidentMemory(ctx, id, change, body)]),
  ['GET', '/api/lessons', ({ ctx, query }) => listLessons(ctx, words(query, ['status', 'resident']), page(query))],
  ['POST', '/api/lessons/review', ({ ctx, body }) => reviewLessons(ctx, body)],
  ['POST', '/api/lessons/:id/review', ({ ctx, params: [id], body }) => reviewLesson(ctx, id, body)],

  ['POST', '/api/designs/preview', ({ ctx, body }) => previewDesign(ctx, body)],
  ['POST', '/api/designs/import', ({ ctx, body }) => importDesign(ctx, body)],
  ['GET', '/api/templates', () => listTemplates()],
  ['GET', '/api/worlds', ({ ctx, query }) => listWorlds(ctx, query.get('show'), page(query))],
  ['GET', '/api/worlds/names', ({ ctx }) => nameWorlds(ctx)],
  ['POST', '/api/worlds', newWorld],
  ['GET', '/api/worlds/:id', ({ ctx, params: [id] }) => worldDetail(ctx, id)],
  ['GET', '/api/worlds/:id/events', ({ ctx, params: [id], query }) => listEvents(ctx, id, eventPage(query))],
  ['POST', '/api/worlds/:id/parallelism', thenWorld(setWorldLimit)],
  ['POST', '/api/worlds/:id/rounds', thenWorld(setRounds)],
  ['POST', '/api/worlds/:id/start', thenWorld(startWorld)],
  ['POST', '/api/worlds/:id/open-round', thenWorld(openRoundNow)],
  ['POST', '/api/worlds/:id/settle', thenWorld(settleWorld)],
  ['POST', '/api/worlds/:id/pause', thenWorld(pauseWorld)],
  ['POST', '/api/worlds/:id/resume', thenWorld(resumeWorld)],
  ['POST', '/api/worlds/:id/finish', thenWorld(finishWorld)],
  ['POST', '/api/worlds/:id/demo-round', thenWorld((ctx, id) => playRound(ctx, id))],
  ['POST', '/api/worlds/:id/host', thenWorld((ctx, id, body) => hostWorld(ctx, id, body))],
  ['GET', '/api/worlds/:id/prompt', ({ ctx, params: [id] }) => roundPrompt(ctx, id)],
  ['POST', '/api/worlds/:id/paste', ({ ctx, params: [id], body }) => pasteRound(ctx, id, body)],
  ['GET', '/api/worlds/:id/report', ({ ctx, params: [id] }) => worldReport(ctx, id)],
  ['GET', '/api/worlds/:id/decisions', ({ ctx, params: [id] }) => worldDecisions(ctx, id)],
  ['GET', '/api/worlds/:id/export', async ({ ctx, params: [id] }) => streamed(await exportRecord(ctx, id))],
  ['POST', '/api/verify', ({ ctx, body, limits }) => verifyFile(ctx, body, placeBesideAccount(limits))],

  ['GET', '/api/tasks', readTasks],
  ['GET', '/api/tasks/board', readBoard],
  ['POST', '/api/tasks', async ({ ctx, body }) => taskDetail(ctx, (await createAssignment(ctx, body)).task_id)],
  ['GET', '/api/tasks/:id', ({ ctx, params: [id] }) => taskDetail(ctx, id)],
  ['POST', '/api/tasks/:id/cancel', async ({ ctx, params: [id] }) => taskDetail(ctx, (await cancelTask(ctx, id)).task_id)],
  ['POST', '/api/tasks/:id/review', async ({ ctx, params: [id], body }) => taskDetail(ctx, (await reviewTidy(ctx, id, body)).task_id)],
  ['GET', '/api/tasks/:id/prompt', ({ ctx, params: [id] }) => taskPrompt(ctx, id)],
  ['POST', '/api/tasks/:id/paste', ({ ctx, params: [id], body }) => pasteAnswer(ctx, id, body)],

  ['GET', '/api/keys', ({ ctx }) => listKeys(ctx)],
  ['POST', '/api/keys', async ({ ctx, body, origin }) => withRecipes(ctx, origin, await createKey(ctx, body))],
  ['POST', '/api/keys/:id/renew', async ({ ctx, params: [id], body, origin }) => withRecipes(ctx, origin, await renewKey(ctx, id, body))],
  ['POST', '/api/keys/:id/revoke', ({ ctx, params: [id] }) => revokeKey(ctx, id)],
  ['GET', '/api/recipes', ({ origin }) => ({ recipes: buildRecipes({ origin, scope: { type: 'all' } }) })],

  ['GET', '/api/alerts', ({ ctx, query }) => listAlerts(ctx, query.get('status'), page(query))],
  ['GET', '/api/alerts/board', ({ ctx, query }) => alertBoard(ctx, pick(['open', 'acked'], (name) => place(query, name)))],
  ['POST', '/api/alerts/ack', ({ ctx, body }) => acknowledgeAlerts(ctx, body)],
  ['POST', '/api/alerts/:id/ack', async ({ ctx, params: [id], body }) => ({ ...await alertDetail(ctx, (await acknowledgeAlert(ctx, id, body)).alert_id), still: await whatStands(ctx) })],
  ['GET', '/api/rules', ({ ctx }) => listRules(ctx)],
  ['POST', '/api/rules', ({ ctx, body }) => writeRules(ctx, body)],

  ['POST', '/api/aeon/pause', ({ ctx, body }) => pauseAeon(ctx, body)],
  ['POST', '/api/aeon/resume', ({ ctx }) => resumeAeon(ctx)],
  ['GET', '/api/aeon/settings', ({ ctx }) => showSettings(ctx)],
  ['POST', '/api/aeon/settings', ({ ctx, body }) => writeOptions(ctx, body)],
  ['GET', '/api/aeon/events', ({ ctx, query }) => listEvents(ctx, AEON_LOG, { ...eventPage(query), kind: query.get('kind') })],
  ['POST', '/api/aeon/seed-demo', ({ ctx }) => seedDemo(ctx)],
  ['GET', '/api/aeon/clear-demo', ({ ctx }) => previewClearing(ctx)],
  ['POST', '/api/aeon/clear-demo', ({ ctx, body }) => clearDemo(ctx, body)],
  ['GET', '/api/aeon/export', ({ ctx }) => streamed(exportWithoutAccount(ctx))],
  ['POST', '/api/aeon/try', ({ ctx, body }) => tryFileWithoutAccount(ctx, body)],
  ['POST', IMPORT, ({ ctx, body, limits }) => importAeon(ctx, body, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore', ({ ctx, body, limits }) => beginRestore(ctx, body, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore/whole', ({ ctx, body, limits }) => restoreWhole(ctx, body, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore/:id/part', ({ ctx, params: [id], query, body, limits }) => receivePart(ctx, id, { from: place(query, 'from'), bytes: body }, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore/:id/next', ({ ctx, params: [id], limits }) => goOn(ctx, id, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore/:id/finish', ({ ctx, params: [id], body, limits }) => finishRestore(ctx, id, body, placeBesideAccount(limits))],
  ['POST', '/api/aeon/restore/:id/stop', ({ ctx, params: [id], limits }) => stopRestore(ctx, id, placeBesideAccount(limits))],
  ['GET', '/api/aeon/copies', aboutBackups],
  ['POST', '/api/aeon/copies', ({ ctx }) => makeCopy(ctx)],
  ['POST', '/api/aeon/copies/try', ({ ctx, body }) => tryCopyWithoutAccount(ctx, readText(body, 'name', { max: 80 }))],
  ['POST', '/api/aeon/copies/restore', ({ ctx, body }) => restoreBesideAccount(ctx, { name: readText(body, 'name', { max: 80 }), seen: readText(body, 'seen', { max: 64, fallback: null }) })],
  ['GET', '/api/glossary', async ({ readGlossary }) => ({ markdown: await readGlossary() })],
  ['GET', '/api/guide', async ({ readGuide }) => ({ markdown: await readGuide() })],
];

// Keys never open this door, and a write must come from AEON's own page. `auth` is there only on a
// public address, where being the admin means having signed in.
async function guard(request, url, { auth, isAdmin, wasSignedOut, isOpen }) {
  const site = request.headers.get('sec-fetch-site');
  if (request.headers.has('authorization') || (!auth && !(await isAdmin(request)))) throw new AeonError('admin_only');
  if (site === 'cross-site' || (auth && site === 'same-site')) throw new AeonError('bad_origin');
  if (auth && !isOpen && !(await isAdmin(request))) throw new AuthError(await wasSignedOut(request) ? 'signed_out' : 'sign_in_needed');
  if (request.method === 'GET') return;
  if (request.headers.get('origin') !== url.origin || request.headers.get('x-aeon') !== '1') throw new AeonError('bad_origin');
}

function largestBody(path, limits) {
  if (path.startsWith('/api/admin/')) return MAX_SIGN_IN;
  if (path.startsWith('/api/designs/') || path === '/api/residents/read' || /^\/api\/eras\/[^/]+\/import$/u.test(path)) return 2 * 1024 * 1024;
  return FILE_ROUTES.includes(path) ? limits.whole : MAX_REQUEST;
}

// What stands around the file in the body of an import, the way a program writes it.
const aroundFile = (body) => JSON.stringify({ ...body, backup: 0 }).length - 1;

// A password may look like anything, and a backup brings back whatever was there.
async function readContent(request, path, limits) {
  if (PART.test(path)) return readBytes(request, limits.part * MOST_TAKEN);
  const isPassword = path.startsWith('/api/admin/');
  const asItIs = isPassword || FILE_ROUTES.includes(path);
  const body = await readBody(request, { limit: largestBody(path, limits), asItIs, around: path === IMPORT ? aroundFile : undefined });
  if (!isPassword) keepKeysOutOfContent(body);
  // The paste handlers check the answer after finding it in the text, which may also hold other answers or examples.
  if (!asItIs) refuseGarbled(path.endsWith('/paste') ? { ...body, text: undefined } : body);
  return body;
}

// Never answered with "nothing new": a whole backup, and the copies, which come and go without a change to the data.
const READ_AFRESH = /\/(?:export|copies)$|^\/api\/(?:space-people|explorations)\b/;

function describeError(error) {
  const known = error instanceof AuthError ? error : readable(error);
  return json({ error: { code: known.code, message: known.zh, ...known.shown } }, known.status);
}

export async function handleAdmin({ ctx: root, auth, isAdmin, wasSignedOut, clientAddress, readGlossary, readGuide, limits = ONLINE }, request, url) {
  const isOpen = OPEN_ROUTES.includes(`${request.method} ${url.pathname}`);
  try {
    await guard(request, url, { auth, isAdmin, wasSignedOut, isOpen });
    const { handler, params } = matchRoute(ADMIN_ROUTES, request.method, url.pathname);
    const body = request.method === 'GET' ? {} : await readContent(request, url.pathname, limits);
    const { ctx, daily } = await adminSpace(root, request, url.pathname);
    const scoped = !globalRoute(url.pathname);
    if (scoped) {
      await returnExpiredTasks(ctx);
      await pauseWhenUnattended(ctx);
    }
    const work = () => handler({ ctx, daily, auth, isAdmin, request, address: clientAddress?.(request), params, body, query: url.searchParams, origin: url.origin, readGlossary, readGuide, limits });
    if (request.method === 'GET' && scoped && !READ_AFRESH.test(url.pathname)) return await answerUnlessKnown(ctx, request, work);
    const answer = await work();
    return answer instanceof Response ? answer : json(answer);
  } catch (error) {
    return describeError(error);
  }
}
