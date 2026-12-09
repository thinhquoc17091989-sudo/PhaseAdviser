import { createResultsStore } from './results-store.js';

// @doppel:begin block=report-writer req=R109,R111 design=phase-advisor-test-env/run-control
// Report writer: turns the run result, poll results and verify report into the Results_Report,
// as Markdown and JSON, and hands both to the results store. Contains keys and findings only.
//
// Units counted in the summary (passed, failed, skipped), in total and per style project:
//   - one per planted problem (its entry result),
//   - one per expected management style (panel report comparison),
//   - one object check per project, and one per expected graph relation.
// Fallback types in use and other limitations are listed as limitations, never as failures.

const keyProject = (key) => (typeof key === 'string' && key.includes('-') ? key.slice(0, key.indexOf('-')) : null);
const cell = (v) => String(v ?? '-').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|') || '-';

function link(key, siteUrl) {
  if (!key) return '-';
  const base = typeof siteUrl === 'string' ? siteUrl.replace(/\/+$/, '') : '';
  return base ? `[${key}](${base}/browse/${key})` : key;
}

function fallbackLines(fallbacks) {
  if (!fallbacks || typeof fallbacks !== 'object') return [];
  return Object.entries(fallbacks).map(([wanted, used]) => {
    const to = typeof used === 'string' ? used : used?.fallback ?? used?.type ?? used?.name ?? JSON.stringify(used);
    return `Fallback type in use: ${wanted} -> ${to}`;
  });
}

// @doppel:req R109 -- one entry per planted problem with linked key, expected and actual finding, style, phase, depth, result, reason
function problemEntry(p, { comparison, pollByKey, missingText, siteUrl }) {
  const checks = (comparison?.results ?? []).filter((r) => r.problemId === p.problemId);
  const finding = checks.find((r) => r.check === 'finding');
  const poll = p.issueKey ? pollByKey.get(p.issueKey) : undefined;
  const reasons = [];
  let failed = false;

  if (!p.issueKey) reasons.push('issue key unknown (not seeded)');
  if (poll && !poll.found) { failed = true; reasons.push(poll.reason ?? 'no output within timeout'); }
  if (p.issueKey && missingText.some((t) => t.includes(p.issueKey))) { failed = true; reasons.push('object missing on the site'); }
  for (const c of checks) {
    if (c.result === 'mismatch') { failed = true; reasons.push(`${c.check}: ${c.reason ?? 'mismatch'}`); }
  }
  const anyMatch = checks.some((c) => c.result === 'match');
  if (!failed && !anyMatch) {
    for (const c of checks) if (c.reason) reasons.push(`${c.check}: ${c.reason}`);
    if (checks.length === 0) reasons.push('no panel report comparison available');
  }
  if (p.limitation) reasons.push(`limitation: ${p.limitation}`);

  const result = failed ? 'failed' : anyMatch ? 'passed' : 'skipped';
  return {
    problemId: p.problemId,
    issueKey: p.issueKey ?? null,
    issueLink: link(p.issueKey, siteUrl),
    projectKey: p.projectKey ?? keyProject(p.issueKey),
    style: p.style,
    phase: p.phase,
    depth: p.depth,
    expectedFinding: p.finding,
    actualFinding: finding?.actual ?? null,
    result,
    reason: reasons.length ? reasons.join('; ') : null,
  };
}

function emptyCounts() { return { passed: 0, failed: 0, skipped: 0 }; }

// @doppel:req R109 -- summary counts passed, failed and skipped in total and per style project
export function summarize(units, styles = []) {
  const total = emptyCounts();
  const perProject = new Map();
  for (const s of styles) perProject.set(s.projectKey, { projectKey: s.projectKey, style: s.style, ...emptyCounts() });
  for (const u of units) {
    total[u.result] += 1;
    const key = u.projectKey ?? 'unassigned';
    if (!perProject.has(key)) perProject.set(key, { projectKey: key, style: u.style ?? null, ...emptyCounts() });
    perProject.get(key)[u.result] += 1;
  }
  return { total, perProject: [...perProject.values()] };
}

/**
 * Build the Results_Report value.
 * @param {object} run
 * @param {string} run.runId
 * @param {string} [run.siteUrl]
 * @param {number} [run.exitStatus]           from the orchestrator or verify runner
 * @param {object} [run.verify]               { report, pollResults, passed, exitStatus } from verify-runner
 * @param {string[]} [run.limitations]        extra limitations (preflight, back-dating)
 * @param {object} [run.fallbacks]            fallback types in use
 * @param {string} [run.startedAt] @param {string} [run.finishedAt]
 * @param {string[]} [run.notes]
 */
