// When somebody last looked at AEON in this browser, so a page can say what is new. A visit ends once nobody has looked
// for half an hour. It stays in this browser; where nothing can be stored, nothing is called new.
import { spaceId } from './space.mjs';

const KEY = `aeon-visit:${spaceId}`;
const AWAY = 30 * 60_000;

// since: when the visit before this one ended. seen: the last moment somebody looked. Both are null the first time.
export const nextVisit = ({ since = null, seen = null }, now) => ({ since: seen !== null && now - seen > AWAY ? seen : since, seen: now });

function read() {
  try {
    return JSON.parse(localStorage.getItem(KEY)) ?? {};
  } catch {
    return {};
  }
}

export function noteVisit() {
  try {
    localStorage.setItem(KEY, JSON.stringify(nextVisit(read(), Date.now())));
  } catch {
    // A browser that stores nothing still shows everything else.
  }
}

export function isNew(at) {
  const { since = null } = read();
  return since !== null && Date.parse(at) > since;
}
