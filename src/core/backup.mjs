// Whole-AEON backup. Keys are left out: a backup never contains anything that opens a door.
import { hashOf } from './canonical.mjs';
import { findUnsoundWorld, isSoundOverall } from './backup-check.mjs';
import { AeonError } from './errors.mjs';
import { isObject, onlyFields, readFlag } from './input.mjs';
import { brokenEvent } from './record.mjs';
import { ADMIN } from './settings.mjs';
import { AEON_LOG, isoTime, transact } from './tx.mjs';
import { TABLES } from '../store/schema.mjs';

const FORMAT = 'aeon-backup-1';
const SAVED = Object.keys(TABLES).filter((table) => table !== 'keys');

// `own` names settings that belong to this place and not to its contents: they stay out of a backup.
const withoutOwn = (settings, own) => settings.filter((row) => !own.includes(String(row.key)));

export async function exportAeon(ctx, { own = [] } = {}) {
  const tables = {};
  for (const table of SAVED) tables[table] = await ctx.store.list(table);
  tables.settings = withoutOwn(tables.settings, own);
  return { format: FORMAT, exported_at: isoTime(ctx.now()), fingerprint: await hashOf(tables), tables };
}

const bad = (zh) => { throw new AeonError('invalid_backup', { zh }); };

async function checkBackup(backup) {
  if (!isObject(backup) || backup.format !== FORMAT || !isObject(backup.tables)) bad('這不是紀元匯出的備份檔。');
  for (const table of SAVED) {
    const rows = backup.tables[table];
    if (!Array.isArray(rows) || !rows.every((row) => isObject(row) && Object.keys(row).every((column) => column in TABLES[table]))) bad('內容不完整，或來自不同的版本。');
  }
  if (await hashOf(backup.tables) !== backup.fingerprint) bad('檔案在匯出後被改過。');
  if (!isSoundOverall(backup.tables)) bad('內容不合規則，沒有還原任何資料。');
  const logs = Map.groupBy(backup.tables.events, (event) => event.world_id);
  for (const events of logs.values()) {
    if (await brokenEvent([...events].sort((left, right) => left.seq - right.seq))) bad('活動紀錄前後接不起來。');
  }
  const unsound = findUnsoundWorld(backup.tables);
  if (unsound) bad(`世界「${String(unsound.name).slice(0, 60)}」的內容不合規則，沒有還原任何資料。`);
}

async function requireEmpty(tx) {
  for (const table of ['residents', 'worlds', 'tasks']) {
    if (await tx.store.count(table)) throw new AeonError('aeon_not_empty');
    tx.require(table, {}, 0);
  }
}

// Claimed tasks go back to the queue, because the keys that held them are not in the backup.
const restoreRow = (table, row) => (table === 'tasks' && row.status === 'claimed' ? { ...row, status: 'open', claimed_by: null, lease_until: null } : row);

// The rows named in `own` outlive the import exactly as they are. If one changes meanwhile, the
// guards fail and the command reads them again.
async function readOwn(tx, own) {
  const rows = own.length ? await tx.store.list('settings', { where: { key: { in: own } } }) : [];
  for (const key of own) {
    const row = rows.find((entry) => entry.key === key);
    if (row) tx.require('settings', { key, value: row.value });
    else tx.require('settings', { key }, 0);
  }
  return rows;
}

export async function importAeon(ctx, input, { own = [] } = {}) {
  onlyFields(input, ['backup', 'replace']);
  const replace = readFlag(input, 'replace');
  await checkBackup(input.backup);
  const tables = { ...input.backup.tables, settings: withoutOwn(input.backup.tables.settings, own) };
  await transact(ctx, async (tx) => {
    if (!replace) await requireEmpty(tx);
    const kept = await readOwn(tx, own);
    for (const table of Object.keys(TABLES)) tx.remove(table, {});
    for (const table of SAVED) for (const row of tables[table]) tx.insert(table, restoreRow(table, row));
    for (const row of kept) tx.insert('settings', row);
  });
  const counts = Object.fromEntries(SAVED.map((table) => [table, tables[table].length]));
  await transact(ctx, async (tx) => {
    tx.event(AEON_LOG, { kind: 'backup_imported', actor: ADMIN, data: { exported_at: input.backup.exported_at, replaced: replace, counts } });
  });
  return { imported: counts };
}
