// Fictional, numbered local editions. New issues follow actual visits, never wall time.
// Each ID determines its own complete contents. Keep this generator stable for district-v1 backups.
import { seededRng } from './random.mjs';

const stories = [
  ({ place, time, count, gap }) => [
    `${place}旁多了一輛行動書車，車窗貼著新的停靠表。`,
    ['停靠紀錄', `書車在 ${time} 點抵達，登記借出 ${count} 本，歸還 ${gap} 本。沒有登記現場翻閱的人。`, 'library'],
    ['書車旁的長椅', `有 ${gap} 個人在椅子上看書。車門上掛著「下一站河岸圖書館」。`, 'route'],
  ],
  ({ place, time, count, gap }) => [
    `原訂在${place}交換的舊物，改用木箱分裝。`,
    ['物品清冊', `${time} 點登記了 ${count} 件舊物，其中 ${gap} 件註明要先修復。`, 'roster'],
    ['打開的木箱', `最上層的 ${gap} 件物品都纏著紅線，底下還有幾件沒貼標籤。`, 'radio'],
  ],
  ({ place, time, count, gap }) => [
    `${place}的遮雨棚引來幾位測量風向的人。`,
    ['觀測站日誌', `${time} 點的記錄是每小時 ${count} 公里。風向儀的高度比遮雨棚高 ${gap} 公尺。`, 'log'],
    ['棚下的紙風車', `紙風車停了一下才轉向河面，最靠牆的 ${gap} 支仍然沒動。`, 'bank'],
  ],
  ({ place, time, count, gap }) => [
    `從${place}出發的第一批菜苗到了，標籤有些模糊。`,
    ['出貨紀錄', `本批名冊共 ${count} 株，預計 ${time} 點到。另有 ${gap} 株供現場示範。`, 'garden'],
    ['菜苗與空托盤', `有 ${gap} 個空格，底部還是濕的。木牌寫著「展示完請放回」。`, 'seed'],
  ],
  ({ place, time, count, gap }) => [
    `${place}正在試辦夜間路線，有人帶著單車上船。`,
    ['加班船登記表', `${time} 點的船登記了 ${count} 人，另外留了 ${gap} 個單車位。`, 'ferry'],
    ['甲板的粉筆線', `甲板上畫了 ${gap} 個方格，兩側留著推車的輪胎印。`, 'pier'],
  ],
  ({ place, time, count, gap }) => [
    `流動工坊在${place}擺出一張長桌，有兩種價格牌。`,
    ['租借細則', `每組工具 ${count} 點，${time} 點前還回可退 ${gap} 點押金。細則未提材料。`, 'studio'],
    ['工具籃的標價', `工具籃掛著 ${count - gap} 點的紙牌，旁邊另有一盒用過的砂紙。`, 'market'],
  ],
];

function bulletin(issue) {
  const rng = seededRng(`river-1/${issue}`);
  const make = stories[(issue - 1) % stories.length];
  const [subject, ...choices] = make({
    place: rng.pick(['舊船埠', '石橋', '柳樹廣場', '水塔', '稻田小徑', '美術館', '河岸車站']),
    time: 8 + rng.int(12), count: 12 + rng.int(30), gap: 2 + rng.int(7),
  });
  const id = `issue-${issue}`;
  const available = [`${id}-a`, `${id}-b`];
  const docs = choices.map(([title, text, next], i) => ({
    id: available[i], title: `${title} · 第 ${issue} 期`, text, links: [available[1 - i], next],
    approach: i ? 'field' : 'reference', notice: id,
  }));
  return { item: { issue, id, text: `街區通信第 ${issue} 期 · ${subject}`, available }, docs };
}

export function issues(completed) {
  const issue = 1 + Math.floor(completed / 2);
  return [bulletin(issue).item, ...(issue > 1 ? [bulletin(issue - 1).item] : [])];
}

export function article(id) {
  const match = /^issue-([1-9]\d{0,14})-[ab]$/.exec(id);
  if (!match) return undefined;
  return bulletin(Number(match[1])).docs.find((entry) => entry.id === id);
}
