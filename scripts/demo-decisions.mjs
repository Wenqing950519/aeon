// Deterministic test and preview inputs. Never run as the dashboard's daily life service.
const identity = { client: '示範代打', model: '街區選擇規則 4' };
const ref = ({ resident_id, run_id, revision, generation }) => ({ resident_id, run_id, base_revision: revision, generation });
const readIds = (packet) => new Set(packet.evidence.map((item) => item.source?.split('/').at(-1)));

function terms(text) {
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(words.flatMap((word) => Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))));
}

function matches(text, known) {
  let count = 0;
  for (const word of terms(text)) if (known.has(word)) count++;
  return Math.min(3, count);
}

// Compare visible titles only. Even a strong tendency has less weight than an unseen lead.
// A bounded random component allows discovery outside established interests.
function candidates(packet, independent) {
  const free = packet.remaining === 1 ? 'last' : 'normal';
  const pref = packet.preferences.find((p) => p.context === free);
  const tilt = pref && pref.support + pref.counter >= 2 ? Math.abs(pref.score - 0.5) * 1.8 : 0;
  const offered = packet.notices.flatMap((notice) => notice.available.map((id, i) => ({
    id, title: notice.titles[i], text: notice.text, bonus: i === 0 ? tilt : 0,
  })));
  if (independent) {
    const recent = readIds(packet);
    const fresh = offered.filter(({ id }) => !packet.read_counts?.[id] && !recent.has(id));
    if (fresh.length) return fresh.map((item) => ({ ...item, independent: true }));
  }
  const follow = packet.next_sources.map((item) => ({ ...item, follow: true, bonus: 0.85 }));
  const replies = packet.board.flatMap((post) => post.next_sources.map((item) => ({ ...item, reply: post.id, bonus: 1.15 + Math.min(0.45, (post.followed ?? 0) * 0.15) + (post.in_reply_to_you ? 0.45 : 0) })));
  // One draw per source. Several neighbours sharing it must not multiply its odds.
  const options = new Map();
  for (const lead of [...offered, ...follow, ...replies]) {
    const prior = options.get(lead.id);
    if (!prior || lead.bonus > prior.bonus) options.set(lead.id, { ...prior, ...lead });
  }
  return [...options.values()];
}

function rank(packet, random) {
  const { persona, core, memory } = packet.you;
  const known = terms([persona, core.role, core.values, ...memory.items.map(({ text }) => text)].join(' '));
  const interest = terms([packet.open_question, packet.growth?.goal?.text].join(' '));
  const recent = readIds(packet);
  // A minority of choices start from unseen notices. The other three quarters
  // may also follow earlier questions or neighbours. This is a client policy.
  return candidates(packet, random() < 0.25).map((item) => {
    const relevant = matches(item.title, known) + matches(item.text ?? '', known) * 0.4;
    const ongoing = matches(item.title, interest);
    const times = packet.read_counts?.[item.id] ?? 0;
    const novelty = recent.has(item.id) ? -6 : -Math.min(3, 1.8 * Math.log2(times + 1));
    const personal = packet.growth?.related?.includes(item.id) ? 0.65 : 0;
    const goal = packet.growth?.goal?.target === item.id ? 1.8 : 0;
    const value = personal + goal + item.bonus + relevant * 0.8 + ongoing * 0.65 + novelty + random() * 2.4;
    return { ...item, value, relevant, ongoing, times, personal, goal };
  }).sort((a, b) => b.value - a.value);
}

function reason(best) {
  if (best.goal) return '我之前想查這份資料，現在可以接著做。';
  if (best.personal && !best.reply) return '我曾多次探索這個主題，想多看一個例子。';
  if (best.independent) return '這份公告還沒讀過，想自己找一條新線索。';
  if (best.times) return '以前讀過，想再核對一次當時的細節。';
  if (best.reply) return '其他居民分享過相關資料，這條線索能接著查。';
  if (best.follow) return '上次讀到的資料提過這裡，想接著看。';
  if (best.ongoing) return '這個題目與上次留下的問題有關。';
  if (best.relevant) return '題目和已有的記憶或個人設定有關。';
  if (best.bonus) return '先沿用過去比較常選的查法。';
  return '最近還沒看過這條線索，想知道裡面寫了什麼。';
}

