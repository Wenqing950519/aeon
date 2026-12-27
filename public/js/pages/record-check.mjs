// The answer to 檢查紀錄, for a world's own record, for a backup and for a file the admin picked.
import { button, rows } from '../components.mjs';
import { markIcon } from '../icons.mjs';
import { openOverlay } from '../overlay.mjs';
import { h } from '../ui.mjs';

const TEXT = { close: '關閉' };
const CHECK_MARK = { passed: ['done', 'done'], failed: ['critical', 'red'], skipped: ['stopped', 'waiting'], unconfirmed: ['attention', 'amber'] };

function conclusion({ ok, kind, confirmed }) {
  if (!ok) return 'failed';
  return confirmed || kind === 'backup' ? 'passed' : 'unconfirmed';
}

function checkLine({ status, message }) {
  const [shape, tone] = CHECK_MARK[status];
  return h('li', null, h(`span.mark.t-${tone}`, null, markIcon(shape)), h('span.small.grow', null, message));
}

// result: the answer of POST /api/verify, or one that looks like it. about: which file or world it is, when the page does
// not say. action(close): a button for what comes next.
export function showRecordCheck(result, { title, about, action }) {
  const [shape, tone] = CHECK_MARK[conclusion(result)];
  openOverlay({
    title, width: 520,
    body: h('div.stack', null,
      about && h('p.check-about.soft.small', null, about),
      h(`p.check-result.mark.t-${tone}`, null, markIcon(shape), result.summary),
      result.checks.length > 0 && rows(result.checks.map(checkLine), { tight: true })),
    foot: ({ close }) => [button(TEXT.close, { onclick: close }), action && action(close)],
  });
}
