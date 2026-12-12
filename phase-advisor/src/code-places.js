// @doppel:begin block=context-actions req=R43 design=codegeist-phase-advisor/evidence
import { normaliseRepoUrl, repoFileLink } from './knowledge.js';

/**
 * Where a part or a requirement is in the code, from the `where` and `reqWhere` fields Doppelgeist exports
 * (worked out at the approved commit of the part's view). Each place gets a link to the lines in the
 * repository, github.dev for GitHub, and links that open it in Kiro or VS Code through Doppelgeist.
 * The fields are optional: a model without them gives no places, and the panel keeps its file links.
 */

const arr = (v) => (Array.isArray(v) ? v : []);
const HOWS = ['marker', 'anchor', 'symbol', 'phrase', 'file'];
const MAX_AT = 200;
// The ids Doppelgeist's link handler accepts (it refuses the link otherwise); other schemes go by file and line.
const EDITOR_REQ = /^R\d+$/;
const EDITOR_BLOCK = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,99}$/;
const COMMIT = /^[0-9a-f]{7,40}$/i;

// @doppel:req R43 -- how sure the place is, in plain words: nothing to say for code marked by Doppelgeist
export const HOW_NOTE = Object.freeze({
  marker: null,
  anchor: 'found by name',
  symbol: 'found by name',
  phrase: 'best guess from the requirement',
  file: 'the part\'s file',
});

const safeFile = (f) => typeof f === 'string' && f.length > 0 && f.length <= 300
  && !/(^|\/)\.\.(\/|$)/.test(f) && !f.startsWith('/') && !/^[A-Za-z]:/.test(f) && !/[\\\0\r\n]/.test(f);
const lineNo = (n) => (Number.isInteger(n) && n >= 1 && n < 10_000_000 ? n : null);

/** The places of one `where` list that are well formed; the rest are dropped. */
export function validPlaces(list) {
  const out = [];
  for (const p of arr(list)) {
    if (!p || typeof p !== 'object' || !safeFile(p.file) || !HOWS.includes(p.how)) continue;
    const from = lineNo(p.from);
    if (!from) continue;
    const to = lineNo(p.to) && p.to >= from ? p.to : from;
    const at = typeof p.at === 'string' && !/[\r\n\0]/.test(p.at) ? p.at.trim().slice(0, MAX_AT) : '';
    out.push({ file: p.file, from, to, how: p.how, at });
  }
  return out;
}

/** The lines in words: "lines 12–145", "line 83", or nothing for a whole file. */
export function linesOf(place) {
  if (place.how === 'file') return '';
  return place.to > place.from ? `lines ${place.from}–${place.to}` : `line ${place.from}`;
}

/** The place in the repository's web view at the commit, the lines highlighted; null without a repository or commit. */
export function lineLink(repoUrl, commit, place) {
  const base = repoFileLink(repoUrl, commit, place.file);
  if (!base || place.how === 'file') return base;
  const { from, to } = place;
  if (base.startsWith('https://bitbucket.org/')) return `${base}#lines-${from}${to > from ? `:${to}` : ''}`;
  if (base.startsWith('https://gitlab.com/')) return `${base}#L${from}${to > from ? `-${to}` : ''}`;
  return `${base}#L${from}${to > from ? `-L${to}` : ''}`;
}

/** The file in github.dev (an editor in the browser, nothing to install); GitHub only. */
export function browserEditorLink(repoUrl, commit, place) {
  const base = repoFileLink(repoUrl, commit, place.file);
  return base && base.startsWith('https://github.com/') ? base.replace('https://github.com/', 'https://github.dev/') : null;
}

