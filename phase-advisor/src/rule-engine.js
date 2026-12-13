import impactPack from './packs/impact.json' with { type: 'json' };
import verificationPack from './packs/verification.json' with { type: 'json' };
import interfacesPack from './packs/interfaces.json' with { type: 'json' };
import securityPack from './packs/security.json' with { type: 'json' };
import { adfToText } from './adf.js';

// @doppel:begin block=rule-engine req=R40,R45,R51,R53 design=codegeist-phase-advisor/evidence/analysis

/*
 * RuleEngine: runs rules held as data against the published model and the impact result.
 * Pure and deterministic. A rule never carries code: `check` names an entry of the check registry.
 *
 * Rule { id, pack, title, check, params?, needs?: string[], tags?: string[], severity: 'high'|'medium'|'low',
 *        focus: string, checks?: string[] }
 *   needs   model fields the check reads: 'edges', 'blocks', 'block.<field>', 'edge.<field>';
 *           'a or b' lists alternatives. A field is present when at least one block or edge has it.
 *
 * Check: (ctx) => Finding[]   ctx = { rule, params, model, impact, direct: Set, indirect: Set, blocks: Map, cr, source }
 *   Finding { target?, block?, blocks?, edges?: [{ from, to, verb }], facts: [{ text, source }], values? }
 *   source in a fact is { kind: 'model', element } or { kind: 'cr', field }; the engine adds pageId, version, issueKey.
 *   target defaults to the first block id, else "<from>><to>" of the first edge; the risk id is "<pack>:<rule>:<cited block and edge ids, sorted>" (stableRiskId).
 *   {block} in focus and checks is replaced by the name of finding.block (default: first block).
 *
 * ctx also carries `firstModel` (the first-analysis model, or null) and `cr` = { summary, description (ADF or text) }.
 *
 * runRules({ model, firstModel, impact, packs, rules, issueKey, pageId, version, handled, cr, stage })
 *   stage   build (default) or verify: which severity a risk gets, and whether it shows now or later
 *   -> { risks, skipped: [{ rule, missing: [field] }], invalid: [{ rule, error }], colours: { [blockId]: 'red'|'amber' } }
 */

export const CORE_PACKS = ['impact', 'verification', 'interfaces'];
export const SEVERITIES = ['high', 'medium', 'low'];
export const MAX_RED_PER_VIEW = 2;

// @doppel:req R43 -- a risk is asked differently per stage of the work: in design and code (build), and in verify (test,
// review and deliver; what must hold before release is asked there too). A rule says its severity per stage; a stage
// it leaves out does not show it. "release" was a third stage: a rule that still names it counts it as verify.
export const STAGES = ['build', 'verify'];
const LEGACY_STAGE = { release: 'verify' };
const PHASE_STAGE = { requirements: 'build', design: 'build', implementation: 'build', test: 'verify', review: 'verify', deliver: 'verify', done: 'verify' };
/** A stage name as the engine knows it: a legacy name ("release") is its stage now; an unknown name is build. */
export const stageOfName = (s) => (STAGES.includes(s) ? s : LEGACY_STAGE[s] ?? 'build');
/** The stage of a lifecycle phase; an unknown phase counts as building. */
export const stageOf = (phase) => PHASE_STAGE[phase] ?? 'build';

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isStrArray = (v) => Array.isArray(v) && v.every(isStr);

// ------------------------------------------------------------ check registry

const registry = new Map();

// @doppel:req R40 -- the registry is extensible: later tasks register the named checks
export function registerCheck(name, fn) {
  if (!isStr(name) || name === '') throw new Error('check name must be a non-empty string');
  if (typeof fn !== 'function') throw new Error('a check must be a function');
  registry.set(name, fn);
}
export const hasCheck = (name) => registry.has(name);
export const checkNames = () => [...registry.keys()];
export const unregisterCheck = (name) => registry.delete(name);

// ------------------------------------------------------------ rule validation

// @doppel:req R40,R51 -- a rule is data: id, pack, title, check, params, needs, tags, severity, focus, checks
export function validateRule(rule) {
  if (!isObj(rule)) return 'rule must be an object';
  for (const k of ['id', 'pack', 'title', 'check', 'focus']) {
    if (!isStr(rule[k]) || rule[k].trim() === '') return `${k} must be a non-empty string`;
  }
  if (rule.id.includes(':')) return 'id must not contain ":"';
  if (!SEVERITIES.includes(rule.severity)) return `severity must be one of ${SEVERITIES.join(', ')}`;
  if (rule.params !== undefined && !isObj(rule.params)) return 'params must be an object';
  if (rule.why !== undefined && (!isStr(rule.why) || rule.why.trim() === '')) return 'why must be a non-empty string';
  if (rule.phases !== undefined) {
    if (!isObj(rule.phases) || Object.keys(rule.phases).length === 0) return 'phases must be an object with at least one stage';
    for (const [k, v] of Object.entries(rule.phases)) {
      if (!STAGES.includes(k) && !LEGACY_STAGE[k]) return `phases: unknown stage "${k}" (${STAGES.join(', ')})`;
      if (!SEVERITIES.includes(v)) return `phases.${k} must be one of ${SEVERITIES.join(', ')}`;
    }
  }
  for (const k of ['needs', 'tags', 'checks']) {
    if (rule[k] !== undefined && !isStrArray(rule[k])) return `${k} must be an array of strings`;
  }
  if (!registry.has(rule.check)) return `unknown check "${rule.check}"`;
  return null;
}

// ------------------------------------------------------------ custom packs

const RULE_FIELDS = ['id', 'pack', 'title', 'check', 'params', 'needs', 'tags', 'severity', 'phases', 'focus', 'why', 'checks'];

