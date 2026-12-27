// The template registry. A template module exports `template` with:
//   meta                               id, version, texts, mode ('rounds' | 'episode'), seats, config fields
//   init({ config, seats, rng })       initial state; seats = [{ seat, name }]
//   awake(state)                       seats that owe a decision
//   view(state, seat, names)           what this seat may see, and nothing else
//   tell(state, seat, names)           the same in plain Chinese lines, for prompts a person copies
//   words                              kind -> { name, does, fields?, example? }, the actions in Chinese
//   actions(state, seat)               legal action kinds with fields and an example
//   check(state, seat, action)         null, or { en, fix, zh }
//   settle(state, decisions, rng, ruling)  rounds mode -> { state, results, events }
//   step(state, seat, action, rng)     episode mode -> { state, observation, done }
//   isState(state, seats)              true when this could be a state of a world with these seats
//   board(state, names, decisions)     { metrics, charts, tables, feed, ... } for the dashboard;
//                                      decisions = [{ round, seat, action }] so far
// Optional:
//   readConfigField(config, field, seats)   validate a structured config entry (already decoded)
//   wake(state)                        nobody is awake -> { state, how: 'sleep' | 'idle' }
//   text(action)                       free text used by the repetition rule
//   tellStep(step), refusedBecause(observation)      required in episode mode, in Chinese
//   fillIn(steps, action), stepsExample              required in episode mode, for several steps in one answer: puts in what
//                                      the steps before it brought, and shows how such an answer is written
//   hostView, tellHost, checkRuling, rulingExample   required when meta.hosted is true
// Templates are pure: they never mutate their input and use only `rng` for chance.
import { AeonError, mustFind } from '../core/errors.mjs';
import { onlyFields, readInteger, readObject, readText } from '../core/input.mjs';
import { template as freeform } from './freeform.mjs';
import { template as geoEval } from './geo-eval.mjs';
import { template as harbor } from './harbor.mjs';
import { template as procurement } from './procurement.mjs';
import { template as toolChoice } from './tool-choice.mjs';

const TEMPLATES = new Map([harbor, procurement, freeform, toolChoice, geoEval].map((template) => [template.meta.id, template]));

export const templateById = (id) => mustFind(TEMPLATES.get(id), 'template');

export const listTemplates = () => ({ templates: [...TEMPLATES.values()].map((template) => template.meta) });

// The form sends { resident_id: text }; templates know residents by seat.
function readResidentTexts(config, field, seats) {
  const texts = readObject(config, field.key, field.default);
  onlyFields(texts, seats.map((entry) => entry.resident_id));
  return Object.fromEntries(seats.map((entry) => [entry.seat, readText(texts, entry.resident_id, { max: field.max, fallback: '' })]).filter(([, text]) => text));
}

const FIELD_READERS = {
  integer: (config, field) => readInteger(config, field.key, { min: field.min, max: field.max, fallback: field.default }),
  text: (config, field) => readText(config, field.key, { max: field.max, fallback: field.required ? undefined : field.default }),
  resident_text: readResidentTexts,
  json: (config, field, seats, template) => template.readConfigField(config, field, seats),
};

// `seats` = [{ seat, resident_id }]. Reads the template's own settings, filling defaults.
export function readConfig(template, config, seats) {
  onlyFields(config, template.meta.config.map((field) => field.key));
  // Absent optional additions stay absent. Old worlds replay with exactly their original settings.
  const fields = template.meta.config.filter((field) => field.required || field.default !== undefined || Object.hasOwn(config, field.key));
  return Object.fromEntries(fields.map((field) => [field.key, FIELD_READERS[field.type](config, field, seats, template)]));
}

export function checkSeatCount(template, count) {
  const { min, max } = template.meta.seats;
  if (count < min || count > max) throw new AeonError('invalid_input', { field: 'residents', zh: `「${template.meta.name}」需要 ${min} 到 ${max} 位居民。`, en: `needs ${min} to ${max} residents` });
}
