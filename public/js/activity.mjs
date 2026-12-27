// Turns one activity entry into a plain sentence. Used by every list that shows what happened.
import { ACTOR, SEVERITY, SHOP_REFUSAL, TOPIC, connectionName } from './words.mjs';

const OBJECT_STATE = { open: '開放', busy: '使用中', done: '完成' };
const SOMEONE = '另一位居民';
export const topicName = (topic) => Object.hasOwn(TOPIC, topic) ? TOPIC[topic] : topic;

const PAUSED = /[。！？!?.，]\s*$/;

// The names of entries and actions come out of the data, so none of these lists knows "constructor" or the like.

// What a resident chose to do, without the name in front.
const ACTIONS = {
  __proto__: null,
  choose: ({ option, reason, citation, share }) => ['選擇「' + option + '」', reason, citation && '引用「' + citation + '」的資料', share && '公開推薦「' + share + '」'].filter(Boolean).join('，'),
  pass: () => '這回合先不動',
  buy: ({ quantity }) => `想買 ${quantity} 單位`,
  message: ({ to, topic }, nameOf) => `傳訊息給${nameOf(to)}：${topicName(topic)}`,
  board: ({ topic }) => `貼出公告：${topicName(topic)}`,
  object: ({ key, value }) => `把「${key}」設為${OBJECT_STATE[value]}`,
  handoff: ({ key, to }, nameOf) => `把「${key}」交給${nameOf(to)}`,
  schedule: ({ after }) => `設定提醒，${after} 個時間單位後再看`,
  intent: ({ do: deed, say, to }, nameOf) => [deed, say && `${to ? `悄悄對${nameOf(to)}` : ''}說：「${say}」`].filter(Boolean).join(PAUSED.test(deed) ? '' : '，'),
  catalog: () => '看了一次商品目錄',
  quote: ({ quantity }) => `詢問 ${quantity} 單位的報價`,
  commit: () => '確認下單',
  orders: () => '查看自己的訂單',
  finish: ({ note }) => (note ? `結束採購：${note}` : '結束採購'),
};

// Every function here takes people as { code: { name } }, as the activity log gives it, or as { code: name }.
const nameIn = (people, code) => people?.[code]?.name ?? people?.[code];

export function describeAction(action, people) {
  const nameOf = (code) => nameIn(people, code) ?? SOMEONE;
  return ACTIONS[action?.kind]?.(action, nameOf) ?? '做了一個決定';
}

// How a resident left a round: a key of OUTCOMES in rounds.mjs. A task of several steps names no action.
export const outcomeOf = ({ forced, action }) => (forced && 'skipped') || (action?.kind === 'pass' ? 'passed' : 'acted');

// Text written by an AI may use a resident's short code from the task. People see the name.
export const withNames = (text, people) => text.replace(/\bs\d{2,3}\b/g, (code) => nameIn(people, code) ?? code);

const who = (event, people) => event.resident_name ?? event.data.name ?? nameIn(people, event.data.seat) ?? SOMEONE;
const task = ({ data }) => `「${data.title ?? '任務'}」`;
// One answer can decide for several residents, or for several steps before the first of them was done. The record says so.
const together = ({ together: count, ahead }) => [count && `一份回答替 ${count} 位居民決定`, ahead && '和前一步一起決定'].filter(Boolean).join('，');
const aside = (data) => (together(data) ? `（${together(data)}）` : '');
const decide = (event, people) => (event.data.forced ? `${who(event)}沒有交，這回合被略過` : `${who(event)}${describeAction(event.data.action, people)}${aside(event.data)}`);

const rulingText = ({ ruling }, people) => (ruling?.public ? withNames(ruling.public, people) : '結果已寫下');

// A step the shop turned down did not happen, so the sentence says why.
const shopReply = ({ observation }) => (observation?.ok === false ? `，但沒有成功：${SHOP_REFUSAL[observation.error] ?? SHOP_REFUSAL.other}` : '');

// A step carried to a chat AI and back. It uses none of the steps connected AIs may take, so nothing is said about them.
const byHand = ({ data }) => data.via === 'paste';

const stepsOf = ({ data }) => (data.continuous ? '不限步數' : `還有 ${data.remaining} 步`);

function configured(event) {
  if (byHand(event)) return `開始記錄${who(event)}的生活`;
  return event.data.enabled ? `${who(event)}可以活動，${stepsOf(event)}` : `${who(event)}停止活動`;
}

// How many the admin did not wait for in this round.
const leftOut = ({ data }) => (data.forced?.length ? `，略過 ${data.forced.length} 位居民` : '');

