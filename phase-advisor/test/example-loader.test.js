// The bike-share example in Settings: written as any producer of the exchange format writes it, so the app's own
// model reader finds it; nothing is written to Jira; loading again makes no copies; a project's own architecture wins.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { buildExample, moduleText } from '../scripts/build-example.mjs';
import { EXAMPLE } from '../src/examples/bike-share.js';
import { EXAMPLE_LABEL, architectureBody, exampleCrs, exampleTitle, loadExample, needsConsent, viewBody, viewTitle } from '../src/example-loader.js';
import { ARCHITECTURE_LABEL, createModelReader, extractModelJson, extractSvg, sanitizeSvg, validateModel } from '../src/model-reader.js';
import { LESSON_LABEL, lessonFromBody } from '../src/lessons.js';
import { mapImpact } from '../src/impact-mapper.js';
import { createSettingsResolvers } from '../src/settings-resolvers.js';

/** A Confluence with one space, BIKESPACE: pages, labels, child lists and a CQL search by labels. */
function fakeConfluence({ spaces = { BIKESPACE: '7' } } = {}) {
  const pages = [];
  const calls = [];
  const ok = (body) => ({ ok: true, status: 200, json: async () => body });
  const bad = (status) => ({ ok: false, status, json: async () => ({ message: 'no' }) });
  const confluence = async (path, init = {}) => {
    const method = init.method ?? 'GET';
    calls.push(`${method} ${path.split('?')[0]}`);
    const url = new URL(path, 'https://x.atlassian.net');
    const q = url.searchParams;
    if (url.pathname === '/wiki/api/v2/spaces') return ok({ results: spaces[q.get('keys')] ? [{ id: spaces[q.get('keys')], key: q.get('keys') }] : [] });
    if (url.pathname === '/wiki/api/v2/pages' && method === 'GET') {
      return ok({ results: pages.filter((p) => p.spaceId === q.get('space-id') && p.title === q.get('title')) });
    }
    if (url.pathname === '/wiki/api/v2/pages' && method === 'POST') {
      const b = JSON.parse(init.body);
      if (pages.some((p) => p.spaceId === b.spaceId && p.title === b.title)) return bad(400);
      const page = { id: String(100 + pages.length), spaceId: b.spaceId, title: b.title, parentId: b.parentId ?? null, storage: b.body.value, labels: [], version: { number: 1 }, _links: { webui: `/spaces/X/pages/${100 + pages.length}` } };
      pages.push(page);
      return ok(page);
    }
    let m = /^\/wiki\/rest\/api\/content\/(\d+)\/label$/.exec(url.pathname);
    if (m && method === 'POST') {
      const page = pages.find((p) => p.id === m[1]);
      for (const l of JSON.parse(init.body)) if (!page.labels.includes(l.name)) page.labels.push(l.name);
      return ok({});
    }
    if (url.pathname === '/wiki/rest/api/search') { // the spaces the person can see
      const key = /space = "([^"]+)"/.exec(q.get('cql') ?? '')?.[1];
      return ok({ results: key && spaces[key] ? [{ space: { key } }] : [] });
    }
    if (url.pathname === '/wiki/rest/api/content/search') {
      const cql = q.get('cql');
      if (/space =/.test(cql)) return ok({ results: [] }); // the example's space is not named after the project
      const wanted = [...cql.matchAll(/label = "([^"]+)"/g)].map((x) => x[1]);
      return ok({ results: pages.filter((p) => wanted.every((l) => p.labels.includes(l))).map((p) => ({ id: p.id, title: p.title, version: p.version })) });
    }
    m = /^\/wiki\/api\/v2\/pages\/(\d+)\/children$/.exec(url.pathname);
    if (m) return ok({ results: pages.filter((p) => p.parentId === m[1]).map((p) => ({ id: p.id, title: p.title, version: p.version })) });
    m = /^\/wiki\/api\/v2\/pages\/(\d+)$/.exec(url.pathname);
    if (m) { const p = pages.find((x) => x.id === m[1]); return p ? ok({ id: p.id, version: p.version, body: { storage: { value: p.storage } } }) : bad(404); }
    return bad(404);
  };
  return { client: { confluence, jira: async () => bad(404) }, pages, calls };
}

