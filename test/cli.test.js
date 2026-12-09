import { test } from 'node:test';
import assert from 'node:assert/strict';
import { main, parseArgs, exitCodeFor, EXIT_PASS, EXIT_CHECK_FAILED, EXIT_REFUSED, EXIT_REQUEST_FAILED } from '../src/cli.js';
import { TwgError } from '../src/twg-adapter.js';
import { runAll } from '../src/run-orchestrator.js';

// @doppel:begin block=cli req=R105,R106,R109 design=phase-advisor-test-env/run-control

const quietConsole = () => ({ logs: [], errors: [], log(m) { this.logs.push(m); }, error(m) { this.errors.push(m); } });

function makeDeps(over = {}) {
  const calls = [];
  const deps = {
    calls,
    console: quietConsole(),
    guard: async () => ({ ok: true, site: 'https://x.example', config: { allowlist: [], scenarioDir: 's', resultsDir: 'r' } }),
    runPreflight: async () => ({ ok: true, fallbacks: {}, limitations: [] }),
    createAdapter: () => ({}),
    createLedger: () => ({}),
    loadScenarios: async () => [],
    createSeedRunner: () => ({
      seed: async (o) => { calls.push(['seed', o]); return { ok: true, created: {}, limitations: [] }; },
      reset: async (o) => { calls.push(['reset', o]); return { ok: true, deleted: { issues: [], projects: [], spaces: [] }, failed: [], recreated: o.recreate }; },
    }),
    createVerifyRunner: () => ({
      verify: async () => ({ passed: true, exitStatus: 0, report: { failures: [], notes: [] } }),
    }),
    createReportWriter: () => ({ write: async () => ({ paths: { latestMarkdown: 'latest.md' } }) }),
    createRunId: () => 'run1',
    clock: () => new Date(0),
    runAll: null,
    ...over,
  };
  return deps;
}

// @doppel:req R106 -- each command and option parses
test('parseArgs accepts every command with its options', () => {
  assert.deepEqual(parseArgs(['seed', '--dry-run', '--style', 'scrum']).options.dryRun, true);
  assert.equal(parseArgs(['seed', '--style', 'scrum']).options.style, 'scrum');
  assert.equal(parseArgs(['reset', '--recreate']).options.recreate, true);
  assert.equal(parseArgs(['verify', '--config', 'c.json']).options.config, 'c.json');
  const all = parseArgs(['run-all', '--reset']);
  assert.equal(all.command, 'run-all');
  assert.equal(all.options.reset, true);
});

// @doppel:req R106 -- invalid input is rejected
test('parseArgs rejects unknown command, option misuse and missing values', () => {
  for (const argv of [[], ['bogus'], ['seed', '--recreate'], ['seed', '--reset'], ['seed', '--config'], ['seed', '--nope'], ['seed', 'x'], ['seed', '--style', 'nope']]) {
    assert.equal(parseArgs(argv).ok, false, argv.join(' '));
  }
});

// @doppel:req R109 -- unknown command is a refusal
test('unknown command exits 2', async () => {
  assert.equal(await main(['bogus'], makeDeps()), EXIT_REFUSED);
});

// @doppel:req R105 -- guard refusal stops before any request
test('guard refusal exits 2 and creates no adapter', async () => {
  const deps = makeDeps({ guard: async () => ({ ok: false, refusal: 'site not allowlisted' }) });
  let created = false;
  deps.createAdapter = () => { created = true; return {}; };
  assert.equal(await main(['seed'], deps), EXIT_REFUSED);
  assert.equal(created, false);
  assert.match(deps.console.errors.join('\n'), /site not allowlisted/);
});

// @doppel:req R105 -- failed preflight is a refusal
test('preflight failure exits 2', async () => {
  const deps = makeDeps({ runPreflight: async () => ({ ok: false, failures: ['no login'] }) });
  assert.equal(await main(['seed'], deps), EXIT_REFUSED);
});

// @doppel:req R109 -- request failure exits 3
test('TwgError from a command exits 3', async () => {
  const deps = makeDeps({ loadScenarios: async () => { throw new TwgError('workitem create', 1); } });
  assert.equal(await main(['seed'], deps), EXIT_REQUEST_FAILED);
  assert.equal(exitCodeFor(new TwgError('x', 1)), EXIT_REQUEST_FAILED);
});

// @doppel:req R106 -- seed and reset run and exit 0
test('seed and reset pass with exit 0; --recreate is forwarded', async () => {
  const deps = makeDeps();
  assert.equal(await main(['seed'], deps), EXIT_PASS);
  assert.equal(await main(['reset', '--recreate'], deps), EXIT_PASS);
  assert.deepEqual(deps.calls.map((c) => c[0]), ['seed', 'reset']);
  assert.equal(deps.calls[1][1].recreate, true);
});

// @doppel:req R106 -- verify passing gives 0 and prints the report path
test('passing verify exits 0 and prints the latest report path', async () => {
  const deps = makeDeps();
  assert.equal(await main(['verify'], deps), EXIT_PASS);
  assert.ok(deps.console.logs.some((l) => l.includes('latest.md')));
});

// @doppel:req R106 -- failed verify gives 1
test('failed verify exits 1', async () => {
  const deps = makeDeps({
    createVerifyRunner: () => ({
      verify: async () => ({ passed: false, exitStatus: 1, report: { failures: [{ check: 'c', detail: 'd' }], notes: [] } }),
    }),
  });
  assert.equal(await main(['verify'], deps), EXIT_CHECK_FAILED);
});

// @doppel:req R106 -- run-all maps the injected result to an exit code
test('run-all maps the injected runAll result to the exit code', async () => {
  assert.equal(await main(['run-all'], makeDeps({ runAll: async () => 0 })), EXIT_PASS);
  assert.equal(await main(['run-all'], makeDeps({ runAll: async () => ({ exitCode: 1 }) })), EXIT_CHECK_FAILED);
  assert.equal(await main(['run-all'], makeDeps({ runAll: async () => ({}) })), EXIT_REQUEST_FAILED);
  const deps = makeDeps({ runAll: async () => { throw new TwgError('poll', 1); } });
  assert.equal(await main(['run-all', '--reset'], deps), EXIT_REQUEST_FAILED);
});

// @doppel:req R109 -- run-all defaults to the run-orchestrator's runAll
test('run-all is wired to the run-orchestrator by default', async () => {
  const { runCli } = await import('../src/cli.js');
  assert.equal(typeof runCli, 'function');
  const src = await (await import('node:fs/promises')).readFile(new URL('../src/cli.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ runAll \} from '\.\/run-orchestrator\.js'/);
  assert.match(src, /^\s+runAll,\s*$/m);
  assert.equal(typeof runAll, 'function');
});
// @doppel:end block=cli
