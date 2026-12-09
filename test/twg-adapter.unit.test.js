import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTwgAdapter, TwgError, flagsToArgs, isWrite } from '../src/twg-adapter.js';

// @doppel:begin block=twg-adapter req=R105,R109,R111 design=phase-advisor-test-env
const SITE = 'https://one-atlas-ibep.atlassian.net';

function stub(results) {
  const calls = [];
  const queue = [...results];
  const spawn = async (command, args, opts) => {
    calls.push({ command, args, env: opts.env });
    const r = queue.length > 1 ? queue.shift() : queue[0];
    return typeof r === 'function' ? r() : r;
  };
  return { spawn, calls };
}
const ok = (obj) => ({ status: 0, stdout: JSON.stringify(obj), stderr: '' });
const noSleep = { sleep: async () => {}, retryDelayMs: 0 };

// @doppel:req R109 -- doctor exits 1 when an optional check is missing; its report is still returned
test('doctor report on exit 1 is parsed, other commands on exit 1 still fail', async () => {
  const report = { status: 1, stdout: JSON.stringify({ data: { connectivity: { ok: true } } }), stderr: '' };
  const { spawn } = stub([report]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  assert.equal((await adapter.run('doctor')).data.connectivity.ok, true);
  await assert.rejects(adapter.run('search', {}), (e) => e instanceof TwgError && e.exitStatus === 1);
});

// @doppel:req R109 -- proxy and CA settings reach the child so twg can connect behind a proxy
test('child environment inherits proxy settings once, case-insensitively', async () => {
  const { spawn, calls } = stub([ok({})]);
  const env = { https_proxy: 'http://proxy:3128', NODE_USE_SYSTEM_CA: '1', Path: 'C:\\bin' };
  const adapter = createTwgAdapter({ site: SITE, spawn, env, ...noSleep });
  await adapter.run('doctor');
  const childEnv = calls[0].env;
  assert.equal(childEnv.https_proxy, 'http://proxy:3128');
  assert.equal(childEnv.NODE_USE_SYSTEM_CA, '1');
  assert.equal(childEnv.Path, 'C:\\bin');
  assert.equal(Object.keys(childEnv).filter((k) => k.toLowerCase() === 'path').length, 1);
});

// @doppel:req R105 -- child environment sets TWG_AGENT_DEFAULTS=1 and copies no secret
test('child environment has TWG_AGENT_DEFAULTS=1 and no token or password variable', async () => {
  const { spawn, calls } = stub([ok({})]);
  const env = {
    PATH: '/bin', USERPROFILE: 'C:\\u', ATLASSIAN_API_TOKEN: 'secret', JIRA_PASSWORD: 'pw', MY_TOKEN: 'x',
  };
  const adapter = createTwgAdapter({ site: SITE, spawn, env, ...noSleep });
  await adapter.run('doctor');
  const childEnv = calls[0].env;
  assert.equal(childEnv.TWG_AGENT_DEFAULTS, '1');
  assert.equal(childEnv.PATH, '/bin');
  assert.deepEqual(Object.keys(childEnv).filter((k) => /token|pass|secret|pw/i.test(k)), []);
  assert.ok(!Object.values(childEnv).some((v) => ['secret', 'pw', 'x'].includes(v)));
});

// @doppel:req R109 -- every call carries --site and requests JSON
test('spawn arguments carry --site, JSON output, command path and flags', async () => {
  const { spawn, calls } = stub([ok({})]);
  const adapter = createTwgAdapter({ site: SITE, spawn, profile: 'demo', ...noSleep });
  await adapter.run('search', { jql: 'labels = PA-TEST', maxResults: 5, args: ['X'] });
  const { command, args } = calls[0];
  assert.equal(command, 'twg.exe');
  assert.deepEqual(args.slice(0, 4), ['--site', SITE, '--profile', 'demo']);
  assert.ok(args.includes('json'));
  assert.ok(args.join(' ').includes('jira workitem query --jql labels = PA-TEST --max-results 5 X'));
});

// @doppel:req R109 -- flags convert to kebab-case options
test('flagsToArgs handles booleans, arrays, null and objects', () => {
  assert.deepEqual(
    flagsToArgs({ dryRun: true, skip: false, none: null, label: ['a', 'b'], body: { k: 1 }, args: ['p'] }),
    ['--dry-run', '--label', 'a', '--label', 'b', '--body', '{"k":1}', 'p'],
  );
});

// @doppel:req R109 -- successful output is parsed as JSON
test('stdout JSON is parsed and returned', async () => {
  const { spawn } = stub([ok({ issues: [{ key: 'PAS-1' }] })]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  assert.deepEqual(await adapter.run('search', {}), { issues: [{ key: 'PAS-1' }] });
});

// @doppel:req R109 -- unparsable output becomes an error without the body
test('unparsable output maps to TwgError with operation and status only', async () => {
  const { spawn } = stub([{ status: 0, stdout: 'SECRET-BODY not json', stderr: '' }]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  await assert.rejects(adapter.run('search', {}), (e) => {
    assert.ok(e instanceof TwgError);
    assert.equal(e.operation, 'search');
    assert.equal(e.exitStatus, 0);
    assert.ok(!e.message.includes('SECRET-BODY'));
    return true;
  });
});

// @doppel:req R109 -- non-zero exit maps to an error with operation and status only
test('non-zero exit maps to TwgError without stdout or stderr content', async () => {
  const { spawn } = stub([{ status: 4, stdout: 'leak-out', stderr: 'leak-err' }]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  await assert.rejects(adapter.run('doctor'), (e) => {
    assert.equal(e.exitStatus, 4);
    assert.equal(e.operation, 'doctor');
    assert.ok(!/leak/.test(e.message));
    return true;
  });
});

// @doppel:req R105 -- writes are rejected in dry-run before any process starts
test('dry-run rejects a write before spawning and allows reads', async () => {
  const { spawn, calls } = stub([ok({})]);
  const adapter = createTwgAdapter({ site: SITE, spawn, dryRun: true, ...noSleep });
  assert.ok(isWrite('create'));
  await assert.rejects(adapter.run('create', { summary: 'x' }), TwgError);
  await assert.rejects(adapter.run('delete', {}), TwgError);
  assert.equal(calls.length, 0);
  assert.equal(adapter.writes.length, 0);
  await adapter.run('search', {});
  await adapter.run('doctor');
  assert.equal(calls.length, 2);
});

// @doppel:req R109 -- rate-limit failures retry up to three times
test('rate-limit failure is retried and then succeeds', async () => {
  const limited = { status: 1, stdout: '', stderr: 'HTTP 429 Too Many Requests' };
  const { spawn, calls } = stub([limited, limited, ok({ done: true })]);
  const waits = [];
  const adapter = createTwgAdapter({ site: SITE, spawn, sleep: async (ms) => waits.push(ms), retryDelayMs: 10 });
  assert.deepEqual(await adapter.run('search', {}), { done: true });
  assert.equal(calls.length, 3);
  assert.deepEqual(waits, [10, 20]);
});

// @doppel:req R109 -- retries stop after three attempts
test('persistent rate limit fails after three retries', async () => {
  const { spawn, calls } = stub([{ status: 1, stdout: '', stderr: 'rate limit exceeded' }]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  await assert.rejects(adapter.run('search', {}), (e) => e.exitStatus === 1);
  assert.equal(calls.length, 4);
});

// @doppel:req R109 -- other failures are not retried
test('non-rate-limit failure is not retried', async () => {
  const { spawn, calls } = stub([{ status: 1, stdout: '', stderr: 'boom' }]);
  const adapter = createTwgAdapter({ site: SITE, spawn, ...noSleep });
  await assert.rejects(adapter.run('search', {}), TwgError);
  assert.equal(calls.length, 1);
});

// @doppel:req R105 -- a site off the allowlist is refused
test('site outside the allowlist is refused at creation', () => {
  assert.throws(() => createTwgAdapter({ site: 'https://evil.example', allowlist: [SITE] }), TwgError);
});
// @doppel:end block=twg-adapter
