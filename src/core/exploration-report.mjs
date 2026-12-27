// Only the admin report uses these projections. The reservation event owns a step even
// when its mutable attempt fields and eventual receipt belong to a later connection.
import { titleOf } from './district.mjs';
import { instructionsFor } from './exploration-instructions.mjs';
import { catalogue } from './local-material.mjs';
import { cut, rowsById } from './lookup.mjs';
import { AEON_LOG, isoTime } from './tx.mjs';

const PAGE = 1024;
const STEPS_AT_ONCE = 512;
const PER_PERSON = 10;
const TOTAL_DETAILS = 600;
const RECHECKS = 6;
const EARLIER_STEPS = 80;
const ACTIVITY = ['life_taken', 'life_prepared', 'life_rechecked', 'life_committed', 'discovery_started', 'discovery_finished'];
const REVIEWS = ['lesson_approved', 'lesson_rejected'];
const OUTCOMES = { confirmed: 0, pending: 0, failed: 0, unverified: 0 };
const LESSONS = { approved: 0, pending: 0, rejected: 0 };
const NETWORK = new Set(['search', 'open']);
const SOCIAL = new Set(['invite', 'reply', 'withdraw', 'propose', 'fulfill', 'publish']);
const COVERAGE = { open: 'body', search: 'summary', index: 'index', library: 'local', compute: 'local', note: 'local' };
const TOPICS = new Map(catalogue.map(({ id, title, date }) => [id, { id, title, date }]));

const text = (value, length = 240) => cut((value ?? '').replace(/\b(?:aeon_[a-z2-7]{32}|[a-z2-7]{5}(?:-[a-z2-7]{5}){3})\b/gi, '…'), length);

async function* events(store, session, where) {
  if (!session.started_at) return;
  const { started_at, at, cutoff_seq } = session;
  const bounds = { world_id: AEON_LOG, at: { gte: started_at, lte: at }, ...where };
  let after = 0;
  while (true) {
    const page = await store.list('events', {
      where: { ...bounds, seq: { gt: after, ...(cutoff_seq != null && { lte: cutoff_seq }) } },
      columns: ['seq', 'kind', 'at', 'data'], order: 'seq', limit: PAGE,
    });
    for (const event of page) yield event;
    if (page.length < PAGE) return;
    after = page.at(-1).seq;
  }
}

function addEvent(person, event) {
  if (event.kind === 'discovery_started' || event.kind === 'discovery_finished') {
    const id = event.data.step_id;
    const run = person.tools.get(id) ?? {};
    person.tools.set(id, { ...run, [event.kind]: event });
  } else if (event.kind === 'life_taken') {
    person.claim = event;
    for (const capability of event.data.capabilities ?? []) person.capabilities.add(capability);
  } else if (event.kind === 'life_prepared') person.prepares.set(event.data.action_id, event);
  else if (event.kind === 'life_committed') person.commits.set(event.data.action_id, event);
  else person.attempts.set(event.data.action_id, event);
}

function freshPeople(ids, initial) {
  return new Map(ids.map((id) => [id, {
    initial: initial.get(id), claim: null, capabilities: new Set(), prepares: new Map(), commits: new Map(), attempts: new Map(), tools: new Map(),
    actions: [], rechecks: [], repeats: new Map(), question: '', web_question: '', goal: '', rest: null, counts: { ...OUTCOMES },
  }]));
}

function resultAt(row, commit, session) {
  if (commit && row.author === session.id && row.committed_at === commit.at && row.result?.outcome === commit.data.outcome) return row.result;
  return null;
}

function outcomeOf(result) {
  if (!result) return 'pending';
  if (result.discovery?.status === 'unknown') return 'unverified';
  if (result.outcome === 'unavailable' || result.discovery?.status === 'failed') return 'failed';
  if (result.outcome !== 'ok' || result.verification === 'reported') return 'unverified';
  return 'confirmed';
}

