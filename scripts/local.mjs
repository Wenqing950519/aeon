// Opens the local data folder. Shared by the server and the command-line scripts.
import { mkdirSync, renameSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAeon } from '../src/core/aeon.mjs';
import { AeonError } from '../src/core/errors.mjs';
import { StorageError } from '../src/store/schema.mjs';
import { openSqliteStore } from '../src/store/sqlite.mjs';
import { openCopies, removeData } from './copies.mjs';

const QUIET = 2_000;
const LATER = 60_000;

const TEXT = {
  damaged: (file) => `\n資料檔打不開，可能損壞了：${file}`,
  copy: ({ made_at: at, residents, worlds }) => `${new Date(at).toLocaleString('zh-TW', { dateStyle: 'medium', timeStyle: 'short' })} 的備份（${residents} 位居民、${worlds} 個世界）`,
  question: (copy) => `最近一份能用的是 ${copy}。\n之後的改變不在裡面。損壞的檔案會改名留著，不會刪掉。\n要放回這一份嗎？輸入 Y 再按 Enter 就放回去，直接按 Enter 就不動：`,
  nobody: (copy) => `最近一份能用的是 ${copy}。請在這台電腦上用 start.cmd 打開紀元，再決定要不要放回去。`,
  none: '找不到能用的備份。如果你另外存過備份檔，先把損壞的檔案改名，再打開紀元，到「設定」按「匯入備份」。',
  untouched: '沒有改動任何檔案。',
  back: (aside) => `放回去了。損壞的檔案留在：${aside}\n`,
};

// Why AEON stays closed although nothing is wrong with the data.
const KEPT_OUT = {
  in_use: (place) => `\n另一個程式正在使用資料檔，紀元沒有啟動：${place}\n先關掉那個程式，再打開紀元。`,
  no_access: (place) => `\n不能寫入放資料的地方，紀元沒有啟動：${place}\n請確認資料夾還在、不是唯讀，再打開紀元。`,
  full: (place) => `\n這台電腦的磁碟滿了，紀元沒有啟動。清出空間之後再打開就好，原本的資料都還在：${place}`,
};

class UnreadableData extends Error {}

class KeptOut extends Error {
  constructor(reason, place) {
    super(KEPT_OUT[reason](place));
  }
}

// Asked for each time: life-preview.mjs names its own folder after this file was loaded.
function findData() {
  const directory = path.resolve(fileURLToPath(new URL('..', import.meta.url)), process.env.AEON_DATA || '.local');
  try {
    mkdirSync(directory, { recursive: true });
  } catch (error) {
    throw new KeptOut(error.code === 'ENOSPC' ? 'full' : 'no_access', directory);
  }
  return { file: path.join(directory, 'aeon.sqlite'), copies: openCopies(path.join(directory, 'backups')) };
}

// SQLite takes a file without a single byte for a new database. When there are copies there was something in it, and
// opening it would look as if everybody were gone. A file that is not there at all is another matter: somebody took it away.
const lostAll = (file, copies) => statSync(file, { throwIfNoEntry: false })?.size === 0 && copies.list().length > 0;

function openData(file, copies) {
  if (lostAll(file, copies)) throw new UnreadableData(file);
  try {
    const store = openSqliteStore(file, { beforeUpdate: copies.beforeUpdate });
    if (store.isSound()) return store;
    store.close();
  } catch (error) {
    if (error instanceof AeonError && error.code === 'disk_full') throw new KeptOut('full', file);
    if (!(error instanceof StorageError)) throw error;
    if (error.reason !== 'damaged') throw new KeptOut(error.reason, file);
  }
  throw new UnreadableData(file);
}

// Soon after a write everything is in the main file, so somebody who copies only that one gets all of it. The same goes
// for what an AEON that was ended without warning left behind. Until it worked out it is tried again.
function settling(store) {
  let timer = null;
  const plan = (wait) => {
    timer ??= setTimeout(settle, wait).unref();
  };
  function settle() {
    timer = null;
    try {
      if (!store.settle()) plan(QUIET);
    } catch (error) {
      console.error(error.message); // On a full disk, for one. Nothing is lost: the writes stay where they are.
      plan(LATER);
    }
  }
  const thenSettle = (write) => async (...given) => {
    await write(...given);
    plan(QUIET);
  };
  settle();
  return {
    ...store, commit: thenSettle(store.commit), commitFrom: thenSettle(store.commitFrom),
    close() {
      clearTimeout(timer);
      store.close();
    },
  };
}

export function openLocalAeon() {
  const { file, copies } = findData();
  const store = settling(openData(file, copies));
  return { ctx: createAeon({ store, copies }), close: () => store.close() };
}

// The latest copy that can be used, and how to use it. The damaged file stays, under another name, because somebody may
// still get something out of it.
async function findRescue() {
  const { file, copies } = findData();
  for (const copy of copies.list()) {
    try {
      const { file: ready, store } = await copies.open(copy.name);
      store.close();
      return {
        copy,
        use() {
          const aside = `${file}.damaged-${Date.now()}`;
          renameSync(file, aside);
          removeData(file);
          renameSync(ready, file);
          return aside;
        },
      };
    } catch (error) {
      console.error(copy.name, error.message);
    }
  }
  return null;
}

// The page cannot help when the data does not open, so the window AEON runs in has to. say() shows a line there. ask()
// shows a question and resolves to the answer; it is null where nobody can answer. Resolves to null when AEON stays closed.
export async function openOrRescue({ say, ask }) {
  try {
    return openLocalAeon();
  } catch (error) {
    if (error instanceof KeptOut) {
      say(error.message);
      return null;
    }
    if (!(error instanceof UnreadableData)) throw error;
    say(TEXT.damaged(error.message));
  }
  const rescue = await findRescue();
  if (!rescue || !ask) {
    say(rescue ? TEXT.nobody(TEXT.copy(rescue.copy)) : TEXT.none);
    return null;
  }
  if (!/^\s*y/i.test(await ask(TEXT.question(TEXT.copy(rescue.copy))))) {
    say(TEXT.untouched);
    return null;
  }
  say(TEXT.back(rescue.use()));
  return openLocalAeon();
}
