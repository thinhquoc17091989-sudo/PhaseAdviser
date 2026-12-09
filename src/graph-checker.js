// @doppel:begin block=graph-checker req=R104,R107,R110,R111 design=phase-advisor-test-env/verification
// Teamwork Graph visibility check. Read only: one `twg subgraph get <issue url> --depth 1
// --direction out` per expected relation (commands found with `twg help describe "subgraph get"`),
// through twg-adapter. The graph derives its relations from Jira and Confluence objects, so
// nothing is ever written. A relation is visible when the neighbourhood of its source holds its target.
export const GRAPH_RELATION_OP = 'subgraph get';

const RELATION_STATUS = { visible: 'visible', notVisible: 'not visible', skipped: 'skipped' };
export { RELATION_STATUS };

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Expected relations from the expected-results file: the seeded cross-domain links, plus any
// extra relations the caller passes (for example page-to-issue links).
// @doppel:req R110 -- the cross-domain link is always one of the checked relations
export function expectedRelations(expected, extra = []) {
  const cross = (expected?.crossDomainLinks ?? []).map((c) => ({
    kind: 'cross-domain',
    type: c.type,
    fromKey: c.fromKey,
    toKey: c.toKey,
    fromProject: c.fromProject,
    toProject: c.toProject,
  }));
  return [...cross, ...extra];
}

// Every string in a parsed response, so the check does not depend on one exact payload shape.
function collectStrings(value, out = []) {
  if (typeof value === 'string') out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) collectStrings(v, out);
  return out;
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** True when `target` (an issue key or id) appears in the response as a whole token. */
export function neighbourhoodHolds(response, target) {
  if (!target) return false;
  const re = new RegExp(`(^|[^A-Za-z0-9-])${escapeRe(String(target))}($|[^A-Za-z0-9-])`);
  return collectStrings(response).some((s) => re.test(s));
}

function relationText(r) {
  return `${r.type ?? 'relation'} ${r.fromKey ?? r.fromId} -> ${r.toKey ?? r.toId}`;
}

/**
 * @param {object} options
 * @param {{run: Function, site: string}} options.adapter  twg-adapter (or the fake)
 * @param {Array} options.relations           [{type, fromKey, toKey, ...}]
 * @param {number} [options.graphWaitSeconds] total wait for the graph delay, default 300
 * @param {number} [options.pollSeconds]      pause between attempts, default 15
 * @param {boolean} [options.graphAccess]     false skips every check
 * @param {() => number} [options.now]        clock in ms, injectable
 * @param {(ms:number)=>Promise} [options.sleep]
 * @returns {Promise<{status:'passed'|'failed'|'skipped', results:Array, skipped:boolean}>}
 */
// @doppel:req R104 -- each expected relation is reported visible, not visible (type and both ids) or skipped
// @doppel:req R107 -- without graph access every check is skipped, never failed
export async function checkGraph(options) {
  const { adapter, relations = [] } = options;
  const waitMs = (options.graphWaitSeconds ?? 300) * 1000;
  const pauseMs = (options.pollSeconds ?? 15) * 1000;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;

  const skipAll = (reason) => ({
    status: 'skipped',
    skipped: true,
    results: relations.map((r) => ({ ...r, status: RELATION_STATUS.skipped, reason })),
  });
  if (options.graphAccess === false) return skipAll('no Teamwork Graph access');
  if (relations.length === 0) return { status: 'passed', skipped: false, results: [] };

  const started = now();
  const pending = new Map(relations.map((r, i) => [i, r]));
  const done = new Map();
  let accessLost = false;

  // @doppel:req R111 -- read commands only, through the adapter
  async function query(rel) {
    const response = await adapter.run(GRAPH_RELATION_OP, {
      args: [`${adapter.site}/browse/${rel.fromKey}`],
      depth: 1,
      direction: 'out',
    });
    return neighbourhoodHolds(response, rel.toKey);
  }

  for (let attempt = 0; pending.size > 0; attempt += 1) {
    for (const [i, rel] of [...pending]) {
      if (!rel.fromKey || !rel.toKey) {
        done.set(i, { ...rel, status: RELATION_STATUS.notVisible, reason: 'issue key missing from expected results' });
        pending.delete(i);
        continue;
      }
      let seen;
      try {
        seen = await query(rel);
      } catch (error) {
        // The graph cannot be read at all (no access, or the command is refused): skip, do not fail.
        if (attempt === 0 && done.size === 0) { accessLost = true; break; }
        throw error;
      }
      if (seen) {
        done.set(i, { ...rel, status: RELATION_STATUS.visible });
        pending.delete(i);
      }
    }
    if (accessLost || pending.size === 0) break;
    if (now() - started + pauseMs > waitMs) break;
    await sleep(pauseMs);
  }

  if (accessLost) return skipAll('Teamwork Graph could not be read');

  const results = relations.map((rel, i) => done.get(i) ?? {
    ...rel,
    status: RELATION_STATUS.notVisible,
    reason: `${relationText(rel)} not visible after ${Math.round((now() - started) / 1000)} s`,
  });
  const failed = results.some((r) => r.status === RELATION_STATUS.notVisible);
  return { status: failed ? 'failed' : 'passed', skipped: false, results };
}
// @doppel:end block=graph-checker
