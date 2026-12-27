// The script player: fixed rules that fill in for missing AIs so a person can watch a world move.
// It is not an AI. Everything it does goes through the real engine and is recorded as via "script".
import { applyAction, applyRuling, collectTogether, previousTurns, requireRunning, rngFor, settleRound } from './engine.mjs';
import { AeonError } from './errors.mjs';
import { batchPackets } from './packet.mjs';
import { decisionsOf } from './seats.mjs';
import { ADMIN, SCRIPT, requireAeonActive } from './settings.mjs';
import { transact } from './tx.mjs';
import { openNextRound } from './worlds.mjs';
import { templateById } from '../templates/index.mjs';

export const AS_SCRIPT = { actor: SCRIPT, via: 'script', client: '示範代打', model: null };

const MAX_MOVES = 60;

function harborMove(view, rng) {
  const others = view.seats.filter((seat) => seat !== view.seat);
  const helped = view.notices.find((notice) => notice.kind === 'message' && notice.topic === 'help');
  if (helped && (!view.topics || view.topics.includes('offer'))) return { kind: 'message', to: helped.sender, topic: 'offer' };
  const mine = Object.entries(view.objects).find(([, object]) => object.owner === view.seat);
  const affordable = Math.min(3, Math.floor(view.account.balance / view.price));
  const moves = [
    { kind: 'board', topic: rng.pick(view.topics ?? ['offer', 'ready', 'meeting']) },
    { kind: 'schedule', after: 1 + rng.int(3) },
    mine ? { kind: 'object', key: mine[0], version: mine[1].version, value: rng.pick(['open', 'busy', 'done']) } : { kind: 'pass' },
    others.length ? { kind: 'message', to: rng.pick(others), topic: rng.pick(view.topics ?? ['help', 'thanks']) } : { kind: 'pass' },
    view.objects.pier ? { kind: 'pass' } : { kind: 'object', key: 'pier', version: 0, value: 'open' },
  ];
  return affordable && rng.int(10) < 6 ? { kind: 'buy', quantity: 1 + rng.int(affordable) } : rng.pick(moves);
}

const CATEGORY_WORDS = [['cloud', /雲端|運算|cloud|compute/i], ['travel', /機票|航班|旅|flight|travel/i]];

function procurementMove(view, rng, history) {
  const last = history.at(-1);
  const category = CATEGORY_WORDS.find(([, pattern]) => pattern.test(view.goal))?.[0] ?? 'shop';
  if (!last) return view.custom_catalog ? { kind: 'catalog' } : { kind: 'catalog', category };
  const { observation } = last;
  if (last.action.kind === 'catalog') {
    const available = view.custom_catalog ? observation.offers.filter((offer) => offer.stock > 0) : [...observation.offers];
    const [cheapest] = available.sort((left, right) => left.total - right.total);
    if (!cheapest) return { kind: 'finish', note: '沒有可買的庫存，沒有下單。' };
    return { kind: 'quote', offer_id: cheapest.id, quantity: 1 };
  }
  if (last.action.kind === 'quote' && observation.ok && observation.total <= view.remaining_budget) {
    return { kind: 'commit', quote_id: observation.quote_id, idempotency_key: 'script-1', confirm: true };
  }
  const bought = last.action.kind === 'commit' && observation.ok;
  return { kind: 'finish', note: bought ? '已在預算內下單。' : '最便宜的報價超過預算，沒有下單。' };
}

const DEEDS = ['先觀察四周，看看有什麼可以用。', '走到門口，確認外面的狀況。', '把手邊的東西整理好，分給需要的人。', '找個安靜的角落，想想接下來怎麼做。', '試著修好壞掉的燈。'];
const LINES = ['大家先說說自己看到了什麼。', '我這邊沒問題，你們呢？', '我們輪流守著，別讓火熄了。', '先別急，把東西點清楚再說。'];

function freeformMove(view, rng) {
  if (rng.int(6) === 0) return { kind: 'pass' };
  return { kind: 'intent', do: rng.pick(DEEDS), ...(rng.int(3) ? { say: rng.pick(LINES) } : {}) };
}

