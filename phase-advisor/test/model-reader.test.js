import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createModelReader, extractModelJson, extractSvg, ModelReaderError, sanitizeSvg, validateModel } from '../src/model-reader.js';

// @doppel:begin block=model-reader req=R38,R45,R50,R53 design=codegeist-phase-advisor/evidence/analysis

const code = (body) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${body}]]></ac:plain-text-body></ac:structured-macro>`;
const MODEL = { schemaVersion: 1, views: [{ id: 'bike', title: 'Bike', svg: 'bike.svg' }], blocks: [], edges: [] };
const ok = (data) => ({ ok: true, status: 200, json: async () => data });

function fakeClient(log = []) {
  return {
    confluence: async (path) => {
      log.push(path);
      const p = decodeURIComponent(path);
      if (p.includes('/content/search')) {
        return p.includes('label = "bike"') ? ok({ results: [{ id: '10', title: 'BIKE architecture', version: { number: 3 } }] }) : ok({ results: [] });
      }
      if (p.includes('/pages/10/children')) return ok({ results: [{ id: '11', title: 'bike', version: { number: 2 } }] });
      if (p.includes('/pages/10?')) return ok({ version: { number: p.includes('version=1') ? 1 : 3 }, body: { storage: { value: code(JSON.stringify(MODEL)) } } });
      if (p.includes('/pages/11?')) return ok({ version: { number: 2 }, body: { storage: { value: code('<svg><g data-block="a"/></svg>') } } });
      return { ok: false, status: 404, json: async () => ({ secret: 'body' }) };
    },
  };
}

test('extracts model.json and the SVG from code blocks', () => {
  assert.deepEqual(extractModelJson(`<p>x</p>${code('{"schemaVersion":1}')}`), { schemaVersion: 1 });
  assert.equal(extractModelJson(code('not json')), null);
  assert.match(extractSvg(code('<svg></svg>')), /^<svg/);
});

test('reads model and view svg as the client, and caches by page id and version', async () => {
  const log = [];
  const store = new Map();
  const cache = { get: (id, v) => store.get(`${id}@${v}`), set: (id, v, val) => store.set(`${id}@${v}`, val) };
  const reader = createModelReader({ client: fakeClient(log), cache });
  const first = await reader.readModel('BIKE');
  assert.equal(first.version, 3);
  assert.equal(first.model.schemaVersion, 1);
  const before = log.filter((p) => p.includes('/pages/10?')).length;
  await reader.readModel('BIKE');
  assert.equal(log.filter((p) => p.includes('/pages/10?')).length, before);
  const view = await reader.readViewSvg('BIKE', MODEL.views[0]);
  assert.equal(view.pageId, '11');
  assert.match(view.svg, /data-block/);
});

// @doppel:req R45 -- every model read carries the latest page version, the approval fields and the page history link
test('returns the latest page version, the approval fields and the history link, also for a former version', async () => {
  const approved = { commit: 'abc1234', at: '2026-12-03', by: 'ana' };
  const withApproval = { ...MODEL, views: [{ ...MODEL.views[0], approved }] };
  const client = {
    confluence: async (path) => (decodeURIComponent(path).includes('/pages/10?')
      ? ok({ version: { number: path.includes('version=1') ? 1 : 3 }, body: { storage: { value: code(JSON.stringify(withApproval)) } } })
      : fakeClient().confluence(path)),
  };
  const reader = createModelReader({ client });
  const latest = await reader.readModel('BIKE');
  assert.equal(latest.latestVersion, 3);
  assert.deepEqual(latest.approved, approved);
  assert.equal(latest.historyPath, '/wiki/pages/viewpreviousversions.action?pageId=10');
  const former = await reader.readModel('BIKE', { version: 1 });
  assert.equal(former.version, 1);
  assert.equal(former.latestVersion, 3);
  assert.equal((await createModelReader({ client: fakeClient() }).readModel('BIKE')).approved, null);
});

test('reads a former version on request', async () => {
  const log = [];
  const r = await createModelReader({ client: fakeClient(log) }).readModel('BIKE', { version: 1 });
  assert.equal(r.version, 1);
  assert.ok(log.some((p) => p.startsWith('/wiki/api/v2/pages/10?body-format=atlas_doc_format&version=1')));
});

test('returns null when no page is found; errors name operation and status, not body', async () => {
  const reader = createModelReader({ client: fakeClient() });
  assert.equal(await reader.readModel('NOPE'), null);
  await assert.rejects(() => reader.findParent('bad key"'), ModelReaderError);
  const failing = createModelReader({ client: { confluence: async () => ({ ok: false, status: 403, json: async () => ({ secret: 'x' }) }) } });
  await assert.rejects(() => failing.findParent('BIKE'), (e) => e.status === 403 && /find parent page in space/.test(e.message) && !/secret/.test(e.message));
  // A thrown platform error keeps its message, so a live failure can be diagnosed.
  const throwing = createModelReader({ client: { confluence: async () => { throw new Error('scope missing'); } } });
  await assert.rejects(() => throwing.findParent('BIKE'), (e) => /request not sent \(scope missing\)/.test(e.message));
});

// ---- Live layout (verified on the demo site, 2026-12-11): v2 API, ADF bodies, view pages share the label ----
const adfBody = (text, language) => JSON.stringify({
  type: 'doc', version: 1,
  content: [
    { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'model.json' }] },
    { type: 'codeBlock', attrs: { language }, content: [{ type: 'text', text }] },
  ],
});
const LIVE_SVG = '<svg xmlns="http://www.w3.org/2000/svg"><g data-block="http-api"><rect width="10" height="10"/></g></svg>';

function liveClient(log = []) {
  return {
    confluence: async (path) => {
      log.push(path);
      const p = decodeURIComponent(path);
      if (p.includes('/content/search')) {
        return ok({ results: p.includes('space = "BIKE"') ? [
          { id: '21', title: 'Bike Share architecture · bike-share/riding', version: { number: 1 } },
          { id: '22', title: 'Bike Share architecture · bike-share', version: { number: 1 } },
          { id: '20', title: 'Bike Share architecture', version: { number: 4 } },
        ] : [] });
      }
      if (p.startsWith('/wiki/api/v2/pages/20/children')) {
        return ok({ results: [
          { id: '21', title: 'Bike Share architecture · bike-share/riding' },
          { id: '22', title: 'Bike Share architecture · bike-share' },
        ] });
      }
      if (p.startsWith('/wiki/api/v2/pages/20?')) return ok({ version: { number: 4 }, body: { atlas_doc_format: { value: adfBody(JSON.stringify(MODEL), 'json'), representation: 'atlas_doc_format' } } });
      if (p.startsWith('/wiki/api/v2/pages/22?')) return ok({ version: { number: 1 }, body: { atlas_doc_format: { value: adfBody(LIVE_SVG, 'xml'), representation: 'atlas_doc_format' } } });
      return { ok: false, status: 404, json: async () => ({}) };
    },
  };
}

// @doppel:req R38 -- parent found by label in the space; view pages with the same label are skipped; ADF code blocks are read
test('reads the live layout: space search, parent without " · ", ADF code blocks, view by title suffix', async () => {
  const log = [];
  const reader = createModelReader({ client: liveClient(log) });
  const parent = await reader.findParent('BIKE');
  assert.deepEqual(parent, { id: '20', title: 'Bike Share architecture', version: 4 });
  const m = await reader.readModel('BIKE');
  assert.deepEqual(m.model, MODEL);
  assert.equal(m.version, 4);
  const v = await reader.readViewSvg('BIKE', 'bike-share');
  assert.equal(v.pageId, '22', 'bike-share must not match bike-share/riding');
  assert.match(v.svg, /data-block="http-api"/);
  assert.ok(log.some((p) => p.startsWith('/wiki/api/v2/pages/20?body-format=atlas_doc_format')));
  assert.ok(!log.some((p) => p.includes('/rest/api/content/2')), 'no v1 page reads');
});

test('extracts code blocks from an ADF body given as a JSON string or an object', () => {
  assert.deepEqual(extractModelJson(adfBody('{"schemaVersion":1}', 'json')), { schemaVersion: 1 });
  assert.deepEqual(extractModelJson(JSON.parse(adfBody('{"schemaVersion":1}', 'json'))), { schemaVersion: 1 });
  assert.match(extractSvg(adfBody(LIVE_SVG, 'xml')), /^<svg/);
  assert.equal(extractModelJson(adfBody('not json', 'json')), null);
});

const pageClient = (modelBody, log = []) => ({
  confluence: async (path) => {
    log.push(path);
    const p = decodeURIComponent(path);
    if (p.includes('/content/search')) return ok({ results: [{ id: '10', title: 'BIKE', version: { number: 1 } }] });
    if (p.includes('/children')) return ok({ results: [] });
    return ok({ version: { number: 1 }, body: { storage: { value: modelBody } } });
  },
});

// @doppel:req R38 -- no architecture pages: parent and view reads return null
test('returns null for a view when the parent has no matching child page', async () => {
  const reader = createModelReader({ client: pageClient(code(JSON.stringify(MODEL))) });
  assert.equal(await reader.readViewSvg('BIKE', 'bike'), null);
  const none = createModelReader({ client: fakeClient() });
  assert.equal(await none.findParent('NOPE'), null);
  assert.equal(await none.readViewSvg('NOPE', 'bike'), null);
});

// @doppel:req R38 -- an invalid or missing model is an error naming the operation, not the content
test('rejects an invalid model and a page without model.json', async () => {
  const bad = createModelReader({ client: pageClient(code('{"schemaVersion":2,"views":[],"blocks":[],"edges":[]}')) });
  await assert.rejects(() => bad.readModel('BIKE'), (e) => e instanceof ModelReaderError && /validate model/.test(e.message) && /schemaVersion/.test(e.message));
  const missing = createModelReader({ client: pageClient('<p>nothing</p>') });
  await assert.rejects(() => missing.readModel('BIKE'), (e) => /read model\.json/.test(e.message));
  assert.match(validateModel({ ...MODEL, blocks: [{ id: 'a', name: 'A', view: 'bike', type: 'bogus', role: 'internal' }] }), /blocks\[0\]\.type/);
});

// @doppel:req R38 -- the version is read from the page and a former version is requested explicitly
test('reports the page version of the current read', async () => {
  const r = await createModelReader({ client: fakeClient() }).readModel('BIKE');
  assert.equal(r.version, 3);
  assert.equal(r.pageId, '10');
});

// @doppel:req R45 -- a cached page version is not fetched again, and a new version is
test('serves a cache hit without reading the page body, and misses on another version', async () => {
  const log = [];
  const store = new Map([['10@3', { pageId: '10', version: 3, title: 'cached', model: MODEL }]]);
  const cache = { get: async (id, v) => store.get(`${id}@${v}`), set: async (id, v, val) => { store.set(`${id}@${v}`, val); } };
  const reader = createModelReader({ client: fakeClient(log), cache });
  assert.equal((await reader.readModel('BIKE')).title, 'cached');
  assert.equal(log.filter((p) => p.includes('/pages/10?')).length, 0);
  const old = await reader.readModel('BIKE', { version: 1 });
  assert.equal(old.version, 1);
  assert.ok(store.has('10@1'));
});

// @doppel:req R50 -- unknown and producer-specific fields are ignored
test('ignores producer-specific attributes', () => {
  const model = {
    ...MODEL, producerX: { a: 1 },
    views: [{ id: 'bike', vendorField: true }],
    blocks: [{ id: 'a', name: 'A', view: 'bike', type: 'component', role: 'internal', 'x-layout': 5, owner: 'team', trustZone: 'dmz' }],
    edges: [{ from: 'a', to: 'a', verb: 'v', protocol: 'HTTPS', extra: [] }],
  };
  assert.equal(validateModel(model), null);
  assert.match(validateModel({ ...model, edges: [{ from: 'a', to: 'a', verb: 'v', data: 'x' }] }), /edges\[0\]\.data/);
});

// @doppel:req R38,R50 -- the bike-share fixture model is accepted
test('accepts the bike-share fixture model', async () => {
  const fixture = readFileSync(new URL('./fixtures/bike-share/model.json', import.meta.url), 'utf8');
  assert.equal(validateModel(JSON.parse(fixture)), null);
  const r = await createModelReader({ client: pageClient(code(fixture)) }).readModel('BIKE');
  assert.ok(r.model.blocks.length > 0);
});

// @doppel:req R38 -- the sanitizer drops active content and external references, keeps data-block
test('sanitizeSvg removes scripts, handlers, foreignObject and external references', () => {
  const dirty = '<svg onload="x()"><script>alert(1)</script><foreignObject><div/></foreignObject>'
    + '<g data-block="a" onclick="y()"><a href="javascript:x"/><use href="https://e.x/a.svg#b"/><use href="#ok"/>'
    + '<rect style="fill:url(http://e.x/p)" fill="url(#g)"/><text>a &amp; b</text></g></svg>';
  const clean = sanitizeSvg(dirty);
  assert.match(clean, /^<svg>/);
  assert.match(clean, /data-block="a"/);
  assert.match(clean, /href="#ok"/);
  assert.match(clean, /fill="url\(#g\)"/);
  assert.match(clean, /a &amp; b/);
  for (const bad of [/script/i, /alert/, /onload/i, /onclick/i, /foreignObject/i, /javascript/i, /e\.x/]) assert.doesNotMatch(clean, bad);
});

// @doppel:req R38 -- the sanitizer returns empty text for input without an svg root and never throws
test('sanitizeSvg returns an empty string without an svg root', () => {
  for (const v of [null, undefined, 5, '', 'plain', '<div>x</div>', '<svg']) assert.doesNotThrow(() => sanitizeSvg(v));
  assert.equal(sanitizeSvg('<g><rect/></g>'), '');
  assert.equal(sanitizeSvg(undefined), '');
});

// @doppel:req R38 -- label halos stay below the text: paint-order is kept
test('sanitizeSvg keeps paint-order, so white label outlines do not cover the text', () => {
  const clean = sanitizeSvg('<svg><text fill="#4a4f5c" stroke="#ffffff" stroke-width="3" paint-order="stroke">unlock</text></svg>');
  assert.match(clean, /paint-order="stroke"/);
});

// @doppel:req R38,R50 -- constraints as Doppelgeist exports them (platform rules without applies) are valid
test('validateModel accepts constraints without applies and rejects a bad applies', () => {
  const base = { schemaVersion: 1, views: [], blocks: [], edges: [] };
  assert.equal(validateModel({ ...base, constraints: [{ id: 'C1', text: 'Plain Node.js, no framework', source: 'architecture/platform.md' }] }), null);
  assert.equal(validateModel({ ...base, constraints: [{ id: 'C1', text: 't', applies: ['a'] }] }), null);
  assert.match(validateModel({ ...base, constraints: [{ id: 'C1', text: 't', applies: 'a' }] }), /applies/);
  assert.match(validateModel({ ...base, constraints: [{ text: 't' }] }), /string id and text/);
});

// @doppel:end block=model-reader
