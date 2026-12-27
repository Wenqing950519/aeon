import { DatabaseSync } from 'node:sqlite';

// The task and its terminal activity are committed together. The log's insertion
// order also orders completions recorded in the same millisecond or in different worlds.
const LATEST = `
  SELECT e.rowid AS position, e.hash AS cursor, e.world_id, t.id, t.kind, w.template,
         json_extract(e.data, '$.action.kind') AS action
  FROM events e
  JOIN tasks t ON t.id = json_extract(e.data, '$.task_id') AND t.status = 'done'
  LEFT JOIN worlds w ON w.id = t.world_id
  WHERE e.world_id = coalesce(t.world_id, '_aeon') AND (
    (e.kind = 'assignment_reported' AND t.kind = 'assignment') OR
    (e.kind = 'ruling' AND t.kind = 'host') OR
    (e.kind = 'decision' AND t.kind = 'turn' AND w.template IN ('harbor', 'freeform')) OR
    (e.kind = 'step' AND t.kind = 'turn' AND w.template = 'procurement'
     AND json_extract(e.data, '$.done') IN ('finished', 'step_limit'))
  )
  ORDER BY e.rowid DESC LIMIT 1`;

const STEPS = `
  SELECT json_extract(data, '$.action.kind') AS action,
         kind = 'step' AND json_type(data, '$.observation.ok') = 'true' AS success
  FROM events
  WHERE world_id = ? AND rowid <= ? AND kind IN ('step', 'action_refused')
    AND json_extract(data, '$.task_id') = ?
  ORDER BY rowid`;

export class IslandsSourceChangedError extends Error {
  constructor() {
    super('找不到上次發表的活動紀錄。公開回放會保留。確認來源後，可指定新的私有匯出狀態目錄。');
  }
}

export function openIslandsSource(path) {
  const db = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
  return {
    latestCompletion(previous) {
      db.exec('BEGIN');
      try {
        const latest = db.prepare(LATEST).get();
        if (latest && latest.cursor === previous) return null;
        const published = previous && db.prepare('SELECT rowid AS position FROM events WHERE hash = ?').get(previous);
        if (previous && !published) throw new IslandsSourceChangedError();
        if (!latest || latest.position <= (published?.position ?? 0)) return null;
        const { cursor, kind, template, action } = latest;
        const steps = template === 'procurement'
          ? db.prepare(STEPS).all(latest.world_id, latest.position, latest.id)
          : [];
        return { cursor, kind, template, action, steps };
      } finally {
        db.exec('ROLLBACK');
      }
    },
    close() {
      db.close();
    },
  };
}
