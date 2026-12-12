import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blocksOfView, checkSnapshot, fileNameHints, pickOutline, touchedViews, viewOfRow } from '../src/views.js';
import { frozenHistory } from '../src/analysis-history.js';

// @doppel:begin block=analysis req=R35,R43,R45 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8');
const model = JSON.parse(fixture('model.json'));
const OVERVIEW_SVG = fixture('bike-share.svg');
const RIDING_SVG = fixture('published-v1/bike-share/riding.svg');

// @doppel:req R43 -- a view draws its own blocks and the blocks it shows as context
test('blocksOfView lists own and context blocks', () => {
  const v = blocksOfView(model, 'bike-share/riding');
  assert.deepEqual(v.own.sort(), ['billing', 'pricing', 'reservations', 'ride-service', 'seed-cli']);
  assert.deepEqual(v.context.sort(), ['dock-network', 'http-api', 'maintenance', 'payment-gateway']);
});

// @doppel:req R35,R43 -- the views the change touches, the view of the first changed part first
test('touchedViews orders the views by what the change touches', () => {
  const overview = touchedViews(model, { direct: ['http-api', 'maintenance'], indirect: ['ride-service'] });
  assert.deepEqual(overview.map((v) => v.id), ['bike-share', 'bike-share/riding']);
  assert.deepEqual(overview[0].direct, ['http-api', 'maintenance']);
  assert.deepEqual(overview[1].affected, ['ride-service']);
  const riding = touchedViews(model, { direct: ['reservations'], indirect: ['dock-network'] });
  assert.deepEqual(riding.map((v) => v.id), ['bike-share/riding', 'bike-share']);
  // a part shown only as context does not make a view count
  assert.deepEqual(touchedViews(model, { direct: ['http-api'] }).map((v) => v.id), ['bike-share']);
  // a changed part with an inside view brings that view
  const inside = touchedViews(model, { direct: ['riding'] });
  assert.deepEqual(inside.map((v) => v.id), ['bike-share', 'bike-share/riding']);
  assert.deepEqual(inside[1].inside, ['riding']);
  // a risk on an exchange drawn on a view brings that view
  const byEdge = touchedViews(model, { risks: [{ blocks: [], edges: [{ from: 'ride-service', to: 'billing' }] }] });
  assert.deepEqual(byEdge.map((v) => v.id), ['bike-share/riding']);
  assert.deepEqual(touchedViews(model, {}), []);
});

// @doppel:req R43 -- opening a row moves the diagram to a view that draws its parts
test('viewOfRow keeps the current view when it draws the row, else picks the view that owns its parts', () => {
  const views = touchedViews(model, { direct: ['http-api'], indirect: ['ride-service'] });
  assert.equal(viewOfRow({ blocks: ['http-api'] }, views, 'bike-share/riding'), 'bike-share/riding');
  assert.equal(viewOfRow({ blocks: ['ride-service'] }, views, 'bike-share'), 'bike-share/riding');
  assert.equal(viewOfRow({ blocks: ['nowhere'] }, views, 'bike-share'), 'bike-share');
  assert.equal(viewOfRow({ blocks: [] }, [], null), null);
});

// @doppel:req R45 -- the published diagrams match the approved snapshot: one commit, each diagram showing its view
test('checkSnapshot accepts the published bike-share snapshot', () => {
  const s = checkSnapshot(model, [{ viewId: 'bike-share', svg: OVERVIEW_SVG, pageId: '11', version: 3 }, { viewId: 'bike-share/riding', svg: RIDING_SVG }]);
  assert.equal(s.consistent, true);
  assert.deepEqual(s.warnings, []);
  assert.equal(s.commit, '022b69b3f2190e050c0362df8dfe168df8f2880d');
  assert.equal(s.by, 'Thinh Lam');
  assert.deepEqual(s.views[0], { id: 'bike-share', pageId: '11', version: 3, commit: s.commit });
});

