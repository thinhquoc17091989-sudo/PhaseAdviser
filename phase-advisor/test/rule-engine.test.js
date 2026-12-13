import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  registerCheck, unregisterCheck, validateRule, runRules, loadCorePackRules, loadSecurityPackRules, validateCustomPack, stableRiskId,
} from '../src/rule-engine.js';

// @doppel:begin block=rule-engine req=R40,R45,R51 design=codegeist-phase-advisor/evidence/analysis

const rule = (over = {}) => ({
  id: 'T-1', pack: 'impact', title: 't', check: 'testCheck', params: {}, needs: [], tags: ['S'], severity: 'high',
  focus: '{block} changes.', checks: ['Check {block}.'], ...over,
});
const model = {
  blocks: [
    { id: 'a', name: 'Alpha', view: 'v', tests: [] },
    { id: 'b', name: 'Beta', view: 'v' },
    { id: 'c', name: 'Gamma', view: 'v' },
    { id: 'd', name: 'Delta', view: 'w' },
  ],
  edges: [{ from: 'a', to: 'b', verb: 'sends' }],
};
const withCheck = (fn) => {
  registerCheck('testCheck', fn);
};
const every = ({ model: m }) => m.blocks.map((b) => ({
  block: b.id, facts: [{ text: `fact ${b.id}`, source: { kind: 'model', element: b.id } }, { text: 'cr', source: { kind: 'cr', field: 'summary' } }],
}));

// @doppel:req R40 -- a rule is validated
test('validateRule accepts a good rule and rejects bad ones', () => {
  withCheck(() => []);
  assert.equal(validateRule(rule()), null);
  assert.match(validateRule(rule({ severity: 'x' })), /severity/);
  assert.match(validateRule(rule({ check: 'nope' })), /unknown check/);
  assert.match(validateRule(rule({ tags: 'S' })), /tags/);
  assert.equal(validateRule(rule({ why: 'Because {block} breaks.' })), null);
  assert.match(validateRule(rule({ why: ' ' })), /why/);
  assert.match(validateRule(rule({ why: 3 })), /why/);
  unregisterCheck('testCheck');
});

// @doppel:req R40 -- a rule with a missing needed field is skipped and listed with it
test('skips a rule whose needed field is absent from the whole model', () => {
  withCheck(() => { throw new Error('must not run'); });
  const out = runRules({ model, rules: [rule({ needs: ['block.tests', 'block.privileged'] })] });
  assert.deepEqual(out.skipped, [{ rule: 'T-1', missing: ['block.privileged'] }]);
  assert.equal(out.risks.length, 0);
  unregisterCheck('testCheck');
});

// @doppel:req R51 -- risks carry id, placeholders filled, and sources with page and issue
test('builds risks with filled placeholders and sources', () => {
  withCheck(({ model: m }) => [{ block: 'a', edges: m.edges, facts: [
    { text: 'f', source: { kind: 'model', element: 'a' } }, { text: 'g', source: { kind: 'cr', field: 'summary' } }] }]);
  const out = runRules({ model, issueKey: 'BIKE-3', pageId: '9', version: 4, rules: [rule()] });
  const r = out.risks[0];
  assert.equal(r.id, 'impact:T-1:a>b');
  assert.equal(r.focus, 'Alpha changes.');
  assert.deepEqual(r.checks, ['Check Alpha.']);
  assert.deepEqual(r.facts[0].source, { kind: 'model', pageId: '9', version: 4, element: 'a' });
  assert.deepEqual(r.facts[1].source, { kind: 'cr', issueKey: 'BIKE-3', field: 'summary' });
  assert.deepEqual(r.edges, [{ from: 'a', to: 'b', verb: 'sends' }]);
  unregisterCheck('testCheck');
});

