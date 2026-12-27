// What the beginners' runs add up to. How each point is decided is in review/journeys/README.md.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { journeys } from './journeys.mjs';

const DONE = '完成';
const WATCHED = '看過示範';
const MISSED = '沒完成';
const UNJUDGED = '還沒判讀';
const BY_HAND = '決定都是 AI 做的';

export const waiting = ({ checks }) => (checks ?? []).filter(({ ok }) => ok === null);

// The schema describes the shape, but cannot say which questions belonged to this run.
export function validJudgment(record, judged = record.judged) {
  if (!Array.isArray(judged?.points) || typeof judged.why !== 'string' || !judged.why.trim()) return false;
  if (![judged.wrong_turns, judged.asked_for_help].every((n) => Number.isInteger(n) && n >= 0)) return false;
  const expected = waiting(record).map(({ what }) => what);
  const points = new Map(judged.points.map((p) => [p?.what, p]));
  return new Set(expected).size === expected.length && points.size === expected.length && judged.points.length === expected.length
    && expected.every((what) => typeof points.get(what)?.ok === 'boolean' && typeof points.get(what).why === 'string' && points.get(what).why.trim());
}

function demoOnly(check) {
  // Old recordings have the actual author counts but no explicit demo marker.
  if (check.demo_only !== undefined) return check.demo_only;
  return check.what.startsWith(BY_HAND) && Boolean(check.found?.script || check.found?.skipped);
}

export function outcomeOf(record) {
  if (Object.hasOwn(record, 'code') && record.code !== 0) return UNJUDGED;
  if (record.answer?.finished === false) return MISSED;
  if (!record.checks?.length || record.answer?.finished !== true) return UNJUDGED;
  if (typeof record.answer.answer !== 'string' || !record.answer.answer.trim()) return MISSED;
  if (record.checks.some(({ ok }) => ![true, false, null].includes(ok))) return UNJUDGED;
  const failed = record.checks.filter(({ ok }) => ok === false);
  const missingEvidence = (check) => check.missing_setup || check.missing_external_receipt;
  if (failed.some((check) => !demoOnly(check) && !missingEvidence(check))) return MISSED;
  if (failed.some(missingEvidence)) return UNJUDGED;
  if (!validJudgment(record)) return UNJUDGED;
  const outcome = gradeAnswers(record);
  return outcome === DONE && failed.length ? WATCHED : outcome;
}

function gradeAnswers(record) {
  const { points } = record.judged;
  // Earlier A1 records used a single judgment for the whole questionnaire.
  let passed = points.every(({ ok }) => ok);
  if (record.job === 'A1' && !(points.length === 1 && points[0].what === '六個問題至少答對五個')) {
    const expected = journeys.A1.check({}, {});
    if (points.length !== expected.length || !expected.every(({ what }) => points.some((p) => p.what === what))) return UNJUDGED;
    passed = points.filter(({ ok }) => ok).length >= 5;
  }
  return passed ? DONE : MISSED;
}

const middle = (numbers) => {
  const sorted = numbers.toSorted((left, right) => left - right);
  return sorted.length ? (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.ceil((sorted.length - 1) / 2)]) / 2 : null;
};

// The part of the rules a judge needs: what counts as a detour, and the standard of this job.
export function standardOf(job) {
  const rules = readFileSync('review/journeys/README.md', 'utf8');
  const part = (heading) => rules.split(/^(?=#{2,3} )/m).find((text) => text.startsWith(`${heading}\n`)) ?? '';
  return `${part('## 走錯與求助')}\n${part(`### ${job}`)}`;
}

const metric = (n) => n ?? '待判';

function coverage(runs) {
  const threads = runs.map(({ thread }) => thread);
  const fresh = threads.every(Boolean) && new Set(threads).size === runs.length;
  const jobs = Object.keys(journeys).map((job) => runs.filter((run) => run.job === job));
  return {
    sample: fresh && jobs.every((own) => own.length >= 3),
    minimum: jobs.every((own) => own.length > 0 && own.filter(({ outcome }) => outcome === DONE).length * 3 >= own.length * 2),
    ai: ['A2', 'A3', 'A7', 'A10'].every((job) => runs.filter((run) => run.job === job && run.outcome === DONE &&
      run.checks?.some(({ requires_ai, ok }) => requires_ai && ok === true)).length >= 2),
  };
}

function reportCohort(runs) {
  const count = (kind) => runs.filter(({ outcome }) => outcome === kind).length;
  console.log(`\n版本 ${runs[0].commit}，判讀版本 ${runs[0].rubric?.revision.slice(0, 12) ?? '舊紀錄未留存'}，共 ${runs.length} 次：${[DONE, WATCHED, MISSED, UNJUDGED].map((kind) => `${kind} ${count(kind)}`).join('、')}`);
  for (const job of Object.keys(journeys)) {
    const own = runs.filter((run) => run.job === job);
    for (const { name, minutes, detours, stops, answer, outcome } of own) {
      console.log(`${name.padEnd(16)} ${String(minutes).padStart(5)} 分  走錯 ${metric(detours)}  求助 ${metric(stops)}  好用 ${metric(answer?.ease)}  ${outcome}`);
    }
    console.log(`${job}：${own.filter(({ outcome }) => outcome === DONE).length}/${own.length} 完成，${new Set(own.map(({ thread }) => thread).filter(Boolean)).size} 個已識別的新手對話`);
  }
  const complete = runs.every(({ detours }) => detours !== null);
  const { sample, minimum, ai } = coverage(runs);
  const finished = count(DONE);
  const pending = count(UNJUDGED);
  console.log(`已確認完成 ${finished}/${runs.length}（${(100 * finished / runs.length).toFixed(1)}%，待判 ${pending}）`);
  console.log(`每題三個全新對話 ${sample ? '足額' : '未確認足額'}，每題完成至少三分之二 ${minimum ? '已達' : '未達'}，需要 AI 的每題兩位完成 ${sample && ai ? '已達' : '未確認'}。`);
  console.log(`走錯次數的中位數 ${metric(complete ? middle(runs.map(({ detours }) => detours)) : null)}，求助共 ${metric(complete ? runs.reduce((sum, { stops }) => sum + stops, 0) : null)} 次，好用程度的中位數 ${metric(middle(runs.map(({ answer }) => answer?.ease).filter(Number.isFinite)))}（1 到 7）`);
}

export function showResults(subject, { round, commit }) {
  const folder = `review/rounds/${round}/red`;
  if (!existsSync(folder)) throw new Error('請用 --round 指定已經建立的輪次。');
  const runs = readdirSync(folder).filter((name) => name.startsWith('novice-') && name.endsWith('.json'))
    .map((name) => JSON.parse(readFileSync(path.join(folder, name), 'utf8')))
    .filter((run) => run.job && (!commit || run.commit?.startsWith(commit)))
    .map((run) => {
      const judged = validJudgment(run) ? run.judged : null;
      return { ...run, outcome: outcomeOf(run), detours: judged?.wrong_turns ?? null, stops: judged?.asked_for_help ?? null };
    });
  if (!runs.length) console.log('沒有新手紀錄。');
  for (const cohort of Map.groupBy(runs, (run) => JSON.stringify([run.commit, run.rubric?.revision])).values()) reportCohort(cohort);
}
