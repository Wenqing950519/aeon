// The frame around every page: the bar with the pause switch, and the navigation.
import { api } from './api.mjs';
import { brandMark, nameOf } from './brand.mjs';
import { button, iconButton, mark } from './components.mjs';
import { openForm, textField } from './forms.mjs';
import { icon } from './icons.mjs';
import { resumeAeon } from './pages/standstill.mjs';
import { createSpacePicker } from './space-picker.mjs';
import { isDark, toggleTheme } from './theme.mjs';
import { fill, formatDate, h, timeAgo } from './ui.mjs';

const TEXT = {
  nav: '主選單',
  skip: '跳到主要內容',
  connecting: '連線中',
  running: '紀元已連線',
  paused: '全部暫停中',
  unreachable: '連不上紀元，正在重新連線',
  attention: (count) => `${count} 件事等你處理`,
  pause: '全部暫停',
  resume: '恢復運作',
  pauseTitle: (name) => `要暫停「${name}」嗎？`,
  pauseHelp: '只暫停這個紀元的居民和世界，其他紀元不受影響。AI 手上的任務會放回去等。做完的都留著，按「恢復運作」就能接著走。',
  pauseOne: '只想停一個世界，或只讓一位居民停下來，到他們自己的頁面去停就好。',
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

function openPause(refresh, name) {
  openForm({
    title: TEXT.pauseTitle(name),
    width: 440,
    action: TEXT.pause,
    fields: [h('p', null, TEXT.pauseHelp), h('p.soft.small', null, TEXT.pauseOne), textField({ name: 'reason', label: TEXT.reason, optional: true, max: 200 })],
    onSubmit: async (values) => { await api.post('/aeon/pause', values); await refresh(); },
  });
}

function themeButton() {
  const holder = h('span');
  const show = () => fill(holder, iconButton(isDark() ? 'sun' : 'moon', isDark() ? TEXT.toLight : TEXT.toDark, { onclick: () => { toggleTheme(); show(); } }));
  show();
  return holder;
}

// links: [{ id, href, label, icon, startsGroup, badge?: (counts) => { value, title, urgent } | null }]
export function createShell({ links, refresh, onName }) {
  const spaces = createSpacePicker(onName);
  const brand = h('a.brand', { href: '#/overview' });
  const said = h('span.row', { role: 'status' }); // read aloud, so it changes only when there is something new to say
  const since = h('span.quiet.small');
  const stamp = h('span.small.quiet.sync-time');
  const state = h('div.system-state.row', null, said, since, stamp);
  const attention = h('a.btn.btn-quiet', { href: '#/overview?see=waiting' });
  const control = h('span');
  const bar = h('header.topbar', null, brand, state, attention, iconButton('help', TEXT.help, { onclick: () => { location.hash = '#/guide'; } }), themeButton(), control);
  const badges = new Map(links.map(({ id }) => [id, h('span.num')]));
  const anchors = new Map(links.map((link) => [link.id, h(link.startsGroup ? 'a.starts-group' : 'a', { href: link.href, title: link.label }, icon(link.icon), h('span', null, link.label), badges.get(link.id))]));
  const sheet = h('main.sheet', { tabindex: -1 });
  let synced = null;
  const node = h('div.shell', null, h('button.skip.btn', { type: 'button', onclick: () => sheet.focus() }, TEXT.skip), bar, spaces.node, h('nav.sidebar', { 'aria-label': TEXT.nav }, h('div.nav', null, [...anchors.values()])), sheet);

  // Drawn again only when the name changed, so the logo does not flicker on every refresh.
  function showBrand(aeon) {
    const name = nameOf(aeon);
    if (brand.getAttribute('aria-label') === name) return;
    brand.setAttribute('aria-label', name);
    fill(brand, brandMark(aeon));
  }

  function showState(name, aeon) {
    const reason = name === 'paused' ? aeon.reason : '';
    if (said.dataset.says !== name + reason) fill(said, mark(MARKS[name]), reason && h('span.clip.soft', null, reason));
    said.dataset.says = name + reason;
    fill(since, name === 'paused' && timeAgo(aeon.at));
    const text = synced ? `上次同步 ${formatDate(synced)}` : '';
    fill(stamp, text);
    stamp.title = text;
    state.classList.toggle('is-offline', name === 'unreachable');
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
      ? button(TEXT.resume, { icon: 'start', variant: 'primary', onclick: (target) => resumeAeon({ api, refresh }, target) })
      : button(TEXT.pause, { icon: 'pause', variant: 'quiet', title: '只暫停目前的紀元', onclick: () => openPause(refresh, spaces.name) }));
  }

  return {
    node,
    spaces,
    sheet,
    select(id) {
      for (const [key, anchor] of anchors) {
        if (key === id) anchor.setAttribute('aria-current', 'page');
        else anchor.removeAttribute('aria-current');
        if (key === id && matchMedia('(max-width: 700px)').matches) anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    },
    update({ aeon, counts, needs_you: waiting }) {
      synced = new Date().toISOString();
      showBrand(aeon);
      showState(aeon.paused ? 'paused' : 'running', aeon);
      showControl(aeon.paused);
      showBadges(counts);
      attention.hidden = waiting === 0;
      fill(attention, TEXT.attention(waiting));
    },
    unreachable: () => showState('unreachable'),
    start: () => { synced = null; attention.hidden = true; showState('connecting'); },
  };
}
