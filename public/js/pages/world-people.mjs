// Who is in this world, what each one did this round, and how the answer arrived.
import { avatar, mark, notice, panel, rows } from '../components.mjs';
import { icon } from '../icons.mjs';
import { isEpisode } from '../rounds.mjs';
import { h, UNKNOWN } from '../ui.mjs';
import { PERSON_STATUS, VIA, WORLD_STATUS } from '../words.mjs';

const TEXT = {
  title: '這個世界的居民', host: '主持人', hostRound: (round) => `第 ${round} 回合已決定`,
  steps: (count) => `${count} 步`, noClient: '工具未知', noModel: '模型未知',
  sameKey: (round) => `第 ${round} 回合的主持人，和替居民做決定的是同一條連線。`,
};

// 「某某工具，模型未知」. What the AI says about itself, not checked by AEON.
function describeOrigin({ via, client, model }) {
  if (via !== 'ai') return VIA[via] ?? UNKNOWN;
  return `${client ?? TEXT.noClient}，${model ?? TEXT.noModel}`;
}

function latestAnswers({ events, world }) {
  const answers = new Map();
  for (const { kind, round, data } of events) {
    if ((kind === 'decision' && round === world.round) || kind === 'step') answers.set(data.resident_id, data);
  }
  return answers;
}

function origin(answer) {
  const text = answer && describeOrigin(answer);
  return h('span.origin.tiny.quiet.clip', { title: text }, text);
}

function personRow(resident, answer, world) {
  const hasStarted = resident.steps > 0;
  return h('a.seat', { href: `#/residents/${resident.resident_id}`, 'data-focus': `seat-${resident.resident_id}` },
    avatar(resident, { away: resident.resident_status !== 'active' }), h('span.clip', { title: [resident.name, resident.era].filter(Boolean).join(' · ') },
      resident.name, resident.era && h('small.soft', null, resident.era)),
    h('span.small', null, mark(world.status === 'draft' ? WORLD_STATUS.draft : PERSON_STATUS[resident.round_status])),
    h('span.row', null, isEpisode(world) && hasStarted && h('span.tiny.num', null, TEXT.steps(resident.steps)), origin(answer)));
}

const hostRow = (ruling) => h('span.seat', null, h('span.entity', null, icon('host')), h('span', null, TEXT.host), h('span.small.soft', null, TEXT.hostRound(ruling.round)), origin(ruling));

export function peoplePanel(data) {
  const { world, people, rulings } = data;
  const answers = latestAnswers(data);
  const ruling = rulings.at(-1);
  const list = people.map((resident) => h('li', null, personRow(resident, world.round > 0 ? answers.get(resident.resident_id) : null, world)));
  return panel({
    title: TEXT.title, scroll: true,
    body: [rows([...list, ruling && h('li', null, hostRow(ruling))].filter(Boolean), { tight: true }), ruling?.same_key_as_residents && notice({ text: TEXT.sameKey(ruling.round) })],
  });
}
