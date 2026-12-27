import { isAbort } from '../api.mjs';
import { button, errorState, loading } from '../components.mjs';
import { openOverlay } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';

export const pageLabel = (page, pages) => `第 ${page} / ${pages} 頁`;

export function readBook({ api }, book) {
  const leave = new AbortController();
  const content = h('div.library-preview');
  const stamp = h('span.num', { role: 'status' });
  let page = 0;
  let pages = book.pages;
  const previous = button('上一頁', { icon: 'back', onclick: (node) => read(page - 1, [node, next]) });
  const next = button('下一頁', { icon: 'forward', onclick: (node) => read(page + 1, [node, previous]) });
  const overlay = openOverlay({
    title: book.title,
    width: 660,
    body: h('div.library-reader.stack', null,
      h('p.small.soft', null, '這是管理員的預覽，居民的閱讀進度只記錄他們自己的閱讀。'), content),
    foot: h('div.library-pages.row-wide', null, previous, stamp, next),
    onClose: () => leave.abort(),
  });

  async function read(wanted, controls = []) {
    content.setAttribute('aria-busy', 'true');
    previous.disabled = true;
    next.disabled = true;
    fill(content, loading());
    try {
      const result = await api.get(`/library/${encodeURIComponent(book.id)}`, { query: { page: wanted }, signal: leave.signal });
      if (leave.signal.aborted) return;
      page = result.page;
      pages = result.book.pages;
      fill(content, h('p.library-text.prose', null, result.text));
      fill(stamp, pageLabel(page, pages));
      overlay.node.querySelector('.overlay-body').scrollTop = 0;
    } catch (error) {
      if (!isAbort(error) && !leave.signal.aborted) fill(content, errorState(error, () => read(wanted)));
    } finally {
      content.removeAttribute('aria-busy');
      previous.disabled = page <= 1;
      next.disabled = page === 0 || page >= pages;
      if (!leave.signal.aborted && document.activeElement === document.body) controls.find((control) => !control.disabled)?.focus({ preventScroll: true });
    }
  }

  read(1);
}
