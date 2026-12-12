// @doppel:begin block=issue-panel req=R43,R47 design=codegeist-phase-advisor/evidence/analysis

/*
 * PanelRows: turns the risks of one analysis into the rows the issue panel shows. Pure code.
 *
 * The rule engine keeps one risk per finding, so its ids (and the handled marks keyed by them) stay
 * stable. For reading, the risks of one rule are merged into one row with a concrete sentence: the
 * links, requirements and blocks it is about, by name. Handled marks stay per risk; a row is handled
 * when all its risks are.
 *
 *   buildRows(risks, { model, direct, ruleTitles })
 *     risks       panel risks: { id, rule, pack, severity, blocks, edges, facts, checks, files, tests, status, handled?, mark? }
 *     model       the published model (block names, requirements, privileged actions)
 *     direct      ids of the blocks the change request touches directly
 *     ruleTitles  Map(rule id -> title), used for rules without their own sentence
 *   -> [{ id, state: 'open'|'handled'|'closed', severity, rule, pack, title, detail, chip, riskIds, openIds,
 *         blocks, edges: ['a->b'], facts, checks, files, tests, mark, handled }]
 *
 *   summarise(rows, { model, direct, indirect }) -> { touches: [name], neighbours, open: { high, medium, low } }
 *   approvalLine(approved) -> 'Architecture approved 3 Dec 2026 by Ana · commit 022b69b' or null
 *   notRunLines(skipped, ruleTitles) -> ['"Title" needs edge.data in the architecture.']
 */

