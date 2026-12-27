// Invitations carry only a verified district document. Always apply current membership
// to the author AND to the parent of a reply. Never expose private notes in either view.
import { EDITION, material, sources } from './district.mjs';

async function members(store, demo) {
  const active = await store.list('lives', { where: { social: true, enabled: true }, columns: ['resident_id'] });
  if (!active.length) return new Map();
  const people = await store.list('residents', {
    where: { id: { in: active.map((r) => r.resident_id) }, demo, status: 'active' }, columns: ['id', 'name', 'color'],
  });
  return new Map(people.map((person) => [person.id, person]));
}

const fields = ['id', 'resident_id', 'seq', 'decision', 'committed_at', 'reply_to'];

function author(people, row, admin) {
  const { id, name, color } = people.get(row.resident_id);
  return { id: row.id, name, title: material(row.decision.source).title, ...(admin && { resident_id: id, color, step: (row.seq + 1) / 2 }) };
}

// Follow a single published chain only as far as today's permission allows.
// A missing link and a withdrawn contributor end the trace in the same way.
async function trace(store, people, post) {
  const thread = [];
  const seen = new Set();
  let id = post;
  while (id && !seen.has(id) && thread.length < 8) {
    const row = await store.get('life_actions', { id, published: true });
    if (!row || !people.has(row.resident_id)) break;
    thread.unshift({ ...author(people, row, true), at: row.committed_at, observed: material(row.decision.source).text });
    seen.add(id);
    id = row.reply_to;
  }
  return thread;
}

async function visiblePosts(store, people, viewer) {
  const admin = !viewer;
  const ids = [...people.keys()].filter((id) => id !== viewer);
  if (!ids.length) return [];
  const candidates = await store.list('life_actions', {
    where: { published: true, resident_id: { in: ids } }, columns: fields,
    order: '-committed_at', per: 'resident_id', limit: admin ? 8 : 2,
  });
  const rows = candidates.slice(0, admin ? 40 : 8);
  const replies = [...new Set(rows.map((row) => row.reply_to).filter(Boolean))];
  const parents = replies.length ? await store.list('life_actions', {
    where: { published: true, id: { in: replies } }, columns: fields,
  }) : [];
  const shared = new Map(parents.filter((r) => people.has(r.resident_id)).map((r) => [r.id, r]));
  return rows.map((row) => {
    const doc = material(row.decision.source);
    const previous = shared.get(row.reply_to);
    const reply = previous ? author(people, previous, admin) : null;
    return {
      ...author(people, row, admin), at: row.committed_at, source: `${EDITION}/${doc.id}`,
      observed: doc.text, links: doc.links, next_sources: sources(doc.links), reply_to: reply?.id ?? null, reply,
      ...(!admin && { in_reply_to_you: previous?.resident_id === viewer }),
    };
  });
}

// Whoever stopped taking part neither reads the board nor shows anything on it, also when a person chooses for them.
export const isOnBoard = ({ enabled, social }) => Boolean(enabled && social);

export async function districtBoard(store, life, exploration) {
  if (!isOnBoard(life)) return [];
  const { demo } = await store.get('residents', { id: life.resident_id });
  const people = await members(store, demo);
  if (exploration) {
    const allowed = new Set(exploration.resident_ids);
    for (const id of people.keys()) if (!allowed.has(id)) people.delete(id);
  }
  if (!people.has(life.resident_id)) return [];
  const posts = await visiblePosts(store, people, life.resident_id);
  const contacts = life.last?.growth?.contacts ?? [];
  if (!contacts.length || !posts.length) return posts;
  const authors = await store.list('life_actions', { where: { id: { in: posts.map((p) => p.id) } }, columns: ['id', 'resident_id'] });
  const byPost = new Map(authors.map((item) => [item.id, item.resident_id]));
  return posts.map((post) => ({ ...post, followed: contacts.find((c) => c.peer === byPost.get(post.id))?.followed ?? 0 }));
}

export async function sharedDiscoveries({ store }, demo, thread) {
  const people = await members(store, demo);
  if (thread) return { demo, participants: people.size, thread: await trace(store, people, thread) };
  return { demo, participants: people.size, posts: await visiblePosts(store, people) };
}
