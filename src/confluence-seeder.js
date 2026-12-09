// @doppel:begin block=confluence-seeder req=R103,R105,R108,R110,R111 design=phase-advisor-test-env/seeding
// Creates the shared process space, one domain space per product domain and their dummy pages,
// only through twg-adapter (`confluence space create`, `confluence content create`).
// Data comes from the scenario files (shared.json and the style files); nothing is hard-coded here.
// Ledger refs: spaces "space:process" and "space:<style>" hold the space key; pages hold the content id.
export const MARKER = 'PA-TEST';
export const DUMMY_STATEMENT = 'DUMMY DATA. This page is invented test data for the Phase Advisor test environment.';
// Page kinds that count as process pages; the Ad hoc domain space may hold none of them.
export const PROCESS_KINDS = new Set(['definition-of-done', 'review-gate-checklist', 'standard', 'process']);

const PROCESS_REF = 'space:process';
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export class ConfluenceSeedError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ConfluenceSeedError';
  }
}

// @doppel:req R105 -- every space name and page title carries the PA-TEST prefix
export function withPrefix(title) {
  return String(title).startsWith(MARKER) ? String(title) : `${MARKER} ${title}`;
}

// @doppel:req R103 -- every page says it is dummy data
export function pageBodyHtml(body) {
  const text = /dummy data/i.test(body ?? '') ? String(body) : `${DUMMY_STATEMENT} ${body ?? ''}`.trim();
  return `<p>${esc(text)}</p>`;
}

// Read results may be an array or wrapped in results / items / content / pages / spaces.
// The real twg answer wraps the payload in data; the test fakes answer without the wrapper.
const payload = (r) => (r && typeof r === 'object' && !Array.isArray(r) && r.data !== undefined && r.data !== null ? r.data : r);
function asList(answer) {
  const result = payload(answer);
  if (Array.isArray(result)) return result;
  for (const k of ['results', 'items', 'content', 'pages', 'spaces']) if (Array.isArray(result?.[k])) return result[k];
  return [];
}
function idOf(answer) {
  const result = payload(answer);
  const id = result?.id ?? result?.contentId ?? result?.content?.id ?? result?.page?.id;
  return id === undefined || id === null ? undefined : String(id);
}

/**
 * @param {object} deps
 * @param {{run:Function}} deps.adapter     twg-adapter (or the fake)
 * @param {object} deps.ledger              ledger from src/ledger.js
 * @param {object} deps.config              { spaceKey, domainSpaceKeys: {style: key} }
 * @param {object} deps.scenarios           { shared, styles: {style: scenario} } from scenario-files
 */
