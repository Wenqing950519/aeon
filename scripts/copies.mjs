// The copies an AEON on somebody's own computer keeps of its own data, in the folder `backups` beside it: one on every
// day something changed, one before a new version touches the data, one before everything is replaced. Each is a complete
// database in a single file. src/core/copies.mjs decides what a person can do with them.
import { copyFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Worker } from 'node:worker_threads';
import { AeonError } from '../src/core/errors.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';

// How many of each kind are kept. The oldest go first.
const KEPT = { daily: 7, 'by-hand': 5, 'before-update': 3, 'before-replace': 3 };
const NAME = /^aeon-(\d{4}-\d\d-\d\d)-(\d\d)(\d\d)(\d\d)([+-]\d\d)(\d\d)-(daily|by-hand|before-update|before-replace)(?:-(\d+))?\.sqlite$/;
const APART = 20 * 3_600_000; // Somebody who starts AEON every morning gets one every morning.

// What SQLite may leave beside a file when the program ends in the middle of something. It would spoil another file that
// takes the same name.
const BESIDE = ['-wal', '-shm', '-journal'];

export function removeData(file) {
  for (const beside of ['', ...BESIDE]) rmSync(file + beside, { force: true });
}

const two = (number) => String(number).padStart(2, '0');

// The time in a name is the one on the person's clock, with what it takes to work out the moment. The number goes up with
// every copy and tells which one came later: a clock says the same second to somebody quick, and an earlier one once it
// was set back.
function nameFor(reason, now, number) {
  const at = new Date(now);
  const ahead = -at.getTimezoneOffset();
  const zone = `${ahead < 0 ? '-' : '+'}${two(Math.floor(Math.abs(ahead) / 60))}${two(Math.abs(ahead) % 60)}`;
  return `aeon-${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}${zone}-${reason}-${number}.sqlite`;
}

function readName(name) {
  const [, day, hours, minutes, seconds, zoneHours, zoneMinutes, reason] = NAME.exec(name) ?? [];
  return day ? { name, reason, made_at: new Date(`${day}T${hours}:${minutes}:${seconds}${zoneHours}:${zoneMinutes}`).toISOString() } : null;
}

// Those from before there were numbers come first.
const numberOf = (name) => Number(NAME.exec(name)?.[8] ?? 0);

const count = (db, sql) => db.prepare(`SELECT COUNT(*) AS n FROM ${sql}`).get().n;

// stamp: which state of the data it is, so nobody keeps the same one twice. A file of an older version has none.
function lookInto(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const hasStamp = count(db, "sqlite_master WHERE name = 'changes'") > 0;
    return {
      residents: count(db, "residents WHERE status = 'active' AND id LIKE 'res!_%' ESCAPE '!'"), worlds: count(db, 'worlds'),
      stamp: hasStamp ? db.prepare('SELECT stamp FROM changes').get()?.stamp ?? null : null,
    };
  } finally {
    db.close();
  }
}

// Reads every page of a file, on a thread of its own because that takes a while for a large one. Without the journal of
// the original it stays a single file, also while somebody looks into it. A backup that was just being put back leaves a
// second set of tables behind, see src/store/twins.mjs: that is not what the person made, and only takes room.
const CHECK = `
  const { parentPort, workerData } = require('node:worker_threads');
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(workerData);
  const all = (sql) => db.prepare(sql).all().map((row) => Object.values(row)[0]);
  db.exec('PRAGMA journal_mode = DELETE');
  const [answer] = all('PRAGMA quick_check(1)');
  if (answer === 'ok') {
    const tables = all("SELECT name FROM sqlite_master WHERE type = 'table'");
    for (const name of tables) if (/^(next|last)_/.test(name)) db.exec('DROP TABLE ' + name);
    if (tables.includes('restoring')) db.exec('DELETE FROM restoring');
    try {
      if (all('PRAGMA freelist_count')[0] > all('PRAGMA page_count')[0] / 4) db.exec('VACUUM');
    } catch (error) {
      console.error(error.message); // Without the room to do that it stays larger, and is as good.
    }
  }
  db.close();
  parentPort.postMessage(answer);
`;

function isWhole(file) {
  return new Promise((resolve) => {
    const worker = new Worker(CHECK, { eval: true, workerData: file });
    worker.once('message', (answer) => resolve(answer === 'ok'));
    worker.once('error', () => resolve(false)); // It is no database at all.
  });
}

// Two people may ask for a copy at once, and a second AEON may use the same folder. So each copy has a name of its own while
// it is being made, with the number of the program that is at it.
let begun = 0;

function isAtWork(name) {
  const [, program] = /\.(\d+)-\d+\.unfinished/.exec(name) ?? [];
  try {
    return Boolean(program) && process.kill(Number(program), 0); // Zero stops nothing, it only asks.
  } catch (error) {
    return error.code === 'EPERM'; // It is there, and belongs to somebody else.
  }
}

