// How to plug an AI in: the overview strip, one recipe in a drawer, and the browser the wizard uses.
// Everything is drawn from what the API returns, in its order.
import { copyField, notice, panel } from '../components.mjs';
import { openDrawer } from '../overlay.mjs';
import { fill, h } from '../ui.mjs';

const TEXT = {
  ways: '接法',
  unit: '種',
  promise: '紀元不屬於任何一家 AI，哪一家的都能接進來。',
  simple: '最簡單，自己動手貼',
  automatic: '最省事，AI 自己來領',
  tools: '照著工具一步步做',
  general: '任何 AI',
  placeholder: '步驟裡如果有鑰匙，現在只是示意文字。發一把鑰匙之後會自動填好。',
};
const COUNT = ['', '一', '兩', '三', '四', '五', '六', '七', '八', '九', '十'];

// The API lists the general ways from nothing to set up to fully automatic.
const split = (recipes) => ({ general: recipes.filter(({ group }) => group === 'general'), tools: recipes.filter(({ group }) => group !== 'general') });

const stepList = ({ steps, note }) => h('div.stack', null,
  note && notice({ text: note }),
  h('ol.recipe-steps', null, steps.map(({ text, copy }) => h('li', null, h('p', null, text), copy && copyField(copy)))));

const openRecipe = (recipe) => openDrawer({
  title: recipe.title,
  width: 580,
  body: h('div.stack', null, h('p.soft', null, recipe.summary), stepList(recipe), h('p.small.quiet', null, TEXT.placeholder)),
});

const opener = (selector, recipe, ...content) => h(selector, { type: 'button', 'data-focus': `recipe-${recipe.surface}`, onclick: () => openRecipe(recipe) }, content);

// The general ways on one line that runs from simple to automatic, and the specific tools under it.
export function recipeStrip(recipes) {
  const { general, tools } = split(recipes);
  return panel({
    title: general.length ? `${COUNT[general.length] ?? general.length}${TEXT.unit}${TEXT.ways}` : TEXT.ways,
    tools: [h('span.small.soft', null, TEXT.promise)],
    body: [
      general.length > 1 && h('div.ways-ends', null, h('span', null, TEXT.simple), h('span', null, TEXT.automatic)),
      general.length > 0 && h('div.ways', null, general.map((recipe) => opener('button.way', recipe, h('strong', null, recipe.title), h('span.clip-2', null, recipe.summary)))),
      tools.length > 0 && h('div.way-tools', null, h('span.quiet', null, TEXT.tools), tools.map((recipe) => opener('button.link', recipe, recipe.title))),
    ],
  });
}

// Titles on the left, the steps of the open recipe on the right.
export function recipeBrowser(recipes, first) {
  const content = h('div.recipe-open.scroll', { tabindex: 0 });
  const heads = new Map();
  function open(recipe) {
    for (const [other, node] of heads) node.setAttribute('aria-pressed', String(other === recipe));
    fill(content, h('p.soft', null, recipe.summary), stepList(recipe));
    content.scrollTop = 0;
  }
  const list = (label, items) => items.length > 0 && h('div', { role: 'group', 'aria-label': label }, h('span.tiny.quiet', null, label), items.map((recipe) => {
    const node = h('button', { type: 'button', onclick: () => open(recipe) }, recipe.title);
    heads.set(recipe, node);
    return node;
  }));
  const { general, tools } = split(recipes);
  const names = h('div.recipe-names.scroll', null, list(TEXT.general, general), list(TEXT.tools, tools));
  open(first ?? recipes[0]);
  return h('div.recipe-browser', null, names, content);
}