// @doppel:req R45 -- the risk id is <pack>:<rule>:<cited element ids, sorted> and keeps across analyses
test('risk ids are stable: same finding, same id, whatever the order of blocks and edges', () => {
  assert.equal(stableRiskId('impact', 'IMP-1', ['c', 'a', 'a']), 'impact:IMP-1:a,c');
  assert.equal(stableRiskId('interfaces', 'INT-1', ['b', 'a'], ['a>b']), 'interfaces:INT-1:a>b');
  assert.equal(stableRiskId('impact', 'IMP-1', ['x', 'a'], ['a>b']), stableRiskId('impact', 'IMP-1', ['a', 'x'], ['a>b']));
  withCheck(({ model: m }) => [{ block: 'a', blocks: ['c', 'b'], facts: [{ text: 'f', source: { kind: 'model', element: 'a' } }] }]);
  const once = runRules({ model, rules: [rule()], analysedAt: 1 }).risks[0].id;
  withCheck(({ model: m }) => [{ block: 'a', blocks: ['b', 'c'], facts: [{ text: 'f', source: { kind: 'model', element: 'a' } }] }]);
  assert.equal(runRules({ model, rules: [rule()] }).risks[0].id, once);
  assert.equal(once, 'impact:T-1:a,b,c');
  unregisterCheck('testCheck');
});

// @doppel:req R40 -- packs: core always, optional only when enabled
test('optional packs run only when enabled', () => {
  withCheck(every);
  const rules = [rule({ pack: 'security' })];
  assert.equal(runRules({ model, rules }).risks.length, 0);
  assert.equal(runRules({ model, rules, packs: ['security'] }).risks.length, 4);
  unregisterCheck('testCheck');
});

// @doppel:req R40 -- at most two red blocks per view, ties by fewer indirect matches then id
test('colours at most two blocks red per view, the rest amber', () => {
  withCheck(every);
  const impact = { indirect: [{ id: 'a', via: [1, 2] }] };
  const out = runRules({ model, impact, rules: [rule()] });
  assert.deepEqual(out.colours, { a: 'amber', b: 'red', c: 'red', d: 'red' });
  const handled = new Set(['impact:T-1:b']);
  const out2 = runRules({ model, impact: {}, handled, rules: [rule()] });
  assert.equal(out2.colours.a, 'red');
  assert.equal(out2.colours.c, 'red');
  assert.equal(out2.colours.b, 'amber');
  unregisterCheck('testCheck');
});

// @doppel:req R40.5,R40.6 -- security pack: STRIDE tags, SEC-1 to SEC-3, off unless switched on
test('security pack finds plain boundary link, second entry path and missing audit', async () => {
  const { loadSecurityPackRules } = await import('../src/rule-engine.js');
  const m = {
    blocks: [
      { id: 'web', name: 'Web', type: 'ui', role: 'internal', trustZone: 'public' },
      { id: 'adm', name: 'Admin', type: 'component', role: 'internal', trustZone: 'core', privileged: ['delete user'] },
      { id: 'api', name: 'Api', type: 'component', role: 'internal', trustZone: 'core' },
    ],
    edges: [
      { from: 'web', to: 'adm', verb: 'calls · HTTP' },
      { from: 'api', to: 'adm', verb: 'calls', protocol: 'gRPC' },
    ],
  };
  const rules = loadSecurityPackRules();
  assert.deepEqual(rules.map((r) => r.tags), [['S', 'T', 'I'], ['E'], ['R']]);
  assert.equal(runRules({ model: m, rules, cr: { summary: 'x' } }).risks.length, 0);
  const out = runRules({ model: m, rules, packs: ['security'], cr: { summary: 'Change Web login' }, impact: { direct: [{ id: 'adm' }] } });
  assert.deepEqual(out.risks.map((r) => r.rule).sort(), ['SEC-1', 'SEC-2', 'SEC-3']);
  // the security rules look only at the parts the change request changes
  assert.equal(runRules({ model: m, rules, packs: ['security'], cr: { summary: 'Change Web login' }, impact: { direct: [{ id: 'api' }] } }).risks.length, 0);
});
// ------------------------------------------------------------ one hand-written model per rule

const ALL_RULES = [...loadCorePackRules(), ...loadSecurityPackRules()];
const runOne = (id, m, extra = {}) => runRules({
  model: m, rules: ALL_RULES.filter((r) => r.id === id), packs: ['security'], ...extra,
});
const ids = (out) => out.risks.map((r) => r.id);
const direct = (...list) => ({ direct: list.map((id) => ({ id })) });
const blk = (id, over = {}) => ({ id, name: id.toUpperCase(), view: 'v', ...over });

