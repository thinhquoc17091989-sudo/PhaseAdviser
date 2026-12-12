import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapImpact } from '../src/impact-mapper.js';
import { runRules, loadCorePackRules, loadSecurityPackRules } from '../src/rule-engine.js';
import { buildRows, summarise, approvalLine, notRunLines } from '../src/panel-rows.js';

// @doppel:begin block=issue-panel req=R43,R47 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8'));
const model = fixture('model.json');
const issues = fixture('crs.json').issues;
const RULES = [...loadCorePackRules(), ...loadSecurityPackRules()];
const titles = new Map(RULES.map((r) => [r.id, r.title]));

function rowsOf(key) {
  const issue = issues.find((i) => i.key === key);
  const impact = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  const ran = runRules({
    model, firstModel: model, impact, packs: ['security'], rules: RULES, issueKey: key, pageId: 'p1', version: 1,
    cr: { summary: issue.summary, description: issue.description },
  });
  const direct = impact.direct.map((d) => d.id);
  const risks = ran.risks.map((r) => ({ ...r, status: 'open' }));
  return { risks, direct, indirect: impact.indirect.map((d) => d.id), rows: buildRows(risks, { model, direct, ruleTitles: titles }) };
}

// @doppel:req R43 -- BIKE-1: the 14 risks become one row per rule, high first, each naming its links, requirements and blocks
test('BIKE-1 risks merge into one row per rule with concrete sentences', () => {
  const { risks, rows } = rowsOf('BIKE-1');
  assert.equal(risks.length, 14);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows.map((r) => r.severity), ['high', 'high', 'high', 'medium', 'medium', 'medium', 'low']);
  const by = (rule) => rows.find((r) => r.rule === rule);
  // Plain words: what could go wrong while implementing the change, and what to do; the detail line is the evidence.
  assert.equal(by('SEC-1').title, 'HTTP API is reached over plain HTTP from Dock terminals, Status page and Technician page: keep new data such as logins protected');
  assert.equal(by('SEC-1').detail, 'Public: Dock terminals, Status page, Technician page · Internal: HTTP API');
  assert.equal(by('SEC-1').riskIds.length, 3);
  assert.equal(by('VER-2').title, '2 requirements could break unnoticed: no test on Riding');
  assert.match(by('VER-2').detail, /^"A member returns a bike at any dock/);
  assert.equal(by('IMP-3').title, 'Change to HTTP API could break 3 requirements the CR does not mention: retest them');
  // the requirements are named by what they say, not by the team's ids
  for (const r of rows) assert.doesNotMatch(r.title, /Rd+/);
  assert.equal(by('INT-1').title, 'HTTP API must be updated and tested together with Maintenance and Technician page');
  assert.equal(by('INT-1').detail, 'Maintenance: "report broken, list, mark fixed" / "open repair items" · Technician page: "repair list JSON" / "list request, mark fixed"');
  assert.equal(by('INT-1').chip, 'HTTP API');
  assert.equal(by('SEC-2').title, '4 other ways into slot reset and mark repair fixed may skip the new check: the CR mentions only 2');
  assert.match(by('SEC-2').detail, /^Mentioned: Maintenance, Technician page · Not mentioned: /);
  assert.equal(by('SEC-3').title, 'No record of who did slot reset or mark repair fixed on HTTP API');
  assert.equal(by('IMP-1').title, '5 other parts may be affected: check they still work with the change');
  assert.ok(!/HTTP API|Maintenance|Technician page/.test(by('IMP-1').detail), 'the changed parts are not their own neighbours');
  // No design-tool words in what the user reads
  for (const r of rows) assert.doesNotMatch(`${r.title} ${r.detail}`, /\blinks?\b|\bedges?\b|\bblocks?\b|inbound|⇄|→/);
  // every risk sits in exactly one row
  assert.deepEqual(rows.flatMap((r) => r.riskIds).sort(), risks.map((r) => r.id).sort());
});

// @doppel:req R43 -- the details: why from the rule, one check per item, the evidence as a table, one architecture page
test('rows carry why, per-item checks, an evidence table and the architecture page', () => {
  const { rows } = rowsOf('BIKE-1');
  const by = (rule) => rows.find((r) => r.rule === rule);
  for (const r of rows) assert.ok(r.why, `${r.rule} has a why`);
  assert.deepEqual(by('INT-1').architecture, { pageId: 'p1', version: 1 });
  const int1 = by('INT-1');
  assert.deepEqual(int1.evidence.columns, ['Between', 'What they exchange', 'In the CR']);
  assert.equal(int1.evidence.rows.length, 2);
  assert.ok(int1.checks.includes('A test runs HTTP API with Maintenance, not each on its own'));
  // SEC-2: only the ways in the CR does not mention are checks
  const sec2 = by('SEC-2');
  assert.equal(sec2.checks.length, 5);
  assert.ok(!sec2.checks.some((c) => /^(Maintenance|Technician page) /.test(c)));
  assert.equal(sec2.evidence.rows.filter((r) => r[2] !== 'no').length, 2);
  // IMP-3 lists one retest per requirement
  assert.deepEqual(by('IMP-3').checks.map((c) => c.split(' ').slice(0, 3).join(' ')), ['Retest: A member', 'Retest: Operators see', 'Retest: Plain Node.js']);
  assert.deepEqual(by('IMP-3').evidence.rows.map((r) => r[0]), ['R3', 'R7', 'R9']);
  for (const r of rows) for (const c of r.checks) assert.doesNotMatch(c, /\blinks?\b|\bedges?\b|\bblocks?\b|inbound/);
});

