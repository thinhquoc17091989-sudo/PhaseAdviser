// The clickable diagram inside the issue panel's Frame. Bundled into static/diagram/diagram.js by
// `npm run build:frame`; the bundle is committed so `forge deploy` needs no build step.
import { events } from '@forge/bridge';
import { EVENTS, focusOf, rowsOfBlock, svgTextOf } from '../diagram-focus.js';

const host = document.getElementById('diagram');
const expand = document.getElementById('expand');
let state = null;

expand.addEventListener('click', () => {
  events.emit(EVENTS.expand, { issueKey: state?.issueKey ?? null, expanded: !state?.expanded });
});
let shownImage = null;
let svg = null;

/** Parses the SVG and drops anything active: scripts, embedded documents, event handlers, outside links. */
function sanitize(text) {
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (!root || root.nodeName.toLowerCase() !== 'svg') return null;
  root.querySelectorAll('script, foreignObject, iframe, object, embed, audio, video').forEach((n) => n.remove());
  for (const el of [root, ...root.querySelectorAll('*')]) {
    for (const a of [...el.attributes]) {
      const name = a.name.toLowerCase();
      if (name.startsWith('on')) el.removeAttribute(a.name);
      else if ((name === 'href' || name === 'xlink:href') && !a.value.trim().startsWith('#')) el.removeAttribute(a.name);
    }
  }
  root.removeAttribute('width');
  root.removeAttribute('height');
  return document.importNode(root, true);
}

const nameOf = (g) => g.querySelector(':scope > text:nth-of-type(2)')?.textContent ?? g.dataset.block;

function draw() {
  if (state.image === shownImage) return;
  shownImage = state.image;
  const text = svgTextOf(state.image);
  svg = text ? sanitize(text) : null;
  host.replaceChildren(...(svg ? [svg] : []));
  host.className = svg ? '' : 'empty';
  if (!svg) {
    host.textContent = 'The view has no diagram image.';
    return;
  }
  svg.addEventListener('click', (e) => {
    const g = e.target.closest('[data-block]');
    events.emit(EVENTS.block, { issueKey: state?.issueKey ?? null, block: g ? g.dataset.block : null });
  });
}

function paint() {
  expand.hidden = !svg;
  expand.textContent = state.expanded ? '⤡' : '⤢';
  expand.title = state.expanded ? 'Exit full screen' : 'Full screen';
  expand.setAttribute('aria-label', expand.title);
  if (!svg) return;
  const focus = focusOf(state);
  const direct = new Set(state.direct ?? []);
  svg.classList.toggle('focus', !!focus);
  svg.querySelectorAll('g[data-block]').forEach((g) => {
    const id = g.dataset.block;
    g.classList.toggle('direct', direct.has(id));
    g.classList.toggle('hit', !!focus && focus.blocks.has(id));
    const n = rowsOfBlock(state.rows, id).length;
    let tip = g.querySelector(':scope > title');
    if (!tip) {
      tip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
      g.prepend(tip);
    }
    tip.textContent = `${nameOf(g)}: ${n === 0 ? 'no open risk' : `${n} open risk${n === 1 ? '' : 's'}`}. Click to show its risks.`;
  });
  svg.querySelectorAll('[data-edge]').forEach((el) => {
    el.classList.toggle('hit', !!focus && focus.edgeHit(el.dataset.edge.split(/\s+/)));
  });
}

// Listen first, then tell the panel to send the diagram (it may have loaded before this frame).
events.on(EVENTS.diagram, async (payload) => {
  state = payload ?? {};
  draw();
  paint();
}).then(() => events.emit(EVENTS.ready, {}));
