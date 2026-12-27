// As much of a web page as the interface needs to run without a browser, so that a test can press things, see what
// comes of it and where the keyboard is. It draws nothing and knows no sizes: how something looks is for the browser tests.
let page = null;

const camel = (name) => name.replace(/-(\w)/g, (_, letter) => letter.toUpperCase());
const REFLECTED = ['id', 'title', 'type', 'name', 'href', 'src', 'min', 'max', 'htmlFor', 'dateTime', 'placeholder', 'open', 'hidden', 'multiple', 'width', 'height'];
const ATTRIBUTE = { htmlFor: 'for', dateTime: 'datetime' };
const SWITCHES = ['open', 'hidden', 'multiple'];

// One part of a selector without spaces: tag, #id, .class, [attribute], [attribute="value"], :is(...), :not(...)
function readPart(selector) {
  const inner = [];
  const plain = selector.replace(/:(is|not)\(([^)]*)\)/g, (_, kind, list) => { inner.push([kind === 'is', readSelector(list)]); return ''; }).replace(/:[\w-]+/g, '');
  const wants = [...plain.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:([\^*]?)="([^"]*)")?\]/g)].map(([, id, name, attribute, how, value]) => {
    if (id) return (node) => node.getAttribute('id') === id;
    if (name) return (node) => node.classes.includes(name);
    if (value === undefined) return (node) => node.hasAttribute(attribute);
    const compare = { '': (has) => has === value, '^': (has) => has?.startsWith(value), '*': (has) => has?.includes(value) }[how];
    return (node) => compare(node.getAttribute(attribute));
  });
  const [tag] = plain.match(/^[\w-]*/);
  return (node) => (!tag || tag === node.localName) && wants.every((want) => want(node)) && inner.every(([should, list]) => list(node) === should);
}

function readPath(path) {
  const [last, ...rest] = path.trim().split(/\s+(?![^([]*[)\]])/).filter((part) => part !== '>').reverse().map(readPart);
  return (node) => {
    if (!last(node)) return false;
    let above = node.parent;
    for (const part of rest) {
      while (above && !part(above)) above = above.parent;
      if (!above) return false;
      above = above.parent;
    }
    return true;
  };
}

// Pages ask for the same few selectors over and over, so each is taken apart once.
const known = new Map();
function readSelector(selector) {
  if (!known.has(selector)) {
    const paths = selector.split(/,(?![^(]*\))/).map(readPath);
    known.set(selector, (node) => paths.some((path) => path(node)));
  }
  return known.get(selector);
}

// What an element and a piece of text have in common: a place among others.
class Member extends EventTarget {
  parent = null;
  get parentElement() { return this.parent; }
  get isConnected() { return this === page.documentElement || Boolean(this.parent?.isConnected); }
  remove() {
    if (this.parent) this.parent.parts = this.parent.parts.filter((part) => part !== this);
    this.parent = null;
  }
  replaceWith(...next) { const { parent } = this; parent.replaceChildren(...parent.parts.flatMap((part) => (part === this ? next : [part]))); }
}

class Words extends Member {
  constructor(data) {
    super();
    this.data = data;
  }
  get textContent() { return this.data; }
}

// An open window keeps the keyboard: nothing behind it can be given the focus.
function isBehind(node) {
  const front = page.querySelectorAll('dialog').findLast(({ open }) => open);
  return Boolean(front) && !front.contains(node);
}

