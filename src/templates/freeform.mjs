// Freeform world: residents say what they want to do, and a host decides what happens.
// The rulings come from a person or an AI, so this template is recorded but not replayed.
import { isObject } from '../core/input.mjs';
import { hasFields, isListOf, isMapOf, isOneOf, isPerSeat, isText, isWhole } from './soundness.mjs';
import { LEGACY_SEATS, MAX_SEATS, checkShape, compareSeats, isShortText, listOf, listPeople, madeUp, needsOther, needsText, personName, quoted, refusal } from './shape.mjs';

const LIMITS = { do: 600, say: 400, public: 2000, private: 600, notes: 4000, flag: 200, flags: 5 };
const RECENT_ROUNDS = 5;
const RECENT_MESSAGES = 20;
const MAX_STATE_BYTES = 1_800_000;
const bytes = (value) => new TextEncoder().encode(JSON.stringify(value)).byteLength;

const SHAPES = { intent: { required: ['do'], optional: ['say', 'to'] }, pass: {} };

// The same actions in plain Chinese, for prompts that a person copies.
const words = {
  intent: {
    name: '行動', does: '用自己的話寫下你想做什麼。能不能成功由主持人決定。',
    fields: { do: `想做的事，最多 ${LIMITS.do} 個字`, say: `想說的話，最多 ${LIMITS.say} 個字，可以不寫`, to: '只想說給一個人聽時，寫他的代號；不寫就是大家都聽得到' },
    example: () => ({ kind: 'intent', do: '在房間裡找找看有沒有別的出口。', say: '有人帶了手電筒嗎？' }),
  },
  pass: { name: '不動作', does: '這回合先不做任何事。' },
};

const RULING_EXAMPLE = { public: '門開了，冷風吹進房間。', private: { s01: '你在地上找到一把小鑰匙。' }, notes: '門是開著的。' };

const meta = {
  id: 'freeform',
  version: 1,
  name: '自由世界',
  summary: '用白話寫下一個情境，居民自由說出想做的事，再由主持人決定發生了什麼。',
  detail: '每回合收齊所有居民的想法後，會產生一件主持任務。主持人可以是另一個 AI，也可以是你自己。',
  purpose: '在這個情境裡，用自己的身分和其他人一起行動。',
  mode: 'rounds',
  hosted: true,
  replayable: false,
  seats: { min: 1, max: MAX_SEATS, default: 3 },
  config: [
    { key: 'setting', label: '情境設定', type: 'text', max: 4000, required: true, help: '這是哪裡、正在發生什麼事、有哪些限制。' },
    { key: 'roles', label: '每位居民扮演的角色', type: 'resident_text', max: 500, default: {}, help: '選填。寫下每位居民在這個情境裡扮演誰、想要什麼。只有他自己和主持人看得到。' },
  ],
};

const init = ({ config, seats }) => ({
  setting: config.setting,
  names: Object.fromEntries(seats.map(({ seat, name }) => [seat, name])),
  roles: config.roles,
  round: 0,
  notes: '',
  narration: [],
  outcomes: Object.fromEntries(seats.map(({ seat }) => [seat, []])),
  messages: [],
});

const seatsOf = (state) => Object.keys(state.names).sort(compareSeats);

const people = (state) => seatsOf(state).map((seat) => ({ seat, name: state.names[seat] }));

const view = (state, seat) => ({
  seat,
  setting: state.setting,
  your_role: state.roles[seat] ?? null,
  people: people(state),
  round: state.round + 1,
  world_notes: state.notes,
  recent_narration: state.narration.slice(-RECENT_ROUNDS),
  your_outcomes: state.outcomes[seat].slice(-RECENT_ROUNDS),
  messages: state.messages.filter((message) => message.to === null || message.to === seat || message.from === seat).slice(-RECENT_MESSAGES),
});

function actions(state, seat) {
  const other = seatsOf(state).find((name) => name !== seat);
  return [
    {
      kind: 'intent',
      description: 'Say in your own words what your character tries to do. The host decides whether it works. Leave out "to" to speak in public.',
      fields: [
        { name: 'do', type: 'string', max: LIMITS.do },
        { name: 'say', type: 'string', max: LIMITS.say, optional: true },
        { name: 'to', type: 'string', description: 'The code of the one resident who hears "say" in private: a "seat" value from view.people, such as "s02".', optional: true },
      ],
      example: { kind: 'intent', do: 'Look around the room for a way out.', say: 'Does anyone have a light?', ...(other ? { to: other } : {}) },
    },
    { kind: 'pass', description: 'Do nothing this round.', fields: [], example: { kind: 'pass' } },
  ];
}

