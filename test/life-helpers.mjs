import assert from 'node:assert/strict';
import { openBase } from './helpers.mjs';

const lifePath = (id) => `/api/residents/${id}/life`;
export const identify = ({ resident_id, run_id, generation, revision }) => ({ resident_id, run_id, generation, base_revision: revision });

export async function successful(call) {
  const { status, body } = await call;
  assert.equal(status, 200, JSON.stringify(body.error));
  return body;
}

export function connection(base, secret, client, options = {}) {
  const call = (operation, body) => base.agent(secret, `life_${operation}`, { client, model: client + '-model', ...body });
  const next = (input) => call('next', { request_id: client, max_steps: 20, ...options, ...input });
  const prepare = (packet, action_id, source, extra) => call('prepare', {
    ...identify(packet), action_id, kind: 'read', intent: '這件事還有什麼線索？', reason: '我想先核對細節。', source, ...extra,
  });
  const commit = (prepared, result = {}, extra) => call('commit', { ...identify(prepared), action_id: prepared.action_id, result, ...extra });
  const yieldLife = (packet) => call('yield', identify(packet));
  const read = async (packet, action, source, result, extra) => successful(commit(await successful(prepare(packet, action, source, extra)), result));
  return { call, next, prepare, commit, yieldLife, read };
}

export async function firstMorning(t, { steps = 20, resident = {}, settings = {} } = {}) {
  const base = openBase(t);
  const { resident: { id } } = await base.must('POST', '/api/residents', { name: '澄', ...resident });
  const configure = (input) => base.must('POST', '/api/life', { residents: [id], ...input });
  await configure({ enabled: true, grant: steps, ...settings });
  const key = (client, type = 'life', options = {}) => base.key({ type, resident_id: id }, client)
    .then((secret) => connection(base, secret, client, { resident_id: id, ...options }));
  const detail = (query = '') => base.must('GET', lifePath(id) + query);
  return { base, id, key, configure, detail };
}
