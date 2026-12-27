// The list of findings in review/ledger.json: what each state must be able to show, and what is left.
import { existsSync, readFileSync } from 'node:fs';

const LEVELS = ['critical', 'high', 'medium', 'low'];
const FIELDS = ['id', 'round', 'by', 'title', 'severity', 'status', 'claim', 'reproduction'];
// What a state has to be backed by.
const PROOF = {
  open: [], disputed: ['answer', 'evidence'], fixed: ['answer', 'fix', 'test'], verified: ['answer', 'fix', 'test', 'checked_by'],
  rejected: ['answer', 'evidence', 'checked_by'], accepted: ['answer', 'impact'], owner: ['answer', 'question'],
};
const SETTLED = ['verified', 'rejected', 'accepted'];

// A test is named by its file and its words: test/x.test.mjs：one name；another name. It has to be there under that name, or
// the entry leans on something that was renamed or dropped since.
function missingTests({ status, test = '' }) {
  if (!['fixed', 'verified'].includes(status)) return [];
  let source = null;
  return test.split('；').flatMap((part) => {
    const [, file, named = file ? '' : part] = part.match(/^([\w./-]+\.(?:mjs|py))(?:：(.*))?$/s) ?? [];
    if (file && !existsSync(file)) return [`找不到 ${file}`];
    if (file) source = file.endsWith('.test.mjs') ? readFileSync(file, 'utf8') : null;
    const name = named.replace(/（.*$/s, '').trim();
    return source === null || !name || source.includes(name) ? [] : [`沒有這個測試：${name}`];
  });
}

function problems(entry, seen) {
  const wrong = [];
  if (seen.has(entry.id)) wrong.push('編號重複');
  seen.add(entry.id);
  if (!LEVELS.includes(entry.severity)) wrong.push(`嚴重度 ${entry.severity}`);
  if (!PROOF[entry.status]) return [...wrong, `狀態 ${entry.status}`];
  for (const field of [...FIELDS, ...PROOF[entry.status]]) if (!entry[field]) wrong.push(`缺 ${field}`);
  if (entry.checked_by && !existsSync(`review/${entry.checked_by}`)) wrong.push(`找不到 ${entry.checked_by}`);
  wrong.push(...missingTests(entry));
  return wrong;
}

const readLedger = () => JSON.parse(readFileSync('review/ledger.json', 'utf8'));

// The words of whoever found it. The ledger only points to the place in that report.
function firstReport({ reproduction }) {
  const file = reproduction.match(/rounds\/\S+?\.json/)?.[0];
  const answer = file && JSON.parse(readFileSync(`review/${file}`, 'utf8')).answer;
  if (!answer) return reproduction;
  const { results = [], findings = results } = answer;
  const [, id] = reproduction.match(/\.json 的 ([A-Z]\d+)/) ?? [];
  const [, part, number] = reproduction.match(/\.json(?: 的 (new_findings|challenges))? 第 (\d+) 項/) ?? [];
  const found = id ? results.find((result) => result.id === id) : (part ? answer[part] : findings)[number - 1];
  if (!found) return reproduction;
  const { claim = '', reproduction: steps, how = steps, experiment = how, observed = '' } = found;
  return [reproduction, claim, experiment, observed && `當時看到的：${observed}`].filter(Boolean).join('\n\n');
}

// What a reviewer is asked to check again: the items the blue team calls settled, in its own words.
export function toCheck({ by, ids }) {
  const wanted = readLedger().filter((entry) => (ids ? ids.includes(entry.id) : entry.by === by && ['fixed', 'disputed'].includes(entry.status)));
  if (ids && wanted.length !== ids.length) throw new Error(`帳本裡沒有 ${ids.filter((id) => wanted.every((entry) => entry.id !== id)).join('、')}`);
  return wanted.map((entry) => [
    `### ${entry.id}（${entry.severity}）${entry.title}`, '', `- 問題：${entry.claim}`, ...(entry.severity_why ? [`- 嚴重度：${entry.severity_why}`] : []), `- 開發者的回應：${entry.answer}`,
    ...(entry.fix ? [`- 修改：${entry.fix}`, `- 測試：${entry.test}`] : []), ...(entry.limits ? [`- 開發者知道還做不到的：${entry.limits}`] : []),
    ...(entry.evidence ? [`- 反證：${entry.evidence}`] : []),
    '', '當時的重現方式：', '', firstReport(entry), '',
  ].join('\n')).join('\n');
}

export function showLedger() {
  const entries = readLedger();
  const seen = new Set();
  const wrong = entries.flatMap((entry) => problems(entry, seen).map((text) => `${entry.id}：${text}`));
  const counts = Map.groupBy(entries, ({ status }) => status);
  console.log(`${entries.length} 項：${[...counts].map(([status, rows]) => `${status} ${rows.length}`).join('、')}`);
  const left = entries.filter(({ status }) => !SETTLED.includes(status)).sort((a, b) => LEVELS.indexOf(a.severity) - LEVELS.indexOf(b.severity));
  for (const { id, severity, severity_first: first, status, title, undecided, draft } of left) {
    const notes = [first && first !== severity && `原本 ${first}`, undecided && '審查員不能判定', draft && `草稿：${draft}`].filter(Boolean);
    console.log(`${id.padEnd(6)}${severity.padEnd(10)}${status.padEnd(10)}${title}${notes.map((note) => `（${note}）`).join('')}`);
  }
  for (const line of wrong) console.error(line);
  if (wrong.length) process.exitCode = 1;
}
