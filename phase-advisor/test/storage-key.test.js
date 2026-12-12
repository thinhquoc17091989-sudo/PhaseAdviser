import { test } from 'node:test';
import assert from 'node:assert/strict';
import { storageKey, MAX_KEY_LENGTH } from '../src/storage-key.js';
import { createReviewState } from '../src/review-state.js';
import { createRunLedger } from '../src/ledger.js';

// The pattern Forge storage enforces (error seen live: Field 'key' must match pattern ...).
const FORGE_KEY = /^(?!\s+$)[a-zA-Z0-9:._\s\-#]+$/;
const valid = (k) => FORGE_KEY.test(k) && k.length <= MAX_KEY_LENGTH;

// A fake that refuses keys the way Forge does.
function strictKvs() {
  const data = new Map();
  const check = (k) => { if (!valid(k)) throw new Error(`Field 'key' must match pattern: ${k}`); };
  return {
    data,
    get: async (k) => { check(k); return data.get(k); },
    set: async (k, v) => { check(k); data.set(k, v); },
    delete: async (k) => { check(k); data.delete(k); },
  };
}

test('keys that are already valid are unchanged', () => {
  for (const k of ['analysis:BIKE-1', 'model:9797633:4', 'project-settings:BIKE', 'impact:ab12', 'counter:site:2026-12-12']) {
    assert.equal(storageKey(k), k);
  }
});

test('risk ids, transition keys and other characters become valid, one-to-one', () => {
  const raw = [
    'handled:BIKE-1:interfaces:INT-1:a>b',
    'handled:BIKE-1:impact:IMP-1:a,c',
    'handled:BIKE-1:impact:IMP-1:bike-share/riding',
    'flagged:BIKE-2:10001|3|55',
    'post:BIKE-2|review',
    'a#3e', 'a>', 'a b', 'ü·€😀',
  ];
  const out = raw.map(storageKey);
  for (const k of out) assert.ok(valid(k), k);
  assert.equal(new Set(out).size, raw.length);
});

test('a very long key is shortened with a hash and stays distinct', () => {
  const a = `handled:BIKE-1:impact:IMP-1:${'x>'.repeat(400)}`;
  const b = `${a}y`;
  assert.ok(valid(storageKey(a)));
  assert.notEqual(storageKey(a), storageKey(b));
});

test('review state works on storage that enforces Forge keys', async () => {
  const state = createReviewState({ kvs: strictKvs() });
  const ids = ['interfaces:INT-1:a>b', 'impact:IMP-1:a,c', 'impact:IMP-1:bike-share/riding'];
  await state.saveAnalysis('BIKE-1', { risks: ids.map((id) => ({ id })) });
  assert.equal(await state.openRiskCount('BIKE-1'), 3);
  await state.markHandled('BIKE-1', ids[0], { by: 'u1', at: 1 });
  assert.equal((await state.getHandled('BIKE-1', ids[0])).by, 'u1');
  assert.equal(await state.openRiskCount('BIKE-1'), 2);
  await state.clearHandled('BIKE-1', ids[0]);
  assert.equal(await state.openRiskCount('BIKE-1'), 3);
  await state.setFlagged('BIKE-1', '10001|3|55');
  assert.ok(await state.getFlagged('BIKE-1', '10001|3|55'));
});

test('run ledger works on storage that enforces Forge keys', async () => {
  const ledger = createRunLedger({ kvs: strictKvs() });
  assert.equal((await ledger.claim('10001|3|55', 'BIKE-2', 1)).claimed, true);
  await ledger.recordPost('BIKE-2', 'review', { commentId: 'c1', fingerprint: 'f', postedAt: 2 });
  assert.equal((await ledger.getPost('BIKE-2', 'review')).commentId, 'c1');
});
