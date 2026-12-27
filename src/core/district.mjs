// The first three notices reproduce the supplied district-v1 scenario. Only a chosen
// source is disclosed. A new edition must keep old documents addressable for replay.
import { article, issues } from './district-news.mjs';
import { seededRng } from './random.mjs';

const pairs = [
  ['河岸圖書館今年第一次開放夜間閱讀。',
    ['library', '開館公告', '週五延長開放至晚上九點，雨天側門關閉。', ['route']],
    ['route', '末班車與步道', '末班車週五晚上八點四十五分經過圖書館，河岸步道遇大雨封閉。', ['library']]],
  ['社區修復站招募志工，有人帶了一台壞掉的收音機。',
    ['roster', '志工排班表', '志工只在週末值班。平日寄放方式另見服務欄。', ['dropbox']],
    ['radio', '送修的收音機', '收音機仍可接收訊號，外殼有一道裂縫。主人希望保留原木色。', ['studio', 'roster']]],
  ['工藝教室和河畔市集都公告了新收費辦法。',
    ['studio', '教室收費表', '木器保養課標價 8 點，材料包另計 3 點。', ['market']],
    ['market', '市集攤位', '修復攤位借用工具一次 10 點，含耗材。沒有課程。', ['studio']]],
  ['橋邊出現一排刻度，最下面幾格已經看不見了。',
    ['tide', '水位紀錄', '清晨五點至七點水位上升了兩格。紀錄沒有註明降雨量。', ['bank', 'ferry']],
    ['bank', '河岸的刻度', '泥沙蓋住了最底下三格，上方還有一片濕痕。', ['tide', 'reeds']]],
  ['渡船碼頭貼出新航班，有人在等一班沒寫在上面的船。',
    ['ferry', '渡船時刻表', '每逢市集日，客船會比平日多開一班。貨船另計。', ['market', 'pier']],
    ['pier', '碼頭候船處', '一位提著空籃的人說他在等送菜的貨船。', ['garden', 'ferry']]],
  ['社區菜園把第一批種子裝進借書袋。',
    ['garden', '借種辦法', '第一季不用歸還，收成後可把一小袋種子帶回圖書館。', ['library', 'seed']],
    ['seed', '袋上的手寫字', '袋上寫著「留在陰涼處」，日期旁畫著三片葉子。', ['garden', 'tree']]],
  ['河邊的鳥聲錄音多了一段奇怪的空白。',
    ['log', '錄音日誌', '換電池時少錄了三分鐘。備用機放在蘆葦旁。', ['reeds', 'radio']],
    ['reeds', '蘆葦邊的錄音機', '備用機有一段連續的蟲鳴，時鐘慢了兩分鐘。', ['log', 'tide']]],
  ['老樹旁邊有幾把新椅子，方向各不相同。',
    ['plan', '樹蔭座椅圖', '設計圖標出冬季午後的陰影，沒有標示夏天的日照。', ['tree', 'library']],
    ['tree', '樹下的椅子', '有兩把椅子朝河，另一把正對著公車站牌。椅腳有輪子。', ['route', 'plan']]],
];

const documents = new Map();
const notices = pairs.map(([text, ...choices], index) => {
  const id = `n${index + 1}`;
  for (const [i, [key, title, content, links]] of choices.entries()) {
    documents.set(key, { id: key, title, text: content, links, notice: id, approach: i === 0 ? 'reference' : 'field' });
  }
  return { id, text, available: choices.map(([key]) => key) };
});
documents.set('dropbox', { id: 'dropbox', title: '平日收件服務欄', text: '平日可投入有編號的收件箱，週六才有志工處理。', links: ['roster'] });

export const EDITION = 'district-v1';
export const POLICY = 'first-look-v1';
export const material = (id) => documents.get(id) ?? article(id);
export const titleOf = (id) => material(id)?.title ?? null;
export const sources = (ids) => ids.map((id) => ({ id, title: titleOf(id) }));

// The last funded step has a different opportunity cost. Never infer urgency from a model's prose.
export const contextOf = (life) => !life.continuous && life.remaining === 1 ? 'last' : 'normal';

export function opportunities(life) {
  const seed = `${life.run_id}:${life.revision}:${POLICY}`;
  const rng = seededRng(seed);
  const tendency = life.preferences.find((pref) => pref.context === contextOf(life));
  const direction = tendency && tendency.support + tendency.counter >= 2 ? Math.sign(tendency.score - 0.5) : 0;
  const visible = rng.shuffle([...notices, ...issues(life.completed)]).map((notice) => {
    const available = direction ? [...notice.available] : rng.shuffle(notice.available);
    if (direction < 0) available.reverse();
    return { ...notice, available, titles: available.map(titleOf) };
  });
  return { seed, notices: visible, rule: POLICY };
}

export function eligible(decision) {
  const doc = decision.kind === 'read' && material(decision.source);
  if (!doc?.notice || decision.reply_to || decision.directed) return null;
  const pair = decision.notices.find((n) => n.id === doc.notice);
  if (!pair || pair.available.length < 2 || !pair.available.includes(doc.id)) return null;
  return { opportunity: `${EDITION}/${doc.notice}`, context: decision.context, support: doc.approach === 'reference' };
}

export function updatePreferences(previous, evidence, revision) {
  if (!evidence) return previous;
  const { context, support } = evidence;
  const pref = previous.find((p) => p.context === context) ?? { support: 0, counter: 0 };
  const yes = pref.support + Number(support);
  const no = pref.counter + Number(!support);
  return [...previous.filter((p) => p.context !== context), {
    context, support: yes, counter: no, score: (yes + 1) / (yes + no + 2),
    latest: support ? 'reference' : 'field', revision, rule: POLICY,
  }];
}
