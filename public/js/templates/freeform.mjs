// Freeform world: the story round by round, and the form that lets the admin decide what happens.
import { describeAction, withNames } from '../activity.mjs';
import { api } from '../api.mjs';
import { avatar, button, emptyState, mark, notice, panel, person } from '../components.mjs';
import { countedField, openForm } from '../forms.mjs';
import { icon } from '../icons.mjs';
import { h } from '../ui.mjs';
import { PERSON_STATUS, ROUND_STATUS, VIA } from '../words.mjs';

const TEXT = {
  setting: '情境',
  notes: '世界筆記',
  noNotes: '主持人還沒寫下筆記。',
  roles: '居民扮演的角色',
  story: '發生了什麼',
  noStory: '世界開始後，每回合的經過會寫在這裡。',
  round: (round) => `第 ${round} 回合`,
  pass: '這回合先不動',
  says: (words) => `說：「${words}」`,
  whispers: (name, words) => `悄悄對${name}說：「${words}」`,
  host: '主持人決定',
  onlyOne: '只有這位居民看得到',
  sameKey: '主持人和居民用的是同一把鑰匙',
  due: (round) => `第 ${round} 回合的決定都交齊了，等主持人決定發生什麼事。`,
  held: '大家都交齊了。世界恢復進行後，主持人才能決定結果。',
  beHost: '我來當主持人',
  form: (round) => `決定第 ${round} 回合發生什麼事`,
  public: '所有人看到的結果',
  publicHelp: '寫下這回合真正發生的事，每位居民都會讀到。',
  privateLabel: (name) => `只給${name}看的結果`,
  wanted: (name, deed) => `${name}這回合：${deed}`,
  notesHelp: '下一回合大家都會看到這份筆記。直接改成最新的狀況。',
  send: '送出結果',
  done: '結果送出了，這回合結算完成。',
};

const LIMITS = { public: 2000, private: 600, notes: 4000 };
const PRIVATE = 'private:';

// Newest first: [{ round, awake, decisions, forced, ruling, via, isSameKey }]
function readStory(events) {
  const story = new Map();
  for (const { kind, round, data } of events) {
    if (kind === 'round_opened') story.set(round, { round, awake: data.awake, decisions: {}, forced: [] });
    const entry = story.get(round);
    if (!entry) continue;
    if (kind === 'decision') {
      entry.decisions[data.seat] = data.action;
      if (data.forced) entry.forced.push(data.seat);
    }
    if (kind === 'ruling') Object.assign(entry, { ruling: data.ruling, via: data.via, isSameKey: data.same_key_as_residents });
  }
  return [...story.values()].reverse();
}

const currentNotes = ({ board }) => board.tables.find(({ id }) => id === 'notes')?.rows[0]?.[0] ?? '';

// ---- The form for the host ----

function toRuling({ public: told, notes, ...rest }) {
  const secrets = Object.entries(rest).map(([name, text]) => [name.slice(PRIVATE.length), text]);
  return { public: told, ...(notes ? { notes } : {}), ...(secrets.length ? { private: Object.fromEntries(secrets) } : {}) };
}

function openHostForm({ world, detail, reload }, decisions) {
  const secretField = ({ seat, resident_id: id, name }) => countedField({
    name: `${PRIVATE}${id}`, label: TEXT.privateLabel(name), help: TEXT.wanted(name, decisions[seat] ? describeAction(decisions[seat], world.people) : TEXT.pass), optional: true, lines: 2, max: LIMITS.private,
  });
  openForm({
    title: TEXT.form(world.round),
    kind: 'drawer',
    width: 600,
    action: TEXT.send,
    done: TEXT.done,
    fields: [
      countedField({ name: 'public', label: TEXT.public, help: TEXT.publicHelp, lines: 5, max: LIMITS.public }),
      detail.people.map(secretField),
      countedField({ name: 'notes', label: TEXT.notes, help: TEXT.notesHelp, optional: true, lines: 4, max: LIMITS.notes, value: currentNotes(detail) }),
    ].flat(),
    onSubmit: async (values) => {
      await api.post(`/worlds/${world.id}/host`, toRuling(values));
      await reload();
    },
  });
}

function hostNotice(ctx, story) {
  const { world } = ctx;
  if (world.round_status !== 'hosting' || world.status === 'finished') return null;
  if (world.status !== 'running') return notice({ text: TEXT.held });
  return notice({
    tone: 'amber',
    text: TEXT.due(world.round),
    action: button(TEXT.beHost, { icon: 'host', variant: 'primary', small: true, onclick: () => openHostForm(ctx, story[0]?.decisions ?? {}) }),
  });
}

// ---- The story ----

function drawIntent(seat, { decisions, forced }, personOf) {
  const [who, action] = [personOf(seat), decisions[seat]];
  const isIntent = action?.kind === 'intent';
  const state = forced.includes(seat) ? PERSON_STATUS.skipped : !action && (PERSON_STATUS[who.round_status] ?? PERSON_STATUS.waiting);
  return h('li', null, avatar(who), h('div', null,
    h('strong', null, who.name), state ? mark(state) : h(`span${isIntent ? '' : '.quiet'}`, null, isIntent ? action.do : TEXT.pass),
    action?.say && h('p.soft', null, action.to ? TEXT.whispers(personOf(action.to).name, action.say) : TEXT.says(action.say))));
}

function drawRuling({ ruling, via, isSameKey }, { world, personOf }) {
  const read = (text) => withNames(text, world.people);
  return h('div.board-ruling', null,
    h('p.row.small', null, icon('host'), h('strong', null, TEXT.host), h('span.quiet', null, VIA[via]), isSameKey && h('span.quiet', null, TEXT.sameKey)),
    h('p.prose', null, read(ruling.public)),
    Object.entries(ruling.private ?? {}).map(([seat, text]) => h('div.board-secret', null,
      h('p.row.small', null, person(personOf(seat)), h('span.quiet', null, TEXT.onlyOne)), h('p.prose', null, read(text)))));
}

function drawRound(entry, ctx) {
  const { world, personOf } = ctx;
  const isOpen = !entry.ruling && entry.round === world.round && world.status !== 'finished';
  return h('article.board-round', null,
    h('header.row', null, h('h3', null, TEXT.round(entry.round)), isOpen && mark(ROUND_STATUS[world.round_status])),
    h('ul.board-intents', null, entry.awake.map((seat) => drawIntent(seat, entry, personOf))),
    entry.ruling && drawRuling(entry, ctx));
}

function drawScene({ world, detail, personOf }) {
  const notes = currentNotes(detail);
  const roles = Object.entries(world.config.roles ?? {}).filter(([, role]) => role);
  return h('div.board-scene.scroll', { 'data-scroll': 'scene' },
    panel({ title: TEXT.setting, body: h('p.prose.small', null, world.config.setting) }),
    panel({ title: TEXT.notes, body: h(`p.prose.small${notes ? '' : '.quiet'}`, null, notes ? withNames(notes, world.people) : TEXT.noNotes) }),
    roles.length > 0 && panel({ title: TEXT.roles, body: h('ul.board-roles', null, roles.map(([seat, role]) => h('li', null, avatar(personOf(seat)), h('span', null, h('strong', null, personOf(seat).name), role)))) }));
}

export function drawFreeform(ctx) {
  const story = readStory(ctx.events);
  const rounds = story.length ? story.map((entry) => drawRound(entry, ctx)) : emptyState({ text: TEXT.noStory });
  return h('div.board-freeform', null,
    hostNotice(ctx, story),
    panel({ title: TEXT.story, scroll: true, body: rounds }),
    drawScene(ctx));
}