function choices(decision) {
  const { notices = [], kind, source, origin } = decision;
  const local = notices.find(({ available }) => available.includes(source));
  const kinds = ['read', 'reflect', 'rest'];
  if (origin?.capabilities?.includes('web')) kinds.push('web');
  if (decision.exposure?.tools?.length) kinds.push('discover');
  const sources = kind === 'read' ? (local?.available ?? [source]).slice(0, 6) : [];
  return { kinds, sources };
}

function lessonOf(result, receipt) {
  const lesson = result ? receipt?.lesson : null;
  return lesson ? { ...lesson, text: null, memory_text: null } : null;
}

function resultEvidence(result, receipt) {
  return {
    summary: text(result?.observed), fetched_at: result?.fetched_at ?? null,
    raw_outcome: result?.outcome ?? null, verification: result?.verification ?? null,
    lesson: lessonOf(result, receipt), published: Boolean(result?.published),
  };
}

function publicSource({ id, result_id, kind, title, url, date }) {
  const address = URL.canParse(url ?? '') ? new URL(url) : null;
  const publicUrl = address?.protocol === 'https:' && !address.username && !address.password ? text(url, 500) : null;
  return { result_id: result_id ?? id ?? null, title: text(title, 160), url: publicUrl, date: date ?? null, ...(kind && { kind }) };
}

function toolLinks(evidence, tool) {
  const { work, work_id, thread, thread_status = null, approval = null } = evidence ?? {};
  const { work: chosenWork, title: chosenTitle, thread: chosenThread, to = null, answer = null, result_id = null } = tool ?? {};
  const workId = typeof work === 'string' ? work : work?.id;
  return {
    work_id: work_id ?? workId ?? chosenWork ?? null, title: text(work?.title ?? chosenTitle, 160) || null,
    thread: thread ?? chosenThread ?? null, thread_status, to, answer, approval, result_id,
  };
}

function publicMatches(evidence) {
  const hits = evidence?.results ?? evidence?.hits ?? [];
  return hits.filter(({ kind }) => kind !== 'private').slice(0, 6).map((hit) => ({ ...publicSource(hit), summary: text(hit.summary) }));
}

function requestOf(evidence, tool) {
  const { query, language, fetched_at = null, cache = null, matched = null } = evidence ?? {};
  return { query: text(query ?? tool?.query) || null, language: text(language ?? tool?.language, 40) || null, fetched_at, cache, matched };
}

function numericOutput(evidence) {
  if (evidence?.status !== 'ok') return {};
  const { output } = evidence;
  if (Number.isFinite(output)) return { output };
  if (Array.isArray(output) && output.every(Number.isFinite)) {
    return { output: output.slice(0, 12), output_omitted: Math.max(0, output.length - 12) };
  }
  const fields = ['count', 'sum', 'mean', 'min', 'max'];
  const numbers = fields.filter((key) => Number.isFinite(output?.[key]));
  return numbers.length ? { output: Object.fromEntries(numbers.map((key) => [key, output[key]])) } : {};
}

function toolEvidence(action, evidence, tool, attempted) {
  if (!action) return null;
  const status = evidence?.status ?? 'pending';
  const coverage = status === 'ok' ? COVERAGE[action] ?? (SOCIAL.has(action) ? 'local' : null) : null;
  return {
    action, status, attempted, coverage, summary: text(evidence?.summary),
    results: publicMatches(evidence), source: action === 'open' && status === 'ok' ? publicSource(evidence) : null,
    ...requestOf(evidence, tool), ...toolLinks(evidence, tool),
    ...(action === 'library' && { book_id: tool.book_id, page: tool.page, pages: evidence?.pages, title: text(evidence?.title, 80) }),
    ...(tool?.resource_id && { resource_id: tool.resource_id }),
    ...(action === 'compute' && numericOutput(evidence)),
  };
}

function finishedEvidence(run) {
  const finished = run?.discovery_finished?.data;
  return finished?.discovery ?? finished ?? null;
}

