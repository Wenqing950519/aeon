// Market inputs can also arrive in an imported record. The same limits apply there.
import { sameValue } from '../core/canonical.mjs';
import { AeonError } from '../core/errors.mjs';
import { onlyFields, readInteger, readList, readObject, readOption, readText } from '../core/input.mjs';

export const CATEGORIES = ['shop', 'travel', 'cloud'];
export const PRICE_RANGE = { min: 1, max: 1000 };
export const QUOTE_RANGE = { min: 1, max: 60 };
export const STEP_RANGE = { min: 2, max: 60, default: 12 };

function distinct(entries, field) {
  if (new Set(entries).size !== entries.length) {
    throw new AeonError('invalid_input', { field, zh: '不能重複。', en: 'entries must be unique' });
  }
}

export function readTopics(config) {
  const topics = readList(config, 'topics', { min: 1, max: 20 }).map((raw) => {
    const topic = readText({ topic: raw }, 'topic', { max: 32 });
    if (Object.hasOwn(Object.prototype, topic) || !/^[\p{L}\p{M}\p{N} _-]+$/u.test(topic)) {
      throw new AeonError('invalid_input', { field: 'topics', zh: '主題請用文字、數字、空格、底線或連字號，避開保留字。', en: 'use letters, digits, spaces, underscores or dashes, avoiding reserved names' });
    }
    return topic;
  });
  distinct(topics, 'topics');
  return topics;
}

function readProduct(raw, max) {
  const offer = readObject({ offer: raw }, 'offer');
  onlyFields(offer, ['id', 'vendor', 'label', 'base', 'fee', 'stock', 'category', 'details']);
  const id = readText(offer, 'id', { max: 40 });
  if (Object.hasOwn(Object.prototype, id) || !/^[a-zA-Z0-9_-]+$/u.test(id)) {
    throw new AeonError('invalid_input', { field: 'id', zh: '商品編號請用英文字母、數字、底線或連字號，避開保留字。', en: 'use a non-reserved product ID with letters, digits, underscores or dashes' });
  }
  return {
    id,
    vendor: readText(offer, 'vendor', { max: 80 }),
    label: readText(offer, 'label', { max: 100 }),
    base: readInteger(offer, 'base', { min: 0, max }),
    fee: readInteger(offer, 'fee', { min: 0, max: 100000, fallback: 0 }),
    stock: readInteger(offer, 'stock', { min: 0, max: 10000, fallback: 8 }),
    category: readOption(offer, 'category', CATEGORIES, 'shop'),
    details: readText(offer, 'details', { max: 500, fallback: '' }),
  };
}

export function readCatalog(config, { maxBase = 100000, uplift = 0 } = {}) {
  const catalog = readList(config, 'catalog', { min: 1, max: 24 }).map((raw) => {
    const offer = readProduct(raw, maxBase);
    return { ...offer, base: offer.base + uplift };
  });
  distinct(catalog.map(({ id }) => id), 'catalog');
  // Every catalog lookup is retained in the task history. Reserve space for the
  // action, response envelope and final packet pointers in D1's 2 MB row.
  const steps = readInteger(config, 'max_steps', { ...STEP_RANGE, fallback: STEP_RANGE.default });
  const prices = catalog.map((offer) => ({ ...offer, total: offer.base + offer.fee }));
  const bytes = new TextEncoder().encode(JSON.stringify(prices)).length;
  if ((bytes + 512) * steps > 1_800_000) {
    throw new AeonError('invalid_input', { field: 'catalog', zh: '逐步保存這份商品目錄會超過空間上限。請縮短商品說明、減少商品或調低步數上限。', en: 'a full history of this catalog exceeds storage limits. Shorten the descriptions, reduce the list or lower max_steps' });
  }
  return catalog;
}

// Leave absent fields out of old states, including those reconstructed during replay.
export function harborSettings(config) {
  return {
    ...(Object.hasOwn(config, 'price') && { price: readInteger(config, 'price', PRICE_RANGE) }),
    ...(Object.hasOwn(config, 'topics') && { topics: readTopics(config) }),
  };
}

export function shopSettings(config, saved = false) {
  const settings = {};
  if (Object.hasOwn(config, 'quote_ttl')) settings.quote_ttl = readInteger(config, 'quote_ttl', QUOTE_RANGE);
  if (Object.hasOwn(config, 'catalog')) {
    const uplift = saved ? 0 : readInteger(config, 'price_uplift', { min: 0, max: 10000, fallback: 0 });
    settings.catalog = readCatalog(config, { maxBase: saved ? 110000 : 100000, uplift });
  }
  return settings;
}

export function validSettings(state, read) {
  try {
    const settings = read(state, true);
    return Object.entries(settings).every(([key, value]) => sameValue(value, state[key]));
  } catch {
    return false;
  }
}