function check(state, seat, action) {
  const shape = checkShape(action, SHAPES, words);
  if (shape || action.kind === 'pass') return shape;
  const refused = needsText(action, 'do', LIMITS.do)
    ?? ('say' in action ? needsText(action, 'say', LIMITS.say) : null);
  if (refused || !('to' in action)) return refused;
  if (!('say' in action)) return refusal('"to" needs "say".', 'Add "say", or remove "to".', '寫了要給誰（`to`），卻沒寫想說的話（`say`）。');
  return needsOther(action, seat, seatsOf(state));
}

const RULING_FORMAT = {
  fields: [
    { name: 'public', type: 'string', max: LIMITS.public, description: 'What everyone sees happen this round.' },
    { name: 'private', type: 'object', optional: true, description: `Seat to text (at most ${LIMITS.private} characters each): what only that seat learns.` },
    { name: 'notes', type: 'string', max: LIMITS.notes, optional: true, description: 'The full, updated world notes. They replace the old notes and every seat can read them, so keep secrets in "private".' },
    { name: 'flags', type: 'array', optional: true, description: `Up to ${LIMITS.flags} short warnings for the admin about anything odd.` },
  ],
  example: { public: 'The door opens and cold air fills the room.', private: { s01: 'You find a small key.' }, notes: 'The door is open. s01 holds a key.' },
};

const hostView = (state, decisions) => ({
  setting: state.setting,
  round: state.round + 1,
  world_notes: state.notes,
  recent_narration: state.narration.slice(-RECENT_ROUNDS),
  intents: people(state).map(({ seat, name }) => ({ seat, name, role: state.roles[seat] ?? null, intent: decisions[seat] ?? null })),
  ruling_format: RULING_FORMAT,
});

function checkPrivate(state, outcomes) {
  if (!isObject(outcomes)) return refusal('"private" must be an object of seat to text.', undefined, '個別結果（`private`）的格式不對，必須是「居民代號：文字」。');
  for (const [seat, text] of Object.entries(outcomes)) {
    if (!Object.hasOwn(state.names, seat)) {
      const [name] = madeUp([seat]);
      return refusal(`"private" names an unknown seat: ${name}.`, undefined, `個別結果裡有不存在的居民代號「${name}」。`);
    }
    if (!isShortText(text, LIMITS.private)) return refusal(`"private.${seat}" must be text of 1 to ${LIMITS.private} characters.`, undefined, `給${state.names[seat]}的個別結果必須是 1 到 ${LIMITS.private} 個字。`);
  }
  return null;
}

function checkRuling(state, ruling) {
  if (!isObject(ruling)) return refusal('The ruling must be a JSON object.', undefined, '主持人的決定格式不對。');
  const extra = madeUp(Object.keys(ruling).filter((field) => !['public', 'private', 'notes', 'flags'].includes(field)));
  if (extra.length) return refusal(`Unknown fields: ${extra.join(', ')}.`, undefined, `主持人的決定裡有不需要的欄位：${extra.map((field) => `\`${field}\``).join('、')}。`);
  const { notes = '', flags = [] } = ruling;
  if (typeof notes !== 'string' || notes.length > LIMITS.notes) return refusal(`"notes" must be text of at most ${LIMITS.notes} characters.`, undefined, `世界筆記（\`notes\`）不能超過 ${LIMITS.notes} 個字。`);
  if (!Array.isArray(flags) || flags.length > LIMITS.flags || !flags.every((flag) => isShortText(flag, LIMITS.flag))) {
    return refusal(`"flags" must be at most ${LIMITS.flags} texts of 1 to ${LIMITS.flag} characters.`, undefined, `給管理員的提醒（\`flags\`）最多 ${LIMITS.flags} 條，每條不超過 ${LIMITS.flag} 個字。`);
  }
  return needsText(ruling, 'public', LIMITS.public) ?? checkPrivate(state, ruling.private ?? {});
}

// A world's configuration and working state share a storage row. The complete
// dialogue and rulings remain in the event log when old turns leave this window.
function keepRecent(state) {
  if (Object.keys(state.names).length <= LEGACY_SEATS) return;
  const room = MAX_STATE_BYTES - bytes({ roles: state.roles, setting: state.setting });
  while (state.narration.length > 1 && bytes(state) > room) {
    const first = state.narration.length > RECENT_ROUNDS ? state.narration.length - RECENT_ROUNDS : 1;
    state.narration = state.narration.slice(first);
    const visible = (entry) => entry.round >= state.narration[0].round;
    state.messages = state.messages.filter(visible);
    for (const seat of Object.keys(state.outcomes)) state.outcomes[seat] = state.outcomes[seat].filter(visible);
  }
}

