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
  return { risks, direct, indirect: impact.indirect.map((d) => d.id), rows: buildRows(risks, { model, direct, ruleTitles: titles, stage }) };
}

// @doppel:req R43 -- BIKE-1 while building: one row per rule, high first, each a question the team answers, in plain words
test('BIKE-1 risks merge into one row per rule, each a review question while building', () => {
  const { risks, rows: all } = rowsOf('BIKE-1');
  assert.equal(risks.length, 20);
  // "do the neighbours still work" and "are the other requirements retested" wait for Verify
  assert.deepEqual(all.filter((r) => r.later).map((r) => r.rule), ['IMP-1', 'IMP-3']);
  const rows = all.filter((r) => !r.later);
  assert.deepEqual(rows.map((r) => r.rule), ['SEC-1', 'SEC-2', 'IMP-7', 'INT-1', 'INT-3', 'SEC-3']);
  assert.deepEqual(rows.map((r) => r.severity), ['high', 'high', 'medium', 'medium', 'medium', 'medium']);
  const by = (rule) => all.find((r) => r.rule === rule);
  assert.equal(by('SEC-1').title, 'Does the change send logins or personal data from Dock terminals, Status page and Technician page to HTTP API?');
  assert.equal(by('SEC-1').detail, 'Those interfaces are plain HTTP from outside, so anything on them can be read on the way.');
  assert.equal(by('SEC-1').riskIds.length, 3);
  assert.equal(by('SEC-2').fullTitle, 'Are Dock network, Dock terminals, Riding and Status page protected for slot reset and mark repair fixed the same way as Maintenance and Technician page?');
  assert.equal(by('SEC-2').detail, 'All 6 lead into slot reset and mark repair fixed on HTTP API; the CR mentions only Maintenance and Technician page.');
  // the CR names "slot reset" and "mark fixed", which interfaces carry: a question about the parts that carry it
  assert.equal(by('INT-1').title, 'Are HTTP API, Dock network and Riding all updated for the change to "slot reset"?');
  assert.equal(by('INT-1').detail, 'The CR mentions "slot reset"; 2 interfaces carry it. It also mentions "mark fixed".');
  // Dock terminals is outside this repository: INT-3 asks about its side, and claims no owner
  assert.equal(by('INT-3').title, 'Is the Dock terminals side of the change to "technician reset" planned?');
  assert.equal(by('INT-3').detail, 'The CR mentions "technician reset"; one interface carries it. Dock terminals is not in this repository.');
  assert.doesNotMatch(`${by('INT-3').title} ${by('INT-3').detail} ${by('INT-3').checks.join(' ')}`, /owner/);
  assert.equal(by('SEC-3').title, 'Is it recorded who did slot reset or mark repair fixed on HTTP API, and when?');
  assert.equal(by('IMP-1').title, 'Were Dock network, Ride service, Dock terminals and 2 more tested with the changed parts?');
  assert.ok(!/HTTP API|Maintenance|Technician page/.test(by('IMP-1').detail), 'the changed parts are not their own neighbours');
  assert.equal(by('IMP-3').title, 'Were the 3 other requirements of HTTP API retested?');
  // design checks: the owners of the changed parts; errors across machines and the rollout of an outside part join
  // the question about the same interface
  assert.equal(by('IMP-7').title, 'Have the owners of HTTP API, Maintenance and Technician page agreed to the change?');
  assert.ok(by('INT-1').checks.includes('Decide what Technician page shows when HTTP API refuses or does not answer'));
  assert.ok(by('INT-3').checks.includes('Decide what HTTP API does with requests from Dock terminals still on the old version'));
  assert.ok(!all.some((r) => ['INT-4', 'INT-5'].includes(r.rule)), 'no row of their own');
  assert.ok(by('INT-3').riskIds.some((id) => id.includes(':INT-4:')), 'the joined risk is handled with the row');
  // the panel draws the marked names: ▣ components, ⇄ interfaces
  assert.equal(by('INT-1').fullTitleMarks, 'Are ⟦c:HTTP API⟧, ⟦c:Dock network⟧ and ⟦c:Riding⟧ all updated for the change to ⟦i:slot reset⟧?');
  for (const r of rows) assert.ok(r.title.endsWith('?') || r.title.endsWith('…'), `${r.rule} asks a question`);
  // every changed part lists tests: no verification row while building
  assert.ok(!rows.some((r) => r.pack === 'verification'));
  for (const r of rows) {
    // requirements by their words, not the team's ids; no design-tool words
    assert.doesNotMatch(r.title, /\bR\d+\b/);
    assert.doesNotMatch(`${r.title} ${r.detail}`, /\blinks?\b|\bedges?\b|\bblocks?\b|inbound|⇄|→/);
    assert.equal(r.later, false);
  }
  // every risk sits in exactly one row
  assert.deepEqual(all.flatMap((r) => r.riskIds).sort(), risks.map((r) => r.id).sort());
});

