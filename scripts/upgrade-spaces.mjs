import { upgradeResearch } from '../src/store/spaces.mjs';

// The numbered migration cannot name tables created by users. Query only ids,
// validate every prefix before writing, and bound each command to one space.
// Read the directory again after rollout in case the earlier version added one.
export function upgradeSpaces(execute, { includeOriginal = false } = {}) {
  const run = (sql) => {
    const replies = execute(sql);
    if (!replies.length || replies.some(({ success }) => !success)) throw new Error('紀元資料表更新失敗。');
    return replies[0].results;
  };
  const spaces = run("SELECT id FROM spaces WHERE id <> 'legacy' ORDER BY rowid");
  if (!Array.isArray(spaces)) throw new Error('無法讀取紀元清單。');
  const ids = spaces.map(({ id }) => id);
  if (includeOriginal) ids.unshift('legacy');
  for (const statements of ids.map(upgradeResearch)) run(statements.join(';\n'));
}
