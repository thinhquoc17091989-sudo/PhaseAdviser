import { test } from 'node:test';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import { ago, withLookupCache } from '../src/lookup-cache.js';
import { DEFAULT_REFRESH_MINUTES, REFRESH_CHOICES, REFRESH_LABEL } from '../src/refresh-choices.js';
import { createIssuePanelResolvers } from '../src/issue-panel-resolvers.js';
import { createSettingsStore, DEFAULT_PROJECT_SETTINGS, isValidProjectSettings } from '../src/settings.js';
import { validateSettingsInput } from '../src/settings-resolvers.js';

// The panel holds its Confluence lookups for the time the project chose (docs/ai-strategy.html, Refresh).

const SEARCH = '/wiki/rest/api/content/search?limit=25&cql=label%3D%22lessons-learnt%22';
const CHILDREN = '/wiki/api/v2/pages/10/children?limit=50';
const BODY = '/wiki/api/v2/pages/10?body-format=atlas_doc_format';

const mapStore = () => {
  const m = new Map();
  return { m, get: async (k) => m.get(k), set: async (k, v) => { m.set(k, v); } };
};
const reply = (data, status = 200) => ({ ok: status < 400, status, json: async () => data });

/** A client whose Confluence answers come from `answer(path)` and are counted. */
function counting(answer) {
  const calls = [];
  return { calls, jira: async () => reply({}), confluence: async (path, init) => { calls.push(path); return answer(path, init); } };
}
const found = (n = 1) => ({ results: Array.from({ length: n }, (_, i) => ({ id: String(i + 1), version: { number: 1 } })) });

test('a held lookup is answered from the store until its time is up', async () => {
  const store = mapStore();
  let t = 1_000_000;
  const client = counting(() => reply(found(2)));
  const make = () => withLookupCache(client, { store, scope: 'acc-1', ttlMs: 15 * 60000, now: () => t });

  const first = make();
  assert.deepEqual(await (await first.confluence(SEARCH)).json(), found(2));
  assert.equal(client.calls.length, 1);
  assert.equal(first.lookupInfo().held, 0, 'the first read is live');

  t += 14 * 60000;
  const second = make();
  const hit = await second.confluence(SEARCH);
  assert.equal(hit.ok, true);
  assert.deepEqual(await hit.json(), found(2));
  assert.equal(client.calls.length, 1, 'no call to Confluence within the time');
  assert.equal(second.lookupInfo().held, 1);
  assert.equal(second.lookupInfo().cachedAt, 1_000_000);

  t += 2 * 60000; // 16 minutes in
  const third = make();
  await third.confluence(SEARCH);
  assert.equal(client.calls.length, 2, 'asked again after 15 minutes');
  assert.equal(third.lookupInfo().held, 0);
});

test('refresh asks Confluence anyway and keeps the new answer', async () => {
  const store = mapStore();
  let t = 5000;
  let n = 1;
  const client = counting(() => reply(found(n)));
  const make = (refresh) => withLookupCache(client, { store, scope: 'a', ttlMs: 3600e3, refresh, now: () => t });
  await make(false).confluence(SEARCH);
  n = 3; // a lesson was added meanwhile
  assert.equal((await (await make(false).confluence(SEARCH)).json()).results.length, 1, 'held: the old list');
  assert.equal((await (await make(true).confluence(SEARCH)).json()).results.length, 3, 'refresh: the new list');
  assert.equal((await (await make(false).confluence(SEARCH)).json()).results.length, 3, 'and it is the one held now');
  assert.equal(client.calls.length, 2);
});

test('"every time the panel opens" holds nothing', async () => {
  const store = mapStore();
  const client = counting(() => reply(found()));
  const held = withLookupCache(client, { store, scope: 'a', ttlMs: 0 });
  await held.confluence(SEARCH);
  await held.confluence(SEARCH);
  assert.equal(client.calls.length, 2);
  assert.equal(store.m.size, 0);
});