// @doppel:req R40,R51 -- a custom rule is a built-in rule shape: only known fields, a named check, never code
function validateCustomRule(rule, packName) {
  if (!isObj(rule)) return 'rule must be an object';
  for (const k of Object.keys(rule)) {
    if (!RULE_FIELDS.includes(k)) return `${k} is not a rule field (custom packs carry no code)`;
  }
  const base = validateRule(rule);
  if (base) return base;
  if (rule.pack !== packName) return `pack must be "${packName}"`;
  return null;
}

// @doppel:req R40,R51 -- first error text of a custom pack { pack, rules, on }, or null when it is valid
export function validateCustomPack(pack) {
  if (!isObj(pack)) return 'pack must be an object';
  if (!isStr(pack.pack) || pack.pack.trim() === '') return 'pack must be a non-empty string';
  if (CORE_PACKS.includes(pack.pack) || pack.pack === 'security') return `pack name "${pack.pack}" is reserved`;
  if (typeof pack.on !== 'boolean') return 'on must be a boolean';
  if (!Array.isArray(pack.rules)) return 'rules must be an array';
  const ids = new Set();
  for (let i = 0; i < pack.rules.length; i++) {
    const err = validateCustomRule(pack.rules[i], pack.pack);
    if (err) return `rules[${i}]: ${err}`;
    if (ids.has(pack.rules[i].id)) return `rules[${i}]: id "${pack.rules[i].id}" is used twice`;
    ids.add(pack.rules[i].id);
  }
  return null;
}

// ------------------------------------------------------------ field presence

const has = (v) => v !== undefined && v !== null;

function fieldPresent(model, field) {
  const blocks = Array.isArray(model?.blocks) ? model.blocks : [];
  const edges = Array.isArray(model?.edges) ? model.edges : [];
  const f = field.trim();
  if (f === 'blocks') return blocks.length > 0;
  if (f === 'edges') return edges.length > 0;
  if (f === 'constraints') return Array.isArray(model?.constraints) && model.constraints.length > 0;
  if (f.startsWith('block.')) return blocks.some((b) => has(b?.[f.slice(6)]));
  if (f.startsWith('edge.')) return edges.some((e) => has(e?.[f.slice(5)]));
  return blocks.some((b) => has(b?.[f])) || edges.some((e) => has(e?.[f]));
}

// @doppel:req R40 -- presence over the whole model; "a or b" is met when either is present
function missingFields(model, needs = []) {
  const missing = [];
  for (const need of needs) {
    const alternatives = need.split(/\s+or\s+/);
    if (!alternatives.some((a) => fieldPresent(model, a))) missing.push(need);
  }
  return missing;
}

// ------------------------------------------------------------ core pack: loader and checks

const CORE_PACK_FILES = [impactPack, verificationPack, interfacesPack];

// @doppel:req R40 -- the core packs (impact, verification, interfaces) are data in src/packs/*.json
export function loadCorePackRules() {
  return CORE_PACK_FILES.flatMap((p) => p.rules.map((r) => JSON.parse(JSON.stringify(r))));
}

const modelEdges = (ctx) => (Array.isArray(ctx.model?.edges) ? ctx.model.edges : []);
const eKey = (e) => `${e.from}>${e.to}`;
const nameOf = (ctx, id) => ctx.blocks.get(id)?.name ?? id;
const arr = (v) => (Array.isArray(v) ? v : []);

function scopeIds(ctx) {
  const scope = ctx.params?.scope ?? 'direct';
  const ids = scope === 'indirect' ? [...ctx.indirect] : scope === 'all' ? [...ctx.direct, ...ctx.indirect] : [...ctx.direct];
  return [...new Set(ids)].filter((id) => ctx.blocks.has(id));
}

function mentions(text, word) {
  const w = String(word ?? '').trim();
  if (w.length < 3) return false;
  return new RegExp(`(^|[^\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}($|[^\\w])`, 'i').test(text);
}

// Requirement ids match case-sensitively as whole words of any length, and only when the id is a
// requirement of some block in the model (so R5 does not match R50 or "R5.1").
function mentionsReq(ctx, text, id) {
  const w = String(id ?? '').trim();
  if (!w) return false;
  const known = [...ctx.blocks.values()].some((b) => Array.isArray(b.requirements) && b.requirements.some((r) => r?.id === w));
  if (!known) return false;
  return new RegExp(`(^|[^\\w])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\w|\\.\\d)`).test(text);
}

function crTexts(ctx) {
  const d = ctx.cr?.description;
  return { summary: String(ctx.cr?.summary ?? ''), description: d == null ? '' : adfToText(d, Number.MAX_SAFE_INTEGER) };
}

/** First CR field whose text satisfies the predicate, or null. */
function crField(ctx, pred) {
  const t = crTexts(ctx);
  return ['summary', 'description'].find((f) => pred(t[f])) ?? null;
}

const edgeFact = (ctx, e, text) => ({
  text: text ?? `${nameOf(ctx, e.from)} sends ${nameOf(ctx, e.to)}: "${e.verb}"`,
  source: { kind: 'model', element: eKey(e) },
});

const touches = (e, ids) => ids.includes(e.from) || ids.includes(e.to);

/** The blocks drawn inside a block's own view (its `detail`): Riding holds Ride service, Billing, … */
const insideOf = (ctx, b) => (b?.detail ? [...ctx.blocks.values()].filter((x) => x.view === b.detail) : []);
/** Tests listed for a block, or for the parts inside it: a container is tested through its parts. */
const testsOf = (ctx, b) => [...new Set([...arr(b?.tests), ...insideOf(ctx, b).flatMap((x) => arr(x.tests))])];