class Part extends Member {
  constructor(tag) {
    super();
    Object.assign(this, { localName: tag, tagName: tag.toUpperCase(), parts: [], attributes: new Map(), dataset: {}, scrollTop: 0, clientHeight: 0, scrollHeight: 0, clientWidth: 0, scrollWidth: 0, disabled: false, checked: false, value: '' });
    this.style = { setProperty: (name, value) => { this.style[name] = value; } };
    this.classList = {
      contains: (name) => this.classes.includes(name), add: (name) => this.classList.toggle(name, true), remove: (name) => this.classList.toggle(name, false),
      toggle: (name, on = !this.classes.includes(name)) => { this.classes = [...this.classes.filter((other) => other !== name), ...(on ? [name] : [])]; },
    };
  }
  get classes() { return (this.getAttribute('class') ?? '').split(' ').filter(Boolean); }
  set classes(names) { this.setAttribute('class', names.join(' ')); }
  get className() { return this.classes.join(' '); }
  set className(text) { this.setAttribute('class', text); }
  get childNodes() { return this.parts; }
  get children() { return this.parts.filter((part) => part instanceof Part); }
  get firstChild() { return this.parts[0] ?? null; }
  get textContent() { return this.parts.map((part) => part.textContent).join(''); }
  set textContent(text) { this.replaceChildren(text); }
  get labels() { return this.getAttribute('id') ? page.querySelectorAll(`label[for="${this.getAttribute('id')}"]`) : []; }
  get elements() { return Object.assign(this.querySelectorAll('input, select, textarea, button'), Object.fromEntries(this.querySelectorAll('[name]').map((field) => [field.name, field]))); }
  get form() { return this.getAttribute('form') ? page.getElementById(this.getAttribute('form')) : this.closest('form'); }
  get options() { return this.querySelectorAll('option'); }
  get tabIndex() { return Number(this.getAttribute('tabindex') ?? (this.matches('a[href], button, input, select, textarea') ? 0 : -1)); }
  set tabIndex(value) { this.setAttribute('tabindex', value); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  hasAttribute(name) { return this.attributes.has(name); }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name.startsWith('data-')) this.dataset[camel(name.slice(5))] = String(value);
    if (['disabled', 'checked'].includes(name)) this[name] = true;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
    if (name.startsWith('data-')) delete this.dataset[camel(name.slice(5))];
  }
  append(...added) {
    for (const one of added) {
      const part = one instanceof Member ? one : new Words(String(one));
      part.remove();
      part.parent = this;
      this.parts.push(part);
      if (part.localName === 'link') part.dispatchEvent(new Event('load'));
    }
  }
  prepend(...added) { this.replaceChildren(...added, ...this.parts); }
  replaceChildren(...next) {
    for (const part of this.parts) part.parent = null;
    this.parts = [];
    this.append(...next);
  }
  contains(node) { return node === this || this.children.some((part) => part.contains(node)); }
  closest(selector) { return this.matches(selector) ? this : this.parent?.closest(selector) ?? null; }
  matches(selector) { return readSelector(selector)(this); }
  querySelectorAll(selector) {
    const found = [];
    const isMeant = readSelector(selector);
    const look = (part) => { for (const inner of part.parts) if (inner instanceof Part) { if (isMeant(inner)) found.push(inner); look(inner); } };
    look(this);
    return found;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null; }
  getClientRects() { return this.isConnected && !this.closest('[hidden]') ? [{}] : []; }
  getBoundingClientRect() { return { top: 0, right: 100, bottom: 30, left: 0, width: 100, height: 30 }; }
  appendChild(part) { this.append(part); return part; }
  scrollIntoView() { page.handed += 1; }
  scrollTo({ top }) { page.handed += 1; this.scrollTop = top; }
  get valueAsNumber() { return this.value === '' ? NaN : Number(this.value); }
  setCustomValidity() {}
  checkValidity() { return true; }
  select() { this.focus(); }
  focus() { if (this.isConnected && !this.disabled && !isBehind(this)) page.focused = this; }
  click() {
    if (this.disabled) return;
    if (this.type === 'file' || this.hasAttribute('download')) page.handed += 1;
    this.focus();
    this.dispatchEvent(new Event('click'));
    if (this.type === 'submit') this.form?.dispatchEvent(new Event('submit', { cancelable: true }));
  }
  requestSubmit() { this.dispatchEvent(new Event('submit', { cancelable: true })); }
  press(key) { const event = Object.assign(new Event('keydown', { cancelable: true }), { key }); this.dispatchEvent(event); return event; }
  // Windows and menus give the keyboard back by themselves, but only to something that is still on the page.
  showModal() { this.open = true; this.before = page.activeElement; }
  // Like in a browser: the window is out of sight at once and tells of it a little later.
  close() {
    if (!this.open) return;
    this.open = false;
    this.before?.focus();
    queueMicrotask(() => this.dispatchEvent(new Event('close')));
  }
  showPopover() { this.before = page.activeElement; }
  hidePopover() { this.before?.focus(); this.dispatchEvent(Object.assign(new Event('toggle'), { newState: 'closed' })); }
}
for (const name of REFLECTED) {
  const attribute = ATTRIBUTE[name] ?? name;
  Object.defineProperty(Part.prototype, name, SWITCHES.includes(name)
    ? { get() { return this.hasAttribute(attribute); }, set(on) { if (on) this.setAttribute(attribute, ''); else this.removeAttribute(attribute); } }
    : { get() { return this.getAttribute(attribute) ?? ''; }, set(value) { this.setAttribute(attribute, value); } });
}

