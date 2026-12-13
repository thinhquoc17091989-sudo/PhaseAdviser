// @doppel:begin block=issue-panel req=R43 design=codegeist-phase-advisor/evidence/analysis

/*
 * Marks: names inside a risk sentence, so the panel can show what kind of thing each one is.
 *   component  ▣ Billing         (drawn bold)
 *   interface  ⇄ charge ride     (drawn as inline code)
 *   data       ▤ ride record     (drawn in italics)
 * Requirements stay in plain quotes.
 *
 * A marked sentence is a string with tokens ⟦c:Billing⟧, ⟦i:charge ride⟧, ⟦d:ride record⟧. It stays a string,
 * so it can be stored and compared; plainText() gives the words for Rovo and for matching, pieces() what to draw.
 */

export const MARK_SYMBOL = Object.freeze({ c: '▣', i: '⇄', d: '▤' });
export const MARK_KIND = Object.freeze({ c: 'component', i: 'interface', d: 'data' });
const TOKEN = /⟦([cid]):([^⟦⟧]*)⟧/g;
const NBSP = ' ';

/** One name, marked; the token characters are taken out of the name so it cannot break the sentence. */
export function mark(kind, text) {
  const t = String(text ?? '').replace(/[⟦⟧]/g, '').trim();
  if (!t) return '';
  return MARK_SYMBOL[kind] ? `⟦${kind}:${t}⟧` : t;
}

/** The sentence in pieces: [{ text, kind: null|'c'|'i'|'d', symbol }]. */
export function pieces(s) {
  const out = [];
  const text = String(s ?? '');
  let at = 0;
  for (const m of text.matchAll(TOKEN)) {
    if (m.index > at) out.push({ text: text.slice(at, m.index), kind: null, symbol: null });
    out.push({ text: m[2], kind: m[1], symbol: MARK_SYMBOL[m[1]] });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push({ text: text.slice(at), kind: null, symbol: null });
  return out;
}

/**
 * The sentence in words. Interfaces keep quotes so they read as what is sent (`quotes: false` gives the words as the
 * panel draws them, in a code chip); with `symbols`, each name has its symbol in front (for places that show text
 * only, such as a heading).
 */
export function plainText(s, { symbols = false, quotes = true } = {}) {
  return pieces(s).map((p) => {
    if (!p.kind) return p.text;
    const words = p.kind === 'i' && quotes ? `"${p.text}"` : p.text;
    return symbols ? `${p.symbol}${NBSP}${words}` : words;
  }).join('');
}

const visible = (p) => (p.kind ? p.text.length + 2 : p.text.length);

/**
 * Cuts a marked sentence to `n` visible characters (a symbol and its space count as two) at a word, adding "…".
 * A name is never cut in half: one that does not fit is left out with what follows it.
 */
export function clipMarked(s, n) {
  const all = pieces(String(s ?? '').replace(/\s+/g, ' ').trim());
  const total = all.reduce((sum, p) => sum + visible(p), 0);
  const back = (ps) => ps.map((p) => (p.kind ? `⟦${p.kind}:${p.text}⟧` : p.text)).join('');
  if (total <= n) return back(all);
  const out = [];
  let used = 0;
  for (const p of all) {
    const len = visible(p);
    if (used + len <= n - 1) { out.push(p); used += len; continue; }
    if (!p.kind) {
      const room = n - 1 - used;
      const cut = p.text.slice(0, room);
      const space = cut.lastIndexOf(' ');
      const keep = space > 0 ? cut.slice(0, space) : (out.length ? '' : cut);
      if (keep) out.push({ ...p, text: keep });
    }
    break;
  }
  const last = out[out.length - 1];
  if (last && !last.kind) last.text = last.text.replace(/[\s,;:·/–-]+$/, '');
  return `${back(out)}…`;
}
// @doppel:end block=issue-panel
