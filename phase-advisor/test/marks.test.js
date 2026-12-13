import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clipMarked, mark, pieces, plainText } from '../src/marks.js';

// @doppel:begin block=issue-panel req=R43 design=codegeist-phase-advisor/evidence/analysis

const S = `Is ${mark('c', 'Billing')} updated for ${mark('d', 'distance')} that ${mark('c', 'Ride service')} now sends over ${mark('i', 'ride ended')}?`;

// @doppel:req R43 -- names in a risk sentence carry their kind: component, interface or data
test('a marked sentence splits into text and named pieces', () => {
  assert.deepEqual(pieces(S).filter((p) => p.kind).map((p) => [p.kind, p.text, p.symbol]), [
    ['c', 'Billing', '▣'], ['d', 'distance', '▤'], ['c', 'Ride service', '▣'], ['i', 'ride ended', '⇄'],
  ]);
  assert.equal(pieces('no names').length, 1);
  assert.equal(mark('x', 'Billing'), 'Billing', 'an unknown kind is plain text');
  assert.equal(mark('c', 'A ⟦c:B⟧'), '⟦c:A c:B⟧', 'token characters inside a name cannot open a second name');
  assert.equal(mark('c', '  '), '');
});

// @doppel:req R43 -- plain words for Rovo and matching; the symbols where only text can be shown
test('plainText gives the words, with interfaces quoted, and the symbols on request', () => {
  assert.equal(plainText(S), 'Is Billing updated for distance that Ride service now sends over "ride ended"?');
  assert.equal(plainText(S, { symbols: true }), 'Is ▣ Billing updated for ▤ distance that ▣ Ride service now sends over ⇄ "ride ended"?');
  assert.equal(plainText(S, { symbols: true, quotes: false }).endsWith('⇄ ride ended?'), true);
});

// @doppel:req R43 -- a long row is cut at a word, never inside a name
test('clipMarked cuts at a word and never inside a name', () => {
  assert.equal(clipMarked(S, 200), S);
  const cut = clipMarked(S, 40);
  assert.ok(cut.endsWith('…'));
  assert.ok(plainText(cut, { symbols: true }).length <= 40, plainText(cut, { symbols: true }));
  for (const p of pieces(cut)) if (p.kind) assert.ok(['Billing', 'distance', 'Ride service', 'ride ended'].includes(p.text));
  assert.equal(clipMarked('alpha beta gamma delta', 12), 'alpha beta…');
});
// @doppel:end block=issue-panel