// @doppel:req R43 -- the link Doppelgeist opens in the editor: the same parts and order as its own buildLink
/** `kiro://doppel.doppel/open?...` or `vscode://...`; null without a repository. */
export function editorLink(scheme, { repoUrl, commit, block, req, place }) {
  if (scheme !== 'kiro' && scheme !== 'vscode') return null;
  const repo = normaliseRepoUrl(repoUrl);
  if (!repo) return null;
  const q = new URLSearchParams();
  q.set('repo', repo);
  if (typeof commit === 'string' && COMMIT.test(commit)) q.set('commit', commit.toLowerCase());
  const okBlock = typeof block === 'string' && EDITOR_BLOCK.test(block) && !block.includes('..');
  if (okBlock) q.set('block', block);
  if (okBlock && typeof req === 'string' && EDITOR_REQ.test(req)) q.set('req', req);
  if (place) {
    q.set('file', place.file);
    if (place.how !== 'file') {
      q.set('line', String(place.from));
      if (place.at) q.set('at', place.at);
    }
  }
  if (!q.has('block') && !q.has('file')) return null;
  return `${scheme}://doppel.doppel/open?${q.toString()}`;
}

const short = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (t.length <= n) return t;
  const cut = t.slice(0, n - 1);
  return `${cut.slice(0, cut.lastIndexOf(' ') > n / 2 ? cut.lastIndexOf(' ') : cut.length)}…`;
};

/** The commit a part's places were found at: its view's approval, else the model's. */
const commitOf = (model, block, fallback) => {
  const view = arr(model?.views).find((v) => v.id === block.view);
  const c = view?.approved?.commit;
  return typeof c === 'string' && COMMIT.test(c) ? c : fallback;
};

// @doppel:req R43 -- where a risk is in the code: its parts' places, then the places of the requirements it names
/**
 * The places of `blocks` (part ids) and `requirements` (requirement ids), most useful first:
 *   { places: [{ kind: 'part'|'requirement', block, req, about, file, from, to, lines, label, how, note,
 *                link, dev, kiro, vscode }], more }
 * A requirement's place is looked up in the risk's parts first, then in any part. At most `max` places.
 */
export function codePlaces(model, { blocks = [], requirements = [], repoUrl = null, commit = null, max = 6 } = {}) {
  const all = arr(model?.blocks);
  const byId = new Map(all.map((b) => [b.id, b]));
  const mine = arr(blocks).map((id) => byId.get(id)).filter(Boolean);
  const places = [];
  const seen = new Set();
  const add = (block, place, extra) => {
    const key = `${extra.kind}|${extra.req ?? block.id}|${place.file}|${place.from}`;
    if (seen.has(key)) return;
    seen.add(key);
    const at = commitOf(model, block, commit);
    places.push({
      ...extra,
      block: block.id,
      file: place.file,
      from: place.from,
      to: place.to,
      lines: linesOf(place),
      label: [place.file, linesOf(place)].filter(Boolean).join(' '),
      how: place.how,
      note: HOW_NOTE[place.how],
      link: lineLink(repoUrl, at, place),
      dev: browserEditorLink(repoUrl, at, place),
      // No editor link: Jira's panel drops kiro:// and vscode:// links without a word, and github.dev (an https link
      // Jira lets through) already opens the code in VS Code in the browser. editorLink stays for Doppelgeist's contract.
    });
  };
  for (const req of arr(requirements)) {
    const owners = [...mine, ...all.filter((b) => !mine.includes(b))];
    for (const b of owners) {
      const found = validPlaces(b.reqWhere?.[req]);
      if (!found.length) continue;
      const text = arr(b.requirements).find((r) => r?.id === req)?.text;
      for (const p of found) add(b, p, { kind: 'requirement', req, about: text ? `"${short(text, 70)}"` : req });
      break;
    }
  }
  for (const b of mine) {
    for (const p of validPlaces(b.where)) add(b, p, { kind: 'part', req: null, about: b.name ?? b.id });
  }
  // Sure places first (marked in the code), the order above kept otherwise.
  const rank = (p) => HOWS.indexOf(p.how);
  const sorted = places.map((p, i) => [p, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([p]) => p);
  return { places: sorted.slice(0, max), more: Math.max(0, sorted.length - max) };
}

/** The places for the Rovo expert: words and the web link only (an editor link means nothing in a chat). */
export function placesForAgent(places) {
  return arr(places).map((p) => ({
    about: p.kind === 'requirement' ? `requirement ${p.about}` : `part ${p.about}`,
    file: p.file,
    lines: p.lines || 'the whole file',
    how: p.note ?? 'marked in the code',
    link: p.link ?? null,
  }));
}
// @doppel:end block=context-actions
