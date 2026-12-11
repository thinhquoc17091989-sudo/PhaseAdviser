import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import * as handlers from '../src/handlers.js';
import { createPrepare } from '../src/handlers.js';

const ok = (body) => ({ ok: true, status: 200, json: async () => body });

test('every function handler named in the manifest is exported', async () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const names = [...manifest.matchAll(/handler: (\w[\w-]*)\.(\w+)/g)];
  assert.ok(names.length >= 11);
  for (const [, file, fn] of names) {
    const mod = file === 'handlers' ? handlers : await import(`../src/${file}.js`);
    assert.ok(mod[fn] !== undefined, `${file}.${fn} is exported`);
  }
});

test('prepare decides the phase and gives per-specialist context', async () => {
  const client = {
    jira: async (path) => {
      if (path.includes('/changelog')) return ok({ values: [] });
      if (path.includes('search/jql')) return ok({ issues: [] });
      if (path.startsWith('/rest/api/3/issue/')) {
        return ok({ key: 'ABC-1', fields: { summary: 'Brake timeout', issuetype: { name: 'Story' }, status: { name: 'In Review', statusCategory: { key: 'indeterminate' } }, labels: [], components: [] } });
      }
      return { ok: false, status: 404, json: async () => ({}) };
    },
    confluence: async () => ({ ok: false, status: 404, json: async () => ({}) }),
  };
  const mem = new Map();
  const kvs = { get: async (k) => mem.get(k), set: async (k, v) => mem.set(k, v) };
  const store = { getSetupState: async () => ({ value: null, missing: true, reason: 'not set' }), getLifecycleOverride: async () => ({ value: null, missing: true }), getStyleOverride: async () => ({ value: null, missing: true }) };
  const prep = await createPrepare({ client, store, kvs })({ projectKey: 'ABC', issueKey: 'ABC-1' });
  assert.equal(prep.phase, 'review');
  const ctx = await prep.context({ topic: 'safety-compliance', evidenceSpec: { terms: ['hazard'] } });
  assert.equal(ctx.issue.key, 'ABC-1');
  assert.ok(['Deep', 'Partial', 'Generic'].includes(ctx.depth.level));
});