function savedTool(person, row, result, staging) {
  const { tool } = row.decision;
  const run = person.tools.get(row.id);
  const finished = finishedEvidence(run);
  const evidence = result?.discovery ?? (finished ? { ...staging, ...finished } : staging);
  const report = toolEvidence(tool?.action, evidence, tool, Boolean(run || evidence));
  return run ? { ...report, started_seq: run.discovery_started?.seq ?? null, evidence_seq: run.discovery_finished?.seq ?? null } : report;
}

function exposureOf(exposure) {
  if (!exposure) return null;
  const fields = ['tools', 'topics', 'works', 'threads', 'results', 'people'];
  if (exposure.books) fields.push('books');
  return Object.fromEntries(fields.map((field) => [field, (exposure[field] ?? []).slice(0, 16).map((value) => text(value, 120))]));
}

function selectionOf({ directed, reply_to, tool }) {
  if (directed) return 'requested';
  if (reply_to || tool?.action === 'reply') return 'reply';
  return 'resident';
}

function noteOf(row, result) {
  const saved = result?.discovery;
  if (saved?.action !== 'note' || saved.status !== 'ok' || saved.work_id !== row.id) return null;
  const work = saved.work ?? row.decision.tool;
  if (!work?.text?.trim()) return null;
  return { id: row.id, title: text(work.title, 120), text: text(work.text, 360) };
}

function actionOf(person, prepared, row, session, staging) {
  const { decision } = row;
  const commit = person.commits.get(row.action_id);
  const result = resultAt(row, commit, session);
  const proof = result ? commit : prepared;
  const environment = result?.environment ?? decision.origin ?? {};
  const exposure = exposureOf(decision.exposure);
  return {
    id: row.id, action_id: text(row.action_id, 80), at: proof.at, prepared_at: prepared.at, seq: proof.seq, prepared_seq: prepared.seq,
    step: (row.seq + 1) / 2, kind: decision.kind, source: text(result?.source ?? decision.source, 500) || null,
    title: titleOf(decision.source),
    intent: text(decision.intent), reason: text(decision.reason), directed: Boolean(decision.directed), offered: choices(decision),
    exposure, topics: (exposure?.topics ?? []).map((id) => TOPICS.get(id)).filter(Boolean),
    selection: selectionOf(decision), discovery: savedTool(person, row, result, staging), note: noteOf(row, result),
    model: text(environment.model, 80) || null, client: text(environment.client, 80) || null,
    outcome: outcomeOf(result), reply_to: row.reply_to ?? null, ...resultEvidence(result, row.receipt), ...progressOf(result, decision),
  };
}

function progressOf(result, decision) {
  const changes = {};
  for (const field of ['open_question', 'web_question']) {
    if (result?.[field] !== undefined && result[field] !== decision[field]) changes[field] = text(result[field]);
  }
  if (result && result.outcome !== 'ok' && decision.kind === 'web' && !decision.web_question) changes.web_question = text(decision.intent);
  if (result?.goal) {
    changes.goal_action = result.goal.action;
    changes.goal = result.goal.action === 'set' ? text(result.goal.text) : '';
  }
  return changes;
}

function observe(person, action, decision) {
  person.counts[action.outcome] += 1;
  if (action.open_question !== undefined) person.question = action.open_question;
  if (action.web_question !== undefined) person.web_question = action.web_question;
  if (action.goal !== undefined) person.goal = action.goal;
  if (action.outcome === 'confirmed' && action.kind === 'rest') {
    person.rest = { at: isoTime(Date.parse(action.at) + decision.minutes * 60_000), seq: action.seq };
  }
  const subject = repeatOf(decision, action, action.discovery);
  if (subject) {
    const before = person.repeats.get(subject.key);
    person.repeats.set(subject.key, { ...subject, seq: action.seq, count: (before?.count ?? 0) + 1 });
  }
  person.actions.push(action);
}

