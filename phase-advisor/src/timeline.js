// @doppel:begin block=timeline req=R43,R44,R45 design=codegeist-phase-advisor/evidence/analysis
import { createHash } from 'node:crypto';

/**
 * The timeline of a change request: what happened to the ticket (description, labels, attachments, comments,
 * status, the architecture version, the linked code, answers given) and what each change did to the questions.
 * Each analysis compares the ticket with what the timeline last saw; a difference becomes one event.
 *
 * Stored per issue as { facts, rows, events }:
 *   facts   what the ticket looked like at the last analysis (hashes, names and ids only, no text)
 *   rows    the questions then: { rule, title, riskIds, state, note }
 *   events  newest last, at most MAX_EVENTS: { at, causes: [{ cause, ... }], effects: [{ kind, rule, title, riskIds, note? }] }
 */
export const MAX_EVENTS = 40;
export const MAX_TITLE = 300;

const hash = (s) => createHash('sha256').update(String(s ?? '')).digest('hex').slice(0, 16);
const list = (v) => (Array.isArray(v) ? v : []);
const sorted = (xs) => [...new Set(list(xs).filter((x) => typeof x === 'string'))].sort();
const short = (s) => { const t = String(s ?? ''); return t.length > MAX_TITLE ? `${t.slice(0, MAX_TITLE - 1)}…` : t; };

/** What the timeline compares, from the change request as read and the architecture page used. */
export function ticketFacts(cr, { version = null, stage = null, stageReason = null, code = null } = {}) {
  return {
    summary: hash(cr?.summary),
    description: hash(cr?.description),
    labels: sorted(cr?.labels),
    attachments: [
      ...list(cr?.attachmentsRead).map((a) => ({ id: String(a.id ?? a.filename), filename: String(a.filename ?? '') })),
      ...list(cr?.notRead).filter((a) => a?.filename).map((a) => ({ id: String(a.id ?? a.filename), filename: String(a.filename) })),
    ].filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i),
    comments: sorted(list(cr?.comments).map((c) => String(c))),
    statusName: String(cr?.statusName ?? ''),
    stage,
    ...(stageReason ? { stageReason } : {}),
    version: Number.isFinite(version) ? version : null,
    code: code ? { pullRequests: code.pullRequests ?? 0, prState: code.prState ?? null, commits: code.commits ?? 0 } : null,
  };
}

/** What changed between two sets of facts, as causes. */
export function compareFacts(before, now) {
  if (!before) return [{ cause: 'first' }];
  const causes = [];
  if (before.version !== now.version && now.version != null) causes.push({ cause: 'architecture', from: before.version, to: now.version });
  const added = now.labels.filter((l) => !before.labels.includes(l));
  const removed = before.labels.filter((l) => !now.labels.includes(l));
  if (added.length || removed.length) causes.push({ cause: 'label', added, removed });
  if (before.summary !== now.summary) causes.push({ cause: 'summary' });
  if (before.description !== now.description) causes.push({ cause: 'description' });
  const ids = (xs) => list(xs).map((a) => a.id);
  const newFiles = now.attachments.filter((a) => !ids(before.attachments).includes(a.id)).map((a) => a.filename);
  const goneFiles = list(before.attachments).filter((a) => !ids(now.attachments).includes(a.id)).map((a) => a.filename);
  if (newFiles.length || goneFiles.length) causes.push({ cause: 'attachment', added: newFiles, removed: goneFiles });
  const newComments = now.comments.filter((c) => !list(before.comments).includes(c)).length;
  if (newComments) causes.push({ cause: 'comment', added: newComments });
  if (before.statusName !== now.statusName && now.statusName) causes.push({ cause: 'status', from: before.statusName || null, to: now.statusName });
  // @doppel:req R43 -- a person moved the stage (or a reopen brought it back): a line of its own, not part of a status move
  if (before.stage && now.stage && before.stage !== now.stage) causes.push({ cause: 'stage', to: now.stage, ...(now.stageReason ? { reason: now.stageReason } : {}) });
  const b = before.code ?? { pullRequests: 0, prState: null, commits: 0 };
  const c = now.code;
  if (c && (c.pullRequests !== b.pullRequests || c.prState !== b.prState)) causes.push({ cause: 'code', pullRequests: c.pullRequests, from: b.prState, to: c.prState });
  else if (c && c.commits > b.commits) causes.push({ cause: 'code', commits: c.commits - b.commits });
  return causes;
}

/** The questions as the timeline keeps them: rule, plain title, risk ids, state and the answer note. */
export function rowSummaries(rows, titleOf = (r) => r.fullTitle ?? r.title) {
  return list(rows).filter((r) => !r.suggestion).map((r) => ({
    rule: r.rule ?? null,
    title: short(titleOf(r)),
    riskIds: sorted(r.riskIds),
    state: r.state ?? 'open',
    ...(r.handled?.note ? { note: short(r.handled.note) } : {}),
  }));
}

const overlap = (a, b) => a.some((x) => b.includes(x));

