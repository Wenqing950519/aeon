// Connection recipes: what a person copies to connect an AI. Each recipe is
// { surface, group, title, summary, steps: [{ text, copy?, what? }], links?, note? }, where `copy` is the text
// behind a copy button, `what` the few words on the button that name it, and `links` ([{ label, href }]) lead to where
// a way without a connection starts. `surface` is a free string.
// `group` is "general" for the ways that fit any AI and "tool" for the guides to one product.
// The words are data, so that they can be corrected without touching code: kit/general.json and
// kit/clients.json hold one group each. In them,
//   needsPublic  the recipe is useless while AEON runs only on this computer
//   localNote    replaces note while AEON runs only on this computer
// What goes into a conversation holds the one-time code ({code}, {prompt}). The key itself ({key}) is only for the
// settings of a tool.
import CLIENTS from '../kit/clients.json' with { type: 'json' };
import GENERAL from '../kit/general.json' with { type: 'json' };
import { explorationBrief } from '../public/js/exploration-brief.mjs';
import { TELL, lifeBrief, taskBrief } from '../public/js/life-brief.mjs';

const WORK = {
  life: '陪居民過日子',
  life_web: '陪居民過日子，也讀你核准的公開網頁',
  all: '替居民做決定，也做你交辦的事',
  world: '替那個世界的居民做決定',
  resident: '替那一位居民做決定',
  host: '當自由世界的主持人',
  assignment: '做你交辦的事',
};

const LOOPBACK = /^(localhost|.+\.localhost|127(\.\d+){3}|\[::1\])$/;

const NOT_YET = {
  note: '紀元目前只在這台電腦上執行，雲端對話連不到。',
  steps: [{ text: '先把紀元放到公開網址，這個接法才用得上。' }],
};

const isLife = ({ type }) => ['life', 'life_web'].includes(type);

// steps: how many a life connection may take, or null when it has no limit of its own and the runner stays.
function costOf(scope, steps) {
  if (!isLife(scope)) return '一次最多做 20 件任務。用付費模型時，每件任務都會產生費用，建議先在指令最後加上 --once，只做一件試試看。';
  if (steps) return `這次最多走 ${steps} 步。用付費模型時，每一步都會產生費用，建議先在指令最後加上 --once，只走一步試試看。`;
  return '它會一直開著，居民有步數就替他選，沒有就等你再給。要停的時候按 Ctrl+C。用付費模型時，每一步都會產生費用，建議先把 --continuous 換成 --once，只走一步試試看。';
}

// What to paste: brief(code) for a tool that has no access yet, brief() for one that has.
function briefFor({ origin, local, scope, steps, visit, session }) {
  if (session) return (code) => explorationBrief(session, code, origin);
  if (!isLife(scope)) return (code) => taskBrief({ origin, code, local });
  return (code) => lifeBrief({ origin, code, local, resident: scope.resident_id, residents: scope.resident_ids, web: scope.type === 'life_web', steps, request: visit });
}

// The one line that runs a model for us, without the parts that name the model.
function runnerLine({ origin, code, scope, steps, session }) {
  if (session) return `python runner.py --url ${origin} --code ${code} --life --continuous --workers ${session.parallelism}${session.search ? ' --allow-search' : ''}`;
  const life = isLife(scope) ? ` --life ${steps ? `--max-steps ${steps}` : '--continuous'}${scope.resident_id ? ` --resident ${scope.resident_id}` : ''}` : '';
  return `python runner.py --url ${origin} --code ${code}${life}`;
}

const SECRET = /\{(?:key|code|prompt|runner)\}/;

// Without a key and a code this only describes the ways: a step whose text would hold one says `later` instead of `copy`.
export function buildRecipes({ origin, key, code, scope, clients = CLIENTS, limit: steps, visit, session }) {
  const { hostname: host } = new URL(origin);
  const local = LOOPBACK.test(host);
  const brief = briefFor({ origin, local, scope, steps, visit, session });
  const values = {
    origin, host, key, code, work: WORK[scope.type], prompt: brief(code), again: brief(), runner: runnerLine({ origin, code, scope, steps, session }),
    start: isLife(scope) ? brief() : `請用紀元的工具，把等著的任務一件一件做完，最後用白話告訴我：${TELL}`, cost: session
      ? `本場共用 ${steps} 步，重接不延長原期限。模型請求另計費，請確認執行環境的費用限制。`
      : costOf(scope, steps),
  };
  const fill = (text) => text.replace(/\{(\w+)\}/g, (match, name) => values[name] ?? match);
  const stepOf = ({ text, copy, what }) => {
    if (!copy) return { text: fill(text) };
    return !code && SECRET.test(copy) ? { text: fill(text), later: true } : { text: fill(text), copy: fill(copy), what };
  };
  const ways = [...GENERAL.map((recipe) => ({ ...recipe, group: 'general' })), ...clients.map((recipe) => ({ ...recipe, group: 'tool' }))];

  return ways.map(({ needsPublic, localNote, ...recipe }) => {
    const { surface, group, title, summary, steps: todo, links, note } = { ...recipe, ...(local && localNote ? { note: localNote } : {}), ...(local && needsPublic ? NOT_YET : {}) };
    return { surface, group, title, summary: fill(summary), steps: todo.map(stepOf), ...(links && { links }), ...(note ? { note: fill(note) } : {}) };
  });
}
