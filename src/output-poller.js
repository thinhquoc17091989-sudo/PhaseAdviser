import { setTimeout as nodeSleep } from 'node:timers/promises';

// @doppel:begin block=output-poller req=R109,R111 design=phase-advisor-test-env/verification
// Waits for Phase Advisor output per scenario. Reads go through twg-adapter only
// (`twg jira workitem comment query --issue-id <key>`), plus an optional panel-report reader.

export const TIMEOUT_MESSAGE = 'no output within timeout';
const COMMENT_QUERY = 'jira workitem comment query';

/** Pull the comment list out of a twg comment query result, whatever envelope it uses. */
export function extractComments(result) {
  if (Array.isArray(result)) return result;
  if (!result || typeof result !== 'object') return [];
  for (const key of ['comments', 'nodes', 'values', 'items', 'results', 'data']) {
    const v = result[key];
    if (Array.isArray(v)) return v;
    if (v && typeof v === 'object') {
      const inner = extractComments(v);
      if (inner.length) return inner;
    }
  }
  if (Array.isArray(result.edges)) return result.edges.map((e) => e?.node ?? e);
  return [];
}

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter   twg-adapter (or the fake)
 * @param {number} options.pollTimeoutSeconds config `pollTimeoutSeconds`
 * @param {number} [options.intervalSeconds]  pause between rounds, default 10
 * @param {() => number} [options.now]        clock in ms, injectable
 * @param {(ms:number) => Promise<void>} [options.sleep] injectable
 * @param {(comment:object) => boolean} [options.isAdvisory] default: any comment counts
 * @param {(scenario:object) => Promise<boolean|object|null>} [options.readPanelReport] optional
 */
export function createOutputPoller(options) {
  const { adapter } = options;
  const timeoutMs = Math.max(0, Number(options.pollTimeoutSeconds ?? 600)) * 1000;
  const intervalMs = Math.max(0, Number(options.intervalSeconds ?? 10)) * 1000;
  const now = options.now ?? (() => Date.now());
  const sleep = options.sleep ?? ((ms) => nodeSleep(ms));
  const isAdvisory = options.isAdvisory ?? (() => true);
  const readPanelReport = options.readPanelReport;

  async function check(scenario) {
    try {
      const result = await adapter.run(COMMENT_QUERY, { issueId: scenario.issueKey, first: 50, orderBy: '-created' });
      if (extractComments(result).some(isAdvisory)) return 'comment';
    } catch {
      // a failed read counts as "not yet"; the timeout reports the scenario
    }
    if (readPanelReport) {
      try {
        if (await readPanelReport(scenario)) return 'panel-report';
      } catch {
        // same: not yet
      }
    }
    return null;
  }

  // @doppel:req R109 -- poll per scenario until found or the timeout ends; others continue
  // @doppel:req R111 -- reads only, through twg-adapter
  /** @param {{id?:string, issueKey:string}[]} scenarios
   *  @returns {Promise<{scenario:string, issueKey:string, found:boolean, source?:string, reason?:string}[]>} */
  async function poll(scenarios) {
    const start = now();
    const pending = new Map(scenarios.map((s) => [s.id ?? s.issueKey, s]));
    const results = new Map();
    for (;;) {
      for (const [id, scenario] of [...pending]) {
        const source = await check(scenario);
        if (source) {
          results.set(id, { scenario: id, issueKey: scenario.issueKey, found: true, source });
          pending.delete(id);
        }
      }
      if (pending.size === 0) break;
      if (now() - start >= timeoutMs) break;
      await sleep(Math.min(intervalMs, Math.max(0, timeoutMs - (now() - start))));
    }
    for (const [id, scenario] of pending) {
      results.set(id, { scenario: id, issueKey: scenario.issueKey, found: false, reason: TIMEOUT_MESSAGE });
    }
    return scenarios.map((s) => results.get(s.id ?? s.issueKey));
  }

  return { poll };
}
// @doppel:end block=output-poller