test('only searches and child lists are held; page bodies, writes and failures are not', async () => {
  const store = mapStore();
  const client = counting((path, init) => (path === '/boom' ? reply({}, 500) : reply({ body: 1, results: [{ id: '1' }] })));
  const held = withLookupCache(client, { store, scope: 'a', ttlMs: 3600e3 });
  await held.confluence(BODY);
  await held.confluence(BODY);
  await held.confluence('/wiki/api/v2/pages', { method: 'POST', body: '{}' });
  await held.confluence('/wiki/api/v2/pages', { method: 'POST', body: '{}' });
  assert.equal(client.calls.length, 4, 'bodies and writes always go to Confluence');
  await held.confluence('/boom');
  await held.confluence(CHILDREN);
  await held.confluence(CHILDREN);
  assert.equal(client.calls.filter((p) => p === CHILDREN).length, 1, 'the child list is held');
  assert.equal(store.m.size, 1, 'only the child list was stored');
});

test('an empty list is not held, so a new page or lesson shows at the next open', async () => {
  const store = mapStore();
  let list = [];
  const client = counting(() => reply({ results: list }));
  const held = () => withLookupCache(client, { store, scope: 'a', ttlMs: 3600e3 });
  await held().confluence(SEARCH);
  list = [{ id: '7', version: { number: 1 } }];
  assert.equal((await (await held().confluence(SEARCH)).json()).results.length, 1);
  assert.equal(client.calls.length, 2);
});

test('what one person found is not given to another', async () => {
  const store = mapStore();
  const client = counting(() => reply(found()));
  const as = (scope) => withLookupCache(client, { store, scope, ttlMs: 3600e3 });
  await as('acc-1').confluence(SEARCH);
  await as('acc-2').confluence(SEARCH);
  await as('acc-1').confluence(SEARCH);
  assert.equal(client.calls.length, 2, 'acc-2 asked for itself; acc-1 was answered from the store');
});

test('a broken store or an entry from the future costs only a read', async () => {
  const client = counting(() => reply(found()));
  const broken = { get: async () => { throw new Error('down'); }, set: async () => { throw new Error('down'); } };
  const held = withLookupCache(client, { store: broken, scope: 'a', ttlMs: 3600e3 });
  assert.equal((await (await held.confluence(SEARCH)).json()).results.length, 1);
  const store = mapStore();
  const future = withLookupCache(client, { store, scope: 'a', ttlMs: 3600e3, now: () => 100 });
  await future.confluence(SEARCH);
  const [key] = [...store.m.keys()];
  store.m.set(key, { ...store.m.get(key), at: 99_999_999 });
  await future.confluence(SEARCH);
  assert.equal(client.calls.length, 3, 'an entry dated after now is not trusted');
});

test('ago says it in minutes and hours', () => {
  assert.equal(ago(20_000), 'less than a minute');
  assert.equal(ago(60_000), '1 minute');
  assert.equal(ago(12 * 60000), '12 minutes');
  assert.equal(ago(60 * 60000), '1 hour');
  assert.equal(ago(3.5 * 3600e3), '3 hours');
});

// ---------------------------------------------------------------- the setting

test('the choices are a fixed list with a label each, and 15 minutes is the default', () => {
  assert.deepEqual([...REFRESH_CHOICES], [0, 15, 60, 180, 1440]);
  for (const m of REFRESH_CHOICES) assert.ok(REFRESH_LABEL[m], `a label for ${m}`);
  assert.equal(DEFAULT_REFRESH_MINUTES, 15);
  assert.equal(DEFAULT_PROJECT_SETTINGS.refreshMinutes, 15);
});

test('refreshMinutes must be one of the choices', () => {
  assert.equal(validateSettingsInput({ refreshMinutes: 60 }).value.refreshMinutes, 60);
  assert.equal(validateSettingsInput({ refreshMinutes: 0 }).value.refreshMinutes, 0);
  assert.match(validateSettingsInput({ refreshMinutes: 30 }).error, /one of: 0, 15, 60, 180, 1440/);
  assert.match(validateSettingsInput({ refreshMinutes: '60' }).error, /one of/);
  assert.equal(isValidProjectSettings({ ...DEFAULT_PROJECT_SETTINGS, refreshMinutes: 7 }), false);
});

