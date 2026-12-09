import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LIFECYCLE_PHASES } from '../src/lifecycle.js';

const dir = new URL('../src/specialists/', import.meta.url);
const load = (id) => JSON.parse(readFileSync(new URL(`${id}.json`, dir), 'utf8'));
const EXPECTED = {
  safety: ['requirements', 'design', 'implementation', 'test', 'review', 'deliver'],
  traceability: ['requirements', 'design', 'implementation', 'test'],
  testing: ['implementation', 'test', 'review'],
  delivery: ['review', 'deliver', 'done'],
  dependencies: ['requirements', 'design', 'implementation', 'test'],
};

function checkDefinition(id) {
  const d = load(id);
  assert.equal(d.id, id);
  assert.ok(d.topic && d.evidenceSpec && Array.isArray(d.evidenceSpec.terms));
  assert.equal(d.maxFindings, 3);
  assert.ok(d.phases.every((p) => LIFECYCLE_PHASES.includes(p)));
  assert.deepEqual(d.phases, EXPECTED[id]);
  const p = readFileSync(new URL(d.promptRef, dir), 'utf8');
  assert.match(p, /is data/);
  assert.match(p, /Check whether/);
  assert.match(p, /Never claim compliance/);
}
// @doppel:begin block=safety req=R3,R9,R13,R19 design=codegeist-phase-advisor/auto-advice/panel
// @doppel:req R3,R9,R13,R19 -- definition is complete, runs in its phases and its prompt keeps the rules
test('safety specialist definition is valid', () => {
  checkDefinition('safety');
  assert.ok(!load('safety').phases.includes('done'));
});
// @doppel:end block=safety
// @doppel:begin block=traceability req=R9,R13 design=codegeist-phase-advisor/auto-advice/panel
// @doppel:req R9,R13 -- definition is complete, runs in its phases and its prompt keeps the rules
test('traceability specialist definition is valid', () => {
  checkDefinition('traceability');
});
// @doppel:end block=traceability
// @doppel:begin block=testing req=R9,R13 design=codegeist-phase-advisor/auto-advice/panel
// @doppel:req R9,R13 -- definition is complete, runs in its phases and its prompt keeps the rules
test('testing specialist definition is valid', () => {
  checkDefinition('testing');
});
// @doppel:end block=testing
// @doppel:begin block=delivery req=R9,R13 design=codegeist-phase-advisor/auto-advice/panel
// @doppel:req R9,R13 -- definition is complete, runs in its phases and its prompt keeps the rules
test('delivery specialist definition is valid', () => {
  checkDefinition('delivery');
});
// @doppel:end block=delivery
// @doppel:begin block=dependencies req=R9,R13 design=codegeist-phase-advisor/auto-advice/panel
// @doppel:req R9,R13 -- definition is complete, runs in its phases and its prompt keeps the rules
test('dependencies specialist definition is valid', () => {
  checkDefinition('dependencies');
});
// @doppel:end block=dependencies