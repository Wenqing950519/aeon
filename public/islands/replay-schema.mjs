const FIELDS = ['version', 'edition', 'demo', 'kind', 'events'];
const KINDS = {
  procurement: ['catalog', 'quote', 'commit', 'orders', 'finish', 'refused'],
  harbor: ['pass', 'buy', 'message', 'board', 'object', 'handoff', 'schedule'],
  freeform: ['intent', 'pass'],
  host: ['ruling'],
  assignment: ['report'],
};
const DEMO_EVENTS = ['start', 'catalog', 'quote', 'quote', 'commit', 'orders', 'finish', 'done'];

function hasReplayFields(value) {
  if (value === null || typeof value !== 'object') return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) &&
    Reflect.ownKeys(value).length === FIELDS.length && FIELDS.every((field) => Object.hasOwn(value, field));
}

function validEvents(events, kind, demo) {
  if (!Array.isArray(events) || events.length < 3 || events[0] !== 'start' || events.at(-1) !== 'done') return false;
  if (Object.keys(events).length !== events.length) return false;
  if (demo) {
    return kind === 'procurement' && events.length === DEMO_EVENTS.length &&
      DEMO_EVENTS.every((action, index) => events[index] === action);
  }
  return Array.from(events).slice(1, -1).every((event) => KINDS[kind].includes(event));
}

export function validateReplay(value) {
  if (!hasReplayFields(value)) return null;
  const { version, edition, demo, kind, events } = value;
  if (version !== 1 || !Number.isSafeInteger(edition) || edition < 1 || typeof demo !== 'boolean') return null;
  if (typeof kind !== 'string' || !Object.hasOwn(KINDS, kind) || !validEvents(events, kind, demo)) return null;
  return Object.freeze({ version, edition, demo, kind, events: Object.freeze([...events]) });
}
