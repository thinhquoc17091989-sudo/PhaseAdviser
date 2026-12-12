// @doppel:begin block=analysis req=R35,R42,R43,R45 design=codegeist-phase-advisor/evidence/analysis

/*
 * Pure code over the approved architecture snapshot (model.json with all its views) and the view SVGs.
 *   touchedViews(model, { direct, indirect, risks })  the views the change touches, most relevant first
 *   viewOfRow(row, views, currentId)                  the view to show for a row
 *   checkSnapshot(model, pages)                       one approved commit, and each SVG matching its view
 *   pickOutline(model)                                the views the part picker walks (no SVG)
 *   fileNameHints(model, files, already)              parts the file names of unread attachments hint at
 * The risks are always evaluated on the whole model; the views only decide which diagrams to show.
 */

const arr = (v) => (Array.isArray(v) ? v : []);
const uniq = (xs) => [...new Set(xs)];
const short = (c) => String(c).slice(0, 7);

/** A view's title for people; the top view, titled by its id, is the overview, a sub view its last id part. */
export function viewTitle(v) {
  const t = v?.title ?? v?.id ?? '';
  if (t !== v?.id) return t;
  return v?.parent ? String(t).split('/').pop() : 'Overview';
}

/** Blocks drawn on a view: its own blocks, and the blocks of other views it shows as context. */
export function blocksOfView(model, viewId) {
  const own = arr(model?.blocks).filter((b) => b.view === viewId).map((b) => b.id);
  const context = arr(model?.contexts).filter((c) => c.view === viewId).map((c) => c.id);
  return { own, context, all: uniq([...own, ...context]) };
}

/**
 * The views the change touches. A view counts when one of its own blocks is changed, affected or named by a
 * risk, when a risk concerns an exchange drawn on it, or when it is the inside view of a changed part.
 * A block shown only as context does not make a view count: its own view already shows it.
 * Order: the view of the first changed part, then views with more changed parts, then more affected ones.
 *   -> [{ id, title, parent, blocks, own, direct, affected, inside }]
 */
export function touchedViews(model, { direct = [], indirect = [], risks = [] } = {}) {
  const views = arr(model?.views);
  const byId = new Map(arr(model?.blocks).map((b) => [b.id, b]));
  const riskBlocks = uniq(arr(risks).flatMap((r) => arr(r.blocks)));
  // A risk edge names its ends; the model edge with the same ends says on which view it is drawn.
  const edgeView = (e) => e?.view ?? arr(model?.edges).find((m) => m.from === e?.from && m.to === e?.to)?.view;
  const riskEdgeViews = new Set(arr(risks).flatMap((r) => arr(r.edges)).map(edgeView).filter(Boolean));
  const insideOf = new Map();
  for (const id of direct) {
    const d = byId.get(id)?.detail;
    if (d) insideOf.set(d, [...(insideOf.get(d) ?? []), id]);
  }
  const out = [];
  for (const [i, v] of views.entries()) {
    const { own, all } = blocksOfView(model, v.id);
    const mine = (ids) => ids.filter((id) => own.includes(id));
    const d = mine(direct);
    const affected = uniq(mine([...indirect, ...riskBlocks])).filter((id) => !d.includes(id));
    const inside = insideOf.get(v.id) ?? [];
    if (!d.length && !affected.length && !inside.length && !riskEdgeViews.has(v.id)) continue;
    out.push({ id: v.id, title: v.title ?? v.id, parent: v.parent ?? null, blocks: all, own, direct: d, affected, inside, order: i });
  }
  const first = byId.get(direct[0])?.view;
  out.sort((a, b) => (b.id === first) - (a.id === first) || b.direct.length - a.direct.length
    || (b.affected.length + b.inside.length) - (a.affected.length + a.inside.length) || a.order - b.order);
  return out.map(({ order, ...v }) => v);
}

/** The view to show for a row: the current one when it draws one of the row's parts, else the first that does. */
export function viewOfRow(row, views, currentId = null) {
  const blocks = arr(row?.blocks);
  const draws = (v) => arr(v?.blocks).some((b) => blocks.includes(b));
  const current = arr(views).find((v) => v.id === currentId);
  if (current && draws(current)) return current.id;
  // Prefer a view that has the part as its own block over one that shows it as context.
  return arr(views).find((v) => arr(v.own).some((b) => blocks.includes(b)))?.id
    ?? arr(views).find(draws)?.id ?? currentId ?? arr(views)[0]?.id ?? null;
}

/**
 * What the part picker walks, without any SVG: the view to start in (the top one), and per view its title,
 * parent, own parts, and the parts that open into another view.
 *   -> { start, views: [{ id, title, parent, own: [id], opens: [{ block, view }] }] }
 */
export function pickOutline(model) {
  const views = arr(model?.views);
  const blocks = arr(model?.blocks);
  const known = new Set(views.map((v) => v.id));
  return {
    start: (views.find((v) => !v.parent) ?? views[0])?.id ?? null,
    views: views.map((v) => {
      const own = blocks.filter((b) => b.view === v.id);
      return {
        id: v.id, title: viewTitle(v), parent: v.parent ?? null,
        own: own.map((b) => b.id),
        opens: own.filter((b) => b.detail && b.detail !== v.id && known.has(b.detail)).map((b) => ({ block: b.id, view: b.detail })),
      };
    }),
  };
}

