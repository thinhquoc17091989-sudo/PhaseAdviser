// @doppel:begin block=link-seeder req=R103,R104,R105,R110,R111 design=phase-advisor-test-env/seeding
// Link and traceability seeder. Everything goes through twg-adapter (flags checked with `twg <cmd> --help`):
//   jira workitem link workitem --id <from> --target-id <to> --link-type-id <name>
//   jira workitem update --id <child> --parent <parent>
//   jira workitem link page --id <issue> --page <page id>
//   confluence content labels add --id <page id> --label <label>      (page property: marker and kind labels)
// All issue, page and link data comes from the scenario files; issue keys and page ids come from the ledger.
// Teamwork Graph relations are derived from these Jira and Confluence objects, never written.

export const PAGE_MARKER_LABEL = 'pa-test';

const GENERIC_ONLY = 'generic-only';
// Fallback link types whose direction is the reverse of the scenario link ("A depends on B" is "B Blocks A").
const REVERSED_FALLBACKS = { 'depends on': new Set(['Blocks']) };

/**
 * @param {object} options
 * @param {{run: Function}} options.adapter   twg-adapter (or the fake)
 * @param {object} options.ledger             ledger instance (lookup, recordLink, hasLink)
 * @param {{linkTypes?: object}} [options.fallbacks]  fallbacks from preflight
 */
