// Test helper (not an element, no markers): one in-memory Jira + Confluence site that answers the real
// twg command paths used by jira-seeder, confluence-seeder and link-seeder.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLedger } from '../../src/ledger.js';
import { loadScenarios } from '../../src/scenario-files.js';
import { createJiraSeeder, COMMANDS } from '../../src/jira-seeder.js';
import { createConfluenceSeeder } from '../../src/confluence-seeder.js';
import { createLinkSeeder } from '../../src/link-seeder.js';

export const SITE_URL = 'https://one-atlas-ibep.atlassian.net';
export const CONFLUENCE_CONFIG = {
  spaceKey: 'PATEST',
  domainSpaceKeys: { scrum: 'PASD', kanban: 'PAKD', vmodel: 'PAVD', hybrid: 'PAHD', adhoc: 'PAAD' },
};
export const WRITE_OPS = /create|start|complete|^link$|labels add|link page|update/;

export function memorySite({ rejectProjectCreate = [], rejectIssueCreate = false } = {}) {
  const commands = [];
  const projects = new Map(); // key -> flags
  const issues = []; // { key, project, summary }
  const counters = {};
  const spaces = new Map();
  const pages = []; // { id, space, title, body }
  const issueLinks = []; // { id, targetId, type }
  const pageLinks = []; // { issue, page }
  let n = 100;
  const fail = (op) => { const e = new Error('rejected'); e.operation = op; e.exitStatus = 1; return e; };
  return {
    commands, projects, issues, spaces, pages, issueLinks, pageLinks,
    async run(op, flags = {}) {
      commands.push({ op, flags });
      switch (op) {
        case COMMANDS.whoami: return { data: { accountId: 'acc-1' } };
        case COMMANDS.projectQuery: return { data: [...projects.keys()].filter((k) => flags.key?.includes(k)).map((key) => ({ key })) };
        case COMMANDS.projectCreate:
          if (rejectProjectCreate.includes(flags.key)) throw fail(op);
          projects.set(flags.key, flags);
          return { data: { key: flags.key } };
        case COMMANDS.boardQuery: return { data: [{ id: 7, name: 'b', type: 'scrum' }] };
        case COMMANDS.sprintQuery: return { data: { sprints: [] } };
        case COMMANDS.sprintCreate: return { data: { id: 1000 + commands.length } };
        case COMMANDS.issueQuery: return { data: { issues: [] } };
        case COMMANDS.issueCreate: {
          if (rejectIssueCreate) throw fail(op);
          counters[flags.space] = (counters[flags.space] ?? 0) + 1;
          const key = `${flags.space}-${counters[flags.space]}`;
          issues.push({ key, project: flags.space, summary: flags.summary });
          return { data: { key } };
        }
        case 'confluence space get': {
          const key = flags.args[0];
          if (!spaces.has(key)) throw new Error('not found');
          return { key, name: spaces.get(key) };
        }
        case 'confluence space create': spaces.set(flags.key, flags.name); return { key: flags.key };
        case 'confluence content list': return pages.filter((p) => p.space === flags.space).map(({ id, title }) => ({ id, title }));
        case 'confluence content create': {
          const id = String(n++);
          pages.push({ id, space: flags.spaceId, title: flags.title, body: flags.body });
          return { id };
        }
        case 'link': issueLinks.push({ id: flags.id, targetId: flags.targetId[0], type: flags.linkTypeId }); return {};
        case 'jira workitem link page': pageLinks.push({ issue: flags.id, page: flags.page }); return {};
        case COMMANDS.issueUpdate:
        case COMMANDS.sprintStart:
        case COMMANDS.sprintComplete:
        case COMMANDS.versionCreate:
        case COMMANDS.componentCreate:
        case 'confluence content labels add': return {};
        default: throw new Error(`unexpected ${op}`);
      }
    },
  };
}

// On Windows the ledger's atomic rename can fail with EPERM while a scanner holds the file; the ledger
// calls are idempotent, so retry them a few times.
function retrying(ledger) {
  return new Proxy(ledger, {
    get(target, prop) {
      const fn = target[prop];
      if (typeof fn !== 'function') return fn;
      return (...args) => {
        for (let attempt = 0; ; attempt += 1) {
          try { return fn.apply(target, args); } catch (err) {
            if (err?.code !== 'EPERM' || attempt >= 8) throw err;
          }
        }
      };
    },
  });
}

export async function seedingSetup(site = memorySite()) {
  const ledger = retrying(createLedger({ path: join(mkdtempSync(join(tmpdir(), 'pa-seeding-')), 'ledger.json'), siteUrl: SITE_URL }).load());
  const scenarios = await loadScenarios('test-env/scenarios');
  const all = Object.values(scenarios.styles);
  return {
    site, ledger, scenarios, all,
    jira: createJiraSeeder({ adapter: site, ledger, now: () => new Date('2026-01-01T00:00:00Z') }),
    confluence: () => createConfluenceSeeder({ adapter: site, ledger, config: CONFLUENCE_CONFIG, scenarios }),
    links: createLinkSeeder({ adapter: site, ledger }),
  };
}
