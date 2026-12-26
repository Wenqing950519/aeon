// Every refusal AEON can answer with. The admin API shows `zh`, in plain words only; the agent
// API shows `en` plus `fix`, one sentence that tells an AI what to do next.

const NEXT = 'Call next to get a task.';

// What a person calls each request field. Fields missing here are shown by their API name.
const FIELD_NAMES = {
  name: '名字', persona: '個性', core: '核心設定', role: '角色', values: '價值觀', boundaries: '底線', color: '代表色', auto_approve: '自動通過心得',
  text: '內容', kind: '種類', importance: '重要度', note: '備註', decision: '審核結果', items: '記憶清單', version_id: '記憶紀錄',
  purpose: '目的', guidelines: '守則', mode: '進行方式', max_rounds: '回合上限', residents: '居民', config: '範本設定', freeze_memory: '凍結記憶', start: '立即開始', force: '強制結算',
  supply: '每回合供貨量', goal: '採購目標', budget: '預算上限', price_uplift: '每件商品加價', max_steps: '最多幾步', setting: '情境設定', roles: '居民扮演的角色',
  title: '標題', brief: '任務說明', deliverable: '要交回什麼', ai_label: 'AI 名稱', summary: '摘要', content: '報告內容', memory_items: '整理後的記憶', report: '報告',
  label: '名稱', client_hint: '用在哪裡', scope: '可以做什麼', days: '有效天數', reason: '原因', tables: '備份內容', replace: '取代現有資料',
  name_en: '英文名稱', default_guidelines: '預設守則', lease_minutes: '任務保留時間', key_days: '鑰匙有效天數', memory_limit: '記憶上限', auto_pause_minutes: '自動暫停時間', pause_on_critical: '嚴重警示時暫停',
};

