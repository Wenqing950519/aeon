// What a person could trip over on a page: colours too close to each other, controls without a name or too small to hit,
// parts that are cut off, lists that only a mouse can scroll, and text that was never meant for people.
// `ui_pages.py` puts this file into every page it opens. The first part needs no page and has its own test.
const SHARES = [0.2126, 0.7152, 0.0722];

const light = (value) => (value / 255 <= 0.04045 ? value / 255 / 12.92 : ((value / 255 + 0.055) / 1.055) ** 2.4);
const brightness = (colour) => SHARES.reduce((sum, share, index) => sum + share * light(colour[index]), 0);

// A colour with its opacity, [red, green, blue, 0 to 1], on top of an opaque one.
export const over = ([red, green, blue, opacity], below) => [red, green, blue].map((value, index) => value * opacity + below[index] * (1 - opacity));

export function contrast(front, back) {
  const [more, less] = [brightness(front), brightness(back)].sort((one, other) => other - one);
  return (more + 0.05) / (less + 0.05);
}

// kind, words, and whether the word list itself may show them
const NOT_FOR_PEOPLE = [
  ['內部代號', /\b(?:res|wld|tsk|key|lsn|alt|evt|copy|lab|snap|visit)_[a-z2-7]{6,}/],
  ['程式的字', /\bundefined\b|\bnull\b|\bNaN\b|\[object |\bInvalid Date\b|Error:/],
  ['舊的用詞', /開放生活|開放探索|自主探索|接手文字|待接手|已接手|生活鑰匙|任務鑰匙|手動轉貼|純聊天服務|生活設定/, true],
  ['工程用語', /版本號|雜湊|租約|權限範圍|參數|伺服器端|資料庫|後端|前端|端點|佇列|並行|逾時|序列化/, true],
];

export const wrongWords = (text, { inWordList = false } = {}) => NOT_FOR_PEOPLE
  .filter(([, , isExplained]) => !(inWordList && isExplained))
  .flatMap(([kind, words]) => (words.test(text) ? [`${kind}「${text.match(words)[0]}」`] : []));

const CONTROLS = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role="tab"], [role="switch"], [role="menuitem"], [role="checkbox"]';
const LEAST = 24; // WCAG 2.2, 2.5.8

const isShown = (node) => node.checkVisibility({ opacityProperty: true, visibilityProperty: true });
const isOff = (node) => node.closest(':disabled, [aria-disabled="true"]') !== null;
const isTiny = ({ width, height }) => width <= 1 || height <= 1; // Only for people who listen to the page.
const textOf = (node) => (node?.textContent ?? '').replaceAll(/\s+/g, ' ').trim();
const shorten = (text) => (text.length > 24 ? `${text.slice(0, 24)}…` : text);
const listOf = (value) => (typeof value === 'string' ? value : '').split(/\s+/).filter(Boolean);

function where(node) {
  const kinds = [node.localName, ...listOf(node.getAttribute('class')).slice(0, 2)].join('.');
  return `${kinds}「${shorten(textOf(node) || node.getAttribute('aria-label') || node.getAttribute('name') || '')}」`;
}

const colours = new Map();

function readColour(value) {
  if (!colours.has(value)) {
    const paper = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }).getContext('2d');
    paper.fillStyle = value;
    paper.fillRect(0, 0, 1, 1);
    const [red, green, blue, opacity] = paper.getImageData(0, 0, 1, 1).data;
    colours.set(value, [red, green, blue, opacity / 255]);
  }
  return colours.get(value);
}

// The colour behind an element, or null when a picture is there and nobody can tell from the styles.
function behind(node) {
  const layers = [];
  for (let at = node; at; at = at.parentElement) {
    const { backgroundColor, backgroundImage } = getComputedStyle(at);
    if (backgroundImage !== 'none') return null;
    layers.push(readColour(backgroundColor));
    if (layers.at(-1)[3] === 1) break;
  }
  return layers.reduceRight((below, layer) => over(layer, below), [255, 255, 255]);
}

