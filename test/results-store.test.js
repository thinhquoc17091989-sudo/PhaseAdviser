import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createResultsStore } from '../src/results-store.js';
// @doppel:begin block=results-store req=R109 design=phase-advisor-test-env/run-control
// @doppel:req R109 -- a second run keeps the first run's folder and replaces latest
test('a second run keeps the first run folder and replaces latest', async () => {
  // **Validates: Requirements 9.9**
  const dir = await mkdtemp(join(tmpdir(), 'rs-'));
  const store = createResultsStore({ resultsDir: dir });
  await store.saveReport('20260112T091500Z-aaaa', { markdown: '# one\n', json: { runId: 'one' } });
  await store.saveReport('20260112T101500Z-bbbb', { markdown: '# two\n', json: { runId: 'two' } });

  assert.equal(await readFile(join(dir, '20260112T091500Z-aaaa', 'report.md'), 'utf8'), '# one\n');
  assert.equal(JSON.parse(await readFile(join(dir, '20260112T091500Z-aaaa', 'report.json'), 'utf8')).runId, 'one');
  assert.equal(await readFile(join(dir, '20260112T101500Z-bbbb', 'report.md'), 'utf8'), '# two\n');
  assert.equal(await readFile(join(dir, 'latest.md'), 'utf8'), '# two\n');
  assert.equal((await store.readLatest()).runId, 'two');
  const names = (await readdir(dir)).sort();
  assert.deepEqual(names, ['20260112T091500Z-aaaa', '20260112T101500Z-bbbb', 'latest.json', 'latest.md']);
});

// @doppel:req R109 -- a run id cannot leave the results folder
test('refuses a run id that escapes the results folder', () => {
  const store = createResultsStore({ resultsDir: join(tmpdir(), 'rs-x') });
  assert.throws(() => store.runDir('../evil'));
  assert.throws(() => store.runDir('a/b'));
});
// @doppel:end block=results-store
