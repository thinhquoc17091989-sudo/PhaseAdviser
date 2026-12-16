import { createHash } from 'node:crypto';

// @doppel:begin block=lookup-cache req=R44 design=docs/ai-strategy.html

/*
 * Holds the Confluence lookups of the panel for a time the project chooses, so the panel does not ask Confluence
 * the same thing at every open:
 *   - the search that finds the architecture page, and the search that finds the lesson pages
 *   - the list of view pages under the architecture page
 * Page bodies are not held here: they are already kept by page id and version (model-reader, lessons).
 * Jira is never held: the status, comments and history decide the stage and the Timeline.
 * What one person's search returned is kept for that person only, so no one sees a page they could not find.
 */

export { DEFAULT_REFRESH_MINUTES, REFRESH_CHOICES, REFRESH_LABEL } from './refresh-choices.js';

/** "12 minutes", "3 hours", "less than a minute": how long ago something was read. */
export function ago(ms) {
  const m = Math.floor(Math.max(0, ms) / 60000);
  if (m < 1) return 'less than a minute';
  if (m < 60) return `${m} minute${m === 1 ? '' : 's'}`;
  const h = Math.floor(m / 60);
  return `${h} hour${h === 1 ? '' : 's'}`;
}

// only these reads are held; a body read keeps its own page id and version cache
const HELD = /^\/wiki\/rest\/api\/content\/search$|^\/wiki\/api\/v2\/pages\/[^/]+\/children$/;
const isHeld = (path, init) => (!init?.method || String(init.method).toUpperCase() === 'GET') && HELD.test(String(path).split('?')[0]);

const replay = (status, data) => ({ ok: true, status, json: async () => data });

/**
 * Wraps a client so held Confluence reads are answered from `store` while they are younger than `ttlMs`.
 *   store      { get(key), set(key, value) }, sync or async
 *   scope      who the answers belong to (the account id)
 *   ttlMs      0 or less: nothing is held
 *   refresh    true: ask Confluence anyway and keep the new answer
 * `lookupInfo()` tells what this panel open used: { held, cachedAt } (cachedAt: the oldest held answer, or null).
 */
export function withLookupCache(client, { store, scope = '', ttlMs = 0, refresh = false, now = () => Date.now() } = {}) {
  const info = { held: 0, cachedAt: null };
  const lookupInfo = () => ({ ...info });
  if (!store || !(ttlMs > 0) || typeof client?.confluence !== 'function') return { ...client, lookupInfo };
  const keyOf = (path) => createHash('sha256').update(`${scope}\u0001${path}`).digest('hex');
  return {
    ...client,
    lookupInfo,
    async confluence(path, init) {
      if (!isHeld(path, init)) return client.confluence(path, init);
      const key = keyOf(path);
      if (!refresh) {
        try {
          const hit = await store.get(key);
          if (hit && typeof hit.at === 'number' && 'data' in hit && now() - hit.at < ttlMs && hit.at <= now()) {
            info.held += 1;
            info.cachedAt = info.cachedAt === null ? hit.at : Math.min(info.cachedAt, hit.at);
            return replay(hit.status ?? 200, hit.data);
          }
        } catch { /* a store failure only costs a read */ }
      }
      const res = await client.confluence(path, init);
      if (!res?.ok) return res;
      let data;
      try { data = await res.json(); } catch { return res; }
      // an empty list is not held: a page or lesson that has just been added must show at the next open
      const empty = Array.isArray(data?.results) && data.results.length === 0;
      if (!empty) { try { await store.set(key, { at: now(), status: res.status, data }); } catch { /* the answer does not depend on the store */ } }
      return replay(res.status, data);
    },
  };
}

// @doppel:end block=lookup-cache
