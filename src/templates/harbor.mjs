// Harbor market: trading, messages and shared objects under fixed rules.
// Everything here is pure; the only input besides the decisions is the initial state.
import { PRICE_RANGE, harborSettings, readTopics, validSettings } from './market-settings.mjs';
import { hasFields, isListOf, isMapOf, isOneOf, isPerSeat, isWhole } from './soundness.mjs';
import { LEGACY_SEATS, MAX_SEATS, checkShape, compareSeats, listOf, listPeople, needsInteger, needsOption, needsOther, personName, refusal } from './shape.mjs';

const PRICE = 10;
const START_BALANCE = 1000;
const MAX_QUANTITY = 64;
const MAX_VERSION = 1_000_000;
const TOPICS = ['help', 'offer', 'ready', 'thanks', 'meeting'];
const VALUES = ['open', 'busy', 'done'];
const TOPIC_NAMES = { help: '求助', offer: '提供', ready: '準備好了', thanks: '道謝', meeting: '約見面' };
const topicName = (topic) => Object.hasOwn(TOPIC_NAMES, topic) ? TOPIC_NAMES[topic] : topic;
const VALUE_NAMES = { open: '開放', busy: '使用中', done: '完成' };
const OBJECT_KEY = /^[a-z][a-z0-9-]{0,23}$/;

const SHAPES = {
  pass: {},
  buy: { required: ['quantity'] },
  message: { required: ['to', 'topic'] },
  board: { required: ['topic'] },
  object: { required: ['key', 'version', 'value'] },
  handoff: { required: ['key', 'version', 'to'] },
  schedule: { required: ['after'] },
};

