// Activity logs, kept in memory and extended: each call only asks for what is new since the last one.
import { api } from './api.mjs';

const PAGE = 500;
const feeds = new Map();

async function extend(feed, path) {
  let more = true;
  while (more) {
    const page = await api.get(path, { query: { after: feed.last, limit: PAGE } });
    if (page.events.length) feed.events = [...feed.events, ...page.events];
    feed.people = page.people;
    feed.last = page.last_seq;
    more = page.has_more;
  }
  return { events: feed.events, people: feed.people };
}

// Two callers at once share one request, so no entry is ever added twice.
async function readFeed(path, stamp = null) {
  if (!feeds.has(path)) feeds.set(path, { events: [], people: {}, last: 0, pending: null, stamp: null });
  const feed = feeds.get(path);
  if (stamp && feed.stamp === stamp) return { events: feed.events, people: feed.people };
  feed.stamp = stamp;
  feed.pending ??= extend(feed, path).finally(() => { feed.pending = null; });
  return feed.pending;
}

// All resolve to { events (oldest first), people: { code: { resident_id, name } } }.
export const worldActivity = (id) => readFeed(`/worlds/${id}/events`);
// For lists of worlds: the log of a world that stands still is only read again after something changed.
export const worldLog = ({ id, status, updated_at: at }) => readFeed(`/worlds/${id}/events`, status === 'running' ? null : `${status} ${at}`);
export const aeonActivity = () => readFeed('/aeon/events');
