// What came out of a world of each template, for a report that somebody can pass on.
//   sum(state, names, decisions, board) -> { facts, people }
//     decisions = [{ round, seat, action }] so far, board = what the template's own board() gave
//     facts     sentences, the most important one first
//     people    { columns, rows }, one row per resident. A column is { label, unit }: 買到 with 單位 reads 買到 3 單位. One
//               without a unit holds words that need no label.
import { settledChoices } from './evaluation.mjs';
import { compareSeats } from './shape.mjs';

const MOST_NAMES = 5;

const total = (items, pick) => items.reduce((sum, item) => sum + pick(item), 0);
const inOrder = (places) => Object.keys(places).sort(compareSeats);
const chosenBy = (decisions, kinds) => Map.groupBy(decisions.filter(({ action }) => kinds.includes(action.kind)), ({ seat }) => seat);

function listNames(seats, names) {
  const known = seats.map((seat) => names[seat]);
  return known.length > MOST_NAMES ? `${known.slice(0, MOST_NAMES - 2).join('、')}等 ${known.length} 位` : known.join('、');
}

function demandFact(demand, filled) {
  if (!demand) return '沒有人想買貨。';
  return demand > filled ? `有 ${demand - filled} 單位想買卻沒買到。` : '想買的都買到了。';
}

function harbor({ accounts, cleared }, names, decisions) {
  const seats = inOrder(accounts);
  const [supply, demand, filled] = ['supply', 'demand', 'filled'].map((field) => total(cleared, (round) => round[field]));
  const bought = new Map(seats.map((seat) => [seat, total(accounts[seat].fills, ({ quantity }) => quantity)]));
  const tried = chosenBy(decisions, ['buy']);
  const talked = chosenBy(decisions, ['message', 'board']);
  const most = Math.max(...bought.values());
  const best = seats.filter((seat) => bought.get(seat) === most);
  const unlucky = seats.filter((seat) => tried.has(seat) && !bought.get(seat));
  const talks = total([...talked.values()], ({ length }) => length);
  return {
    facts: [
      `${cleared.length} 回合裡一共供貨 ${supply} 單位，大家想買 ${demand} 單位，買到 ${filled} 單位。${demandFact(demand, filled)}`,
      most > 0 && best.length < seats.length && `買到最多的是${listNames(best, names)}，${best.length > 1 ? '各 ' : ''}${most} 單位。`,
      unlucky.length > 0 && `${listNames(unlucky, names)}想買過，但一次也沒買到。`,
      talks > 0 && `居民之間傳訊息和貼公告一共 ${talks} 次。`,
    ].filter(Boolean),
    people: {
      columns: [{ label: '居民' }, { label: '買到', unit: '單位' }, { label: '花掉', unit: '點' }, { label: '剩下', unit: '點' }, { label: '想買', unit: '次' }, { label: '傳訊息和貼公告', unit: '次' }],
      rows: seats.map((seat) => [
        names[seat], bought.get(seat), total(accounts[seat].fills, ({ paid }) => paid), accounts[seat].balance,
        tried.get(seat)?.length ?? 0, talked.get(seat)?.length ?? 0,
      ]),
    },
  };
}

const ENDING = { finished: '自己結束', step_limit: '步數用完', open: '還沒做完' };

function procurement({ seats: desks, budget }, names, decisions, { products }) {
  const seats = inOrder(desks);
  const spent = (seat) => total(desks[seat].orders, (order) => order.total);
  const notes = new Map(decisions.filter(({ action }) => action.kind === 'finish').map(({ seat, action }) => [seat, action.note]));
  const buyers = seats.filter((seat) => desks[seat].orders.length);
  const without = (done) => seats.filter((seat) => !desks[seat].orders.length && (desks[seat].done ?? 'open') === done).length;
  const groups = [[buyers.length, '位買了東西'], [without('finished'), '位決定不買'], [without('step_limit'), '位用完步數也沒買'], [without('open'), '位還沒做完']];
  return {
    facts: [
      `${seats.length} 位居民裡，${groups.filter(([count]) => count).map(([count, what]) => `${count} ${what}`).join('，')}。`,
      `一共花了 ${total(seats, spent)} 點。每位的預算是 ${budget} 點，沒有人超過。`,
    ],
    people: {
      columns: [{ label: '居民' }, { label: '買了什麼' }, { label: '花掉', unit: '點' }, { label: '用了', unit: '步' }, { label: '怎麼結束' }, { label: '居民的說明' }],
      rows: seats.map((seat) => [
        names[seat], desks[seat].orders.map(({ offer_id: id, quantity }) => `${products[id]} × ${quantity}`).join('、') || '沒買',
        spent(seat), desks[seat].steps, ENDING[desks[seat].done ?? 'open'], notes.get(seat) ?? '',
      ]),
    },
  };
}

function freeform({ round, narration }, names, decisions) {
  const done = decisions.filter((decision) => decision.round <= round);
  const spoken = Map.groupBy(done.filter(({ action }) => action.say), ({ seat }) => seat);
  const last = new Map(done.filter(({ action }) => action.do).map(({ seat, action }) => [seat, action.do]));
  return {
    facts: [
      `完成 ${round} 回合，大家一共說了 ${total([...spoken.values()], ({ length }) => length)} 次話。`,
      narration.length > 0 && `最後的情況：${narration.at(-1).text}`,
    ].filter(Boolean),
    people: { columns: [{ label: '居民' }, { label: '說話', unit: '次' }, { label: '最後做的事' }], rows: Object.keys(names).map((seat) => [names[seat], spoken.get(seat)?.length ?? 0, last.get(seat) ?? '']) },
  };
}

function evaluation(state, names, decisions) {
  const done = settledChoices(state, decisions);
  const choices = Map.groupBy(done, ({ seat }) => seat);
  const items = new Map(state.catalog.map((item) => [item.id, item]));
  const citations = (entries) => entries.filter(({ action }) => action.citation).length;
  const kind = state.citation_mode ? '要求引用' : '自願引用';
  return {
    facts: [
      '完成 ' + state.round + ' 回合，共做出 ' + total([...choices.values()], (entries) => entries.length) + ' 次選擇。',
      kind + '共 ' + citations(done) + ' 次。其中 ' + done.filter(({ action }) => action.citation_method === 'source_name').length + ' 次由理由中唯一相符的資料名稱辨識。未查證資料內容。',
      state.sharing ? '居民可以看到其他人上一回合公開的推薦。' : '居民各自作答，看不到其他人的選擇。',
    ],
    people: {
      columns: [{ label: '居民' }, { label: '選擇', unit: '次' }, { label: '最近一次選擇' }, { label: kind, unit: '次' }, { label: '當時引用的資料' }],
      rows: inOrder(state.orders).map((seat) => {
        const entries = choices.get(seat) ?? [];
        const last = entries.at(-1)?.action;
        return [names[seat], entries.length, items.get(last?.option)?.name ?? '未選', citations(entries), items.get(last?.citation)?.source ?? '未引用'];
      }),
    },
  };
}

const SUMS = { harbor, procurement, freeform, tool_choice: evaluation, geo_eval: evaluation };

export const sum = (template, ...given) => SUMS[template](...given);