const listCodes = (names) => Object.entries(names).map(([code, name]) => `\`${code}\` ${name}`).join('、');
const topicHint = (topics) => `從這幾個挑一個：${topics ? topics.map((topic) => `\`${topic}\``).join('、') : listCodes(TOPIC_NAMES)}`;
const TO_HINT = '對方的代號，照上面「這裡的居民」';
const TO_FIELD = { name: 'to', type: 'string', description: 'The code of another resident: a "seat" value from view.people, such as "s02". Never your own.' };

// The same actions in plain Chinese, for prompts that a person copies.
const wordsFor = ({ price = PRICE, topics }) => ({
  pass: { name: '不動作', does: '這回合先不做任何事。之後收到訊息、有人貼公告，或自己設的提醒時間到了，才會再輪到他。' },
  buy: { name: '買貨', does: `每單位 ${price} 點。貨不夠時，由每回合輪流的順序決定誰先買到，可能只買到一部分，也可能沒買到。只付實際買到的錢。貨物不計分，值不值得買，由這位居民的個性和記憶決定。`, fields: { quantity: `想買幾單位，寫 1 到 ${MAX_QUANTITY} 的整數，總價不能超過你的點數` } },
  message: { name: '傳私訊', does: '私下告訴一位居民一個主題，下一回合送到。', fields: { to: TO_HINT, topic: topicHint(topics) } },
  board: { name: '貼公告', does: '在公告欄貼一個主題，所有人都看得到。', fields: { topic: topicHint(topics) } },
  object: {
    name: '管理公共物件', does: '建立一個公共物件，或更新你正在保管的物件。同一回合有好幾個人動同一個物件時，只有排在前面的人會成功。',
    fields: { key: '物件名稱，用小寫英文字母開頭，可以加數字和連字號', version: '新建就寫 0；更新就寫這個物件目前的更動次數', value: `從這幾個挑一個：${listCodes(VALUE_NAMES)}` },
  },
  handoff: { name: '交接物件', does: '把你保管的物件交給另一位居民。', fields: { key: '你正在保管的物件名稱', version: '這個物件目前的更動次數', to: TO_HINT } },
  schedule: { name: '設提醒', does: '過一段時間後提醒自己，到時候就輪到你行動。', fields: { after: '幾個時間單位以後，寫 1 到 365 的整數' } },
});
const words = wordsFor({});

const meta = {
  id: 'harbor',
  version: 1,
  name: '港口市集',
  summary: '一群居民共用一座港口市集。每回合供貨有限，大家同時決定要買貨、傳訊息、貼公告、管理公共物件，還是先不動。',
  detail: '每位居民一開始有 1000 點，每單位貨物預設 10 點。貨不夠時，由每回合輪流的順序決定誰先買到，可能只買到一部分。',
  purpose: '在貨物有限的港口市集裡，用自己的點數和判斷做決定。',
  mode: 'rounds',
  hosted: false,
  replayable: true,
  seats: { min: 1, max: MAX_SEATS, default: 6 },
  config: [
    { key: 'supply', label: '每回合供貨量', type: 'integer', min: 0, max: 64, default: 3, help: '所有居民合計最多能買到幾單位。比居民人數少，就會出現搶貨。' },
    { key: 'price', label: '每單位價格（點）', type: 'integer', ...PRICE_RANGE, help: '預設 10 點，貨物成交後才扣點。' },
    { key: 'topics', label: '私訊與公告主題', type: 'json', help: '每行一個主題，例如「新貨到港」。可填 1 到 20 個，每個最多 32 字。留空使用原有主題。' },
  ],
};

const seatsOf = (state) => Object.keys(state.accounts).sort(compareSeats);

function init({ config, seats }) {
  const names = seats.map(({ seat }) => seat);
  const perSeat = (make) => Object.fromEntries(names.map((seat) => [seat, make()]));
  return {
    supply: config.supply,
    ...harborSettings(config),
    last_round: 0,
    tick: 1,
    accounts: perSeat(() => ({ balance: START_BALANCE, fills: [] })),
    awake: [...names].sort(compareSeats),
    cleared: [],
    board: [],
    objects: {},
    inbox: perSeat(() => []),
    cursor: perSeat(() => 0),
    calendar: [],
  };
}

const awake = (state) => state.awake;

const view = (state, seat, names = {}) => ({
  seat,
  people: seatsOf(state).map((code) => ({ seat: code, name: names[code] ?? null })),
  seats: seatsOf(state),
  round: state.last_round + 1,
  tick: state.tick,
  supply: state.supply,
  price: state.price ?? PRICE,
  ...(state.topics && { topics: state.topics }),
  account: state.accounts[seat],
  last_market: state.cleared.slice(-1),
  board: state.board.slice(-12),
  objects: state.objects,
  notices: state.inbox[seat].slice(state.cursor[seat]),
  schedule: state.calendar.filter((entry) => entry.seat === seat).map((entry) => entry.due),
});

function objectActions(state, seat, other) {
  const mine = Object.entries(state.objects).find(([, object]) => object.owner === seat);
  const unused = ['pier', 'crane', 'dock'].find((name) => !Object.hasOwn(state.objects, name)) ?? `dock-${Object.keys(state.objects).length + 1}`;
  const [key, version] = mine ? [mine[0], mine[1].version] : [unused, 0];
  const list = [{
    kind: 'object',
    description: 'Create a public object, or update one you own. If several seats write the same key in one round only the first in rotation succeeds; the others get a conflict notice.',
    fields: [
      { name: 'key', type: 'string', description: 'Lower-case name: a letter, then up to 23 letters, digits or hyphens.' },
      { name: 'version', type: 'integer', description: '0 to create, otherwise the current version shown in view.objects.' },
      { name: 'value', type: 'string', options: VALUES },
    ],
    example: { kind: 'object', key, version, value: 'open' },
  }];
  if (mine && other) {
    list.push({
      kind: 'handoff',
      description: 'Give an object you own to another seat and wake that seat.',
      fields: [
        { name: 'key', type: 'string', description: 'An object you own.' },
        { name: 'version', type: 'integer', description: 'Its current version.' },
        TO_FIELD,
      ],
      example: { kind: 'handoff', key, version, to: other },
    });
  }
  return list;
}

function actions(state, seat) {
  const other = seatsOf(state).find((name) => name !== seat);
  const price = state.price ?? PRICE;
  const affordable = Math.min(MAX_QUANTITY, Math.floor(state.accounts[seat].balance / price));
  const topic = { name: 'topic', type: 'string', options: state.topics ?? TOPICS };
  const list = [{ kind: 'pass', description: 'Do nothing this round, then sleep until something reaches you: a message, a post, an object or your own reminder.', fields: [], example: { kind: 'pass' } }];
  if (affordable) {
    list.push({
      kind: 'buy',
      description: `Order goods at ${price} points each. When demand exceeds supply, orders fill in rotating priority and may fill partly or not at all; you pay only for what you get. There is no score: whether goods are worth it is for this resident to judge.`,
      fields: [{ name: 'quantity', type: 'integer', min: 1, max: affordable }],
      example: { kind: 'buy', quantity: 1 },
    });
  }
  if (other) {
    list.push({
      kind: 'message',
      description: 'Send one seat a private topic code. It arrives after this round settles and wakes that seat.',
      fields: [TO_FIELD, topic],
      example: { kind: 'message', to: other, topic: topic.options[0] },
    });
  }
  list.push({ kind: 'board', description: 'Post a topic code on the public board. Wakes everyone else.', fields: [topic], example: { kind: 'board', topic: topic.options[1] ?? topic.options[0] } });
  list.push(...objectActions(state, seat, other));
  list.push({
    kind: 'schedule',
    description: 'Set a reminder for yourself some virtual time units from now.',
    fields: [{ name: 'after', type: 'integer', min: 1, max: 365 }],
    example: { kind: 'schedule', after: 2 },
  });
  return list;
}

function checkObject(state, seat, action) {
  if (typeof action.key !== 'string' || !OBJECT_KEY.test(action.key)) {
    return refusal('Invalid object key.', 'Use a lower-case letter followed by up to 23 letters, digits or hyphens.', '物件名稱（`key`）要用小寫英文字母開頭，後面最多 23 個英文、數字或連字號。');
  }
  const object = Object.hasOwn(state.objects, action.key) ? state.objects[action.key] : null;
  const current = object?.version ?? 0;
  const badVersion = needsInteger(action, 'version', { min: 0, max: MAX_VERSION });
  if (badVersion) return badVersion;
  if (action.kind === 'handoff' && !object) return refusal(`There is no object named "${action.key}".`, 'Hand off an object that exists and that you own; see view.objects.', `沒有「${action.key}」這個物件，不能交接。`);
  if (action.version !== current) return refusal('Stale object version.', `The current version of "${action.key}" is ${current}.`, `物件「${action.key}」目前的更動次數是 ${current}，更動次數（\`version\`）請改成 ${current}。`);
  if (object && object.owner !== seat) return refusal('You do not own this object.', 'Pick an object whose owner is your seat, or create a new key with version 0.', `物件「${action.key}」不在這位居民手上，不能更動。`);
  return action.kind === 'object' ? needsOption(action, 'value', VALUES) : null;
}