// @doppel:req R43 -- a row's blocks and links are the union of its risks, for the diagram focus
test('a row carries the blocks and links of all its risks', () => {
  const { rows } = rowsOf('BIKE-1');
  const sec1 = rows.find((r) => r.rule === 'SEC-1');
  assert.deepEqual([...sec1.edges].sort(), ['dock-terminals->http-api', 'status-page->http-api', 'technician-page->http-api']);
  assert.ok(sec1.blocks.includes('http-api') && sec1.blocks.includes('status-page'));
});

// @doppel:req R43,R44 -- handled and open risks of one rule are separate rows; a row is handled when all its risks are
test('open and handled risks of one rule make separate rows', () => {
  const { risks, direct } = rowsOf('BIKE-1');
  const sec1 = risks.filter((r) => r.rule === 'SEC-1');
  const mixed = risks.map((r) => (r.id === sec1[0].id ? { ...r, status: 'handled', handled: { by: 'u1', at: 1, note: 'ok' } } : r));
  const rows = buildRows(mixed, { model, direct, ruleTitles: titles });
  const open = rows.find((r) => r.rule === 'SEC-1' && r.state === 'open');
  const done = rows.find((r) => r.rule === 'SEC-1' && r.state === 'handled');
  assert.equal(open.riskIds.length, 2);
  assert.equal(open.title, 'HTTP API is reached over plain HTTP from Status page and Technician page: keep new data such as logins protected');
  assert.deepEqual(done.riskIds, [sec1[0].id]);
  assert.equal(done.handled.by, 'u1');
});

// @doppel:req R43 -- a rule without its own sentence (custom pack, reasoner) uses its title and its blocks
test('an unknown rule falls back to its title and block names', () => {
  const risks = [{ id: 'x:1', rule: 'TEAM-1', pack: 'team', severity: 'medium', blocks: ['http-api'], edges: [], facts: [{ text: 'f' }], focus: 'Focus text.', status: 'open' }];
  const [row] = buildRows(risks, { model, ruleTitles: new Map([['TEAM-1', 'Team rule']]) });
  assert.equal(row.title, 'Team rule');
  assert.equal(row.detail, 'Focus text.');
  assert.equal(row.chip, 'HTTP API');
  const [bare] = buildRows([{ ...risks[0], rule: 'NEW-1' }], { model });
  assert.equal(bare.title, 'Focus text.');
});

// @doppel:req R43 -- the summary names the touched blocks and counts open rows per severity
test('summarise names the touched blocks, the neighbours and open rows per severity', () => {
  const { rows, direct, indirect } = rowsOf('BIKE-1');
  const s = summarise(rows, { model, direct, indirect });
  assert.deepEqual(s.touches, ['HTTP API', 'Maintenance', 'Technician page']);
  assert.equal(s.neighbours, 5);
  assert.deepEqual(s.open, { high: 3, medium: 3, low: 1 });
});

// @doppel:req R43,R45 -- the approval line is short: day month year and a 7 character commit
test('approvalLine shortens the date and the commit', () => {
  assert.equal(
    approvalLine({ at: '2026-12-03T23:41:21.241Z', by: 'Thinh Lam', commit: '022b69b3f2190e050c0362df8dfe168df8f2880d' }),
    'Architecture approved 3 Dec 2026 by Thinh Lam · commit 022b69b',
  );
  assert.equal(approvalLine({ by: 'Ana' }), 'Architecture approved by Ana');
  assert.equal(approvalLine({ at: 'last week' }), 'Architecture approved last week');
  assert.equal(approvalLine({ commit: 'v1.2' }), 'Architecture approved · commit v1.2');
  assert.equal(approvalLine(null), null);
  assert.equal(approvalLine({}), null);
});

// @doppel:req R43 -- a skipped rule says what the architecture lacks, by rule title
test('notRunLines names the rule and what the architecture lacks', () => {
  assert.deepEqual(notRunLines([{ rule: 'INT-2', missing: ['edge.consumers or edge.data'] }], titles), [
    '"Data read by more than one consumer" needs edge.consumers or edge.data in the architecture.',
  ]);
  assert.deepEqual(notRunLines([{ rule: 'X-9', missing: [] }]), ['"X-9" did not run.']);
});

// @doppel:req R43 -- requirement ids are the team's own: any scheme the model uses is recognised, and titles quote the words
test('requirements of any id scheme are named by their text', () => {
  const m = { blocks: [{ id: 'brake', name: 'Brake ECU', requirements: [{ id: 'SRS-4.2.1', text: 'The brake releases within 50 ms.' }] }] };
  const fact = { text: 'Brake ECU serves SRS-4.2.1', source: { kind: 'model', element: 'SRS-4.2.1', pageId: 'p' } };
  const risks = [
    { id: 'a', rule: 'IMP-3', pack: 'impact', severity: 'medium', blocks: ['brake'], edges: [], facts: [fact], status: 'open' },
    { id: 'b', rule: 'VER-2', pack: 'verification', severity: 'high', blocks: ['brake'], edges: [], facts: [fact, { text: 'Brake ECU has no tests', source: { kind: 'model', element: 'brake' } }], status: 'open' },
  ];
  const rows = buildRows(risks, { model: m });
  const by = (rule) => rows.find((r) => r.rule === rule);
  assert.equal(by('IMP-3').title, 'Change to Brake ECU could break "The brake releases within 50 ms.": not in the CR, retest it');
  assert.equal(by('VER-2').title, '"The brake releases within 50 ms." could break unnoticed: no test on Brake ECU');
  assert.deepEqual(by('IMP-3').evidence.rows.map((r) => r[0]), ['SRS-4.2.1']);
});

// @doppel:end block=issue-panel
