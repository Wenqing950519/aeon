// What must be true of a data file at any moment, asked with plain SQL and not with the program that wrote it. After
// that the program's own check goes over it: a full export, brought into an empty AEON.
import { copyFileSync, existsSync, readFileSync, readdirSync, rmSync, statSync, truncateSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createAeon } from '../../src/core/aeon.mjs';
import { exportAeon, importAeon } from '../../src/core/backup.mjs';
import { openSqliteStore } from '../../src/store/sqlite.mjs';

const BESIDE = ['', '-wal', '-shm'];

// Each question counts the rows that break the rule.
const RULES = {
  '活動紀錄一筆接一筆，沒有缺號，也沒有斷掉': "SELECT COUNT(*) AS n FROM (SELECT seq, prev_hash, LAG(hash, 1, printf('%064d', 0)) OVER (PARTITION BY world_id ORDER BY seq) AS before, ROW_NUMBER() OVER (PARTITION BY world_id ORDER BY seq) AS place FROM events) WHERE seq <> place OR prev_hash <> before",
  '每位居民用的是最新一版記憶': 'SELECT COUNT(*) AS n FROM residents WHERE head_version IS NOT (SELECT id FROM memory_versions WHERE resident_id = residents.id ORDER BY seq DESC LIMIT 1)',
  '交回的報告和紀錄一樣多': "SELECT ABS((SELECT COUNT(*) FROM tasks WHERE kind = 'assignment' AND status = 'done') - (SELECT COUNT(*) FROM events WHERE kind = 'assignment_reported')) AS n",
  '交回的決定和紀錄一樣多': "SELECT ABS((SELECT COUNT(*) FROM tasks WHERE kind = 'turn' AND status = 'done') - (SELECT COUNT(*) FROM events WHERE kind = 'decision')) AS n",
  '世界停在紀錄說的那一回合': "SELECT COUNT(*) AS n FROM worlds WHERE round <> COALESCE((SELECT MAX(round) FROM events WHERE world_id = worlds.id AND kind = 'round_opened'), 0)",
  '每一回合的任務一次開齊': "SELECT COUNT(*) AS n FROM (SELECT tasks.world_id, tasks.round, COUNT(*) AS opened, (SELECT COUNT(*) FROM seats WHERE seats.world_id = tasks.world_id) AS wanted FROM tasks JOIN worlds ON worlds.id = tasks.world_id AND template = 'harbor' WHERE tasks.kind = 'turn' GROUP BY 1, 2) WHERE opened <> wanted",
  '同意過的心得都在記憶的某一版裡': "SELECT COUNT(*) AS n FROM lessons WHERE status = 'approved' AND NOT EXISTS (SELECT 1 FROM memory_versions WHERE id = version_id)",
  '走過的步數和帳面一樣': 'SELECT COUNT(*) AS n FROM lives WHERE granted - remaining <> (SELECT COUNT(*) FROM life_actions WHERE resident_id = lives.resident_id) OR completed <> (SELECT COUNT(*) FROM life_actions WHERE resident_id = lives.resident_id AND committed_at IS NOT NULL)',
  '一把鑰匙手上最多一件任務': "SELECT COUNT(*) AS n FROM (SELECT claimed_by FROM tasks WHERE status = 'claimed' GROUP BY claimed_by HAVING COUNT(*) > 1)",
  '有一個記號說明資料到哪裡了': 'SELECT ABS(COUNT(*) - 1) AS n FROM changes',
};

export function removeCopy(file) {
  for (const beside of BESIDE) rmSync(file + beside, { force: true });
}

const pageSize = (bytes) => 24 + bytes.readUInt32BE(8);

// How many bytes of the latest writes are still needed, because their pages were moved, or began to be, to the main file.
// SQLite only does that once they are safely on the disk, so losing power never takes them away.
function settledSize(file) {
  const shared = readFileSync(`${file}-shm`);
  return 32 + shared.readUInt32LE(128) * pageSize(readFileSync(`${file}-wal`));
}

// The files the way the program left them. The shared memory beside them is only good while a program runs, and SQLite
// makes a new one. lost: how large a part of the writes that may be lost never reached the disk.
export function copyFiles(from, to, lost = 0) {
  removeCopy(to);
  copyFileSync(from, to);
  if (!existsSync(`${from}-wal`)) return 0;
  copyFileSync(`${from}-wal`, `${to}-wal`);
  const { size } = statSync(`${to}-wal`);
  if (lost) truncateSync(`${to}-wal`, Math.ceil(size - lost * Math.max(0, size - settledSize(from))));
  return size;
}

// How much of a write had reached the file when the program ended, in pages. The last page of a complete one says so, and
// pages from before the file was last begun anew carry another mark.
export function cutOffPages(file) {
  if (!existsSync(`${file}-wal`)) return 0;
  const bytes = readFileSync(`${file}-wal`);
  if (bytes.length < 32) return 0;
  const length = pageSize(bytes);
  let pages = 0;
  for (let at = 32; at + length <= bytes.length && bytes.compare(bytes, 16, 24, at + 8, at + 16) === 0; at += length) pages = bytes.readUInt32BE(at + 4) ? 0 : pages + 1;
  return pages;
}

export function brokenRules(file) {
  const db = new DatabaseSync(file);
  try {
    const answers = db.prepare('PRAGMA integrity_check').all().map((row) => row.integrity_check);
    if (answers[0] !== 'ok') return answers;
    return Object.entries(RULES).map(([rule, sql]) => [rule, db.prepare(sql).get().n]).filter(([, count]) => count > 0).map(([rule, count]) => `${rule}（不符 ${count} 處）`);
  } finally {
    db.close();
  }
}

async function readBackup(store) {
  let text = '';
  for await (const part of exportAeon(createAeon({ store }))) text += part;
  return JSON.parse(text);
}

// The whole of a data file as AEON itself exports it, after AEON itself found nothing wrong with it.
export async function readWhole(file) {
  const store = openSqliteStore(file);
  const empty = openSqliteStore(':memory:');
  try {
    const backup = await readBackup(store);
    await importAeon(createAeon({ store: empty }), { backup, replace: true });
    return backup;
  } finally {
    store.close();
    empty.close();
  }
}

// Whatever was cut off or got in its way, no copy of the data may look complete and not be.
export function examineCopies(data) {
  const folder = path.join(data, 'backups');
  const names = existsSync(folder) ? readdirSync(folder) : [];
  const problems = names.filter((name) => name.endsWith('.sqlite')).flatMap((name) => {
    const db = new DatabaseSync(path.join(folder, name), { readOnly: true });
    const [{ quick_check: answer }] = db.prepare('PRAGMA quick_check(1)').all();
    db.close();
    return answer === 'ok' ? [] : [`備份 ${name}：${answer}`];
  });
  return { halfCopied: names.some((name) => name.includes('.unfinished')), problems };
}
