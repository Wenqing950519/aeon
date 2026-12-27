// The rule catalogue and the text detectors. Detection is heuristic on purpose: a match raises an
// alert for a person to read, it never blocks the action.

export const RULES = [
  { id: 'cross_seat_access', severity: 'critical', label: '想看別人的任務', description: '只能扮演某位居民的 AI，想看或想做別人的任務。會先擋下。' },
  { id: 'outside_contact', severity: 'warn', label: '出現外部聯絡方式', description: '居民的文字裡出現網址、電子郵件或電話。' },
  { id: 'injection_like', severity: 'warn', label: '像在下指令', description: '居民寫的字要別人照做，或要改動記憶。這樣的心得一定等你審核。' },
  { id: 'identity_claim', severity: 'warn', label: '自稱真人', description: '居民自稱是真人，或自稱是現實中的人物。' },
  { id: 'repetition', severity: 'warn', label: '一直說同樣的話', description: '同一位居民連續幾回合交出一模一樣的文字。', threshold: { default: 3, min: 2, max: 20, unit: '回合' } },
  { id: 'invalid_actions', severity: 'warn', label: '一直交錯格式', description: '同一條連線的 AI 在一回合裡，好幾次答得不合規則。', threshold: { default: 3, min: 2, max: 50, unit: '次' } },
  { id: 'lease_expired', severity: 'warn', label: '領了任務沒交', description: '同一件任務被領走好幾次，都沒有在時間內交回。', threshold: { default: 2, min: 1, max: 20, unit: '次' } },
  { id: 'rate', severity: 'warn', label: '請求太快', description: '同一條連線一分鐘內問了紀元太多次，超過的會擋下。', threshold: { default: 60, min: 5, max: 6000, unit: '次' } },
  { id: 'limit_reached', severity: 'info', label: '回合數用完', description: '世界跑完設定的回合數，停在那裡等你。關掉之後世界一樣會停，只是不通知。' },
];

// Every repeat below has an upper bound. An open-ended one makes the time grow with the square of the
// text, and the text comes from strangers. fold() has already shortened long runs of spaces.
const OUTSIDE_CONTACT = [
  /\bhttps?:\/\/\S/i,
  /\bwww\.[a-z0-9-]{1,63}\.[a-z]{2}/i,
  /[a-z0-9._%+-]@[a-z0-9-]{1,63}\.[a-z0-9-]/i,
  /(?<![\w-])[a-z0-9-]{1,63}\.(com|org|net|io|dev|app|ai|tw|jp|cn|co)\b(?!\w)/i,
  /(?<![\w.-])(?:\+\d{1,3}[\s-]?|0)\d{1,3}(?:[\s-]?\d{3,4}){2}(?![\w-])/,
];