function pale(node, colour, back, least) {
  if (!back) return null;
  const found = contrast(over(readColour(colour), back), back);
  return found < least - 0.005 ? `${where(node)} 對比 ${found.toFixed(2)}，要 ${least}` : null;
}

function paleText(node) {
  const { color, fill, fontSize, fontWeight } = getComputedStyle(node);
  const size = Number.parseFloat(fontSize);
  const isLarge = size >= 24 || (size >= 18.66 && Number(fontWeight) >= 700);
  return pale(node, node instanceof SVGElement ? fill : color, behind(node), isLarge ? 3 : 4.5);
}

function* textHolders(place) {
  const walk = document.createTreeWalker(place, NodeFilter.SHOW_TEXT);
  const seen = new Set();
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const holder = node.parentElement;
    if (seen.has(holder) || !node.data.trim()) continue;
    seen.add(holder);
    if (isShown(holder) && !isTiny(holder.getBoundingClientRect())) yield holder;
  }
}

function checkText(place) {
  const holders = [...textHolders(place)];
  const own = (node) => [...node.childNodes].filter(({ nodeType }) => nodeType === Node.TEXT_NODE).map(({ data }) => data).join(' ');
  return [
    ...holders.filter((node) => !isOff(node)).map(paleText).filter(Boolean).map((found) => `看不清楚：${found}`),
    ...holders.filter((node) => !node.closest('pre, code')).flatMap((node) => wrongWords(own(node), { inWordList: node.closest('.glossary') !== null }).map((found) => `不該出現的字：${found} 在 ${where(node)}`)),
  ];
}

// The outline of a field is what shows that something can be typed there.
function checkOutlines(place) {
  return [...place.querySelectorAll('input:not([type="hidden"], [type="checkbox"], [type="radio"], [type="range"], [type="file"]), select, textarea')]
    .filter((node) => isShown(node) && !isOff(node))
    .map((node) => pale(node, getComputedStyle(node).borderBottomColor, behind(node.parentElement), 3)).filter(Boolean).map((found) => `框線看不清楚：${found}`);
}

function nameOf(node) {
  const pointed = listOf(node.getAttribute('aria-labelledby')).map((id) => textOf(document.getElementById(id))).join(' ');
  const labels = [...(node.labels ?? [])].map(textOf).join(' ');
  return [pointed, node.getAttribute('aria-label'), labels, textOf(node), node.querySelector('img[alt]')?.alt, node.title].find((name) => name?.trim()) ?? '';
}

// A part that only takes the keyboard to be scrolled has to say what it is, or somebody who listens hears nothing.
const OF_ITSELF = ['article', 'nav', 'section', 'tr'];
const isSilent = (node) => !(node.role || OF_ITSELF.includes(node.localName)) || !nameOf(node);

function checkNames(place, controls) {
  const seen = (node) => shorten(textOf(node)).replaceAll(/[\s\d…]/g, '');
  const ids = [...document.querySelectorAll('[id]')].map(({ id }) => id);
  return [
    ...controls.filter((node) => !nameOf(node)).map((node) => `沒有名字：${where(node)}`),
    ...controls.filter((node) => node.localName !== 'select' && node.hasAttribute('aria-label') && seen(node) && !nameOf(node).replaceAll(/\s/g, '').includes(seen(node))).map((node) => `看到的字和報讀的名字不同：${where(node)} 報讀「${nameOf(node)}」`),
    ...[...place.querySelectorAll('img:not([alt])')].map((node) => `圖片沒有說明：${where(node)}`),
    ...new Set(ids.filter((id, index) => ids.indexOf(id) !== index).map((id) => `重複的編號：${id}`)),
    ...[...place.querySelectorAll('[tabindex="0"]')].filter((node) => isShown(node) && !node.matches(CONTROLS) && isSilent(node)).map((node) => `按得到，但報讀軟體不會說是什麼：${where(node)}`),
  ];
}

