// @doppel:begin block=review-state req=R43,R44 design=codegeist-phase-advisor/evidence/analysis
/**
 * Comments on a change request's lessons and questions, and each person's "relevant here?" answer on a lesson.
 * Kept per Jira issue in Forge storage (review-state.js, `talk:<issue>`), never in Jira or Confluence.
 *
 *   talk  { comments: [{ id, on: 'lesson'|'risk', lessonId?, riskIds?, by, at, text, stage?, verdict? }],
 *           verdicts: { <lessonId>: { <accountId>: { v: 'relevant'|'not', at } } } }
 *
 * A question's thread is its own comments (by the risk ids of its row, which stay the same from one analysis to the
 * next) plus its handled marks, shown as comments with a tag, so the whole discussion reads in one place.
 */

export const MAX_COMMENT = 2000;
// the oldest comments of a busy change request go first; 300 of 2,000 characters stay well within storage limits
export const MAX_COMMENTS = 300;
export const VERDICTS = ['relevant', 'not'];

const arr = (x) => (Array.isArray(x) ? x : []);
const byAt = (a, b) => (a.at ?? 0) - (b.at ?? 0);
const isObj = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** A stored value as a talk, whatever was there before. */
export function normTalk(talk) {
  return { comments: arr(talk?.comments).filter(isObj), verdicts: isObj(talk?.verdicts) ? talk.verdicts : {} };
}

/** The talk with one more comment. On a lesson, the comment carries its author's answer at that moment. */
export function addComment(talk, { on, lessonId = null, riskIds = [], by, at, text, stage = null }) {
  const t = normTalk(talk);
  const n = t.comments.filter((c) => c.at === at && c.by === by).length;
  const c = {
    id: `${at}-${String(by).slice(-12)}${n ? `-${n}` : ''}`, on, by, at, text: String(text).trim(),
    ...(on === 'lesson' ? { lessonId: String(lessonId) } : { riskIds: [...new Set(arr(riskIds).map(String))] }),
    ...(stage ? { stage } : {}),
  };
  const v = on === 'lesson' ? t.verdicts[c.lessonId]?.[by]?.v : null;
  if (v) c.verdict = v;
  return { talk: { ...t, comments: [...t.comments, c].slice(-MAX_COMMENTS) }, comment: c };
}

/** The talk with a person's answer on a lesson; `v` null takes the answer back. */
export function setVerdict(talk, { lessonId, by, at, v }) {
  const t = normTalk(talk);
  const id = String(lessonId);
  const cur = { ...(isObj(t.verdicts[id]) ? t.verdicts[id] : {}) };
  if (v) cur[by] = { v, at }; else delete cur[by];
  return { ...t, verdicts: { ...t.verdicts, [id]: cur } };
}

/** A lesson's comments (oldest first), how many found it relevant or not, and the viewer's own answer. */
export function lessonTalk(talk, lessonId, viewer = null) {
  const t = normTalk(talk);
  const id = String(lessonId);
  const votes = Object.values(isObj(t.verdicts[id]) ? t.verdicts[id] : {});
  return {
    comments: t.comments.filter((c) => c.on === 'lesson' && c.lessonId === id).sort(byAt),
    relevant: votes.filter((x) => x?.v === 'relevant').length,
    notRelevant: votes.filter((x) => x?.v === 'not').length,
    mine: viewer ? (t.verdicts[id]?.[viewer]?.v ?? null) : null,
  };
}

/** More people said "not relevant" than "relevant": the lesson goes to the end of the list, greyed. */
export const judgedNotRelevant = (lt) => (lt?.notRelevant ?? 0) > (lt?.relevant ?? 0);

const markComment = (m, stage) => (m && Number.isFinite(m.at) ? {
  id: `mark-${stage ?? 'build'}-${m.at}`, by: m.by ?? null, at: m.at, text: m.note ?? '',
  tag: m.skipped ? 'skipped' : 'handled', ...(stage ? { stage } : {}),
} : null);

/** A question row's thread: its comments and its handled marks (this stage and the one before), oldest first. */
export function rowTalk(talk, row) {
  const ids = new Set(arr(row?.riskIds).map(String));
  const own = normTalk(talk).comments.filter((c) => c.on === 'risk' && arr(c.riskIds).some((id) => ids.has(id)));
  const marks = [
    row?.earlier?.handled ? markComment(row.earlier.handled, row.earlier.stage ?? null) : null,
    row?.handled ? markComment(row.handled, row.handled.stage ?? null) : null,
  ].filter(Boolean);
  return { comments: [...own, ...marks].sort(byAt) };
}

/**
 * The panel with the talk on it: each lesson gets `talk` (and the ones judged not relevant move to the end, in their
 * order), each question row gets `talk`.
 */
export function withTalk(panel, talk, viewer = null) {
  if (!panel || typeof panel !== 'object') return panel;
  const out = { ...panel };
  if (Array.isArray(panel.concerns)) {
    const cs = panel.concerns.map((c) => ({ ...c, talk: lessonTalk(talk, c.id, viewer) }));
    out.concerns = [...cs.filter((c) => !judgedNotRelevant(c.talk)), ...cs.filter((c) => judgedNotRelevant(c.talk))];
  }
  if (Array.isArray(panel.rows)) out.rows = panel.rows.map((r) => ({ ...r, talk: rowTalk(talk, r) }));
  return out;
}

/** What the Rovo agent reads: one line per answer and comment, about the lesson or question it is on. */
export function talkLines(talk, { lessons = [], rows = [] } = {}) {
  const t = normTalk(talk);
  const lessonTitle = new Map(arr(lessons).map((l) => [String(l.id), l.title]));
  const lines = [];
  for (const [id, votes] of Object.entries(t.verdicts)) {
    const lt = lessonTalk(t, id);
    if (lt.relevant + lt.notRelevant === 0 || !isObj(votes)) continue;
    lines.push(`Lesson "${lessonTitle.get(id) ?? id}": ${lt.relevant} found it relevant, ${lt.notRelevant} not relevant.`);
  }
  for (const c of [...t.comments].sort(byAt)) {
    if (c.on === 'lesson') {
      lines.push(`Comment on lesson "${lessonTitle.get(c.lessonId) ?? c.lessonId}"${c.verdict ? ` (${c.verdict === 'not' ? 'not relevant' : 'relevant'})` : ''}: ${c.text}`);
    } else {
      const row = arr(rows).find((r) => arr(r.riskIds).some((id) => arr(c.riskIds).includes(String(id))));
      lines.push(`Comment on question "${row?.fullTitle ?? row?.title ?? arr(c.riskIds).join(', ')}": ${c.text}`);
    }
  }
  return lines;
}
// @doppel:end block=review-state