// IMP-1: one finding per changed block that has one-edge neighbours
function neighbours(ctx) {
  const out = [];
  for (const id of scopeIds(ctx)) {
    const edges = modelEdges(ctx).filter((e) => (e.from === id || e.to === id) && e.from !== e.to);
    const all = [...new Set(edges.map((e) => (e.from === id ? e.to : e.from)))].filter((n) => ctx.blocks.has(n));
    // a container next to one of its own inside parts is the same place named twice: keep the inside part
    const near = all.filter((n) => !insideOf(ctx, ctx.blocks.get(n)).some((x) => all.includes(x.id)));
    if (near.length === 0) continue;
    out.push({
      block: id,
      blocks: near,
      edges: edges.filter((e) => near.includes(e.from === id ? e.to : e.from)),
      facts: edges.map((e) => edgeFact(ctx, e)),
    });
  }
  return out;
}

// IMP-2: a changed store used by other blocks, or edge data values that other edges also carry
function sharedData(ctx) {
  const out = [];
  const edges = modelEdges(ctx);
  for (const id of scopeIds(ctx)) {
    const b = ctx.blocks.get(id);
    const mine = edges.filter((e) => e.from === id || e.to === id);
    const facts = [];
    const others = new Set();
    const shown = [];
    if (b.type === 'store') {
      const users = [...new Set(mine.map((e) => (e.from === id ? e.to : e.from)))].filter((n) => n !== id && ctx.blocks.has(n));
      if (users.length > 0) {
        users.forEach((u) => others.add(u));
        shown.push(...mine);
        facts.push({ text: `${b.name ?? id} stores data used by ${users.map((u) => nameOf(ctx, u)).join(', ')}`, source: { kind: 'model', element: id } });
      }
    }
    const values = new Set(mine.flatMap((e) => arr(e.data)));
    for (const v of values) {
      const users = edges.filter((e) => e.from !== id && e.to !== id && arr(e.data).includes(v));
      if (users.length === 0) continue;
      for (const e of users) { others.add(e.from); others.add(e.to); shown.push(e); }
      facts.push({ text: `Data "${v}" of ${b.name ?? id} also goes from ${users.map((e) => `${nameOf(ctx, e.from)} to ${nameOf(ctx, e.to)}`).join(', ')}`, source: { kind: 'model', element: eKey(users[0]) } });
    }
    if (facts.length === 0) continue;
    others.delete(id);
    out.push({ block: id, blocks: [...others].filter((n) => ctx.blocks.has(n)), edges: [...new Map(shown.map((e) => [eKey(e), e])).values()], facts });
  }
  return out;
}

/** True when the change request names any requirement id of the model. */
const anyReqNamed = (ctx) => [...ctx.blocks.values()].some((b) => arr(b.requirements).some((r) => r?.id && crField(ctx, (t) => mentionsReq(ctx, t, r.id))));

// IMP-3: requirements of a changed block beyond those the change request names
function carriedRequirements(ctx) {
  const named = new Set(arr(ctx.impact?.requirements));
  const out = [];
  for (const id of scopeIds(ctx)) {
    const b = ctx.blocks.get(id);
    const extra = arr(b.requirements).filter((r) => r && !named.has(r.id) && !crField(ctx, (t) => mentionsReq(ctx, t, r.id)));
    if (extra.length === 0) continue;
    out.push({
      block: id,
      facts: extra.map((r) => ({ text: `${b.name ?? id} serves ${r.id}${r.text ? `: ${r.text}` : ''}`, source: { kind: 'model', element: r.id } })),
      // a CR that names no requirement id at all cannot say which ones it leaves alone
      ...(named.size === 0 && !anyReqNamed(ctx) ? { hint: 'cr-names-no-requirement' } : {}),
    });
  }
  return out;
}

// VER-1: a changed block with no mapped test file
function blockWithoutTests(ctx) {
  return scopeIds(ctx)
    .map((id) => ctx.blocks.get(id))
    .filter((b) => b.role !== 'external' && testsOf(ctx, b).length === 0)
    .map((b) => ({ block: b.id, facts: [{ text: `The architecture lists no tests for ${b.name ?? b.id}`, source: { kind: 'model', element: b.id } }] }));
}

// VER-2: a requirement the change request names, carried by a part it changes that lists no tests (counting the
// tests of the parts inside it). While building this asks for the test; when verifying, to show it.
function requirementWithoutTest(ctx) {
  const named = new Set(arr(ctx.impact?.requirements));
  const out = [];
  for (const id of scopeIds(ctx)) {
    const b = ctx.blocks.get(id);
    if (b.role === 'external' || testsOf(ctx, b).length > 0) continue;
    const hit = arr(b.requirements).filter((r) => r && (named.has(r.id) || crField(ctx, (t) => mentionsReq(ctx, t, r.id))));
    if (hit.length === 0) continue;
    const facts = [];
    for (const r of hit) {
      facts.push({ text: `${b.name ?? b.id} carries ${r.id}${r.text ? `: ${r.text}` : ''}`, source: { kind: 'model', element: r.id } });
      const field = crField(ctx, (t) => mentionsReq(ctx, t, r.id));
      if (field) facts.push({ text: `The change request mentions ${r.id}`, source: { kind: 'cr', field } });
    }
    facts.push({ text: `The architecture lists no tests for ${b.name ?? b.id}`, source: { kind: 'model', element: b.id } });
    out.push({ block: b.id, facts });
  }
  return out;
}

// The protocol a diagram adds to a label ("list request · HTTP") is drawing detail, not what the interface carries.
const PROTOCOL = /^(HTTPS?|gRPC|MQTT|AMQP|TCP|UDP|WebSocket)$/i;
/** What an interface carries, item by item: "status query, slot reset · HTTP" -> ['status query', 'slot reset']. */
export const labelItems = (verb) => String(verb ?? '').split(/\s*[,·/]\s*/).map((s) => s.trim()).filter((s) => s && !PROTOCOL.test(s));
// An item specific enough to count when the CR names it: two words or more, or one long word ("return" is too common).
const telling = (item) => item.length >= 5 && (/\s/.test(item) || item.length >= 8);

