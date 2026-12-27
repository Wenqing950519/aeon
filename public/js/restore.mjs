// The server decides which part of a backup it needs and when the whole backup is ready.
const PATH = '/aeon/restore';
const HEAD = 64 * 1024;
const IN_LINES = /^\{"format":"aeon-backup-[56]","exported_at":"[^"]*","tables":\{\n/;
const BACKUP = /"format"\s*:\s*"aeon-backup-\d+"/;
const PASSING = new Set(['unreachable', 'unreadable', 'busy', 'internal']);
const WAITS = [1000, 2000, 4000, 8000, 15_000];
const TERMINAL = ['ready', 'refused', 'gone', 'tidy', 'done'];

export async function kindOf(file) {
  const head = await file.slice(0, HEAD).text();
  if (IN_LINES.test(head)) return 'lines';
  return BACKUP.test(head) ? 'whole' : 'other';
}

const address = (id, action) => PATH + '/' + id + '/' + action;
const next = (api, id) => () => api.post(address(id, 'next'));
const never = () => false;

async function persist(work, askAgain, isStopped = never, waits = WAITS) {
  if (isStopped()) return null;
  try {
    return await work();
  } catch (error) {
    const [wait, ...later] = waits;
    if (isStopped()) return null;
    if (!PASSING.has(error.code) || !wait) throw error;
    await new Promise((resolve) => { setTimeout(resolve, wait); });
    return persist(askAgain, askAgain, isStopped, later);
  }
}

async function goOn(api, first, { ends, file, show = () => {}, isStopped = never }) {
  let current = first;
  while (current && !isStopped() && !ends.includes(current.stage)) {
    show(current);
    const { id, stage, from, take } = current;
    const step = next(api, id);
    const send = stage === 'read' ? () => api.post(address(id, 'part?from=' + from), file.slice(from, from + take)) : step;
    current = await persist(send, step, isStopped);
  }
  return isStopped() ? null : current;
}

// Cleanup can continue on the server after a window goes away.
export async function giveUp(api, id) {
  const stop = () => api.post(address(id, 'stop'));
  try {
    let current = await persist(stop, stop);
    while (!['done', 'gone'].includes(current.stage)) {
      const step = ['stop', 'tidy'].includes(current.stage) ? next(api, id) : stop;
      current = await persist(step, step);
    }
    return current;
  } catch {
    return null;
  }
}

export async function bringIn(api, file, { kind, show, isStopped: cancelled = never, signal }) {
  const isStopped = () => signal?.aborted || cancelled();
  if (isStopped()) return null;
  const first = kind === 'lines' ? await api.post(PATH, { size: file.size }) : await api.post(PATH + '/whole', file);
  let found = null;
  let stopping = false;
  const stop = () => {
    if (stopping || !first.id) return;
    stopping = true;
    void giveUp(api, first.id);
  };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    found = await goOn(api, first, { ends: TERMINAL, file, show, isStopped });
    return found;
  } finally {
    signal?.removeEventListener('abort', stop);
    if (found?.stage !== 'ready') stop();
  }
}

export function readPreview(api, id) {
  const step = next(api, id);
  return persist(step, step);
}

export function putBack(api, id, replace, seen) {
  const finish = () => api.post(address(id, 'finish'), { replace, seen });
  return persist(finish, finish);
}

export const clearUp = (api, answer) => goOn(api, answer, { ends: ['done', 'gone'] });
