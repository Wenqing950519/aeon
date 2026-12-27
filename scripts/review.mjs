// The red team and what it reported. The rules are in review/README.md; the reviewing tool is data, in review/reviewer.json.
//   node scripts/review.mjs ask access --round 01 [--as name]                     a specialist works in a copy of its own
//   node scripts/review.mjs ask access --round 01 --as name --follow name         the same one checks what was fixed since
//   node scripts/review.mjs try A2 --round 01 [--as name]                         a beginner does one job in a browser
//   node scripts/review.mjs try-all A1,A2 --round 01 [--times 2] [--at-once 2]    several beginners, some side by side; `all` is every job
//   node scripts/review.mjs rehearse [A1,A2]                                      the script does every job itself, to try the checks
//   node scripts/review.mjs judge novice-A2-1 --round 01                          somebody else reads what the data cannot decide
//   node scripts/review.mjs results --round 01 [--commit abc1234]                 what the beginners' runs add up to
//   node scripts/review.mjs guest tasks [--as name]                               an AI tool gets what a person would paste
//   node scripts/review.mjs ledger                                                what is settled and what is left
//   node scripts/review.mjs scale [--fresh]                                       speed and size with a hundred thousand entries
//   node scripts/review.mjs largest [--times 1000] [--fresh]                      one world with 144 residents and 1000 rounds, within 128 MB
//   node scripts/review.mjs crowd [together|local|online] [--times 10,50,144] [--away 0]    many AIs at the same moment
//   node scripts/review.mjs crash [--times 100] [--fresh]                         ends AEON in the middle of writes, again and again
//   node scripts/review.mjs pair [--times 30]                                     two servers on one data file, for so many seconds
//   node scripts/review.mjs upgrade [--from commit]                               brings an AEON of the first version up to date
//   node scripts/review.mjs keyboard [A2,A4]                                      jobs done in a browser without a mouse
//   node scripts/review.mjs mutate [--only id] [--record]                         breaks one rule at a time and asks the tests
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { freemem, tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { measureCrashes } from './review/crash.mjs';
import { measureCrowd } from './review/crowd.mjs';
import { runGuest } from './review/guest.mjs';
import { journeys } from './review/journeys.mjs';
import { measureLargest } from './review/largest.mjs';
import { showLedger, toCheck } from './review/ledger.mjs';
import { breakRules } from './review/mutate.mjs';
import { measurePair } from './review/pair.mjs';
import { rehearse } from './review/rehearsal.mjs';
import { showResults, standardOf, validJudgment, waiting } from './review/results.mjs';
import { callReviewer, reviewerVersion } from './review/reviewer.mjs';
import { measureScale } from './review/scale.mjs';
import { hideSecrets } from './review/secrets.mjs';
import { runTrial } from './review/trial.mjs';
import { measureUpgrade } from './review/upgrade.mjs';
import { copyAt, currentCommit, siteAt, unsavedChanges } from './review/workspace.mjs';

const roles = JSON.parse(readFileSync('review/roles/roles.json', 'utf8'));
const read = (file) => readFileSync(`review/${file}`, 'utf8');
const optional = (file) => (existsSync(`review/${file}`) ? read(file) : '');
const recordFile = (round, name) => `review/rounds/${round}/red/${name}.json`;

const clean = (value) => JSON.parse(hideSecrets(JSON.stringify(value)));

function answerOf(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function writeRecord(round, name, record, flag = 'w') {
  const file = recordFile(round, name);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(clean(record), null, 2)}\n`, { flag });
}

function save(round, name, record) {
  const file = recordFile(round, name);
  writeRecord(round, name, record);
  console.log(`${file}：${record.minutes} 分鐘，結束碼 ${record.code}`);
  if (record.answer) return;
  console.error(`沒有收到回報：${record.refusal ?? '看工作資料夾裡的 errors.txt'}`);
  process.exitCode = 1;
}

function start({ round, as, work, commit = currentCommit() }) {
  if (!round || !existsSync(`review/rounds/${round}`)) throw new Error('請用 --round 指定已經建立的輪次。');
  const changed = unsavedChanges();
  if (changed.length) console.warn(`注意：${changed.length} 個檔案還沒提交，紅隊看不到這些修改。`);
  const out = path.join(work, `${round}-${as}`);
  mkdirSync(out, { recursive: true });
  return { out, commit, started: new Date().toISOString(), version: reviewerVersion() };
}

async function ask(role, options) {
  const { round, as = role, follow, work } = options;
  const { access, effort, schema, minutes } = roles[role];
  const { out, ...facts } = start({ round, as, work });
  const earlier = follow && JSON.parse(readFileSync(recordFile(options.from ?? round, follow), 'utf8'));
  const form = earlier ? 'retest' : schema;
  const brief = optional(`rounds/${round}/brief-${as}.md`);
  // What was fixed is read from the ledger: what this one reported, or the items asked for.
  const items = earlier || options.items ? toCheck(options.items ? { ids: options.items.split(',') } : { by: role }) : '';
  const prompt = [...(earlier ? [read('roles/retest.md')] : [read('roles/common.md'), read(`roles/${role}.md`)]), items, brief].join('\n');
  // Whoever comes back finds the files left behind; everybody else has a folder of their own.
  const place = earlier ? earlier.place ?? earlier.role : as;
  const folder = copyAt(path.join(work, place, 'aeon'), facts.commit);
  const result = await callReviewer({ access, folder, out, prompt, effort: options.effort ?? effort, schema: path.resolve(`review/schemas/${form}.json`), thread: earlier?.thread, minutes: Number(options.minutes ?? minutes) });
  const { text, ...outcome } = result;
  save(round, as, { role, name: as, follows: follow, place, ...facts, effort: options.effort ?? effort, ...outcome, prompt, answer: answerOf(text) });
}

// Beginners are numbered. Making the folder takes the number, so runs that start at the same moment get different ones.
function nextName({ round, work }, job) {
  mkdirSync(work, { recursive: true });
  for (let number = 1; ; number += 1) {
    const name = `novice-${job}-${number}`;
    const folder = path.join(work, `${round}-${name}`);
    if (existsSync(recordFile(round, name)) || existsSync(folder)) continue;
    mkdirSync(folder);
    return name;
  }
}

// Both the site's commit and the exact job and grading rules identify a comparable set of trials.
function standardAtStart(job) {
  const task = read(`journeys/${job}.md`);
  const standard = standardOf(job);
  const role = read('roles/judge.md');
  const files = ['scripts/review/journeys.mjs', 'scripts/review/history.mjs', 'scripts/review/results.mjs', 'scripts/review/trial.mjs',
    'review/roles/novice.md', 'review/schemas/journey.json', 'review/schemas/judge.json', ...Object.keys(journeys).map((name) => `review/journeys/${name}.md`)];
  const data = [role, read('journeys/README.md'), ...files.map((file) => readFileSync(file, 'utf8'))];
  return { task, standard, role, revision: createHash('sha256').update(JSON.stringify(data)).digest('hex') };
}

async function attempt(job, options) {
  const { round, work } = options;
  const as = options.as ?? nextName(options, job);
  if (!round || !existsSync(`review/rounds/${round}`)) throw new Error('請用 --round 指定已經建立的輪次。');
  const commit = options.commit ?? currentCommit();
  const rubric = standardAtStart(job);
  const initial = { role: 'novice', name: as, job, commit, rubric, started: new Date().toISOString(), state: 'awaiting_record' };
  writeRecord(round, as, initial, 'wx');
  const { effort, schema, minutes } = roles.novice;
  const { out, ...facts } = start({ round, as, work, commit });
  const files = path.join(out, 'site');
  rmSync(files, { recursive: true, force: true });
  try {
    const { prompt, text, ...outcome } = await runTrial({
      job, name: `${round}-${as}`, site: siteAt(files, facts.commit), out, instructions: read('roles/novice.md'), taskText: rubric.task, effort: options.effort ?? effort,
      schema: path.resolve(`review/schemas/${schema}.json`), minutes: Number(options.minutes ?? minutes), readAnswer: answerOf,
    });
    save(round, as, { role: 'novice', name: as, job, ...facts, rubric, effort: options.effort ?? effort, ...outcome, prompt, answer: answerOf(text) });
  } finally {
    rmSync(files, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
  }
  const { answer } = JSON.parse(readFileSync(recordFile(round, as), 'utf8'));
  if (typeof answer?.finished === 'boolean') await judge(as, options);
}

const ROOM = 1_000_000_000; // One beginner takes less than half of this.

// Every job as often as asked, as many side by side as this computer has room for. One that fails does not stop the rest.
// All of them see the same version, whatever is committed meanwhile.
async function attemptAll(jobs, { round, work, times = 1, 'at-once': atOnce = 1, commit = currentCommit() }) {
  const names = jobs === 'all' ? Object.keys(journeys) : jobs.split(',');
  const queue = Array.from({ length: Number(times) }, () => names).flat();
  async function takeTurns() {
    while (queue.length) {
      const job = queue.shift();
      while (freemem() < ROOM) await pause(5000);
      const child = spawn(process.execPath, ['scripts/review.mjs', 'try', job, '--round', round, '--work', work, '--commit', commit], { stdio: 'inherit' });
      const [status] = await once(child, 'exit');
      if (status !== 0) process.exitCode = 1;
    }
  }
  await Promise.all(Array.from({ length: Number(atOnce) }, async (_, turn) => {
    await pause(turn * 15_000); // Starting is the heaviest moment.
    await takeTurns();
  }));
  showResults(undefined, { round, commit });
}

// The points that need reading, read by somebody who was not there. The verdict goes into the record of the run.
async function judge(name, options) {
  const { round, work } = options;
  const file = recordFile(round, name);
  const record = JSON.parse(readFileSync(file, 'utf8'));
  const { effort, schema, minutes } = roles.judge;
  const { out, version, commit } = start({ round, as: `${name}-judge`, work });
  const { ease, liked, one_change, ...story } = record.answer;
  const facts = { 'points to judge': waiting(record), 'already decided': record.checks.filter(({ ok }) => ok !== null), 'the beginner wrote': story };
  const rubric = record.rubric ?? standardAtStart(record.job);
  const prompt = [rubric.role, '## 主管交代的工作', rubric.task, '## 標準', rubric.standard, '## 資料', JSON.stringify(facts, null, 1)].join('\n\n');
  const { text, minutes: took, thread, code } = await callReviewer({ access: 'chat', folder: out, out, prompt, effort, schema: path.resolve(`review/schemas/${schema}.json`), minutes });
  const judged = answerOf(text);
  if (code !== 0 || !thread || thread === record.thread || !validJudgment(record, judged)) throw new Error(`沒有得到完整的判讀，看 ${out}`);
  writeFileSync(file, `${JSON.stringify(clean({ ...record, judged: { by: version, commit, thread, minutes: took, ...judged } }), null, 2)}\n`);
  console.log(`${name}：${judged.points.map(({ what, ok }) => `${ok ? '成立' : '不成立'} ${what}`).join('；')}（走錯 ${judged.wrong_turns}、求助 ${judged.asked_for_help}，${took} 分鐘）`);
}

function useKeyboard(jobs = '') {
  const { status } = spawnSync('python', ['-B', 'scripts/review/keyboard.py', ...jobs.split(',').filter(Boolean)], { stdio: 'inherit' });
  process.exitCode = status ?? 1;
}

const { values: options, positionals: [command, subject] } = parseArgs({
  allowPositionals: true,
  options: {
    round: { type: 'string' }, as: { type: 'string' }, follow: { type: 'string' }, from: { type: 'string' }, items: { type: 'string' },
    effort: { type: 'string' }, minutes: { type: 'string' }, fresh: { type: 'boolean' }, work: { type: 'string', default: path.join(tmpdir(), 'aeon-red') },
    times: { type: 'string' }, away: { type: 'string' }, 'at-once': { type: 'string' }, commit: { type: 'string' }, only: { type: 'string' }, record: { type: 'boolean' },
  },
});
const commands = {
  ask, rehearse, try: attempt, 'try-all': attemptAll, judge, results: showResults, guest: runGuest, ledger: showLedger,
  scale: measureScale, largest: measureLargest, crowd: measureCrowd, crash: measureCrashes, pair: measurePair, upgrade: measureUpgrade, keyboard: useKeyboard, mutate: breakRules,
};
if (!commands[command]) throw new Error('用法：ask <角色>、rehearse、try <工作>、try-all <工作,工作>、judge <紀錄>、results、guest <情況>、ledger、scale、largest、crowd、crash、pair、upgrade、keyboard、mutate');
await commands[command](subject, options);