// @doppel:req R40.2 -- IMP-1 names the neighbours of a changed block
test('IMP-1 fires for a changed block with neighbours', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'sends' }] };
  const out = runOne('IMP-1', m, { impact: direct('a') });
  assert.deepEqual(ids(out), ['impact:IMP-1:a>b']);
  assert.deepEqual(out.risks[0].blocks.sort(), ['a', 'b']);
});
// @doppel:req R40.2 -- IMP-1 stays quiet without a changed block
test('IMP-1 does not fire when no block with a neighbour is changed', () => {
  const m = { blocks: [blk('a'), blk('b'), blk('c')], edges: [{ from: 'a', to: 'b', verb: 'sends' }] };
  assert.equal(runOne('IMP-1', m, { impact: direct('c') }).risks.length, 0);
});
// @doppel:req R40.8 -- IMP-1 is skipped when the model has no edges
test('IMP-1 is skipped when edges are missing', () => {
  const out = runOne('IMP-1', { blocks: [blk('a')] }, { impact: direct('a') });
  assert.deepEqual(out.skipped, [{ rule: 'IMP-1', missing: ['edges'] }]);
  assert.equal(out.risks.length, 0);
});

// @doppel:req R40.2 -- IMP-2 flags a changed store used by other blocks
test('IMP-2 fires for a changed store with users', () => {
  const m = { blocks: [blk('s', { type: 'store' }), blk('a', { type: 'component' })], edges: [{ from: 'a', to: 's', verb: 'writes' }] };
  const out = runOne('IMP-2', m, { impact: direct('s') });
  assert.deepEqual(ids(out), ['impact:IMP-2:a>s']);
  assert.match(out.risks[0].facts[0].text, /stores data used by A/);
});
// @doppel:req R40.2 -- IMP-2 flags data values carried by other edges too
test('IMP-2 does not fire for a changed non-store whose data is not shared', () => {
  const m = {
    blocks: [blk('s', { type: 'store' }), blk('a', { type: 'component' }), blk('b', { type: 'component' })],
    edges: [{ from: 'a', to: 's', verb: 'writes', data: ['x'] }, { from: 'a', to: 'b', verb: 'calls', data: ['y'] }],
  };
  assert.equal(runOne('IMP-2', m, { impact: direct('b') }).risks.length, 0);
});
// @doppel:req R40.8 -- IMP-2 is skipped when neither block types nor edge data exist
test('IMP-2 is skipped when block.type and edge.data are both missing', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'sends' }] };
  const out = runOne('IMP-2', m, { impact: direct('a') });
  assert.deepEqual(out.skipped, [{ rule: 'IMP-2', missing: ['block.type or edge.data'] }]);
});

// @doppel:req R40.2 -- IMP-3 lists requirements the change request does not name
test('IMP-3 fires for a requirement the change request does not name', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R1', text: 'one' }, { id: 'R2', text: 'two' }] })] };
  const out = runOne('IMP-3', m, { impact: { ...direct('a'), requirements: ['R1'] } });
  assert.deepEqual(ids(out), ['impact:IMP-3:a']);
  assert.equal(out.risks[0].facts.length, 1);
  assert.match(out.risks[0].facts[0].text, /R2: two/);
});
// @doppel:req R40.2 -- IMP-3 stays quiet when every requirement is named
test('IMP-3 does not fire when every requirement is named', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R10' }, { id: 'R21' }] })] };
  const out = runOne('IMP-3', m, { impact: { ...direct('a'), requirements: ['R10'] }, cr: { summary: 'Also covers R21' } });
  assert.equal(out.risks.length, 0);
});
// @doppel:req R40.2 -- IMP-3 treats short ids as named, whole word and case-sensitive
test('IMP-3 matches short requirement ids as whole words, case-sensitively', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R2' }, { id: 'R4' }, { id: 'R5' }] })] };
  const run = (summary) => runOne('IMP-3', m, { impact: direct('a'), cr: { summary } });
  assert.equal(run('Touches R2, R4 and R5.').risks.length, 0);
  const out = run('Touches R50, r4 and R2.1');
  assert.match(out.risks[0].facts[0].text, /R2: |R2\b/);
  assert.equal(out.risks[0].facts.length, 3);
});
// @doppel:req R40.8 -- IMP-3 is skipped without block requirements
test('IMP-3 is skipped when block.requirements is missing', () => {
  const out = runOne('IMP-3', { blocks: [blk('a')] }, { impact: direct('a') });
  assert.deepEqual(out.skipped, [{ rule: 'IMP-3', missing: ['block.requirements'] }]);
});