function checkBuy(state, seat, action) {
  const badQuantity = needsInteger(action, 'quantity', { min: 1, max: MAX_QUANTITY });
  if (badQuantity) return badQuantity;
  const { balance } = state.accounts[seat];
  const price = state.price ?? PRICE;
  if (action.quantity * price <= balance) return null;
  const most = Math.floor(balance / price);
  return refusal('Insufficient balance.', `Your balance is ${balance} and each unit costs ${price}, so order at most ${most}.`, `點數不夠。目前有 ${balance} 點，每單位 ${price} 點，最多買得起 ${most} 單位。`);
}

function check(state, seat, action) {
  const shape = checkShape(action, SHAPES, words);
  if (shape) return shape;
  const refused = ('to' in action && needsOther(action, seat, seatsOf(state)))
    || ('topic' in action && needsOption(action, 'topic', state.topics ?? TOPICS));
  if (refused) return refused;
  if (action.kind === 'schedule') return needsInteger(action, 'after', { min: 1, max: 365 });
  if (action.kind === 'buy') return checkBuy(state, seat, action);
  return 'key' in action ? checkObject(state, seat, action) : null;
}

function notify(state, seat, notice) {
  state.inbox[seat].push({ tick: state.tick, ...notice });
}

function deliver(state) {
  const due = state.calendar.filter((entry) => entry.due <= state.tick);
  state.calendar = state.calendar.filter((entry) => entry.due > state.tick);
  for (const entry of due) notify(state, entry.seat, { kind: 'reminder' });
  state.awake = seatsOf(state).filter((seat) => state.inbox[seat].length > state.cursor[seat]);
}

// Nobody is awake: jump to the next reminder, or wake everyone when nothing is scheduled.
function wake(before) {
  const state = structuredClone(before);
  if (!state.calendar.length) {
    state.awake = seatsOf(state);
    return { state, how: 'idle' };
  }
  state.tick = Math.min(...state.calendar.map((entry) => entry.due));
  deliver(state);
  return { state, how: 'sleep' };
}

function clearMarket(state, order, decisions, round) {
  const wanted = (seat) => (decisions[seat]?.kind === 'buy' ? decisions[seat].quantity : 0);
  const fills = {};
  let remaining = state.supply;
  for (const seat of order) {
    const quantity = Math.min(remaining, wanted(seat));
    if (quantity) fills[seat] = { epoch: round, quantity, paid: quantity * (state.price ?? PRICE) };
    remaining -= quantity;
  }
  const demand = order.reduce((total, seat) => total + wanted(seat), 0);
  return { fills, outcome: { epoch: round, supply: state.supply, demand, filled: state.supply - remaining, remaining_supply: remaining } };
}

function writeObject(state, seat, action) {
  const current = Object.hasOwn(state.objects, action.key) ? state.objects[action.key] : null;
  if ((current?.version ?? 0) !== action.version) {
    notify(state, seat, { kind: 'conflict', key: action.key });
    return false;
  }
  state.objects[action.key] = { version: action.version + 1, owner: action.to ?? seat, value: action.value ?? current.value };
  return true;
}

