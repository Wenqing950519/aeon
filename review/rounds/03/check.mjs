import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { URL } from 'node:url';
import process from 'node:process';
import console from 'node:console';
import { performance } from 'node:perf_hooks';
const { fetch, AbortSignal } = globalThis;
import { openBase } from '../../../test/helpers.mjs';
import { connection, successful } from '../../../test/life-helpers.mjs';
assert.ok(process.argv.includes('--online'), 'Run with --online to send three anonymous requests to English Wikipedia.');
assert.notEqual(process.env.AEON_ENGINE, 'd1');
const folder = new URL('../../../.local/verify/', import.meta.url);
mkdirSync(folder, { recursive: true });
const file = new URL('live-replay.json', folder);
const base = openBase();
base.ctx.now = Date.now;
const start = Date.now();
const evidence = { started_at: new Date(start).toISOString(), method: 'Local SQLite in memory, real AEON HTTP handler, deterministic external decision script, real anonymous Wikipedia HTTP requests. No model.', steps: [], sessions: [], requests: [] };
let phase = 'setup';
base.ctx.fetcher = async (url, options) => {
  const u = new URL(url);
  assert.equal(u.origin, 'https://en.wikipedia.org');
  assert.equal(u.pathname, '/w/api.php');
  const req = { operation: u.searchParams.has('srsearch') ? 'search' : 'open', started_at: new Date().toISOString() };
  evidence.requests.push(req);
  const t = performance.now();
  try {
    const response = await fetch(url, options);
    req.status = response.status;
    return response;
  } catch (e) { req.failure = e.cause?.code || e.name; throw e; }
  finally { req.elapsed_ms = Math.round(performance.now() - t); }
};
const question = '公開的潮汐資料能否幫忙解釋水位的週期？';
const title = '潮汐資料的比較方法';
const note = '先記錄資料範圍，另找不同地點，再比較觀測週期。';
const choices = p => ({ tools: p.discovery.tools, topics: p.discovery.index.topics.map(t => t.title), works: p.discovery.index.works.map(w => w.title) });
// Exercise the old fixed-page connection separately, including an actual read by
// this client. The server cannot independently attest what that client reports.
async function fixedPage() {
  phase = 'fixed-page';
  const page = 'https://en.wikipedia.org/wiki/Tide';
  const { resident } = await base.must('POST', '/api/residents', { name: '指定頁讀者' });
  await base.must('POST', '/api/life', { residents: [resident.id], enabled: true, grant: 2, web_sources: [page] });
  const key = await base.key({ type: 'life_web', resident_id: resident.id });
  const agent = connection(base, key, 'reader', { capabilities: ['web', 'search'] });
  const p = await successful(agent.next());
  assert.deepEqual(p.web_sources, [page]);
  assert.equal(p.discovery, undefined);
  const attempt = await agent.prepare(p, 'search', undefined, { kind: 'discover', tool: { action: 'search', query: 'tide', language: 'en' } });
  assert.notEqual(attempt.status, 200);
  assert.equal((await agent.prepare(p, 'other', 'https://en.wikipedia.org/wiki/Moon', { kind: 'web' })).status, 403);
  const task = await successful(agent.prepare(p, 'fixed', page, { kind: 'web' }));
  const response = await fetch(page, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(12000),
    headers: { 'User-Agent': 'AEON-Genesis/1.1 (https://github.com/Wenqing950519/aeon)' } });
  assert.ok(response.ok && response.url === page);
  const html = await response.text();
  assert.match(html, /<title>\s*Tide(?: - Wikipedia)?\s*<\/title>/i);
  const fetched_at = new Date().toISOString();
  const saved = await successful(agent.commit(task, { observed: '核對指定頁的標題為 Tide。', fetched_at }));
  await successful(agent.yieldLife(saved));
  const again = await successful(agent.next());
  assert.equal(again.evidence[0].source, page);
  await successful(agent.yieldLife(again));
  evidence.fixed_page = { page, fetched_at, status: response.status, client_read_title: true,
    server_evidence: 'client-reported only', search_denied: true, unlisted_page_denied: true };
}
async function visit(id, label, online) {
  const path = '/api/explorations';
  const { code, session } = await base.must('POST', path, { resident_ids: [id], minutes: 30, grant: 12, web_limit: online ? 3 : 0, search: online, compute: online });
  const { key } = await successful(base.agent('', 'connect', { code }));
  const agent = connection(base, key, label, { capabilities: online ? ['offline','search'] : ['offline'] });
  const next = () => successful(agent.next());
  return { next, async step(action, tool, result = {}) {
    phase = label + '/' + action;
    const p = await next();
    const item = { phase, options: choices(p), selected: tool.action };
    evidence.steps.push(item);
    const t = performance.now();
    const prepared = await successful(agent.prepare(p, action, undefined, {kind:'discover', tool, intent: question}));
    const receipt = await successful(agent.commit(prepared, result));
    const d = receipt.discovery;
    item.status = d.status;
    item.elapsed_ms = Math.round(performance.now() - t);
    assert.equal(d.status, 'ok', phase);
    return d;
  }, async close(){
    await base.must('POST', path + '/' + session.id + '/stop');
    const { report, session: ended } = await base.must('GET', path + '/' + session.id);
    evidence.sessions.push({ executor: label, usage: report.usage, participated: report.participated, model_usage: report.model_usage, started_at: ended.started_at, ended_at: ended.ended_at, capabilities: report.capabilities });
    return report;
  }};
}
try {
  const {resident:{id}} = await base.must('POST','/api/residents',{name:'合成觀測員', persona:'好奇，重視觀測細節。'});
  const first = await visit(id,'local-one',false);
  const p = await first.next();
  assert.equal(p.you.memory.items.length,0);
  assert.ok(!p.discovery.tools.includes('search'));
  const local = await first.step('catalog',{action:'index',query:'潮汐'},{web_question:question,goal:{action:'set',text:question}});
  assert.ok(local.hits.length);
  assert.equal(evidence.requests.length,0);
  await first.close();
  const second = await visit(id,'network-two',true);
  assert.equal((await second.next()).web_question,question);
  const found = await second.step('search',{action:'search',language:'en',query:'ocean tide'});
  assert.ok(found.results.length && !found.text);
  evidence.result_choices = found.results.map(({title,url,date}) => ({title,url,date}));
  const selected = found.results[0];
  const article = await second.step('read',{action:'open',result_id:selected.result_id});
  assert.ok(article.text && article.url === selected.url);
  evidence.source = {url:article.url, title:article.title, revision:article.date, received_at:new Date().toISOString(), characters:Array.from(article.text).length, excerpt_limit:4500};
  const before = evidence.requests.length;
  const cached = await second.step('snapshot',{action:'index',query:article.title});
  assert.ok(cached.hits.some(h => h.kind === 'snapshot' && h.url === article.url));
  assert.equal(evidence.requests.length,before);
  await second.step('private-note',{action:'note',title,text:note});
  const sizes = found.results.map(r => Array.from(r.summary).length);
  const calc = await second.step('lengths',{action:'compute',title:'搜尋摘要長度',data:sizes,program:'sum'});
  assert.equal(calc.output,sizes.reduce((a,b)=>a+b,0));
  evidence.compute = { input_summary_lengths:sizes, sum:calc.output };
  const secondReport = await second.close();
  const third = await visit(id,'offline-three',false);
  const later = await third.next();
  const work = later.discovery.index.works.find(w=>w.title===title);
  assert.ok(work);
  const reopen = await third.step('revisit',{action:'index',query:work.id},{goal:{action:'set',text:'改以不同地點的觀測條件為下一步。'}});
  assert.ok(reopen.hits.some(h=>h.text===note));
  assert.equal((await third.next()).growth.goal.text,'改以不同地點的觀測條件為下一步。');
  await third.close();
  assert.equal(evidence.requests.length,2);
  assert.ok(secondReport.participated === 1);
  await fixedPage();
  evidence.outcome = 'passed';
} catch (e) {
  evidence.outcome='incomplete';
  evidence.stopped_at=phase;
  console.error('Stopped at',phase,e.name,e.cause?.code,e.stack?.match(/check.mjs:(\d+)/)?.[1]);
  process.exitCode=1;
} finally {
  evidence.wall_ms=Date.now()-start;
  base.store.close();
  writeFileSync(file,JSON.stringify(evidence,null,2)+'\n');
  console.log(JSON.stringify({outcome:evidence.outcome, phase,requests:evidence.requests,elapsed:evidence.wall_ms}));
}
