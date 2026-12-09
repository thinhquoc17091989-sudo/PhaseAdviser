import test from 'node:test';
import assert from 'node:assert/strict';
import { findGaps } from '../src/gaps.js';
import { loadModel, DEFAULT_MODEL } from '../src/lifecycle.js';

// @doppel:begin block=phase-gap-checker req=R19 design=codegeist-phase-advisor/evidence
const model = loadModel(DEFAULT_MODEL, null, null);

// @doppel:req R19 -- one finding per action with no evidence, naming action and absent kinds
test('no evidence gives one gap per action of the phase', () => {
  const gaps = findGaps(model, 'design', []);
  assert.deepEqual(gaps.map((g) => g.actionId), ['link-design-page', 'check-interfaces']);
  assert.deepEqual(gaps[1].missingEvidence, [{ kind: 'link', name: 'depends on' }]);
  assert.equal(gaps[0].phase, 'design');
});

// @doppel:req R19 -- any matching evidence closes the gap
test('matching evidence removes the gap', () => {
  const gaps = findGaps(model, 'design', [{ kind: 'page', name: 'Design' }]);
  assert.deepEqual(gaps.map((g) => g.actionId), ['check-interfaces']);
});

// @doppel:req R19 -- conditions such as labels:approved, is tested by:done, blocks:none-open
test('conditional evidence names are read as conditions', () => {
  const reqGaps = (found) => findGaps(model, 'requirements', found).map((g) => g.actionId);
  assert.ok(reqGaps([{ kind: 'field', name: 'labels', values: ['x'] }]).includes('approve-requirement'));
  assert.ok(!reqGaps([{ kind: 'field', name: 'labels', values: ['approved'] }]).includes('approve-requirement'));

  const testGaps = (found) => findGaps(model, 'test', found).map((g) => g.actionId);
  assert.ok(testGaps([{ kind: 'link', name: 'is tested by', done: false }]).includes('executions-passed'));
  assert.ok(!testGaps([{ kind: 'link', name: 'is tested by', done: true }]).includes('executions-passed'));

  const delGaps = (found) => findGaps(model, 'deliver', found).map((g) => g.actionId);
  assert.ok(delGaps([{ kind: 'link', name: 'blocks', open: true }]).includes('clear-release-blockers'));
  assert.ok(!delGaps([{ kind: 'link', name: 'blocks', open: false }]).includes('clear-release-blockers'));
});

// @doppel:req R19 -- unknown phase yields nothing, output is deterministic
test('unknown phase gives no gaps and results repeat', () => {
  assert.deepEqual(findGaps(model, 'nope', []), []);
  assert.deepEqual(findGaps(model, 'test', []), findGaps(model, 'test', []));
});
// @doppel:end block=phase-gap-checker
