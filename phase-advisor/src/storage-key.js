import { createHash } from 'node:crypto';

/*
 * Forge storage keys must match /^(?!\s+$)[a-zA-Z0-9:._\s-#]+$/ and stay within 500 characters.
 * Our keys carry risk ids ("interfaces:INT-1:a>b", "impact:IMP-1:a,c") and transition keys
 * ("10001|3|55"), so every other character is written as #xx per UTF-8 byte. '#' and spaces are
 * escaped too, which keeps the encoding one-to-one. A key that is already valid comes out unchanged,
 * so values stored before this encoding still read. Too long a key keeps its first 400 characters
 * and ends with #h<sha256 of the raw key>; '#h' never appears in an escape, so it cannot collide.
 */
export const MAX_KEY_LENGTH = 500;

const escapeChar = (c) => [...Buffer.from(c, 'utf8')].map((b) => `#${b.toString(16).padStart(2, '0')}`).join('');

export function storageKey(key) {
  const raw = String(key);
  const safe = raw.replace(/[^A-Za-z0-9:._-]/gu, escapeChar);
  if (safe.length <= MAX_KEY_LENGTH) return safe;
  return `${safe.slice(0, 400)}#h${createHash('sha256').update(raw).digest('hex')}`;
}

// Wraps a storage client (Forge kvs or a test fake) so every key goes through storageKey.
export function withSafeKeys(db) {
  const out = {
    get: (key, ...rest) => db.get(storageKey(key), ...rest),
    set: (key, value, ...rest) => db.set(storageKey(key), value, ...rest),
    delete: (key, ...rest) => db.delete(storageKey(key), ...rest),
  };
  if (typeof db.setIfAbsent === 'function') out.setIfAbsent = (key, value) => db.setIfAbsent(storageKey(key), value);
  return out;
}
