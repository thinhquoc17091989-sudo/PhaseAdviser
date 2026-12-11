// @doppel:begin block=architecture-diff req=R45 design=codegeist-phase-advisor/evidence/analysis

/*
 * ArchitectureDiff: pure comparison of two model.json models (docs/architecture-format.md),
 * the model at first analysis against the latest published one. No I/O, no mutation of inputs.
 *
 * diffModels(before, after) -> {
 *   blocks: { added: [block], removed: [block], changed: [{ id, changes: { name?, requirements?, code?, tests? } }] },
 *   edges:  { added: [edge],  removed: [edge],  changed: [{ from, to, verb: { old, new } }] },
 *   empty: boolean
 * }
 * Each `changes` entry is { old, new }. Blocks are keyed by id, edges by from and to (the first
 * edge of a pair wins). Either argument may be a model or a { model } reader result; a missing
 * model counts as empty. Lists are sorted by key, so the output does not depend on input order.
 */

const modelOf = (m) => {
  const model = m && typeof m === 'object' && m.model && typeof m.model === 'object' ? m.model : m;
  return {
    blocks: Array.isArray(model?.blocks) ? model.blocks : [],
    edges: Array.isArray(model?.edges) ? model.edges : [],
  };
};

const byKey = (items, keyOf) => {
  const map = new Map();
  for (const item of items) {
    if (!item || typeof item !== 'object') continue;
    const key = keyOf(item);
    if (!map.has(key)) map.set(key, item);
  }
  return map;
};

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const edgeKey = (e) => `${e.from}\u0000${e.to}`;
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// requirements compare as id -> text, regardless of order
const reqs = (b) => (Array.isArray(b.requirements) ? b.requirements : [])
  .map((r) => ({ id: r?.id, text: r?.text })).sort((x, y) => cmp(String(x.id), String(y.id)));
const strs = (v) => (Array.isArray(v) ? [...v].sort() : []);

const BLOCK_FIELDS = [
  ['name', (b) => b.name ?? ''],
  ['requirements', reqs],
  ['code', (b) => strs(b.code)],
  ['tests', (b) => strs(b.tests)],
];

function split(before, after, keyOf) {
  const a = byKey(before, keyOf);
  const b = byKey(after, keyOf);
  const keys = (m) => [...m.keys()].sort(cmp);
  return {
    added: keys(b).filter((k) => !a.has(k)).map((k) => b.get(k)),
    removed: keys(a).filter((k) => !b.has(k)).map((k) => a.get(k)),
    both: keys(a).filter((k) => b.has(k)).map((k) => [a.get(k), b.get(k)]),
  };
}

// @doppel:req R45 -- blocks added, changed (name, requirements, code, tests) and removed, keyed by block id
function diffBlocks(before, after) {
  const { added, removed, both } = split(before, after, (b) => String(b.id));
  const changed = [];
  for (const [o, n] of both) {
    const changes = {};
    for (const [field, pick] of BLOCK_FIELDS) {
      const ov = pick(o);
      const nv = pick(n);
      if (!sameJson(ov, nv)) changes[field] = { old: ov, new: nv };
    }
    if (Object.keys(changes).length) changed.push({ id: String(n.id), changes });
  }
  return { added, removed, changed };
}

// @doppel:req R45 -- edges added, changed (verb with old and new text) and removed, keyed by from and to
function diffEdges(before, after) {
  const { added, removed, both } = split(before, after, edgeKey);
  const changed = [];
  for (const [o, n] of both) {
    const ov = o.verb ?? '';
    const nv = n.verb ?? '';
    if (ov !== nv) changed.push({ from: n.from, to: n.to, verb: { old: ov, new: nv } });
  }
  return { added, removed, changed };
}

// @doppel:req R45 -- the diff of two models: what a change request added, changed or removed in the architecture
export function diffModels(before, after) {
  const a = modelOf(before);
  const b = modelOf(after);
  const blocks = diffBlocks(a.blocks, b.blocks);
  const edges = diffEdges(a.edges, b.edges);
  const empty = [blocks, edges].every((d) => !d.added.length && !d.removed.length && !d.changed.length);
  return { blocks, edges, empty };
}

// @doppel:end block=architecture-diff
