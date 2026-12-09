import { readFileSync } from 'node:fs';
import { MARKER } from './ledger.js';

// @doppel:begin block=object-checker req=R106,R110,R111 design=phase-advisor-test-env/verification
// Object checker: through twg read commands only (via twg-adapter) it checks that every expected project,
// issue, status item, page, domain space and link (the cross-domain link included) exists and carries the
// PA-TEST marker. It names every missing object and never stops at the first failure: a read that fails
// marks only the objects it was meant to cover. Read commands confirmed with `twg <command> --help`:
//   jira space query --key <k> (repeat) --expand description --limit
//   jira workitem query --jql <jql> --fields labels,status --limit
//   jira workitem link query --issue-id <key>          jira workitem changelog query --issue-id <key>
//   jira workitem get --id <key> --remote-links --fields summary
//   confluence space list --keys a,b --limit 250       confluence content get <id>
// What to check comes from the expected-results file (projects, issue keys, cross-domain links) and from the
// ledger file (spaces, pages, links, status transitions): the ledger holds ids only, no credential.

export const COMMANDS = {
  projectQuery: 'jira space query',
  issueQuery: 'jira workitem query',
  linkQuery: 'jira workitem link query',
  changelogQuery: 'jira workitem changelog query',
  issueGet: 'jira workitem get',
  spaceList: 'confluence space list',
  pageGet: 'confluence content get',
};

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const CHUNK = 50;
const quote = (s) => `"${String(s).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
const text = (v) => JSON.stringify(v ?? '').toLowerCase();

// Depth-first list of every object in an answer, so the checker does not depend on one envelope shape.
function objects(value, out = []) {
  if (Array.isArray(value)) value.forEach((v) => objects(v, out));
  else if (value && typeof value === 'object') {
    out.push(value);
    Object.values(value).forEach((v) => objects(v, out));
  }
  return out;
}

const labelsOf = (o) => {
  const raw = o.labels ?? o.fields?.labels ?? [];
  return (Array.isArray(raw) ? raw : [raw]).map((l) => (typeof l === 'string' ? l : l?.name)).filter(Boolean);
};
const titleOf = (o) => String(o?.title ?? o?.name ?? o?.page?.title ?? '');

function chunks(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

function readLedgerState(ledger) {
  if (!ledger) return {};
  try {
    return JSON.parse(readFileSync(ledger.path, 'utf8'));
  } catch {
    return {};
  }
}

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter    twg-adapter (or the fake); only read commands are sent
 * @param {object} [options.ledger]            ledger from src/ledger.js (its file lists spaces, pages, links, transitions)
 * @param {object} [options.state]             ledger state object, instead of reading the ledger file
 * @param {string} [options.marker]            default PA-TEST
 * @param {object} [options.fallbacks]         fallbacks from preflight ({ linkTypes })
 */
export function createObjectChecker({ adapter, ledger, state, marker = MARKER, fallbacks = {} }) {
  const cmd = COMMANDS;

  // @doppel:req R106,R110 -- one list of what must exist: expected-results file plus ledger entries
  function expectedObjects(expected, st) {
    const issueKeys = new Map(); // ref or key -> key
    for (const [ref, key] of Object.entries(st.issues ?? {})) issueKeys.set(ref, String(key));
    for (const p of expected.problems ?? []) if (p.issueKey) issueKeys.set(p.issueRef ?? p.issueKey, p.issueKey);

    const projects = new Set([
      ...(expected.styles ?? []).map((s) => s.projectKey),
      ...Object.values(st.projects ?? {}).map(String),
    ].filter(Boolean));

    const pages = new Map(Object.entries(st.pages ?? {}).map(([ref, id]) => [ref, String(id)]));
    const spaces = new Map(Object.entries(st.spaces ?? {}).map(([ref, key]) => [ref, String(key)]));

    const statusItems = (st.transitions ?? [])
      .filter((t) => t.kind === 'status' && t.key)
      .map((t) => ({ key: t.key, from: t.from, to: t.to }));

    const links = [];
    for (const l of st.links ?? []) {
      if (l.kind === 'issue-link') links.push({ kind: 'link', type: l.type, from: issueKeys.get(l.from), to: issueKeys.get(l.to), label: `${l.type} ${l.from} -> ${l.to}` });
      else if (l.kind === 'parent') links.push({ kind: 'parent', from: issueKeys.get(l.child), to: issueKeys.get(l.parent), label: `parent ${l.child} -> ${l.parent}` });
      // @doppel:req R106 -- a parent the hierarchy did not allow is expected as a trace link between the same two issues
      else if (l.kind === 'parent-fallback') links.push({ kind: 'link', type: l.linkType, from: issueKeys.get(l.child), to: issueKeys.get(l.parent), label: `${l.linkType} ${l.child} -> ${l.parent}` });
      else if (l.kind === 'page-link') links.push({ kind: 'page-link', page: pages.get(l.page), issue: issueKeys.get(l.issue), label: `page ${l.page} -> issue ${l.issue}` });
    }
    const cross = [];
    for (const c of expected.crossDomainLinks ?? []) {
      cross.push({ kind: 'cross-domain link', type: c.type, from: c.fromKey ?? issueKeys.get(c.fromRef), to: c.toKey ?? issueKeys.get(c.toRef), label: `${c.type} ${c.fromRef} -> ${c.toRef}` });
    }
    return { issueKeys, projects: [...projects], pages, spaces, statusItems, links, cross };
  }

  // Run one read; a failure is returned as data so the other checks go on.
  async function read(op, flags) {
    try {
      return { answer: await adapter.run(op, flags) };
    } catch (err) {
      return { error: `${err?.operation ?? op} failed (exit ${err?.exitStatus ?? '?'})` };
    }
  }

  // @doppel:req R106,R110 -- every expected project exists and carries the marker
  async function checkProjects(keys, report) {
    for (const key of keys) {
      const r = await read(cmd.projectQuery, { key: [key], expand: 'description', limit: 5 });
      report.checked += 1;
      if (r.error) { report.missing.push({ kind: 'project', name: key, reason: `unreadable: ${r.error}` }); continue; }
      const found = objects(r.answer).find((o) => String(o.key ?? '').toUpperCase() === key.toUpperCase());
      if (!found) report.missing.push({ kind: 'project', name: key, reason: 'not found' });
      else if (!JSON.stringify(found).includes(marker)) report.missing.push({ kind: 'project', name: key, reason: `marker ${marker} missing` });
    }
  }

  // @doppel:req R106,R110 -- every expected issue exists and carries the marker label
  async function checkIssues(keys, report) {
    for (const group of chunks(keys, CHUNK)) {
      const r = await read(cmd.issueQuery, { jql: `key in (${group.map(quote).join(', ')})`, fields: 'summary,labels,status', limit: 1000 });
      report.checked += group.length;
      if (r.error) { for (const k of group) report.missing.push({ kind: 'issue', name: k, reason: `unreadable: ${r.error}` }); continue; }
      const byKey = new Map(objects(r.answer).filter((o) => typeof o.key === 'string' && ISSUE_KEY.test(o.key)).map((o) => [o.key, o]));
      for (const k of group) {
        const o = byKey.get(k);
        if (!o) report.missing.push({ kind: 'issue', name: k, reason: 'not found' });
        else if (!labelsOf(o).includes(marker)) report.missing.push({ kind: 'issue', name: k, reason: `label ${marker} missing` });
      }
    }
  }

  // @doppel:req R106,R110 -- every domain space and the process space exists and its name carries the marker
  async function checkSpaces(spaces, report) {
    const keys = [...new Set(spaces.values())];
    if (keys.length === 0) return;
    const r = await read(cmd.spaceList, { keys: keys.join(','), limit: 250 });
    report.checked += keys.length;
    if (r.error) { for (const k of keys) report.missing.push({ kind: 'space', name: k, reason: `unreadable: ${r.error}` }); return; }
    const all = objects(r.answer);
    for (const k of keys) {
      const o = all.find((x) => String(x.key ?? '').toUpperCase() === k.toUpperCase());
      if (!o) report.missing.push({ kind: 'space', name: k, reason: 'not found' });
      else if (!titleOf(o).startsWith(marker)) report.missing.push({ kind: 'space', name: k, reason: `name lacks the ${marker} prefix` });
    }
  }

  // @doppel:req R106,R110 -- every expected page exists and its title carries the marker prefix
  async function checkPages(pages, report) {
    for (const [ref, id] of pages) {
      const r = await read(cmd.pageGet, { args: [id] });
      report.checked += 1;
      const name = `${ref} (${id})`;
      if (r.error) { report.missing.push({ kind: 'page', name, reason: `unreadable: ${r.error}` }); continue; }
      const page = objects(r.answer).find((o) => titleOf(o));
      if (!page) report.missing.push({ kind: 'page', name, reason: 'not found' });
      else if (!titleOf(page).startsWith(marker)) report.missing.push({ kind: 'page', name, reason: `title lacks the ${marker} prefix` });
    }
  }

  // @doppel:req R106 -- every driven status item shows in the issue changelog
  async function checkStatusItems(items, report) {
    const byKey = new Map();
    for (const it of items) byKey.set(it.key, [...(byKey.get(it.key) ?? []), it]);
    for (const [key, list] of byKey) {
      const r = await read(cmd.changelogQuery, { issueId: key });
      for (const it of list) {
        report.checked += 1;
        const name = `${key}: ${it.from} -> ${it.to}`;
        if (r.error) report.missing.push({ kind: 'status item', name, reason: `unreadable: ${r.error}` });
        else if (!text(r.answer).includes(String(it.to).toLowerCase())) report.missing.push({ kind: 'status item', name, reason: 'not in the changelog' });
      }
    }
  }

  // @doppel:req R106,R110 -- issue, parent and cross-domain links exist; page links appear in the issue's remote links
  async function checkLinks(links, report) {
    const cache = new Map();
    const cached = (op, flags, id) => {
      const k = `${op}|${id}`;
      if (!cache.has(k)) cache.set(k, read(op, flags));
      return cache.get(k);
    };
    for (const l of links) {
      report.checked += 1;
      if (l.kind === 'page-link') {
        if (!l.issue || !l.page) { report.missing.push({ kind: 'page link', name: l.label, reason: 'an end is not in the ledger' }); continue; }
        const r = await cached(cmd.issueGet, { id: [l.issue], remoteLinks: true, fields: 'summary' }, l.issue);
        if (r.error) report.missing.push({ kind: 'page link', name: l.label, reason: `unreadable: ${r.error}` });
        else if (!JSON.stringify(r.answer).includes(l.page)) report.missing.push({ kind: 'page link', name: l.label, reason: 'issue has no link to the page' });
        continue;
      }
      if (!l.from || !l.to) { report.missing.push({ kind: l.kind, name: l.label, reason: 'an end has no issue key' }); continue; }
      const direct = await cached(cmd.linkQuery, { issueId: l.from }, l.from);
      if (direct.error) { report.missing.push({ kind: l.kind, name: `${l.label} (${l.from} -> ${l.to})`, reason: `unreadable: ${direct.error}` }); continue; }
      let found = JSON.stringify(direct.answer).includes(l.to);
      if (!found && l.kind !== 'parent') {
        // A fallback link type can run the other way; look at the target's links too.
        const back = await cached(cmd.linkQuery, { issueId: l.to }, l.to);
        found = !back.error && JSON.stringify(back.answer).includes(l.from);
      }
      if (!found && l.kind === 'parent') {
        const child = await cached(cmd.issueGet, { id: [l.from], fields: 'parent' }, `${l.from}:parent`);
        found = !child.error && JSON.stringify(child.answer).includes(l.to);
      }
      if (!found) report.missing.push({ kind: l.kind, name: `${l.label} (${l.from} -> ${l.to})`, reason: 'link not found' });
    }
  }

  // @doppel:req R106,R110,R111 -- check everything, collect every missing object, never stop at the first failure
  async function check(expected) {
    const st = state ?? readLedgerState(ledger);
    const want = expectedObjects(expected ?? {}, st);
    const report = { ok: true, checked: 0, missing: [], names: [], fallbackLinkTypes: fallbacks.linkTypes ?? {} };

    await checkProjects(want.projects, report);
    await checkIssues([...new Set(want.issueKeys.values())], report);
    await checkSpaces(want.spaces, report);
    await checkPages(want.pages, report);
    await checkStatusItems(want.statusItems, report);
    await checkLinks([...want.links, ...want.cross], report);

    report.names = report.missing.map((m) => `${m.kind} ${m.name}: ${m.reason}`);
    report.ok = report.missing.length === 0;
    return report;
  }

  return { check };
}
// @doppel:end block=object-checker
