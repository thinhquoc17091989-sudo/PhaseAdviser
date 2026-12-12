// @doppel:begin block=analysis req=R35,R42,R43,R45 design=codegeist-phase-advisor/evidence/analysis

/*
 * Pure code over the approved architecture snapshot (model.json with all its views) and the view SVGs.
 *   touchedViews(model, { direct, indirect, risks })  the views the change touches, most relevant first
 *   viewOfRow(row, views, currentId)                  the view to show for a row
 *   checkSnapshot(model, pages)                       one approved commit, and each SVG matching its view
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
  if (commits.length > 1) {
    warnings.push(`The views were approved at different commits: ${approved.filter((x) => x.a?.commit).map((x) => `${title(x.id)} ${short(x.a.commit)}`).join(', ')}.`);
  }
  if (commits.length && approved.some((x) => !x.a?.commit)) {
    warnings.push(`Not approved: ${approved.filter((x) => !x.a?.commit).map((x) => title(x.id)).join(', ')}.`);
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
    commit: commits.length === 1 ? commits[0] : null,
    at: latest?.at ?? null,
    by: latest?.by ?? null,
    consistent: warnings.length === 0,
    warnings,
    views: out,
  };
}

// @doppel:end block=analysis