export function buildReport(run = {}) {
  const verify = run.verify ?? {};
  const rep = verify.report ?? {};
  const expected = rep.expected ?? { styles: [], problems: [] };
  const comparison = rep.comparison;
  const objects = rep.objects;
  const graph = rep.graph;
  const pollByKey = new Map((verify.pollResults ?? []).map((r) => [r.issueKey, r]));
  const missingText = (objects?.names ?? []).map(String);
  const siteUrl = run.siteUrl;

  const problems = (expected.problems ?? []).map((p) => problemEntry(p, { comparison, pollByKey, missingText, siteUrl }));
  const units = problems.map((p) => ({ projectKey: p.projectKey, style: p.style, result: p.result }));

  for (const c of (comparison?.results ?? []).filter((r) => r.check === 'style')) {
    units.push({ projectKey: c.projectKey, style: c.style, result: c.result === 'match' ? 'passed' : c.result === 'mismatch' ? 'failed' : 'skipped' });
  }
  const styles = expected.styles ?? [];
  for (const s of styles) {
    const bad = missingText.some((t) => t.includes(s.projectKey)) || (objects?.missing ?? []).some((m) => JSON.stringify(m).includes(s.projectKey));
    units.push({ projectKey: s.projectKey, style: s.style, result: bad ? 'failed' : objects ? 'passed' : 'skipped' });
  }
  if (objects && !objects.ok && !units.some((u) => u.result === 'failed' && missingText.length === 0)) {
    // A failure that names no project still counts, under "unassigned".
    const attributed = styles.some((s) => missingText.some((t) => t.includes(s.projectKey)));
    if (!attributed) units.push({ projectKey: null, style: null, result: 'failed' });
  }
  const styleByProject = new Map(styles.map((s) => [s.projectKey, s.style]));
  for (const r of graph?.results ?? []) {
    const projectKey = keyProject(r.fromKey);
    units.push({ projectKey, style: styleByProject.get(projectKey) ?? null, result: r.status === 'visible' ? 'passed' : r.status === 'not visible' ? 'failed' : 'skipped' });
  }
  if (graph?.skipped && (graph.results ?? []).length === 0) units.push({ projectKey: null, style: null, result: 'skipped' });

  // @doppel:req R111 -- fallback types and other limitations are listed as limitations
  const limitations = [...new Set([...(run.limitations ?? []), ...fallbackLines(run.fallbacks)])];

  const summary = summarize(units, styles);
  const exitStatus = run.exitStatus ?? verify.exitStatus ?? (summary.total.failed > 0 ? 1 : 0);
  return {
    runId: run.runId,
    siteUrl: siteUrl ?? null,
    startedAt: run.startedAt ?? null,
    finishedAt: run.finishedAt ?? null,
    exitStatus,
    passed: exitStatus === 0,
    summary,
    problems,
    failures: rep.failures ?? [],
    graph: graph ? { status: graph.status, skipped: Boolean(graph.skipped), results: graph.results ?? [] } : null,
    panelReport: comparison ? { status: comparison.status, source: comparison.source ?? null, message: comparison.message ?? null } : null,
    limitations,
    notes: [...(run.notes ?? []), ...(rep.notes ?? [])],
  };
}

const counts = (c) => `${c.passed} passed, ${c.failed} failed, ${c.skipped} skipped`;

export function renderMarkdown(report) {
  const out = [];
  out.push(`# Phase Advisor test environment: run ${report.runId}`, '');
  out.push(`Result: **${report.passed ? 'PASSED' : 'FAILED'}** (exit status ${report.exitStatus})`);
  if (report.siteUrl) out.push(`Site: ${report.siteUrl}`);
  if (report.startedAt || report.finishedAt) out.push(`Run: ${report.startedAt ?? '?'} to ${report.finishedAt ?? '?'}`);
  out.push('', '## Summary', '', `Total: ${counts(report.summary.total)}`, '');
  out.push('| Project | Style | Passed | Failed | Skipped |', '|---|---|---|---|---|');
  for (const p of report.summary.perProject) out.push(`| ${cell(p.projectKey)} | ${cell(p.style)} | ${p.passed} | ${p.failed} | ${p.skipped} |`);
  out.push('', '## Planted problems', '');
  if (report.problems.length === 0) out.push('No planted problems in the expected results.');
  else {
    out.push('| Issue | Expected finding | Actual finding | Style | Phase | Depth | Result | Reason |', '|---|---|---|---|---|---|---|---|');
    for (const p of report.problems) {
      out.push(`| ${p.issueLink} | ${cell(p.expectedFinding)} | ${cell(p.actualFinding)} | ${cell(p.style)} | ${cell(p.phase)} | ${cell(p.depth)} | ${p.result} | ${cell(p.reason)} |`);
    }
  }
  if (report.failures.length > 0) {
    out.push('', '## Failed checks', '');
    for (const f of report.failures) out.push(`- ${f.check}: ${f.detail}`);
  }
  out.push('', '## Limitations', '');
  if (report.limitations.length === 0) out.push('None.');
  else for (const l of report.limitations) out.push(`- ${l}`);
  if (report.notes.length > 0) {
    out.push('', '## Notes', '');
    for (const n of report.notes) out.push(`- ${n}`);
  }
  return `${out.join('\n')}\n`;
}

/**
 * @param {object} [options]
 * @param {{saveReport: Function}} [options.store]  results store; default writes under test-env/results
 */
export function createReportWriter(options = {}) {
  const store = options.store ?? createResultsStore({ resultsDir: options.resultsDir });

  // @doppel:req R109 -- write report.md and report.json for the run and update latest
  async function write(run) {
    const report = buildReport(run);
    const markdown = renderMarkdown(report);
    const paths = await store.saveReport(report.runId, { markdown, json: report });
    return { report, markdown, paths };
  }

  return { write };
}
// @doppel:end block=report-writer
