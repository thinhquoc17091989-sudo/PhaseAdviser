// @doppel:begin block=report-comparer req=R106 design=phase-advisor-test-env/verification
// Report comparer: reads the Phase Advisor panel report and compares findings, management style
// and depth with the expected results. The report comes from the `get-panel-report` action
// (an injected reader, used when config.reportSource is "action") or from a stored dry-run report.
// When no report can be read, the result is "unavailable" and points to the manual checklist.
//
// A report is a ConsolidatedReport of the codegeist-phase-advisor design:
//   { issueKey, phase, panelDepth, findings[], genericChecks[], style? | managementStyle? }
// A stored report is a map { "PAS-3": report }, an array of reports, or { reports: [...] }.
export const MANUAL_CHECKLIST = 'test-env/README.md (section "Manual checklist")';

const norm = (s) => String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const STOP = new Set(['the', 'a', 'an', 'in', 'to', 'of', 'and', 'with', 'no', 'is', 'from', 'has', 'for']);
const words = (s) => String(s ?? '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 1 && !STOP.has(w));

function styleOf(report) {
  const s = report?.style ?? report?.managementStyle;
  return typeof s === 'string' ? s : s?.style ?? null;
}

function depthOf(report) {
  return report?.panelDepth ?? report?.depth ?? null;
}

/** Index stored reports by issue key. */
export function indexReports(stored) {
  const list = Array.isArray(stored) ? stored
    : Array.isArray(stored?.reports) ? stored.reports
    : stored && typeof stored === 'object' ? Object.entries(stored).map(([k, v]) => ({ issueKey: k, ...v }))
    : [];
  const out = new Map();
  for (const r of list) if (r?.issueKey) out.set(r.issueKey, r);
  return out;
}

/** True when the report holds a finding that says what the planted problem says. */
export function reportHasFinding(report, expectedFinding) {
  const all = [...(report?.findings ?? []), ...(report?.genericChecks ?? [])];
  const want = words(expectedFinding);
  if (want.length === 0) return false;
  const exact = norm(expectedFinding);
  return all.some((f) => {
    const text = `${f.title ?? ''} ${f.recommendedAction ?? ''} ${f.concernKey ?? ''}`;
    if (norm(text).includes(exact)) return true;
    const have = new Set(words(text));
    return want.filter((w) => have.has(w)).length / want.length >= 0.6;
  });
}

function result(base, outcome, actual, reason) {
  return { ...base, result: outcome, actual: actual ?? null, ...(reason ? { reason } : {}) };
}

// @doppel:req R106 -- compare findings, style and depth of the panel report with the expected results
/**
 * @param {object} expected  expected-results value
 * @param {object} [opts]
 * @param {Function} [opts.reader]        async (issueKey) => report | null, the `get-panel-report` action
 * @param {object|Array} [opts.stored]    stored dry-run report(s)
 * @param {string} [opts.reportSource]    "action" (default) or "stored"
 */
export async function compareReports(expected, { reader, stored, reportSource = 'action' } = {}) {
  const storedIndex = indexReports(stored);
  const useAction = reportSource !== 'stored' && typeof reader === 'function';
  const cache = new Map();
  let source = null;

  async function load(issueKey) {
    if (cache.has(issueKey)) return cache.get(issueKey);
    let report = null;
    if (useAction) {
      try { report = (await reader(issueKey)) ?? null; } catch { report = null; }
      if (report) source = source ?? 'action';
    }
    if (!report && storedIndex.has(issueKey)) {
      report = storedIndex.get(issueKey);
      source = source ?? 'stored';
    }
    cache.set(issueKey, report);
    return report;
  }

  const results = [];
  const problems = expected?.problems ?? [];
  const styles = expected?.styles ?? [];

  for (const p of problems) {
    const base = { problemId: p.problemId, issueKey: p.issueKey ?? null, style: p.style };
    if (!p.issueKey) {
      for (const check of ['finding', 'depth']) results.push(result({ ...base, check }, 'skipped', null, 'issue key unknown'));
      continue;
    }
    const report = await load(p.issueKey);
    if (!report) {
      for (const check of ['finding', 'depth']) results.push(result({ ...base, check, expected: check === 'finding' ? p.finding : p.depth }, 'skipped', null, 'no panel report for this issue'));
      continue;
    }
    results.push(result({ ...base, check: 'finding', expected: p.finding },
      reportHasFinding(report, p.finding) ? 'match' : 'mismatch',
      [...(report.findings ?? [])].map((f) => f.title).join('; ') || 'no findings',
      reportHasFinding(report, p.finding) ? undefined : 'expected finding not in report'));
    const d = depthOf(report);
    results.push(result({ ...base, check: 'depth', expected: p.depth },
      d == null ? 'skipped' : norm(d) === norm(p.depth) ? 'match' : 'mismatch', d,
      d == null ? 'report carries no depth' : norm(d) === norm(p.depth) ? undefined : 'depth differs'));
  }

  for (const s of styles) {
    const base = { projectKey: s.projectKey, style: s.style, check: 'style', expected: s.expectedStyle };
    const keys = problems.filter((p) => p.projectKey === s.projectKey && p.issueKey).map((p) => p.issueKey);
    let actual = null;
    for (const k of keys) { actual = styleOf(await load(k)); if (actual) break; }
    if (!actual) { results.push(result(base, 'skipped', null, 'no report with a management style for this project')); continue; }
    results.push(result(base, norm(actual) === norm(s.expectedStyle) ? 'match' : 'mismatch', actual,
      norm(actual) === norm(s.expectedStyle) ? undefined : 'style differs'));
  }

  const read = results.some((r) => r.result !== 'skipped');
  if (!read) {
    return { status: 'unavailable', source: null, results, matched: 0, mismatched: 0, skipped: results.length,
      manualChecklist: MANUAL_CHECKLIST,
      message: `No panel report could be read. Follow the manual checklist in ${MANUAL_CHECKLIST}.` };
  }
  const count = (o) => results.filter((r) => r.result === o).length;
  return { status: 'compared', source, results, matched: count('match'), mismatched: count('mismatch'), skipped: count('skipped') };
}

/** Bind the reader and stored report once; the verify runner calls compare(expected). */
export function createReportComparer(options = {}) {
  return { compare: (expected) => compareReports(expected, options) };
}
// @doppel:end block=report-comparer
