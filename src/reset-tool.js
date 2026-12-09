// @doppel:begin block=reset-tool req=R105,R111 design=phase-advisor-test-env/seeding
// Reset tool: removes only objects that carry the PA-TEST marker. Ids come from the ledger first,
// then marker search results are added (label for issues, name/title prefix for spaces and projects).
// Every call goes through twg-adapter. Commands confirmed with `twg <command> --help`:
//   jira workitem query --jql <jql>          jira workitem delete <id> --delete-subtasks true
//   jira space query                         jira space delete --id-or-key <key> --yes
//   confluence space list --limit 250        confluence space delete --key <key> --yes
// Pages live inside the seeded spaces and go with them (confluence space delete removes all pages).
// Projects and spaces are deleted last. The ledger is cleared only when every delete succeeded, so a
// failed reset is repeated by running it again: objects that are already gone are not searched for again.
import { MARKER } from './ledger.js';

export const COMMANDS = {
  issueQuery: 'jira workitem query',
  issueDelete: 'jira workitem delete',
  projectQuery: 'jira space query',
  projectDelete: 'jira space delete',
  spaceList: 'confluence space list',
  spaceDelete: 'confluence space delete',
};

// twg answers are { data: { issues: [...] } } or { data: [...] }; accept both shapes.
function items(result, listName) {
  const data = result?.data ?? result;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.[listName])) return data[listName];
  if (Array.isArray(data?.results)) return data.results;
  if (Array.isArray(data?.nodes)) return data.nodes;
  return [];
}

const ref = (o) => o?.key ?? o?.id;
const quote = (s) => `"${String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter   twg-adapter (or a compatible fake)
 * @param {object} options.ledger             ledger from src/ledger.js
 * @param {string} [options.marker]           default PA-TEST
 * @param {object} [options.commands]         override of COMMANDS
 */
export function createResetTool({ adapter, ledger, marker = MARKER, commands = {} }) {
  const cmd = { ...COMMANDS, ...commands };
  const hasMarkerName = (o) => String(o?.name ?? o?.title ?? '').startsWith(marker);

  // @doppel:req R105 -- ledger ids plus marker search results; an object without the marker is never listed
  async function collect() {
    const ids = ledger.listMarkedIds();
    const issues = new Set();
    const projects = new Set();
    const spaces = new Set();

    const byLabel = await adapter.run(cmd.issueQuery, { jql: `labels = ${quote(marker)}`, limit: 1000, fields: 'summary,labels,project' });
    for (const i of items(byLabel, 'issues')) if (ref(i)) issues.add(String(ref(i)));

    // Ledger ids count only while they still exist (a repeated reset must not fail on deleted objects).
    if (ids.issues.length > 0) {
      const list = ids.issues.map(quote).join(', ');
      const still = await adapter.run(cmd.issueQuery, { jql: `key in (${list})`, limit: 1000, fields: 'summary' });
      for (const i of items(still, 'issues')) if (ref(i)) issues.add(String(ref(i)));
    }

    const projectAnswer = await adapter.run(cmd.projectQuery, { limit: 250 });
    const existingProjects = items(projectAnswer, 'projects');
    for (const p of existingProjects) {
      const keys = [p.key, p.id].filter(Boolean).map(String);
      if (hasMarkerName(p) || ids.projects.some((x) => keys.includes(String(x)))) projects.add(String(p.key ?? p.id));
    }

    const spaceAnswer = await adapter.run(cmd.spaceList, { limit: 250 });
    for (const s of items(spaceAnswer, 'spaces')) {
      const keys = [s.key, s.id, s.spaceId].filter(Boolean).map(String);
      if (hasMarkerName(s) || ids.spaces.some((x) => keys.includes(String(x)))) spaces.add(String(s.key ?? s.id));
    }
    return { issues: [...issues], projects: [...projects], spaces: [...spaces] };
  }

  // @doppel:req R105 -- delete only the marked objects, projects and spaces last, then clear the ledger
  // @doppel:req R111 -- --recreate seeds again after a complete reset
  async function reset({ recreate = false, seed } = {}) {
    const found = await collect();
    const deleted = { issues: [], projects: [], spaces: [] };
    const failed = [];

    async function attempt(kind, id, op, flags) {
      try {
        await adapter.run(op, flags);
        deleted[kind].push(id);
      } catch (err) {
        failed.push({ kind, id, operation: err?.operation ?? op, exitStatus: err?.exitStatus });
      }
    }

    for (const id of found.issues) {
      await attempt('issues', id, cmd.issueDelete, { args: [id], deleteSubtasks: 'true' });
    }
    for (const id of found.projects) {
      await attempt('projects', id, cmd.projectDelete, { idOrKey: id, yes: true });
    }
    for (const id of found.spaces) {
      await attempt('spaces', id, cmd.spaceDelete, { key: id, yes: true });
    }

    if (failed.length > 0) return { ok: false, deleted, failed, recreated: false };

    ledger.clear();
    let recreated = false;
    if (recreate) {
      if (typeof seed !== 'function') throw new Error('reset-tool: --recreate needs a seed function');
      await seed();
      recreated = true;
    }
    return { ok: true, deleted, failed, recreated };
  }

  return { collect, reset };
}
// @doppel:end block=reset-tool