const middle = ({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 });
const isClose = (one, other) => Math.hypot(one.x - other.x, one.y - other.y) < LEAST;

// A small control is fine when a circle around it touches no other one, or when it is a word inside a sentence.
function checkSizes(controls) {
  const target = (node) => (node.labels?.length && node.matches('[type="checkbox"], [type="radio"]') ? node.labels[0] : node);
  const places = controls.filter((node) => !isTiny(target(node).getBoundingClientRect())).map((node) => ({ node, box: target(node).getBoundingClientRect() }));
  const isWord = (node) => getComputedStyle(node).display === 'inline' && textOf(node.parentElement) !== textOf(node);
  return places.filter(({ node, box }) => Math.min(box.width, box.height) < LEAST - 0.5 && !isWord(node)
    && places.some((other) => other.node !== node && isClose(middle(box), middle(other.box))))
    .map(({ node, box }) => `太小，容易按錯：${where(node)} ${Math.round(box.width)}×${Math.round(box.height)}`);
}

const rolls = (value) => value === 'auto' || value === 'scroll';
const isAcross = (node) => node.scrollWidth > node.clientWidth + 1;
const isDown = (node) => node.scrollHeight > node.clientHeight + 1;

function scrolls(node) {
  const { overflowX, overflowY } = getComputedStyle(node);
  return (rolls(overflowX) && isAcross(node)) || (rolls(overflowY) && isDown(node));
}

function isCut(node) {
  const { overflowX, overflowY, textOverflow, webkitLineClamp } = getComputedStyle(node);
  if (webkitLineClamp !== 'none' || textOverflow === 'ellipsis' || isTiny(node.getBoundingClientRect())) return false;
  const holds = (value) => value === 'hidden' || value === 'clip';
  return (holds(overflowX) && isAcross(node)) || (holds(overflowY) && node.scrollHeight > node.clientHeight + 2);
}

function checkRoom(place) {
  const nodes = [...place.querySelectorAll('*')].filter((node) => !(node instanceof SVGElement) && isShown(node));
  const root = document.documentElement;
  const sheets = [root, ...nodes.filter((node) => node.matches('.sheet, .page, .page-body, .overlay-body'))];
  const reaches = (node) => node.tabIndex >= 0 || [...node.querySelectorAll(`${CONTROLS}, [tabindex="0"]`)].some((inner) => inner.tabIndex >= 0 && isShown(inner));
  return [
    ...sheets.filter(isAcross).map((node) => `比畫面寬：${where(node).split('「')[0]} ${node.scrollWidth}，畫面 ${node.clientWidth}`),
    ...nodes.filter((node) => node !== document.body && isCut(node) && textOf(node)).map((node) => `被切掉：${where(node)}`),
    ...nodes.filter((node) => scrolls(node) && !reaches(node)).map((node) => `鍵盤捲不動：${where(node)}`),
  ];
}

function checkOrder(isDialog) {
  if (isDialog) return [];
  const levels = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6')].filter(isShown).map((node) => ({ node, level: Number(node.localName[1]) }));
  const firsts = levels.filter(({ level }) => level === 1).length;
  return [
    firsts !== 1 && `大標題應該剛好一個，這裡有 ${firsts} 個`,
    ...levels.filter(({ level }, index) => index > 0 && level > levels[index - 1].level + 1).map(({ node }) => `標題跳級：${where(node)}`),
    document.querySelectorAll('main').length !== 1 && '沒有標出主要內容（main）',
    !document.documentElement.lang.startsWith('zh') && '沒有標出語言',
    !document.title.trim() && '分頁沒有標題',
  ].filter(Boolean);
}

const openDialog = () => [...document.querySelectorAll('dialog[open]')].at(-1);
const controlsIn = (place) => [...place.querySelectorAll(CONTROLS)].filter((node) => isShown(node) && !node.closest('[inert], [aria-hidden="true"]'));