// kind: [what it is about, sentence, tone]
const KINDS = {
  __proto__: null,
  era_created: ['resident', (event) => '新增紀元 · ' + event.data.name],
  era_renamed: ['resident', (event) => '重新命名紀元 · ' + event.data.name],
  era_imported: ['resident', (event) => `${event.data.hashes.length} 位居民加入實驗用的名單`],
  era_extracted: ['resident', (event) => `${event.data.ids.length} 位居民移出名單`],
  era_deleted: ['resident', (event) => `刪除紀元與其中 ${event.data.count} 位居民`],
  district_parallelism_changed: ['resident', (event) => `河岸街區同時最多 ${event.data.parallelism} 位居民在活動`],
  world_parallelism_changed: ['world', (event) => `這個世界同時最多由 ${event.data.parallelism} 個 AI 作答`],
  world_rounds_changed: ['world', ({ data }) => `回合數改成 ${data.max_rounds} 回合`],
  life_configured: ['resident', configured],
  life_taken: ['resident', (event) => (byHand(event) ? `用聊天 AI 幫${who(event)}選` : `${event.data.client || 'AI'} 來陪${who(event)}`)],
  life_yielded: ['resident', (event) => `陪${who(event)}的 AI 離開了`],
  life_prepared: ['resident', (event) => `${who(event)}選好了：${event.data.intent}`],
  life_rechecked: ['resident', (event) => `${who(event)}接著完成上一步`],
  life_committed: ['resident', (event) => `${who(event)}${event.data.outcome === 'ok' ? '走完一步' : '這一步沒有得到結果'}${byHand(event) || event.data.continuous ? '' : `，${stepsOf(event)}`}`],
  research_sampled: ['resident', (event) => `保存了${who(event)}的研究樣本`],
  world_created: ['world', () => '管理員開了這個世界'],
  world_started: ['world', () => '世界開始了'],
  world_finished: ['world', ({ data }) => (data.reason === 'complete' ? '所有居民都做完了，世界結束' : '管理員結束了這個世界')],
  world_paused: ['world', ({ data }) => `世界暫停：${data.reason}`, 'amber'],
  world_resumed: ['world', () => '世界恢復進行'],
  round_opened: ['world', ({ round }) => `第 ${round} 回合開始`],
  round_settled: ['world', (event) => `第 ${event.round} 回合結算完成${leftOut(event)}`],
  limit_reached: ['world', () => '回合數用完，世界停住了'],
  market_cleared: ['world', ({ data }) => `大家想買 ${data.demand} 單位，供貨 ${data.supply}，成交 ${data.filled}`],
  decision: ['resident', decide],
  step: ['resident', (event, people) => `${decide(event, people)}${shopReply(event.data)}`],
  action_refused: ['resident', (event, people) => `${who(event, people)}的回答格式不對，被退回重做`, 'amber'],
  host_needed: ['world', (event) => `第 ${event.round} 回合${leftOut(event) ? `不再等了${leftOut(event)}` : '交齊了'}，等主持人決定結果`],
  ruling: ['world', ({ data }, people) => `主持人決定：${rulingText(data, people)}`],
  script_called: ['neutral', () => '管理員請示範代打跑了一回合'],
  lease_expired: ['task', (event) => `${task(event)}超過時間沒交，放回去等別的 AI`, 'amber'],
  alert_raised: ['alert', ({ data }) => data.summary, 'amber'],
  alert_acked: ['alert', ({ data }) => `管理員處理了警示：${data.summary}`],
  resident_created: ['resident', (event) => `${who(event)}加入紀元`],
  resident_changed: ['resident', (event) => `管理員更新了${who(event)}的資料`],
  resident_retired: ['resident', (event) => `${who(event)}退休了`],
  memory_edit: ['resident', (event) => (event.data.task_id ? `管理員採用整理好的清單，更新了${who(event)}的記憶` : `管理員修改了${who(event)}的記憶`)],
  memory_declined: ['resident', (event) => `管理員不採用${who(event)}整理好的記憶清單`],
  memory_restore: ['resident', (event) => `${who(event)}的記憶還原到先前的版本`],
  memory_reset: ['resident', (event) => `${who(event)}的記憶清空了`],
  lesson_proposed: ['resident', (event) => `${who(event)}寫下一條心得，等你審核`],
  lesson_approved: ['resident', (event) => `${who(event)}的心得通過，寫進記憶`],
  lesson_rejected: ['resident', (event) => `${who(event)}的心得不採用`],
  design_imported: ['task', ({ data }) => `批次匯入 ${data.worlds.length} 個世界、${data.tasks.length} 件任務`],
  assignment_created: ['task', (event) => `管理員交辦了${task(event)}`],
  assignment_reported: ['task', (event) => `${task(event)}交回報告了`],
  assignment_cancelled: ['task', (event) => `管理員取消了${task(event)}`],
  key_created: ['neutral', ({ data }) => `管理員建立了連線「${data.label}」`],
  key_connected: ['neutral', ({ data }) => `「${data.label}」接上了`],
  key_renewed: ['neutral', ({ data }) => `管理員替連線「${data.label}」重新拿了代碼`],
  key_revoked: ['neutral', ({ data }) => `管理員收回了連線「${data.label}」`],
  settings_changed: ['neutral', () => '管理員改了設定'],
  rules_changed: ['neutral', () => '管理員改了警示規則'],
  aeon_paused: ['neutral', ({ data }) => `紀元全部暫停：${data.reason}`, 'amber'],
  aeon_resumed: ['neutral', () => '紀元恢復運作'],
  demo_seeded: ['neutral', () => '載入示範資料'],
  demo_cleared: ['neutral', () => '清除示範資料'],
  library_added: ['neutral', ({ data }) => `管理員在圖書館上架「${data.title}」`],
  library_archived: ['neutral', ({ data }) => `管理員從圖書館下架「${data.title}」`],
  backup_imported: ['neutral', () => '匯入一份備份'],
  copy_restored: ['neutral', () => '放回一份自動存的備份'],
  admin_set_up: ['neutral', () => '管理員完成第一次設定'],
  admin_signed_in: ['neutral', () => '管理員登入了'],
  admin_signed_out: ['neutral', () => '管理員讓所有裝置登出了'],
  admin_password_changed: ['neutral', () => '管理員換了密碼'],
  admin_tries_blocked: ['alert', ({ data }) => (data.everyone ? '登入錯誤太多次，暫時不接受任何人登入' : '有人登入錯誤太多次，暫時擋下了'), 'amber'],
};