const APPLY = {
  pass: () => 'passed',
  buy(state, seat, action, fills) {
    const fill = fills[seat];
    if (!fill) {
      notify(state, seat, { kind: 'unfilled' });
      return 'unfilled';
    }
    state.accounts[seat].balance -= fill.paid;
    state.accounts[seat].fills.push(fill);
    notify(state, seat, { kind: 'fill', ...fill });
    return 'filled';
  },
  schedule(state, seat, action) {
    state.calendar.push({ seat, due: state.tick + action.after });
    return 'scheduled';
  },
  message(state, seat, action) {
    notify(state, action.to, { sender: seat, kind: 'message', topic: action.topic });
    return 'sent';
  },
  board(state, seat, action) {
    state.board.push({ sender: seat, tick: state.tick, topic: action.topic });
    for (const other of seatsOf(state)) {
      if (other !== seat) notify(state, other, { kind: 'board', index: state.board.length });
    }
    return 'posted';
  },
  object: (state, seat, action) => (writeObject(state, seat, action) ? 'updated' : 'conflict'),
  handoff(state, seat, action) {
    if (!writeObject(state, seat, action)) return 'conflict';
    notify(state, action.to, { sender: seat, kind: 'handoff', key: action.key });
    return 'assigned';
  },
};

function settle(before, decisions) {
  const state = structuredClone(before);
  const round = state.last_round + 1;
  const seats = seatsOf(state);
  const offset = state.last_round % seats.length;
  const order = [...seats.slice(offset), ...seats.slice(0, offset)];

  // Legacy worlds retain their original state hashes. In larger markets only
  // unread notifications need to remain in the working state after a turn.
  for (const seat of Object.keys(decisions)) {
    if (seats.length > LEGACY_SEATS) state.inbox[seat] = [];
    state.cursor[seat] = state.inbox[seat].length;
  }
  const { fills, outcome } = clearMarket(state, order, decisions, round);
  state.cleared.push(outcome);

  const results = {};
  for (const seat of order.filter((name) => decisions[name])) {
    const action = decisions[seat];
    results[seat] = { kind: action.kind, outcome: APPLY[action.kind](state, seat, action, fills), ...(fills[seat] ? { fill: fills[seat] } : {}) };
  }
  state.last_round = round;
  state.tick += 1;
  deliver(state);
  return { state, results, events: [{ kind: 'market_cleared', data: { ...outcome, priority: order } }] };
}

// Posts carry a virtual time, not a round. Every "board" decision becomes exactly one post, in
// round order, so the settled decisions tell which round each post belongs to.
function listPosts(state, names, decisions) {
  const rounds = decisions.filter(({ round, action }) => action.kind === 'board' && round <= state.last_round).map(({ round }) => round).sort((left, right) => left - right);
  return state.board.map((post, index) => ({ round: rounds[index] ?? null, seat: post.sender, name: names[post.sender], topic: post.topic, label: topicName(post.topic) }));
}

function board(state, names, decisions = []) {
  const seats = seatsOf(state);
  const person = (seat) => ({ seat, name: names[seat] });
  const rounds = state.cleared.map((row) => row.epoch);
  const total = (field) => state.cleared.reduce((sum, row) => sum + row[field], 0);
  const spentBy = (seat, round) => state.accounts[seat].fills.filter((fill) => fill.epoch <= round).reduce((sum, fill) => sum + fill.paid, 0);
  return {
    metrics: [
      { id: 'filled', label: '累計買到', value: total('filled'), unit: '單位' },
      { id: 'demand', label: '累計想買', value: total('demand'), unit: '單位' },
      { id: 'awake', label: '下一輪要行動的居民', value: state.awake.length, unit: '位' },
      { id: 'posts', label: '公告', value: state.board.length, unit: '則' },
    ],
    charts: [
      {
        id: 'market', title: '每回合的供貨、想買與買到', type: 'bar', x: rounds, x_label: '回合', y_label: '單位',
        series: [['供貨', 'supply'], ['想買', 'demand'], ['買到', 'filled']].map(([name, field]) => ({ name, values: state.cleared.map((row) => row[field]) })),
      },
      {
        id: 'balances', title: '每位居民剩下的點數', type: 'line', x: [0, ...rounds], x_label: '回合', y_label: '點',
        series: seats.map((seat) => ({ name: names[seat], seat, values: [0, ...rounds].map((round) => START_BALANCE - spentBy(seat, round)) })),
      },
    ],
    tables: [
      { id: 'objects', title: '公共物件', columns: ['名稱', '狀態', '目前由誰保管', '更動次數'], rows: Object.entries(state.objects).map(([key, object]) => [key, VALUE_NAMES[object.value], names[object.owner], object.version]) },
      { id: 'board', title: '公告欄', columns: ['時間', '居民', '主題'], rows: state.board.slice(-12).map((post) => [post.tick, names[post.sender], topicName(post.topic)]) },
    ],
    feed: [],
    next_to_act: state.awake.map(person),
    objects: Object.entries(state.objects).map(([key, object]) => ({ key, value: object.value, label: VALUE_NAMES[object.value], keeper: person(object.owner), changes: object.version })),
    posts: listPosts(state, names, decisions),
  };
}