/**
 * What the change did to the questions: a row whose risks are all new is new, one whose risks are all gone is gone,
 * one that kept some risks and gained or lost others, or that reads differently in the same phase, changed.
 * A new phase rewords every question: only rows that come or go count then.
 */
export function compareRows(before, now, { samePhase = true } = {}) {
  const effects = [];
  const oldIds = new Set(list(before).flatMap((r) => r.riskIds));
  const newIds = new Set(list(now).flatMap((r) => r.riskIds));
  for (const r of list(now)) {
    if (r.state === 'closed') continue;
    const kept = r.riskIds.filter((id) => oldIds.has(id));
    const was = list(before).find((p) => overlap(p.riskIds, r.riskIds));
    if (kept.length === 0) effects.push({ kind: 'new', rule: r.rule, title: r.title, riskIds: r.riskIds });
    else if (kept.length < r.riskIds.length || (was && was.riskIds.some((id) => !newIds.has(id)))) {
      effects.push({ kind: 'changed', rule: r.rule, title: r.title, riskIds: r.riskIds, ...(was && was.title !== r.title ? { was: was.title } : {}) });
    } else if (samePhase && was && was.title !== r.title) {
      effects.push({ kind: 'changed', rule: r.rule, title: r.title, riskIds: r.riskIds, was: was.title });
    }
  }
  for (const p of list(before)) {
    if (p.state === 'closed') continue;
    if (p.riskIds.length && p.riskIds.every((id) => !newIds.has(id))) {
      effects.push({ kind: 'gone', rule: p.rule, title: p.title, riskIds: p.riskIds, ...(p.note ? { note: p.note } : {}) });
    }
  }
  return effects;
}

/**
 * The timeline after one analysis: an event when the ticket or its questions changed. Returns { timeline, event }
 * (event null when nothing changed). A done ticket records the move, not the questions: they are frozen.
 */
export function advanceTimeline(stored, { facts, rows, at }) {
  const before = stored && typeof stored === 'object' ? stored : null;
  const causes = compareFacts(before?.facts ?? null, facts);
  const samePhase = !before?.facts || before.facts.stage === facts.stage;
  const effects = before ? compareRows(before.rows, rows, { samePhase }) : [];
  const first = causes.some((c) => c.cause === 'first');
  const event = causes.length || effects.length
    ? { at, causes: causes.length ? causes : [{ cause: 'unknown' }], effects, ...(first ? { count: rows.filter((r) => r.state === 'open').length } : {}) }
    : null;
  const events = [...list(before?.events), ...(event ? [event] : [])].slice(-MAX_EVENTS);
  return { timeline: { facts, rows, events }, event };
}

/** An answer given in the panel, as an event of its own. */
export function answerEvent({ at, by = null, title = '', note = '', stage = null, skipped = false }) {
  return { at, causes: [{ cause: 'answer', by, title: short(title), note: short(note), stage, ...(skipped ? { skipped: true } : {}) }], effects: [] };
}

/** A person's answer to the AI's new-part suggestion, or a lesson added from the ticket, as an event of its own. */
export function noteEvent({ at, by = null, cause, ...rest }) {
  return { at, causes: [{ cause, by, ...rest }], effects: [] };
}

/** The timeline with one more event (an answer), the oldest dropped past MAX_EVENTS. */
export function withEvent(stored, event) {
  const t = stored && typeof stored === 'object' ? stored : { facts: null, rows: [], events: [] };
  return { ...t, events: [...list(t.events), event].slice(-MAX_EVENTS) };
}

// the cause an effect is put down to when one event has several: the most likely first
const CAUSE_ORDER = ['architecture', 'label', 'description', 'summary', 'attachment', 'stage', 'status', 'code', 'comment', 'answer', 'reopen', 'remark', 'relevance', 'newpart', 'lesson', 'first', 'unknown'];
const NEW_PART_WORDS = { yes: 'New part confirmed', no: 'New part suggestion rejected', clear: 'New part cleared' };
const SILENT = new Set(['newpart', 'lesson', 'relevance', 'reopen']);
const RELEVANCE_WORDS = { relevant: 'Lesson found relevant', not: 'Lesson found not relevant', clear: 'Relevance answer taken back' };
export const mainCause = (causes) => [...list(causes)].sort((a, b) => CAUSE_ORDER.indexOf(a.cause) - CAUSE_ORDER.indexOf(b.cause))[0]?.cause ?? 'unknown';

/** The log flat, newest first: one entry per question that came, went or changed, and one per change that touched none. */
export function flatChanges(events) {
  const out = [];
  for (const e of [...list(events)].reverse()) {
    const cause = mainCause(e.causes);
    if (e.effects?.length) for (const x of e.effects) out.push({ at: e.at, kind: x.kind, cause, rule: x.rule, title: x.title, ...(x.note ? { note: x.note } : {}) });
    else out.push({ at: e.at, kind: 'note', cause });
  }
  return out;
}

const STAGE_NAME = { build: 'Design & code', verify: 'Verify' };
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** "Verify started", "Back to Design & code", or "Reopened: back to Design & code". */
export const stageLine = (c) => (c.to === 'verify' ? 'Verify started'
  : c.reason === 'reopened' ? `Reopened: back to ${STAGE_NAME.build}` : `Back to ${STAGE_NAME.build}`);
