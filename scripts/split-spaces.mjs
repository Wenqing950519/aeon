// Print a one-time cutover plan for an existing installation. Never touch a database here.
// DDL is safe to retry if it is interrupted: the directory stays empty until the last statement.
import { createSpaceStatements } from '../src/store/spaces.mjs';
import { DAILY_NAME } from '../src/core/spaces.mjs';

export function splitStatements() {
  const now = new Date().toISOString();
  const daily = { id: 'daily', name: DAILY_NAME, archived: false, created_at: now };
  const legacy = { ...daily, id: 'legacy', name: '紀元一 · 港口貿易' };
  const [guard, , , ...tables] = createSpaceStatements(daily, legacy);
  const pair = [daily, legacy].map(({ id, name }) => "('" + id + "', '" + name + "', 0, '" + now + "')");
  const register = 'INSERT INTO spaces (id, name, archived, created_at) VALUES ' + pair.join(', ');
  return [guard.sql, ...tables.map(({ sql }) => sql), register];
}

if (import.meta.main) console.log(splitStatements().join(';\n') + ';');
