// Network I/O never runs in a retriable transaction. Only the caller that
// acquired the durable dispatch record may send this request, including after
// interruption, simultaneous retries and acknowledgement loss.
import { cachedPage, evidenceKey } from './discovery.mjs';
import { AeonError } from './errors.mjs';
import { countSearch, dispatchWindow } from './exploration.mjs';
import { actionWhere, actorOf, heldLife } from './life-access.mjs';
import { publicArticle, publicSearch, SEARCH_ATTRIBUTION } from './public-search.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';

function audit(tx, key, row, kind, value) {
  const { action, status, cache, fetched_at, result_id, title, date, url, query, language, summary, results } = value;
  tx.event(AEON_LOG, { actor: actorOf(key), kind, data: {
    resident_id: row.resident_id, step_id: row.id, action_id: row.action_id, action, status, cache, fetched_at, result_id, title, date, url,
    query, language, summary, results,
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
  const { action, language, query, result_id } = row.decision.tool;
  const value = {
    resident_id: life.resident_id, key_id: key.id, action, language, status: 'pending', summary: '等待來源回應',
    cache: Boolean(cached), requested_at: tx.at, ...(query ? { query } : { result_id }),
  };
  const record = { ...where, value };
  tx.require('settings', where, 0);
  tx.insert('settings', record);
  countSearch(tx, exploration, value);
  audit(tx, key, row, 'discovery_started', value);
  return { row, record, deadline, cached };
}

async function retrieve(ctx, { row, record, deadline, cached }) {
  const { action, query, language, page } = row.decision.tool;
  const timeout = Math.min(6500, deadline - ctx.now());
  if (timeout <= 0) throw new AeonError('exploration_wrapping');
  const options = { language, timeout, fetcher: ctx.fetcher };
  const value = { ...record.value, status: 'ok', attribution: SEARCH_ATTRIBUTION };
  try {
    if (action === 'search') {
      const hits = await publicSearch(query, options);
      const results = hits.map((hit, i) => ({ ...hit, language, result_id: row.id + '.' + i }));
      return { ...value, results, fetched_at: isoTime(ctx.now()), summary: `找到 ${hits.length} 筆摘要，尚未讀取正文` };
    }
    const { id, title, url, text, date } = cached ?? await publicArticle(page, options);
    return { ...value, id, title, url, text, date, fetched_at: cached?.fetched_at ?? isoTime(ctx.now()),
      summary: cached ? '已讀取先前保存的正文節錄' : '已讀取正文節錄' };
  } catch (error) {
    if (error.code !== 'search_unavailable') throw error;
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
    tx.update('settings', record, { value });
    countSearch(tx, exploration, value);
    audit(tx, key, row, 'discovery_finished', value);
    return value;
  });
}