// @doppel:req R40.3 -- VER-1 flags a changed block with no test file
test('VER-1 fires for a changed block with no tests', () => {
  const m = { blocks: [blk('a', { tests: [] }), blk('b', { tests: ['b.test.js'] })] };
  assert.deepEqual(ids(runOne('VER-1', m, { impact: direct('a', 'b') })), ['verification:VER-1:a']);
});
// @doppel:req R40.3 -- VER-1 ignores tested and external blocks
test('VER-1 does not fire for a tested or external block', () => {
  const m = { blocks: [blk('a', { tests: ['a.test.js'] }), blk('x', { tests: [], role: 'external' })] };
  assert.equal(runOne('VER-1', m, { impact: direct('a', 'x') }).risks.length, 0);
});
// @doppel:req R40.8 -- VER-1 is skipped without test mapping
test('VER-1 is skipped when block.tests is missing', () => {
  const out = runOne('VER-1', { blocks: [blk('a')] }, { impact: direct('a') });
  assert.deepEqual(out.skipped, [{ rule: 'VER-1', missing: ['block.tests'] }]);
});

// @doppel:req R40.3 -- VER-2 flags a named requirement whose block has no test
test('VER-2 fires for a named requirement carried by an untested changed block', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R7' }], tests: [] }), blk('b', { requirements: [{ id: 'R7' }], tests: [] })] };
  const out = runOne('VER-2', m, { impact: { requirements: ['R7'], direct: [{ id: 'a' }] } });
  assert.deepEqual(ids(out), ['verification:VER-2:a']);
  // medium while building, high when verifying
  assert.equal(out.risks[0].severity, 'medium');
  assert.equal(runOne('VER-2', m, { impact: { requirements: ['R7'], direct: [{ id: 'a' }] }, stage: 'verify' }).risks[0].severity, 'high');
});
// @doppel:req R40.3 -- a part with an inside view is tested through the parts inside it
test('VER-1 and VER-2 count the tests of the parts inside a container', () => {
  const m = { blocks: [
    blk('box', { requirements: [{ id: 'R7' }], tests: [], detail: 'top/box' }),
    blk('in', { view: 'top/box', tests: ['in.test.js'] }),
  ] };
  const impact = { requirements: ['R7'], direct: [{ id: 'box' }] };
  assert.equal(runOne('VER-1', m, { impact }).risks.length, 0);
  assert.equal(runOne('VER-2', m, { impact }).risks.length, 0);
  m.blocks[1].tests = [];
  assert.equal(runOne('VER-1', m, { impact }).risks.length, 1);
});
// @doppel:req R40.3 -- VER-2 stays quiet when the block has tests
test('VER-2 does not fire when the carrying block has tests', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R7' }], tests: ['a.test.js'] })] };
  assert.equal(runOne('VER-2', m, { impact: { requirements: ['R7'] } }).risks.length, 0);
});
// @doppel:req R40.8 -- VER-2 is skipped without tests mapping
test('VER-2 is skipped when block.tests is missing', () => {
  const m = { blocks: [blk('a', { requirements: [{ id: 'R7' }] })] };
  const out = runOne('VER-2', m, { impact: { requirements: ['R7'] } });
  assert.deepEqual(out.skipped, [{ rule: 'VER-2', missing: ['block.tests'] }]);
});

// @doppel:req R40.4 -- INT-1 flags a link whose label changed since the first analysis
test('INT-1 fires for an edge whose label changed for this CR', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'queries, battery level' }] };
  const first = { blocks: m.blocks, edges: [{ from: 'a', to: 'b', verb: 'queries' }] };
  const out = runOne('INT-1', m, { firstModel: first, impact: direct('a'), cr: { summary: 'Report the battery of each bike' } });
  assert.deepEqual(ids(out), ['interfaces:INT-1:a>b']);
  assert.equal(out.risks[0].hint, 'changed');
  assert.deepEqual(out.risks[0].topics, ['battery']);
  assert.ok(out.risks[0].facts.some((f) => /first analysis/.test(f.text)));
});
// @doppel:req R43 -- a label changed by other work is not this CR's change: no CR word for it, or not on its parts
test('INT-1 does not count a label changed by other work', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'queries, battery level' }] };
  const first = { blocks: m.blocks, edges: [{ from: 'a', to: 'b', verb: 'queries' }] };
  assert.equal(runOne('INT-1', m, { firstModel: first, impact: direct('a'), cr: { summary: 'Change the fare' } }).risks.length, 0);
  assert.equal(runOne('INT-1', m, { firstModel: first, cr: { summary: 'Report the battery of each bike' } }).risks.length, 0, 'not on a part the CR changes');
});
// @doppel:req R40.4 -- INT-1 stays quiet for an unchanged, unnamed link
test('INT-1 does not fire for an unchanged link', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'sends' }] };
  assert.equal(runOne('INT-1', m, { firstModel: m, cr: { summary: 'Unrelated' } }).risks.length, 0);
});
// @doppel:req R40.8 -- INT-1 is skipped without edges
test('INT-1 is skipped when edges are missing', () => {
  const out = runOne('INT-1', { blocks: [blk('a')] });
  assert.deepEqual(out.skipped, [{ rule: 'INT-1', missing: ['edges'] }]);
});

