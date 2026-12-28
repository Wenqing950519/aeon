// Every refusal AEON can answer with. The admin API shows `zh`, in plain words only; the agent
// API shows `en` plus `fix`, one sentence that tells an AI what to do next.
import { StorageError } from '../store/schema.mjs';

const NEXT = 'Call next to get a task.';
const TELL = 'Stop and tell the person. Send the same request again once they have dealt with it.';
const NEW_CODE = 'Ask the person for a new one-time code: in AEON, under 連線, they open this connection and press 重新拿代碼.';
const NEW_CONNECTION = 'Stop and tell the person. To go on, they make a new connection: in AEON, under 連線, they press 讓 AI 連進來.';
// Whoever made all the choices its connection may.
const ALL_MADE = 'This connection has made all the choices it may.';
const ANOTHER = 'Stop and tell the person. To go on, they open this connection in AEON, under 連線, and press 再建立一條.';
export const USED_UP = `${ALL_MADE} ${ANOTHER}`;
const SEND_FILE = 'Save the JSON as a UTF-8 file and send that file, for example curl --data-binary "@body.json". A Windows command line changes Chinese characters.';

// What a person calls each request field. Fields missing here are shown by their API name.
const FIELD_NAMES = {
  book_ids: '館藏項目', documents: '固定教材', fetched_at: '取得日期', corpus_id: '固定教材',
  groups: '分組', exposed: '提供教材', catalog: '目錄', page_ref: '閱讀頁面', ops: '信念與印象',
  instruction: '個人指示', instructions: '居民指示',
  description: '簡介', page: '頁碼', book_id: '館藏項目', query: '搜尋詞', reading_hint: '閱讀方向', search_scope: '搜尋範圍', resource_id: '學習入口',
  era: '名單', enabled: '可以活動', grant: '再給幾步', social: '參加留言板', web_sources: '公開網頁', research: '研究副本', condition: '取樣內容', snapshots: '取樣', learning: '副本學習',
  name: '名字', persona: '個性', core: '核心設定', role: '角色', values: '價值觀', boundaries: '底線', color: '代表色', auto_approve: '自動通過心得',
  text: '內容', kind: '種類', importance: '重要度', note: '備註', decision: '審核結果', items: '記憶清單', version_id: '記憶紀錄', id: '要改的那一條', base: '看到的那一版記憶', from_list: '改照清單寫的幾條', take: '要收下哪些內容',
  purpose: '目的', guidelines: '守則', mode: '進行方式', max_rounds: '回合上限', residents: '居民', config: '範本設定', freeze_memory: '凍結記憶', start: '立即開始', force: '強制結算',
  supply: '每回合供貨量', goal: '目標', intent: '想做什麼', source: '選的資料', post: '留言', minutes: '休息多久', open_question: '留下的問題', budget: '預算上限', price_uplift: '每件商品加價', max_steps: '最多幾步', setting: '情境設定', roles: '居民扮演的角色',
  title: '標題', brief: '任務說明', deliverable: '要交回什麼', ai_label: 'AI 名稱', summary: '摘要', content: '報告內容', memory_items: '整理後的記憶', report: '報告',
  do: '想做的事', say: '想說的話', public: '大家看到的事', lesson: '心得',
  label: '名稱', client_hint: '用在哪裡', scope: '可以做什麼', days: '有效天數', reason: '原因', tables: '備份內容', replace: '取代現有資料',
  name_en: '英文名稱', default_guidelines: '新世界的守則', lease_minutes: 'AI 領了任務，最多等幾分鐘', key_days: '新的連線能用幾天', memory_limit: '每位居民最多記幾條', auto_pause_minutes: '嚴重警示沒人處理，幾分鐘後全部暫停', pause_on_critical: '先暫停發生問題的世界',
};

const nameOf = (field) => (Object.hasOwn(FIELD_NAMES, field) ? FIELD_NAMES[field] : field);