// Words that say nothing about what changed: filler, protocols and formats.
const FILLER = new Set(['with', 'from', 'that', 'this', 'each', 'have', 'when', 'will', 'what', 'them', 'they', 'their', 'there',
  'into', 'only', 'also', 'does', 'more', 'than', 'then', 'json', 'http', 'https', 'request', 'response', 'result', 'query', 'list', 'send', 'sends']);
const stem = (w) => w.replace(/(ies)$/, 'y').replace(/(?<!s)s$/, '');
/** The words of a text, stemmed ("bikes" -> "bike"); hyphenated words also count by their parts ("low-battery"). */
const wordsOf = (s) => (String(s ?? '').toLowerCase().match(/[a-z][a-z0-9-]*[a-z0-9]/g) ?? [])
  .flatMap((w) => [w, ...(w.includes('-') ? w.split('-') : [])])
  .filter((w) => w.length >= 4 && !FILLER.has(w))
  .map(stem);

/**
 * The words a changed label adds that the CR also uses ("battery"): what makes the change this CR's. Only words new to
 * the whole architecture of the first analysis count: "slot" or "report" were there already and say nothing about
 * this CR, nor do words of part names ("technician" of Technician page).
 */
function crWordsAdded(ctx, now) {
  const first = ctx.firstModel ?? {};
  const old = new Set([...arr(first.edges).flatMap((x) => wordsOf(x.verb)), ...arr(first.blocks).flatMap((b) => wordsOf(b.name ?? b.id))]);
  const partWords = new Set([...ctx.blocks.values()].flatMap((b) => wordsOf(b.name ?? b.id)));
  const t = crTexts(ctx);
  const cr = new Set(wordsOf(`${t.summary} ${t.description}`));
  return [...new Set(wordsOf(now))].filter((w) => !old.has(w) && !partWords.has(w) && cr.has(w));
}

/**
 * @doppel:req R43 -- why an interface counts as changing, and how sure that is:
 *   changed  its label differs from the first analysis, on a part the CR changes, and adds words the CR uses (sure)
 *   named    the CR names something it carries, such as "slot reset"
 *   parts    the CR names both of its parts and nothing more: only a reminder
 * A label that changed for other work (another CR, a rewording) is not this CR's change: it counts only as named or
 * mentioned, like any other interface.
 * -> { how, reasons, topics?, change? } or null when nothing points at it
 */
function edgeEvidence(ctx, e) {
  const [from, to] = [nameOf(ctx, e.from), nameOf(ctx, e.to)];
  const both = crField(ctx, (t) => [e.from, e.to].every((id) => mentions(t, nameOf(ctx, id)) || mentions(t, id)));
  const bothFact = both ? [{ text: `The change request mentions ${from} and ${to}`, source: { kind: 'cr', field: both } }] : [];
  const first = arr(ctx.firstModel?.edges).filter((f) => f.from === e.from && f.to === e.to);
  const onChangedPart = ctx.direct.has(e.from) || ctx.direct.has(e.to);
  if (first.length > 0 && !first.some((f) => f.verb === e.verb) && onChangedPart) {
    const words = crWordsAdded(ctx, e.verb);
    if (words.length) {
      const before = labelItems(first[0].verb);
      const now = labelItems(e.verb);
      const field = crField(ctx, (t) => wordsOf(t).includes(words[0]));
      return {
        how: 'changed',
        topics: words,
        reasons: [
          { text: `What ${from} sends ${to} was "${first.map((f) => f.verb).join('", "')}" at the first analysis and is now "${e.verb}"`, source: { kind: 'model', element: eKey(e) } },
          { text: `The change request uses "${words.join('", "')}", which the new label adds`, source: { kind: 'cr', field } },
          ...bothFact,
        ],
        change: { was: first[0].verb, now: e.verb, added: now.filter((x) => !before.includes(x)), removed: before.filter((x) => !now.includes(x)) },
      };
    }
  }
  // a short item ("return") counts only when the CR names both parts too: alone it is too common a word
  const topics = labelItems(e.verb).filter((item) => (telling(item) || (both && item.length >= 6)) && crField(ctx, (t) => mentions(t, item)));
  if (topics.length) {
    const field = crField(ctx, (t) => mentions(t, topics[0]));
    return { how: 'named', topics, reasons: [{ text: `The change request mentions "${topics.join('", "')}", which ${from} sends ${to}`, source: { kind: 'cr', field } }] };
  }
  return both ? { how: 'parts', reasons: bothFact } : null;
}

// Pairs of parts the CR only mentions: up to this many become reminders; above, the evidence is too thin for a row.
export const FEW_MENTIONED_PAIRS = 3;
const pairKey = (f) => [...f.blocks].sort().join('|');
/** The reminders worth a row: pairs not already asked about by a surer finding, and only a few of them. */
const fewPairs = (findings, sure) => {
  const asked = new Set(sure.map(pairKey));
  const left = findings.filter((f) => !asked.has(pairKey(f)));
  return new Set(left.map(pairKey)).size <= FEW_MENTIONED_PAIRS ? left : [];
};

/** A finding for one interface with its evidence; `caps` lowers the severity by how sure it is. */
function interfaceFinding(ctx, e, ev, block, lead, caps) {
  return {
    target: eKey(e), block, blocks: [e.from, e.to], edges: [e],
    facts: [...lead, edgeFact(ctx, e), ...ev.reasons],
    hint: ev.how,
    ...(caps[ev.how] ? { cap: caps[ev.how] } : {}),
    ...(ev.topics ? { topics: ev.topics } : {}),
    ...(ev.change ? { change: ev.change } : {}),
  };
}

const isExternal = (ctx, id) => ctx.blocks.get(id)?.role === 'external';

