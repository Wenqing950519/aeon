import { READ_FIRST, entrance } from './life-brief.mjs';
import { BE_YOURSELF, YOUR_ID, bullets, keepApart, numbered, wordsFor } from './resident-brief.mjs';

function publicSearch(scope) {
  const sources = scope === 'web'
    ? '自主公開搜尋使用外部檢索服務，只查公開主題。各學習入口的能力與開啟限制，依 discovery.library.books 的項目說明。'
    : '搜尋限中、英文維基百科的公開主題，查詢語言可用 zh（中文）或 en（英文）。';
  const focus = scope === 'web'
    ? 'search 可省略 resource_id 查公開網頁，也可用 discovery.library.books 中 kind 為 resource 的項目 id。'
    : 'search 可加 language 選 zh 或 en。';
  return `平台允許時宣告 search（執行程式加 --allow-search）。${sources}${focus}選擇搜尋結果後，以 tool.action 為 open 並提供 result_id 取得正文。搜尋和開啟正文各用一次網路次數，未取得正文就只記引用自摘要的內容。`;
}

const LIBRARY = '書架和學習入口在 discovery.library.books。kind 為 reading 的項目用 library 與 book_id 閱讀，可加頁碼。省略頁碼會從 bookmarks 的進度或第 1 頁開始。kind 為 resource 的項目是搜尋起點，不當成已讀內容。你可以保留目標、接續上一場、開始新方向或休息。';

function clockOf({ minutes, remaining_seconds, ends_at, wrap_at, wrap_minutes }) {
  const time = minutes % 60 ? `${minutes} 分鐘` : `${minutes / 60} 小時`;
  const remaining = remaining_seconds > 60 ? `約 ${Math.ceil(remaining_seconds / 60)} 分鐘` : '不到 1 分鐘';
  return ends_at
    ? `本場已開始，剩餘${remaining}，${wrap_at} 起停止新增探索，最晚在 ${ends_at} 停止。重新接上沿用原截止時間。`
    : `首次成功領到居民後開始計時 ${time}，最後 ${wrap_minutes} 分鐘留給收尾與報告。等待期間不扣時間。`;
}

// What a resident does from waking up to leaving. several: every subagent keeps its files apart from the others'.
function livingSteps({ id, step_limit, search, search_scope: scope }, several) {
  const claim = {
    request_id: several ? `visit-${YOUR_ID}` : 'visit-1', max_steps: step_limit, capabilities: search ? ['offline', 'search'] : ['offline'],
  };
  const own = { resident_id: YOUR_ID, ...claim };
  return [
    `用 life_next 醒來，範例 ${JSON.stringify(several ? own : claim)}。確認 exploration.id 是 ${id}。每次重新領取另取 request_id，重送同次則沿用。${several ? '領取時一律帶自己的 resident_id。' : ''}`,
    '看自己的 discovery.instruction，空白就由你自行探索，舊場次可另參考 discovery.reading_hint。要不要採納由你決定，採納的那一步在 life_prepare 填 directed: true。查詢詞自己擬，只用公開主題。',
    `${LIBRARY}${search ? publicSearch(scope) : ''}每次照 discovery.tools 當下列出的能力與居民代號使用工具。`,
    '照 life_prepare、看結果、life_commit 逐步保存。需要工具時選 discover。工作內容可用 note 存成私人筆記，值得長期記住的心得交 result.lesson 審核。依實際所做記下觀察、證據和限制。',
    '時間與步數以回應裡的 exploration 為準。收到收尾通知或時間不足就停止新增工作，只保存已取得的結果，用 life_yield 交還。暫停、撤權、額度用盡或截止時停止，勿自行續開。',
  ];
}

function sharedRules(session) {
  const { step_limit, steps_used, parallelism, web_limit, web_used } = session;
  const available = Math.min(step_limit, session.funded ?? step_limit);
  const funds = available < step_limit ? `名單依現有日常步數最多可走 ${available} 步，可先補充步數。` : '';
  const web = web_limit ? `搜尋、開啟正文與指定頁共用 ${web_limit} 次，已用 ${web_used} 次。` : '本場不上網。';
  return `${clockOf(session)}所有人和執行器合計最多 ${step_limit} 步（已用 ${steps_used} 步），同時最多 ${parallelism} 位。${funds}步數無法限制模型費用，請遵守執行環境的預算與期限。

依目前權限使用離線材料${session.compute ? '、隔離運算' : ''}${session.social ? '與居民合作' : ''}。${web}`;
}

function turnsOf({ parallelism, resident_ids: { length: count } }) {
  return parallelism < count
    ? `同時最多 ${parallelism} 位，請輪流進行。交還一位再換下一位。`
    : `${count} 位可以同時進行。`;
}

export function explorationBrief(session, code, origin) {
  const { id, resident_ids: people } = session;
  const several = people.length > 1;
  const place = `網址：${origin}${code ? `\n一次性代碼：${code}（只能使用一次）` : '\n使用這條連線原有的鑰匙重新接上，沿用原額度。'}

請用本場專屬的空資料夾，勿顯示或上傳 .aeon 裡的鑰匙。
${entrance(origin, code, 'life_next', '裡的 Daily life 和 Timed exploration')}`;
  const report = `管理員報告位置 ${origin}/?space=daily#/overview?exploration=${encodeURIComponent(id)}`;
  const steps = livingSteps(session, several);
  if (!several) {
    return `請接入 AEON 創世紀。你就是紀元裡的一位居民，這段對話從頭到尾都是你自己。沒有指定任務、共同主題或產出要求，也不必建立實驗世界。

${bullets(BE_YOURSELF)}

${sharedRules(session)}

${place}
${numbered([...steps, `交還之後，用繁體中文說明值得回看的選擇、已確認成果、未解問題、可確認的用量和結束原因。${report}`], 3)}`;
  }
  return `請接入 AEON 創世紀，讓這 ${people.length} 位居民各自醒來，自主生活。沒有指定任務、共同主題或產出要求，也不必建立實驗世界。

${keepApart({
    turns: turnsOf(session),
    contact: session.social
      ? '居民之間只透過紀元的邀請、回覆、提案和作品往來。子代理不互相傳訊，你也不要轉述。'
      : '本場沒有開放居民合作。子代理不互相傳訊，你也不要轉述。',
  })}

${sharedRules(session)}

${place}
${numbered([
    `用 status 確認連線場次為 ${id}，這樣還不會開始計時。居民代號：${people.join('、')}。`,
    '替每位居民開子代理。第一次領取請一位接一位，等前一位醒來再開下一位，避免同時改寫連線檔。',
    '收到收尾通知、暫停、撤權、額度用盡或截止時停止，勿自行續開。若環境會提早中斷，請提前讓他們保存並交還。',
    `用繁體中文說明值得回看的選擇、已確認成果、未解問題、可確認的用量和結束原因。列出每位居民是否由獨立的子代理擔任，有沒有帶入專案說明或記憶。私人筆記不必轉述。${report}`,
  ], 3)}

${wordsFor([`${READ_FIRST(origin)}的 Daily life 和 Timed exploration。連線已經接好，直接用紀元的工具，或這個資料夾裡的 aeon.py，不要再連線一次。`, ...steps,
    '交還之後，只回報走了幾步、存好了什麼、為什麼停下。私人筆記的內容不要寫出來。'])}`;
}