// Whose answer it is that was pasted in the wrong place.
const ELSEWHERE = {
  resident: ({ whose, name }) => `這是「${whose}」的回答，現在要的是「${name}」的。請貼「${name}」最新的那一則。`,
  step: () => '這是上一步的回答，請貼最新的那一則。',
  task: () => '這是另一件任務的回答，沒有收下。請貼這件任務的回答。',
};

// Why nobody can tell which text an answer was written from.
const OTHER_TEXT = {
  same: () => '這份回答和剛才收下的一樣。如果是同一份，不用再交：上面已經是下一步的文字，請按「複製任務」，把新的內容貼給 AI。',
  earlier: () => '之前有一步收過同樣的回答。如果是同一份，不用再交。確定要在這一步再做一次嗎？',
  step: () => '上面的文字已經換成下一步的了。這份回答是照現在這段文字寫的嗎？不是的話，請再按一次「複製任務」，把新的內容貼給 AI。',
  resident: ({ name }) => `任務開出之後，「${name}」的個性或記憶改過，上面的文字也跟著換了。這份回答是照哪一段文字寫的？如果都不符或不確定，請讓原本的聊天 AI 照當時的範例補齊回答，再貼回來。`,
};

const CATALOGUE = {
  exploration_ended: { status: 409, zh: '本次探索已結束。可打開探索紀錄查看進度，或重新授權接續。', en: 'This exploration has ended. No more work is authorized.', fix: 'Stop now. Do not start another model call or retry.' },
  exploration_wrapping: { status: 409, zh: '本次探索正在收尾，只能交回已經取得的結果。', en: 'This exploration is winding down.', fix: 'Start no new work. Save existing results and release the resident before the deadline.' },
  search_busy: { status: 409, zh: '檢索服務暫時限制次數，這次沒有扣步數。請先做離線活動。', en: 'This search service is cooling down. No new step was charged.', fix: 'Do not retry immediately. Check discovery.cooldowns or choose an offline activity.' },
  search_unavailable: { status: 503, zh: '目前無法讀取公開資料，已保留待查問題。', en: 'The public source is unavailable.', fix: 'Use the local index or leave the question for later.' },
  web_limit: { status: 409, zh: '這次可查詢的次數已用完，請回到街區繼續或休息。', en: 'No web queries remain for this exploration.', fix: 'Use offline choices only. Do not start a query.' },
  space_unavailable: { status: 409, zh: '紀元已封存、找不到，或頁面還停在改版前。請重新整理並選擇紀元。', en: 'This space is unavailable.', fix: TELL },
  daily_only: { status: 422, zh: '只有創世紀能讓居民過日子。請切回創世紀，或在這裡交辦研究任務。', en: 'Daily activity belongs to the daily space.', fix: TELL },
  research_only: { status: 422, zh: '請先切換到研究紀元，再加入空白居民或日常居民的副本。', en: 'Choose a research space first.', fix: TELL },
  // Input and lookup
  invalid_input: { status: 422, zh: (d) => `「${nameOf(d.field)}」${d.zh}`, en: (d) => `Field "${d.field}" ${d.en}.`, fix: 'Correct that field and send the request again.' },
  invalid_json: { status: 400, zh: '送出的內容格式不對，請重新整理頁面再試一次。', en: 'The body is not a valid JSON object.', fix: 'Send one JSON object with Content-Type: application/json.' },
  not_utf8: { status: 400, zh: '送出的文字編碼不對，中文會變成亂碼，所以沒有收下。請存成 UTF-8 的檔案再送一次。', en: 'The body is not UTF-8, so its characters cannot be read.', fix: SEND_FILE },
  garbled_text: { status: 422, zh: (d) => `「${nameOf(d.field)}」看起來含有送出時壞掉的文字。已經壞掉的字無法還原，請把原文存成 UTF-8 檔案再送，或從原文重新複製貼上。`, en: (d) => `Field "${d.field}" looks damaged in transit. Recover the source text before resending.`, fix: SEND_FILE },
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
  critical_alone: { status: 422, zh: '嚴重警示要一則一則看過，不能和其他警示一起處理。', en: 'A critical alert is handled on its own.', fix: 'Only the admin can handle this.' },
  unacked_critical: { status: 409, zh: '還有嚴重警示沒有處理，請先到警示確認，再恢復。', en: 'A critical alert is still open.', fix: 'Only the admin can handle this.' },

  // Keys
  missing_key: { status: 401, zh: '缺少鑰匙。', en: 'No key was sent.', fix: 'Send the header Authorization: Bearer <key>. Ask the person for the key if you do not have one.' },
  invalid_key: { status: 401, zh: '這把鑰匙無效。', en: 'This key is not known here.', fix: `Check that the whole key was copied. It may also have been moved to another place. ${NEW_CODE}` },
  key_revoked: { status: 401, zh: '這把鑰匙已停用。', en: 'This key was revoked.', fix: NEW_CONNECTION },
  key_expired: { status: 401, zh: '這把鑰匙已過期。', en: 'This key has expired.', fix: NEW_CONNECTION },
  code_unknown: { status: 404, zh: '找不到這組代碼。', en: 'This one-time code is not known here.', fix: `Check that the whole code was copied. A newer one may have replaced it. ${NEW_CODE}` },
  code_used: { status: 409, zh: '這組代碼已經用過了。', en: 'This one-time code was already used.', fix: `If you connected here before, go on with the key you saved. Otherwise tell the person that it was used already, maybe by somebody else: in AEON, under 連線, they open this connection, see who uses it, and press 重新拿代碼 for a new one.` },
  code_expired: { status: 410, zh: '這組代碼已經過期。', en: 'This one-time code has expired.', fix: NEW_CODE },
  key_in_use: { status: 409, zh: '有 AI 正在用這條連線。重新拿代碼會讓它立刻斷線，要先確認才會換。', en: 'An AI uses this connection. A new code cuts it off.', fix: 'Only the admin can handle this.' },
  rate_limited: { status: 429, zh: '這把鑰匙的請求太頻繁。', en: 'Too many requests with this key in one minute.', fix: 'Wait until the next minute, then continue at a slower pace.' },
  out_of_scope: { status: 403, zh: '這把鑰匙不能處理這件任務。', en: 'Your key does not cover this task.', fix: 'Work only on the task that next gives you.' },
  life_scope: { status: 403, zh: '這條連線不能陪這位居民，或不能做這件事。', en: 'This key does not cover this resident or activity.', fix: 'Use a life key and only the capabilities in its packet.' },
  life_stale: { status: 409, zh: '這位居民已經往前走了，剛才的內容對不上。請重新開始這一步。', en: 'The lease, generation or revision has changed.', fix: 'Call life_next for the current checkpoint. Do not submit an old result.' },
  life_conflict: { status: 409, zh: '這一步已有不同的紀錄。', en: 'The action id already has a different request.', fix: 'Replay the identical request or check the outstanding action with life_next.' },
  life_pending: { status: 409, zh: '上一步的結果還沒確認。', en: 'There is an unresolved reservation.', fix: 'Use life_next to check pending. Resume that action or close it as unknown.' },
  budget_end: { status: 409, zh: '步數用完了。', en: (d) => (d.connection ? ALL_MADE : 'No new step is funded.'), fix: (d) => (d.connection ? `Call life_yield. ${ANOTHER}` : 'Finish any reserved action, then call life_yield and stop.') },
  copy_only: { status: 409, zh: '研究副本只能留在原來的實驗裡。', en: 'A research copy belongs to its study only.', fix: 'Use the original resident for a new sample.' },
  learning_off: { status: 409, zh: '這個實驗不讓副本改動記憶。', en: 'Learning is off for this research copy.', fix: 'Do not propose lessons for this copy.' },
  snapshot_changed: { status: 409, zh: '居民有新進展，請重新確認取樣時間。', en: 'The resident changed or the sample does not match.', fix: 'Select a sample belonging to this resident.' },

  // Tasks
  not_claimed: { status: 409, zh: '這件任務目前沒有人領取。', en: 'You do not hold this task (never claimed, released, or your time ran out).', fix: 'Call next and use the task_id it returns.' },
  holds_other: { status: 409, zh: '這條連線手上還有別人的任務，要先交回。', en: 'This key still holds a task that is not this resident\'s.', fix: 'Do not ask to see it. Whoever took it hands it back first, then ask again.' },
  claimed_by_other: { status: 409, zh: '這件任務正由另一個 AI 處理中，請等它交回或逾時。', en: 'Another key holds this task.', fix: NEXT },
  already_submitted: { status: 409, zh: '這件任務已經交過了，以第一次交的為準。', en: 'This task was already completed with a different answer; the first one stands.', fix: `Do not resubmit. ${NEXT}` },
  task_closed: { status: 409, zh: (d) => (d.round ? `這是第 ${d.round} 回合的回答。那一回合已經結算，所以沒有收下。` : '這件任務已經關閉。'), en: 'This task was closed before your answer arrived, for example because the admin settled the round without it.', fix: `Your answer was not used. ${NEXT}` },
  wrong_operation: { status: 409, zh: '這件任務不是用這個方式交回。', en: (d) => `A ${d.kind} task is handed back with ${d.use}, not this call.`, fix: 'Follow the submit block in the task packet.' },
  step_conflict: { status: 409, zh: (d) => `${d.step < d.expected ? `這是第 ${d.step} 步的回答，那一步已經收過別的回答了。現在輪到第 ${d.expected} 步。` : '這一步和任務目前的進度對不上。'}請重新按「複製任務」，把新的內容貼給 AI。`, en: (d) => `Step ${d.step} does not match; the next step is ${d.expected}.`, fix: 'Call next to see the history, then continue from the next step.' },
  invalid_action: { status: 422, zh: (d) => d.zh, en: (d) => d.en, fix: (d) => d.fix ?? 'Pick one of the listed actions and copy the shape of its example.' },
  invalid_ruling: { status: 422, zh: (d) => d.zh, en: (d) => d.en, fix: 'Send { public, private, notes, flags } within the stated lengths.' },
  host_conflict: { status: 403, zh: '這條連線已替居民做了決定，這回合請交給另一條連線或管理員主持。', en: 'This key already decided for a resident in this round.', fix: 'Leave this round to a separate host key or the admin.' },
  no_answer_found: { status: 422, zh: '在貼上的內容裡找不到答案。請確認整段都有複製到，或請 AI「只回一個 JSON 物件」後再貼一次。', en: 'No JSON object found.', fix: 'Send one JSON object.' },
  many_answers: { status: 422, zh: '回答裡有不只一個答案，不知道該用哪一個。請 AI 只回一個答案，再貼一次。', en: 'More than one answer found.', fix: 'Send one JSON object.' },
  prompt_pasted: { status: 422, zh: '貼上的內容裡有剛才複製給 AI 的那段話。請只複製 AI 的回答，再貼一次。AI 還沒回答的話，先把那段話貼給它。', en: 'This is the prompt itself, not an answer to it.', fix: 'Send one JSON object.' },
  answer_elsewhere: { status: 422, zh: (d) => ELSEWHERE[d.other ?? (d.whose ? 'resident' : 'step')](d), en: 'This answer belongs to another text.', fix: 'Send the answer to the newest text.' },
  answer_too_late: { status: 409, zh: (d) => `這一步已經${d.done}了，剛才貼的回答沒有收下。`, en: 'This step has another answer already. This one was not taken.', fix: 'Ask for the prompt again to see where things stand.' },
  no_review_found: { status: 422, zh: '這份回答裡沒有回顧的內容。請 AI 照「回答的樣子」重新回答，再貼一次。', en: 'The answer holds no part of a review.', fix: 'Send an object with open_question, goal, lesson or publish, or an empty one.' },
  post_gone: { status: 409, zh: '找不到回答裡要順著讀的那則留言，它可能已經不在留言板上了。請重新開始，把新的那段話貼給 AI。', en: 'The post this answer follows is no longer on the board.', fix: 'Ask for the prompt again.' },
  answer_unreadable: { status: 422, zh: '回答的最後一段讀不懂，可能少了一部分，或是格式有錯。請 AI 重新回答，而且只回一個答案，再貼一次。', en: 'The last part of the answer is not readable.', fix: 'Send one JSON object.' },
  which_part: { status: 409, zh: '這段文字可以整段當成報告，裡面也有一份寫成固定格式的回答。要交回哪一份？', en: 'The text itself may be the report, or the answer inside it.', fix: 'Send the same text again with "take": "all" for the whole text or "answer" for the answer alone.', shown: ({ parts }) => ({ parts }) },
  which_copy: { status: 409, zh: (d) => OTHER_TEXT[d.why](d), en: 'What this task is made from changed since it was opened, and the answer does not say which text it was written from.', fix: 'Send the same text again with "written_from": "now" for the present text or "before" for the one from when the task was opened.', shown: ({ ways }) => ({ ways }) },
  copy_again: { status: 409, zh: '這份回答對不上任務現在的資料。請重新按「複製任務」，把新的內容貼給 AI。', en: 'The versions sent with this answer belong to no earlier state of the resident.', fix: 'Get the prompt again and send the versions that come with it.' },
  assignment_only: { status: 409, zh: '只有交辦任務可以取消。回合任務請改用「強制結算」，主持任務請直接寫下結果。', en: 'Only assignments can be cancelled.', fix: NEXT },

  // Lessons, memory, residents
  no_resident: { status: 409, zh: '這件任務沒有指定居民，不能提出心得。', en: 'No resident is attached to this work, so there is nobody to learn a lesson.', fix: 'Send task_id for a task you handled for a resident.' },
  lesson_early: { status: 409, zh: '這件任務還沒交回，交回之後才能提出心得。', en: 'You have not handed this task back yet.', fix: 'Finish the task first, then send the lesson with its task_id.' },
  round_unsettled: { status: 409, zh: '這一回合還沒結算，知道結果後才能提出心得。', en: 'This round has no settled result yet.', fix: 'Wait for settlement before reflecting. Do not poll.' },
  reflection_closed: { status: 409, zh: '這件任務目前沒有等你回顧的結果。', en: 'No reflection is pending for this task.', fix: NEXT },
  too_many_lessons: { status: 409, zh: '同一件任務最多提出三條心得。', en: 'At most three lessons per task.', fix: `Keep the most useful ones. ${NEXT}` },
  lesson_reviewed: {
    status: 409, en: 'This lesson was already reviewed.', fix: NEXT,
    zh: ({ status, final_text: written }) => (status === 'approved'
      ? `這條心得剛才已經同意了，寫進記憶的是「${written}」，所以這次沒有存。要改寫或拿掉，請到他的記憶裡改。`
      : '這條心得剛才已經決定不採用了，所以這次沒有存。還是要的話，請到「審過的」按「改成同意」。'),
  },
  lesson_alone: { status: 422, zh: '看起來可疑，要單獨看過才能同意。', en: 'A suspicious lesson is approved on its own.', fix: NEXT },
  resident_retired: { status: 409, zh: '這位居民已退休。', en: 'This resident is retired.', fix: NEXT },
  memory_changed: { status: 409, zh: '你打開之後，記憶又改過了，所以這次沒有存檔。請重新打開，看過現在的內容再改一次。', en: 'The memory changed since the version you started from.', fix: 'Read the resident again, then repeat the change with the new version.' },
  memory_used: { status: 409, zh: '這份整理好的清單已經採用過了。', en: 'This tidied memory is already in use.', fix: 'Read the resident to see the memory as it is.' },
  nothing_to_review: { status: 409, zh: '這件任務沒有整理好的記憶等你決定。', en: 'This task brought back no tidied memory.', fix: 'Read the task again.' },
  memory_gone: { status: 409, zh: '這條記憶已經不在了。', en: 'This memory item is no longer there.', fix: 'Read the resident again.' },
  memory_full: { status: 409, zh: (d) => `記憶已經滿了，最多 ${d.limit} 條。請先拿掉不需要的，或交辦一件「整理記憶」。`, en: (d) => `The memory is full: at most ${d.limit} items.`, fix: 'Take something out first.' },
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
  demo_changed: { status: 409, zh: '示範資料有變動，這次沒有刪除。請重新確認要清除的內容。', en: 'The sample has changed or was not reviewed.', fix: 'GET /api/aeon/clear-demo again, review the list and send its preview with the selection.' },
  demo_exists: { status: 409, zh: '示範資料已經在了。要重做，請先清除示範資料。', en: 'Demo data already exists.', fix: NEXT },
  aeon_not_empty: { status: 409, zh: '紀元裡已有資料。確定要用備份蓋掉，請選擇「取代現有資料」。', en: 'AEON is not empty.', fix: NEXT },
  no_copies: { status: 409, zh: '線上的紀元不會自己存備份檔，請用「匯出全部資料」。', en: 'This AEON keeps no copies.', fix: NEXT },
  data_damaged: { status: 500, zh: '資料檔可能損壞了。請關掉紀元的視窗再重新打開，它會問你要不要放回最近一份備份。', en: 'The data file is damaged.', fix: NEXT },
  data_moved_on: { status: 409, zh: '你看過之後，紀元裡又有新的活動，所以沒有放回，現在的資料都還在。請重新看過會不見什麼，再決定一次。', en: 'Something happened since the trial you decided on. Nothing was replaced.', fix: 'Try the copy again, then send the new value of seen.' },
  copy_damaged: { status: 422, zh: '這一份備份打不開，可能損壞了。請選別的時間。', en: 'This copy is damaged.', fix: NEXT },
  too_long: { status: 413, zh: '有一筆內容太長了。放在網路上的紀元，一筆最多收 2 MB。這次沒有存成，原本的資料都還在。', en: 'One row is longer than the database takes. Nothing was written.', fix: 'Shorten the text and send it again.' },
  restore_over: { status: 409, zh: '這次放回已經中斷，可能是有人在別的地方又開始了一次。現在的資料沒有變。請重新選檔案再試一次。', en: 'This restore is over. Nothing was replaced.', fix: 'Start again with the file.' },
  disk_full: { status: 507, zh: '這台電腦的磁碟滿了，這次沒有做成，原本的資料都還在。請清出空間再試一次。', en: 'The disk AEON is on is full. Nothing was written.', fix: TELL },
  no_access: { status: 503, zh: '現在寫不進資料檔，這次沒有存成。請確認它的資料夾還在、不是唯讀，也沒有被別的程式擋住，再試一次。', en: 'AEON cannot write to its data right now. Nothing was written.', fix: TELL },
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

  // What the page needs besides the sentence, so that a person can choose.
  get shown() {
    return CATALOGUE[this.code].shown?.(this.details) ?? {};
  }
}

// What the storage says, in the words above.
const STORAGE = { full: 'disk_full', in_use: 'busy', no_access: 'no_access', damaged: 'data_damaged', too_long: 'too_long' };

// Whatever went wrong, as a refusal somebody can read. The console keeps the rest, for whoever looks into it.
export function readable(error) {
  if (error instanceof AeonError) return error;
  console.error(error);
  return new AeonError(error instanceof StorageError ? STORAGE[error.reason] : 'internal');
}

const THINGS = {
  resident: '居民', world: '世界', task: '任務', key: '連線', lesson: '心得', alert: '警示',
  template: '範本', memory_version: '記憶紀錄', era: '紀元', copy: '備份',
};

export function mustFind(row, kind) {
  if (!row) throw new AeonError('not_found', { en: kind.replace('_', ' '), zh: THINGS[kind] });
  return row;
}
