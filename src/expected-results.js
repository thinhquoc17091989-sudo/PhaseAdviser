import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname } from 'node:path';
// @doppel:begin block=expected-results req=R102,R106,R111 design=phase-advisor-test-env/verification
// Expected-results file: the machine-readable checklist for verify. Shape:
//   { styles[], problems[], limitations[], crossDomainLinks[] }   (plus the fallbacks in use)
// Built from the planner's desired.expected, the issue keys in the ledger or seed result, and the
// limitations and fallback types found by preflight. Holds keys and findings only, no credential.
export const DEFAULT_EXPECTED_PATH = 'test-env/expected-results.json';

const clone = (v) => JSON.parse(JSON.stringify(v));

// A ledger entry or seed-result entry is either the key itself or an object holding it.
function keyOf(entry) {
  if (entry == null) return undefined;
  if (typeof entry === 'string') return entry;
  return entry.key ?? entry.issueKey ?? undefined;
}

// Look up the issue key of a ref in the seed result ({ issues: { ref: key } }), then in the ledger.
function resolveIssueKey(ref, { seedResult, ledger }) {
  const fromSeed = seedResult?.issues && Object.hasOwn(seedResult.issues, ref) ? keyOf(seedResult.issues[ref]) : undefined;
  return fromSeed ?? keyOf(ledger?.lookup?.('issues', ref));
}

// @doppel:req R102 -- one entry per planted problem with issue key, finding, phase and depth; one expected style per project
export function buildExpectedResults(desired, { ledger, seedResult, limitations = [], fallbacks } = {}) {
  const src = desired?.expected ?? { styles: [], problems: [], crossDomainLinks: [] };
  const ctx = { ledger, seedResult };

  const styles = src.styles.map((s) => ({
    style: s.style,
    projectKey: s.projectKey,
    expectedStyle: s.expectedStyle,
    expectedDepth: s.expectedDepth,
  }));

  const problems = src.problems.map((p) => {
    const entry = {
      problemId: p.problemId,
      style: p.style,
      projectKey: p.projectKey,
      issueRef: p.issueRef,
      issueKey: resolveIssueKey(p.issueRef, ctx) ?? null,
      finding: p.finding,
      phase: p.phase,
      depth: p.depth,
    };
    if (p.limitation) entry.limitation = p.limitation;
    return entry;
  });

  // @doppel:req R106 -- the cross-domain link carries both issue keys so verify can check it
  const crossDomainLinks = src.crossDomainLinks.map((c) => ({
    type: c.type,
    fromRef: c.fromRef,
    toRef: c.toRef,
    fromProject: c.fromProject,
    toProject: c.toProject,
    fromKey: resolveIssueKey(c.fromRef, ctx) ?? null,
    toKey: resolveIssueKey(c.toRef, ctx) ?? null,
  }));

  // @doppel:req R111 -- limitations and fallback types in use are recorded with the expectations
  const all = [
    ...limitations,
    ...(ledger?.limitations ?? []),
    ...src.problems.filter((p) => p.limitation).map((p) => `${p.problemId}: ${p.limitation}`),
  ];
  const result = { styles, problems, limitations: [...new Set(all)], crossDomainLinks };
  const fb = fallbacks ?? ledger?.fallbacks;
  if (fb && Object.keys(fb).length > 0) result.fallbacks = clone(fb);
  return result;
}

// Names every field a valid file must carry; used on read and before write.
export function validateExpectedResults(value) {
  const errors = [];
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return ['expected results must be an object'];
  for (const f of ['styles', 'problems', 'limitations', 'crossDomainLinks']) {
    if (!Array.isArray(value[f])) errors.push(`"${f}" must be an array`);
  }
  return errors;
}

// @doppel:req R106 -- write test-env/expected-results.json (stable JSON, so a round trip is equal)
export async function writeExpectedResults(value, path = DEFAULT_EXPECTED_PATH) {
  const errors = validateExpectedResults(value);
  if (errors.length > 0) throw new Error(`expected results invalid: ${errors.join('; ')}`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
  return path;
}

// @doppel:req R106 -- read the expectations for verify; a missing or invalid file is named in the error
export async function readExpectedResults(path = DEFAULT_EXPECTED_PATH) {
  let text;
  try { text = await readFile(path, 'utf8'); }
  catch { throw new Error(`expected results file missing: ${path}`); }
  let value;
  try { value = JSON.parse(text); }
  catch { throw new Error(`expected results file is not valid JSON: ${path}`); }
  const errors = validateExpectedResults(value);
  if (errors.length > 0) throw new Error(`expected results file invalid (${path}): ${errors.join('; ')}`);
  return value;
}

// Build and write in one step: what the seed runner hands over after a run.
export async function recordExpectedResults(desired, opts = {}, path = DEFAULT_EXPECTED_PATH) {
  const value = buildExpectedResults(desired, opts);
  await writeExpectedResults(value, path);
  return value;
}
// @doppel:end block=expected-results