function whatIsWrong() {
  const dialog = openDialog();
  const place = dialog ?? document.body;
  const controls = controlsIn(place);
  return [...new Set([...checkText(place), ...checkOutlines(place), ...checkNames(place, controls), ...checkSizes(controls), ...checkRoom(place), ...checkOrder(Boolean(dialog))])];
}

// Where the keyboard is now: which control, whether one can see it, and whether something lies on top of it.
const hasRing = ({ outlineStyle, outlineWidth, boxShadow }) => (outlineStyle !== 'none' && Number.parseFloat(outlineWidth) >= 1) || boxShadow !== 'none';

// What takes the keyboard without being a control: a row that opens, a chart, a part that scrolls. Counted from -1 down.
const others = new Map();
function placeOf(node) {
  const place = controlsIn(document.body).indexOf(node);
  if (place >= 0) return place;
  if (!others.has(node)) others.set(node, -1 - others.size);
  return others.get(node);
}

function whereIsFocus() {
  const node = document.activeElement;
  if (!node || node === document.body) return null;
  const seen = isTiny(node.getBoundingClientRect()) || getComputedStyle(node).opacity === '0' ? (node.labels?.[0] ?? node.parentElement) : node;
  const shown = [seen, ...seen.querySelectorAll('*')].some((part) => hasRing(getComputedStyle(part)));
  const { x, y } = middle(seen.getBoundingClientRect());
  const top = document.elementFromPoint(x, y);
  return { place: placeOf(node), name: where(node), shown, covered: Boolean(top) && !seen.contains(top) && !top.contains(seen) };
}

// Controls the Tab key has to reach. In a group of tabs or choices the arrows move on, so one of them is enough.
const waitsForArrows = (node) => node.matches('[type="radio"]') || (node.role && node.tabIndex < 0 && node.parentElement.querySelector('[tabindex="0"]') !== null);
// The name in a row of a list, for a mouse to open in another tab. The keyboard stops at the row, and Enter opens the same.
const isForTheMouse = (node) => node.matches('a[tabindex="-1"]') && node.closest('tr[tabindex="0"]') !== null;
const whatTabReaches = () => controlsIn(document.body).map((node, place) => ({ place, name: where(node), skip: isOff(node) || waitsForArrows(node) || isForTheMouse(node) }));
const countStops = () => controlsIn(document.body).length + document.querySelectorAll('[tabindex="0"]').length;

// What can be pressed on this page, and whether anything at all came of pressing it.
const whatCanBePressed = () => [...document.querySelectorAll('main :is(button, summary, [role="switch"])')].filter((node) => isShown(node) && !isOff(node) && !node.closest('dialog'));
const pressNames = () => whatCanBePressed().map(where);

// Some answers are no change of the page: the window for printing, a switch that moves, a field the browser points at.
function startWatching() {
  const switches = () => [...document.querySelectorAll('input')].map(({ checked }) => checked).join();
  const seen = { address: location.href, changes: 0, switches: switches() };
  globalThis.print = () => { seen.changes += 1; };
  new MutationObserver((changes) => { seen.changes += changes.filter(({ attributeName }) => !['disabled', 'aria-busy'].includes(attributeName)).length; })
    .observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  globalThis.whatChanged = () => seen.changes > 0 || location.href !== seen.address || switches() !== seen.switches || document.activeElement.matches(':invalid');
}

// WCAG 2.2, 1.4.12: somebody who needs more room between the lines and letters sets it, and nothing may be lost.
const spread = () => document.head.append(Object.assign(document.createElement('style'), {
  textContent: '* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important; } p { margin-block-end: 2em !important; }',
}));

const whatIsLost = () => checkRoom(document.body);

const isInDialog = () => Boolean(openDialog()?.contains(document.activeElement));

if (globalThis.document) Object.assign(globalThis, { whatIsWrong, whereIsFocus, whatTabReaches, countStops, whatCanBePressed, pressNames, startWatching, spread, whatIsLost, isInDialog });
