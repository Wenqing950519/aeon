import { button } from '../components.mjs';
import { openOverlay } from '../overlay.mjs';
import { h } from '../ui.mjs';

const WORDS = {
  clear: '正在準備試著還原',
  read: '正在讀取備份',
  check: '正在檢查備份',
};

export async function withBackupProgress(title, about, work, { canStop = true, starting = canStop ? WORDS.clear : '正在放回這份備份' } = {}) {
  const words = h('p.soft', { role: 'status' }, starting);
  const bar = h('progress', { 'aria-label': '備份進度' });
  const closed = new AbortController();
  const dialog = openOverlay({
    title, width: 480,
    body: h('div.stack', null, about && h('p.small.soft', null, about), words, bar),
    foot: canStop && (({ close }) => button('取消', { onclick: close })),
    onClose: () => closed.abort(),
  });
  if (!canStop) dialog.lock();
  function show({ stage, from, size, done, total }) {
    if (closed.signal.aborted) return;
    if (WORDS[stage] && WORDS[stage] !== words.textContent) words.textContent = WORDS[stage];
    const [value, max] = stage === 'read' ? [from, size] : [done, total];
    if (max > 0) {
      bar.setAttribute('max', max);
      bar.setAttribute('value', value);
    } else {
      bar.removeAttribute('value');
    }
  }
  try {
    return await work({ show, isStopped: () => closed.signal.aborted, signal: closed.signal });
  } catch (error) {
    if (canStop && closed.signal.aborted) return null;
    throw error;
  } finally {
    dialog.close();
  }
}