// @doppel:req R40.4 -- INT-2 flags an edge read by two or more consumers
test('INT-2 fires for an edge with two consumers', () => {
  const m = { blocks: [blk('a'), blk('b'), blk('c')], edges: [{ from: 'a', to: 'b', verb: 'feeds', consumers: ['b', 'c'] }] };
  const out = runOne('INT-2', m, { impact: direct('a') });
  assert.deepEqual(ids(out), ['interfaces:INT-2:a>b']);
  assert.match(out.risks[0].facts[0].text, /read by B, C/);
});
// @doppel:req R40.4 -- INT-2 stays quiet with a single consumer
test('INT-2 does not fire for an edge with one consumer', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'feeds', consumers: ['b'] }] };
  assert.equal(runOne('INT-2', m, { impact: direct('a') }).risks.length, 0);
});
// @doppel:req R40.8 -- INT-2 is skipped without consumers or data
test('INT-2 is skipped when edge.consumers and edge.data are missing', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'feeds' }] };
  const out = runOne('INT-2', m, { impact: direct('a') });
  assert.deepEqual(out.skipped, [{ rule: 'INT-2', missing: ['edge.consumers or edge.data'] }]);
});

// @doppel:req R40.4 -- INT-3 flags a changed link to an external system
test('INT-3 fires for a changed link to an external block', () => {
  const m = { blocks: [blk('a', { role: 'internal' }), blk('x', { role: 'external' })], edges: [{ from: 'a', to: 'x', verb: 'pushes signed request' }] };
  const first = { blocks: m.blocks, edges: [{ from: 'a', to: 'x', verb: 'pulls' }] };
  const out = runOne('INT-3', m, { firstModel: first, impact: direct('a'), cr: { summary: 'Requests must be signed' } });
  assert.deepEqual(ids(out), ['interfaces:INT-3:a>x']);
  assert.equal(out.risks[0].severity, 'high');
  assert.doesNotMatch(out.risks[0].facts.map((f) => f.text).join(' '), /owner/);
});
// @doppel:req R40.4 -- INT-3 stays quiet when both ends are internal
test('INT-3 does not fire for a link between internal blocks', () => {
  const m = { blocks: [blk('a', { role: 'internal' }), blk('b', { role: 'internal' })], edges: [{ from: 'a', to: 'b', verb: 'pushes' }] };
  const first = { blocks: m.blocks, edges: [{ from: 'a', to: 'b', verb: 'pulls' }] };
  assert.equal(runOne('INT-3', m, { firstModel: first }).risks.length, 0);
});
// @doppel:req R40.8 -- INT-3 is skipped without roles
test('INT-3 is skipped when block.role is missing', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'pushes' }] };
  assert.deepEqual(runOne('INT-3', m).skipped, [{ rule: 'INT-3', missing: ['block.role'] }]);
});

const secModel = () => ({
  blocks: [
    blk('web', { name: 'Web', type: 'ui', role: 'internal', trustZone: 'public' }),
    blk('adm', { name: 'Admin', type: 'component', role: 'internal', trustZone: 'core', privileged: ['delete user'] }),
    blk('api', { name: 'Api', type: 'component', role: 'internal', trustZone: 'core' }),
  ],
  edges: [{ from: 'web', to: 'adm', verb: 'calls · HTTP' }, { from: 'api', to: 'adm', verb: 'calls', protocol: 'gRPC' }],
});

