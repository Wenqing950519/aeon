// Criterion J: one rule at a time is broken on purpose, in a copy of the project, to see whether a test notices.
//   node scripts/review.mjs mutate [--only id,id] [--record] [--at-once 1]
// The list is data, in review/mutations.json. Those who wrote the program wrote it and run it, so it says something about
// their tests. It does not take the place of a reviewer who had no part in the program.
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { run } from 'node:test';
import { currentCommit, unsavedChanges } from './workspace.mjs';

const LIST = 'review/mutations.json';
const LONGEST = 5 * 60_000; // One test file. A rule that is broken may leave the program waiting for ever.
const MOST_AT_ONCE = 2; // Memory is short.
const BY = '藍隊自己做的檢查，不是獨立紅隊的結果。';

// The files as they are now, also those nobody has committed yet. What git leaves out stays out: data, keys and packages.
function copyProject(folder) {
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8' }).split('\0');
  for (const file of files.filter((name) => name && existsSync(name))) {
    mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    copyFileSync(file, path.join(folder, file));
  }
  symlinkSync(path.resolve('node_modules'), path.join(folder, 'node_modules'), 'junction');
}

// The link goes first, so that nothing can get at the packages it leads to.
function removeCopy(folder) {
  unlinkSync(path.join(folder, 'node_modules'));
  rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}

// An entry that no longer fits the program would prove nothing, so it stops the run before anything is tried.
function problemsOf({ id, file, find, replace, tests }, index, all) {
  const times = existsSync(file) ? readFileSync(file, 'utf8').split(find).length - 1 : 0;
  return [
    times !== 1 && `要改的那段文字在 ${file} 出現 ${times} 次，應該剛好一次`,
    find === replace && '改成的樣子和原本一樣',
    !tests?.length && '沒有寫要跑哪個測試檔',
    all.findIndex((other) => other.id === id) !== index && '這個代號用了兩次',
    ...(tests ?? []).map((test) => !existsSync(test) && `沒有 ${test} 這個測試檔`),
  ].filter(Boolean).map((problem) => `${id}：${problem}`);
}

const inShort = (error) => (error?.cause?.message ?? error?.message ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 200);

// How many tests one file has, and which of them fail. A file that does not even load goes by its own path.
async function runTests(folder, file) {
  const failed = [];
  let count = 0;
  for await (const { type, data } of run({ files: [path.join(folder, file)], cwd: folder, concurrency: false, timeout: LONGEST })) {
    if (data.nesting !== 0 || !['test:pass', 'test:fail'].includes(type)) continue;
    count += 1;
    if (type === 'test:fail') failed.push({ name: data.name, message: inShort(data.details.error) });
  }
  return { count, failed: failed.filter(({ name }) => !path.isAbsolute(name)), loads: count > 0 && !failed.some(({ name }) => path.isAbsolute(name)) };
}

// Puts one rule out of action, asks the tests that belong to it one after the other, and puts the rule back.
async function breakRule(folder, { file, find, replace, tests }) {
  const place = path.join(folder, file);
  const original = readFileSync(place, 'utf8');
  writeFileSync(place, original.split(find).join(replace));
  try {
    const { status, stderr } = spawnSync(process.execPath, ['--check', place], { encoding: 'utf8' });
    if (status !== 0) return { unusable: stderr.trim().split('\n').at(-3) };
    for (const test of tests) {
      const { count, failed, loads } = await runTests(folder, test);
      if (failed.length) return { noticed_by: { file: test, tests: failed, of: count } };
      if (!loads) return { unusable: `${test} 跑不起來` };
    }
    return {};
  } finally {
    writeFileSync(place, original);
  }
}

// Every entry of a list, as many side by side as there are folders. The answers are in the order of the list.
async function shareOut(folders, list, work) {
  const answers = [];
  const waiting = [...list.entries()];
  await Promise.all(folders.map(async (folder) => {
    for (let next = waiting.shift(); next; next = waiting.shift()) answers[next[0]] = await work(folder, next[1]);
  }));
  return answers;
}

const said = ({ unusable, noticed_by: by, tests }) => {
  if (unusable) return `改完之後程式不能用，這一條證明不了什麼：${unusable}`;
  return by ? `被發現：${by.file}「${by.tests[0].name}」（${by.of} 項裡有 ${by.tests.length} 項失敗）` : `沒有發現，試過 ${tests.join('、')}`;
};

// The record of the round. A rule that went unnoticed once keeps the note, so that one can see what the list was good for.
function saveRecord(results, facts) {
  const file = `review/rounds/${readdirSync('review/rounds').sort().at(-1)}/mutations.json`;
  const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { results: [] };
  const missedAt = (id) => {
    const known = before.results.find((result) => result.id === id);
    return known?.missed_at ?? (known && !known.noticed_by ? before.commit : undefined);
  };
  const kept = results.map((result) => ({ ...result, missed_at: missedAt(result.id) }));
  writeFileSync(file, `${JSON.stringify({ by: BY, ...facts, results: kept }, null, 2)}\n`);
  console.log(`記在 ${file}`);
}

export async function breakRules(subject, { only, record, work, 'at-once': atOnce = MOST_AT_ONCE }) {
  if (only && record) throw new Error('只試幾條的時候不能記錄，紀錄要是整份清單的結果。');
  const { mutations } = JSON.parse(readFileSync(LIST, 'utf8'));
  const wanted = only ? only.split(',') : mutations.map(({ id }) => id);
  const list = mutations.filter(({ id }) => wanted.includes(id));
  const problems = [...wanted.filter((id) => !mutations.some((one) => one.id === id)).map((id) => `${id}：清單裡沒有這一條`), ...mutations.flatMap(problemsOf)];
  if (problems.length) throw new Error(`${LIST} 和現在的程式對不上，先改好清單：\n${problems.join('\n')}`);

  const started = Date.now();
  const facts = { commit: currentCommit(), unsaved: unsavedChanges().length, at: new Date(started).toISOString() };
  mkdirSync(work, { recursive: true });
  const folders = Array.from({ length: Math.min(Number(atOnce), MOST_AT_ONCE, list.length) }, () => mkdtempSync(path.join(work, 'mutate-')));
  try {
    folders.forEach(copyProject);
    // A test that fails anyway cannot tell that a rule is broken.
    const files = [...new Set(list.flatMap(({ tests }) => tests))];
    const sound = await shareOut(folders, files, runTests);
    const useless = files.filter((file, index) => sound[index].failed.length || !sound[index].loads);
    if (useless.length) throw new Error(`什麼都還沒改，這些測試就沒過：${useless.join('、')}`);

    const results = await shareOut(folders, list, async (folder, rule) => {
      const { tests, ...entry } = rule;
      const result = { ...entry, ...await breakRule(folder, rule) };
      console.log(`${entry.id}：${said({ ...result, tests })}`);
      return result;
    });
    const missed = results.filter((result) => !result.noticed_by);
    console.log(`\n改錯 ${results.length} 條，被發現 ${results.length - missed.length} 條，${Math.round((Date.now() - started) / 60_000)} 分鐘。${BY}`);
    for (const { id, rule } of missed) console.log(`沒有人守：${id} ${rule}`);
    if (record) saveRecord(results, { ...facts, minutes: Math.round((Date.now() - started) / 60_000) });
    if (missed.length) process.exitCode = 1;
  } finally {
    folders.forEach(removeCopy);
  }
}