// What Windows and SQLite say when there is no room left.
const isFull = (error) => error.code === 'ENOSPC' || error.errcode === 13;

export function openCopies(directory, now = Date.now) {
  const at = (name) => path.join(directory, name);
  const known = new Map();
  const remove = (name) => removeData(at(name));

  // One that another program has open right now goes next time.
  function removeIfFree(name) {
    try {
      remove(name);
    } catch (error) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
    }
  }

  // A copy never changes, so each is looked into once. null: it cannot be read, whatever its name says.
  function about(name) {
    if (!known.has(name)) {
      try {
        known.set(name, { size: statSync(at(name)).size, ...lookInto(at(name)) });
      } catch (error) {
        console.error(name, error.message);
        known.set(name, null);
      }
    }
    return known.get(name);
  }

  // Made while the clock was ahead. How old it really is nobody knows.
  const isAhead = (copy) => Date.parse(copy.made_at) > now();

  // The latest first, whatever the clock said when they were made. Among those without a number the ones from days that are
  // still to come are at the end.
  function list() {
    mkdirSync(directory, { recursive: true });
    const named = readdirSync(directory).map(readName).filter((copy) => copy && about(copy.name));
    return named.map((copy) => ({ ...copy, ...about(copy.name) }))
      .sort((left, right) => numberOf(right.name) - numberOf(left.name) || isAhead(left) - isAhead(right) || right.made_at.localeCompare(left.made_at));
  }

  // Under its own name only once it is complete, so a list never shows half of one. The others of its kind make room for it.
  function finish(unfinished, reason) {
    const name = nameFor(reason, now(), 1 + Math.max(0, ...readdirSync(directory).map(numberOf)));
    renameSync(at(unfinished), at(name));
    known.delete(name); // Somebody may have taken away the one that had this name.
    const others = list().filter((copy) => copy.reason === reason && copy.name !== name);
    for (const old of others.slice(KEPT[reason] - 1)) removeIfFree(old.name);
    return name;
  }

  function begin(reason) {
    mkdirSync(directory, { recursive: true });
    for (const name of readdirSync(directory)) if (name.includes('.unfinished') && !isAtWork(name)) removeIfFree(name);
    begun += 1;
    const unfinished = `${reason}.${process.pid}-${begun}.unfinished`;
    remove(unfinished);
    return unfinished;
  }

  // What was begun and did not work out goes, or it would keep the room somebody is about to look for. SQLite may still
  // have written a part of it.
  function giveUp(unfinished, error) {
    remove(unfinished);
    return isFull(error) ? new AeonError('disk_full') : error;
  }

  // Gone once it is closed.
  function borrow(unfinished) {
    const store = openSqliteStore(at(unfinished));
    return {
      file: at(unfinished), store,
      close() {
        store.close();
        remove(unfinished);
      },
    };
  }

  return {
    directory,
    kept: KEPT,
    list,

    // For openSqliteStore: `writeTo` puts a copy into a file at once.
    beforeUpdate(writeTo) {
      const unfinished = begin('before-update');
      try {
        writeTo(at(unfinished));
      } catch (error) {
        throw giveUp(unfinished, error);
      }
      finish(unfinished, 'before-update');
    },

    async make(store, reason) {
      const unfinished = begin(reason);
      try {
        await store.copyTo(at(unfinished));
        if (!await isWhole(at(unfinished))) throw new AeonError('data_damaged');
        return finish(unfinished, reason);
      } catch (error) {
        throw giveUp(unfinished, error);
      }
    },

    // Once a day, and only when something changed since the latest one.
    async isDue(store) {
      const [latest] = list();
      if (latest && !isAhead(latest) && now() - Date.parse(latest.made_at) < APART) return false;
      const state = await store.get('changes', { id: 'aeon' });
      return Boolean(state) && state.stamp !== latest?.stamp;
    },

    // Another copy of the copy, brought up to date with this program, to take the data from. The one in the folder stays.
    async open(name) {
      const unfinished = begin('opened');
      try {
        copyFileSync(at(name), at(unfinished));
        if (!await isWhole(at(unfinished))) throw new AeonError('copy_damaged');
        return borrow(unfinished);
      } catch (error) {
        throw giveUp(unfinished, error);
      }
    },

    // The data of this moment, for somebody who takes a while to read all of it.
    async lend(store) {
      const unfinished = begin('lent');
      try {
        await store.copyTo(at(unfinished));
        return borrow(unfinished);
      } catch (error) {
        throw giveUp(unfinished, error);
      }
    },

    // An empty database for `work`, to put something into and look at it.
    async tryOut(work) {
      const place = borrow(begin('tried'));
      try {
        return await work(place);
      } catch (error) {
        throw isFull(error) ? new AeonError('disk_full') : error;
      } finally {
        place.close();
      }
    },
  };
}