// @doppel:req R43 -- the same risks asked when verifying: test, try and show instead of build and keep
test('BIKE-1 when verifying asks to test, try and check', () => {
  const { rows } = rowsOf('BIKE-1', 'verify');
  const by = (rule) => rows.find((r) => r.rule === rule);
  assert.equal(by('SEC-1').title, 'Was it checked that no logins or personal data go from Dock terminals, Status page and Technician page to HTTP API?');
  assert.equal(by('SEC-1').severity, 'medium');
  assert.equal(by('SEC-2').title, 'Were Dock network, Dock terminals, Riding and Status page tried without permission for slot reset and mark repair fixed?');
  assert.equal(by('INT-1').title, 'Was "slot reset" tested end to end across HTTP API, Dock network and Riding?');
  assert.equal(by('SEC-3').title, 'Does slot reset or mark repair fixed on HTTP API now record who did it?');
  assert.equal(by('IMP-1').title, 'Were Dock network, Ride service, Dock terminals and 2 more tested with the changed parts?');
  assert.equal(by('IMP-1').severity, 'medium');
  assert.equal(by('IMP-3').title, 'Were the 3 other requirements of HTTP API retested?');
});

// @doppel:req R43,R44 -- each row knows the question of the other phase: in design and code what verify will ask; in
// verify what design and code asked, with the answer given then (and the question as it was asked, when kept)
test('rows carry the next phase question in design and code, and the earlier question and answer in verify', () => {
  const build = rowsOf('BIKE-1').rows.find((r) => r.rule === 'SEC-1');
  assert.equal(build.earlier, null);
  assert.equal(build.next.stage, 'verify');
  assert.equal(build.next.title, 'Was it checked that no logins or personal data go from Dock terminals, Status page and Technician page to HTTP API?');
  const { risks, direct } = rowsOf('BIKE-1', 'verify');
  const sec1 = risks.filter((r) => r.rule === 'SEC-1');
  const answer = { stage: 'build', by: 'Anna', at: 5, note: 'Only status codes', question: 'Asked ⟦c:then⟧?' };
  const withAnswer = risks.map((r) => (r.id === sec1[0].id ? { ...r, earlier: answer } : r));
  const row = buildRows(withAnswer, { model, direct, ruleTitles: titles, stage: 'verify' }).find((r) => r.rule === 'SEC-1');
  assert.equal(row.next, null);
  assert.equal(row.earlier.stage, 'build');
  assert.equal(row.earlier.title, 'Asked then?', 'the question as it was asked then');
  assert.deepEqual(row.earlier.handled, { by: 'Anna', at: 5, note: 'Only status codes' });
  const plain = buildRows(risks, { model, direct, ruleTitles: titles, stage: 'verify' }).find((r) => r.rule === 'SEC-1');
  assert.equal(plain.earlier.handled, null);
  assert.equal(plain.earlier.title, build.title, 'without a kept question, the design-and-code question as it is asked now');
});

// @doppel:req R43 -- what must hold before release is asked in verify, under the verify question
test('verify asks the before-release check under the interface and data questions', () => {
  const { rows } = rowsOf('BIKE-1', 'verify');
  const int1 = rows.find((r) => r.rule === 'INT-1');
  assert.equal(int1.severity, 'high');
  assert.equal(int1.before, 'Are they released together?');
  assert.equal(rowsOf('BIKE-1').rows.find((r) => r.rule === 'INT-1').before, null, 'not in design and code');
});

