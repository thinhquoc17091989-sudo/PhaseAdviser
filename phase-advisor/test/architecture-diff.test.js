import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffModels } from '../src/architecture-diff.js';

// @doppel:begin block=architecture-diff req=R45 design=codegeist-phase-advisor/evidence/analysis

const blk = (id, extra = {}) => ({ id, name: id.toUpperCase(), requirements: [], code: [], tests: [], ...extra });
const edge = (from, to, verb) => ({ from, to, verb });

// @doppel:req R45 -- an edge verb change from "· HTTP" to "· HTTPS, signed" is reported with old and new text
test('edge verb change HTTP to HTTPS, signed is reported as changed', () => {
  const before = { blocks: [blk('a'), blk('b')], edges: [edge('a', 'b', 'orders · HTTP')] };
  const after = { blocks: [blk('a'), blk('b')], edges: [edge('a', 'b', 'orders · HTTPS, signed')] };
  const d = diffModels(before, after);
  assert.deepEqual(d.edges.changed, [{ from: 'a', to: 'b', verb: { old: 'orders · HTTP', new: 'orders · HTTPS, signed' } }]);
  assert.deepEqual(d.edges.added, []);
  assert.deepEqual(d.edges.removed, []);
  assert.equal(d.empty, false);
});

// @doppel:req R45 -- blocks added are listed
test('added block is reported', () => {
  const d = diffModels({ blocks: [blk('a')], edges: [] }, { blocks: [blk('a'), blk('b')], edges: [] });
  assert.deepEqual(d.blocks.added.map((b) => b.id), ['b']);
  assert.deepEqual(d.blocks.removed, []);
  assert.equal(d.empty, false);
});

// @doppel:req R45 -- blocks removed are listed
test('removed block is reported', () => {
  const d = diffModels({ blocks: [blk('a'), blk('b')], edges: [] }, { blocks: [blk('a')], edges: [] });
  assert.deepEqual(d.blocks.removed.map((b) => b.id), ['b']);
  assert.deepEqual(d.blocks.added, []);
});

// @doppel:req R45 -- blocks changed list the fields that differ with old and new values
test('changed block reports name and code changes only', () => {
  const before = { blocks: [blk('a', { code: ['x.js'] })], edges: [] };
  const after = { blocks: [blk('a', { name: 'Renamed', code: ['x.js', 'y.js'] })], edges: [] };
  const d = diffModels(before, after);
  assert.equal(d.blocks.changed.length, 1);
  assert.equal(d.blocks.changed[0].id, 'a');
  assert.deepEqual(Object.keys(d.blocks.changed[0].changes).sort(), ['code', 'name']);
  assert.deepEqual(d.blocks.changed[0].changes.name, { old: 'A', new: 'Renamed' });
});

// @doppel:req R45 -- an empty diff is flagged when nothing changed, whatever the list order
test('identical models, reordered, give an empty diff', () => {
  const m1 = { blocks: [blk('a'), blk('b')], edges: [edge('a', 'b', 'v')] };
  const m2 = { model: { blocks: [blk('b'), blk('a')], edges: [edge('a', 'b', 'v')] } };
  const d = diffModels(m1, m2);
  assert.equal(d.empty, true);
  assert.deepEqual(d.blocks, { added: [], removed: [], changed: [] });
  assert.deepEqual(d.edges, { added: [], removed: [], changed: [] });
  assert.equal(diffModels(null, undefined).empty, true);
});

// @doppel:end block=architecture-diff
