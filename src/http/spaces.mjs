import { controlExploration, createExploration, listExplorations, renewExploration, sessionFor } from '../core/exploration.mjs';
import { instructionsFor } from '../core/exploration-instructions.mjs';
import { explorationReport } from '../core/exploration-report.mjs';
import { AeonError, mustFind } from '../core/errors.mjs';
import { nameResidents } from '../core/resident-lists.mjs';
import { populateSpace, spaceKinds } from '../core/space-people.mjs';
import { editSpace, forSpace, listSpaces, newSpace } from '../core/spaces.mjs';

const header = 'x-aeon-space';
const selection = (request) => request.headers.get(header) ?? 'daily';

async function detail({ ctx, params: [id] }) {
  const session = mustFind(await sessionFor(ctx, id), 'key');
  session.instructions = await instructionsFor(ctx.store, session);
  return { session, report: await explorationReport(ctx, session) };
}

const control = (action) => async ({ ctx, params: [id] }) => ({ session: await controlExploration(ctx, id, action) });

export const SPACE_ROUTES = [
  ['GET', '/api/explorations', ({ ctx }) => listExplorations(ctx)],
  ['POST', '/api/explorations', ({ ctx, body }) => createExploration(ctx, body)],
  ['GET', '/api/explorations/:id', detail],
  ['POST', '/api/explorations/:id/renew', ({ ctx, params: [id] }) => renewExploration(ctx, id)],
  ['POST', '/api/explorations/:id/wrap', control('wrap')],
  ['POST', '/api/explorations/:id/stop', control('stop')],
  ['GET', '/api/spaces', ({ ctx, request }) => listSpaces(ctx, selection(request))],
  ['POST', '/api/spaces', ({ ctx, body }) => newSpace(ctx, body)],
  ['PATCH', '/api/spaces/:id', ({ ctx, params: [id], body }) => editSpace(ctx, id, body)],
  ['GET', '/api/space-people', ({ ctx }) => spaceKinds(ctx)],
  ['GET', '/api/space-people/daily', ({ daily }) => nameResidents(daily)],
  ['POST', '/api/space-people', ({ ctx, daily, body }) => populateSpace(ctx, daily, body)],
];

export const globalRoute = (path) => /^\/api\/(?:admin\/|spaces(?:\/|$))/.test(path);

export async function adminSpace(root, request, path) {
  if (globalRoute(path)) return { ctx: root };
  const rows = await root.store.spaces();
  // An old tab opened before the migration cannot silently send a write to the new daily population.
  if (request.method !== 'GET' && !request.headers.has(header) && rows.some((row) => row.id === 'legacy')) {
    throw new AeonError('space_unavailable');
  }
  const ctx = forSpace(root, rows, selection(request));
  if (ctx.research && /^\/api\/(?:explorations|library)(?:\/|$)/.test(path)) throw new AeonError('daily_only');
  if (ctx.research && request.method !== 'GET' && /\/life(?:\/|$)/.test(path)) throw new AeonError('daily_only');
  if (!path.startsWith('/api/space-people')) return { ctx };
  if (!ctx.research) throw new AeonError('research_only');
  return { ctx, daily: forSpace(root, rows, 'daily') };
}