// INT-1: interfaces that changed since the first analysis, or that the change request points at. An interface with
// a part outside this repository is INT-3's, so it is not asked twice.
function changedEdge(ctx) {
  const sure = [];
  const weak = [];
  for (const e of modelEdges(ctx)) {
    if (isExternal(ctx, e.from) !== isExternal(ctx, e.to)) continue;
    const ev = edgeEvidence(ctx, e);
    if (!ev) continue;
    const block = ctx.direct.has(e.from) ? e.from : ctx.direct.has(e.to) ? e.to : e.from;
    (ev.how === 'parts' ? weak : sure).push(interfaceFinding(ctx, e, ev, block, [], { parts: 'low' }));
  }
  return [...sure, ...fewPairs(weak, sure)];
}

// INT-2: an edge whose data is read by two or more consumers
function multiConsumer(ctx) {
  const ids = scopeIds(ctx);
  const edges = modelEdges(ctx);
  const out = [];
  for (const e of edges) {
    if (!touches(e, ids)) continue;
    let consumers = [...new Set(arr(e.consumers))];
    let what = 'Data';
    if (consumers.length < 2) {
      consumers = [];
      for (const v of arr(e.data)) {
        const list = [...new Set(edges.filter((x) => arr(x.data).includes(v)).map((x) => x.to))];
        if (list.length >= 2) { consumers = list; what = `Data "${v}"`; break; }
      }
    }
    if (consumers.length < 2) continue;
    const block = ids.includes(e.from) ? e.from : e.to;
    out.push({
      target: eKey(e),
      block,
      blocks: [e.from, e.to],
      edges: [e],
      facts: [edgeFact(ctx, e, `${what} of ${nameOf(ctx, e.from)} to ${nameOf(ctx, e.to)} is read by ${consumers.map((c) => nameOf(ctx, c)).join(', ')}`)],
    });
  }
  return out;
}

// INT-3: an interface between an internal block and a block with role external that changes, or may change.
// The architecture says the part is outside; it does not say who owns it, so nothing here claims an owner.
function externalCounterpart(ctx) {
  const sure = [];
  const weak = [];
  for (const e of modelEdges(ctx)) {
    const from = ctx.blocks.get(e.from);
    const to = ctx.blocks.get(e.to);
    if (!from || !to || (from.role === 'external') === (to.role === 'external')) continue;
    const ev = edgeEvidence(ctx, e);
    if (!ev) continue;
    const ext = from.role === 'external' ? from : to;
    const inner = ext === from ? to : from;
    const lead = [{ text: `${ext.name ?? ext.id} is drawn as external: its code is not in this repository`, source: { kind: 'model', element: ext.id } }];
    (ev.how === 'parts' ? weak : sure).push(interfaceFinding(ctx, e, ev, inner.id, lead, { named: 'medium', parts: 'low' }));
  }
  return [...sure, ...fewPairs(weak, sure)];
}

// ------------------------------------------------------------ design checks (SWEBOK v4, ISO 26262-6, Automotive SPICE SWE.2)

/** Interfaces this CR surely changes: the label changed, or the CR names what it carries. Reminders do not count. */
function changingEdges(ctx) {
  const out = [];
  for (const e of modelEdges(ctx)) {
    if (!ctx.blocks.has(e.from) || !ctx.blocks.has(e.to) || e.from === e.to) continue;
    const ev = edgeEvidence(ctx, e);
    if (ev && ev.how !== 'parts') out.push({ e, ev });
  }
  return out;
}

const platformOf = (ctx, id) => arr(ctx.model?.platform).find((p) => arr(p.runs).includes(id)) ?? null;
/** A part on another machine than the server: a user interface, a part outside the repository, or one a client runs. */
const isRemote = (ctx, id) => {
  const b = ctx.blocks.get(id);
  return b?.type === 'ui' || b?.role === 'external' || ['client', 'external'].includes(platformOf(ctx, id)?.kind);
};
const designFinding = (ctx, e, ev, block, lead) => ({
  target: eKey(e), block, blocks: [e.from, e.to], edges: [e],
  facts: [...lead, edgeFact(ctx, e), ...ev.reasons],
  hint: ev.how,
  ...(ev.topics ? { topics: ev.topics } : {}),
  ...(ev.change ? { change: ev.change } : {}),
});

// INT-4: a changed interface with a part outside this repository: for a while, old and new versions talk to each other
function mixedVersions(ctx) {
  return changingEdges(ctx)
    .filter(({ e }) => isExternal(ctx, e.from) !== isExternal(ctx, e.to))
    .map(({ e, ev }) => {
      const ext = isExternal(ctx, e.from) ? e.from : e.to;
      const inner = ext === e.from ? e.to : e.from;
      return designFinding(ctx, e, ev, inner, [{ text: `${nameOf(ctx, ext)} is outside this repository and is updated on its own schedule`, source: { kind: 'model', element: ext } }]);
    });
}

// INT-5: a changed interface between machines (a browser, a terminal, a gateway and the server, or two hosts)
function acrossMachines(ctx) {
  return changingEdges(ctx)
    .filter(({ e }) => {
      if (isRemote(ctx, e.from) || isRemote(ctx, e.to)) return true;
      const [a, b] = [platformOf(ctx, e.from), platformOf(ctx, e.to)];
      return a && b && a.id !== b.id;
    })
    .map(({ e, ev }) => {
      const remote = isRemote(ctx, e.from) ? e.from : isRemote(ctx, e.to) ? e.to : e.to;
      const other = remote === e.from ? e.to : e.from;
      const b = ctx.blocks.get(remote);
      const where = b?.type === 'ui' ? 'runs in the browser' : b?.role === 'external' ? 'is outside this repository' : `runs on ${platformOf(ctx, remote)?.name ?? 'another machine'}`;
      return designFinding(ctx, e, ev, ctx.direct.has(other) ? other : remote, [{ text: `${nameOf(ctx, remote)} ${where} and reaches ${nameOf(ctx, other)} over the network`, source: { kind: 'model', element: remote } }]);
    });
}

