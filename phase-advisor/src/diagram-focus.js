// @doppel:begin block=issue-panel req=R42,R43 design=codegeist-phase-advisor/evidence/analysis

/*
 * The clickable diagram: the issue panel (UI Kit) shows the view SVG in a Frame (static/diagram) and the
 * two talk through Forge events. Pure code, shared by the panel, the frame bundle and the tests.
 *
 *   frame -> panel  EVENTS.ready  {}                      the frame is listening; send the diagram
 *   panel -> frame  EVENTS.diagram { issueKey, image, direct, rows, selected, filter, expanded }
 *   frame -> panel  EVENTS.block  { issueKey, block }     a block was clicked; block null = click outside the blocks
 *   frame -> panel  EVENTS.expand { issueKey, expanded }  the full screen button; the panel moves the Frame into
 *                                                         a wide modal (a module renders one Frame at a time)
 */
export const EVENTS = Object.freeze({
  ready: 'phase-advisor:diagram-ready',
  diagram: 'phase-advisor:diagram',
  block: 'phase-advisor:block',
  expand: 'phase-advisor:expand',
});

const arr = (v) => (Array.isArray(v) ? v : []);

/** The rows of one block: rows citing it, open ones only unless `all`. */
export const rowsOfBlock = (rows, block, { all = false } = {}) =>
  arr(rows).filter((r) => (all || r.state === 'open') && arr(r.blocks).includes(block));

/**
 * What the diagram highlights. A selected row wins over the block filter; nothing selected and no filter
 * means no focus (everything at full strength).
 *   -> null | { blocks: Set, edgeHit(tokens: string[]) -> boolean }
 * `tokens` are the ids of one drawn edge ("a->b", and "b->a" when it is drawn in both directions).
 */
export function focusOf({ rows = [], selected = null, filter = null } = {}) {
  const row = selected ? arr(rows).find((r) => r.id === selected) : null;
  if (row) {
    const edges = new Set(arr(row.edges));
    return { blocks: new Set(arr(row.blocks)), edgeHit: (tokens) => tokens.some((t) => edges.has(t)) };
  }
  if (filter) {
    return { blocks: new Set([filter]), edgeHit: (tokens) => tokens.some((t) => t.split('->').includes(filter)) };
  }
  return null;
}

/** The next filter after a click on the diagram: the same block again or outside the blocks clears it. */
export const nextFilter = (current, clicked) => (!clicked || clicked === current ? null : clicked);

/** The SVG text of the panel image: a base64 data URI (the overlay) or plain SVG text. */
export function svgTextOf(image) {
  if (typeof image !== 'string') return null;
  const m = /^data:image\/svg\+xml;base64,(.*)$/s.exec(image);
  if (!m) return image.trimStart().startsWith('<') ? image : null;
  const bin = atob(m[1]);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

// @doppel:end block=issue-panel