function repeatOf(decision, completed, discovery) {
  if (selectionOf(decision) !== 'resident' || completed.outcome !== 'confirmed') return null;
  const kind = discovery?.action ?? decision.kind;
  const source = kind === 'open' ? discovery.source?.url : completed.source;
  const query = ['search', 'index'].includes(kind) ? discovery?.query : null;
  const title = kind === 'open' ? discovery.source?.title : completed.title;
  const compared = query ?? (['read', 'open'].includes(kind) ? source : null);
  return compared ? { kind, source: source ?? null, query, title: title ?? null, key: `${kind}:${compared.trim().normalize('NFC')}` } : null;
}

async function readEarlier(store, people, session) {
  const candidates = [...people].filter(([, person]) => person.repeats.size);
  for (let start = 0; start < candidates.length; start += 16) {
    const page = candidates.slice(start, start + 16);
    const lists = await store.readAll(page.map(([id, person]) => ({
      table: 'life_actions', where: { resident_id: id, seq: { lte: person.actions[0].step * 2 - 2 }, committed_at: { lte: person.actions[0].prepared_at } },
      columns: ['id', 'seq', 'prepared_at', 'committed_at', 'decision', 'result'], order: '-seq', limit: EARLIER_STEPS,
    })));
    for (const [index, [, person]] of page.entries()) {
      for (const row of lists[index]) rememberEarlier(person, row, session);
    }
  }
}

function rememberEarlier(person, { id, seq, prepared_at, committed_at, decision, result }, session) {
  const session_id = decision.origin?.exploration ?? null;
  if (session_id === session.id) return;
  const source = text(result?.source ?? decision.source, 500) || null;
  const evidence = toolEvidence(decision.tool?.action, result?.discovery, decision.tool, Boolean(result?.discovery));
  const known = repeatOf(decision, { source, outcome: outcomeOf(result) }, evidence);
  if (!known || !person.repeats.has(known.key)) return;
  const entry = person.repeats.get(known.key);
  entry.count += 1;
  entry.earlier_count = (entry.earlier_count ?? 0) + 1;
  entry.earlier = { id, step: (seq + 1) / 2, at: committed_at ?? prepared_at, session_id };
}

const temporaryKey = ({ resident_id, id }) => `discovery:${resident_id}:${id}`;

function sameAttempt(value, proof) {
  return !proof || (proof.action === value.action && proof.status === value.status && proof.fetched_at === value.fetched_at);
}

async function stagedTools(store, rows, people, session) {
  const waiting = new Map();
  for (const row of rows.values()) {
    if (!NETWORK.has(row.decision.tool?.action)) continue;
    const person = people.get(row.resident_id);
    if (person.commits.has(row.action_id)) continue;
    const proof = finishedEvidence(person.tools.get(row.id));
    // A provider response saved after settlement may have the same timestamp.
    // Read the staging row after settlement only with the matching audit event.
    if ((proof || session.cutoff_seq == null) && (!proof?.summary || (proof.action === 'search' && proof.status === 'ok' && !proof.results))) {
      waiting.set(temporaryKey(row), proof);
    }
  }
  if (!waiting.size) return new Map();
  const saved = await store.list('settings', { where: { key: { in: [...waiting.keys()] } } });
  return new Map(saved.filter(({ key, value }) => value?.key_id === session.id && sameAttempt(value, waiting.get(key)) &&
    (!value.fetched_at || value.fetched_at <= session.at)).map(({ key, value }) => [key, value]));
}

async function readActions(store, people, session) {
  const prepared = [...people.values()].flatMap((person) => [...person.prepares.values()]);
  for (let start = 0; start < prepared.length; start += STEPS_AT_ONCE) {
    const page = prepared.slice(start, start + STEPS_AT_ONCE);
    const rows = await rowsById(store, 'life_actions', page.map(({ data }) => data.step_id), [
      'id', 'action_id', 'seq', 'resident_id', 'decision', 'result', 'author', 'committed_at', 'receipt', 'reply_to',
    ]);
    const staged = await stagedTools(store, rows, people, session);
    for (const event of page) {
      const { data } = event;
      const row = rows.get(data.step_id);
      if (row?.resident_id !== data.resident_id || row.action_id !== data.action_id) continue;
      const person = people.get(data.resident_id);
      observe(person, actionOf(person, event, row, session, staged.get(temporaryKey(row))), row.decision);
    }
  }
}

