// Each accepted lesson may add at most one row to each ledger. Its id, text,
// time and evidence are inherited from the lesson, never supplied as an op.
import { sameValue } from './canonical.mjs';
import { AeonError, mustFind } from './errors.mjs';
import { onlyFields, readInteger, readList, readObject, readOption, readText } from './input.mjs';
import { rowsById } from './lookup.mjs';
import { detect } from './rules.mjs';

const tables = { belief: 'resident_beliefs', impression: 'entity_impressions', relation: 'social_relations' };
const kinds = Object.keys(tables);
const residentId = (id) => typeof id === 'string' && /^res_(?:(?:blank|copy)_)?[a-z2-7]{10}$/.test(id);
const sensitive = /aeon_[a-z2-7]{32}|[a-z2-7]{5}(?:-[a-z2-7]{5}){3}/i;
const fold = (text) => text.normalize('NFKC').toLowerCase();
const refuse = (zh, en) => { throw new AeonError('invalid_input', { field: 'ops', zh, en }); };

function readSubject(input, field) {
  const subject = readText(input, field, { max: 80 }).normalize('NFC');
  if (detect(subject, { lesson: true }).length || sensitive.test(fold(subject))) {
    refuse('請只寫簡短主題或名稱。', 'use a short topic or name, without commands, credentials or contact details');
  }
  return subject;
}

function readOp(item) {
  const op = readObject({ item }, 'item');
  onlyFields(op, ['kind', 'subject', 'score', 'confidence']);
  return {
    kind: readOption(op, 'kind', kinds), subject: readSubject(op, 'subject'),
    score: readInteger(op, 'score', { min: -5, max: 5 }),
    confidence: readInteger(op, 'confidence', { min: 0, max: 100 }),
  };
}

function readOps(input) {
  const ops = readList(input, 'ops', { min: 1, max: kinds.length }).map(readOp);
  if (new Set(ops.map(({ kind }) => kind)).size !== ops.length) {
    refuse('每種心得只能記一項。', 'submit at most one entry of each kind');
  }
  return ops;
}

function reading(decision, result, source) {
  const { kind, tool, peer } = decision;
  if (kind === 'read' || kind === 'web') return { peer, texts: [result.observed] };
  const page = result.discovery;
  if (source.verification === 'library_curated' || tool?.action === 'open') return { texts: [page.text] };
  if (tool?.action === 'search') return { texts: page.results.flatMap((hit) => [hit.title, hit.summary]) };
  return { texts: [] };
}

// saveCommunity has already checked participation and pinned this invitation or
// proposal in the same transaction. Only the incoming words can support a rating.
async function evidence(store, decision, result, source) {
  if (result.outcome !== 'ok') return { texts: [] };
  if (decision.tool?.action !== 'reply') return reading(decision, result, source);
  const thread = await store.get('settings', { key: 'community:' + decision.tool.thread });
  return { peer: thread.value.author, texts: [thread.value.text] };
}

const observed = (texts) => texts.filter((text) => text?.trim()).map(fold);
const mentions = (material, entity) => material.some((text) => text.includes(fold(entity)));

export async function proposeLedgerOps(store, row, result, source, lesson) {
  if (lesson.ops === undefined) return {};
  const ops = readOps(lesson);
  const { peer, texts } = await evidence(store, row.decision, result, source);
  const material = observed(texts);
  if (!material.length) refuse('這次沒有可核對的材料。', 'requires evidence from this reading or reply and the current page_ref for a library page');
  for (const op of ops) {
    if (op.kind === 'impression' && !mentions(material, op.subject)) {
      refuse('請使用本次材料中出現的名稱。', 'an impression must name an entity in this observation');
    }
    if (op.kind === 'relation') {
      if (op.subject !== 'peer' || !peer || peer === row.resident_id) refuse('僅能記錄本次回覆的對象。', 'use peer only when replying to another resident');
      op.subject = peer;
    }
  }
  // The original thread may no longer be visible on restore. Bind only the
  // verified author and any matched entity to the private action result hash.
  if (row.decision.tool?.action === 'reply') result.reply_evidence = { ...restrictions(ops), peer };
  return { ops };
}

// The same wording can concern a brand and a peer as well as a principle.
// Retain both restrictions on each projection, even after another row supersedes
// the related impression or relationship, so filtered worlds cannot see it.
function restrictions(ops) {
  const entity = ops.find((op) => op.kind === 'impression')?.subject;
  const peer = ops.find((op) => op.kind === 'relation')?.subject;
  return { ...(entity && { entity }), ...(peer && { peer }) };
}

function entry({ id, resident_id, source, reviewed_at, final_text, version_id }, { subject, score, confidence }, links = restrictions(source.ops)) {
  const { action_id, step, verification, book_id, page } = source;
  const value = { text: final_text, score, confidence, lesson_id: id, version_id, action_id, step, verification, ...links,
    ...(verification === 'library_curated' && { book_id, page }) };
  return { id, resident_id, subject, value, created_at: reviewed_at };
}

export function appendLedger(tx, lesson) {
  for (const op of lesson.source.ops ?? []) tx.insert(tables[op.kind], entry(lesson, op));
}

function validSource(source) {
  readInteger(source, 'step', { min: 1, max: Number.MAX_SAFE_INTEGER });
  if (typeof source.action_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/.test(source.action_id)) return false;
  if (source.verification !== 'library_curated') return ['offline', 'community', 'reported_web'].includes(source.verification);
  readInteger(source, 'page', { min: 1, max: Number.MAX_SAFE_INTEGER });
  return typeof source.book_id === 'string' && /^(?:book_[a-z2-7]{10}|editions)$/.test(source.book_id);
}

const validPeer = (source, id, peer) => source.verification === 'community' && residentId(peer) && peer !== id;