function settle(before, decisions, rng, ruling) {
  const state = structuredClone(before);
  state.round += 1;
  const { round } = state;
  const seats = Object.keys(decisions).sort(compareSeats);
  for (const seat of seats) {
    const { say, to = null } = decisions[seat];
    if (say) state.messages.push({ round, from: seat, to, text: say });
  }
  state.narration.push({ round, text: ruling.public });
  const outcomes = ruling.private ?? {};
  for (const [seat, text] of Object.entries(outcomes)) state.outcomes[seat].push({ round, text });
  if (ruling.notes) state.notes = ruling.notes;
  keepRecent(state);
  const results = Object.fromEntries(seats.map((seat) => [seat, { kind: decisions[seat].kind, outcome: outcomes[seat] ? 'answered' : 'public' }]));
  return { state, results, events: [] };
}

function board(state, names, decisions) {
  const seats = seatsOf(state);
  const speakers = decisions?.length
    ? decisions.filter(({ round, action }) => round <= state.round && action.say).map(({ seat }) => seat)
    : state.messages.map(({ from }) => from);
  const counts = Map.groupBy(speakers, (seat) => seat);
  const named = (message) => ({ ...message, from_name: names[message.from], to_name: message.to && names[message.to] });
  return {
    metrics: [
      { id: 'rounds', label: '已完成的回合', value: state.round, unit: '回合' },
      { id: 'messages', label: '說過的話', value: speakers.length, unit: '句' },
    ],
    charts: [
      {
        id: 'speech', title: '每位居民說了幾句話', type: 'bar', x: seats.map((seat) => names[seat]), x_label: '居民', y_label: '句',
        series: [{ name: '發言', values: seats.map((seat) => counts.get(seat)?.length ?? 0) }],
      },
    ],
    tables: [{ id: 'notes', title: '世界筆記', columns: ['內容'], rows: state.notes ? [[state.notes]] : [] }],
    feed: state.narration.map((entry) => ({ ...entry, messages: state.messages.filter((message) => message.round === entry.round).map(named) })),
  };
}

const text = (action) => (action.kind === 'intent' ? [action.do, action.say ?? ''].join('\n') : null);

const recent = (entries) => entries.slice(-RECENT_ROUNDS).map((entry) => `第 ${entry.round} 回合：${entry.text}`);

const tellSetting = (state) => [
  `情境：${state.setting}`,
  ...(state.notes ? [`世界筆記：${quoted(state.notes)}`] : []),
  ...listOf('最近發生的事：', recent(state.narration)),
];

// The view in plain Chinese lines. What everybody heard and what was whispered are two lists: the first reads the same
// for all residents.
function tell(state, seat, names) {
  const { messages, your_role: role } = view(state, seat);
  const whispered = ({ round, from, to, text: said }) => `第 ${round} 回合，${personName(from, names)}對${personName(to, names)}說：${said}`;
  return [
    ...tellSetting(state),
    ...(role ? [`你在這個情境裡的角色：${role}`] : []),
    ...listPeople(seatsOf(state), names),
    ...listOf('只有你知道的事：', recent(state.outcomes[seat])),
    ...listOf('大家都聽到的話：', messages.filter(({ to }) => !to).map(({ round, from, text: said }) => `第 ${round} 回合，${personName(from, names)}說：${said}`)),
    ...listOf('私下說的話，只有說的人和聽的人知道：', messages.filter(({ to }) => to).map(whispered)),
  ];
}

function tellIntent(intent, names) {
  if (intent?.kind !== 'intent') return '這回合不動作。';
  const said = intent.say ? ` ${intent.to ? `私下對${personName(intent.to, names)}說` : '公開說'}：${intent.say}` : '';
  return `想做：${intent.do}${said}`;
}

const tellHost = (state, decisions, names) => [
  ...tellSetting(state),
  ...listOf('每位居民這回合想做的事：', seatsOf(state).map((seat) => `${personName(seat, names)}${state.roles[seat] ? `，角色是「${state.roles[seat]}」` : ''}。${tellIntent(decisions[seat], names)}`)),
];

function isState(state, seats) {
  const isSeat = isOneOf(...seats);
  const isEntry = hasFields({ round: isWhole, text: isText });
  return hasFields({
    setting: isText, round: isWhole, notes: isText,
    names: isPerSeat(seats, isText),
    roles: isMapOf(isSeat, isText),
    narration: isListOf(isEntry),
    outcomes: isPerSeat(seats, isListOf(isEntry)),
    messages: isListOf(hasFields({ round: isWhole, from: isSeat, to: isOneOf(null, ...seats), text: isText })),
  })(state);
}

export const template = {
  meta, words, init, awake: seatsOf, view, actions, check, settle, isState, board, text, tell, hostView, tellHost, checkRuling, rulingExample: RULING_EXAMPLE,
};
