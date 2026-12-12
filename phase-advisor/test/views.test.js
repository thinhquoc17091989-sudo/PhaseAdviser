import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { blocksOfView, checkSnapshot, touchedViews, viewOfRow } from '../src/views.js';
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
  assert.equal(s.commit, null);
  assert.deepEqual(s.warnings, [
    'The views were approved at different commits: Overview 022b69b, Riding abcdef1.',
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
  assert.deepEqual(checkSnapshot(unapproved, []).warnings, ['Not approved: Riding.']);
});

// @doppel:req R45 -- a done issue keeps its diagrams; the frozen line says how many
test('frozenHistory mentions the diagrams kept with the analysis', () => {
  const stored = { modelPageVersion: 4, approved: { commit: '022b69b3f2' }, views: [{ id: 'a', svg: 'x' }, { id: 'b', svg: 'y' }, { id: 'c', svg: null }] };
  assert.equal(frozenHistory(stored).line, 'analysed against v4, commit 022b69b, 2 diagrams as they were');
  assert.equal(frozenHistory({ modelPageVersion: 4 }).line, 'analysed against v4');
});

// @doppel:end block=analysis