const joinNames = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** One line per cause, for people: "Label Ride service added". `nameOf` turns a label into a part's name. */
export function causeLines(causes, { nameOf = (l) => l } = {}) {
  const lines = [];
  for (const c of list(causes)) {
    if (c.cause === 'first') lines.push('First analysis');
    else if (c.cause === 'architecture') lines.push(`Architecture v${c.from ?? '?'} → v${c.to}`);
    else if (c.cause === 'label') {
      for (const l of c.added) lines.push(`Label ${nameOf(l)} added`);
      for (const l of c.removed) lines.push(`Label ${nameOf(l)} removed`);
    } else if (c.cause === 'summary') lines.push('Summary edited');
    else if (c.cause === 'description') lines.push('Description edited');
    else if (c.cause === 'attachment') {
      for (const f of c.added) lines.push(`Attachment ${f} added`);
      for (const f of c.removed) lines.push(`Attachment ${f} removed`);
    } else if (c.cause === 'comment') lines.push(c.added === 1 ? 'Comment added' : `${c.added} comments added`);
    else if (c.cause === 'status') lines.push(`Moved to ${c.to}`);
    else if (c.cause === 'stage') lines.push(stageLine(c));
    else if (c.cause === 'code') {
      lines.push(c.commits ? `${plural(c.commits, 'new commit')}` : `${plural(c.pullRequests, 'pull request')}${c.to ? `, ${String(c.to).toLowerCase()}` : ''}`);
    } else if (c.cause === 'answer') lines.push(`${c.skipped ? 'Skipped' : 'Answered'}: ${c.title}`);
    else if (c.cause === 'newpart') lines.push(`${NEW_PART_WORDS[c.choice] ?? 'New part'}: ${c.name}`);
    else if (c.cause === 'lesson') lines.push(`Lesson added: ${c.title}`);
    else if (c.cause === 'remark') lines.push(`Comment on ${c.on === 'lesson' ? 'lesson' : 'question'}: ${c.title}`);
    else if (c.cause === 'relevance') lines.push(`${RELEVANCE_WORDS[c.choice] ?? 'Relevance'}: ${c.title}`);
    else if (c.cause === 'reopen') lines.push(`Reopened: ${c.title}`);
    else lines.push('Changed');
  }
  return lines;
}

/** What an event did, for people: "New: …", "Gone: …", or that no question changed. */
export function effectLines(event, { max = 4 } = {}) {
  const fx = list(event?.effects);
  if (event?.causes?.some((c) => c.cause === 'answer')) {
    const c = event.causes.find((x) => x.cause === 'answer');
    return c.note ? [`“${c.note}”`] : [];
  }
  const remark = event?.causes?.find((c) => c.cause === 'remark');
  if (remark) return remark.text ? [`“${remark.text}”`] : [];
  if (event?.causes?.some((c) => SILENT.has(c.cause))) return [];
  if (event?.count != null) return [`${plural(event.count, 'open question')}`];
  if (!fx.length) {
    const moved = event?.causes?.find((c) => c.cause === 'stage');
    return [moved ? `The questions are now for ${STAGE_NAME[moved.to] ?? moved.to}.` : 'No question changed.'];
  }
  const word = { new: 'New', gone: 'Gone', changed: 'Changed' };
  const lines = fx.slice(0, max).map((x) => `${word[x.kind] ?? x.kind}: ${x.title}${x.kind === 'gone' && x.note ? ` (answered: “${x.note}”)` : ''}`);
  if (fx.length > max) lines.push(`and ${fx.length - max} more`);
  return lines;
}

/** Names the parts in block labels: "block:ride-service" -> "Ride service". */
export function labelNamer(names) {
  return (label) => {
    const m = /^block:(.+)$/.exec(label);
    return m ? (names.get(m[1]) ?? m[1]) : label;
  };
}

/**
 * The timeline as the panel shows it, newest first: per event the time, what happened and what it did; `seen`
 * (the viewer's last visit) marks the events after it as fresh. Rows get the latest change that touched them.
 */
export function timelineView(events, { nameOf, seen = null } = {}) {
  return [...list(events)].reverse().map((e) => ({
    at: e.at,
    what: causeLines(e.causes, { nameOf }),
    effects: effectLines(e),
    cause: mainCause(e.causes),
    fresh: seen != null && e.at > seen,
  }));
}

/** The latest change that touched a row (by its risks): { at, what, kind }, or null. */
export function changeOfRow(row, events, { nameOf } = {}) {
  const ids = list(row?.riskIds);
  for (const e of [...list(events)].reverse()) {
    const fx = list(e.effects).find((x) => x.kind !== 'gone' && overlap(x.riskIds ?? [], ids));
    if (fx) return { at: e.at, kind: fx.kind, what: causeLines(e.causes, { nameOf }).join(' · ') || 'Changed' };
  }
  return null;
}

// @doppel:end block=timeline