const NOTICES = {
  fill: (notice) => `第 ${notice.epoch} 回合買到 ${notice.quantity} 單位，付了 ${notice.paid} 點。`,
  unfilled: () => '上次想買貨，但是沒買到。',
  message: (notice, { names }) => `${personName(notice.sender, names)}私下告訴你：${topicName(notice.topic)}。`,
  board: (notice, { state, names }) => {
    const post = state.board[notice.index - 1];
    return `${personName(post.sender, names)}貼了公告：${topicName(post.topic)}。`;
  },
  handoff: (notice, { names }) => `${personName(notice.sender, names)}把「${notice.key}」交給你保管。`,
  conflict: (notice) => `你想更動「${notice.key}」，但別人先動了，所以沒有成功。`,
  reminder: () => '你設的提醒時間到了。',
};

// The view in plain Chinese lines.
function tell(state, seat, names) {
  const { account, last_market: [last], notices, objects, schedule, tick } = view(state, seat);
  return [
    `你有 ${account.balance} 點。貨物每單位 ${state.price ?? PRICE} 點，這回合全部居民合計最多能買 ${state.supply} 單位。`,
    ...listPeople(seatsOf(state), names),
    ...(last ? [`上一回合：供貨 ${last.supply} 單位，大家想買 ${last.demand} 單位，實際賣出 ${last.filled} 單位。`] : []),
    ...listOf('你收到的新通知：', notices.map((notice) => NOTICES[notice.kind](notice, { state, names }))),
    ...listOf('公告欄最近的內容：', state.board.slice(-12).map((post) => `${personName(post.sender, names)}：${topicName(post.topic)}`)),
    ...listOf('公共物件：', Object.entries(objects).map(([key, object]) => `「${key}」：${VALUE_NAMES[object.value]}，由${personName(object.owner, names)}保管，更動次數 ${object.version}`)),
    ...listOf('你設好的提醒：', schedule.map((due) => `${due - tick} 個時間單位以後`)),
  ];
}

function isState(state, seats) {
  if (!validSettings(state, harborSettings)) return false;
  const isSeat = isOneOf(...seats);
  const isTopic = isOneOf(...(state.topics ?? TOPICS));
  const isKey = (key) => typeof key === 'string' && OBJECT_KEY.test(key);
  const details = {
    fill: hasFields({ epoch: isWhole, quantity: isWhole, paid: isWhole }),
    unfilled: () => true,
    message: hasFields({ sender: isSeat, topic: isTopic }),
    board: ({ index }) => isWhole(index) && index >= 1 && index <= state.board.length,
    handoff: hasFields({ sender: isSeat, key: isKey }),
    conflict: hasFields({ key: isKey }),
    reminder: () => true,
  };
  const isNotice = (notice) => hasFields({ tick: isWhole, kind: isOneOf(...Object.keys(details)) })(notice) && details[notice.kind](notice);
  return hasFields({
    supply: isWhole, last_round: isWhole, tick: isWhole,
    accounts: isPerSeat(seats, hasFields({ balance: isWhole, fills: isListOf(details.fill) })),
    awake: isListOf(isSeat),
    cleared: isListOf(hasFields({ epoch: isWhole, supply: isWhole, demand: isWhole, filled: isWhole, remaining_supply: isWhole })),
    board: isListOf(hasFields({ sender: isSeat, tick: isWhole, topic: isTopic })),
    objects: isMapOf(isKey, hasFields({ version: isWhole, owner: isSeat, value: isOneOf(...VALUES) })),
    inbox: isPerSeat(seats, isListOf(isNotice)),
    cursor: isPerSeat(seats, isWhole),
    calendar: isListOf(hasFields({ seat: isSeat, due: isWhole })),
  })(state);
}

export const template = { meta, readConfigField: readTopics, words, wordsFor, init, awake, view, actions, check, settle, wake, isState, board, tell };
