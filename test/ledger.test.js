import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createLedger, MARKER } from '../src/ledger.js';

const SITE = 'https://one-atlas-ibep.atlassian.net';

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'pa-ledger-'));
  const path = join(dir, 'sub', 'ledger.json');
  return { dir, path, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// @doppel:begin block=ledger req=R105 design=phase-advisor-test-env/seeding
// @doppel:req R105 -- an entry is written to disk after each successful create
test('writes an entry to the file after each create', () => {
  const { path, cleanup } = setup();
  try {
    const l = createLedger({ path, siteUrl: SITE });
    l.record('projects', 'PAS', '10001');
    assert.equal(JSON.parse(readFileSync(path, 'utf8')).projects.PAS, '10001');
    l.record('issues', 'PAS-1', '20001');
    const disk = JSON.parse(readFileSync(path, 'utf8'));
    assert.equal(disk.issues['PAS-1'], '20001');
    assert.equal(disk.marker, MARKER);
    assert.equal(disk.siteUrl, SITE);
    assert.deepEqual(l.counts(), { projects: 1, spaces: 0, issues: 1, pages: 0, links: 0 });
  } finally { cleanup(); }
});

// @doppel:req R105 -- clear empties the ledger and removes the file
test('clear empties the ledger', () => {
  const { path, cleanup } = setup();
  try {
    const l = createLedger({ path, siteUrl: SITE });
    l.record('spaces', 'PAP', 's1');
    l.recordLink({ type: 'depends on', from: 'A-1', to: 'B-1' });
    l.clear();
    assert.equal(existsSync(path), false);
    assert.equal(l.lookup('spaces', 'PAP'), undefined);
    assert.deepEqual(l.counts(), { projects: 0, spaces: 0, issues: 0, pages: 0, links: 0 });
    const ids = l.listMarkedIds();
    assert.deepEqual(ids.spaces, []);
    assert.deepEqual(ids.links, []);
  } finally { cleanup(); }
});

// @doppel:req R105 -- lookup finds recorded ids after a reload in a new ledger instance
test('lookup works after reload', () => {
  const { path, cleanup } = setup();
  try {
    const first = createLedger({ path, siteUrl: SITE });
    first.record('pages', 'p1', '555');
    first.completeStep('projects');
    first.addLimitation('no back-dating');
    const second = createLedger({ path, siteUrl: SITE }).load();
    assert.equal(second.lookup('pages', 'p1'), '555');
    assert.equal(second.lookup('pages', 'missing'), undefined);
    assert.equal(second.isStepDone('projects'), true);
    assert.deepEqual(second.limitations, ['no back-dating']);
    assert.deepEqual(second.listMarkedIds().pages, ['555']);
  } finally { cleanup(); }
});

// @doppel:req R105 -- a ledger of another site is refused
test('load refuses a ledger from another site', () => {
  const { path, cleanup } = setup();
  try {
    createLedger({ path, siteUrl: SITE }).record('issues', 'X-1', '1');
    assert.throws(() => createLedger({ path, siteUrl: 'https://other.atlassian.net' }).load(), /another site/);
  } finally { cleanup(); }
});
// @doppel:end block=ledger