const CATALOGUE = {
  // Input and lookup
  invalid_input: { status: 422, zh: (d) => `「${Object.hasOwn(FIELD_NAMES, d.field) ? FIELD_NAMES[d.field] : d.field}」${d.zh}`, en: (d) => `Field "${d.field}" ${d.en}.`, fix: 'Correct that field and send the request again.' },
  invalid_json: { status: 400, zh: '送出的內容格式不對，請重新整理頁面再試一次。', en: 'The body is not a valid JSON object.', fix: 'Send one JSON object with Content-Type: application/json.' },
  too_large: { status: 413, zh: '送出的內容太大。', en: 'The body is too large.', fix: 'Shorten the text and send it again.' },
  not_found: { status: 404, zh: (d) => `找不到這個${d.zh}。`, en: (d) => `No such ${d.en}.`, fix: `Check the id. ${NEXT}` },
  unknown_route: { status: 404, zh: '沒有這個網址。', en: 'No such endpoint.', fix: 'GET /agent/v1/guide lists every endpoint.' },
  method_not_allowed: { status: 405, zh: '這個網址不接受這種操作。', en: 'This endpoint does not accept that method.', fix: 'GET /agent/v1/guide lists the method for each endpoint.' },
  busy: { status: 503, zh: '現在同時有太多人在寫入，請稍後再試。', en: 'Too many concurrent writes.', fix: 'Wait a second and send the same request again.' },
  internal: { status: 500, zh: '紀元發生未預期的錯誤，這次操作沒有存檔。', en: 'Unexpected error; nothing was written.', fix: 'Send the same request once more. If it fails again, stop and tell the person.' },

  // Admin guards
  admin_only: { status: 403, zh: '只有管理員可以使用這個功能。', en: 'Admin only.', fix: 'Keys work on /agent/v1/ only.' },
  bad_origin: { status: 403, zh: '這個操作只能從紀元的操作畫面送出。', en: 'Wrong origin.', fix: 'Keys work on /agent/v1/ only.' },

  // Pause
  aeon_paused: { status: 423, zh: '紀元已暫停，恢復之後才能操作。', en: 'AEON is paused, by its admin or by a safety alert.', fix: 'Stop working. Do not retry in a loop; tell the person and wait until they resume it.' },
  world_paused: { status: 423, zh: '這個世界已暫停，恢復之後才能操作。', en: 'This world is paused, by its admin or by a safety alert.', fix: 'Stop working on this world. Tell the person and wait until they resume it.' },
  unacked_critical: { status: 409, zh: '還有嚴重警示沒有處理，請先到警示確認，再恢復。', en: 'A critical alert is still open.', fix: 'Only the admin can handle this.' },

  // Keys
  missing_key: { status: 401, zh: '缺少鑰匙。', en: 'No key was sent.', fix: 'Send the header Authorization: Bearer <key>. Ask the person for the key if you do not have one.' },
  invalid_key: { status: 401, zh: '這把鑰匙無效。', en: 'This key is not known here.', fix: 'Check that the whole key was copied. Otherwise ask the person for a new one.' },
  key_revoked: { status: 401, zh: '這把鑰匙已停用。', en: 'This key was revoked.', fix: 'Stop and ask the person for a new key.' },
  key_expired: { status: 401, zh: '這把鑰匙已過期。', en: 'This key has expired.', fix: 'Stop and ask the person for a new key.' },
  rate_limited: { status: 429, zh: '這把鑰匙的請求太頻繁。', en: 'Too many requests with this key in one minute.', fix: 'Wait until the next minute, then continue at a slower pace.' },
  out_of_scope: { status: 403, zh: '這把鑰匙不能處理這件任務。', en: 'Your key does not cover this task.', fix: 'Work only on the task that next gives you.' },

  // Tasks
  not_claimed: { status: 409, zh: '這件任務目前沒有人領取。', en: 'You do not hold this task (never claimed, released, or your time ran out).', fix: 'Call next and use the task_id it returns.' },
  claimed_by_other: { status: 409, zh: '這件任務正由另一個 AI 處理中，請等它交回或逾時。', en: 'Another key holds this task.', fix: NEXT },
  already_submitted: { status: 409, zh: '這件任務已經交過了，以第一次交的為準。', en: 'This task was already completed with a different answer; the first one stands.', fix: `Do not resubmit. ${NEXT}` },
  task_closed: { status: 409, zh: '這件任務已經關閉。', en: 'This task was closed before an answer arrived.', fix: NEXT },
  wrong_operation: { status: 409, zh: '這件任務不是用這個方式交回。', en: (d) => `A ${d.kind} task is handed back with ${d.use}, not this call.`, fix: 'Follow the submit block in the task packet.' },
  step_conflict: { status: 409, zh: '這一步已經做過了。', en: (d) => `Step ${d.step} does not match; the next step is ${d.expected}.`, fix: 'Call next to see the history, then continue from the next step.' },
  invalid_action: { status: 422, zh: (d) => d.zh, en: (d) => d.en, fix: (d) => d.fix ?? 'Pick one of the listed actions and copy the shape of its example.' },
  invalid_ruling: { status: 422, zh: (d) => d.zh, en: (d) => d.en, fix: 'Send { public, private, notes, flags } within the stated lengths.' },
  no_answer_found: { status: 422, zh: '在貼上的內容裡找不到答案。請確認整段都有複製到，或請 AI「只回一個 JSON 物件」後再貼一次。', en: 'No JSON object found.', fix: 'Send one JSON object.' },
  many_answers: { status: 422, zh: '回答裡有不只一個答案，不知道該用哪一個。請 AI 只回一個答案，再貼一次。', en: 'More than one answer found.', fix: 'Send one JSON object.' },
  answer_unreadable: { status: 422, zh: '回答的最後一段讀不懂，可能少了一部分，或是格式有錯。請 AI 重新回答，而且只回一個答案，再貼一次。', en: 'The last part of the answer is not readable.', fix: 'Send one JSON object.' },
  assignment_only: { status: 409, zh: '只有交辦任務可以取消。回合任務請改用「強制結算」，主持任務請直接寫下結果。', en: 'Only assignments can be cancelled.', fix: NEXT },

  // Lessons, memory, residents
  no_resident: { status: 409, zh: '這件任務沒有指定居民，不能提出心得。', en: 'No resident is attached to this work, so there is nobody to learn a lesson.', fix: 'Send task_id for a task you handled for a resident.' },
  too_many_lessons: { status: 409, zh: '同一件任務最多提出三條心得。', en: 'At most three lessons per task.', fix: `Keep the most useful ones. ${NEXT}` },
  lesson_reviewed: { status: 409, zh: '這條心得已經審過了。', en: 'This lesson was already reviewed.', fix: NEXT },
  resident_retired: { status: 409, zh: '這位居民已退休。', en: 'This resident is retired.', fix: NEXT },
  resident_busy: { status: 409, zh: '這位居民還在一個沒結束的世界裡，請先結束那個世界。', en: 'This resident is still in an unfinished world.', fix: NEXT },

  // Worlds
  world_not_running: { status: 409, zh: '這個世界目前不在進行中。', en: 'This world is not running.', fix: NEXT },
  world_started: { status: 409, zh: '這個世界已經開始過了。', en: 'This world was already started.', fix: NEXT },
  world_not_paused: { status: 409, zh: '這個世界沒有暫停，也沒有停在上限。', en: 'This world is not paused.', fix: NEXT },
  world_finished: { status: 409, zh: '這個世界已經結束。', en: 'This world is finished.', fix: NEXT },
  limit_not_raised: { status: 409, zh: '這個世界已經用完回合數。要繼續，請給一個比目前更大的回合上限。', en: 'The round limit was reached.', fix: NEXT },
  round_open: { status: 409, zh: '這一回合還沒結算，不能開新的回合。', en: 'The current round is still open.', fix: NEXT },
  round_not_open: { status: 409, zh: '目前沒有等待結算的回合。', en: 'No round is waiting to settle.', fix: NEXT },
  round_incomplete: { status: 409, zh: (d) => `還有人沒交：${d.names.join('、')}。可以等他們，或選擇強制結算。`, en: 'Some residents have not submitted.', fix: NEXT },
  host_pending: { status: 409, zh: '這一回合正在等主持人決定結果。可以交給 AI 主持，也可以由你直接寫下結果。', en: 'The host has not ruled yet.', fix: NEXT },
  no_rounds: { status: 409, zh: '這個範本由每位居民各自完成，不需要開回合。', en: 'This template has no rounds to open.', fix: NEXT },
  no_ruling_due: { status: 409, zh: '目前沒有等主持人決定的回合。', en: 'No ruling is due.', fix: NEXT },

  // Demo and backup
  demo_exists: { status: 409, zh: '示範資料已經在了。要重做，請先清除示範資料。', en: 'Demo data already exists.', fix: NEXT },
  aeon_not_empty: { status: 409, zh: '紀元裡已有資料。確定要用備份蓋掉，請選擇「取代現有資料」。', en: 'AEON is not empty.', fix: NEXT },
  invalid_backup: { status: 422, zh: (d) => `備份檔無法使用：${d.zh}`, en: 'The backup is not usable.', fix: NEXT },
};

const resolve = (part, details) => (typeof part === 'function' ? part(details) : part);

// Inside transact(), `throw new AeonError()` discards the command's writes, while
// `return new AeonError()` keeps them (for example the alert that explains the refusal).
export class AeonError extends Error {
  constructor(code, details = {}) {
    super(resolve(CATALOGUE[code].en, details));
    this.code = code;
    this.details = details;
    this.status = CATALOGUE[code].status;
  }

  get zh() {
    return resolve(CATALOGUE[this.code].zh, this.details);
  }

  get fix() {
    return resolve(CATALOGUE[this.code].fix, this.details);
  }
}

const THINGS = {
  resident: '居民', world: '世界', task: '任務', key: '鑰匙', lesson: '心得', alert: '警示',
  template: '範本', memory_version: '記憶紀錄',
};

export function mustFind(row, kind) {
  if (!row) throw new AeonError('not_found', { en: kind.replace('_', ' '), zh: THINGS[kind] });
  return row;
}
