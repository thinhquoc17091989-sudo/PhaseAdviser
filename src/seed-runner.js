import { createJiraSeeder, SeedStopError } from './jira-seeder.js';
import { createConfluenceSeeder } from './confluence-seeder.js';
import { createLinkSeeder } from './link-seeder.js';
import { createTransitionDriver } from './transition-driver.js';
import { createResetTool } from './reset-tool.js';
import { buildDesiredState, planChanges, summarizeChanges } from './scenario-planner.js';
import { recordExpectedResults, DEFAULT_EXPECTED_PATH } from './expected-results.js';

// @doppel:begin block=seed-runner req=R101,R102,R105,R111 design=phase-advisor-test-env/seeding
// Seed runner: runs the seeding steps in a fixed order (projects and issues, pages, links, transitions),
// skips what the ledger already holds (each seeder asks the ledger first), passes the preflight fallback
// types to the seeders, stops naming capability and project when the site rejects one, sends no write in
// dry-run, and deletes nothing unless a reset request arrives. It returns the run result and created counts
// and hands issue keys, planted problems and limitations to expected-results (recordExpectedResults).
//
// Trigger entry point: scenario files have no `triggers` field. When a scenario has none, one trigger is
// derived per style from the scenario's own data: the first issue that carries a planted problem and has a
// statusPath, moved to the last status of that path (issue-driven, no scenario data in code). A transition
// the project workflow rejects (for example into the status the issue is already in) is reported by
// transition-driver as a failed trigger with its reason; it is not retried here.

export const STEPS = ['projects-issues', 'pages', 'links', 'transitions'];

const clone = (v) => JSON.parse(JSON.stringify(v));

// @doppel:req R105 -- the change list shown in dry-run: nothing is sent, nothing is written
export function planOnly(scenarios, { config, ledger } = {}) {
  const desired = buildDesiredState(scenarios, { config });
  const changes = planChanges(desired, ledger);
  return { desired, changes, summary: summarizeChanges(changes) };
}

// Derive trigger transitions from scenario data (see header). `scenario.triggers` wins when present.
export function deriveTriggers(scenarios) {
  const out = [];
  for (const scenario of Object.values(scenarios.styles ?? {})) {
    if (Array.isArray(scenario.triggers) && scenario.triggers.length > 0) {
      out.push(...scenario.triggers.map((t) => ({ ref: t.ref, toStatus: t.toStatus })));
      continue;
    }
    const issue = (scenario.issues ?? []).find((i) => i.plantedProblem && Array.isArray(i.statusPath) && i.statusPath.length > 0);
    if (issue) out.push({ ref: issue.ref, toStatus: issue.statusPath[issue.statusPath.length - 1] });
  }
  return out;
}

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter     twg-adapter (or the fake)
 * @param {object} options.ledger               ledger from src/ledger.js
 * @param {object} options.config               run config
 * @param {{shared: object, styles: object}} options.scenarios  from scenario-files
 * @param {{issueTypes?: object, linkTypes?: object}} [options.fallbacks]  from preflight
 * @param {boolean} [options.dryRun]
 * @param {string[]} [options.limitations]      limitations found by preflight
 * @param {string} [options.expectedPath]       where expected-results writes
 */
