// Field readers for request bodies. Each returns a clean value or throws invalid_input.
import { AeonError } from './errors.mjs';

const refuse = (field, zh, en) => {
  throw new AeonError('invalid_input', { field, zh, en });
};

export const isObject = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const isInteger = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

export function onlyFields(input, allowed) {
  for (const field of Object.keys(input)) {
    if (!allowed.includes(field)) refuse(field, '不是這裡可用的欄位。', 'is not accepted here');
  }
}

// `fallback` makes the field optional. An empty string counts as missing.
export function readText(input, field, { max = 200, fallback } = {}) {
  const value = input[field];
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    return refuse(field, '必須填寫。', 'is required');
  }
  if (typeof value !== 'string') return refuse(field, '必須是文字。', 'must be text');
  const text = value.trim();
  if (!text && fallback === undefined) return refuse(field, '必須填寫。', 'is required');
  if (text.length > max) return refuse(field, `不能超過 ${max} 個字。`, `must be at most ${max} characters`);
  return text;
}

export function readInteger(input, field, { min, max, fallback }) {
  const value = input[field] ?? fallback;
  if (!isInteger(value, min, max)) refuse(field, `必須是 ${min} 到 ${max} 的整數。`, `must be an integer from ${min} to ${max}`);
  return value;
}

export function readOption(input, field, options, fallback) {
  const value = input[field] ?? fallback;
  if (!options.includes(value)) refuse(field, `必須是 ${options.join('、')} 其中之一。`, `must be one of ${options.join(', ')}`);
  return value;
}

export function readFlag(input, field, fallback = false) {
  const value = input[field] ?? fallback;
  if (typeof value !== 'boolean') refuse(field, '必須是 true 或 false。', 'must be true or false');
  return value;
}

export function readObject(input, field, fallback) {
  const value = input[field] ?? fallback;
  if (!isObject(value)) refuse(field, '必須是物件。', 'must be a JSON object');
  return value;
}

export function readList(input, field, { min = 0, max = 50, fallback } = {}) {
  const value = input[field] ?? fallback;
  if (!Array.isArray(value) || value.length < min || value.length > max) {
    refuse(field, `必須是 ${min} 到 ${max} 項的清單。`, `must be a list of ${min} to ${max} entries`);
  }
  return value;
}