const memoryKnowledge = (lessonSpaces = []) => {
  let k = { architecture: { source: 'confluence' }, lessons: { spaces: lessonSpaces, labels: ['lessons-learnt'], jira: true }, knowledge: { spaces: [] }, code: { repoUrl: '' } };
  return { getKnowledge: async () => k, saveKnowledge: async (_p, v) => { k = v; return v; }, now: () => k };
};

test('the shipped example matches its sources and names no person', () => {
  const text = readFileSync(new URL('../src/examples/bike-share.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(text, moduleText(buildExample()), 'run node scripts/build-example.mjs');
  assert.ok(EXAMPLE.model.views.every((v) => !v.approved || v.approved.by === 'Example'));
  assert.equal(validateModel(EXAMPLE.model), null);
  assert.deepEqual(Object.keys(EXAMPLE.svgs), EXAMPLE.model.views.map((v) => v.id));
  assert.equal(EXAMPLE.lessons.length, 5);
});

test('each example change request finds its parts by name, without labels', () => {
  const found = exampleCrs().map((cr) => mapImpact({ model: EXAMPLE.model, summary: cr.summary, description: cr.description }).direct.map((d) => d.id));
  assert.deepEqual(found[0], ['billing', 'dock-terminals', 'ride-service', 'status-page']);
  assert.deepEqual(found[1], ['dock-terminals', 'reservations']);
  assert.ok(found[2].includes('technician-page') && found[2].includes('status-page'));
});

test('the page bodies hold model.json and each SVG in a code block, as the reader reads them', () => {
  assert.deepEqual(extractModelJson(architectureBody()), EXAMPLE.model);
  for (const view of EXAMPLE.model.views) {
    const svg = extractSvg(viewBody(EXAMPLE.svgs[view.id]));
    assert.equal(svg, EXAMPLE.svgs[view.id].trim());
    assert.match(sanitizeSvg(svg), /data-block="/);
  }
  // one CDATA section holds each: nothing in the example ends it early
  assert.ok(![JSON.stringify(EXAMPLE.model, null, 2), ...Object.values(EXAMPLE.svgs)].some((x) => x.includes(']]>')));
});

test('loaded once, the app reads the example back: the architecture by its labels, both diagrams, the lessons', async () => {
  const { client, pages, calls } = fakeConfluence();
  const knowledge = memoryKnowledge();
  const reader = createModelReader({ client });
  const r = await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, { client, readModel: (k) => reader.readModel(k), knowledgeStore: knowledge });
  assert.equal(r.ok, true, r.error);
  assert.equal(r.title, exampleTitle('DEMO'));
  assert.equal(r.created.length, 1 + EXAMPLE.model.views.length + 5);
  assert.deepEqual(r.kept, []);
  assert.match(r.link, /^\/wiki\/spaces\/X\/pages\/100$/);
  // nothing goes to Jira
  assert.ok(calls.every((c) => !c.includes('/rest/api/3/')));
  const parent = pages.find((p) => p.title === 'Bike share architecture (DEMO)');
  assert.deepEqual(parent.labels, [ARCHITECTURE_LABEL, 'demo', EXAMPLE_LABEL]);
  // the app's own reader: found by the project label, model and both views
  const current = await reader.readModel('DEMO');
  assert.equal(current.title, 'Bike share architecture (DEMO)');
  assert.deepEqual(current.model.blocks.map((b) => b.id), EXAMPLE.model.blocks.map((b) => b.id));
  for (const view of EXAMPLE.model.views) {
    const page = await reader.readViewSvg('DEMO', view);
    assert.equal(page.title, viewTitle('DEMO', view.id));
    assert.match(page.svg, /data-block="/);
  }
  // the lessons are lesson pages the panel reads
  const lessons = pages.filter((p) => p.labels.includes(LESSON_LABEL));
  assert.equal(lessons.length, 5);
  assert.ok(lessons.every((p) => p.title.startsWith('Lesson: ') && lessonFromBody(p.storage)?.example === true));
  // lessons are read from every space: Knowledge is left as it was
  assert.equal(r.addedToKnowledge, false);
  assert.deepEqual(knowledge.now().lessons.spaces, []);
});

test('loading again makes no copies; a project with its own architecture is refused; a bad space is refused', async () => {
  const { client, pages } = fakeConfluence();
  const reader = createModelReader({ client });
  const deps = { client, readModel: (k) => reader.readModel(k), knowledgeStore: memoryKnowledge() };
  await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, deps);
  const count = pages.length;
  const again = await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, deps);
  assert.equal(again.ok, true);
  assert.deepEqual(again.created, []);
  assert.equal(again.kept.length, count);
  assert.equal(pages.length, count);

  const own = await loadExample({ projectKey: 'SHOP', spaceKey: 'BIKESPACE' }, { ...deps, readModel: async () => ({ title: 'Shop architecture', pageId: '9' }) });
  assert.deepEqual(own, { ok: false, error: 'SHOP already has an architecture: "Shop architecture". The example is for a project without one.' });
  assert.match((await loadExample({ projectKey: 'DEMO', spaceKey: '' }, deps)).error, /Pick a Confluence space/);
  assert.match((await loadExample({ projectKey: 'DEMO', spaceKey: 'NOPE' }, deps)).error, /The space NOPE was not found/);
});

test('a project that reads lessons from chosen spaces gets the example space added', async () => {
  const { client } = fakeConfluence();
  const reader = createModelReader({ client });
  const knowledge = memoryKnowledge(['TEAM']);
  const r = await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, { client, readModel: (k) => reader.readModel(k), knowledgeStore: knowledge });
  assert.equal(r.addedToKnowledge, true);
  assert.deepEqual(knowledge.now().lessons.spaces, ['TEAM', 'BIKESPACE']);
});

