import test from 'node:test';
import assert from 'node:assert/strict';
import { assessDepth, panelDepth, labelRisks, renderDepth } from '../src/depth.js';

// @doppel:begin block=depth-scorer req=R9,R11,R13,R21,R23,R24 design=codegeist-phase-advisor/evidence
const rich = { similarIssues: 2, processPages: 1, graphRelations: 1, workflowKnown: true, gatesKnown: true };

// @doppel:req R9 -- no evidence is Generic, rich evidence is Deep, topic is carried
test('depth levels follow evidence and carry the topic', () => {
  const none = assessDepth({ similarIssues: 0, processPages: 0, graphRelations: 0, workflowKnown: true });
  assert.equal(none.level, 'Generic');
  assert.ok(none.missing.length > 0);
  const deep = assessDepth({ ...rich, topic: 'safety' });
  assert.equal(deep.level, 'Deep');
  assert.equal(deep.topic, 'safety');
  assert.equal(assessDepth({ ...rich, processPages: 0, similarIssues: 0 }).level, 'Partial');
});

// @doppel:req R9 -- panel depth ignores abstaining specialists
test('panelDepth takes the best non-abstaining level', () => {
  assert.equal(panelDepth([{ level: 'Partial' }, { level: 'Deep', abstained: true }, { level: 'Abstained' }]), 'Partial');
  assert.equal(panelDepth([{ level: 'Deep' }, { level: 'Generic' }]), 'Deep');
  assert.equal(panelDepth([]), 'Generic');
});

// @doppel:req R21,R23,R24 -- style caps and setup prompt
test('unknown, low-confidence and ad hoc styles cap at Partial; completed setup removes the prompt', () => {
  const low = assessDepth(rich, { style: { style: 'scrum', confidence: 0.3 }, setup: { completed: false } });
  assert.equal(low.level, 'Partial');
  assert.ok(low.missing.includes('management style'));
  assert.ok(low.setupPrompt);
  assert.ok(renderDepth(low).includes(low.setupPrompt));
  const done = assessDepth(rich, { style: { style: 'scrum', confidence: 0.3 }, setup: { completed: true } });
  assert.equal(done.level, 'Deep');
  assert.equal(done.setupPrompt, null);
  const adHoc = assessDepth(rich, { style: { style: 'ad-hoc', confidence: 1 }, setup: { completed: true } });
  assert.equal(adHoc.level, 'Partial');
  assert.equal(assessDepth(rich, { style: { style: 'unknown', confidence: 0 } }).level, 'Partial');
  assert.equal(assessDepth(rich, { style: { style: 'scrum', confidence: 0.8 } }).level, 'Deep');
});

// @doppel:req R9,R11 -- generic risks carry no citation
test('labelRisks marks only cited risks org-specific', () => {
  const out = labelRisks(
    [{ text: 'Safety case missing', citation: 'ABC-1' }, { text: 'Add tests' }, { text: 'Fake', citation: 'ZZZ-9' }],
    [{ kind: 'issue', ref: 'ABC-1' }],
  );
  assert.deepEqual(out.map((r) => [r.origin, r.citation]), [['org-specific', 'ABC-1'], ['generic', null], ['generic', null]]);
});
// @doppel:end block=depth-scorer