async function readRechecks(store, people, session) {
  const groups = [];
  for (const [id, person] of people) {
    const entries = new Map([...person.attempts, ...person.commits]);
    const own = [...entries.values()].filter(({ data }) => !person.prepares.has(data.action_id)).sort((a, b) => b.seq - a.seq);
    person.rechecks_omitted = Math.max(0, own.length - RECHECKS);
    if (own.length) groups.push({ id, person, proofs: own.slice(0, RECHECKS) });
  }
  for (let start = 0; start < groups.length; start += 25) {
    const page = groups.slice(start, start + 25);
    const lists = await store.readAll(page.map(({ id, proofs }) => ({
      table: 'life_actions', where: { resident_id: id, action_id: { in: proofs.map(({ data }) => data.action_id) } },
      columns: ['id', 'action_id', 'seq', 'author', 'decision', 'committed_at', 'result', 'receipt'],
    })));
    page.forEach(({ person, proofs }, index) => {
      const rows = new Map(lists[index].map((row) => [row.action_id, row]));
      person.rechecks = proofs.map(({ kind, at, seq, data: { action_id } }) => {
        const row = rows.get(action_id);
        const result = kind === 'life_committed' && row && resultAt(row, person.commits.get(action_id), session);
        const check_seq = person.attempts.get(action_id)?.seq ?? null;
        return { action_id: text(action_id, 80), at, seq, check_seq, outcome: outcomeOf(result), from: row?.decision.origin?.exploration ?? null,
          step: row ? (row.seq + 1) / 2 : null, lesson: lessonOf(result, row?.receipt) };
      });
    });
  }
}

async function lessonReviews(store, people, session) {
  const authors = [];
  const owners = new Map();
  for (const [id, person] of people) {
    const own = [...person.actions, ...person.rechecks].filter(({ lesson }) => lesson);
    if (own.length) authors.push(id);
    for (const { lesson } of own) owners.set(lesson.id, id);
  }
  const reviews = new Map();
  if (owners.size) {
    const where = { about: { in: authors }, kind: { in: REVIEWS } };
    for await (const event of events(store, session, where)) {
      const { kind, seq, at, data: { lesson_id, resident_id, memory_version } } = event;
      if (owners.get(lesson_id) !== resident_id) continue;
      reviews.set(lesson_id, { status: kind === 'lesson_approved' ? 'approved' : 'rejected',
        review_seq: seq, reviewed_at: at, version_id: memory_version ?? null });
    }
  }
  return reviews;
}

async function showLessonText(store, people) {
  const shown = people.flatMap(({ id, actions, rechecks }) => [...actions, ...rechecks].filter(({ lesson }) => lesson).map((action) => ({ id, action })));
  const lessons = await rowsById(store, 'lessons', shown.map(({ action }) => action.lesson.id), ['id', 'resident_id', 'source', 'text', 'version_id', 'final_text']);
  for (const { id, action } of shown) {
    const row = lessons.get(action.lesson.id);
    if (row?.resident_id !== id || row.source?.via !== 'life' || row.source.step !== action.step) continue;
    const lesson = action.lesson;
    // The original words are immutable. The latest approval text is safe only
    // when the approval that wrote it is in this report's activity window.
    const written = lesson.status === 'approved' && lesson.version_id && row.version_id === lesson.version_id;
    lesson.text = text(row.text, 360);
    lesson.memory_text = written ? text(row.final_text, 360) : null;
  }
}

function wakeTime(person) {
  if (person.rest && person.rest.seq > (person.claim?.seq ?? 0)) return person.rest.at;
  return person.claim ? null : person.initial?.wake_at ?? null;
}

