// The activity log of a world, kept in memory and extended: each call only asks for what is new since the last one.
// A log can be long, so only those of the worlds that were opened last stay here.
import { api } from './api.mjs';

const PAGE = 500;
const KEPT = 4;
const feeds = new Map(); // the one that was asked for last comes last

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

// Resolves to { events (oldest first), people: { code: { resident_id, name } } }.
// Two callers at once share one request, so no entry is ever added twice.
export function worldActivity(id) {
  const feed = feeds.get(id) ?? { events: [], people: {}, last: 0, pending: null };
  feeds.delete(id);
  feeds.set(id, feed);
  if (feeds.size > KEPT) feeds.delete(feeds.keys().next().value);
  feed.pending ??= extend(feed, `/worlds/${id}/events`).finally(() => { feed.pending = null; });
  return feed.pending;
}