export function createLinkSeeder({ adapter, ledger, fallbacks = {} }) {
  const linkFallbacks = fallbacks.linkTypes ?? {};

  function issueKey(ref) { return ledger.lookup('issues', ref); }
  function pageId(ref) { return ledger.lookup('pages', ref); }
  // The jira seeder records { kind: 'parent-fallback', child, parent, linkType } when it left the parent out.
  function parentFallback(child, parent) {
    return ledger.listMarkedIds?.().links?.find((l) => l.kind === 'parent-fallback' && l.child === child && l.parent === parent);
  }

  // Run one write unless the ledger already holds it. Returns 'created', 'existing' or 'skipped'.
  async function once(entry, ids, write) {
    if (ledger.hasLink(entry)) return 'existing';
    if (ids.some((id) => id === undefined)) return 'skipped';
    await write();
    ledger.recordLink(entry);
    return 'created';
  }

  async function issueLink(result, type, fromRef, toRef) {
    const from = issueKey(fromRef);
    const to = issueKey(toRef);
    const name = linkFallbacks[type] ?? type;
    const [src, dst] = REVERSED_FALLBACKS[type]?.has(name) ? [to, from] : [from, to];
    const outcome = await once({ kind: 'issue-link', type, from: fromRef, to: toRef }, [from, to], () =>
      adapter.run('link', { id: src, targetId: [dst], linkTypeId: name }));
    tally(result, outcome, `issue link ${type} ${fromRef} -> ${toRef}`);
  }

  async function parentLink(result, childRef, parentRef) {
    const child = issueKey(childRef);
    const parent = issueKey(parentRef);
    const outcome = await once({ kind: 'parent', child: childRef, parent: parentRef }, [child, parent], () =>
      adapter.run('jira workitem update', { id: child, parent }));
    tally(result, outcome, `parent link ${childRef} -> ${parentRef}`);
  }

  async function pageIssueLink(result, pageRef, issueRef) {
    const page = pageId(pageRef);
    const issue = issueKey(issueRef);
    // @doppel:req R105 -- a page link that already exists (the ledger lost it) is adopted, not a stop
    const outcome = await once({ kind: 'page-link', page: pageRef, issue: issueRef }, [page, issue], async () => {
      try {
        await adapter.run('jira workitem link page', { id: issue, page });
      } catch (err) {
        const remote = await adapter.run('jira workitem get', { id: [issue], remoteLinks: true, fields: 'summary' }).catch(() => undefined);
        if (!remote || !JSON.stringify(remote).includes(String(page))) throw err;
      }
    });
    tally(result, outcome, `page link ${pageRef} -> ${issueRef}`);
  }

  async function pageProperty(result, pageRef, label) {
    const page = pageId(pageRef);
    const outcome = await once({ kind: 'page-property', page: pageRef, label }, [page], () =>
      adapter.run('confluence content labels add', { id: page, label }));
    tally(result, outcome, `page property ${label} on ${pageRef}`);
  }

  function tally(result, outcome, what) {
    if (outcome === 'created') result.created += 1;
    else if (outcome === 'existing') result.existing += 1;
    else result.skipped.push(`${what}: object not in the ledger`);
  }

  // @doppel:req R104,R110 -- issue links, parent links and the cross-domain link; Ad hoc and the generic-only case stay unlinked
  async function seedIssueLinks(result, style, scenario, all) {
    if (style === 'adhoc') return;
    const generic = new Set(scenario.issues.filter((i) => i.plantedProblem?.id === GENERIC_ONLY).map((i) => i.ref));
    for (const issue of scenario.issues) {
      if (generic.has(issue.ref)) continue;
      if (issue.parentRef && !generic.has(issue.parentRef)) {
        // @doppel:req R104 -- a parent the hierarchy does not allow was replaced by a trace link when the issue was created
        const fallback = parentFallback(issue.ref, issue.parentRef);
        if (fallback) await issueLink(result, fallback.linkType, issue.ref, issue.parentRef);
        else await parentLink(result, issue.ref, issue.parentRef);
      }
      for (const link of issue.links ?? []) {
        if (generic.has(link.toRef) || link.crossDomain) continue; // cross-domain links are made below
        await issueLink(result, link.type, issue.ref, link.toRef);
      }
    }
    // Cross-domain links: both ends must be issues of different projects.
    for (const link of scenario.crossDomainLinks ?? []) {
      const target = all[link.toStyle];
      const known = target?.issues?.some((i) => i.ref === link.toRef);
      if (!known || target.projectKey === scenario.projectKey) {
        result.skipped.push(`cross-domain link ${link.fromRef} -> ${link.toRef}: target is not an issue of another project`);
        continue;
      }
      await issueLink(result, link.type, link.fromRef, link.toRef);
    }
  }

  // @doppel:req R103,R110 -- page-to-issue links stay inside the page's own project; page properties mark every page
  async function seedPageLinks(result, style, scenario, shared) {
    const own = new Set(scenario.issues.map((i) => i.ref));
    const generic = new Set(scenario.issues.filter((i) => i.plantedProblem?.id === GENERIC_ONLY).map((i) => i.ref));
    const domainPages = scenario.domainSpace?.pages ?? [];
    const wanted = new Map();
    const add = (pageRef, issueRef) => {
      if (generic.has(issueRef)) return;
      if (!own.has(issueRef)) {
        result.skipped.push(`page link ${pageRef} -> ${issueRef}: issue is not in project ${scenario.projectKey}`);
        return;
      }
      wanted.set(`${pageRef}|${issueRef}`, [pageRef, issueRef]);
    };
    for (const page of domainPages) for (const issueRef of page.issueRefs ?? []) add(page.ref, issueRef);
    for (const issue of scenario.issues) {
      for (const pageRef of issue.pageRefs ?? []) {
        if (domainPages.some((p) => p.ref === pageRef)) add(pageRef, issue.ref);
      }
    }
    // Process pages (shared space) are referenced from V-model, Hybrid, Scrum and Kanban, never from Ad hoc.
    if (style !== 'adhoc') {
      const processRefs = new Set(shared.pages.map((p) => p.ref));
      for (const l of scenario.processPageLinks ?? []) {
        if (processRefs.has(l.pageRef)) add(l.pageRef, l.issueRef);
      }
    }
    for (const [pageRef, issueRef] of wanted.values()) await pageIssueLink(result, pageRef, issueRef);

    for (const page of domainPages) {
      await pageProperty(result, page.ref, PAGE_MARKER_LABEL);
      if (page.kind) await pageProperty(result, page.ref, `pa-${page.kind}`);
    }
  }

  // @doppel:req R105,R111 -- repeatable: ledger links are skipped; every created link is recorded after success
  async function seed({ shared, styles }) {
    const result = { created: 0, existing: 0, skipped: [] };
    for (const [style, scenario] of Object.entries(styles)) {
      await seedIssueLinks(result, style, scenario, styles);
      await seedPageLinks(result, style, scenario, shared);
    }
    return result;
  }

  return { seed };
}
// @doppel:end block=link-seeder