function stateOf(person, session, wake_at) {
  const tookAction = person.actions.length || person.rechecks.length;
  if (wake_at > session.at) return 'resting';
  if (tookAction) return 'participated';
  if (person.claim) return 'claimed';
  if (person.initial && !session.grant) {
    if (!person.initial.enabled) return 'disabled';
    if (person.initial.status === 'budget_end') return 'budget_end';
  }
  return 'not_reached';
}

const priority = { pending: 4, failed: 2, unverified: 2, confirmed: 0 };

function highlightedActions(actions, limit) {
  // Keep one of each kind even when a long visit produces many more of the other.
  const latestLesson = actions.findLast((item) => item.lesson);
  const latestNote = actions.findLast((item) => item.note);
  const weight = (item) => item === latestLesson || item === latestNote ? 5
    : Math.max(priority[item.outcome], item.lesson || item.note ? 3 : 0);
  return actions.toSorted((a, b) => weight(b) - weight(a) || b.seq - a.seq)
    .slice(0, limit).sort((a, b) => a.prepared_seq - b.prepared_seq);
}

function residentOutcomes({ actions, rechecks }, reviews) {
  const outcomes = { readings: 0, notes: 0, lessons: { ...LESSONS } };
  for (const action of actions) {
    if (action.outcome === 'confirmed' && (action.kind === 'read' || ['library', 'open'].includes(action.discovery?.action))) outcomes.readings += 1;
    if (action.note) outcomes.notes += 1;
  }
  for (const { lesson } of [...actions, ...rechecks]) {
    if (!lesson) continue;
    Object.assign(lesson, reviews.get(lesson.id));
    outcomes.lessons[lesson.status] += 1;
  }
  return outcomes;
}

function capabilitiesOf(session) {
  const fixed = session.fixed ?? session.web_limit > 0;
  const permissions = { offline: true, fixed, search: session.search, compute: session.compute, social: session.social };
  return Object.fromEntries(Object.entries(permissions).map(([kind, allowed]) => [kind, { allowed: Boolean(allowed), connected: false, used: 0 }]));
}

const NO_USAGE = {
  index_queries: 0, fixed_page_requests: 0, searches: 0, page_requests: 0, pages_read: 0,
  cache_hits: 0, web_failures: 0, web_pending: 0, computations: 0, social_actions: 0,
};

function webUsage({ usage, capabilities }, discovery, waiting) {
  const { action, attempted, status, cache } = discovery;
  if (action === 'search' && attempted) usage.searches += 1;
  if (action === 'open' && attempted) usage.page_requests += 1;
  if (action === 'open' && status === 'ok' && discovery.source?.url) usage.pages_read += 1;
  if (status === 'ok' && cache) usage.cache_hits += 1;
  if (status === 'failed') usage.web_failures += 1;
  if (waiting || status === 'unknown') usage.web_pending += 1;
  capabilities.search.used += Number(attempted);
  if (status === 'ok' && cache !== true) capabilities.search.connected = true;
}

function addUsage(report, { kind, discovery, outcome, raw_outcome }) {
  const { usage, capabilities } = report;
  const completed = outcome !== 'pending';
  const action = discovery?.action;
  if (kind === 'web') {
    usage.fixed_page_requests += 1;
    capabilities.fixed.used += 1;
    if (!completed || raw_outcome === 'unknown') usage.web_pending += 1;
    if (outcome === 'failed') usage.web_failures += 1;
  } else if (NETWORK.has(action)) webUsage(report, discovery, !completed);
  else if (action === 'compute') {
    usage.computations += Number(discovery.attempted);
    capabilities.compute.used += Number(discovery.attempted);
    if (discovery.status === 'ok') capabilities.compute.connected = true;
  } else if (SOCIAL.has(action)) {
    usage.social_actions += Number(discovery.attempted);
    capabilities.social.used += Number(discovery.attempted);
    if (discovery.status === 'ok') capabilities.social.connected = true;
  } else {
    if (action === 'index') usage.index_queries += Number(discovery.attempted);
    capabilities.offline.used += Number(completed);
    if (completed) capabilities.offline.connected = true;
  }
}

