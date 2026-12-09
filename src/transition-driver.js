// @doppel:begin block=transition-driver req=R102,R109,R111 design=phase-advisor-test-env/seeding
// Transition driver: moves seeded issues along their scenario `statusPath` with real transitions so the
// changelog shows the planted problems (backward move, skipped phase, parent ahead of child, resolution
// before done), and on a trigger request performs the scenario-trigger transitions that start a Phase
// Advisor run. All calls go through twg-adapter. Command confirmed with
// `twg jira workitem transition --help` (read-only):
//   jira workitem transition --id <key> --transition-id <id or status name> [--field <field=value>]...
//        [--fields-json <json>] [--transition-comment <text>]   (no --transition-id = read-only discovery)
// Status names are passed as --transition-id, which accepts a status name.
// Scenario data comes only from test-env/scenarios/ (planner output passed in); nothing is hard-coded.
// Values twg cannot back-date (created and in-progress dates, sprint close date) are recorded as limitations.

export const COMMANDS = { transition: 'jira workitem transition', get: 'jira workitem get' };

const resolutionField = (resolution) => {
  const value = typeof resolution === 'string' ? { name: resolution } : resolution;
  return `resolution=${JSON.stringify(value)}`;
};

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter  twg-adapter or compatible fake
 * @param {object} options.ledger            ledger from src/ledger.js
 */