test('the app writes, so a space the person cannot see is refused before anything is written', async () => {
  const { client, pages } = fakeConfluence();
  const r = await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, { client, canSee: async () => false, readModel: async () => null, knowledgeStore: memoryKnowledge([]) });
  assert.equal(r.ok, false);
  assert.match(r.error, /cannot see it/);
  assert.equal(pages.length, 0);
});

test('a label the site refuses is an error: a page without its labels is never found', async () => {
  const { client } = fakeConfluence();
  const refusing = { ...client, confluence: async (path, init = {}) => (/\/label$/.test(path.split('?')[0]) && init.method === 'POST'
    ? { ok: false, status: 403, json: async () => ({ message: 'scope does not match' }) }
    : client.confluence(path, init)) };
  const r = await loadExample({ projectKey: 'DEMO', spaceKey: 'BIKESPACE' }, { client: refusing, readModel: async () => null, knowledgeStore: memoryKnowledge([]) });
  assert.equal(r.ok, false);
  assert.match(r.error, /label "Bike share architecture \(DEMO\)"/);
});

test('when the person has not allowed access yet, the error reaches Forge so it can ask; other errors are shown', async () => {
  const consent = Object.assign(new Error('Authentication Required'), { name: 'NEEDS_AUTHENTICATION_ERR', status: 401 });
  assert.equal(needsConsent(consent), true);
  assert.equal(needsConsent(new Error('Authentication Required')), false);
  const asking = { confluence: async () => { throw consent; } };
  await assert.rejects(loadExample({ projectKey: 'DEMO', spaceKey: 'DEMO' }, { client: asking, readModel: async () => null, knowledgeStore: memoryKnowledge([]) }), (e) => e === consent);
  await assert.rejects(loadExample({ projectKey: 'DEMO', spaceKey: 'DEMO' }, { client: asking, readModel: async () => { throw consent; }, knowledgeStore: memoryKnowledge([]) }), (e) => e === consent);
  const broken = { confluence: async () => { throw new Error('network down'); } };
  const r = await loadExample({ projectKey: 'DEMO', spaceKey: 'DEMO' }, { client: broken, readModel: async () => null, knowledgeStore: memoryKnowledge([]) });
  assert.equal(r.ok, false);
  assert.match(r.error, /network down/);
});

