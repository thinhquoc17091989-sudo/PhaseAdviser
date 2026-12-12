import { pageHistoryPath } from './model-reader.js';

// @doppel:begin block=analysis-history req=R44,R45 design=codegeist-phase-advisor/evidence/analysis

/*
 * Pure code over the stored analysis and the new risks. No reads, no writes.
 *   decideHistory(...)   frozen for a done issue, else the update notice and the risk marks
 *   compareRisks(...)    partitions risk ids into new, unchanged and no longer applies
 *   buildRecord(...)     the analysis record to store
 */

export const DONE = 'done';
export const MARK_NEW = 'new';
export const MARK_GONE = 'no longer applies';
export const MARK_UNCHANGED = 'unchanged';

const ids = (risks) => (Array.isArray(risks) ? risks : []).map((r) => r?.id).filter((id) => typeof id === 'string');
const shortCommit = (commit) => String(commit).slice(0, 7);
const httpsUrl = (u) => (typeof u === 'string' && /^https:\/\//i.test(u) ? u : null);

// @doppel:req R45 -- the commit link is the model's own optional link field on its approval, https only
/** The link to the approved commit when the model gives one, else null. */
export function commitLinkOf(model) {
  const a = model?.approved ?? (Array.isArray(model?.views) ? model.views.find((v) => v?.approved && typeof v.approved === 'object')?.approved : null);
  if (!a || typeof a !== 'object') return null;
  return httpsUrl(a.commitUrl) ?? httpsUrl(a.commitLink) ?? httpsUrl(a.url);
}

// @doppel:req R45 -- risks are compared by stable id: new, no longer applies (kept from the stored record) or unchanged
/**
 * Partitions risk ids. `marks` maps each id of the new risks to new or unchanged;
 * `gone` holds the stored risks whose id is not in the new analysis.
 */
export function compareRisks(storedRisks, newRisks) {
  const stored = new Set(ids(storedRisks));
  const marks = new Map();
  for (const id of ids(newRisks)) marks.set(id, stored.has(id) ? MARK_UNCHANGED : MARK_NEW);
  const gone = [];
  const seen = new Set();
  for (const risk of Array.isArray(storedRisks) ? storedRisks : []) {
    if (typeof risk?.id !== 'string' || marks.has(risk.id) || seen.has(risk.id)) continue;
    seen.add(risk.id);
    gone.push(risk);
  }
  return { marks, gone };
}

// @doppel:req R45 -- a done issue shows the stored analysis and SVG unchanged, with "analysed against v<n>, commit <short>" and the links
/** The history facts of a frozen analysis. */
export function frozenHistory(stored) {
  const version = stored?.modelPageVersion ?? stored?.model?.version ?? null;
  const commit = stored?.approved?.commit ?? null;
  const parts = [`analysed against v${version ?? '?'}`];
  if (commit) parts.push(`commit ${shortCommit(commit)}`);
  const kept = Array.isArray(stored?.views) ? stored.views.filter((v) => v?.svg).length : 0;
  if (kept) parts.push(`${kept} diagram${kept === 1 ? '' : 's'} as they were`);
  return {
    frozen: true,
    line: parts.join(', '),
    notice: null,
    historyUrl: stored?.modelPageId != null ? pageHistoryPath(stored.modelPageId) : null,
    commitUrl: httpsUrl(stored?.commitUrl),
    marks: {},
    gone: [],
  };
}

// @doppel:req R45 -- a newer page version adds the update notice and marks every risk; the same version adds neither
/**
 * The history facts of a fresh analysis against the latest model.
 * stored: the previous stored analysis or null; current: { pageId, version }; risks: the new risks.
 */
export function updateHistory(stored, current, risks) {
  const base = { frozen: false, line: null, notice: null, historyUrl: pageHistoryPath(current.pageId), commitUrl: null, marks: {}, gone: [] };
  const old = stored?.modelPageVersion ?? stored?.model?.version;
  if (!stored || !Number.isFinite(old) || !Number.isFinite(current.version) || current.version <= old) return base;
  const { marks, gone } = compareRisks(stored.risks, risks);
  return {
    ...base,
    notice: `Architecture updated since last analysis (v${old} -> v${current.version})`,
    update: { from: old, to: current.version },
    marks: Object.fromEntries(marks),
    gone,
  };
}

/**
 * Decides what to show for an issue.
 * { statusCategory, stored, current?, risks? } -> history facts; `frozen` is true only for a done issue with a stored analysis.
 */
export function decideHistory({ statusCategory, stored, current, risks }) {
  if (String(statusCategory ?? '').toLowerCase() === DONE && stored) return frozenHistory(stored);
  return updateHistory(stored, current ?? {}, risks ?? []);
}

/** True when the issue must show its stored analysis and run no analysis. */
export const isFrozen = (statusCategory, stored) => String(statusCategory ?? '').toLowerCase() === DONE && Boolean(stored) && stored.status !== 'no-pages';

// @doppel:req R44 -- the record to store: page id, version, approval, analysis time, blocks, risks with stable ids, and the frozen SVG
/** The analysis record to store; the model page facts come from `current` ({ pageId, version, approved, model }). */
export function buildRecord(analysis, current) {
  const record = { ...analysis };
  record.modelPageId = current?.pageId ?? analysis.modelPageId;
  record.modelPageVersion = current?.version ?? analysis.modelPageVersion;
  record.approved = current?.approved ?? analysis.approved ?? null;
  record.blocks = Array.isArray(analysis.blocks) ? analysis.blocks : [];
  record.risks = Array.isArray(analysis.risks) ? analysis.risks : [];
  const commitUrl = commitLinkOf(current?.model);
  if (commitUrl) record.commitUrl = commitUrl;
  delete record.history;
  return record;
}

// @doppel:end block=analysis-history