// INT-6: a changed message that goes through a queue
function queuedMessage(ctx) {
  return changingEdges(ctx)
    .filter(({ e }) => [e.from, e.to].some((id) => ctx.blocks.get(id)?.type === 'queue'))
    .map(({ e, ev }) => {
      const q = ctx.blocks.get(e.from)?.type === 'queue' ? e.from : e.to;
      const other = q === e.from ? e.to : e.from;
      return designFinding(ctx, e, ev, other, [{ text: `${nameOf(ctx, q)} is a queue`, source: { kind: 'model', element: q } }]);
    });
}

// IMP-4: a link between two parts that was not in the architecture at the first analysis, on a part the CR changes.
// A link to a new part comes with that part: the question is then the part, not the link, so it is not asked.
function newLink(ctx) {
  const first = arr(ctx.firstModel?.edges);
  if (!first.length) return [];
  const before = new Set(first.flatMap((e) => [`${e.from}>${e.to}`, `${e.to}>${e.from}`]));
  const oldParts = new Set(arr(ctx.firstModel?.blocks).map((b) => b.id));
  return modelEdges(ctx)
    .filter((e) => e.from !== e.to && oldParts.has(e.from) && oldParts.has(e.to) && ctx.blocks.has(e.from) && ctx.blocks.has(e.to))
    .filter((e) => !before.has(eKey(e)) && (ctx.direct.has(e.from) || ctx.direct.has(e.to)))
    .map((e) => ({
      target: eKey(e), block: e.from, blocks: [e.from, e.to], edges: [e],
      facts: [{ text: `${nameOf(ctx, e.from)} sends ${nameOf(ctx, e.to)} "${e.verb}", which was not in the architecture at the first analysis`, source: { kind: 'model', element: eKey(e) } }],
    }));
}

// IMP-5: what goes into a store changes; the store already holds data from before
function storedData(ctx) {
  return changingEdges(ctx)
    .filter(({ e }) => ctx.blocks.get(e.to)?.type === 'store')
    .map(({ e, ev }) => designFinding(ctx, e, ev, e.to, [{ text: `${nameOf(ctx, e.to)} stores what ${nameOf(ctx, e.from)} sends it`, source: { kind: 'model', element: e.to } }]));
}

// IMP-6: platform rules that apply to a changed part, by its id or by the platform that runs it; one finding per part
function platformRules(ctx) {
  const out = [];
  for (const id of [...ctx.direct].filter((x) => ctx.blocks.has(x))) {
    const rules = arr(ctx.model?.constraints).filter((c) => isStr(c?.text) && c.text.trim()
      && (arr(c.applies).includes(id) || (platformOf(ctx, id) && arr(c.applies).includes(platformOf(ctx, id).id))));
    if (!rules.length) continue;
    out.push({ block: id, facts: rules.map((c) => ({ text: `Platform rule ${c.id} applies to ${nameOf(ctx, id)}: ${c.text.trim()}`, source: { kind: 'model', element: c.id } })) });
  }
  return out;
}

// IMP-7: a changed part whose owner is not the person working on the CR
function otherOwner(ctx) {
  const me = String(ctx.cr?.assignee ?? '').trim().toLowerCase();
  return [...ctx.direct]
    .map((id) => ctx.blocks.get(id))
    .filter((b) => b && isStr(b.owner) && b.owner.trim() && b.owner.trim().toLowerCase() !== me)
    .map((b) => ({ block: b.id, facts: [{ text: `${b.name ?? b.id} is owned by ${b.owner.trim()}`, source: { kind: 'model', element: b.id } }] }));
}

for (const [name, fn] of Object.entries({
  neighbours, sharedData, carriedRequirements, blockWithoutTests, requirementWithoutTest, changedEdge, multiConsumer, externalCounterpart,
  mixedVersions, acrossMachines, queuedMessage, newLink, storedData, platformRules, otherOwner,
})) registerCheck(name, fn);

// ------------------------------------------------------------ security example pack (optional)

// @doppel:req R40 -- the security pack is data in src/packs/security.json and runs only when switched on
export function loadSecurityPackRules() {
  return securityPack.rules.map((r) => JSON.parse(JSON.stringify(r)));
}

const isPlainHttp = (e) => /^http$/i.test(String(e.protocol ?? '').trim()) || /(^|·)\s*http\s*$/i.test(String(e.verb ?? '').trim());

const hasPrivileged = (b) => arr(b?.privileged).length > 0;

// SEC-1: a plain HTTP link between trust zones, or from an external or ui block to an internal one
function plainAcrossBoundary(ctx) {
  const out = [];
  // only connections of the parts the change request changes
  for (const e of modelEdges(ctx).filter((x) => ctx.direct.has(x.from) || ctx.direct.has(x.to))) {
    if (!isPlainHttp(e)) continue;
    const from = ctx.blocks.get(e.from);
    const to = ctx.blocks.get(e.to);
    if (!from || !to) continue;
    const zones = has(from.trustZone) && has(to.trustZone) && from.trustZone !== to.trustZone;
    const outside = (from.role === 'external' || from.type === 'ui') && to.role !== 'external';
    if (!zones && !outside) continue;
    const why = zones
      ? `${from.name ?? from.id} (zone ${from.trustZone}) and ${to.name ?? to.id} (zone ${to.trustZone}) are in different trust zones`
      : `${from.name ?? from.id} is ${from.role === 'external' ? 'an external system' : 'a user interface'} and ${to.name ?? to.id} is internal`;
    out.push({
      target: eKey(e),
      block: to.id,
      blocks: [e.from, e.to],
      edges: [e],
      facts: [edgeFact(ctx, e), { text: `This goes over plain HTTP: ${why}`, source: { kind: 'model', element: eKey(e) } }],
    });
  }
  return out;
}