test('the resolvers: getExample says there is no architecture yet, loadExample loads it, then getExample knows it', async () => {
  const { client } = fakeConfluence();
  const store = new Map();
  const kvs = { get: async (k) => store.get(k), set: async (k, v) => { store.set(k, v); }, delete: async (k) => { store.delete(k); } };
  const resolvers = createSettingsResolvers({ client, kvs, viewerClient: client });
  const req = (payload = {}) => ({ context: { extension: { project: { key: 'DEMO' } } }, payload });
  const before = await resolvers.getExample(req());
  assert.equal(before.ok, true);
  assert.equal(before.architecture, null);
  assert.equal(before.crs.length, 3);
  const loaded = await resolvers.loadExample(req({ spaceKey: 'BIKESPACE' }));
  assert.equal(loaded.ok, true, loaded.error);
  assert.equal(loaded.crs.length, 3);
  const after = await resolvers.getExample(req());
  assert.deepEqual(after.architecture, { title: 'Bike share architecture (DEMO)', link: '/wiki/pages/viewpage.action?pageId=100', example: true });
  assert.equal((await resolvers.loadExample({ context: {}, payload: { spaceKey: 'BIKESPACE' } })).ok, false);
});

// ---------------------------------------------------------------- the Settings page

async function loadSettingsModule() {
  const names = ['Box', 'Button', 'Heading', 'Inline', 'Label', 'Link', 'List', 'ListItem', 'Lozenge', 'RadioGroup', 'SectionMessage', 'Select', 'Spinner', 'Stack', 'Strong', 'Tab', 'TabList', 'TabPanel', 'Tabs', 'Tag', 'TagGroup', 'Text', 'TextArea', 'Textfield', 'Toggle'];
  const stubs = {
    '@forge/react': `${names.map((n) => `export const ${n} = '${n}';`).join('\n')}\nexport const xcss = (s) => s;\nexport default { render() {} };`,
    '@forge/bridge': 'export const invoke = async () => ({});',
  };
  const result = await build({
    entryPoints: [new URL('../src/settings-page.jsx', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')],
    bundle: true, write: false, format: 'esm', platform: 'node', jsx: 'automatic', logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"test"' },
    plugins: [{ name: 'forge-stubs', setup(b) {
      b.onResolve({ filter: /^@forge\/(react|bridge)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
      b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stubs[a.path], loader: 'js' }));
    } }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}
function expandTree(node) {
  if (node === null || node === undefined || typeof node === 'boolean') return [];
  if (Array.isArray(node)) return node.flatMap(expandTree);
  if (typeof node === 'string' || typeof node === 'number') return [{ type: '#text', text: String(node) }];
  if (typeof node.type === 'function') return expandTree(node.type(node.props));
  const { children, ...props } = node.props ?? {};
  return [{ type: node.type, props, children: expandTree(children) }];
}
const walkTree = (nodes, fn) => nodes.forEach((n) => { fn(n); if (n.children) walkTree(n.children, fn); });
const findAll = (nodes, type) => { const out = []; walkTree(nodes, (n) => { if (n.type === type) out.push(n); }); return out; };
const words = (nodes) => { const out = []; walkTree(nodes, (n) => { if (n.type === '#text') out.push(n.text); }); return out.join(' '); };

test('Settings: an Example tab; a card leads there when the project has no architecture; the steps to try it', async () => {
  const { tabLabels, NoArchitectureCard, TryIt, EXAMPLE_TAB, FORMAT_DOC } = await loadSettingsModule();
  const labels = tabLabels({ connected: null, total: 4 });
  assert.equal(labels[EXAMPLE_TAB], 'Example');
  let opened = false;
  const card = expandTree(NoArchitectureCard({ projectKey: 'DEMO', onExample: () => { opened = true; } }));
  assert.equal(card[0].props.title, 'No architecture for DEMO yet');
  findAll(card, 'Button').find((b) => words(b.children) === 'Load the example…').props.onClick();
  assert.equal(opened, true);
  assert.equal(findAll(card, 'Link')[0].props.href, FORMAT_DOC);
  // the steps, one change request at a time
  let next = 0;
  const steps = expandTree(TryIt({ projectKey: 'DEMO', crs: exampleCrs(), crIndex: 1, onNextCr: () => { next += 1; } }));
  const text = words(steps);
  assert.match(text, /1\. Create an issue in DEMO with this text/);
  assert.ok(text.includes(exampleCrs()[1].summary) && !text.includes(exampleCrs()[0].summary));
  assert.match(text, /2 of 3/);
  findAll(steps, 'Button').find((b) => words(b.children) === 'Show another change request').props.onClick();
  assert.equal(next, 1);
  assert.match(text, /press Refresh in it/);
});