// File names say little: these words never point at a part on their own.
const FILE_WORDS_IGNORED = new Set(['image', 'images', 'screen', 'screenshot', 'screenshots', 'photo', 'picture', 'scan', 'copy', 'final', 'draft', 'file', 'export', 'from', 'with', 'error', 'issue', 'report', 'output']);
const wordsOf = (s) => String(s ?? '').toLowerCase().split(/[^\p{L}]+/u).filter((w) => w.length >= 4);
const singular = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

/**
 * Parts that the file names of unread attachments hint at ("BIKE-5-terminal-screen.png" -> Dock terminals).
 * A hint only: returned as suggestions, never mapped. Parts already suggested are left out; at most `max`.
 *   -> [{ id, name, quote, why: 'file name' }]
 */
export function fileNameHints(model, files = [], already = [], max = 3) {
  const taken = new Set(arr(already).map((s) => s.id));
  const scored = [];
  for (const b of arr(model?.blocks)) {
    if (taken.has(b.id)) continue;
    const nameWords = wordsOf(b.name).map(singular).filter((w) => !FILE_WORDS_IGNORED.has(w));
    if (!nameWords.length) continue;
    for (const f of arr(files)) {
      // the issue key in a file name ("BIKE-5-…") is not about a part
      const base = String(f?.filename ?? '').replace(/\.[a-z0-9]+$/i, '').replace(/\b[A-Z][A-Z0-9_]+-\d+\b/g, ' ');
      const fileWords = new Set(wordsOf(base).map(singular).filter((w) => !FILE_WORDS_IGNORED.has(w)));
      const hits = nameWords.filter((w) => fileWords.has(w)).length;
      if (hits) { scored.push({ id: b.id, name: b.name ?? b.id, quote: f.filename, why: 'file name', hits }); break; }
    }
  }
  return scored.sort((a, b) => b.hits - a.hits).slice(0, max).map(({ hits, ...s }) => s);
}

const attr = (svg, name) => new RegExp(`<svg\\b[^>]*\\s${name}="([^"]*)"`).exec(String(svg ?? ''))?.[1] ?? null;
const dataBlocks = (svg) => uniq([...String(svg ?? '').matchAll(/<g\b[^>]*\sdata-block="([^"]*)"/g)].map((m) => m[1]));

/**
 * Checks that the diagrams belong to the approved snapshot.
 * pages: [{ viewId, svg, pageId?, version? }] for the views that were read (a missing view has svg null).
 *   -> { commit, at, by, consistent, warnings: [text], views: [{ id, pageId, version, commit }] }
 * Warnings in plain words: views approved at different commits, a diagram from another commit
 * (optional data-commit on the svg root), a diagram missing a part of its view or showing a part that is not on it.
 */
export function checkSnapshot(model, pages = []) {
  const views = arr(model?.views);
  const title = (id) => viewTitle(views.find((v) => v.id === id) ?? { id });
  const names = new Map(arr(model?.blocks).map((b) => [b.id, b.name ?? b.id]));
  const name = (id) => names.get(id) ?? id;
  const warnings = [];

  const approved = views.map((v) => ({ id: v.id, a: v.approved ?? model?.approved ?? null }));
  const commits = uniq(approved.map((x) => x.a?.commit).filter(Boolean));
  // Views are reviewed one by one, so a view nobody changed keeps its older approval: different commits are normal.
  if (commits.length && approved.some((x) => !x.a?.commit)) {
    warnings.push(`${approved.filter((x) => !x.a?.commit).map((x) => title(x.id)).join(', ')} ${approved.filter((x) => !x.a?.commit).length === 1 ? 'is' : 'are'} not approved yet. Review and approve in Doppelgeist, then publish.`);
  }
  const latest = approved.map((x) => x.a).filter(Boolean).sort((a, b) => String(b.at ?? '').localeCompare(String(a.at ?? '')))[0] ?? null;

  const out = [];
  for (const p of arr(pages)) {
    const view = views.find((v) => v.id === p.viewId);
    if (!view) continue;
    const viewCommit = (view.approved ?? model?.approved)?.commit ?? null;
    if (!p.svg) {
      warnings.push(`The diagram of ${title(view.id)} was not found.`);
      out.push({ id: view.id, pageId: p.pageId ?? null, version: p.version ?? null, commit: null });
      continue;
    }
    const svgCommit = attr(p.svg, 'data-commit');
    if (svgCommit && viewCommit && !viewCommit.startsWith(svgCommit) && !svgCommit.startsWith(viewCommit)) {
      warnings.push(`The diagram of ${title(view.id)} is from commit ${short(svgCommit)}, the architecture from ${short(viewCommit)}.`);
    }
    const drawn = dataBlocks(p.svg);
    // An SVG without data-block ids is shown as it is; there is nothing to compare.
    if (drawn.length) {
      const { own, all } = blocksOfView(model, view.id);
      const missing = own.filter((id) => !drawn.includes(id));
      const extra = drawn.filter((id) => !all.includes(id));
      if (missing.length) warnings.push(`The diagram of ${title(view.id)} does not show ${missing.map(name).join(', ')}.`);
      if (extra.length) warnings.push(`The diagram of ${title(view.id)} shows ${extra.map(name).join(', ')}, which the architecture does not have there.`);
    }
    out.push({ id: view.id, pageId: p.pageId ?? null, version: p.version ?? null, commit: svgCommit ?? viewCommit });
  }
  return {
    // the latest approval: with views approved at different times, the newest one
    commit: commits.length === 1 ? commits[0] : (latest?.commit ?? null),
    at: latest?.at ?? null,
    by: latest?.by ?? null,
    consistent: warnings.length === 0,
    warnings,
    views: out,
  };
}

// @doppel:end block=analysis