// @doppel:req R43 -- a risk for a later stage is a row marked later, and the summary counts only the rows for now
test('rows of a later stage are marked later and not counted', () => {
  const { risks, direct, indirect } = rowsOf('BIKE-1');
  const marked = risks.map((r) => (r.rule === 'SEC-3' ? { ...r, later: true, stage: 'verify', severity: 'medium' } : r));
  const rows = buildRows(marked, { model, direct, ruleTitles: titles });
  const sec3 = rows.find((r) => r.rule === 'SEC-3');
  assert.equal(sec3.later, true);
  assert.equal(sec3.title, 'Does slot reset or mark repair fixed on HTTP API now record who did it?');
  assert.deepEqual(summarise(rows, { model, direct, indirect }).open, { high: 2, medium: 3, low: 0 });
});

// @doppel:req R43 -- the details: why from the rule, one check per item, the evidence as a table, one architecture page
test('rows carry why, per-item checks, an evidence table and the architecture page', () => {
  const { rows } = rowsOf('BIKE-1');
  const by = (rule) => rows.find((r) => r.rule === rule);
  for (const r of rows) assert.ok(r.why, `${r.rule} has a why`);
  assert.deepEqual(by('INT-1').architecture, { pageId: 'p1', version: 1 });
  const int1 = by('INT-1');
  assert.deepEqual(int1.evidence.columns, ['Between', 'What they exchange', 'In the CR']);
  assert.equal(int1.evidence.rows.length, 4);
  assert.ok(int1.checks.includes('Test HTTP API and Maintenance together'));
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
  assert.equal(open.title, 'Does the change send logins or personal data from Status page and Technician page to HTTP API?');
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
  assert.deepEqual(s.open, { high: 2, medium: 4, low: 0 });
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
    '"Interface used by several parts": the architecture does not say which parts read which data.',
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
  assert.equal(by('IMP-3').title, 'Was "The brake releases within 50 ms." retested?');
  assert.equal(by('VER-2').title, 'Which test fails if "The brake releases within 50 ms." breaks?');
  assert.equal(by('VER-2').detail, 'The CR changes it, and no test is listed for Brake ECU.');
  assert.deepEqual(by('IMP-3').evidence.rows.map((r) => r[0]), ['SRS-4.2.1']);
});

// @doppel:req R43 -- a CR that names no requirement cannot be read as leaving the others alone: ask which it changes
test('BIKE-6 names no requirement: the row asks which ones the CR changes', () => {
  // the retest is asked in Verify: while building, the row waits there
  const imp3 = rowsOf('BIKE-6').rows.find((r) => r.rule === 'IMP-3');
  assert.equal(imp3.later, true);
  assert.equal(imp3.title, 'Were the requirements of Billing and Reservations retested?');
  assert.equal(imp3.detail, 'The CR does not say which ones it changes.');
  assert.equal(rowsOf('BIKE-6', 'verify').rows.find((r) => r.rule === 'IMP-3').title,
    'Were the requirements of Billing and Reservations retested?');
});

// @doppel:req R43 -- the row is short: a few names then "and N more", cut at a word with "…"; the full text stays for the details
test('long rows are shortened with "and N more" and "…", and keep the full text', () => {
  assert.equal(clip('short text', 20), 'short text');
  assert.equal(clip('one two three four five six', 15), 'one two three…');
  assert.equal(clip('alpha, beta, gamma delta', 14), 'alpha, beta…');
  // many pairs only mentioned, as an older analysis may hold: three by name, the rest counted
  const ids = model.blocks.map((b) => b.id);
  const edges = [];
  for (let i = 0; i + 1 < ids.length; i += 2) edges.push({ from: ids[i], to: ids[i + 1], verb: 'a message with several words in it' });
  const risk = { id: 'r1', rule: 'INT-1', pack: 'interfaces', severity: 'low', blocks: ids, edges, facts: [], checks: [], status: 'open', stage: 'build' };
  const [row] = buildRows([risk], { model, direct: [], ruleTitles: titles });
  assert.ok(edges.length > 4);
  assert.match(row.fullTitle, new RegExp(`^Does the CR change the interfaces between .+ or ${edges.length - 3} more\\?$`));
  assert.ok(row.title.length <= TITLE_MAX, row.title);
  assert.ok(row.detail.length <= DETAIL_MAX, row.detail);
  assert.match(row.fullDetail, new RegExp(` · and ${edges.length - 3} more\\. If they stay the same, nothing to do\\.$`));
  assert.equal(row.checks.length, 2);
  assert.match(row.checks[0], new RegExp(`^Say in the CR which of the ${edges.length} interfaces change \\(for example `));
  assert.equal(row.evidence.rows.length, edges.length);
  // more interfaces than the table shows: the rest counted in one row
  const more = [...edges, ...edges.map((e) => ({ ...e, from: e.to, to: e.from, verb: 'the answer' }))];
  const ids2 = model.blocks.map((b) => b.id);
  for (let i = 1; i + 1 < ids2.length; i += 2) more.push({ from: ids2[i], to: ids2[i + 1], verb: 'another message' });
  const [wide] = buildRows([{ ...risk, edges: more }], { model, direct: [], ruleTitles: titles });
  assert.equal(wide.evidence.rows.length, 7);
  assert.match(wide.evidence.rows[6][0], /^and \d+ more interfaces$/);
});

