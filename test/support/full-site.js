// Test helper (not an element, no markers): the seeding-site memory site plus what seed-runner and the reset
// tool also need: issue labels, marker searches, transitions, and list and delete commands. It also holds
// objects that are not ours (OTH, OTHS), which must never be touched.
import { memorySite } from './seeding-site.js';
import { COMMANDS as RESET } from '../../src/reset-tool.js';
import { COMMANDS as JIRA } from '../../src/jira-seeder.js';
import { MARKER } from '../../src/ledger.js';

export function fullSite() {
  const base = memorySite();
  const transitions = [];
  const site = Object.assign(Object.create(base), base, { transitions });
  const dropDangling = () => {
    const keys = new Set(base.issues.map((i) => i.key));
    const ids = new Set(base.pages.map((p) => p.id));
    const keep = (arr, fn) => { for (let i = arr.length - 1; i >= 0; i -= 1) if (!fn(arr[i])) arr.splice(i, 1); };
    keep(base.issueLinks, (l) => keys.has(l.id) && keys.has(l.targetId));
    keep(base.pageLinks, (l) => keys.has(l.issue) && ids.has(l.page));
    keep(transitions, (t) => keys.has(t.split('>')[0]));
  };
  const gone = (op) => Object.assign(new Error('gone'), { operation: op, exitStatus: 1 });
  const dispatch = async (op, flags = {}) => {
    if (op === JIRA.issueCreate) {
      const res = await base.run(op, flags);
      base.issues[base.issues.length - 1].labels = String(flags.labels ?? '').split(',').filter(Boolean);
      return res;
    }
    if (op === RESET.issueQuery && /^labels = /.test(flags.jql)) {
      return { data: { issues: base.issues.filter((i) => i.labels?.includes(MARKER)).map((i) => ({ key: i.key })) } };
    }
    if (op === RESET.issueQuery && /^key in \(/.test(flags.jql)) {
      const wanted = [...flags.jql.matchAll(/"([^"]*)"/g)].map((m) => m[1]);
      return { data: { issues: base.issues.filter((i) => wanted.includes(i.key)).map((i) => ({ key: i.key })) } };
    }
    if (op === RESET.projectQuery && !flags.key) {
      return { data: { projects: [...base.projects].map(([key, f]) => ({ key, name: f.name, description: f.description })) } };
    }
    if (op === RESET.spaceList) return { data: { spaces: [...base.spaces].map(([key, name]) => ({ key, name })) } };
    if (op === RESET.issueDelete) {
      const at = base.issues.findIndex((i) => i.key === flags.args[0]);
      if (at < 0) throw gone(op);
      base.issues.splice(at, 1);
      return { data: {} };
    }
    if (op === RESET.projectDelete) {
      if (!base.projects.delete(flags.idOrKey)) throw gone(op);
      for (let i = base.issues.length - 1; i >= 0; i -= 1) if (base.issues[i].project === flags.idOrKey) base.issues.splice(i, 1);
      return { data: {} };
    }
    if (op === RESET.spaceDelete) {
      if (!base.spaces.delete(flags.key)) throw gone(op);
      for (let i = base.pages.length - 1; i >= 0; i -= 1) if (base.pages[i].space === flags.key) base.pages.splice(i, 1);
      return { data: {} };
    }
    if (op === 'jira workitem transition') {
      base.commands.push({ op, flags });
      transitions.push(`${flags.id}>${flags.transitionId}`);
      return { data: {} };
    }
    return base.run(op, flags);
  };
  site.run = async (op, flags = {}) => {
    if (/delete$/.test(op)) base.commands.push({ op, flags }); // record every delete, even a failing one
    const res = await dispatch(op, flags);
    if (/delete$/.test(op)) dropDangling();
    return res;
  };
  base.projects.set('OTH', { key: 'OTH', name: 'Other project', description: 'not ours' });
  base.issues.push({ key: 'OTH-1', project: 'OTH', summary: 'keep me', labels: ['keep'] });
  base.spaces.set('OTHS', 'Other space');
  base.pages.push({ id: '1', space: 'OTHS', title: 'Other page', body: '' });
  return site;
}

export function snapshot(site) {
  return JSON.stringify({
    projects: [...site.projects.keys()].sort(),
    issues: site.issues.map((i) => `${i.key}|${i.summary}|${(i.labels ?? []).join(',')}`).sort(),
    spaces: [...site.spaces].sort(),
    pages: site.pages.map((p) => `${p.id}|${p.space}|${p.title}`).sort(),
    issueLinks: site.issueLinks.map((l) => `${l.id}>${l.targetId}|${l.type}`).sort(),
    pageLinks: site.pageLinks.map((l) => `${l.issue}>${l.page}`).sort(),
    transitions: [...site.transitions].sort(),
  });
}