function storage() {
  const kept = new Map();
  return { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, String(value)), removeItem: (key) => kept.delete(key) };
}

class Watcher {
  observe() {}
  disconnect() {}
}

const wordsIn = (part) => (part instanceof Words ? [part] : part.parts.flatMap(wordsIn));
function walk(root) {
  const rest = wordsIn(root);
  return { currentNode: null, nextNode() { this.currentNode = rest.shift() ?? null; return this.currentNode; } };
}

// The other tabs of the same browser.
const channels = new Set();
class Channel extends EventTarget {
  constructor(name) {
    super();
    this.name = name;
    channels.add(this);
  }
  postMessage(data) { for (const other of channels) if (other !== this && other.name === this.name) other.dispatchEvent(Object.assign(new Event('message'), { data })); }
}

// Like in a browser, another address behind the # is news for the page.
class Address extends URL {
  get hash() { return super.hash; }
  set hash(next) {
    const before = super.hash;
    super.hash = next;
    if (super.hash !== before) queueMicrotask(() => globalThis.dispatchEvent(new Event('hashchange')));
  }
  reload() { page.reloads += 1; }
}

// Puts an empty page in place. Import the modules under test after it, because some look at the page when they load.
export function smallPage() {
  const [root, head, body, app] = ['html', 'head', 'body', 'div'].map((tag) => new Part(tag));
  root.append(head, body);
  body.append(app);
  app.id = 'app';
  page = Object.assign(new EventTarget(), {
    body, head, documentElement: root, focused: null, hidden: false, title: '', reloads: 0,
    handed: 0, // How often something was left to the browser: a file to choose or to save, a place to scroll to, a print.
    execCommand: () => { page.handed += 1; return true; }, createElement: (tag) => new Part(tag), createElementNS: (_, tag) => new Part(tag), createTreeWalker: walk,
    getElementById: (id) => root.querySelector(`#${id}`), querySelector: (selector) => root.querySelector(selector), querySelectorAll: (selector) => root.querySelectorAll(selector),
  });
  // Whatever is gone or blocked loses the keyboard.
  Object.defineProperty(page, 'activeElement', { get: () => (page.focused?.isConnected && !page.focused.disabled ? page.focused : body) });
  const events = new EventTarget();
  const drawings = [];
  page.nextDrawing = () => { for (const work of drawings.splice(0)) work(performance.now()); };
  Object.assign(globalThis, {
    document: page, Element: Part, innerWidth: 1280, innerHeight: 800, BroadcastChannel: Channel,
    location: new Address('http://127.0.0.1:8800/'),
    history: { state: null, replaceState(state) { this.state = state; } }, localStorage: storage(), sessionStorage: storage(),
    print: () => { page.handed += 1; }, getSelection: () => ({ selectAllChildren() {}, removeAllRanges() {} }),
    CSS: { supports: () => false, escape: (text) => text }, matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    getComputedStyle: (node) => ({ overflowX: 'visible', overflowY: node.classes.includes('scroll') ? 'auto' : 'visible', getPropertyValue: () => '' }),
    MutationObserver: Watcher, ResizeObserver: Watcher, IntersectionObserver: Watcher, requestAnimationFrame: (work) => drawings.push(work), cancelAnimationFrame: () => {}, NodeFilter: { SHOW_TEXT: 4 },
    addEventListener: (...rest) => events.addEventListener(...rest), removeEventListener: (...rest) => events.removeEventListener(...rest), dispatchEvent: (event) => events.dispatchEvent(event),
  });
  return page;
}