test('a project that never chose gets 15 minutes; a stored choice is read back', async () => {
  const data = new Map();
  const kvs = { get: async (k) => data.get(k), set: async (k, v) => { data.set(k, v); } };
  const store = createSettingsStore({ kvs });
  assert.equal((await store.getProjectSettings('BIKE')).refreshMinutes, 15);
  data.set('project-settings:BIKE', { enabled: true, mode: 'post', postGeneric: false, evidenceScope: 'project', cooldownMinutes: 30, maxPostsPerHour: 20, agingThresholds: {} });
  assert.equal((await store.getProjectSettings('BIKE')).refreshMinutes, 15, 'settings saved before this setting existed');
  await store.saveProjectSettings('BIKE', { ...(await store.getProjectSettings('BIKE')), refreshMinutes: 180 });
  assert.equal((await store.getProjectSettings('BIKE')).refreshMinutes, 180);
});

// ---------------------------------------------------------------- the panel resolver

function panelSetup({ minutes = 60, t0 = 1_000_000 } = {}) {
  let t = t0;
  const store = mapStore();
  const client = counting(() => reply(found(2)));
  const settingsStore = { getProjectSettings: async () => ({ refreshMinutes: minutes }) };
  const resolvers = createIssuePanelResolvers({
    client, settingsStore, now: () => t,
    reviewState: { lookups: store },
    // stands in for the analysis: it reads one held lookup and returns a panel
    getCrRisks: async (key, deps) => { await deps.client.confluence(SEARCH); await deps.client.jira('/rest/api/3/issue/x'); return { status: 'ok', issueKey: key }; },
  });
  const req = (payload, accountId = 'acc-1') => ({ context: { extension: { issue: { key: 'BIKE-4' } }, accountId }, payload });
  return { resolvers, client, req, advance: (ms) => { t += ms; } };
}

test('the panel line tells how long ago the held lookups were read, and Refresh now reads again', async () => {
  const { resolvers, client, req, advance } = panelSetup({ minutes: 60 });
  const first = await resolvers.getPanel(req());
  assert.equal(first.ok, true);
  assert.deepEqual(first.panel.lookups, { readAgo: null, everyMinutes: 60 }, 'the first open read everything live: "read just now"');
  advance(12 * 60000);
  const second = await resolvers.getPanel(req());
  assert.deepEqual(second.panel.lookups, { readAgo: '12 minutes', everyMinutes: 60 });
  assert.equal(client.calls.length, 1, 'the second open did not ask Confluence');
  const refreshed = await resolvers.getPanel(req({ refresh: true }));
  assert.equal(client.calls.length, 2, 'Refresh now asked Confluence again');
  assert.deepEqual(refreshed.panel.lookups, { readAgo: null, everyMinutes: 60 }, 'after Refresh: "read just now", and Refresh stays');
});

test('after the chosen time the panel reads again; "every time" never holds', async () => {
  const hourly = panelSetup({ minutes: 60 });
  await hourly.resolvers.getPanel(hourly.req());
  hourly.advance(61 * 60000);
  await hourly.resolvers.getPanel(hourly.req());
  assert.equal(hourly.client.calls.length, 2);

  const always = panelSetup({ minutes: 0 });
  await always.resolvers.getPanel(always.req());
  await always.resolvers.getPanel(always.req());
  assert.equal(always.client.calls.length, 2);
  assert.equal((await always.resolvers.getPanel(always.req())).panel.lookups.readAgo, null);
});

test('an unreadable setting falls back to 15 minutes', async () => {
  let t = 1000;
  const store = mapStore();
  const client = counting(() => reply(found()));
  const resolvers = createIssuePanelResolvers({
    client, now: () => t, reviewState: { lookups: store },
    settingsStore: { getProjectSettings: async () => { throw new Error('storage down'); } },
    getCrRisks: async (key, deps) => { await deps.client.confluence(SEARCH); return { status: 'ok', issueKey: key }; },
  });
  const req = { context: { extension: { issue: { key: 'BIKE-4' } }, accountId: 'a' } };
  await resolvers.getPanel(req);
  t += 10 * 60000;
  assert.equal((await resolvers.getPanel(req)).panel.lookups.everyMinutes, 15);
  assert.equal(client.calls.length, 1);
});

// ---------------------------------------------------------------- the settings page

