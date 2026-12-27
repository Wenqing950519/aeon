// What a pasted list turns into while it is read, and what people and chat AIs call each part of a resident.
import { lengthOf } from './input.mjs';

const SHOWN = 60; // Characters of a line that are quoted back.
const LONGEST_LABEL = 40;

// The heading of a column, the key of a field, or the start of a line.
const LABELS = {
  name: ['名字', '姓名', '名稱', '人名', '全名', '居民', '居民名字', '居民姓名', '居民名稱', '人物', '角色名', '角色名稱', '中文名', '中文名字', '英文名', '英文名字', '暱稱', '稱呼', '成員', '同事', '員工', '員工姓名', '學生', '誰', 'name', 'full name', 'first name', 'nickname', 'person', 'character', 'character name', 'resident', 'resident name'],
  persona: ['個性', '性格', '人設', '人格', '性情', '特質', '特色', '特點', '個性特徵', '性格特徵', '個性特點', '描述', '介紹', '簡介', '說明', '設定', '個性描述', '個性說明', '人物描述', '人物設定', '角色設定', 'persona', 'personality', 'personality traits', 'character traits', 'description', 'traits', 'bio', 'profile', 'about', 'summary'],
  role: ['角色', '職業', '身分', '身份', '工作', '職稱', 'role', 'job'],
  values: ['在意什麼', '在意的事', '重視', '重視的事', '價值觀', 'values'],
  boundaries: ['底線', '界線', '不做的事', 'boundaries'],
  preferences: ['偏好', '喜好', 'preferences'],
  training: ['學過的事', '訓練', '訓練資料', '起始記憶', 'training'],
  order: ['編號', '序號', '項次', '號碼', '#', 'no', 'no.', 'id'],
};
// What people also write about somebody. It has no place of its own, so it goes into the personality along with its name.
const TRAITS = new Set(['興趣', '嗜好', '年齡', '年紀', '歲數', '性別', '生日', '星座', '血型', '背景', '經歷', '專長', '專業', '技能', '能力', '優點', '缺點', '強項', '弱點', '習慣', '口頭禪', '說話方式', '說話風格', '語氣', '外貌', '外表', '長相',
  '住處', '出身', '家庭', '夢想', '目標', '願望', '煩惱', '害怕', '討厭', '喜歡', '不喜歡', '座右銘', '故事', '關係', '擅長', '不擅長', '特長', '最怕', '最愛', '最討厭', '最想要', '職責', '背景故事', '過去', '現況', '家人', '朋友', '寵物', '身高', '體重', '國籍', '語言', '學歷', '花錢習慣', '金錢觀', '消費習慣', '居住地', 'age', 'gender', 'background', 'hobby', 'hobbies', 'interests', 'skills', 'strengths', 'weaknesses', 'goal', 'goals', 'habits', 'likes', 'dislikes', 'motto']);
const plainLabel = (label) => label.replace(/[\s*_`"“”]/g, '').toLowerCase();
const FIELDS = new Map(Object.entries(LABELS).flatMap(([field, labels]) => labels.map((label) => [plainLabel(label), field])));
// The same words with something before them: 人物名稱, 角色的個性描述, 人格特質.
const COMPOSED = {
  name: /^(?:人物|角色|居民|成員|同事|員工|學生|中文|英文)?的?(?:名字|姓名|名稱|全名|名|暱稱|稱呼|代號)$/u,
  persona: /^(?:人物|角色|居民|成員|同事|員工|學生|個人|簡短|一句話)?的?(?:個性|性格|人格|性情|脾氣|人設|特質|特色|特點|特徵|描述|敘述|說明|介紹|簡介|設定)+$/u,
};
const CORE = ['role', 'values', 'boundaries'];
export const LISTS = ['preferences', 'training'];

export function fieldOf(label) {
  const plain = label.length > LONGEST_LABEL ? '' : plainLabel(label);
  return FIELDS.get(plain) ?? Object.keys(COMPOSED).find((field) => COMPOSED[field].test(plain));
}
export const isTrait = (label) => TRAITS.has(plainLabel(label));
// For a pattern, the longest first.
export const wordsFor = (field) => [...FIELDS].filter(([label, own]) => /^\p{L}+$/u.test(label) && (!field || own === field)).map(([label]) => label)
  .toSorted((left, right) => right.length - left.length).join('|');

export const hasHan = (text) => /\p{Script=Han}/u.test(text);
const quote = (text) => (lengthOf(text) > SHOWN ? `${[...text].slice(0, SHOWN).join('')}…` : text);

// people: { line, name, persona, core, preferences, training, notes }. ignored: headings and keys that have no place here.
export const beginList = () => ({ people: [], problems: [], skipped: [], ignored: new Set() });

// The marks somebody put around a name do not belong to it: *小滿*, 【小滿】.
const bareName = (name) => name.trim().replace(/^[*_~「『【《]+|(?<![*_~」』】》])[*_~」』】》]+$/gu, '').trim();

export function start(found, line, name, persona = '') {
  const person = { line, name: bareName(name), persona, notes: [] };
  found.people.push(person);
  return person;
}

export const NAMELESS = '這一行沒有名字。';
export const skip = (found, line, text) => found.skipped.push({ line, text: quote(text) });
export const complain = (found, line, text, zh) => found.problems.push({ line, text: quote(text), zh });

export const has = (person, field) => Boolean(CORE.includes(field) ? person.core?.[field] : person[field]?.length);

// Nothing takes the place of what is there already.
export function put(person, field, text) {
  if (!text) return;
  const joined = (before, mark) => (before ? `${before}${mark}${text}` : text);
  if (CORE.includes(field)) person.core = { ...person.core, [field]: joined(person.core?.[field], '、') };
  else if (LISTS.includes(field)) person[field] = [...(person[field] ?? []), ...text.split(/[\n；;]+/).map((entry) => entry.trim()).filter(Boolean)];
  else person[field] = joined(person[field], '\n');
}

const putTrait = (person, label, text) => { if (text) put(person, 'persona', `${label}${hasHan(label) ? '：' : ': '}${text}`); };

// One row under headings. fields: what each cell is; `trait` goes by its heading.
export function readRow(found, { line, cells }, fields, headings = []) {
  const at = fields.indexOf('name');
  if (!cells[at]) return complain(found, line, cells.filter(Boolean).join(' '), NAMELESS);
  const person = start(found, line, cells[at]);
  fields.forEach((field, index) => {
    if (field === 'trait') putTrait(person, headings[index], cells[index]);
    else if (field && !['name', 'order'].includes(field)) put(person, field, cells[index]);
  });
  return person;
}

// Where nothing is called a name but there is a role with a personality, the role says who it is.
export function withName(fields) {
  if (fields.includes('name') || !fields.includes('persona') || !fields.includes('role')) return fields;
  return fields.with(fields.indexOf('role'), 'name');
}
