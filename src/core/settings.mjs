// Settings of whole AEON: its name, the pause switch, defaults, and the rule switches.
import { AeonError } from './errors.mjs';
import { isObject, onlyFields, readFlag, readInteger, readText } from './input.mjs';
import { RULES } from './rules.mjs';
import { AEON_LOG, transact } from './tx.mjs';

export const ADMIN = { kind: 'admin' };
export const SYSTEM = { kind: 'system' };
export const SCRIPT = { kind: 'script' };

const RUNNING = { paused: false, reason: null, at: null, by: null };

const DEFAULT_OPTIONS = {
  name: '紀元',
  name_en: 'AEON',
  lease_minutes: 20,
  key_days: 30,
  memory_limit: 40,
  auto_pause_minutes: 30,
  pause_on_critical: true,
  default_guidelines: '請專注於這個世界的目的，用居民自己的身分做決定。不要岔題，也不要聯絡世界以外的人或網站。',
};

const RANGES = {
  lease_minutes: { min: 1, max: 240 },
  key_days: { min: 1, max: 365 },
  memory_limit: { min: 5, max: 200 },
  auto_pause_minutes: { min: 1, max: 1440 },
};

const readSetting = async (store, key, fallback) => (await store.get('settings', { key }))?.value ?? fallback;

const fillOptions = (saved) => ({ ...DEFAULT_OPTIONS, ...saved });

const fillRules = (saved) => Object.fromEntries(RULES.map(({ id, threshold }) => [id, {
  enabled: saved?.[id]?.enabled ?? true,
  threshold: saved?.[id]?.threshold ?? threshold?.default ?? null,
}]));

export const readAeonState = (store) => readSetting(store, 'aeon', RUNNING);

export const readOptions = async (store) => fillOptions(await readSetting(store, 'options', {}));

// { rule_id: { enabled, threshold } } with defaults filled in.
export const readRuleSwitches = async (store) => fillRules(await readSetting(store, 'rules', {}));

// change(what is stored, or null) -> what to store. The row is read once and the write only lands if
// it still holds exactly that, so a simultaneous change makes the whole command run again.
export async function changeSetting(tx, key, change) {
  const row = await tx.store.get('settings', { key });
  const value = change(row?.value ?? null);
  if (row) tx.update('settings', { key, value: row.value }, { value });
  else tx.insert('settings', { key, value });
}

// For a value that does not depend on the one before it.
export const saveSetting = (tx, key, value) => changeSetting(tx, key, () => value);

// Refuse while paused, and make the commit fail if a pause lands in the meantime.
export async function requireAeonActive(tx) {
  const row = await tx.store.get('settings', { key: 'aeon' });
  if (row?.value.paused) throw new AeonError('aeon_paused');
  if (row) tx.require('settings', { key: 'aeon', value: row.value });
  else tx.require('settings', { key: 'aeon' }, 0);
}

function readNewOptions(input, before) {
  const after = { ...before };
  for (const [field, range] of Object.entries(RANGES)) after[field] = readInteger(input, field, { ...range, fallback: before[field] });
  after.pause_on_critical = readFlag(input, 'pause_on_critical', before.pause_on_critical);
  after.name = readText(input, 'name', { max: 40, fallback: before.name });
  after.name_en = readText(input, 'name_en', { max: 40, fallback: before.name_en });
  after.default_guidelines = readText(input, 'default_guidelines', { max: 1000, fallback: before.default_guidelines });
  return after;
}

export async function writeOptions(ctx, input) {
  onlyFields(input, Object.keys(DEFAULT_OPTIONS));
  return transact(ctx, async (tx) => {
    let before;
    let after;
    await changeSetting(tx, 'options', (saved) => {
      before = fillOptions(saved);
      after = readNewOptions(input, before);
      return after;
    });
    tx.event(AEON_LOG, { kind: 'settings_changed', actor: ADMIN, data: { before, after } });
    return { settings: after };
  });
}

export async function listRules(ctx) {
  const switches = await readRuleSwitches(ctx.store);
  return { rules: RULES.map((rule) => ({ ...rule, threshold: rule.threshold ?? null, enabled: switches[rule.id].enabled, value: switches[rule.id].threshold })) };
}

function readSwitch(rule, wanted, before) {
  if (!isObject(wanted)) throw new AeonError('invalid_input', { field: rule.id, zh: '必須是物件。', en: 'must be a JSON object' });
  onlyFields(wanted, ['enabled', 'value']);
  const enabled = readFlag(wanted, 'enabled', before.enabled);
  if (!rule.threshold) return { enabled, threshold: null };
  const { min, max } = rule.threshold;
  return { enabled, threshold: readInteger(wanted, 'value', { min, max, fallback: before.threshold }) };
}

export async function writeRules(ctx, input) {
  onlyFields(input, RULES.map((rule) => rule.id));
  await transact(ctx, async (tx) => {
    await changeSetting(tx, 'rules', (saved) => {
      const before = fillRules(saved);
      return Object.fromEntries(RULES.map((rule) => [rule.id, readSwitch(rule, input[rule.id] ?? {}, before[rule.id])]));
    });
    tx.event(AEON_LOG, { kind: 'rules_changed', actor: ADMIN, data: { changed: input } });
  });
  return listRules(ctx);
}
