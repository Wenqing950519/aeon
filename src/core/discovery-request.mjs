// Network I/O never runs in a retriable transaction. Only the caller that
// acquired the durable dispatch record may send this request, including after
// interruption, simultaneous retries and acknowledgement loss.
import { findBooks } from './bibliography.mjs';
import { backOff } from './retrieval-limits.mjs';
import { cachedPage, evidenceKey } from './discovery.mjs';
import { AeonError } from './errors.mjs';
import { countSearch, dispatchWindow } from './exploration.mjs';
import { actionWhere, actorOf, heldLife } from './life-access.mjs';
import { publicArticle, publicSearch, SEARCH_ATTRIBUTION } from './public-search.mjs';
import { readWeb, searchWeb } from './web-search.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

function audit(tx, key, row, kind, value) {
  const { action, status, cache, fetched_at, result_id, title, date, url, query, language, summary, results } = value;
  tx.event(AEON_LOG, { actor: actorOf(key), kind, data: {
    resident_id: row.resident_id, step_id: row.id, action_id: row.action_id, action, status, cache, fetched_at, result_id, title, date, url,
    query, language, summary, results, search_scope: value.search_scope, resource_id: value.resource_id,
  } });
}

async function claim(tx, key, input) {
  const { life } = await heldLife(tx, key, input, 'dispatch');
  const row = await tx.store.get('life_actions', actionWhere(life, input.action_id));
  const { deadline, exploration } = await dispatchWindow(tx, key, life, row);
  const where = { key: evidenceKey(row) };
  const prior = await tx.store.get('settings', where);
  if (prior) return { prior: prior.value };
  const cached = await cachedPage(tx.store, row, tx.now);
  const { action, language, query, result_id, search_scope = 'wiki', resource_id } = row.decision.tool;
  const value = {
    resident_id: life.resident_id, key_id: key.id, action, language, search_scope, ...(resource_id && { resource_id }), status: 'pending', summary: '等待來源回應',
    cache: Boolean(cached), requested_at: tx.at, ...(query ? { query } : { result_id }),
  };
  const record = { ...where, value };
  tx.require('settings', where, 0);
  tx.insert('settings', record);
  countSearch(tx, exploration, value);
  audit(tx, key, row, 'discovery_started', value);
  return { row, record, deadline, cached };
}

async function lookUp({ search_scope, resource_id, query, domain }, options) {
  if (search_scope !== 'web') return publicSearch(query, options);
  if (resource_id === 'crossref') return findBooks(query, options);
  const bibliography = resource_id === 'z-library';
  const hits = await searchWeb(query, { ...options, domain, bibliography });
  return bibliography ? hits.map((item) => ({ ...item, kind: 'bibliography' })) : hits;
}

async function retrieve(ctx, { row, record, deadline, cached }) {
  const { action, language, page, search_scope } = row.decision.tool;
  const timeout = Math.min(6500, deadline - ctx.now());
  if (timeout <= 0) throw new AeonError('exploration_wrapping');
  const options = { language, timeout, fetcher: ctx.fetcher };
  const web = search_scope === 'web';
  const value = { ...record.value, status: 'ok', ...(!web && { attribution: SEARCH_ATTRIBUTION }) };
  try {
    if (action === 'search') {
      const hits = await lookUp(row.decision.tool, options);
      const results = hits.map((hit, i) => ({ ...hit, language, result_id: row.id + '.' + i }));
      const kind = ['crossref', 'z-library'].includes(row.decision.tool.resource_id) ? '書目線索，不含原文' : '摘要，尚未讀取正文';
      return { ...value, results, fetched_at: isoTime(ctx.now()), summary: `找到 ${hits.length} 筆${kind}` };
    }
    const { id, title, url, text, date } = cached ?? await (web ? readWeb({ url: page }, options) : publicArticle(page, options));
    return { ...value, id, title, url, text, date, fetched_at: cached?.fetched_at ?? isoTime(ctx.now()),
      summary: cached ? '已讀取先前保存的正文節錄' : '已讀取正文節錄' };
  } catch (error) {
    if (error.code !== 'search_unavailable') throw error;
    if (error.details.reason === 'rate_limited') {
      return { ...record.value, status: 'failed', reason: 'rate_limited', summary: '檢索服務暫時限制次數，保留待查問題，請先做離線活動。' };
    }
    return { ...record.value, status: 'failed', summary: '來源沒有回應或內容無法核對，保留待查問題' };
  }
}

export async function dispatchDiscovery(ctx, key, prepared) {
  const request = await transact(ctx, (tx) => claim(tx, key, prepared));
  if (request.prior) return request.prior;
  const { row, record } = request;
  const value = await retrieve(ctx, request);
  return transact(ctx, async (tx) => {
    const { life, exploration } = await heldLife(tx, key, prepared);
    if (life.pending_id !== row.action_id || !exploration || life.generation !== row.generation) throw new AeonError('life_stale');
    tx.require('lives', { resident_id: life.resident_id, stamp: life.stamp });
    if (value.reason === 'rate_limited') await backOff(tx, row.decision.tool);
    tx.update('settings', record, { value });
    countSearch(tx, exploration, value);
    audit(tx, key, row, 'discovery_finished', value);
    return value;
  });
}
