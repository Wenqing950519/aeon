// Both live commits and backup replay use the same transition. Neither reads a clock,
// the current profile or a mutable memory when reconstructing an older result.
import { hashOf } from './canonical.mjs';
import { material, titleOf, updatePreferences } from './district.mjs';
import { evolve, grows } from './growth.mjs';
import { isoTime } from './tx.mjs';

// A later review may add a note or a rewritten sentence, never change the proposal.
export const proposalHash = ({ id, resident_id, text, kind, importance, source, proposed_by, flags, created_at }) =>
  hashOf({ id, resident_id, text, kind, importance, source, proposed_by, flags, created_at });

export function emptyHistory() {
  return {
    revision: 0, completed: 0, pending_id: null, wake_at: null, open_question: '', web_question: '',
    next_options: [], preferences: [], last: null, last_active_at: null,
  };
}

export function afterCommit(life, row, result, evidence, at) {
  const { kind, source, intent, reason, minutes } = row.decision;
  const success = result.outcome === 'ok';
  const sleep = success && kind === 'rest';
  const revision = life.revision + 1;
  const changes = {
    revision, pending_id: null, last_active_at: at, completed: life.completed + Number(success),
    last: { kind, intent, reason, title: titleOf(source), source: result.source, observed: result.observed,
      outcome: result.outcome, verification: result.verification, client: result.environment.client, model: result.environment.model,
      ...(grows(result) && { growth: evolve(life, row, result) }),
      action_id: row.action_id, at, evidence, published: Boolean(result.published) },
    preferences: updatePreferences(life.preferences, evidence, revision),
    open_question: result.open_question ?? life.open_question, web_question: result.web_question ?? life.web_question,
    next_options: success && kind === 'read' ? material(source).links : life.next_options,
    wake_at: sleep ? isoTime(Date.parse(at) + minutes * 60000) : null,
  };
  if (!success && kind === 'web' && !life.web_question) changes.web_question = intent;
  return changes;
}
