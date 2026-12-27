// 使用說明: the manual in docs/guide.md, with a list of its sections that jumps to each one.
import { pageFrame } from '../components.mjs';
import { renderMarkdown } from '../markdown.mjs';
import { h } from '../ui.mjs';
import { PLACES, splitPlaces } from './guide-places.mjs';

const TEXT = { title: '使用說明', back: '設定', sections: '章節' };
const NEAR = 48;

const linkPart = (part, index) => (index % 2 ? h('a.link', { href: part === '圖書館' ? '?space=daily#/library' : `#${PLACES[part]}` }, part) : part);

function linkPlaces(text) {
  const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) node.replaceWith(...splitPlaces(node.data).map(linkPart));
}

async function render(ctx) {
  const { markdown } = await ctx.api.get('/guide', { signal: ctx.signal });
  // The page already shows the document's own title.
  const text = renderMarkdown(markdown.replace(/^# .*$/m, ''));
  linkPlaces(text);
  const headings = [...text.querySelectorAll('h2')];
  const links = headings.map((heading) => h('button', { type: 'button', onclick: () => jump(heading) }, heading.textContent));
  const list = h('nav.guide-sections.scroll', { 'aria-label': TEXT.sections }, links);
  const reader = h('div.guide-text.scroll', { tabindex: 0, role: 'region', 'aria-label': TEXT.title }, text);

  // The list stands beside the text, or on a narrow screen as one row above it, and then the whole page scrolls.
  // The last section is too short to reach the top, so the end of the text counts as being there.
  function markCurrent() {
    const frame = reader.getBoundingClientRect();
    const row = list.getBoundingClientRect();
    const isRow = row.right > frame.left;
    const top = (isRow ? row.bottom : frame.top) + NEAR;
    const isAtEnd = reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 2 && frame.bottom <= innerHeight;
    const now = isAtEnd ? headings.at(-1) : headings.findLast((heading) => heading.getBoundingClientRect().top <= top);
    for (const [index, link] of links.entries()) {
      if (headings[index] !== now) link.removeAttribute('aria-current');
      else if (!link.hasAttribute('aria-current')) {
        link.setAttribute('aria-current', 'true');
        if (isRow) list.scrollTo({ left: link.offsetLeft - list.offsetLeft });
      }
    }
  }
  function jump(heading) {
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
    markCurrent();
  }
  for (const heading of headings) heading.tabIndex = -1;
  document.addEventListener('scroll', ({ target }) => target !== list && markCurrent(), { capture: true, passive: true, signal: ctx.signal });

  return pageFrame({
    title: TEXT.title,
    crumb: { label: TEXT.back, href: '#/settings' },
    body: h('div.guide', null, list, reader),
  });
}

export default {
  id: 'guide',
  parent: 'settings',
  route: '/guide',
  title: TEXT.title,
  styles: 'guide',
  render,
};
