import assert from 'node:assert/strict';
import { test } from 'node:test';

import { inferPhase } from '../src/phase.js';
import { buildKnowledgeCql, buildSimilarIssuesJql, extractKeywords, sanitizeTerm } from '../src/query.js';
import { rankSimilarIssues } from '../src/rank.js';

// @doppel:begin block=context-actions req=R1,R20 design=codegeist-phase-advisor/evidence
// @doppel:req R1 -- status names map to the seven phases
test('inferPhase maps common status names', () => {
  const cases = {
    'To Do': 'requirements',
    'Impact Analysis': 'requirements',
    'In Progress': 'implementation',
    'In Development': 'implementation',
    'In Test': 'test',
    'QA Verification': 'test',
    'In Review': 'review',
    'Code Review': 'review',
    'In Design': 'design',
    'Ready for Release': 'deliver',
    Done: 'done',
    Closed: 'done',
  };
  for (const [statusName, phase] of Object.entries(cases)) {
    assert.equal(inferPhase({ statusName }).phase, phase, statusName);
  }
});

test('inferPhase falls back to the status category and marks it unsure', () => {
  const result = inferPhase({ statusName: 'Pending vendor', statusCategoryKey: 'indeterminate' });
  assert.equal(result.phase, 'implementation');
  assert.equal(result.confident, false);
});

test('inferPhase reports unknown rather than guessing', () => {
  assert.equal(inferPhase({ statusName: 'Parking lot' }).phase, 'unknown');
});

test('inferPhase honours a valid user override only', () => {
  assert.equal(inferPhase({ statusName: 'To Do', override: 'test' }).phase, 'test');
  assert.equal(inferPhase({ statusName: 'To Do', override: 'bogus' }).phase, 'requirements');
});

// @doppel:req R20 -- fixed order: override, profile map per issue type, name pattern, category, unknown
test('inferPhase follows the fixed decision order and reports its source and layer', () => {
  const profileMap = { byIssueType: { 'Test Case': { Ready: 'review' } }, statuses: { Parked: 'design' } };
  const base = { statusName: 'Ready', statusCategoryKey: 'new', issueType: 'Test Case', profileMap };
  assert.deepEqual(
    (({ phase, source, layer }) => ({ phase, source, layer }))(inferPhase({ ...base, override: 'deliver' })),
    { phase: 'deliver', source: 'override', layer: 'custom' },
  );
  assert.equal(inferPhase(base).source, 'profile-map');
  assert.equal(inferPhase(base).phase, 'review');
  assert.equal(inferPhase({ ...base, issueType: 'Story' }).source, 'status-category');
  assert.equal(inferPhase({ ...base, profileMap: undefined, statusName: 'In Test' }).source, 'name-pattern');
  assert.equal(inferPhase({ statusName: 'Parked', profileMap }).phase, 'design');
  assert.equal(inferPhase({ statusName: 'Parking lot' }).source, 'unknown');
});

test('inferPhase maps old phase names in overrides and profile maps through LifecycleModel', () => {
  assert.equal(inferPhase({ statusName: 'x', override: 'development' }).phase, 'implementation');
  assert.equal(inferPhase({ statusName: 'Parked', profileMap: { statuses: { Parked: 'testing' } } }).phase, 'test');
});

test('inferPhase decides the issue layer from hierarchy, name or profile mapping', () => {
  assert.equal(inferPhase({ statusName: 'To Do', hierarchyLevel: 1 }).layer, 'epic');
  assert.equal(inferPhase({ statusName: 'To Do', issueType: 'Sub-task' }).layer, 'sub-task');
  assert.equal(inferPhase({ statusName: 'To Do', issueType: 'Requirement' }).layer, 'custom');
  assert.equal(inferPhase({ statusName: 'To Do', issueType: 'Requirement', layerMap: { Requirement: 'epic' } }).layer, 'epic');
});
// @doppel:end block=context-actions
test('sanitizeTerm removes characters that could break out of a query string', () => {
  assert.equal(sanitizeTerm('NvM" OR project = X --'), 'NvM OR project X --');
  assert.equal(sanitizeTerm('a\\"b'), 'a b');
});

test('extractKeywords drops stop words and short words and caps the count', () => {
  const words = extractKeywords('Fix the NvM buffer overflow when writing large blocks after reset');
  assert.deepEqual(words, ['buffer', 'overflow', 'writing', 'large', 'blocks', 'reset']);
  assert.ok(!words.includes('when') && !words.includes('after') && !words.includes('nvm'));
});

test('buildSimilarIssuesJql is bounded, excludes the source and escapes input', () => {
  const jql = buildSimilarIssuesJql({
    issueKey: 'auto-12',
    components: ['COM', 'Nv"M'],
    labels: ['memory'],
    keywords: ['overflow'],
  });
  assert.match(jql, /^statusCategory = Done AND key != "AUTO-12" AND \(/);
  assert.match(jql, /component in \("COM", "Nv M"\)/);
  assert.match(jql, /labels in \("memory"\)/);
  assert.match(jql, /summary ~ "overflow"/);
  assert.ok(!jql.includes('Nv"M'));
});

test('buildSimilarIssuesJql returns null when there is nothing to match on', () => {
  assert.equal(buildSimilarIssuesJql({ issueKey: 'A-1' }), null);
  assert.equal(buildSimilarIssuesJql({ issueKey: 'A-1', components: ['  '], keywords: ['"'] }), null);
});

test('buildKnowledgeCql needs at least one usable term', () => {
  assert.equal(buildKnowledgeCql([]), null);
  assert.match(buildKnowledgeCql(['COM']), /title ~ "COM" OR text ~ "COM"/);
});

test('rankSimilarIssues orders by evidence and explains each match', () => {
  const source = { components: ['COM'], labels: ['memory'], keywords: ['buffer'], issueType: 'Bug' };
  const candidates = [
    { key: 'A-1', summary: 'Buffer sizing', components: [], labels: [], issueType: 'Task' },
    { key: 'A-2', summary: 'Unrelated', components: ['UI'], labels: [], issueType: 'Bug' },
    { key: 'A-3', summary: 'COM buffer overrun', components: ['COM'], labels: ['memory'], issueType: 'Bug' },
  ];
  const ranked = rankSimilarIssues(source, candidates);

  assert.deepEqual(ranked.map((issue) => issue.key), ['A-3', 'A-1']);
  assert.ok(ranked[0].matchedOn.includes('component: COM'));
  assert.ok(ranked[0].matchedOn.includes('label: memory'));
});