// @doppel:req R40.5 -- SEC-1 flags plain HTTP across a trust boundary
test('SEC-1 fires for a plain HTTP link across trust zones', () => {
  assert.deepEqual(ids(runOne('SEC-1', secModel(), { impact: direct('adm') })), ['security:SEC-1:web>adm']);
  assert.equal(runOne('SEC-1', secModel(), { impact: direct('api') }).risks.length, 0);
});
// @doppel:req R40.5 -- SEC-1 stays quiet for HTTPS or a same-zone link
test('SEC-1 does not fire for HTTPS', () => {
  const m = secModel();
  m.edges[0].verb = 'calls · HTTPS';
  assert.equal(runOne('SEC-1', m).risks.length, 0);
});
// @doppel:req R40.8 -- SEC-1 is skipped without zones or roles
test('SEC-1 is skipped when block.trustZone and block.role are missing', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'calls · HTTP' }] };
  assert.deepEqual(runOne('SEC-1', m).skipped, [{ rule: 'SEC-1', missing: ['block.trustZone or role'] }]);
});

// @doppel:req R40.5 -- SEC-2 flags a privileged block with an entry path the change request omits
test('SEC-2 fires when the change request names only one of two senders', () => {
  const out = runOne('SEC-2', secModel(), { cr: { summary: 'Change Web login' }, impact: direct('adm') });
  assert.deepEqual(ids(out), ['security:SEC-2:api>adm,web>adm']);
});
// @doppel:req R40.5 -- SEC-2 stays quiet when every sender is named
test('SEC-2 does not fire when the change request names every sender', () => {
  assert.equal(runOne('SEC-2', secModel(), { cr: { summary: 'Change Web and Api calls' } }).risks.length, 0);
});
// @doppel:req R40.8 -- SEC-2 is skipped without privileged operations
test('SEC-2 is skipped when block.privileged is missing', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'calls' }] };
  assert.deepEqual(runOne('SEC-2', m).skipped, [{ rule: 'SEC-2', missing: ['block.privileged'] }]);
});

// @doppel:req R40.5 -- SEC-3 flags a privileged block with no audit link
test('SEC-3 fires for a privileged block with no audit or log link', () => {
  assert.deepEqual(ids(runOne('SEC-3', secModel(), { impact: direct('adm') })), ['security:SEC-3:adm']);
  assert.equal(runOne('SEC-3', secModel(), { impact: direct('web') }).risks.length, 0);
});
// @doppel:req R40.5 -- SEC-3 stays quiet with an audit link
test('SEC-3 does not fire when the block links to an audit log', () => {
  const m = secModel();
  m.blocks.push(blk('log', { name: 'Audit log' }));
  m.edges.push({ from: 'adm', to: 'log', verb: 'records' });
  assert.equal(runOne('SEC-3', m).risks.length, 0);
});
// @doppel:req R40.8 -- SEC-3 is skipped without privileged operations
test('SEC-3 is skipped when block.privileged is missing', () => {
  assert.deepEqual(runOne('SEC-3', { blocks: [blk('a')] }).skipped, [{ rule: 'SEC-3', missing: ['block.privileged'] }]);
});

// ------------------------------------------------------------ stages

