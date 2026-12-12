import { withSafeKeys } from './storage-key.js';

// @doppel:begin block=run-ledger req=R15 design=codegeist-phase-advisor/auto-advice

export const MAX_ATTEMPTS = 3;
export const runKey = (transitionKey) => `run:${transitionKey}`;
export const postKey = (issueKey, phase) => `post:${issueKey}|${phase}`;
export const lastPostKey = (issueKey) => `lastpost:${issueKey}`;
export const reportKey = (issueKey) => `report:${issueKey}`;
export const hourCounterKey = (projectKey, hour) => `counter:${projectKey}:${hour}`;
export const dayCounterKey = (day) => `counter:site:${day}`;

export const hourBucket = (now) => new Date(now).toISOString().slice(0, 13);
export const dayBucket = (now) => new Date(now).toISOString().slice(0, 10);

const STATUSES = ['claimed', 'running', 'posted', 'skipped', 'deferred', 'failed'];

let defaultClient = null;
// Lazy so tests (and code that injects a client) never load @forge/kvs.
async function forgeKvs() {
  if (!defaultClient) defaultClient = (await import('@forge/kvs')).kvs;
  return defaultClient;
}

export function createRunLedger({ kvs } = {}) {
  // Transition keys contain '|', which Forge keys refuse: see storage-key.js.
  const client = async () => withSafeKeys(kvs ?? (await forgeKvs()));

  /*
   * Single-writer queue: every read-modify-write in this ledger runs through one promise
   * chain, so two writes of this invocation never interleave. A client that offers a real
   * conditional write (`setIfAbsent(key, value) -> boolean`) is used for the claim, which
   * is what makes the claim safe across concurrent invocations. Forge storage has no
   * documented conditional write for plain `set`, so without `setIfAbsent` the claim is a
   * get-then-set inside this queue, and the architecture's single-writer queue key rule
   * applies: only the Event intake claims, and it runs through one queue consumer.
   */
  let tail = Promise.resolve();
  const exclusive = (fn) => {
    const run = tail.then(fn, fn);
    tail = run.catch(() => {});
    return run;
  };

  const get = async (key) => (await (await client()).get(key)) ?? null;
  const set = async (key, value) => (await client()).set(key, value);

  async function update(transitionKey, patch, now) {
    return exclusive(async () => {
      const rec = await get(runKey(transitionKey));
      if (!rec) throw new Error(`no run for ${transitionKey}`);
      if (patch.status !== undefined && !STATUSES.includes(patch.status)) throw new Error('invalid status');
      const next = { ...rec, ...patch, updatedAt: now };
      await set(runKey(transitionKey), next);
      return next;
    });
  }

  return {
    // @doppel:req R15 -- claim the transition key with a set-if-absent write; a failed run may be claimed again up to 3 attempts
    claim(transitionKey, issueKey, now = Date.now()) {
      return exclusive(async () => {
        const c = await client();
        const fresh = {
          transitionKey, issueKey, status: 'claimed', reason: null, attempts: 1,
          checkpoint: null, fingerprint: null, updatedAt: now,
        };
        if (typeof c.setIfAbsent === 'function') {
          if (await c.setIfAbsent(runKey(transitionKey), fresh)) return { claimed: true, record: fresh };
        } else if (!(await get(runKey(transitionKey)))) {
          await c.set(runKey(transitionKey), fresh);
          return { claimed: true, record: fresh };
        }
        const existing = await get(runKey(transitionKey));
        if (existing && existing.status === 'failed' && existing.attempts < MAX_ATTEMPTS) {
          const retry = { ...existing, status: 'claimed', reason: null, attempts: existing.attempts + 1, updatedAt: now };
          await c.set(runKey(transitionKey), retry);
          return { claimed: true, record: retry };
        }
        return { claimed: false, record: existing };
      });
    },
    getRun: (transitionKey) => get(runKey(transitionKey)),
    // @doppel:req R15 -- run status: claimed, running, posted, skipped, deferred, failed
    setStatus: (transitionKey, status, reason = null, now = Date.now()) => update(transitionKey, { status, reason }, now),
    // @doppel:req R15 -- a failed comment write stores no fingerprint; a third failure is final
    markFailed: (transitionKey, reason, now = Date.now()) => update(transitionKey, { status: 'failed', reason, fingerprint: null }, now),
    canRetry: async (transitionKey) => {
      const r = await get(runKey(transitionKey));
      return !!r && r.status === 'failed' && r.attempts < MAX_ATTEMPTS;
    },
    // @doppel:req R15 -- a retry resumes from the stored checkpoint
    saveCheckpoint: (transitionKey, checkpoint, now = Date.now()) => update(transitionKey, { checkpoint }, now),
    async getCheckpoint(transitionKey) {
      return (await get(runKey(transitionKey)))?.checkpoint ?? null;
    },
    // @doppel:req R15 -- comment id and fingerprint per issue and phase
    async recordPost(issueKey, phase, { commentId, fingerprint, postedAt = Date.now() }) {
      const rec = { commentId, fingerprint, postedAt };
      await set(postKey(issueKey, phase), rec);
      await set(lastPostKey(issueKey), postedAt);
      return rec;
    },
    getPost: (issueKey, phase) => get(postKey(issueKey, phase)),
    // @doppel:req R15 -- time of the last post or update for the issue, for the cooldown
    getLastPostAt: (issueKey) => get(lastPostKey(issueKey)),
    // @doppel:req R15 -- the latest consolidated report of an issue, kept also in dry-run mode
    saveReport: (issueKey, entry) => set(reportKey(issueKey), entry),
    getReport: (issueKey) => get(reportKey(issueKey)),
    // @doppel:req R15 -- post counters per project and hour, and per site and day
    incrementPosts(projectKey, now = Date.now()) {
      return exclusive(async () => {
        const hk = hourCounterKey(projectKey, hourBucket(now));
        const dk = dayCounterKey(dayBucket(now));
        const h = (await get(hk)) ?? { hourBucket: hourBucket(now), projectKey, posts: 0 };
        const d = (await get(dk)) ?? { day: dayBucket(now), posts: 0 };
        h.posts += 1;
        d.posts += 1;
        await set(hk, h);
        await set(dk, d);
        return { hour: h.posts, day: d.posts };
      });
    },
    async getCounters(projectKey, now = Date.now()) {
      const h = await get(hourCounterKey(projectKey, hourBucket(now)));
      const d = await get(dayCounterKey(dayBucket(now)));
      return { hour: h?.posts ?? 0, day: d?.posts ?? 0 };
    },
  };
}

// @doppel:end block=run-ledger
