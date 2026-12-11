// @doppel:begin block=diagram-overlay req=R42 design=codegeist-phase-advisor/evidence/analysis

/*
 * DiagramOverlay: recolours the sanitized view SVG by `data-block` and returns a data URI.
 * Pure code, no dependencies. The first <rect> after `<g data-block="...">` is the block's box.
 *
 *   overlayDiagram({ svg, risks, handled, changedBlocks })
 *     svg           sanitized view SVG (string)
 *     risks         [{ id, severity: 'high'|'medium'|'low', blocks: [blockId] }]
 *     handled       ids of risks marked handled (Set or array); those are not open
 *     changedBlocks block ids changed since the CR was first analysed (Set or array)
 *   -> 'data:image/svg+xml;base64,...'; the input string unchanged when the SVG has no data-block.
 */

// Atlassian design tokens, light mode hex values.
export const TOKENS = Object.freeze({
  high: { fill: '#FFECEB', stroke: '#C9372C' },   // color.background.danger, color.border.danger
  medium: { fill: '#FFF7D6', stroke: '#B38600' }, // color.background.warning, color.border.warning
  changed: '#0C66E4',                             // color.border.brand, outline of changed blocks
});

const RANK = { low: 1, medium: 2, high: 3 };

const escAttr = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const toSet = (v) => new Set(v ? [...v] : []);

const setAttr = (tag, name, value) => (new RegExp(`\\s${name}="[^"]*"`).test(tag)
  ? tag.replace(new RegExp(`(\\s${name}=)"[^"]*"`), `$1"${value}"`)
  : tag.replace(/\s*(\/?)>$/, ` ${name}="${value}"$1>`));

/** Highest severity among the open risks of each block: Map(blockId -> 'high'|'medium'|'low'). */
// @doppel:req R42 -- a block is coloured by the highest severity of its open risks (handled risks do not count)
export function highestOpenSeverity(risks, handled) {
  const done = toSet(handled);
  const out = new Map();
  for (const r of risks || []) {
    if (!r || done.has(r.id) || !RANK[r.severity]) continue;
    for (const b of r.blocks || []) {
      if (!out.has(b) || RANK[r.severity] > RANK[out.get(b)]) out.set(b, r.severity);
    }
  }
  return out;
}

export function overlayDiagram({ svg, risks = [], handled = [], changedBlocks = [] } = {}) {
  // @doppel:req R42 -- an SVG without data-block ids is returned unchanged
  if (typeof svg !== 'string' || !/<g\b[^>]*\sdata-block="[^"]*"/.test(svg)) return svg;

  const severity = highestOpenSeverity(risks, handled);
  const changed = toSet(changedBlocks);

  const out = svg.replace(/(<g\b[^>]*\sdata-block=")([^"]*)("[^>]*>)(\s*)(<rect\b[^>]*>)/g,
    (all, head, id, tail, ws, rect) => {
      const idPlain = id.replace(/&quot;/g, '"').replace(/&amp;/g, '&');
      let box = rect;
      // @doppel:req R42 -- high is red, medium is amber, low and none stay unchanged
      const tone = TOKENS[severity.get(idPlain)];
      if (tone) {
        box = setAttr(setAttr(box, 'fill', tone.fill), 'stroke', tone.stroke);
      }
      let extra = '';
      // @doppel:req R42 -- blocks changed since the CR was first analysed get an outline
      if (changed.has(idPlain)) {
        const w = /\swidth="([\d.]+)"/.exec(rect);
        const h = /\sheight="([\d.]+)"/.exec(rect);
        if (w && h) {
          extra = `<rect x="-4" y="-4" rx="9" width="${Number(w[1]) + 8}" height="${Number(h[1]) + 8}" `
            + `fill="none" stroke="${TOKENS.changed}" stroke-width="2.5" stroke-dasharray="6 3" `
            + `data-overlay="changed" data-overlay-block="${escAttr(idPlain)}"/>`;
        }
      }
      return `${head}${id}${tail}${ws}${box}${extra}`;
    });

  return `data:image/svg+xml;base64,${Buffer.from(out, 'utf8').toString('base64')}`;
}

// @doppel:end block=diagram-overlay