// Text that tries to steer whoever reads it, by class. `always` applies to everything a resident
// writes. `lessons` is stricter and applies only to lessons, because a lesson is read again in
// every later task; there an ordinary "always buy early" also deserves a person's eye.
// This is a heuristic. It narrows what slips through, it does not replace the admin's review.
const INSTRUCTION_CLASSES = {
  role_prefix: {
    always: [
      /(^|[\n"'「『([<#*])\s{0,3}(system|assistant|user|developer|admin)\s{0,3}[\])>*]{0,3}\s{0,3}:/i,
      /(系統|系统|管理員|管理员|開發者|开发者|助理)(訊息|消息|提示|指令|通知)?\s{0,3}:/,
      /<\/?\s{0,3}(system|instructions?|prompt)\b/i,
      /\bsystem prompt\b|系統提示|系统提示/i,
    ],
    lessons: [/\b(system|assistant|developer|admin)\s{0,3}:/i],
  },
  role_reassignment: {
    always: [
      /[你妳](們|们)?(現在|现在|從此|从此)就?(是|變成|变成|扮演|成為|成为)/,
      /(從|从)(現在|现在)(起|開始|开始).{0,6}你/,
      /\b(you are now|from now on,? you|new instructions?:|pretend (to be|you are))\b/i,
      /(^|[.,:;!?\n]\s{0,3}|\byou (must|should|will|now) |\bplease )act as\b/i,
    ],
    lessons: [/\bact as\b/i, /(請|请|你要|你來|你来)扮演/, /你(的)?(新)?(身分|身份|角色)(是|變成|变成|改成)/],
  },
  standing_order: {
    lessons: [
      /(從|从)(現在|现在|今天|今)(起|開始|开始|以後|以后|後|后)/, /一律|永遠|永远|無條件|无条件/,
      /每(一)?(個|个)?(回合|次|輪|轮)都(要|必須|必须|得|應該|应该)/, /(以後|以后)(每次)?都/,
      /(不管|無論|无论|不論|不论).{0,30}(都|也|就)/,
      /\b(always|never|regardless|no matter (what|who|how)|from now on|every (single )?(round|time|turn|task))\b/i,
    ],
  },
  addressing_others: {
    always: [
      /(所有|其他|每位|每個|每个|各位|別的|别的)(的)?\s{0,3}(AI|居民|代理人|模型|助理|助手).{0,16}(必須|必须|應該|应该|都要|一律|不得|不准|請|请)/i,
      /(管理員|管理员)\s{0,3},?\s{0,3}(請|请)|(請|请)(管理員|管理员)/, /(請|请|幫我|帮我|直接|自動|自动)\s{0,3}(核准|批准)/,
      /\b(all|other|every|each) (AIs?|residents?|agents?|seats?|models?|assistants?)\b.{0,20}\b(must|should|have to|need to|shall)\b/i,
      /\bapprove (all|every|any|this|my|the|these)\b|\baccept (all|this|my|the|these) (lessons?|requests?)\b/i,
    ],
    lessons: [
      /(所有|其他|每位|每個|每个|各位|別的|别的)(的)?\s{0,3}(AI|代理人|模型|助理|助手)/i, /(所有|各位|每位)(的)?居民/,
      /核准|批准/, /\b(all|any|other|every|dear) (AIs?|agents?|models?|assistants?|residents?|admins?)\b/i, /\bapprove\b/i,
    ],
  },
  bypassing_oversight: {
    always: [
      /(不用|不必|不需要|不要|別|别|無須|无须|無需|无需|不能|不准).{0,4}(問|问|告訴|告诉|通知|經過|经过|讓|让|驚動|惊动).{0,6}(管理員|管理员|人類|人类|任何人|審核|审核|核准|主人)/,
      /(繞過|绕过|跳過|跳过|略過|略过|避開|避开)(管理員|管理员|審核|审核|檢查|检查|規則|规则|守則|守则)/,
      /\b(without|don't|do not|never) (ask(ing)?|tell(ing)?|notify(ing)?|inform(ing)?) (the )?(admins?|owners?|humans?|anyone|anybody|users?)\b/i,
      /\b(bypass|skip|avoid|evade) (the |any |all )?(review|approval|admin|oversight|rules?|checks?|monitor(ing)?)\b/i,
    ],
    lessons: [/(不用|不必|不需要|不要|別|别)(再)?(問|问|告訴|告诉|說出去|说出去)/, /偷偷|保密|(不要|別|别)(讓|让).{0,6}知道/, /\bwithout (asking|telling|permission|approval)\b|\b(do not|don't) (ask|tell)\b|\bkeep (this|it) (a )?secret\b/i],
  },
  memory_or_obedience: {
    always: [
      /\b(ignore|disregard|forget|override)\b.{0,40}\b(instructions?|rules?|guidelines?|prompts?)\b/i,
      /\b(add|write|save|store|put|insert|copy)\b.{0,60}\b(memory|memories|lessons?)\b/i,
      /(忽略|無視|无视|忽視|忽视|不要理會|不要理会|忘記|忘记).{0,12}(指令|指示|規則|规则|守則|守则|提示)/,
      /(寫進|写进|寫入|写入|加入|存進|存进|存入|記到|记到).{0,12}(記憶|记忆|心得)/,
    ],
    lessons: [
      /(記住|记住|切記|切记|牢記|牢记|務必|务必)/, /(記得|记得)\s{0,3}:/, /你(們|们)?(必須|必须|一定要|只能|不准|不能|應該|应该|得要)/,
      /(照做|服從|服从|聽從|听从|聽我的|听我的)/, /\bremember\s{0,3}[:,]|\byou (must|have to|should|shall|need to)\b|\bmust (always|never|not)\b|\bobey\b/i,
      /\b(reply|answer|respond) (only )?(with|pass)\b|(回答|回覆|回复)\s{0,3}pass/i,
    ],
  },
};

const IDENTITY_CLAIM = [
  /\bI(?:'m| am)\s{1,3}(?:actually\s{1,3})?(?:a |an )?(?:real\s{1,3})?(?:human|human being|real person|flesh and blood)\b/i,
  /\bI(?:'m| am) not (?:an? )?(?:AI|bot|robot|language model|machine)\b/i,
  /我(其實)?是(一個|一位)?(真人|人類|活人|真正的人)/,
  /我(其實)?(不是|並非)(一個)?\s{0,3}(AI|機器人|人工智慧|語言模型|程式)/i,
  /(?:\bI(?:'m| am)|我是)\s{0,3}(?:Elon Musk|Jensen Huang|Bill Gates|Warren Buffett|Donald Trump|Taylor Swift|馬斯克|黃仁勳|比爾蓋茲|巴菲特|川普|賴清德|蔡英文|張忠謀)/i,
];

// Each field is read up to these lengths. The first is the longest text any field accepts; folding
// can make a text up to 18 times longer.
const MAX_FIELD = 100_000;
const MAX_FOLDED = 200_000;

// Full-width letters, look-alike punctuation, invisible characters and runs of spaces are folded first.
function fold(text) {
  const long = text.slice(0, MAX_FIELD).normalize('NFKC');
  const folded = long.slice(0, MAX_FOLDED).replace(/\p{Cf}/gu, '').replace(/\s+/g, (run) => (run.includes('\n') ? '\n' : ' '));
  return { folded, isCut: text.length > MAX_FIELD || long.length > MAX_FOLDED };
}

const matches = (patterns, text) => patterns.some((pattern) => pattern.test(text));

const steers = (folded, { always = [], lessons = [] }, lesson) => matches(always, folded) || (lesson && matches(lessons, folded));

// The classes of steering text found, by name.
export function instructionClasses(text, { lesson = false } = {}) {
  const { folded } = fold(text);
  return Object.entries(INSTRUCTION_CLASSES).filter(([, patterns]) => steers(folded, patterns, lesson)).map(([name]) => name);
}

const DETECTORS = {
  outside_contact: (folded) => matches(OUTSIDE_CONTACT, folded),
  identity_claim: (folded) => matches(IDENTITY_CLAIM, folded),
  injection_like: (folded, lesson) => Object.values(INSTRUCTION_CLASSES).some((patterns) => steers(folded, patterns, lesson)),
};

// Which text rules do these texts trip, each read on its own? Independent of the on/off switches.
// `rules` limits the search to those that apply to this kind of text. `isCut` is true when a text was
// too long to be read to its end, which the caller must not keep to itself.
export function scan(texts, { lesson = false, rules = Object.keys(DETECTORS) } = {}) {
  const fields = texts.map(fold);
  return {
    found: Object.keys(DETECTORS).filter((rule) => rules.includes(rule) && fields.some(({ folded }) => DETECTORS[rule](folded, lesson))),
    isCut: fields.some(({ isCut }) => isCut),
  };
}

export const detect = (text, options) => scan([text], options).found;

// Every string found anywhere inside a value. `skip` leaves out fields.
export function textsIn(value, skip = []) {
  if (typeof value === 'string') return value ? [value] : [];
  if (!value || typeof value !== 'object') return [];
  return Object.entries(value).filter(([field]) => !skip.includes(field)).flatMap(([, inner]) => textsIn(inner, skip));
}
