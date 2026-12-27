// Helpers shared by the templates. A template refuses an action by returning
// { en, fix, zh }: `en` and `fix` for the AI that sent it, `zh` for a person who pasted it.
import { isInteger, isObject } from '../core/input.mjs';

export const refusal = (en, fix, zh) => ({ en, fix, zh });

// Worlds created before the capacity increase keep their exact state for replay.
export const LEGACY_SEATS = 12;
export const MAX_SEATS = 144;
export const compareSeats = (left, right) => Number(left.slice(1)) - Number(right.slice(1));

export const seatName = (index) => `s${String(index + 1).padStart(2, '0')}`;

// For files a person brings along. A name such as "__proto__" must never become the key of an object.
export const isSeatName = (value) => {
  if (typeof value !== 'string' || !/^s\d{2,3}$/.test(value)) return false;
  const n = Number(value.slice(1));
  return n >= 1 && n <= MAX_SEATS && value === seatName(n - 1);
};

export const isShortText = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max;

// What a person calls each field of an action. The API name follows in backticks as a hint.
const FIELD_NAMES = {
  option: '選項編號', reason: '理由', citation: '引用的選項編號', share: '公開推薦語',
  quantity: '數量', to: '要給誰', topic: '主題', key: '物件名稱', version: '物件的更動次數', value: '物件狀態', after: '多久以後提醒',
  category: '商品類別', offer_id: '商品編號', quote_id: '報價編號', idempotency_key: '訂單代號', confirm: '確認購買', note: '說明',
  do: '想做的事', say: '想說的話', public: '公開結果', kind: '要做的動作',
};

const fieldName = (field) => (Object.hasOwn(FIELD_NAMES, field) ? `${FIELD_NAMES[field]}（\`${field}\`）` : `\`${field}\``);

const listFields = (fields) => fields.map(fieldName).join('、');

// Each needs* helper returns null when the field is fine.
export const needsInteger = (action, field, { min, max }) => (isInteger(action[field], min, max)
  ? null
  : refusal(`"${field}" must be an integer from ${min} to ${max}.`, `Send "${field}" as a whole number from ${min} to ${max}.`, `${fieldName(field)}：要填 ${min} 到 ${max} 的整數。`));

export const needsOption = (action, field, options) => (options.includes(action[field])
  ? null
  : refusal(`"${field}" must be one of: ${options.join(', ')}.`, `Set "${field}" to one of: ${options.join(', ')}.`, `${fieldName(field)}：只能填這幾個：${options.map((option) => `\`${option}\``).join('、')}。`));

export const needsText = (action, field, max) => (isShortText(action[field], max)
  ? null
  : refusal(`"${field}" must be text of 1 to ${max} characters.`, `Send "${field}" as text of 1 to ${max} characters.`, `${fieldName(field)}：要寫 1 到 ${max} 個字。`));

export function needsOther(action, seat, seats) {
  if (action.to !== seat && seats.includes(action.to)) return null;
  const others = seats.filter((name) => name !== seat);
  if (!others.length) return refusal('There is no other resident in this world.', 'Pick an action that needs no recipient.', '這個世界裡沒有其他居民，請換一個動作。');
  return refusal('Invalid recipient.', `"to" must be the code of another resident: ${others.join(', ')}.`, `${fieldName('to')}：要填另一位居民的代號：${others.map((name) => `\`${name}\``).join('、')}。`);
}

// Names the sender made up. A refusal stays in the activity log and in front of the admin, in AEON's own words. So it
// repeats only the first few, and only what looks like a name.
export const madeUp = (names) => names.slice(0, 5).map((name) => (/^[\p{L}\p{N}_-]{1,20}$/u.test(name) ? name : '…'));

// The action must be an object with a known kind and exactly the listed fields.
// `shapes` maps kind -> { required: [...], optional: [...] }; `words` maps kind -> { name }.
export function checkShape(action, shapes, words) {
  if (!isObject(action) || !Object.hasOwn(shapes, action.kind)) {
    const kinds = Object.keys(shapes);
    return refusal(`Unknown action. "kind" must be one of: ${kinds.join(', ')}.`, undefined, `看不懂要做什麼。${fieldName('kind')}可以是：${kinds.map((kind) => `${words[kind].name}（\`${kind}\`）`).join('、')}。`);
  }
  const { required = [], optional = [] } = shapes[action.kind];
  const { name } = words[action.kind];
  const missing = required.filter((field) => !Object.hasOwn(action, field));
  if (missing.length) return refusal(`Action "${action.kind}" is missing: ${missing.join(', ')}.`, `Add ${missing.join(', ')}.`, `「${name}」還少寫了：${listFields(missing)}。`);
  const extra = madeUp(Object.keys(action).filter((field) => field !== 'kind' && !required.includes(field) && !optional.includes(field)));
  if (extra.length) return refusal(`Action "${action.kind}" does not take: ${extra.join(', ')}.`, 'Remove the extra fields.', `「${name}」不需要：${listFields(extra)}。請拿掉再交一次。`);
  return null;
}

// How a person reads a resident's code: 小滿（`s02`）
export const personName = (seat, names) => (names[seat] ? `${names[seat]}（\`${seat}\`）` : `\`${seat}\``);

// What somebody in the world wrote may run over several lines. All but the first get a mark, so that none of them passes
// for a heading or an entry of the text around it.
export const quoted = (text) => text.replace(/\r\n?|\n/g, '\n  > ');

// A titled list, or nothing when it would be empty.
export const listOf = (title, lines) => (lines.length ? [`${title}\n${lines.map((line) => `- ${quoted(line)}`).join('\n')}`] : []);

export const listPeople = (seats, names) => listOf('這裡的居民：', seats.map((seat) => personName(seat, names)));