export function decide(packet, random = Math.random) {
  const best = rank(packet, random)[0];
  if (!best || best.value < 0) return { kind: 'rest', minutes: 60, intent: '休息一會兒。', reason: '最近的線索已經看過，等有新消息再回來。' };
  return {
    kind: 'read', source: best.id, ...(best.reply && { reply_to: best.reply }),
    intent: `「${best.title}」能讓我多知道什麼？`, reason: reason(best),
  };
}

// Only the reserved reading can supply a fact. A linked title is a place
// to look next, never evidence that its contents agree or disagree.
function inquiry({ text, title }, lead) {
  const missing = text.match(/(?:沒有註明|沒有標示|沒有登記|未提到|未提)([^。，]{1,22})/u);
  if (missing) return `「${title}」沒寫到${missing[1]}，還能去哪裡查？`;
  const request = text.match(/希望([^。，]{1,22})/u);
  if (request) return `「${title}」提到想${request[1]}，怎麼做才辦得到？`;
  const separate = text.match(/(?:^|[。，])([^。，]{1,12})另計/u);
  if (separate) return `「${title}」把${separate[1]}分開算，這部分的細節在哪裡？`;
  if (/雨天|大雨/.test(text)) return '如果下雨，原先的路線還走得通嗎？';
  if (/平日|週末/.test(text)) return '平日和週末的安排差在哪裡？';
  if (/押金|耗材|標價/.test(text)) return `「${title}」列的費用都算進去，還要另外付幾點？`;
  if (!lead) return `還有哪些資料可以補充「${title}」？`;
  if (/[0-9]+\s*(?:人|個|件|本|株|公尺|公里)/u.test(text)) return `「${lead.title}」裡有沒有另一筆數字能用來核對？`;
  return `「${lead.title}」裡還能找到哪些關於「${title}」的線索？`;
}

function reflect(packet, prepared) {
  if (!prepared.material || packet.pending) return {};
  const recent = readIds(packet);
  const lead = prepared.next_sources.find(({ id }) => !recent.has(id));
  const open_question = inquiry(prepared.material, lead);
  const shared = packet.board.some((post) => post.source.endsWith('/' + prepared.source));
  return { open_question, publish: packet.social && !shared && Boolean(lead) };
}

async function move(call, packet, random) {
  const pending = packet.pending;
  let active = packet;
  let receipt;
  try {
    if (pending && (!pending.can_resume || pending.kind === 'web')) return null;
    const action = pending ? { action_id: pending.action_id, resume: true } : { action_id: crypto.randomUUID(), ...decide(packet, random) };
    // A document can be retrieved again and a requested rest honoured. An unfinished
    // private reflection cannot be recovered by a rule-based client.
    const missing = pending?.kind === 'reflect';
    if (!missing) active = await call('prepare', { ...ref(packet), ...action });
    const result = missing ? { outcome: 'unknown' } : reflect(packet, active);
    const saved = await call('commit', { ...ref(active), action_id: action.action_id, result });
    active = saved;
    receipt = { ...saved, name: packet.you.name, question: result.open_question ?? packet.open_question };
    return receipt;
  } finally {
    if (!active.released) {
      try { await call('yield', ref(active)); }
      catch {
        // A failed release must not turn a confirmed result into an unconfirmed one.
        if (receipt) receipt.release_failed = true;
      }
    }
  }
}

// No timer or work on import. A visit is bounded even if a transport ignores max_steps.
export async function explore(send, options) {
  const { steps, resident, request = crypto.randomUUID(), random, onSaved, signal, between } = options;
  if (!Number.isInteger(steps) || steps < 1 || steps > 10000) throw new RangeError('請選擇 1 到 10000 步。');
  const call = (name, input) => send(name, { ...input, ...identity });
  const visit = { request_id: request, max_steps: steps, capabilities: ['offline'], ...(resident && { resident_id: resident }) };
  let saved = 0;
  while (saved < steps && !signal?.aborted) {
    if (saved) await between?.();
    if (signal?.aborted) break;
    const packet = await call('next', visit);
    if (packet.status !== 'ok') return { saved, status: packet.status };
    const receipt = await move(call, packet, random);
    if (!receipt) return { saved, status: 'unconfirmed' };
    saved++;
    await onSaved?.(receipt);
    if (receipt.release_failed) return { saved, status: 'release_failed' };
  }
  return { saved, status: signal?.aborted ? 'stopped' : 'complete' };
}
