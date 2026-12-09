import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { mkdtemp, rm, readdir, readFile, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createTwgAdapter, TwgError } from '../src/twg-adapter.js';
import { createRunLog } from '../src/run-log.js';
import { createReportWriter } from '../src/report-writer.js';
import { createResultsStore } from '../src/results-store.js';
import { createLedger } from '../src/ledger.js';
import { buildExpectedResults, writeExpectedResults } from '../src/expected-results.js';

// @doppel:begin block=run-log req=R109 design=phase-advisor-test-env/run-control
const RUNS = { numRuns: 100 };
const SITE = 'https://one-atlas-ibep.atlassian.net';
const ALLOWED = new Set([
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'windir', 'USERPROFILE', 'HOME', 'APPDATA',
  'LOCALAPPDATA', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH', 'TWG_AGENT_DEFAULTS',
]);

// Secret-like values: a fixed marker plus random hex, so they cannot occur by chance in tool output.
const secretArb = fc.stringMatching(/^[0-9a-f]{16,32}$/).map((h) => `ZQSECRET${h}`);
const secretEnvNameArb = fc.constantFrom(
  'TWG_API_TOKEN', 'ATLASSIAN_API_TOKEN', 'JIRA_PASSWORD', 'CONFLUENCE_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'MY_SECRET',
);

async function filesUnder(dir) {
  const out = [];
  for (const name of await readdir(dir)) {
    const p = join(dir, name);
    if ((await stat(p)).isDirectory()) out.push(...(await filesUnder(p)));
    else out.push(p);
  }
  return out;
}

async function everythingWritten(dir) {
  const parts = [];
  for (const f of await filesUnder(dir)) parts.push(await readFile(f, 'utf8'));
  return parts.join('\n');
}

// One mini run: calls through the adapter (some succeed, some fail), logs every step the way the
// orchestrator does (step name plus outcome text), records the key in the ledger, writes expected
// results, then the report. Nothing here inspects the planted secret.
async function miniRun({ dir, secrets, planted, failing }) {
  const [envSecret, outSecret, errSecret] = secrets;
  const spawned = [];
  const consoleLines = [];
  const cons = { log: (...a) => consoleLines.push(a.join(' ')) };

  const processEnv = {
    PATH: process.env.PATH ?? '/usr/bin',
    HOME: dir,
    [planted.name]: envSecret,
    OTHER_VALUE: envSecret,
  };

  const spawn = async (command, args, { env }) => {
    spawned.push({ command, args, env });
    if (failing) return { status: 1, stdout: `{"error":"${outSecret}"}`, stderr: `denied ${errSecret}` };
    return {
      status: 0,
      stdout: JSON.stringify({ key: 'PAS-1', description: `note ${outSecret}`, token: outSecret }),
      stderr: `warning ${errSecret}`,
    };
  };

  const adapter = createTwgAdapter({ site: SITE, spawn, env: processEnv, sleep: async () => {} });
  const resultsDir = join(dir, 'results');
  const log = createRunLog({ resultsDir, runId: '20260112T091500Z-a3f9', console: cons });
  const ledger = createLedger({ path: join(dir, 'ledger', 'ledger.json'), siteUrl: SITE });
  const limitations = [];
  const keys = {};

  for (const op of ['doctor', 'search', 'create']) {
    try {
      const out = await adapter.run(op, { jql: 'labels = PA-TEST' });
      log.write(op, 'ok');
      keys.issue1 = out.key;
      ledger.record('issues', 'issue1', out.key);
    } catch (err) {
      assert.ok(err instanceof TwgError);
      log.write(op, `failed: ${err.message}`);
      limitations.push(`${op}: ${err.message}`);
    }
  }

  const desired = {
    expected: {
      styles: [{ style: 'Scrum', projectKey: 'PAS', expectedStyle: 'Scrum', expectedDepth: 'standard' }],
      problems: [{ problemId: 'p1', style: 'Scrum', projectKey: 'PAS', issueRef: 'issue1', finding: 'skipped phase', phase: 'design', depth: 'standard' }],
      crossDomainLinks: [],
    },
  };
  const expected = buildExpectedResults(desired, { ledger, limitations });
  await writeExpectedResults(expected, join(dir, 'expected-results.json'));
  const writer = createReportWriter({ store: createResultsStore({ resultsDir }) });
  await writer.write({
    runId: log.runId,
    siteUrl: SITE,
    exitStatus: failing ? 3 : 0,
    verify: { report: { expected, failures: failing ? [{ check: 'poll', detail: 'no output within timeout' }] : [] }, pollResults: [] },
    limitations,
  });
  log.write('report', 'written');

  return { spawned, consoleLines, keys };
}

// @doppel:req R109 -- no credential is read, written or logged: the child env holds only TWG_AGENT_DEFAULTS and allowed names, and no output channel holds a planted secret
test('Feature: phase-advisor-test-env, Property 13: No credential is read, written or logged', async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.tuple(secretArb, secretArb, secretArb).filter(([a, b, c]) => a !== b && b !== c && a !== c),
      secretEnvNameArb,
      fc.boolean(),
      async (secrets, name, failing) => {
        const dir = await mkdtemp(join(tmpdir(), 'pa-runlog-'));
        try {
          const { spawned, consoleLines } = await miniRun({ dir, secrets, planted: { name }, failing });

          assert.ok(spawned.length > 0);
          for (const { env, args } of spawned) {
            assert.equal(env.TWG_AGENT_DEFAULTS, '1');
            for (const [k, v] of Object.entries(env)) {
              assert.ok(ALLOWED.has(k), `unexpected child env name ${k}`);
              for (const s of secrets) assert.ok(!String(v).includes(s));
            }
            assert.ok(!(name in env));
            for (const s of secrets) assert.ok(!args.join(' ').includes(s));
          }

          const written = await everythingWritten(dir);
          const everything = `${consoleLines.join('\n')}\n${written}`;
          for (const s of secrets) {
            assert.ok(!consoleLines.join('\n').includes(s), 'secret on the console');
            assert.ok(!written.includes(s), 'secret in run log, report, ledger or expected results');
            assert.ok(!everything.includes(s));
          }
        } finally {
          await rm(dir, { recursive: true, force: true });
        }
      },
    ),
    RUNS,
  );
});
// @doppel:end block=run-log