// @doppel:req R43 -- the CR names what several interfaces carry: one question about the parts that carry it
test('many interfaces carrying what the CR names make one question about the parts that carry it', () => {
  const ids = model.blocks.map((b) => b.id);
  const name = (id) => model.blocks.find((b) => b.id === id).name;
  const risks = [];
  for (let i = 0; i + 1 < ids.length; i += 2) {
    const e = { from: ids[i], to: ids[i + 1], verb: `message ${i}, slot reset` };
    const fact = { text: `The change request mentions "slot reset", which ${name(e.from)} sends ${name(e.to)}`, source: { kind: 'cr', field: 'description' } };
    risks.push({ id: `r${i}`, rule: 'INT-1', pack: 'interfaces', severity: 'medium', hint: 'named', topics: ['slot reset'], blocks: [e.from, e.to], edges: [e], facts: [fact], checks: [], status: 'open', stage: 'build' });
  }
  const [row, ...others] = buildRows(risks, { model, direct: [], ruleTitles: titles });
  assert.equal(others.length, 0, 'one row');
  assert.match(row.fullTitle, /^Are .+ and \d+ more all updated for the change to "slot reset"\?$/);
  assert.match(row.fullTitleMarks, /⟦i:slot reset⟧\?$/);
  assert.equal(row.fullDetail, `The CR mentions "slot reset"; ${risks.length} interfaces carry it.`);
  // a check per interface for the first three, and the evidence says each is named in the CR
  assert.deepEqual(row.checks.slice(0, 2), [
    `Update both ${name(ids[0])} and ${name(ids[1])} for "message 0, slot reset"`,
    `Test ${name(ids[0])} and ${name(ids[1])} together`,
  ]);
  assert.equal(row.checks.length, 6);
  assert.equal(row.evidence.rows[0][0], `${name(ids[0])} and ${name(ids[1])}`);
  assert.equal(row.evidence.rows[0][2].text, 'yes');
  const [verify] = buildRows(risks.map((r) => ({ ...r, stage: 'verify' })), { model, direct: [], ruleTitles: titles });
  assert.match(verify.fullTitle, /^Was "slot reset" tested end to end across .+\?$/);
});

