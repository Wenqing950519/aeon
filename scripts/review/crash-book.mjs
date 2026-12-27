// What the writers of an experiment did, as far as somebody outside can know it, held against the data file afterwards.
import { DatabaseSync } from 'node:sqlite';
import { howMuch } from './crash-writers.mjs';
import { Refused } from './server.mjs';

export const isLate = (error) => error.code === 'ECONNRESET' || error.code === 'ECONNREFUSED' || error.message === 'cut off' || error.message === 'socket hang up';

// book: { last, confirmed }, which may come from an earlier run.
export function openBook(book) {
  const underway = new Set();
  return {
    underway,
    number: () => (book.last += 1),
    async write(description, call) {
      underway.add(description);
      try {
        const answer = await call();
        book.confirmed.push(description);
        underway.delete(description);
        return answer;
      } catch (error) {
        if (error instanceof Refused) underway.delete(description);
        throw error;
      }
    },
  };
}

// Does the same work over and over. state: { over, refused, problems }
export async function keepBusy(work, state) {
  while (!state.over) {
    try {
      await work();
    } catch (error) {
      // Refused is an answer too: an edit ends the visit of an AI, for example. The next try begins anew.
      if (error instanceof Refused && error.status < 500) state.refused += 1;
      else {
        if (!state.over || !isLate(error)) state.problems.push(error.message);
        return;
      }
    }
  }
}

// What was confirmed is there, and whatever nobody answered is there as a whole or not at all.
export function judgeWrites(file, { book, underway }) {
  const db = new DatabaseSync(file);
  try {
    const lost = book.confirmed.filter((write) => howMuch(db, write) !== 'whole');
    const open = underway.map((write) => ({ ...write, there: howMuch(db, write) }));
    // What was not confirmed but is there has to stay from now on, like everything else.
    book.confirmed.push(...open.filter(({ there }) => there === 'whole').map(({ there: _, ...write }) => write));
    return {
      open: open.map(({ kind, there }) => `${kind} ${there}`),
      problems: [...lost.map((write) => `不見了：${JSON.stringify(write)}`), ...open.filter(({ there }) => there === 'half').map((write) => `只做了一半：${JSON.stringify(write)}`)],
    };
  } finally {
    db.close();
  }
}