const RANK = { high: 3, medium: 2, low: 1 };
const SEVERITIES = ['high', 'medium', 'low'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

const arr = (v) => (Array.isArray(v) ? v : []);
const uniq = (xs) => [...new Set(xs)];
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (xs, last = 'and') => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${last} ${xs[xs.length - 1]}`);
const short = (s, n = 40) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);
const edgeKey = (e) => `${e.from}->${e.to}`;

function namer(model) {
  const blocks = new Map(arr(model?.blocks).map((b) => [b.id, b]));
  const name = (id) => blocks.get(id)?.name ?? id;
  const reqText = (id) => {
    for (const b of blocks.values()) {
      const r = arr(b.requirements).find((x) => x?.id === id);
      if (r?.text) return String(r.text);
    }
    return null;
  };
  return { blocks, name, reqText };
}

/** "A → B" per link; a link in both directions becomes one "A ⇄ B". */
function linkLabels(edges, name) {
  const keys = uniq(edges.map(edgeKey));
  const seen = new Set();
  const out = [];
  for (const k of keys) {
    if (seen.has(k)) continue;
    const [from, to] = k.split('->');
    const back = `${to}->${from}`;
    if (keys.includes(back)) {
      seen.add(back);
      out.push(`${name(from)} ⇄ ${name(to)}`);
    } else out.push(`${name(from)} → ${name(to)}`);
    seen.add(k);
  }
  return out;
}

/** Requirement ids a risk cites: model facts whose element looks like a requirement id. */
const reqIdsOf = (risks) => uniq(risks.flatMap((r) => arr(r.facts))
  .map((f) => f?.source?.element)
  .filter((e) => typeof e === 'string' && /^[A-Z]+-?\d+[a-z]?$/.test(e)))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

const mainBlocks = (risks) => uniq(risks.map((r) => arr(r.blocks)[0]).filter(Boolean));

/** The chip of a row: the block every risk of the row cites, else the one main block, else a count. */
function chipOf(risks, name) {
  const common = arr(risks[0]?.blocks).filter((b) => risks.every((r) => arr(r.blocks).includes(b)));
  if (common.length) return name(common[0]);
  const main = mainBlocks(risks);
  return main.length === 1 ? name(main[0]) : plural(main.length, 'block');
}

// One sentence per known rule, written as the risk (what could go wrong) and what to do; the detail line is
// the evidence. Every other rule (custom packs, the reasoner) uses its title.
const SENTENCES = {
  'IMP-1': (risks, { name, direct }) => {
    const changed = mainBlocks(risks);
    const others = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => !changed.includes(b) && !direct.includes(b));
    return {
      title: others.length
        ? `${plural(others.length, 'neighbour')} may be affected: check ${others.length === 1 ? 'it still works' : 'they still work'} with the change`
        : 'The links between the changed blocks may be affected: check both ends',
      detail: others.length ? others.map(name).join(' · ') : list(changed.map(name)),
      chip: changed.length === 1 ? name(changed[0]) : plural(changed.length, 'changed block'),
    };
  },
  'IMP-2': (risks, { name }) => ({
    title: `Blocks that read the data of ${list(mainBlocks(risks).map(name))} may get unexpected values`,
    detail: uniq(risks.flatMap((r) => arr(r.facts).map((f) => f.text))).slice(0, 3).join(' · '),
  }),
  'IMP-3': (risks, { name, reqText }) => {
    const ids = reqIdsOf(risks);
    const owners = mainBlocks(risks).map(name);
    return {
      title: `Change to ${list(owners)} could break ${list(ids)}: not in the CR, retest ${ids.length === 1 ? 'it' : 'them'}`,
      detail: ids.map((id) => (reqText(id) ? `${id} ${short(reqText(id))}` : id)).join(' · '),
    };
  },
  'INT-1': (risks, { name }) => {
    const links = linkLabels(risks.flatMap((r) => arr(r.edges)), name);
    return {
      title: links.length === 1 ? 'Both ends of the changed link must agree' : `Both ends of ${links.length} changed links must agree`,
      detail: links.join(' · '),
    };
  },
  'INT-2': (risks, { name }) => ({
    title: `Every consumer of the data at ${list(mainBlocks(risks).map(name))} must accept the change`,
    detail: linkLabels(risks.flatMap((r) => arr(r.edges)), name).join(' · '),
  }),
  'INT-3': (risks, { name, blocks }) => {
    const ext = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => blocks.get(b)?.role === 'external');
    return {
      title: `${ext.length ? list(ext.map(name)) : 'An external system'} may have to change too: plan it with ${ext.length === 1 ? 'its' : 'their'} owner`,
      detail: linkLabels(risks.flatMap((r) => arr(r.edges)), name).join(' · '),
    };
  },
  'VER-1': (risks, { name }) => ({
    title: `A change to ${list(mainBlocks(risks).map(name))} could break unnoticed: no test file`,
    detail: 'The model maps no test to the changed block',
  }),
  'VER-2': (risks, { name, reqText }) => {
    const ids = reqIdsOf(risks);
    const owners = mainBlocks(risks).map(name);
    return {
      title: `${list(ids)} could break unnoticed: no test on ${list(owners)}`,
      detail: ids.map((id) => (reqText(id) ? `${id} ${short(reqText(id))}` : id)).join(' · '),
    };
  },
  'SEC-1': (risks, { name }) => {
    const links = linkLabels(risks.flatMap((r) => arr(r.edges)), name);
    return {
      title: `Data on ${plural(links.length, 'link')} crosses a trust boundary unencrypted`,
      detail: links.join(' · '),
    };
  },
  'SEC-2': (risks, { name, blocks }) => {
    const parts = risks.map((r) => {
      const b = arr(r.blocks)[0];
      const senders = uniq(arr(r.edges).filter((e) => e.to === b).map((e) => e.from));
      const named = uniq(arr(r.facts)
        .filter((f) => f?.source?.kind === 'cr' && /^The change request names /.test(f.text ?? ''))
        .map((f) => f.text.replace(/^The change request names /, '')));
      const actions = arr(blocks.get(b)?.privileged).map(String);
      return { b, senders, named, actions };
    });
    const p = parts[0];
    const notNamed = p.senders.map(name).filter((n) => !p.named.includes(n));
    const what = list(p.actions, 'and') || `the privileged action of ${name(p.b)}`;
    return {
      title: parts.length > 1
        ? `Paths the CR does not name may skip the check on the privileged actions of ${list(parts.map((x) => name(x.b)))}`
        : p.named.length
          ? `${plural(notNamed.length, 'other path')} to ${what} may skip the check: the CR names only ${p.named.length}`
          : `${plural(p.senders.length, 'path')} to ${what} may lack a check: the CR names none`,
      detail: [p.named.length ? `Named: ${p.named.join(', ')}` : null, notNamed.length ? `Not named: ${notNamed.join(', ')}` : null]
        .filter(Boolean).join(' · '),
    };
  },
  'SEC-3': (risks, { name, blocks }) => {
    const owners = mainBlocks(risks);
    const actions = uniq(owners.flatMap((b) => arr(blocks.get(b)?.privileged).map(String)));
    return {
      title: `No record of who did ${list(actions, 'or') || 'the privileged actions'} on ${list(owners.map(name))}`,
      detail: `${list(owners.map(name))} ${owners.length === 1 ? 'has' : 'have'} no link to an audit or log block`,
    };
  },
};

const stateOf = (r) => (r.status === 'closed' ? 'closed' : r.status === 'handled' ? 'handled' : 'open');

export function buildRows(risks, { model, direct = [], ruleTitles = new Map() } = {}) {
  const { blocks, name, reqText } = namer(model);
  const ctx = { blocks, name, reqText, direct };
  const groups = new Map();
  for (const r of arr(risks)) {
    // Open and handled risks of one rule stay apart, so a half-handled rule shows what is left.
    const key = `${stateOf(r)}:${r.rule ?? r.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const rows = [];
  for (const [key, rs] of groups) {
    const first = rs[0];
    const make = SENTENCES[first.rule];
    const sentence = make ? make(rs, ctx) : null;
    const severity = rs.reduce((s, r) => ((RANK[r.severity] ?? 0) > (RANK[s] ?? 0) ? r.severity : s), first.severity);
    const facts = [];
    for (const f of rs.flatMap((r) => arr(r.facts))) {
      if (!facts.some((x) => x.text === f.text)) facts.push(f);
    }
    const handledMark = rs.find((r) => r.handled)?.handled ?? null;
    rows.push({
      id: key,
      state: stateOf(first),
      severity,
      rule: first.rule ?? null,
      pack: first.pack ?? null,
      title: sentence?.title ?? ruleTitles.get(first.rule) ?? first.focus ?? first.rule ?? first.id,
      detail: sentence?.detail ?? (rs.length > 1 || !first.focus ? mainBlocks(rs).map(name).join(' · ') : first.focus),
      chip: sentence?.chip ?? chipOf(rs, name),
      riskIds: rs.map((r) => r.id),
      openIds: rs.filter((r) => stateOf(r) === 'open').map((r) => r.id),
      blocks: uniq(rs.flatMap((r) => arr(r.blocks))),
      edges: uniq(rs.flatMap((r) => arr(r.edges).map(edgeKey))),
      focus: uniq(rs.map((r) => r.focus).filter(Boolean)),
      facts,
      checks: uniq(rs.flatMap((r) => arr(r.checks))),
      files: uniq(rs.flatMap((r) => arr(r.files))),
      tests: uniq(rs.flatMap((r) => arr(r.tests))),
      mark: rs.find((r) => r.mark)?.mark ?? null,
      handled: handledMark,
    });
  }
  // High first; rows of one severity keep the engine's rule order (the sort is stable).
  return rows.sort((a, b) => (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0));
}

export function summarise(rows, { model, direct = [], indirect = [] } = {}) {
  const { name } = namer(model);
  const open = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const r of arr(rows)) if (r.state === 'open' && open[r.severity] !== undefined) open[r.severity] += 1;
  return { touches: uniq(direct).map(name), neighbours: uniq(indirect).filter((b) => !direct.includes(b)).length, open };
}

/** A short approval line: date as "3 Dec 2026", the commit as its first 7 characters. */
export function approvalLine(approved) {
  if (!approved || typeof approved !== 'object') return null;
  const parts = [];
  if (approved.at) {
    const d = new Date(approved.at);
    parts.push(Number.isNaN(d.getTime()) ? String(approved.at) : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`);
  }
  if (approved.by) parts.push(`by ${approved.by}`);
  let line = parts.length ? `Architecture approved ${parts.join(' ')}` : 'Architecture approved';
  if (approved.commit) {
    const c = String(approved.commit);
    line += ` · commit ${/^[0-9a-f]{12,}$/i.test(c) ? c.slice(0, 7) : c}`;
  }
  return parts.length || approved.commit ? line : null;
}

/** Rules that did not run, as one sentence each for the architecture owner. */
export function notRunLines(skipped, ruleTitles = new Map()) {
  return arr(skipped).map((s) => {
    if (typeof s === 'string') return s;
    const title = ruleTitles.get(s?.rule) ?? s?.rule ?? 'A check';
    const missing = arr(s?.missing);
    return missing.length ? `"${title}" needs ${list(missing)} in the architecture.` : `"${title}" did not run.`;
  });
}

// @doppel:end block=issue-panel