// @doppel:req R43 -- an interface that changed for this CR: is the other side updated for what was added? A label
// changed by other work (another CR, a rewording) is not this CR's change.
test('only interfaces changed for this CR count as changed, and the question names what was added', () => {
  const issue = issues.find((i) => i.key === 'BIKE-4');
  const impact = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  const now = structuredClone(model);
  const edge = (m, from, to) => m.edges.find((e) => e.from === from && e.to === to);
  edge(now, 'http-api', 'status-page').verb = 'dock status JSON, low-battery count';   // BIKE-4's change: "battery" is new
  edge(now, 'billing', 'pricing').verb = 'minutes, day total';                         // another CR's, on parts BIKE-4 leaves alone
  edge(now, 'http-api', 'dock-network').verb = 'status check, slot reset';            // a rewording on a part BIKE-4 changes
  const ran = runRules({ model: now, firstModel: model, impact, rules: RULES, cr: { summary: issue.summary, description: issue.description } });
  const changed = ran.risks.filter((r) => r.rule === 'INT-1' && r.hint === 'changed');
  assert.deepEqual(changed.map((r) => `${r.edges[0].from}->${r.edges[0].to}`), ['http-api->status-page']);
  const [risk] = changed;
  assert.deepEqual(risk.change, { was: 'dock status JSON', now: 'dock status JSON, low-battery count', added: ['low-battery count'], removed: [] });
  assert.ok(risk.topics.includes('battery'));
  assert.equal(risk.severity, 'medium');
  const rows = buildRows(ran.risks.map((r) => ({ ...r, status: 'open' })), { model: now, direct: impact.direct.map((d) => d.id) });
  const row = rows.find((r) => r.id === 'open:INT-1:changed');
  assert.equal(row.fullTitle, 'Is Status page updated for low-battery count that HTTP API now sends?');
  assert.equal(row.fullTitleMarks, 'Is ⟦c:Status page⟧ updated for ⟦d:low-battery count⟧ that ⟦c:HTTP API⟧ now sends?');
  assert.equal(row.fullDetail, 'The interface changed in the architecture: was "dock status JSON".');
});

// @doppel:req R43 -- many interfaces changed for one thing the CR adds: one question about it, not a count
test('several interfaces changed for the same thing make one question about that thing', () => {
  const issue = issues.find((i) => i.key === 'BIKE-4');
  const impact = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  const now = structuredClone(model);
  for (const e of now.edges.filter((x) => ['http-api', 'dock-network'].includes(x.from) && ['dock-network', 'status-page', 'ride-service'].includes(x.to))) {
    e.verb = `${e.verb}, battery level`;
  }
  const ran = runRules({ model: now, firstModel: model, impact, rules: RULES, cr: { summary: issue.summary, description: issue.description } });
  const rows = buildRows(ran.risks.map((r) => ({ ...r, status: 'open' })), { model: now, direct: impact.direct.map((d) => d.id) });
  const row = rows.find((r) => r.id === 'open:INT-1:changed');
  assert.ok(row.riskIds.length > 1);
  assert.match(row.fullTitle, /^Are .+ (both|all) updated for the change to battery\?$/);
  assert.match(row.fullTitleMarks, /the change to ⟦d:battery⟧\?$/);
  const own = row.riskIds.filter((id) => id.includes(':INT-1:')).length;
  assert.match(row.fullDetail, new RegExp(`^${own} interfaces changed for it in the architecture, for example `));
});

// @doppel:req R43 -- only both parts mentioned: a low reminder, at most three pairs, never a pair already asked about
test('interfaces the CR only mentions are low reminders, a few at most, and not asked twice', () => {
  const issue = issues.find((i) => i.key === 'BIKE-4');
  const impact = mapImpact({ model, labels: issue.labels, summary: issue.summary, description: issue.description });
  const run = (description) => runRules({ model, firstModel: model, impact, rules: RULES, cr: { summary: issue.summary, description } }).risks;
  const risks = run(issue.description);
  const reminders = risks.filter((r) => r.rule === 'INT-1' && r.hint === 'parts');
  assert.ok(reminders.length > 0 && reminders.every((r) => r.severity === 'low'));
  assert.ok(new Set(reminders.map((r) => [...r.blocks].sort().join('|'))).size <= 3);
  // INT-1 leaves interfaces with an outside part to INT-3, which asks about "return", the item the CR names
  assert.ok(!risks.some((r) => r.rule === 'INT-1' && r.blocks.includes('dock-terminals')));
  const int3 = risks.find((r) => r.rule === 'INT-3');
  assert.equal(int3.hint, 'named');
  assert.deepEqual(int3.topics, ['return']);
  assert.equal(int3.severity, 'medium');
  assert.match(int3.facts[0].text, /^Dock terminals is drawn as external: its code is not in this repository$/);
  // a CR that names many parts and nothing they exchange: too thin for a row
  const many = 'Billing, Dock network, HTTP API, Maintenance, Pricing, Reservations, Ride service, Riding, Status page and Technician page change.';
  assert.ok(!run(many).some((r) => r.rule === 'INT-1'));
});

// @doppel:end block=issue-panel