export function createConfluenceSeeder({ adapter, ledger, config, scenarios }) {
  const counts = { spacesCreated: 0, spacesAdopted: 0, spacesSkipped: 0, pagesCreated: 0, pagesAdopted: 0, pagesSkipped: 0 };

  // Ask the ledger, then search by marker on the site; adopt a match, create only when none exists.
  // @doppel:req R105 -- ledger first, then marker search, then create; a second run creates nothing
  async function ensureSpace(ref, key, title, description) {
    if (!key) throw new ConfluenceSeedError(`No space key configured for ${ref}`);
    if (ledger.lookup('spaces', ref) !== undefined) { counts.spacesSkipped += 1; return key; }
    let existing;
    try {
      existing = await adapter.run('confluence space get', { args: [key] });
    } catch {
      existing = undefined; // not found (or unreadable): fall through to create
    }
    if (existing) {
      const found = payload(existing);
      const name = String(found?.name ?? found?.space?.name ?? '');
      if (!name.startsWith(MARKER)) {
        throw new ConfluenceSeedError(`Space ${key} already exists without the ${MARKER} marker; it is not touched`);
      }
      ledger.record('spaces', ref, key);
      counts.spacesAdopted += 1;
      return key;
    }
    await adapter.run('confluence space create', { key, name: withPrefix(title), description, yes: true });
    ledger.record('spaces', ref, key);
    counts.spacesCreated += 1;
    return key;
  }

  // @doppel:req R103,R108 -- pages carry the PA-TEST title prefix and a dummy-data statement
  async function ensurePage(spaceKey, page) {
    if (ledger.lookup('pages', page.ref) !== undefined) { counts.pagesSkipped += 1; return ledger.lookup('pages', page.ref); }
    const title = withPrefix(page.title);
    const listed = asList(await adapter.run('confluence content list', { space: spaceKey, contentType: 'page', limit: 250 }));
    const match = listed.find((p) => p?.title === title);
    if (match && idOf(match) !== undefined) {
      ledger.record('pages', page.ref, idOf(match));
      counts.pagesAdopted += 1;
      return idOf(match);
    }
    const created = await adapter.run('confluence content create', {
      spaceId: spaceKey,
      contentType: 'page',
      title,
      body: pageBodyHtml(page.body),
      format: 'html',
      ackBodyFormats: true,
      yes: true,
    });
    let id = idOf(created);
    if (id === undefined) {
      // The create answer carried no id: find the page we just created by its title.
      const again = asList(await adapter.run('confluence content list', { space: spaceKey, contentType: 'page', limit: 250 }));
      const hit = again.find((p) => p?.title === title);
      id = hit ? idOf(hit) : undefined;
    }
    if (id === undefined) throw new ConfluenceSeedError(`Page ${page.ref} was created but no id came back`);
    ledger.record('pages', page.ref, id);
    counts.pagesCreated += 1;
    return id;
  }

  // @doppel:req R110 -- the Ad hoc domain space holds no process pages
  function checkDomainPages(style, domain) {
    if (domain.processPagesAllowed !== false) return;
    const bad = (domain.pages ?? []).find((p) => PROCESS_KINDS.has(p.kind));
    if (bad) throw new ConfluenceSeedError(`Domain space of ${style} must not hold process pages (${bad.ref})`);
  }

  async function seedProcessSpace() {
    const shared = scenarios.shared;
    const key = await ensureSpace(PROCESS_REF, config.spaceKey, shared.processSpace?.title ?? 'Process_Space',
      'Dummy process pages for the Phase Advisor test environment');
    for (const page of shared.pages) await ensurePage(key, page);
    return key;
  }

  // Scenario files use two shapes: `domainSpace{title,pages}` (V-model, Hybrid, Ad hoc) or
  // `domain{name,spaceTitle}` with top-level `pages` (Scrum, Kanban).
  function domainOf(scenario) {
    if (scenario?.domainSpace) {
      return { ...scenario.domainSpace, name: scenario.productDomain };
    }
    if (scenario?.domain) {
      return { title: scenario.domain.spaceTitle, name: scenario.domain.name, pages: scenario.pages ?? [] };
    }
    return undefined;
  }

  // @doppel:req R110 -- one domain space per product domain, with its own design pages
  async function seedDomainSpace(style) {
    const domain = domainOf(scenarios.styles[style]);
    if (!domain) return undefined;
    checkDomainPages(style, domain);
    const key = await ensureSpace(`space:${style}`, config.domainSpaceKeys?.[style], domain.title,
      `Dummy domain pages for ${domain.name ?? style}`);
    for (const page of domain.pages ?? []) await ensurePage(key, page);
    return key;
  }

  return {
    // @doppel:req R111 -- stops naming the failed space or page; the adapter error carries no body
    async seed({ styles = Object.keys(scenarios.styles) } = {}) {
      const spaces = { process: await seedProcessSpace() };
      for (const style of styles) {
        const key = await seedDomainSpace(style);
        if (key) spaces[style] = key;
      }
      return { spaces, ...counts };
    },
    seedProcessSpace,
    seedDomainSpace,
    get counts() { return { ...counts }; },
  };
}
// @doppel:end block=confluence-seeder