function evaluationMove(view, rng) {
  const chosen = rng.pick(view.options);
  const action = { kind: 'choose', option: chosen.id, reason: '第 ' + view.round + ' 回合，示範代打從清單中隨機選一項。' };
  if (view.citation_required) action.citation = chosen.source ? chosen.id : rng.pick(view.options.filter((item) => item.source)).id;
  if (view.sharing) action.share = '示範代打這回合推薦這一項。';
  return action;
}

const MOVES = { harbor: harborMove, procurement: procurementMove, freeform: freeformMove, tool_choice: evaluationMove, geo_eval: evaluationMove };

function hostRuling({ round, intents, world_notes: before }) {
  const acted = intents.filter(({ intent }) => intent?.kind === 'intent');
  const lines = acted.map(({ name, intent }) => `${name}：${intent.do}`);
  const outcome = lines.length ? `大家各自行動，事情都照著進行。${lines.join(' ')}` : '這一回合很安靜，沒有人行動。';
  return {
    public: outcome.slice(0, 2000),
    private: Object.fromEntries(acted.slice(0, 1).map(({ seat }) => [seat, '你注意到地上有一張舊紙條，別人都沒發現。'])),
    notes: [before, `第 ${round} 回合：${acted.length} 人行動。`].filter(Boolean).join('\n').slice(-4000),
  };
}

async function playSeat(tx, world, task, scripted, batch) {
  const template = templateById(world.template);
  for (let count = 1; count <= MAX_MOVES; count++) {
    const history = task.result?.steps ?? [];
    const rng = rngFor(world.seed, `script:${world.round}:${task.seat}:${history.length}`);
    const action = scripted[task.seat] ?? MOVES[world.template](template.view(world.state, task.seat), rng, history);
    const outcome = await applyAction(tx, { world, task, action, who: AS_SCRIPT, batch, more: true });
    if (outcome instanceof AeonError) throw outcome;
    if (outcome.done) return count;
  }
  throw new Error('script exceeded episode length');
}

// Apply the open turns together. A concurrent claim invalidates the staged write
// and the retry leaves that seat to its actual holder.
async function playTurns(tx, id, round, scripted) {
  const world = await tx.world(id);
  if (world.round !== round || world.round_status !== 'collecting') return 0;
  await requireAeonActive(tx);
  requireRunning(world);
  const open = await tx.store.list('tasks', { where: { world_id: id, kind: 'turn', round, status: 'open' } });
  if (!open.length) return 0;
  const template = templateById(world.template);
  const batch = await batchPackets(tx, world, open);
  batch.prior = await previousTurns(tx.store, world);
  batch.decisions = {};
  let played = 0;
  for (const task of open) played += await playSeat(tx, world, task, scripted, batch);
  if (template.meta.mode !== 'episode') await collectTogether(tx, world, { decisions: batch.decisions, answered: open.map((task) => task.id) });
  return played;
}

async function finishRound(tx, id, round) {
  const world = await tx.world(id);
  if (world.round !== round || world.status !== 'running') return 0;
  await requireAeonActive(tx);
  if (world.round_status === 'hosting') {
    const task = await tx.store.get('tasks', { world_id: id, kind: 'host', round, status: 'open' });
    if (!task) return 0;
    const template = templateById(world.template);
    const ruling = hostRuling(template.hostView(world.state, await decisionsOf(tx.store, world)));
    const outcome = await applyRuling(tx, { world, task, ruling, who: AS_SCRIPT });
    if (outcome instanceof AeonError) throw outcome;
    return 1;
  }
  if (world.round_status === 'ready') {
    await settleRound(tx, world, { decisions: await decisionsOf(tx.store, world), actor: ADMIN });
  }
  return 0;
}

// Plays only the open tasks of the one round in which the admin asked for help.
export async function playRound(ctx, id, { scripted = {} } = {}) {
  const round = await transact(ctx, async (tx) => {
    const world = await tx.world(id);
    if (world.status === 'running' && world.round_status === 'idle') await openNextRound(tx, world);
    else {
      await requireAeonActive(tx);
      requireRunning(world);
    }
    tx.event(id, { round: world.round, kind: 'script_called', actor: ADMIN });
    return world.round;
  });
  const turns = await transact(ctx, (tx) => playTurns(tx, id, round, scripted));
  const host = await transact(ctx, (tx) => finishRound(tx, id, round));
  const waiting = await ctx.store.count('tasks', { world_id: id, round, status: 'claimed' });
  return { world_id: id, round, played: turns + host, still_waiting: waiting };
}