export function createSeedRunner({
  adapter, ledger, config, scenarios, fallbacks = {}, dryRun = false, limitations = [], expectedPath = DEFAULT_EXPECTED_PATH,
}) {
  const styleNames = (styles) => (styles ?? Object.keys(scenarios.styles)).filter((s) => scenarios.styles[s]);
  const subset = (styles) => ({ shared: scenarios.shared, styles: Object.fromEntries(styleNames(styles).map((s) => [s, scenarios.styles[s]])) });

  // @doppel:req R105,R111 -- one run: ordered steps; a rejected write stops the run and names it
  async function seed({ styles } = {}) {
    const chosen = subset(styles);
    const plan = planOnly(chosen, { config, ledger });
    if (dryRun) return { ok: true, dryRun: true, created: {}, plan, stopped: null, limitations: [...limitations] };

    for (const [name, value] of Object.entries(fallbacks)) ledger.setFallback(name, value);

    const created = { projects: 0, issues: 0, spaces: 0, pages: 0, links: 0, transitions: 0 };
    const issueKeys = {};
    const run = { ok: true, dryRun: false, created, plan, stopped: null, completed: [], limitations: [...limitations] };
    const stop = (step, err) => {
      run.ok = false;
      run.stopped = err instanceof SeedStopError
        ? { step, capability: err.capability, project: err.project, message: err.message }
        : { step, message: err.message };
    };

    // Step 1: projects, versions, components, issues, sprints (Jira seeder).
    try {
      const jira = createJiraSeeder({ adapter, ledger, config, fallbacks });
      const res = await jira.seedAll(Object.values(chosen.styles));
      // Count what was created before a stop too: the stopped style's partial summary is included.
      for (const r of [...res.results, ...(res.partial ? [res.partial] : [])]) {
        Object.assign(issueKeys, r.issueKeys);
        created.projects += r.created.projects;
        created.issues += r.created.issues;
        run.limitations.push(...r.limitations);
      }
      if (!res.ok) { run.ok = false; run.stopped = { step: STEPS[0], ...res.stopped }; }
    } catch (err) { stop(STEPS[0], err); }
    if (run.ok) run.completed.push(STEPS[0]);

    // Step 2: spaces and pages.
    if (run.ok) {
      try {
        const confluence = createConfluenceSeeder({ adapter, ledger, config, scenarios: chosen });
        const res = await confluence.seed({ styles: Object.keys(chosen.styles) });
        created.spaces += res.spacesCreated;
        created.pages += res.pagesCreated;
        run.completed.push(STEPS[1]);
      } catch (err) { stop(STEPS[1], err); }
    }

    // Step 3: issue links, parent links, page links, cross-domain link.
    if (run.ok) {
      try {
        const res = await createLinkSeeder({ adapter, ledger, fallbacks }).seed(chosen);
        created.links += res.created;
        run.limitations.push(...res.skipped);
        run.completed.push(STEPS[2]);
      } catch (err) { stop(STEPS[2], err); }
    }

    // Step 4: status paths that put the planted problems in the changelog.
    if (run.ok) {
      try {
        const { desired } = plan;
        const res = await createTransitionDriver({ adapter, ledger }).driveStatusPaths(desired.transitions, issueKeys, desired.expected.problems);
        created.transitions += res.done;
        run.limitations.push(...res.limitations);
        run.completed.push(STEPS[3]);
      } catch (err) { stop(STEPS[3], err); }
    }

    // Hand keys, planted problems and limitations to expected-results, also after a stop (partial keys help).
    const all = [...new Set([...run.limitations, ...ledger.limitations])];
    run.limitations = all;
    run.issueKeys = issueKeys;
    run.expected = await recordExpectedResults(
      plan.desired,
      { ledger, seedResult: { issues: issueKeys }, limitations: all, fallbacks: clone(fallbacks) },
      expectedPath,
    );
    return run;
  }

  // @doppel:req R102 -- trigger entry point: perform the scenario-trigger transitions through transition-driver
  async function trigger({ runId = 'run', styles } = {}) {
    const triggers = deriveTriggers(subset(styles));
    if (dryRun) return { ok: true, dryRun: true, triggers, results: [] };
    const res = await createTransitionDriver({ adapter, ledger }).trigger({ triggers, runId });
    return { ...res, dryRun: false, triggers };
  }

  // @doppel:req R105 -- deletes only on an explicit reset request; seed never calls this
  async function reset({ recreate = false } = {}) {
    const tool = createResetTool({ adapter, ledger });
    if (dryRun) return { ok: true, dryRun: true, found: await tool.collect() };
    return { ...(await tool.reset({ recreate, seed: () => seed() })), dryRun: false };
  }

  return { seed, trigger, reset };
}
// @doppel:end block=seed-runner
