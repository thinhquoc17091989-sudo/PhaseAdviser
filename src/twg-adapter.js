import { spawn as nodeSpawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';

// @doppel:begin block=twg-adapter req=R105,R109,R111 design=phase-advisor-test-env
// The only module that starts a process. Same interface as test/support/fake-twg-adapter.js:
//   createTwgAdapter(options).run(op, flags) -> Promise<parsed JSON>, .commands, .writes, .site
// `op` is a short name from OP_ALIASES (doctor, create, search, link, transition, delete)
// or a twg command path such as "jira workitem create-bulk".
// `flags` become `--kebab-name value` options; `flags.args` (array) are positional arguments.

export const OP_ALIASES = {
  doctor: 'doctor',
  create: 'jira workitem create',
  search: 'jira workitem query',
  link: 'jira workitem link workitem',
  transition: 'jira workitem transition',
  delete: 'jira workitem delete',
};

const READ_VERBS = new Set([
  'doctor', 'get', 'query', 'search', 'bulk-get', 'similar', 'download', 'thumbnail', 'read', 'list',
]);

// Environment names the child may inherit so twg finds its OAuth session files and, behind a
// corporate proxy, reaches api.atlassian.com (proxy and CA settings). No token or password variable is ever copied.
const INHERITED_ENV = [
  'PATH', 'Path', 'PATHEXT', 'SystemRoot', 'windir', 'USERPROFILE', 'HOME', 'APPDATA',
  'LOCALAPPDATA', 'TEMP', 'TMP', 'HOMEDRIVE', 'HOMEPATH',
  'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy', 'ALL_PROXY', 'all_proxy',
  'NODE_USE_ENV_PROXY', 'NODE_USE_SYSTEM_CA', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR',
];

const RATE_LIMIT = /rate.?limit|too many requests|\b429\b/i;
const MAX_RETRIES = 3;

export class TwgError extends Error {
  constructor(operation, exitStatus) {
    super(`twg ${operation} failed with exit status ${exitStatus}`);
    this.name = 'TwgError';
    this.operation = operation;
    this.exitStatus = exitStatus;
  }
}

export function commandPath(op) {
  return (OP_ALIASES[op] ?? op).trim().split(/\s+/);
}

/** A command is a read only when its last word is a known read verb; anything else counts as a write. */
export function isWrite(op) {
  const path = commandPath(op);
  return !READ_VERBS.has(path[path.length - 1]);
}

const kebab = (s) => s.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

export function flagsToArgs(flags = {}) {
  const out = [];
  for (const [name, value] of Object.entries(flags)) {
    if (name === 'args' || value === undefined || value === null || value === false) continue;
    const opt = `--${kebab(name)}`;
    if (value === true) out.push(opt);
    else if (Array.isArray(value)) for (const v of value) out.push(opt, String(v));
    else out.push(opt, typeof value === 'object' ? JSON.stringify(value) : String(value));
  }
  for (const a of flags.args ?? []) out.push(String(a));
  return out;
}

function defaultSpawn(command, args, { env }) {
  return new Promise((resolve) => {
    const child = nodeSpawn(command, args, { env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', () => resolve({ status: 127, stdout: '', stderr: '' }));
    child.on('close', (code) => resolve({ status: code ?? 1, stdout, stderr }));
  });
}

/**
 * @param {object} options
 * @param {string} options.site             Target site URL, from the allowlisted config
 * @param {string[]} [options.allowlist]    when given, the site must be on it
 * @param {boolean} [options.dryRun]        reject write commands before spawning
 * @param {string} [options.profile]        twg login profile (config `twgProfile`)
 * @param {string} [options.command]        executable, default twg.exe
 * @param {Function} [options.spawn]        (command, args, {env}) -> {status, stdout, stderr}
 * @param {object} [options.env]            source of inherited names, default process.env
 * @param {number} [options.retryDelayMs]   base delay between rate-limit retries
 * @param {Function} [options.sleep]        (ms) -> Promise, injectable for tests
 */
export function createTwgAdapter(options = {}) {
  const site = options.site;
  if (!site) throw new TwgError('configure', 2);
  if (options.allowlist && !options.allowlist.includes(site)) throw new TwgError('configure', 2);
  const dryRun = options.dryRun ?? false;
  const command = options.command ?? 'twg.exe';
  const spawn = options.spawn ?? defaultSpawn;
  const wait = options.sleep ?? ((ms) => sleep(ms));
  const retryDelayMs = options.retryDelayMs ?? 2000;
  const source = options.env ?? process.env;
  const commands = [];

  function childEnv() {
    const env = {};
    // Match on the source's own key names, case-insensitively, so a Windows variable is copied once.
    const wanted = new Set(INHERITED_ENV.map((n) => n.toLowerCase()));
    for (const name of Object.keys(source)) {
      if (wanted.has(name.toLowerCase()) && source[name] !== undefined) env[name] = source[name];
    }
    env.TWG_AGENT_DEFAULTS = '1';
    return env;
  }

  // @doppel:req R105 -- dry-run accepts read commands only and rejects writes before spawning
  // @doppel:req R109 -- every call carries --site, requests JSON and fails with operation and status only
  async function run(op, flags = {}) {
    const write = isWrite(op);
    if (dryRun && write) throw new TwgError(op, 2);
    commands.push({ op, write, flags: structuredClone(flags), site });

    const args = ['--site', site];
    if (options.profile) args.push('--profile', options.profile);
    args.push('-o', 'json', '--output-summary', 'none', ...commandPath(op), ...flagsToArgs(flags));

    for (let attempt = 0; ; attempt += 1) {
      const result = await spawn(command, args, { env: childEnv() });
      // twg doctor exits 1 when an optional check (for example Bitbucket) is missing, yet still prints
      // the full report; the caller decides from connectivity.ok, so its status is not an error.
      const doctorReport = op === 'doctor' && result.status === 1;
      if (result.status === 0 || doctorReport) {
        try {
          return JSON.parse(result.stdout);
        } catch {
          throw new TwgError(op, result.status);
        }
      }
      const limited = RATE_LIMIT.test(`${result.stderr ?? ''}\n${result.stdout ?? ''}`);
      if (limited && attempt < MAX_RETRIES) {
        await wait(retryDelayMs * 2 ** attempt);
        continue;
      }
      throw new TwgError(op, result.status);
    }
  }

  return {
    run,
    site,
    commands,
    get writes() {
      return commands.filter((c) => c.write);
    },
  };
}
// @doppel:end block=twg-adapter
