// The whole interface, running without a browser against an AEON in memory: real pages, real answers. One in each test
// file, because the interface starts when it is loaded.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mock } from 'node:test';
import { createHandler } from '../src/http/handler.mjs';
import { ORIGIN, openBase } from './helpers.mjs';
import { smallPage } from './small-page.mjs';

const text = (name) => () => readFile(new URL(`../docs/${name}.md`, import.meta.url), 'utf8');

export const nameOf = (node) => (node.getAttribute('aria-label') ?? node.textContent).trim();

const handlerOf = ({ ctx }) => createHandler({ ctx, isAdmin: () => true, readGlossary: text('glossary'), readGuide: text('guide') });

// A long answer comes in parts. It counts as here once all of it is.
async function wholeAnswer(response) {
  const body = await response.arrayBuffer();
  return new Response(body.byteLength ? body : null, { status: response.status, headers: response.headers });
}

export async function openApp(base = openBase()) {
  let handle = handlerOf(base);
  const page = smallPage();
  const asked = [];
  // Whether the session has ended, whether somebody ended it on purpose, and whether AEON is out of reach.
  const door = { isShut: false, isEnded: false, isAway: false };
  let waiting = 0;

  const session = () => Response.json({ mode: 'public', setup_needed: false, signed_in: !door.isShut });
  const refusal = () => Response.json({ error: { code: door.isEnded ? 'signed_out' : 'sign_in_needed', message: '請先登入。' } }, { status: 401 });

  async function answer(path, { method = 'GET', headers, body } = {}) {
    if (door.isAway) throw new TypeError('fetch failed');
    if (path === '/api/admin/login') door.isShut = false;
    if (path.startsWith('/api/admin/')) return session();
    return door.isShut ? refusal() : handle(new Request(ORIGIN + path, { method, body, headers: { origin: ORIGIN, ...headers } }));
  }
  globalThis.fetch = async (path, options) => {
    asked.push(`${options?.method ?? 'GET'} ${path.replace('/api', '')}`);
    waiting += 1;
    try {
      return await wholeAnswer(await answer(path, options));
    } finally { waiting -= 1; }
  };
  mock.timers.enable({ apis: ['setTimeout'] });

  // Long enough for an answer to be drawn, and for what the drawing asks for in turn.
  async function settled() {
    for (let quiet = 0; quiet < 12; quiet = waiting ? 0 : quiet + 1) await new Promise(setImmediate);
    page.nextDrawing();
  }
  const all = (selector) => page.querySelectorAll(selector);
  const app = {
    base, page, door, asked, settled, all,
    use: (other) => { handle = handlerOf(other); }, // another AEON behind the same interface
    open: async (address) => { globalThis.location.hash = address; await settled(); },
    wait: async (milliseconds) => { asked.length = 0; mock.timers.tick(milliseconds); await settled(); return [...asked]; },
    heading: () => all('main h1').map(({ textContent }) => textContent),
    async press(label) {
      const found = all('button').findLast((node) => nameOf(node) === label);
      assert.ok(found, `there is no button 「${label}」`);
      found.click();
      await settled();
    },
    // What a page says went wrong.
    alarms: () => all('main [role="alert"]').map(({ textContent }) => textContent).filter(Boolean),
    // What a person would stumble over, whatever the page is about.
    troubles() {
      const marks = all('[data-focus]').map((node) => node.dataset.focus);
      return [
        ...all('main button, main a[href]').filter((node) => !nameOf(node) && !node.querySelector('[aria-label]')).map(() => 'something to press has no name'),
        ...marks.filter((mark, index) => marks.indexOf(mark) !== index).map((mark) => `two things are marked ${mark}, and the keyboard would jump from one to the other`),
      ];
    },
  };
  await import('../public/js/app.mjs');
  await settled();
  return app;
}
