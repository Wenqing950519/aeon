// The old settings remain available to a previous program. Retry after a failed
// rollout without moving a bookmark back, reopening a book or duplicating a work.
// Keep object references in FROM and INTO positions for the space prefixer.
const books = `INSERT INTO library_books (id, value, archived_at)
  SELECT json_extract(value, '$.id'), json_remove(value, '$.archived_at'),
    CASE WHEN key GLOB 'library:archive:*' THEN json_extract(value, '$.archived_at') END
  FROM settings
  WHERE (key GLOB 'library:book:*' OR key GLOB 'library:archive:*')
    AND (key = 'library:book:' || json_extract(value, '$.id')
      OR (key = 'library:archive:' || json_extract(value, '$.id') AND json_type(value, '$.archived_at') = 'text'))
    AND json_extract(value, '$.id') GLOB 'book_??????????'
    AND substr(json_extract(value, '$.id'), 6) NOT GLOB '*[^a-z2-7]*'
  ORDER BY rowid
  ON CONFLICT(id) DO UPDATE SET archived_at = excluded.archived_at
    WHERE archived_at IS NULL AND excluded.archived_at IS NOT NULL`;

const pages = `INSERT INTO library_pages (id, book_id, page, text)
  SELECT substr(key, 14), substr(key, 14, 15), CAST(substr(key, 30) AS INTEGER), json_extract(value, '$')
  FROM settings
  WHERE key GLOB 'library:page:book_??????????:[1-9]*'
    AND substr(key, 30) = CAST(CAST(substr(key, 30) AS INTEGER) AS TEXT)
    AND json_type(value) = 'text'
  ORDER BY rowid
  ON CONFLICT(id) DO NOTHING`;

const marks = `INSERT INTO library_marks (id, book_id, resident_id, page, at)
  SELECT substr(key, 14), json_extract(value, '$.book_id'), json_extract(value, '$.resident_id'),
    json_extract(value, '$.page'), json_extract(value, '$.at')
  FROM settings
  WHERE key GLOB 'library:mark:*'
    AND key = 'library:mark:' || json_extract(value, '$.book_id') || ':' || json_extract(value, '$.resident_id')
    AND json_type(value, '$.page') = 'integer' AND json_extract(value, '$.page') > 0
    AND json_type(value, '$.at') = 'text'
  ORDER BY rowid
  ON CONFLICT(id) DO UPDATE SET page = excluded.page, at = excluded.at WHERE excluded.at > at`;

// The recent notebook used to keep only twelve works. Read older, completed
// notes and calculations in creation order from their immutable activity rows.
const activities = `INSERT INTO works (id, resident_id, value)
  SELECT id, resident_id,
    CASE json_extract(result, '$.discovery.action')
      WHEN 'note' THEN json_extract(result, '$.discovery.work')
      WHEN 'compute' THEN json_object(
        'id', id, 'action_id', action_id, 'session', json_extract(decision, '$.origin.exploration'),
        'date', committed_at, 'title', json_extract(decision, '$.tool.title'),
        'text', json_extract(result, '$.discovery.summary'), 'computation', json_object(
          'program', json_extract(decision, '$.tool.program'), 'data', json_extract(decision, '$.tool.data'),
          'output', result -> '$.discovery.output'))
    END
  FROM life_actions
  WHERE committed_at IS NOT NULL AND json_extract(result, '$.outcome') = 'ok'
    AND json_extract(decision, '$.kind') = 'discover' AND json_extract(result, '$.verification') = 'discovery'
    AND json_extract(result, '$.discovery.status') = 'ok' AND json_extract(result, '$.discovery.work_id') = id
    AND json_extract(result, '$.discovery.action') = json_extract(decision, '$.tool.action')
    AND (json_extract(result, '$.discovery.action') = 'compute'
      OR (json_extract(result, '$.discovery.action') = 'note' AND json_extract(result, '$.discovery.work.id') = id))
  ORDER BY rowid
  ON CONFLICT(id) DO NOTHING`;

const notebooks = `INSERT INTO works (id, resident_id, value)
  SELECT json_extract(w.value, '$.id'), json_extract(s.value, '$.resident_id'), w.value
  FROM settings AS s, json_each(s.value, '$.works') AS w
  WHERE s.key GLOB 'notebook:*' AND s.key = 'notebook:' || json_extract(s.value, '$.resident_id')
    AND w.type = 'object' AND json_type(w.value, '$.id') = 'text'
    AND NOT EXISTS (SELECT 1 FROM life_actions AS a WHERE a.id = json_extract(w.value, '$.id'))
  ORDER BY s.rowid, w.key DESC
  ON CONFLICT(id) DO NOTHING`;

export const READING_BACKFILL = [books, pages, marks, activities, notebooks];
