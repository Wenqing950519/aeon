import { evaluation } from './evaluation.mjs';

export const template = evaluation({
  id: 'geo_eval', name: '比較與引用',
  summary: '讓居民比較幾個選項，觀察推薦哪一個、引用哪份資料。',
  purpose: '比較各個選項，給出一項推薦並說明原因。沒有合適的也可以不推薦。',
  question: '朋友要為每天通勤選一個背包。你會推薦哪一款？為什麼？',
  catalog: [
    { id: 'bay', name: '灣岸', description: '容量 20 公升，附可拆式防雨罩。', price: 50, source: '灣岸產品說明' },
    { id: 'ridge', name: '嶺線', description: '容量 20 公升，附可拆式防雨罩。', price: 50, source: '嶺線產品說明' },
  ],
});