// @doppel:req R43 -- a phase maps to a stage; a risk takes the severity of its stage, a later stage's risk is marked later
test('stages: severity per stage, later risks, and rules with nothing to ask are not run', async () => {
  const { stageOf, stageFor } = await import('../src/rule-engine.js');
  assert.deepEqual(['implementation', 'design', 'test', 'review', 'deliver', 'unknown'].map(stageOf), ['build', 'build', 'verify', 'verify', 'verify', 'build']);
  assert.deepEqual(stageFor({ build: 'low', verify: 'high' }, 'build'), { stage: 'build', later: false });
  assert.deepEqual(stageFor({ verify: 'high' }, 'build'), { stage: 'verify', later: true });
  assert.equal(stageFor({ build: 'low' }, 'verify'), null);
  const m = { blocks: [blk('a', { tests: [] })] };
  const build = runOne('VER-1', m, { impact: direct('a') }).risks[0];
  assert.equal(build.severity, 'low');
  assert.equal(build.stage, 'build');
  assert.equal(runOne('VER-1', m, { impact: direct('a'), stage: 'verify' }).risks[0].severity, 'high');
  // the old "release" stage is verify now
  assert.equal(runOne('VER-1', m, { impact: direct('a'), stage: 'release' }).risks[0].severity, 'high');
  // a rule that still names "release" is valid; it counts as verify, at the higher severity
  const { phasesOf } = await import('../src/rule-engine.js');
  assert.equal(validateRule({ ...ALL_RULES[0], phases: { build: 'low', verify: 'medium', release: 'high' } }), null);
  assert.deepEqual(phasesOf({ phases: { build: 'low', verify: 'medium', release: 'high' } }), { build: 'low', verify: 'high' });
  // with nothing for verify, a rule asks nothing there and does not run
  assert.equal(runRules({ model: m, impact: direct('a'), stage: 'verify', rules: [{ ...ALL_RULES.find((r) => r.id === 'VER-1'), phases: { build: 'low' } }] }).risks.length, 0);
  // a rule known only for a later stage shows as later and colours nothing
  const later = runRules({ model: m, impact: direct('a'), rules: [{ ...ALL_RULES.find((r) => r.id === 'VER-1'), severity: 'high', phases: { verify: 'high' } }] });
  assert.equal(later.risks[0].later, true);
  assert.deepEqual(later.colours, {});
  assert.match(validateRule({ ...ALL_RULES[0], phases: { soon: 'high' } }), /unknown stage/);
  assert.match(validateRule({ ...ALL_RULES[0], phases: { build: 'urgent' } }), /phases.build/);
});

// ------------------------------------------------------------ custom packs

const customRule = (over = {}) => ({
  id: 'C-1', pack: 'mine', title: 't', check: 'neighbours', params: { scope: 'direct' }, needs: ['edges'], tags: ['S'],
  severity: 'low', focus: '{block} changes.', checks: ['Check {block}.'], ...over,
});
const customPack = (over = {}) => ({ pack: 'mine', on: true, rules: [customRule()], ...over });

// @doppel:req R40.8 -- a custom pack of known fields and a named check is valid
test('validateCustomPack accepts a good pack', () => {
  assert.equal(validateCustomPack(customPack()), null);
  assert.equal(validateCustomPack(customPack({ rules: [] })), null);
});
// @doppel:req R40.8 -- a custom pack that breaks the shape is rejected with the first error
test('validateCustomPack rejects bad packs', () => {
  assert.match(validateCustomPack(null), /object/);
  assert.match(validateCustomPack(customPack({ pack: '' })), /pack must be/);
  assert.match(validateCustomPack(customPack({ pack: 'security' })), /reserved/);
  assert.match(validateCustomPack(customPack({ pack: 'impact' })), /reserved/);
  assert.match(validateCustomPack(customPack({ on: 'yes' })), /on must be a boolean/);
  assert.match(validateCustomPack(customPack({ rules: {} })), /rules must be an array/);
});
// @doppel:req R40.8 -- a custom rule may not carry code, an unknown check or a foreign pack
test('validateCustomPack rejects bad rules and names the first invalid field', () => {
  assert.match(validateCustomPack(customPack({ rules: [customRule({ run: 'x' })] })), /rules\[0\]: run is not a rule field/);
  assert.match(validateCustomPack(customPack({ rules: [customRule({ check: 'nope' })] })), /unknown check/);
  assert.match(validateCustomPack(customPack({ rules: [customRule({ severity: 'huge' })] })), /severity/);
  assert.match(validateCustomPack(customPack({ rules: [customRule({ pack: 'other' })] })), /pack must be "mine"/);
  assert.match(validateCustomPack(customPack({ rules: [customRule(), customRule()] })), /rules\[1\].*used twice/);
});
// @doppel:req R40.8 -- a switched-on custom pack runs, a switched-off one does not
test('runRules runs a switched-on custom pack only', () => {
  const m = { blocks: [blk('a'), blk('b')], edges: [{ from: 'a', to: 'b', verb: 'sends' }] };
  const on = runRules({ model: m, impact: direct('a'), custom: [customPack()] });
  assert.deepEqual(ids(on), ['mine:C-1:a>b']);
  assert.equal(runRules({ model: m, impact: direct('a'), custom: [customPack({ on: false })] }).risks.length, 0);
  const bad = runRules({ model: m, impact: direct('a'), custom: [customPack({ rules: [customRule({ check: 'nope' })] })] });
  assert.equal(bad.risks.length, 0);
  assert.match(bad.invalid[0].error, /unknown check/);
});
// @doppel:end block=rule-engine