// @doppel:req R45 -- mixed commits, a diagram from another commit, missing or extra parts, a missing diagram
test('checkSnapshot names what does not match, in plain words', () => {
  const m = structuredClone(model);
  m.views[1].approved.commit = 'abcdef1234567';
  const svg = OVERVIEW_SVG.replace('data-block="status-page"', 'data-block="ghost"').replace('<svg ', '<svg data-commit="1111111" ');
  const s = checkSnapshot(m, [{ viewId: 'bike-share', svg }, { viewId: 'bike-share/riding', svg: null }]);
  assert.equal(s.consistent, false);
  // views approved at different times are normal: no warning; the newest approval is the commit
  assert.ok(['022b69b', 'abcdef1'].some((c) => String(s.commit).startsWith(c)));
  assert.deepEqual(s.warnings, [
    'The diagram of Overview is from commit 1111111, the architecture from 022b69b.',
    'The diagram of Overview does not show Status page.',
    'The diagram of Overview shows ghost, which the architecture does not have there.',
    'The diagram of Riding was not found.',
  ]);
  // the same commit, written short on the svg, is no warning
  const same = OVERVIEW_SVG.replace('<svg ', '<svg data-commit="022b69b" ');
  assert.deepEqual(checkSnapshot(model, [{ viewId: 'bike-share', svg: same }]).warnings, []);
  // an svg without data-block ids has nothing to compare
  assert.deepEqual(checkSnapshot(model, [{ viewId: 'bike-share', svg: '<svg><rect/></svg>' }]).warnings, []);
  // a view without approval next to approved ones
  const unapproved = structuredClone(model);
  delete unapproved.views[1].approved;
  assert.deepEqual(checkSnapshot(unapproved, []).warnings, ['Riding is not approved yet. Review and approve in Doppelgeist, then publish.']);
});

// @doppel:req R45 -- a done issue keeps its diagrams; the frozen line says how many
test('frozenHistory mentions the diagrams kept with the analysis', () => {
  const stored = { modelPageVersion: 4, approved: { commit: '022b69b3f2' }, views: [{ id: 'a', svg: 'x' }, { id: 'b', svg: 'y' }, { id: 'c', svg: null }] };
  assert.equal(frozenHistory(stored).line, 'analysed against v4, commit 022b69b, 2 diagrams as they were');
  assert.equal(frozenHistory({ modelPageVersion: 4 }).line, 'analysed against v4');
});

// @doppel:req R53 -- the picker outline: every view, the top one to start in, and the parts that open into a view
test('pickOutline lists every view with its own parts and the parts that open', () => {
  const o = pickOutline(model);
  assert.equal(o.start, 'bike-share');
  assert.deepEqual(o.views.map((v) => v.id), model.views.map((v) => v.id));
  const top = o.views.find((v) => v.id === 'bike-share');
  assert.equal(top.title, 'Overview');
  assert.deepEqual(top.own, model.blocks.filter((b) => b.view === 'bike-share').map((b) => b.id));
  assert.deepEqual(top.opens, [{ block: 'riding', view: 'bike-share/riding' }]);
  // a behaviour view that is not a view of the model does not open
  const withBehaviour = { ...model, blocks: model.blocks.map((b) => (b.id === 'pricing' ? { ...b, detail: 'bike-share/riding/pricing.state' } : b)) };
  assert.ok(pickOutline(withBehaviour).views.every((v) => v.opens.every((x) => x.block !== 'pricing')));
  assert.deepEqual(pickOutline({}), { start: null, views: [] });
});

// @doppel:req R53 -- a file name hints at a part by its words, never by the issue key or words like "screen"
test('fileNameHints finds parts in the words of file names', () => {
  const files = [{ filename: 'BIKE-5-terminal-screen.png' }];
  assert.deepEqual(fileNameHints(model, files), [{ id: 'dock-terminals', name: 'Dock terminals', quote: 'BIKE-5-terminal-screen.png', why: 'file name' }]);
  assert.deepEqual(fileNameHints(model, files, [{ id: 'dock-terminals' }]), []);
  assert.deepEqual(fileNameHints(model, [{ filename: 'image-20261212-0815.png' }, { filename: 'screenshot.jpg' }]), []);
  assert.deepEqual(fileNameHints(model, [{ filename: 'reservation_expired.png' }]).map((h) => h.id), ['reservations']);
  assert.ok(fileNameHints(model, [{ filename: 'dock-slot-photo.jpg' }]).length <= 3);
  assert.deepEqual(fileNameHints(model, []), []);
});

// @doppel:end block=analysis
