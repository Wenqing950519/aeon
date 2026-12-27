// 名詞表: the words on screen first, then what engineers call them. The source is docs/glossary.md.
import { button, emptyState, pageFrame } from '../components.mjs';
import { renderMarkdown } from '../markdown.mjs';
import { h } from '../ui.mjs';

const TEXT = {
  title: '名詞表',
  back: '設定',
  filter: '找一個詞',
  engineers: '給工程師看的對照',
  nothing: '名詞表裡沒有這個詞。換個說法，或到使用說明裡找。',
  guide: '看使用說明',
  clear: '清除搜尋',
};

// The document's own title and introduction come before its first section; the introduction belongs with the engineering part.
function splitSections(markdown) {
  const [preface, first, ...rest] = markdown.split(/^(?=## )/m);
  return { first, engineering: [preface.replace(/^# .*$/m, ''), ...rest] };
}

const drawSection = (markdown) => h('section', null, renderMarkdown(markdown));

// Hides the rows that lack one of the words, then every section left without a row.
function applyFilter(root, words) {
  const isMatch = (row) => words.every((word) => row.textContent.toLowerCase().includes(word));
  let found = 0;
  for (const section of root.querySelectorAll('section')) {
    const matches = [...section.querySelectorAll('tbody tr')].filter((row) => {
      row.hidden = !isMatch(row);
      return !row.hidden;
    });
    section.hidden = words.length > 0 && matches.length === 0;
    found += matches.length;
  }
  return found;
}

async function render(ctx) {
  const { markdown } = await ctx.api.get('/glossary', { signal: ctx.signal });
  const { first, engineering } = splitSections(markdown);
  const divider = h('h2.glossary-divider', null, TEXT.engineers);
  const engineers = h('div', null, divider, engineering.map(drawSection));
  const search = h('input.input', { type: 'search', placeholder: TEXT.filter, 'aria-label': TEXT.filter, oninput: update });
  const nothing = h('div', { hidden: true }, emptyState({ text: TEXT.nothing, action: [button(TEXT.clear, { onclick: () => { search.value = ''; update(); search.focus(); } }), h('a.link', { href: '#/guide' }, TEXT.guide)] }));
  const body = h('div.glossary.scroll', { tabindex: 0, role: 'region', 'aria-label': TEXT.title }, drawSection(first), engineers, nothing);
  function update() {
    const found = applyFilter(body, search.value.toLowerCase().split(/\s+/).filter(Boolean));
    nothing.hidden = found > 0;
    engineers.hidden = !engineers.querySelector('section:not([hidden])');
    body.scrollTop = 0;
  }
  return pageFrame({ title: TEXT.title, crumb: { label: TEXT.back, href: '#/settings' }, actions: [search], body });
}

export default {
  id: 'glossary',
  parent: 'settings',
  route: '/glossary',
  title: TEXT.title,
  styles: 'admin',
  render,
};
