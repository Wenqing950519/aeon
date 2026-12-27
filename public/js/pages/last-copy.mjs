// Which text was copied last for a task or a round. An AI takes its time, and until its answer is there the page may have
// been closed, or may show a newer text. Only this browser knows it; `basis` is what the text was made from.
import { spaceId } from '../space.mjs';

const KEY = `aeon-copied:${spaceId}`;
const MOST = 30;
let pageOnly = false;
let here = {}; // Where a browser keeps nothing, the page still knows until it is closed.

function read() {
  if (pageOnly) return here;
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    return here;
  }
}

function keep(copies) {
  here = Object.fromEntries(Object.entries(copies).slice(-MOST));
  try {
    localStorage.setItem(KEY, JSON.stringify(here));
    pageOnly = false;
  } catch {
    // Full or not allowed. Then it is only known here.
    pageOnly = true;
  }
}

export const copiedFor = (id) => read()[id] ?? null;

export function forgetCopy(id) {
  const { [id]: _, ...others } = read();
  keep(others);
}

export function rememberCopy(id, basis) {
  forgetCopy(id); // The newest stands last.
  keep({ ...read(), [id]: basis });
}
