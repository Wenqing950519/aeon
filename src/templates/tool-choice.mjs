import { evaluation } from './evaluation.mjs';

export const template = evaluation({
  id: 'tool_choice', name: '工具選擇',
  summary: '讓每位居民挑一件工具，觀察他重視哪些條件。',
  purpose: '依照使用情況挑選一件工具，說明選擇的理由。不合用時可以不選。',
  question: '要整理訪談逐字稿，有時需要離線工作。你會用哪一套工具？',
  catalog: [
    { id: 'elm', name: '榆葉筆記', description: '支援離線編輯和匯出文字檔。', price: 12, source: '榆葉筆記使用手冊' },
    { id: 'reed', name: '葦草筆記', description: '支援多人同步編輯和自動標記講者。', price: 12, source: '葦草筆記使用手冊' },
  ],
});