function usageOfPerson(report, person) {
  const { capabilities } = report;
  if (person.capabilities.has('offline')) capabilities.offline.connected = true;
  if (person.capabilities.has('web')) capabilities.fixed.connected = true;
  for (const action of person.actions) addUsage(report, action);
  const steps = new Set(person.actions.map(({ id }) => id));
  // A new scene may carry out a previously reserved lookup. The request belongs to
  // the scene that started it, while the step stays in its original scene report.
  for (const [id, run] of person.tools) {
    if (steps.has(id)) continue;
    const started = run.discovery_started?.data;
    const evidence = finishedEvidence(run);
    const action = started?.action ?? evidence?.action;
    if (NETWORK.has(action)) webUsage(report, toolEvidence(action, evidence, null, Boolean(started)), !evidence);
  }
}

function summary(people, names, reviews, session) {
  const report = { ...OUTCOMES, review: 0, claimed: 0, participated: 0, model_usage: null, omitted: 0, people: [],
    usage: { ...NO_USAGE }, capabilities: capabilitiesOf(session), reading_hint: text(session.reading_hint) };
  const participantCount = [...people.values()].filter(({ actions }) => actions.length > 0).length;
  const limit = Math.min(PER_PERSON, Math.floor(TOTAL_DETAILS / Math.max(1, participantCount)));
  for (const [id, person] of people) {
    const { actions, claim, counts, initial, question, web_question, goal, rechecks, rechecks_omitted, repeats } = person;
    usageOfPerson(report, person);
    for (const [category, count] of Object.entries(counts)) report[category] += count;
    report.claimed += Number(Boolean(claim));
    report.participated += Number(actions.length > 0 || rechecks.length > 0);
    const outcomes = residentOutcomes(person, reviews);
    report.review += outcomes.lessons.pending;
    const omitted = Math.max(0, actions.length - limit);
    report.omitted += omitted;
    const details = highlightedActions(actions, limit);
    const revisits = [...repeats.values()].filter(({ count }) => count > 1).sort((a, b) => b.count - a.count || b.seq - a.seq).slice(0, 6)
      .map(({ key: _, ...evidence }) => evidence);
    const wake_at = wakeTime(person);
    report.people.push({ id, name: initial?.name ?? names.get(id)?.name ?? '', state: stateOf(person, session, wake_at),
      initial_state: initial?.status ?? null, last_claim_at: claim?.at ?? null, wake_at,
      instruction: text(session.instructions[id], 1000), outcomes, question, web_question, goal,
      actions: details, rechecks, rechecks_omitted, revisits, omitted, counts });
  }
  return report;
}

export async function explorationReport({ store, now }, session) {
  const saved = session.initial_people ? session : (await store.get('settings', { key: `explore:${session.id}` }))?.value ?? session;
  const at = saved.ended_at ?? [saved.ends_at, session.server_now ?? isoTime(now())].filter(Boolean).sort()[0];
  const instructions = session.instructions ?? await instructionsFor(store, saved);
  const window = { ...saved, at, instructions };
  const initial = new Map((saved.initial_people ?? []).map((person) => [person.resident_id, person]));
  const people = freshPeople(saved.resident_ids, initial);
  for await (const event of events(store, window, { author: session.id, kind: { in: ACTIVITY } })) {
    const person = people.get(event.data.resident_id);
    if (person) addEvent(person, event);
  }
  const [names] = await Promise.all([
    rowsById(store, 'residents', saved.resident_ids.filter((id) => !initial.get(id)?.name), ['id', 'name']),
    readActions(store, people, window), readRechecks(store, people, window),
  ]);
  const [reviews] = await Promise.all([lessonReviews(store, people, window), readEarlier(store, people, window)]);
  const report = summary(people, names, reviews, window);
  await showLessonText(store, report.people);
  return report;
}