// SEC-2: a privileged block with two or more inbound edges where the CR names only some of the senders
function secondEntryPath(ctx) {
  const out = [];
  for (const b of ctx.blocks.values()) {
    if (!hasPrivileged(b) || !ctx.direct.has(b.id)) continue;
    const inbound = modelEdges(ctx).filter((e) => e.to === b.id && e.from !== b.id);
    const senders = [...new Set(inbound.map((e) => e.from))];
    if (senders.length < 2) continue;
    const named = senders.filter((s) => crField(ctx, (t) => mentions(t, nameOf(ctx, s)) || mentions(t, s)));
    if (named.length === senders.length) continue;
    const facts = [
      { text: `${b.name ?? b.id} offers ${arr(b.privileged).join(', ')} and can be reached from ${senders.length} parts: ${senders.map((s) => nameOf(ctx, s)).join(', ')}`, source: { kind: 'model', element: b.id } },
      ...inbound.map((e) => edgeFact(ctx, e)),
    ];
    for (const s of named) {
      facts.push({ text: `The change request mentions ${nameOf(ctx, s)}`, source: { kind: 'cr', field: crField(ctx, (t) => mentions(t, nameOf(ctx, s)) || mentions(t, s)) } });
    }
    out.push({ block: b.id, blocks: senders.filter((s) => ctx.blocks.has(s)), edges: inbound, facts });
  }
  return out;
}

// SEC-3: a privileged block with no edge to a block whose name or stereotype contains audit or log
function noAudit(ctx) {
  const out = [];
  const auditLike = (x) => /audit|log/i.test(`${x?.name ?? ''} ${x?.stereotype ?? ''}`);
  for (const b of ctx.blocks.values()) {
    if (!hasPrivileged(b) || !ctx.direct.has(b.id)) continue;
    const recorded = modelEdges(ctx).some((e) => e.from === b.id && auditLike(ctx.blocks.get(e.to)));
    if (recorded) continue;
    out.push({
      block: b.id,
      facts: [{ text: `${b.name ?? b.id} offers ${arr(b.privileged).join(', ')} and nothing records who used them`, source: { kind: 'model', element: b.id } }],
    });
  }
  return out;
}

for (const [name, fn] of Object.entries({ plainAcrossBoundary, secondEntryPath, noAudit })) registerCheck(name, fn);

// ------------------------------------------------------------ building risks

// @doppel:req R45 -- a risk id is <pack>:<rule>:<cited element ids, sorted>, so the same finding keeps its id across analyses
// A block that is an end of a cited edge is already named by that edge, so it is not listed twice.
export function stableRiskId(pack, rule, blocks, edgeKeys = []) {
  const ok = (x) => typeof x === 'string' && x !== '';
  const edges = [...new Set((edgeKeys ?? []).filter(ok))];
  const ends = new Set(edges.flatMap((k) => k.split('>')));
  const cited = [...new Set([...(blocks ?? []).filter((b) => ok(b) && !ends.has(b)), ...edges])].sort();
  return `${pack}:${rule}:${cited.join(',')}`;
}

const fill = (text, name) => String(text).replace(/\{block\}/g, name);
const edgeKey = (e) => `${e.from}>${e.to}`;

function sourceOf(src, ctx) {
  if (isObj(src) && src.kind === 'user') return { kind: 'user' };
  if (isObj(src) && src.kind === 'cr') return { kind: 'cr', issueKey: ctx.issueKey ?? null, field: src.field ?? null };
  return { kind: 'model', pageId: ctx.pageId ?? null, version: ctx.version ?? null, element: isObj(src) ? (src.element ?? null) : null };
}

/** A severity no higher than `cap` (a finding's own limit, for reminders); an unknown cap changes nothing. */
const capped = (severity, cap) => (SEVERITIES.includes(cap) && SEVERITIES.indexOf(cap) > SEVERITIES.indexOf(severity) ? cap : severity);

/** Severity per stage: the rule's own, else its one severity for every stage. */
/** A rule's severity per stage; a legacy stage ("release") joins the stage it now belongs to, at the higher severity. */
export function phasesOf(rule) {
  if (!rule.phases) return Object.fromEntries(STAGES.map((s) => [s, rule.severity]));
  const out = {};
  for (const [k, v] of Object.entries(rule.phases)) {
    const st = LEGACY_STAGE[k] ?? k;
    if (!STAGES.includes(st)) continue;
    if (!out[st] || SEVERITIES.indexOf(v) < SEVERITIES.indexOf(out[st])) out[st] = v;
  }
  return out;
}

/** The stage a risk shows in: the current one, else the next one the rule names (later), else none. */
export function stageFor(phases, stage) {
  if (phases?.[stage]) return { stage, later: false };
  const next = STAGES.slice(STAGES.indexOf(stage) + 1).find((s) => phases?.[s]);
  return next ? { stage: next, later: true } : null;
}