/** Bundles settings-page.jsx with plain-string stand-ins for the Forge components, as the panel test does. */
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
    plugins: [{
      name: 'forge-stubs',
      setup(b) {
        b.onResolve({ filter: /^@forge\/(react|bridge)$/ }, (a) => ({ path: a.path, namespace: 'stub' }));
        b.onLoad({ filter: /.*/, namespace: 'stub' }, (a) => ({ contents: stubs[a.path], loader: 'js' }));
      },
    }],
  });
  return import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString('base64')}`);
}

const SOURCES = {
  architecture: { connected: true, title: 'Bike share architecture', version: 4, views: 3, parts: 16, requirements: 9 },
  lessons: { pages: 5, labels: ['lessons-learnt'], spaces: ['BIKE'] },
  code: { repoUrl: '' },
  knowledge: { pages: 12, spaces: null },
};

test('the refresh tab offers the fixed list, in order, with the default marked', async () => {
  const { refreshOptions } = await loadSettingsModule();
  assert.deepEqual(refreshOptions().map((o) => o.value), ['0', '15', '60', '180', '1440']);
  assert.deepEqual(refreshOptions().map((o) => o.label), ['Every time the panel opens', 'Every 15 minutes (default)', 'Every hour', 'Every 3 hours', 'Once a day']);
  assert.ok(refreshOptions().every((o) => o.name === 'refresh-minutes'));
});

test('the summary line: refresh, sources connected, packs on, and a tag per source not set up', async () => {
  const { summaryOf, packsOn, tabLabels, SettingsSummary, sourceCards } = await loadSettingsModule();
  assert.equal(packsOn({ security: true, custom: [{ pack: 'x', on: true }, { pack: 'y', on: false }] }, ['impact', 'verification', 'interfaces']), 5);
  assert.equal(packsOn({ security: false, custom: [] }), 3);

  const waiting = summaryOf({ minutes: 60, sources: null, packs: { security: false, custom: [] } });
  assert.deepEqual(waiting, { refresh: 'every hour', connected: null, total: null, packsOn: 3, warnings: [] });
  assert.deepEqual(tabLabels(waiting), ['Refresh', 'Knowledge', 'Rule packs', 'Example']);

  const s = summaryOf({ minutes: 15, sources: SOURCES, packs: { security: true, custom: [] } });
  assert.equal(s.refresh, 'every 15 minutes');
  assert.equal(s.total, 4);
  assert.equal(s.packsOn, 4);
  assert.ok(s.warnings.some((w) => /^Code: not set up$/.test(w)), s.warnings.join(' | '));
  assert.equal(s.connected + s.warnings.length, 4);
  assert.deepEqual(tabLabels(s), ['Refresh', `Knowledge (${s.connected}/4)`, 'Rule packs', 'Example']);

  const tree = SettingsSummary({ summary: s });
  const text = JSON.stringify(tree);
  assert.match(text, /every 15 minutes/);
  assert.match(text, /sources connected/);
  assert.match(text, /4 rule packs on/);
  assert.match(text, /Code: not set up/);

  // before the check: four placeholder cards in a fixed order
  assert.deepEqual(sourceCards(null, true).map((c) => [c.id, c.lines[0]]), [['architecture', 'Checking...'], ['lessons', 'Checking...'], ['code', 'Checking...'], ['knowledge', 'Checking...']]);
  assert.deepEqual(sourceCards(SOURCES).map((c) => c.id), ['architecture', 'lessons', 'code', 'knowledge']);
});

/** Expands function components into { type, props, children } nodes, as the panel test does. */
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
const words = (nodes) => { const out = []; walkTree(nodes, (n) => { if (n.type === '#text') out.push(n.text); }); return out.join(' | '); };

const CHECKED = {
  architecture: { connected: true, title: 'Bike Share architecture', version: 4, views: 3, parts: 16, requirements: 19, behaviourViews: 3, link: '/wiki/arch', approved: { commit: '87e7028abcdef', by: 'Thinh Lam', at: '2026-12-13T09:00:00Z' } },
  lessons: { pages: 5, labels: ['lessons-learnt'], issues: 0, examples: ['Lesson: Dock count wrong after a terminal reboot', 'Lesson: Reservation expired while the rider stood at the dock', 'Lesson: Bike unlocked without a stored ride', 'Lesson: Ride charged twice after a payment timeout', 'Lesson: Same bike booked by two riders'] },
  code: { connected: true, repoUrl: 'https://github.com/team/BikeShare', files: 14, partsWithCode: 12, issuesWithCode: 0, commit: '87e7028abcdef', commitLink: 'https://github.com/team/BikeShare/commit/87e7028abcdef' },
  knowledge: { spaces: null },
};

test('a source card: facts as a label list, three lesson titles and "and 2 more", dots for where each piece comes from', async () => {
  const { SourceCard, sourceCards } = await loadSettingsModule();
  const [arch, lessons, code] = sourceCards(CHECKED);
  const a = expandTree(SourceCard({ card: arch }));
  const at = words(a);
  assert.match(at, /Page \| Bike Share architecture \| · version 4/);
  assert.match(at, /Holds \| 3 views · 16 parts · 19 requirements · 3 parts with an inside view/);
  assert.match(at, /Approved \| Thinh Lam · 13 Dec 2026 · commit 87e7028/);
  assert.equal(findAll(a, 'Link')[0].props.href, '/wiki/arch', 'the page name is a link');
  assert.equal(findAll(a, 'Heading')[0].props.size, 'xsmall');
  assert.equal(findAll(a, 'Box')[0].props.xcss.height, '100%', 'the card fills its row');
  // no source lozenge that could be cut: the name is text next to a dot
  assert.equal(findAll(a, 'Lozenge').length, 1, 'only the state');
  assert.match(at, /Confluence \| approved page, published by Doppelgeist/);

  const l = expandTree(SourceCard({ card: lessons }));
  const lt = words(l);
  assert.equal(findAll(l, 'ListItem').length, 3);
  assert.match(lt, /Dock count wrong after a terminal reboot/);
  assert.doesNotMatch(lt, /Lesson:/, 'no prefix on each title');
  assert.match(lt, /and 2 more/);
  assert.match(lt, /Found \| 5 pages in all spaces \| · 0 resolved Jira issues/);

  const c = expandTree(SourceCard({ card: code }));
  const ct = words(c);
  assert.match(ct, /Repository \| team\/BikeShare/);
  assert.match(ct, /Linked work \| No issue has linked commits or pull requests yet/);
  assert.match(ct, /Opens at \| approved commit \| 87e7028/);
  assert.match(ct, /Teamwork Graph \| who changed a part, and when: not connected yet/);
  assert.doesNotMatch(ct, /\(not connected\)/, 'not said twice');
  // a connected source has a filled dot, one not connected a hollow one
  const dots = findAll(c, 'Box').filter((b) => b.props.xcss?.width === '8px');
  assert.deepEqual(dots.map((d) => d.props.backgroundColor ?? 'hollow'), ['color.background.success.bold', 'color.background.success.bold', 'color.background.success.bold', 'hollow']);
  // before the check: a status fact
  assert.match(words(expandTree(SourceCard({ card: sourceCards(null, true)[0] }))), /Status \| Checking\.\.\./);
});

test('the check line and the lesson labels', async () => {
  const { checkLine, checkedAgo, labelList, sourceCards } = await loadSettingsModule();
  assert.equal(checkedAgo(10_000), 'just now');
  assert.equal(checkedAgo(2 * 60000), '2 minutes ago');
  assert.equal(checkedAgo(65 * 60000), '1 hour ago');
  assert.equal(checkLine({ checkedAt: 1000, cards: sourceCards(CHECKED), now: 1000 + 2 * 60000 }), 'Checked 2 minutes ago · all 4 connected');
  const missing = sourceCards({ ...CHECKED, code: { repoUrl: '', files: 0 } });
  assert.equal(checkLine({ checkedAt: 0, cards: missing, now: 0 }), 'Checked just now · 3 of 4 connected');
  assert.equal(checkLine({ checkedAt: null, cards: missing }), null);
  assert.equal(checkLine({ checkedAt: 0, cards: sourceCards(null, true) }), null, 'not while checking');
  assert.deepEqual(labelList(' lessons-learnt, postmortem,, retro '), ['lessons-learnt', 'postmortem', 'retro']);
});
