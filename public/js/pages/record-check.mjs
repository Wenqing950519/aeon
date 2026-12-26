// The answer to 檢查紀錄, for a world's own record and for a file the admin picked.
import { button, rows } from '../components.mjs';
import { markIcon } from '../icons.mjs';
import { openOverlay } from '../overlay.mjs';
import { h } from '../ui.mjs';

const TEXT = { close: '關閉' };
const CHECK_MARK = { passed: ['done', 'done'], failed: ['critical', 'red'], skipped: ['stopped', 'waiting'] };

function checkLine({ status, message }) {
  const [shape, tone] = CHECK_MARK[status];
  return h('li', null, h(`span.mark.t-${tone}`, null, markIcon(shape)), h('span.small.grow', null, message));
}

// result: the answer of POST /api/verify. about: which file or world it is, when the page does not say.
export function showRecordCheck(result, { title, about }) {
  const [shape, tone] = CHECK_MARK[result.ok ? 'passed' : 'failed'];
  openOverlay({
    title, width: 520,
    body: h('div.stack', null,
      about && h('p.soft.small.clip', { title: about }, about),
      h(`p.check-result.mark.t-${tone}`, null, markIcon(shape), result.summary),
      rows(result.checks.map(checkLine), { tight: true })),
    foot: ({ close }) => button(TEXT.close, { onclick: close }),
  });
}