export function createTransitionDriver({ adapter, ledger }) {
  const cmd = COMMANDS;

  function limit(text, summary) {
    ledger.addLimitation(text);
    if (!summary.limitations.includes(text)) summary.limitations.push(text);
  }

  const issueKey = (ref, issueKeys) => issueKeys?.[ref] ?? ledger.lookup('issues', ref);

  // @doppel:req R111 -- the issue's real current status (read-only), undefined when it cannot be read
  async function currentStatus(key) {
    try {
      const answer = await adapter.run(cmd.get, { id: key });
      const stack = [answer];
      while (stack.length) {
        const v = stack.pop();
        if (Array.isArray(v)) stack.push(...v);
        else if (v && typeof v === 'object') {
          const name = (v.fields?.status ?? v.status)?.name;
          if (typeof name === 'string') return name;
          stack.push(...Object.values(v));
        }
      }
    } catch { /* fall back to the ledger */ }
    return undefined;
  }

  // @doppel:req R102,R111 -- one transition per step of the path; a rejected move becomes a limitation, not a crash
  async function moveIssue(entry, issueKeys, summary) {
    const { ref, statusPath, resolution } = entry;
    const key = issueKey(ref, issueKeys);
    if (!key) {
      limit(`${ref}: issue not created, status path not driven`, summary);
      summary.failed += 1;
      return;
    }
    const steps = statusPath.slice(1);
    if (resolution && steps.length === 0) {
      limit(`${key}: resolution "${resolution}" could not be set, the issue has no transition to carry it`, summary);
    }
    // The issue's real status decides where to resume; the ledger only decides when the status cannot be read.
    // A one-entry path has no step: the issue stays in its initial status.
    const current = await currentStatus(key);
    const recordOf = (i) => ({ kind: 'status', ref, key, index: i + 1, from: statusPath[i], to: steps[i] });
    // Steps already behind the issue, by its real status. A path may revisit a status (backward move), so a
    // match counts only where the ledger also holds that step; an issue still in its initial status with no
    // ledger entry has not started.
    let resumeAfter = -1;
    if (current !== undefined) {
      const hits = steps.map((s, i) => (s === current ? i : -1)).filter((i) => i >= 0);
      const recorded = hits.filter((i) => ledger.hasTransition(recordOf(i)));
      if (recorded.length) resumeAfter = Math.max(...recorded);
      else if (hits.length && current !== statusPath[0]) resumeAfter = Math.min(...hits);
    }
    for (let i = 0; i < steps.length; i += 1) {
      const record = recordOf(i);
      if (current !== undefined ? i <= resumeAfter : ledger.hasTransition(record)) { summary.skipped += 1; continue; }
      const last = i === steps.length - 1;
      const flags = { id: key, transitionId: steps[i] };
      try {
        // Resolution before done: the field rides on the last transition, when that status is not a done status.
        if (last && resolution) {
          try {
            await adapter.run(cmd.transition, { ...flags, field: [resolutionField(resolution)] });
          } catch (err) {
            limit(`${key}: the project workflow rejected setting resolution "${resolution}" before done (${err.operation} exit ${err.exitStatus})`, summary);
            await adapter.run(cmd.transition, flags);
          }
        } else {
          await adapter.run(cmd.transition, flags);
        }
      } catch (err) {
        limit(`${key}: the project workflow rejected the move ${statusPath[i]} to ${steps[i]} (${err.operation} exit ${err.exitStatus})`, summary);
        summary.failed += 1;
        return;
      }
      ledger.recordTransition(record);
      summary.done += 1;
    }
  }

  // @doppel:req R102 -- values twg cannot back-date are recorded as limitations
  function recordProblemLimitations(problems, driven, summary) {
    for (const p of problems ?? []) {
      if (!p.limitation || (driven && !driven.has(p.issueRef))) continue;
      limit(`${p.problemId}: ${p.limitation}`, summary);
    }
  }

  /**
   * Drive every status path of the planner's desired state.
   * @param {Array<{ref:string, statusPath:string[], resolution?:string}>} transitions  desired.transitions
   * @param {Record<string,string>} issueKeys  scenario ref -> Jira key (from the jira seeder); ledger is the fallback
   * @param {Array<object>} [problems]         desired.expected.problems (for limitation texts)
   */
  // @doppel:req R102,R111 -- backward move, skipped phase, parent ahead and resolution before done come from the status paths
  async function driveStatusPaths(transitions, issueKeys = {}, problems = []) {
    const summary = { done: 0, skipped: 0, failed: 0, limitations: [] };
    for (const entry of transitions ?? []) {
      if (!Array.isArray(entry.statusPath) || entry.statusPath.length === 0) continue;
      await moveIssue(entry, issueKeys, summary);
    }
    recordProblemLimitations(problems, new Set((transitions ?? []).map((t) => t.ref)), summary);
    summary.ok = summary.failed === 0;
    return summary;
  }

  /** Scenario triggers are data: `scenario.triggers = [{ ref, toStatus }]`. */
  function triggersFromScenarios(scenarios) {
    return (scenarios ?? []).flatMap((s) => (s.triggers ?? []).map((t) => ({ ...t, project: s.projectKey, style: s.style })));
  }

  /**
   * Perform the scenario-trigger transitions that start a Phase Advisor run.
   * @param {{triggers: Array<{ref:string, toStatus:string}>, issueKeys?: object, runId?: string}} request
   */
  // @doppel:req R109 -- on a trigger request perform the scenario-trigger transitions, once per run id
  async function trigger({ triggers = [], issueKeys = {}, runId = 'run' } = {}) {
    const results = [];
    for (const t of triggers) {
      const key = issueKey(t.ref, issueKeys);
      const record = { kind: 'trigger', ref: t.ref, key, to: t.toStatus, runId };
      if (!key) { results.push({ ref: t.ref, ok: false, reason: 'issue not created' }); continue; }
      if (ledger.hasTransition(record)) { results.push({ ref: t.ref, key, ok: true, skipped: true }); continue; }
      try {
        await adapter.run(cmd.transition, { id: key, transitionId: t.toStatus });
      } catch (err) {
        results.push({ ref: t.ref, key, ok: false, reason: `${err.operation} exit ${err.exitStatus}` });
        continue;
      }
      ledger.recordTransition(record);
      results.push({ ref: t.ref, key, ok: true });
    }
    return { ok: results.every((r) => r.ok), results };
  }

  return { driveStatusPaths, trigger, triggersFromScenarios };
}
// @doppel:end block=transition-driver