function buildRisk(rule, finding, ctx) {
  const blocks = [...new Set([...(finding.block ? [finding.block] : []), ...(finding.blocks ?? [])])];
  const edges = (finding.edges ?? []).map((e) => ({ from: e.from, to: e.to, verb: e.verb }));
  const target = finding.target ?? blocks[0] ?? (edges[0] ? edgeKey(edges[0]) : null);
  if (target == null) return null;
  const main = finding.block ?? blocks[0];
  const name = ctx.names.get(main) ?? main ?? target;
  return {
    id: stableRiskId(rule.pack, rule.id, blocks, edges.map(edgeKey)),
    pack: rule.pack,
    rule: rule.id,
    tags: [...(rule.tags ?? [])],
    // @doppel:req R43 -- the severity of the stage the risk shows in, lowered when the finding is only a reminder;
    // a later stage's risk is marked later
    severity: capped(phasesOf(rule)[ctx.shown.stage], finding.cap),
    phases: phasesOf(rule),
    stage: ctx.shown.stage,
    ...(ctx.shown.later ? { later: true } : {}),
    blocks,
    edges,
    facts: [
      ...(finding.facts ?? []).map((f) => ({ text: String(f.text), source: sourceOf(f.source, ctx) })),
      // @doppel:req R53 -- the change kinds the user gave reach the risks as facts with source user
      ...((ctx.changeKinds ?? []).length > 0 ? [{ text: `The user says the change is: ${ctx.changeKinds.join(', ')}`, source: { kind: 'user' } }] : []),
    ],
    focus: fill(rule.focus, name),
    // @doppel:req R43 -- why the risk matters, in one sentence, when the rule says so
    ...(rule.why ? { why: fill(rule.why, name) } : {}),
    ...(finding.hint ? { hint: finding.hint } : {}),
    ...(isStrArray(finding.topics) && finding.topics.length ? { topics: [...finding.topics] } : {}),
    ...(isObj(finding.change) ? { change: {
      was: String(finding.change.was ?? ''), now: String(finding.change.now ?? ''),
      added: isStrArray(finding.change.added) ? [...finding.change.added] : [], removed: isStrArray(finding.change.removed) ? [...finding.change.removed] : [],
    } } : {}),
    checks: (rule.checks ?? []).map((c) => fill(c, name)),
  };
}

// ------------------------------------------------------------ red and amber

// @doppel:req R40 -- at most two red blocks per view: most open high risks, ties by fewer indirect matches, then id
export function colourBlocks(model, risks, impact, handled) {
  const blocks = Array.isArray(model?.blocks) ? model.blocks : [];
  const viewOf = new Map(blocks.map((b) => [b.id, b.view ?? '']));
  const indirectCount = new Map((impact?.indirect ?? []).map((i) => [i.id, (i.via ?? []).length]));
  const open = new Map();
  const colours = {};
  for (const r of risks) {
    if (r.severity !== 'high' || r.later) continue;
    const isOpen = !(handled && handled.has(r.id));
    for (const b of r.blocks) {
      if (!viewOf.has(b)) continue;
      colours[b] = 'amber';
      if (isOpen) open.set(b, (open.get(b) ?? 0) + 1);
    }
  }
  const perView = new Map();
  for (const [b, n] of open) {
    const v = viewOf.get(b);
    if (!perView.has(v)) perView.set(v, []);
    perView.get(v).push({ b, n, ind: indirectCount.get(b) ?? 0 });
  }
  for (const list of perView.values()) {
    list.sort((x, y) => y.n - x.n || x.ind - y.ind || (x.b < y.b ? -1 : x.b > y.b ? 1 : 0));
    for (const { b } of list.slice(0, MAX_RED_PER_VIEW)) colours[b] = 'red';
  }
  return colours;
}

// ------------------------------------------------------------ engine

// @doppel:req R40,R51 -- validate, skip on missing needs (listed), run the named check, build risks
export function runRules({
  model, firstModel = null, impact = {}, packs = [], rules = [], custom = [], issueKey = null, pageId = null, version = null, handled = null, cr = {}, changeKinds = [], stage = 'build',
} = {}) {
  const now = stageOfName(stage);
  const enabled = new Set([...CORE_PACKS, ...packs]);
  const invalid = [];
  const customRules = [];
  for (const cp of Array.isArray(custom) ? custom : []) {
    if (!isObj(cp) || cp.on !== true) continue; // only switched-on packs run
    const packErr = isStr(cp.pack) && Array.isArray(cp.rules) ? validateCustomPack({ ...cp, rules: [] }) : validateCustomPack(cp);
    if (packErr) { invalid.push({ rule: null, error: packErr }); continue; }
    enabled.add(cp.pack);
    for (const r of cp.rules) {
      const err = validateCustomRule(r, cp.pack);
      if (err) invalid.push({ rule: isObj(r) ? (r.id ?? null) : null, error: err });
      else customRules.push(r);
    }
  }
  const blocks = Array.isArray(model?.blocks) ? model.blocks : [];
  const ctxBase = {
    issueKey, pageId, version,
    changeKinds: Array.isArray(changeKinds) ? changeKinds.filter((k) => typeof k === 'string' && k !== '') : [],
    names: new Map(blocks.map((b) => [b.id, b.name ?? b.id])),
  };
  const common = {
    model, firstModel, impact, cr,
    direct: new Set((impact?.direct ?? []).map((d) => d.id)),
    indirect: new Set((impact?.indirect ?? []).map((d) => d.id)),
    blocks: new Map(blocks.map((b) => [b.id, b])),
    source: { model: (element) => ({ kind: 'model', element }), cr: (field) => ({ kind: 'cr', field }) },
  };

  const risks = [];
  const seen = new Set();
  const skipped = [];

  for (const rule of [...rules, ...customRules]) {
    const error = validateRule(rule);
    if (error) { invalid.push({ rule: isObj(rule) ? (rule.id ?? null) : null, error }); continue; }
    if (!enabled.has(rule.pack)) continue;
    const missing = missingFields(model, rule.needs ?? []);
    if (missing.length > 0) { skipped.push({ rule: rule.id, missing }); continue; }
    // a rule with nothing to ask in this stage or a later one does not run
    const shown = stageFor(phasesOf(rule), now);
    if (!shown) continue;
    let findings;
    try {
      findings = registry.get(rule.check)({ ...common, rule, params: rule.params ?? {} }) ?? [];
    } catch (err) {
      invalid.push({ rule: rule.id, error: `check failed: ${err?.message ?? err}` });
      continue;
    }
    for (const finding of findings) {
      const risk = buildRisk(rule, finding, { ...ctxBase, shown });
      if (!risk || seen.has(risk.id)) continue;
      seen.add(risk.id);
      risks.push(risk);
    }
  }

  return { risks, skipped, invalid, colours: colourBlocks(model, risks, impact, handled) };
}

// @doppel:end block=rule-engine