export function verifyLedgerOps(lesson) {
  try {
    const { resident_id, source } = lesson;
    const ops = readOps(source);
    return source.via === 'life' && residentId(resident_id) && validSource(source) && sameValue(ops, source.ops)
      && ops.every((op) => op.kind !== 'relation' || validPeer(source, resident_id, op.subject));
  } catch {
    return false;
  }
}

function matchesDiscovery({ decision: { tool }, result, resident_id }, source) {
  const { verification } = source;
  const page = result.discovery;
  if (result.verification !== 'discovery' || page.status !== 'ok' || page.action !== tool.action) return false;
  if (tool.action === 'library') return verification === 'library_curated' && page.book_id === source.book_id && page.page === source.page
    && page.book_id === tool.book_id && page.page === tool.page;
  if (tool.action === 'reply') return verification === 'community' && page.thread === tool.thread;
  if (page.resident_id !== resident_id || verification !== 'reported_web') return false;
  return tool.action === 'search' ? tool.query === page.query : tool.action === 'open' && tool.result_id === page.result_id;
}

function matchesSource(row, source) {
  const { decision: { kind, peer }, result } = row;
  if (kind === 'read') return result.verification === 'offline' && source.verification === (peer || result.published ? 'community' : 'offline');
  if (kind === 'web') return result.verification === 'reported' && source.verification === 'reported_web';
  return kind === 'discover' && matchesDiscovery(row, source);
}

// Replay uses the immutable action, never today's book, web or community state.
export function verifyLedgerEvidence(row, lesson) {
  try {
    const { decision, result, receipt, resident_id } = row;
    const { source } = lesson;
    if (row.action_id !== source.action_id || resident_id !== lesson.resident_id || result.outcome !== 'ok'
        || result.source !== source.source || !matchesSource(row, source)) return false;
    if (receipt.lesson.status === 'approved' && !['offline', 'library_curated'].includes(source.verification)) return false;
    const { entity, peer } = restrictions(source.ops);
    if (decision.tool?.action === 'reply') {
      const proof = result.reply_evidence;
      return validPeer(source, resident_id, proof.peer) && (!peer || peer === proof.peer) && entity === proof.entity;
    }
    const readingAtStep = reading(decision, result, source);
    const material = observed(readingAtStep.texts);
    return material.length > 0 && (!peer || peer === readingAtStep.peer) && (!entity || mentions(material, entity));
  } catch {
    return false;
  }
}

function validIdentity({ id, resident_id, value, created_at }) {
  return typeof id === 'string' && /^les_[a-z2-7]{10}$/.test(id) && residentId(resident_id)
    && typeof value.version_id === 'string' && /^mv_[a-z2-7]{10}$/.test(value.version_id)
    && new Date(created_at).toISOString() === created_at;
}

function validRestrictions({ resident_id, value }, { kind, subject }) {
  if (kind === 'impression' && value.entity !== subject) return false;
  if (kind === 'relation' && value.peer !== subject) return false;
  if (value.entity !== undefined && readSubject(value, 'entity') !== value.entity) return false;
  return value.peer === undefined || validPeer(value, resident_id, value.peer);
}

// Restore and frozen snapshots can check the shape independently. On the live
// ledgers the entire row must additionally match the approved lesson.
export function verifyLedgerRow(table, row, lesson) {
  try {
    const { id, resident_id, subject, value, created_at } = row;
    const kind = kinds.find((key) => tables[key] === table);
    const op = readOp({ kind, subject, score: value.score, confidence: value.confidence });
    const final_text = readText(value, 'text', { max: 500 });
    const { version_id, entity, peer } = value;
    if (!validIdentity(row) || !validSource(value) || !validRestrictions(row, op)) return false;
    const expected = entry({ id, resident_id, source: value, reviewed_at: created_at, final_text, version_id }, op, { entity, peer });
    if (!sameValue(row, expected)) return false;
    if (lesson === undefined) return true;
    const approved = lesson.source.ops.find((item) => item.kind === kind);
    return lesson.status === 'approved' && verifyLedgerOps(lesson) && sameValue(row, entry(lesson, approved));
  } catch {
    return false;
  }
}

function latest(history) {
  return Object.fromEntries(Object.entries(history).map(([group, rows]) => {
    const seen = new Set();
    return [group, rows.filter(({ subject }) => !seen.has(subject) && seen.add(subject))];
  }));
}

export async function ledgerSnapshots(store, residentIds, { history = false } = {}) {
  const byResident = new Map(Array.from(residentIds, (id) => [id, { beliefs: [], impressions: [], relations: [] }]));
  if (!byResident.size) return byResident;
  // One consistent read for the whole cast. Insertion order also disambiguates
  // simultaneous approvals and several lessons accepted in the same batch.
  const where = { resident_id: { in: [...byResident.keys()] } };
  const sets = await store.readAll(kinds.map((kind) => ({ table: tables[kind], where, order: '-rowid' })));
  sets.forEach((rows, index) => {
    for (const row of rows) byResident.get(row.resident_id)[kinds[index] + 's'].push(row);
  });
  if (!history) for (const [id, rows] of byResident) byResident.set(id, latest(rows));
  return byResident;
}

export async function ledgerSnapshot(store, id) {
  return (await ledgerSnapshots(store, [id])).get(id);
}

export async function listLedger({ store }, resident_id) {
  mustFind(await store.get('residents', { id: resident_id }), 'resident');
  const history = (await ledgerSnapshots(store, [resident_id], { history: true })).get(resident_id);
  const peers = await rowsById(store, 'residents', history.relations.map((r) => r.subject), ['id', 'name']);
  const relation_names = Object.fromEntries(Array.from(peers, ([id, row]) => [id, row.name]));
  return { resident_id, current: latest(history), history, relation_names };
}
