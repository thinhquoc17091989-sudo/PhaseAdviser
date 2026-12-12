import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mapImpact } from '../src/impact-mapper.js';
import { runRules, loadCorePackRules, loadSecurityPackRules } from '../src/rule-engine.js';
import { buildRows, summarise, approvalLine, notRunLines, clip, TITLE_MAX, DETAIL_MAX } from '../src/panel-rows.js';

// @doppel:begin block=issue-panel req=R43,R47 design=codegeist-phase-advisor/evidence/analysis

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/bike-share/${name}`, import.meta.url), 'utf8'));
const model = fixture('model.json');
const issues = fixture('crs.json').issues;
const RULES = [...loadCorePackRules(), ...loadSecurityPackRules()];
const titles = new Map(RULES.map((r) => [r.id, r.title]));

function rowsOf(key, stage = 'build') {
  const issue = issues.find((i) => i.key === key);
  const impact = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  const ran = runRules({
    model, firstModel: model, impact, packs: ['security'], rules: RULES, issueKey: key, pageId: 'p1', version: 1,
    cr: { summary: issue.summary, description: issue.description }, stage,
  });
  const direct = impact.direct.map((d) => d.id);
  const risks = ran.risks.map((r) => ({ ...r, status: 'open' }));
  return { risks, direct, indirect: impact.indirect.map((d) => d.id), rows: buildRows(risks, { model, direct, ruleTitles: titles }) };
}

// @doppel:req R43 -- BIKE-1 while building: one row per rule, high first, each asking what to do now in plain words
test('BIKE-1 risks merge into one row per rule with what to do while building', () => {
  const { risks, rows } = rowsOf('BIKE-1');
  assert.equal(risks.length, 13);
  assert.deepEqual(rows.map((r) => r.rule), ['SEC-1', 'SEC-2', 'INT-1', 'SEC-3', 'IMP-1', 'IMP-3']);
  assert.deepEqual(rows.map((r) => r.severity), ['high', 'high', 'medium', 'medium', 'low', 'low']);
  const by = (rule) => rows.find((r) => r.rule === rule);
  assert.equal(by('SEC-1').title, 'Do not send new logins or personal data from Dock terminals, Status page and Technician page to HTTP API: it goes over plain HTTP');
  assert.equal(by('SEC-1').detail, 'Public: Dock terminals, Status page, Technician page · Internal: HTTP API');
  assert.equal(by('SEC-1').riskIds.length, 3);
  assert.equal(by('SEC-2').title, 'Put the new check on all 6 ways into slot reset and mark repair fixed: the CR mentions only 2');
  assert.match(by('SEC-2').detail, /^Mentioned: Maintenance, Technician page · Not mentioned: /);
  assert.equal(by('INT-1').title, 'If what HTTP API exchanges with Maintenance and Technician page changes, update both sides in this CR');
  assert.equal(by('INT-1').detail, 'Maintenance: "report broken, list, mark fixed" / "open repair items" · Technician page: "repair list JSON" / "list request, mark fixed"');
  assert.equal(by('INT-1').chip, 'HTTP API');
  assert.equal(by('SEC-3').title, 'Record who did slot reset or mark repair fixed on HTTP API, and when: nothing does today');
  assert.equal(by('IMP-1').title, '5 other parts work with the changed parts: keep what they exchange working, or change them in this CR too');
  assert.ok(!/HTTP API|Maintenance|Technician page/.test(by('IMP-1').detail), 'the changed parts are not their own neighbours');
  assert.equal(by('IMP-3').title, 'Keep 3 other requirements of HTTP API working: the CR does not change them');
  // every changed part lists tests: no verification row while building
  assert.ok(!rows.some((r) => r.pack === 'verification'));
  for (const r of rows) {
    // requirements by their words, not the team's ids; no design-tool words
    assert.doesNotMatch(r.title, /\bR\d+\b/);
    assert.doesNotMatch(`${r.title} ${r.detail}`, /\blinks?\b|\bedges?\b|\bblocks?\b|inbound|⇄|→/);
    assert.equal(r.later, false);
  }
  // every risk sits in exactly one row
  assert.deepEqual(rows.flatMap((r) => r.riskIds).sort(), risks.map((r) => r.id).sort());
});

// @doppel:req R43 -- the same risks asked when verifying: test, try and show instead of build and keep
test('BIKE-1 when verifying asks to test, try and check', () => {
  const { rows } = rowsOf('BIKE-1', 'verify');
  const by = (rule) => rows.find((r) => r.rule === rule);
  assert.equal(by('SEC-1').title, 'Check what goes from Dock terminals, Status page and Technician page to HTTP API unencrypted: it goes over plain HTTP');
  assert.equal(by('SEC-1').severity, 'medium');
  assert.equal(by('SEC-2').title, 'Try all 6 ways into slot reset and mark repair fixed without permission, not only the 2 the CR mentions');
  assert.equal(by('INT-1').title, 'Test HTTP API together with Maintenance and Technician page, not each on its own');
  assert.equal(by('SEC-3').title, 'Check that slot reset or mark repair fixed on HTTP API records who did it');
  assert.equal(by('IMP-1').title, '5 other parts may be affected: check they still work with the change');
  assert.equal(by('IMP-1').severity, 'medium');
  assert.equal(by('IMP-3').title, 'Change to HTTP API could break 3 requirements the CR does not mention: retest them');
});

// @doppel:req R43 -- a risk for a later stage is a row marked later, and the summary counts only the rows for now
test('rows of a later stage are marked later and not counted', () => {
  const { risks, direct, indirect } = rowsOf('BIKE-1');
  const marked = risks.map((r) => (r.rule === 'IMP-1' ? { ...r, later: true, stage: 'verify', severity: 'medium' } : r));
  const rows = buildRows(marked, { model, direct, ruleTitles: titles });
  const imp1 = rows.find((r) => r.rule === 'IMP-1');
  assert.equal(imp1.later, true);
  assert.equal(imp1.title, '5 other parts may be affected: check they still work with the change');
  assert.deepEqual(summarise(rows, { model, direct, indirect }).open, { high: 2, medium: 2, low: 1 });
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
  assert.equal(open.title, 'Do not send new logins or personal data from Status page and Technician page to HTTP API: it goes over plain HTTP');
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
  assert.deepEqual(s.open, { high: 2, medium: 2, low: 2 });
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
    '"Data read by more than one consumer": the architecture does not say which parts read which data.',
  ]);
  assert.deepEqual(notRunLines([{ rule: 'X-9', missing: [] }]), ['"X-9" did not run.']);
});

// @doppel:req R43 -- requirement ids are the team's own: any scheme the model uses is recognised, and titles quote the words
test('requirements of any id scheme are named by their text', () => {
  const m = { blocks: [{ id: 'brake', name: 'Brake ECU', requirements: [{ id: 'SRS-4.2.1', text: 'The brake releases within 50 ms.' }] }] };
  const fact = { text: 'Brake ECU serves SRS-4.2.1', source: { kind: 'model', element: 'SRS-4.2.1', pageId: 'p' } };
  const risks = [
    { id: 'a', rule: 'IMP-3', pack: 'impact', severity: 'medium', stage: 'verify', blocks: ['brake'], edges: [], facts: [fact], status: 'open' },
    { id: 'b', rule: 'VER-2', pack: 'verification', severity: 'medium', stage: 'build', blocks: ['brake'], edges: [], facts: [fact, { text: 'The architecture lists no tests for Brake ECU', source: { kind: 'model', element: 'brake' } }], status: 'open' },
  ];
  const rows = buildRows(risks, { model: m });
  const by = (rule) => rows.find((r) => r.rule === rule);
  assert.equal(by('IMP-3').title, 'Change to Brake ECU could break "The brake releases within 50 ms.": not in the CR, retest it');
  assert.equal(by('VER-2').title, 'Write a test that fails if "The brake releases within 50 ms." breaks: none is listed for Brake ECU');
  assert.deepEqual(by('IMP-3').evidence.rows.map((r) => r[0]), ['SRS-4.2.1']);
});

// @doppel:req R43 -- a CR that names no requirement cannot be read as leaving the others alone: ask which it changes
test('BIKE-6 names no requirement: the row asks which ones the CR changes', () => {
  const { rows } = rowsOf('BIKE-6');
  const imp3 = rows.find((r) => r.rule === 'IMP-3');
  assert.equal(imp3.title, 'Check which requirements of Billing and Reservations the CR changes, and keep the others working: it names none');
  assert.equal(rowsOf('BIKE-6', 'verify').rows.find((r) => r.rule === 'IMP-3').title,
    'Retest the requirements of Billing and Reservations: the CR does not say which ones it changes');
});

// @doppel:req R43 -- the row is short: a few names then "and N more", cut at a word with "…"; the full text stays for the details
test('long rows are shortened with "and N more" and "…", and keep the full text', () => {
  assert.equal(clip('short text', 20), 'short text');
  assert.equal(clip('one two three four five six', 15), 'one two three…');
  assert.equal(clip('alpha, beta, gamma delta', 14), 'alpha, beta…');
  // many pairs without a common part, as BIKE-4 gives on a big architecture
  const ids = model.blocks.map((b) => b.id);
  const edges = [];
  for (let i = 0; i + 1 < ids.length; i += 2) edges.push({ from: ids[i], to: ids[i + 1], verb: 'a message with several words in it' });
  const risk = { id: 'r1', rule: 'INT-1', pack: 'interfaces', severity: 'medium', blocks: ids, edges, facts: [], checks: [], status: 'open', stage: 'build' };
  const [row] = buildRows([risk], { model, direct: [], ruleTitles: titles });
  assert.ok(edges.length > 4);
  // @doppel:req R43 -- many calls and none named in the CR: one thing to do, say which calls change; not a list of all
  assert.equal(row.fullTitle, `Say in the CR which of the ${edges.length} calls between its ${new Set(edges.flatMap((e) => [e.from, e.to])).size} parts change, then update both sides of each`);
  assert.ok(row.title.length <= TITLE_MAX, row.title);
  assert.ok(row.detail.length <= DETAIL_MAX, row.detail);
  assert.match(row.fullDetail, /^The CR touches \d+ parts with \d+ calls between them and names none\. For example /);
  assert.equal(row.checks.length, 2);
  assert.match(row.checks[0], new RegExp(`^The CR says which of the ${edges.length} calls change, if any \\(for example `));
  assert.equal(row.evidence.rows.length, edges.length);
  // more calls than the table shows: the rest counted in one row
  const more = [...edges, ...edges.map((e) => ({ ...e, from: e.to, to: e.from, verb: 'the answer' }))];
  const ids2 = model.blocks.map((b) => b.id);
  for (let i = 1; i + 1 < ids2.length; i += 2) more.push({ from: ids2[i], to: ids2[i + 1], verb: 'another message' });
  const [wide] = buildRows([{ ...risk, edges: more }], { model, direct: [], ruleTitles: titles });
  assert.equal(wide.evidence.rows.length, 7);
  assert.match(wide.evidence.rows[6][0], /^and \d+ more calls$/);
});

// @doppel:req R43 -- many calls, some named in the CR: lead with those, the others only if they change too
test('a risk on many calls leads with the calls the CR names', () => {
  const ids = model.blocks.map((b) => b.id);
  const name = (id) => model.blocks.find((b) => b.id === id).name;
  const edges = [];
  for (let i = 0; i + 1 < ids.length; i += 2) edges.push({ from: ids[i], to: ids[i + 1], verb: `message ${i}` });
  const fact = { text: `The change request mentions ${name(ids[2])} and ${name(ids[3])}`, source: { kind: 'cr', field: 'description' } };
  const risk = { id: 'r1', rule: 'INT-1', pack: 'interfaces', severity: 'medium', blocks: ids, edges, facts: [fact], checks: [], status: 'open', stage: 'build' };
  const [row] = buildRows([risk], { model, direct: [], ruleTitles: titles });
  assert.equal(row.fullTitle, `Update both sides of the calls this CR changes: ${name(ids[2])} with ${name(ids[3])}`);
  assert.equal(row.fullDetail, `${name(ids[2])} and ${name(ids[3])}: "message 2" · ${edges.length - 1} other calls between these parts: only if they change too`);
  assert.deepEqual(row.checks.slice(0, 2), [
    `${name(ids[2])} and ${name(ids[3])} are both updated for "message 2"`,
    `A test runs ${name(ids[2])} with ${name(ids[3])}, not each on its own`,
  ]);
  assert.match(row.checks[2], new RegExp(`^The CR says which of the other ${edges.length - 1} calls change, if any`));
  assert.equal(row.evidence.rows[0][0], `${name(ids[2])} and ${name(ids[3])}`);
  assert.equal(row.evidence.rows[0][2].text, 'yes');
  const [verify] = buildRows([{ ...risk, stage: 'verify' }], { model, direct: [], ruleTitles: titles });
  assert.equal(verify.fullTitle, `Test both sides of the calls this CR changes together: ${name(ids[2])} with ${name(ids[3])}`);
});

// @doppel:end block=issue-panel
