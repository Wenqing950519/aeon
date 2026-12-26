// The frame around every page: the bar with the pause switch, and the navigation.
import { api } from './api.mjs';
import { brandMark, nameOf } from './brand.mjs';
import { button, iconButton, mark } from './components.mjs';
import { openForm, textField } from './forms.mjs';
import { icon } from './icons.mjs';
import { runAction } from './overlay.mjs';
import { isDark, toggleTheme } from './theme.mjs';
import { fill, h, timeAgo } from './ui.mjs';

const TEXT = {
  nav: '主選單',
  connecting: '連線中',
  running: '運作中',
  paused: '全部暫停中',
  unreachable: '連不上紀元，正在重新連線',
  attention: (count) => `${count} 件事等你處理`,
  pause: '全部暫停',
  resume: '恢復運作',
  resumed: '紀元恢復運作了。',
  pauseTitle: '要暫停整個紀元嗎？',
  pauseHelp: '所有 AI 會立刻停下。處理到一半的任務會放回去，恢復後可以重新領取。',
  help: '使用說明',
  reason: '原因',
  toLight: '換成淺色畫面',
  toDark: '換成深色畫面',
};

const MARKS = {
  connecting: { label: TEXT.connecting, mark: 'waiting', tone: 'waiting' },
  running: { label: TEXT.running, mark: 'running', tone: 'running' },
  paused: { label: TEXT.paused, mark: 'paused', tone: 'amber' },
  unreachable: { label: TEXT.unreachable, mark: 'critical', tone: 'red' },
};

function openPause(refresh) {
  openForm({
    title: TEXT.pauseTitle,
    width: 440,
    action: TEXT.pause,
    fields: [h('p.soft', null, TEXT.pauseHelp), textField({ name: 'reason', label: TEXT.reason, optional: true, max: 200 })],
    onSubmit: async (values) => { await api.post('/aeon/pause', values); await refresh(); },
  });
}

async function resume(node, refresh) {
  if (await runAction(node, () => api.post('/aeon/resume'), { done: TEXT.resumed })) await refresh();
}

function themeButton() {
  const holder = h('span');
  const show = () => fill(holder, iconButton(isDark() ? 'sun' : 'moon', isDark() ? TEXT.toLight : TEXT.toDark, { onclick: () => { toggleTheme(); show(); } }));
  show();
  return holder;
}

// links: [{ id, href, label, icon, badge?: (counts) => { value, title, urgent } | null }]
export function createShell({ links, refresh }) {
  const brand = h('a.brand', { href: '#/overview' });
  const state = h('div.system-state.row');
  const attention = h('a.btn.btn-quiet', { href: '#/overview' });
  const control = h('span');
  const bar = h('header.topbar', null, brand, state, attention, iconButton('help', TEXT.help, { onclick: () => { location.hash = '#/guide'; } }), themeButton(), control);
  const badges = new Map(links.map(({ id }) => [id, h('span.num')]));
  const anchors = new Map(links.map((link) => [link.id, h('a', { href: link.href, title: link.label }, icon(link.icon), h('span', null, link.label), badges.get(link.id))]));
  const sheet = h('main.sheet', { tabindex: -1 });
  const node = h('div.shell', null, bar, h('nav.sidebar', { 'aria-label': TEXT.nav }, h('div.nav', null, [...anchors.values()])), sheet);

  // Drawn again only when the name changed, so the logo does not flicker on every refresh.
  function showBrand(aeon) {
    const name = nameOf(aeon);
    if (brand.getAttribute('aria-label') === name) return;
    brand.setAttribute('aria-label', name);
    fill(brand, brandMark(aeon));
  }

  function showState(name, aeon) {
    fill(state, mark(MARKS[name]), name === 'paused' && [h('span.clip.soft', null, aeon.reason), h('span.quiet.small', null, timeAgo(aeon.at))]);
    bar.classList.toggle('is-paused', name === 'paused');
  }

  function showBadges(counts) {
    for (const { id, badge } of links) {
      const found = badge?.(counts);
      const target = badges.get(id);
      fill(target, found?.value ?? '');
      target.classList.toggle('needs-you', Boolean(found?.urgent));
      target.title = found?.title ?? '';
    }
  }

  function showControl(paused) {
    if (control.dataset.paused === String(paused)) return;
    control.dataset.paused = String(paused);
    fill(control, paused
      ? button(TEXT.resume, { icon: 'start', variant: 'primary', onclick: (target) => resume(target, refresh) })
      : button(TEXT.pause, { icon: 'pause', onclick: () => openPause(refresh) }));
  }

  return {
    node,
    sheet,
    select(id) {
      for (const [key, anchor] of anchors) {
        if (key === id) anchor.setAttribute('aria-current', 'page');
        else anchor.removeAttribute('aria-current');
      }
    },
    update({ aeon, counts, attention: waiting }) {
      showBrand(aeon);
      showState(aeon.paused ? 'paused' : 'running', aeon);
      showControl(aeon.paused);
      showBadges(counts);
      attention.hidden = waiting.length === 0;
      fill(attention, TEXT.attention(waiting.length));
    },
    unreachable: () => showState('unreachable'),
    start: () => { attention.hidden = true; showState('connecting'); },
  };
}
