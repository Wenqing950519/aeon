// Small checks that a template combines to describe its state. Each takes a value and answers true or
// false. They are for backups, where a state comes from a file instead of from the template itself.
import { isObject } from '../core/input.mjs';

export const isWhole = (value) => Number.isSafeInteger(value) && value >= 0;

export const isText = (value) => typeof value === 'string';

export const isListOf = (isItem) => (value) => Array.isArray(value) && value.every((item) => isItem(item));

export const isOneOf = (...options) => (value) => options.includes(value);

// An object with at least these fields.
export const hasFields = (fields) => (value) => isObject(value)
  && Object.entries(fields).every(([name, isGood]) => Object.hasOwn(value, name) && isGood(value[name]));

export const isMapOf = (isKey, isItem) => (value) => isObject(value) && Object.entries(value).every(([key, item]) => isKey(key) && isItem(item));

// An entry for each of these residents and for nobody else.
export const isPerSeat = (seats, isItem) => (value) =>
  isMapOf(isOneOf(...seats), isItem)(value) && Object.keys(value).length === seats.length;