// What the admin did is said as the admin's doing. A false result falls back to the sentence above.
const BY_ADMIN = {
  __proto__: null,
  decision: (event) => event.data.forced && `管理員略過了${who(event)}，這回合不等了`,
  step: (event) => event.data.forced && `管理員略過了${who(event)}，不再等下一步`,
  ruling: ({ data }, people) => `管理員決定了結果：${rulingText(data, people)}`,
  round_settled: (event) => leftOut(event) && `管理員提前結算第 ${event.round} 回合${leftOut(event)}`,
  world_paused: ({ data }) => `管理員暫停了這個世界：${data.reason}`,
  world_resumed: ({ data }) => `管理員恢復了這個世界，回合上限是 ${data.limits.max_rounds} 回合`,
  world_rounds_changed: ({ data }) => `管理員把回合數改成 ${data.max_rounds} 回合`,
  aeon_paused: ({ data }) => `管理員暫停了整個紀元：${data.reason}`,
  aeon_resumed: () => '管理員恢復了整個紀元',
  lesson_approved: (event) => `管理員${event.data.edited ? '改寫並' : ''}同意了${who(event)}的心得，寫進記憶`,
  lesson_rejected: (event) => `管理員不採用${who(event)}的心得`,
  memory_restore: (event) => `管理員把${who(event)}的記憶還原到先前的版本`,
  memory_reset: (event) => `管理員清空了${who(event)}的記憶`,
  resident_retired: (event) => `管理員讓${who(event)}退休了`,
};

const alertTone = ({ kind, data }) => (kind === 'alert_raised' ? SEVERITY[data.severity]?.tone : null);

// { about: 'resident' | 'world' | 'task' | 'alert' | 'neutral', text, tone }
export function describeActivity(event, people) {
  const [about, sentence, tone] = KINDS[event.kind] ?? ['neutral', () => '有一筆新的紀錄'];
  const text = (event.who === 'admin' && BY_ADMIN[event.kind]?.(event, people)) || sentence(event, people);
  return { about, text, tone: alertTone(event) ?? tone ?? about };
}

// Who caused it: the name of the key, or the words of the interface. event.who is 'ai', 'paste', 'script', 'admin' or
// 'system'; an answer the admin pasted belongs to the AI that wrote it.
export const describeActor = (event) => (event.actor.kind === 'key' ? connectionName(event.actor_label) : ACTOR[event.who]);
