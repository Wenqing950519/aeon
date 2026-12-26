// 使用說明: the manual in docs/guide.md, with a list of its sections that jumps to each one.
import { pageFrame } from '../components.mjs';
import { renderMarkdown } from '../markdown.mjs';
import { h } from '../ui.mjs';

const TEXT = { title: '使用說明', back: '設定', sections: '章節' };
const NEAR = 48;

async function render(ctx) {
  const { markdown } = await ctx.api.get('/guide', { signal: ctx.signal });
  // The page already shows the document's own title.
  const text = renderMarkdown(markdown.replace(/^# .*$/m, ''));
  const headings = [...text.querySelectorAll('h2')];
  const links = headings.map((heading) => h('button', { type: 'button', onclick: () => jump(heading) }, heading.textContent));
  const reader = h('div.guide-text.scroll', { tabindex: 0, 'aria-label': TEXT.title, onscroll: markCurrent }, text);

  // The last section is too short to reach the top, so the end of the text counts as being there.
  function markCurrent() {
    const top = reader.getBoundingClientRect().top + NEAR;
    const isAtEnd = reader.scrollTop + reader.clientHeight >= reader.scrollHeight - 2;
    const now = isAtEnd ? headings.at(-1) : headings.findLast((heading) => heading.getBoundingClientRect().top <= top);
    for (const [index, link] of links.entries()) {
      if (headings[index] === now) link.setAttribute('aria-current', 'true');
      else link.removeAttribute('aria-current');
    }
  }
  function jump(heading) {
    heading.scrollIntoView({ block: 'start' });
    heading.focus({ preventScroll: true });
    markCurrent();
  }
  for (const heading of headings) heading.tabIndex = -1;

  return pageFrame({
    title: TEXT.title,
    crumb: { label: TEXT.back, href: '#/settings' },
    body: h('div.guide', null, h('nav.guide-sections.scroll', { 'aria-label': TEXT.sections }, links), reader),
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
