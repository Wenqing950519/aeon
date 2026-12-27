import { validateReplay } from './replay-schema.mjs';

const POLL_INTERVAL = 10000;
const REQUEST_TIMEOUT = 5000;
const SUSPENDED = Symbol('suspended');

export function createReplayFeed({ url, onReplay, onError, request = fetch }) {
  const embedded = url.startsWith('data:');
  let started = false;
  let visible = false;
  let destroyed = false;
  let timer;
  let current;

  const canRead = () => visible && !destroyed && (!embedded || !started);

  async function read() {
    if (current || !canRead()) return;
    started = true;
    const controller = new AbortController();
    const { signal } = controller;
    current = controller;
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
      const response = await request(url, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error', signal });
      if (!response.ok) throw new Error('Replay unavailable');
      const replay = validateReplay(await response.json());
      signal.throwIfAborted();
      if (!replay) throw new Error('Invalid replay');
      onReplay(replay, embedded ? 'file' : 'online');
    } catch {
      if (signal.reason !== SUSPENDED) onError();
    } finally {
      clearTimeout(timeout);
      current = undefined;
      if (signal.reason === SUSPENDED && canRead()) void read();
    }
  }

  function schedule() {
    if (embedded || !canRead()) return;
    timer = setTimeout(() => {
      schedule();
      void read();
    }, POLL_INTERVAL);
  }

  function setVisible(next) {
    if (visible === next || destroyed) return;
    visible = next;
    if (visible) {
      schedule();
      void read();
    } else {
      clearTimeout(timer);
      if (!embedded) current?.abort(SUSPENDED);
    }
  }

  function destroy() {
    setVisible(false);
    destroyed = true;
    current?.abort(SUSPENDED);
  }

  return { setVisible, destroy };
}
