import { AeonError } from './errors.mjs';
import { changeSetting, saveSetting } from './settings.mjs';

// Shared cooldowns contain no query or resident information. Reservations
// compete in the same atomic batch as the visit counters. No background retry.
const service = (tool) => tool.resource_id === 'crossref' ? 'bibliography' : tool.search_scope === 'web' ? 'pages' : 'wiki';
const keyFor = (group) => 'retrieval:available:' + group;
const busy = () => new AeonError('search_busy');

export async function checkService(tx, tool) {
  const group = service(tool);
  const key = keyFor(group);
  if (group === 'bibliography') {
    // The public catalogue allows one concurrent query. Leave a full request timeout between starts.
    await changeSetting(tx, key, (until) => {
      if (until > tx.now) throw busy();
      return tx.now + 10000;
    });
  } else {
    const current = await tx.store.get('settings', { key });
    if (current?.value > tx.now) throw busy();
    if (current) tx.require('settings', current);
    else tx.require('settings', { key }, 0);
  }
}

export function backOff(tx, tool) {
  return saveSetting(tx, keyFor(service(tool)), tx.now + 60000);
}

export async function cooldowns(store, scope, now) {
  const groups = scope === 'web' ? ['pages', 'bibliography'] : ['wiki'];
  const rows = await store.list('settings', { where: { key: { in: groups.map(keyFor) } } });
  return groups.filter((name) => rows.some(({ key, value }) => key === keyFor(name) && value > now));
}
