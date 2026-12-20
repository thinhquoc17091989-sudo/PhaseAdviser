import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { EVENTS, focusOf, nextFilter, rowsOfBlock, svgTextOf } from '../src/diagram-focus.js';

// @doppel:begin block=issue-panel req=R42,R43 design=codegeist-phase-advisor/evidence/analysis

const rows = [
  { id: 'open:SEC-1', state: 'open', blocks: ['http-api', 'status-page'], edges: ['status-page->http-api'] },
  { id: 'open:VER-2', state: 'open', blocks: ['riding'], edges: [] },
  { id: 'handled:SEC-3', state: 'handled', blocks: ['http-api'], edges: [] },
];

// @doppel:req R43 -- a click on a block filters; the same block again or a click outside the blocks shows all
test('nextFilter toggles a block and clears on a click outside', () => {
  assert.equal(nextFilter(null, 'http-api'), 'http-api');
  assert.equal(nextFilter('http-api', 'riding'), 'riding');
  assert.equal(nextFilter('http-api', 'http-api'), null);
  assert.equal(nextFilter('http-api', null), null);
});

// @doppel:req R43 -- a selected row focuses its blocks and links; else the filter block and its links; else nothing
test('focusOf: the selected row wins over the filter; no focus without either', () => {
  assert.equal(focusOf({ rows }), null);
  const row = focusOf({ rows, selected: 'open:SEC-1', filter: 'riding' });
  assert.deepEqual([...row.blocks].sort(), ['http-api', 'status-page']);
  assert.equal(row.edgeHit(['http-api->status-page', 'status-page->http-api']), true);
  assert.equal(row.edgeHit(['riding->payment-gateway']), false);
  const block = focusOf({ rows, filter: 'riding' });
  assert.deepEqual([...block.blocks], ['riding']);
  assert.equal(block.edgeHit(['maintenance->riding']), true);
  assert.equal(block.edgeHit(['http-api->status-page']), false);
});

test('rowsOfBlock lists open rows unless all are asked for', () => {
  assert.deepEqual(rowsOfBlock(rows, 'http-api').map((r) => r.id), ['open:SEC-1']);
  assert.deepEqual(rowsOfBlock(rows, 'http-api', { all: true }).map((r) => r.id), ['open:SEC-1', 'handled:SEC-3']);
});

// @doppel:req R42 -- the frame reads the overlay data URI (UTF-8) or plain SVG text
test('svgTextOf decodes the overlay data URI and passes SVG text through', () => {
  const svg = '<svg><text>Ühlen · Straße</text></svg>';
  assert.equal(svgTextOf(`data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`), svg);
  assert.equal(svgTextOf(svg), svg);
  assert.equal(svgTextOf('https://example.com/x.svg'), null);
  assert.equal(svgTextOf(null), null);
});

test('event names are distinct and prefixed by the app', () => {
  const names = Object.values(EVENTS);
  assert.equal(new Set(names).size, names.length);
  for (const n of names) assert.match(n, /^phase-advisor:/);
});

// The bundle is committed so `forge deploy` needs no build step; this fails when the source changed without `npm run build:frame`.
test('the committed frame bundle matches its source (run npm run build:frame)', async () => {
  const entry = new URL('../src/frame/diagram-frame.js', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1');
  const out = await build({
    entryPoints: [entry], bundle: true, format: 'iife', target: 'es2020', minify: true, legalComments: 'none', write: false, logLevel: 'silent',
  });
  const committed = readFileSync(new URL('../static/diagram/diagram.js', import.meta.url), 'utf8');
  assert.equal(out.outputFiles[0].text, committed);
});

test('the frame page loads its script and stylesheet and has the expand button', () => {
  const html = readFileSync(new URL('../static/diagram/index.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="diagram\.js"><\/script>/);
  assert.match(html, /<link rel="stylesheet" href="diagram\.css">/);
  assert.match(html, /id="expand"/);
  assert.match(html, /id="diagram"/);
});

// @doppel:end block=issue-panel

test('a part is highlighted on its outline, also when it is a cylinder (a store) and not a box', () => {
  const css = readFileSync(new URL('../static/diagram/diagram.css', import.meta.url), 'utf8');
  const src = readFileSync(new URL('../src/frame/diagram-frame.js', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /rect:first-of-type/);
  assert.match(css, /svg\.pick g\[data-block\]\.picked > \.shape \{ fill: #CCE0FF/);
  assert.match(src, /:scope > rect, :scope > path/);
});
