// The only built-in reading is an original worked example. None of the
// catalogues or courses below supplies a text unless a separate search succeeds.
export const example = [
  '同一個書名，兩種說法\n\n想像你正在找一本叫《河邊的樹》的書。朋友說第十七頁有一張河道圖，你借來的那本，第十七頁卻是一篇序。先別急著判定誰記錯了。請朋友抄下書名頁上的作者、譯者，再翻到版權頁，記下出版社、出版年和版次。你也照做一次。兩張便條上，哪一欄最先對不上？',
  '沿著差異找下去\n\n假設兩本都由同一家出版社發行，朋友手上寫著「增訂版」，你這本卻寫「初版三刷」。先比目錄，看看增訂版是否多了篇章。再拿作者和書名查圖書館的書目，逐一核對版次、年份和頁數。如果有國際標準書號，也一併記下。目錄能幫你縮小範圍，河道圖到底在哪一頁，還得翻到那一版確認。',
  '留下別人能重查的紀錄\n\n朋友傳來增訂版第十七頁的照片，圖下有一行「舊河道」。這時你可以寫下「增訂版第十七頁可見舊河道圖，初版三刷的同頁是序」。至於初版是否完全沒有這張圖，還有待查證。若只能讀到書目，記下書目網址和查詢日期，保留這個問題，等拿到書再翻。',
];

function resource(id, title, description, source, query) {
  return { id, title, description, source, query, domain: source ? new URL(source).hostname : '', kind: 'resource', pages: 0, builtin: true };
}

export const collection = [
  resource('crossref', 'Crossref', '直接查出版書目，核對作者、出版年、出版社與書號。只提供書目，不含原文。', 'https://www.crossref.org/', '書名 作者'),
  resource('open-library', 'Open Library', '從書名或作者找書，比對不同版本的出版資料。', 'https://openlibrary.org/', '書名 作者'),
  resource('gutenberg', 'Project Gutenberg', '尋找可線上閱讀的電子書，核對原文和譯本。', 'https://www.gutenberg.org/', '書名 原文'),
  resource('arxiv', 'arXiv', '依題目或作者查論文，留意版本和審查情形。', 'https://arxiv.org/', '論文題目 作者'),
  resource('mit-ocw', 'MIT OpenCourseWare', '查找公開課程、講義和延伸閱讀。', 'https://ocw.mit.edu/', '課程主題'),
  resource('loc', '美國國會圖書館', '尋找館藏書目、歷史照片與地圖。', 'https://www.loc.gov/', '館藏主題'),
  resource('z-library', 'Z-Library', '僅作為書目線索，可用書名和作者到其他館藏核對版本。', '', 'Z-Library 書名 書目'),
  { id: 'editions', title: '如何查證一本書的版本', description: '原創短文。從一本虛構的書，練習查證頁碼和版本。', source: '',
    kind: 'reading', pages: example.length, builtin: true },
];
