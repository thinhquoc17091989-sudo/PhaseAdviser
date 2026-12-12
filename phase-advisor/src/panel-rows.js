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
/** The first `max` names, then "and N more", so a sentence stays one line long. */
const some = (xs, max = 3) => (xs.length <= max + 1 ? list(xs) : `${xs.slice(0, max).join(', ')} and ${xs.length - max} more`);
// @doppel:req R43 -- the row shows a short title and description, cut at a word with "…"; the full text is in the details
export const TITLE_MAX = 130;
export const DETAIL_MAX = 160;
/** Cuts at the last word that fits and adds "…"; a text that fits is unchanged. */
export function clip(s, n) {
  const text = String(s ?? '').replace(/\s+/g, ' ').trim();
  if (text.length <= n) return text;
  const cut = text.slice(0, n - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > n * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:·/–-]+$/, '')}…`;
}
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

// The protocol note a diagram adds to a message ("list request · HTTP") is drawing detail, not part of the message.
const message = (verb) => String(verb ?? '').replace(/\s*·\s*(HTTPS?|gRPC|MQTT|AMQP|TCP|UDP|WebSocket)\b.*$/i, '').trim();

/**
 * Who exchanges what: the pairs of parts in `edges`, each with the messages in both directions.
 *   -> [{ a, b, messages: ['report broken, list, mark fixed', 'open repair items'] }]
 */
function exchanges(edges) {
  const pairs = new Map();
  for (const e of edges) {
    const [a, b] = [e.from, e.to].sort();
    const key = `${a}\u0000${b}`;
    if (!pairs.has(key)) pairs.set(key, { a, b, messages: [] });
    const m = message(e.verb);
    if (m && !pairs.get(key).messages.includes(m)) pairs.get(key).messages.push(m);
  }
  return [...pairs.values()];
}

/** The part every pair has in common, if there is one (HTTP API in "HTTP API with Maintenance and Technician page"). */
function hubOf(pairs) {
  if (pairs.length < 2) return null;
  return [pairs[0].a, pairs[0].b].find((x) => pairs.every((p) => p.a === x || p.b === x)) ?? null;
}

const quoted = (msgs) => msgs.map((m) => `"${m}"`).join(' / ');

/** One evidence entry per pair: "Maintenance: "…" / "…"" when there is a hub, else "A and B: "…"". */
function exchangeDetail(pairs, name) {
  const hub = hubOf(pairs);
  return pairs.map((p) => {
    const who = hub ? name(p.a === hub ? p.b : p.a) : `${name(p.a)} and ${name(p.b)}`;
    return p.messages.length ? `${who}: ${quoted(p.messages)}` : who;
  }).join(' · ');
}

/**
 * Requirement ids a risk cites: model facts whose element is a requirement of the model. Teams use their own
 * id schemes (R4, REQ-0042, SRS-4.2.1), so an id is known by the model, not by its shape.
 */
const reqIdsOf = (risks, reqText) => uniq(risks.flatMap((r) => arr(r.facts))
  .map((f) => f?.source?.element)
  .filter((e) => typeof e === 'string' && reqText(e) !== null))
  .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));

/** A requirement in words: its text, quoted and shortened; the id only when the model gives no text. */
const reqWords = (id, reqText, n = 60) => (reqText(id) ? `"${short(reqText(id), n)}"` : id);
/** The detail line: the words of one requirement, or of each of several. */
const reqsDetail = (ids, reqText) => (ids.length === 1
  ? (reqText(ids[0]) ? short(reqText(ids[0]), 140) : ids[0])
  : ids.map((id) => reqWords(id, reqText, 50)).join(' · '));

const mainBlocks = (risks) => uniq(risks.map((r) => arr(r.blocks)[0]).filter(Boolean));

/** The chip of a row: the block every risk of the row cites, else the one main block, else a count. */
function chipOf(risks, name) {
  const common = arr(risks[0]?.blocks).filter((b) => risks.every((r) => arr(r.blocks).includes(b)));
  if (common.length) return name(common[0]);
  const main = mainBlocks(risks);
  return main.length === 1 ? name(main[0]) : plural(main.length, 'part');
}

// One sentence per known rule, in plain words: what could go wrong while implementing the change on the approved
// architecture, and what to do. The detail line is the evidence. Every other rule (custom packs, the reasoner) uses
// its title.
const SENTENCES = {
  'IMP-1': (risks, { name, direct, stage }) => {
    const changed = mainBlocks(risks);
    const others = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => !changed.includes(b) && !direct.includes(b));
    const they = others.length === 1 ? 'it' : 'them';
    return {
      title: others.length
        ? stage === 'build'
          ? `${plural(others.length, 'other part')} work${others.length === 1 ? 's' : ''} with the changed parts: keep what they exchange working, or change ${they} in this CR too`
          : `${plural(others.length, 'other part')} may be affected: check ${others.length === 1 ? 'it still works' : 'they still work'} with the change`
        : stage === 'build' ? 'The changed parts work with each other: change them together' : 'The changed parts work with each other: test them together',
      detail: others.length ? others.map(name).join(' · ') : list(changed.map(name)),
      chip: changed.length === 1 ? name(changed[0]) : `${changed.length} parts changed`,
    };
  },
  'IMP-2': (risks, { name, stage }) => ({
    title: {
      build: `Parts that use the data of ${list(mainBlocks(risks).map(name))} expect it as it is today: keep it compatible, or migrate it`,
      verify: `Parts that use the data of ${list(mainBlocks(risks).map(name))} may get values they do not expect: test them with the new data`,
      release: `Data of ${list(mainBlocks(risks).map(name))} stored in the old form must be migrated before release`,
    }[stage] ?? `Parts that use the data of ${list(mainBlocks(risks).map(name))} may get values they do not expect`,
    detail: uniq(risks.flatMap((r) => arr(r.facts).map((f) => f.text))).slice(0, 3).join(' · '),
  }),
  'IMP-3': (risks, { name, reqText, stage }) => {
    const ids = reqIdsOf(risks, reqText);
    const owners = mainBlocks(risks).map(name);
    const build = stage === 'build';
    // the CR names no requirement at all: it cannot be read as leaving these alone
    if (risks.some((r) => r.hint === 'cr-names-no-requirement')) {
      return {
        title: build
          ? `Check which requirements of ${list(owners)} the CR changes, and keep the others working: it names none`
          : `Retest the requirements of ${list(owners)}: the CR does not say which ones it changes`,
        detail: reqsDetail(ids, reqText),
      };
    }
    return {
      title: ids.length === 1
        ? build
          ? `Keep ${reqWords(ids[0], reqText)} working: ${list(owners)} also carries it and the CR does not change it`
          : `Change to ${list(owners)} could break ${reqWords(ids[0], reqText)}: not in the CR, retest it`
        : build
          ? `Keep ${ids.length} other requirements of ${list(owners)} working: the CR does not change them`
          : `Change to ${list(owners)} could break ${ids.length} requirements the CR does not mention: retest them`,
      detail: reqsDetail(ids, reqText),
    };
  },
  'INT-1': (risks, { name, stage }) => {
    const pairs = exchanges(risks.flatMap((r) => arr(r.edges)));
    // @doppel:req R43 -- many calls: lead with the ones the CR names or that changed; else ask which ones change
    if (pairs.length > FEW_CALLS) {
      const { named, rest } = splitCalls(pairs, risks, name);
      const calls = (ps) => some(ps.map((p) => `${name(p.a)} with ${name(p.b)}`), 2);
      const parts = uniq(pairs.flatMap((p) => [p.a, p.b])).length;
      if (named.length) {
        return {
          title: {
            build: `Update both sides of the calls this CR changes: ${calls(named)}`,
            verify: `Test both sides of the calls this CR changes together: ${calls(named)}`,
            release: `Release both sides of the calls this CR changes together: ${calls(named)}`,
          }[stage],
          detail: `${exchangeDetail(named.slice(0, 2), name)}${rest.length ? ` · ${plural(rest.length, 'other call', 'other calls')} between these parts: only if they change too` : ''}`,
        };
      }
      return {
        title: {
          build: `Say in the CR which of the ${pairs.length} calls between its ${parts} parts change, then update both sides of each`,
          verify: `Test both sides of each call this CR changed together: the CR names none of the ${pairs.length} calls between its parts`,
          release: `Release both sides of each call this CR changed together: the CR names none of the ${pairs.length} calls between its parts`,
        }[stage],
        detail: `The CR touches ${parts} parts with ${pairs.length} calls between them and names none. For example ${exchangeDetail(pairs.slice(0, 1), name)}`,
      };
    }
    const hub = hubOf(pairs);
    // "HTTP API" with "Maintenance and Technician page"; without a common part, each pair on its own
    const [one, others] = hub
      ? [name(hub), some(pairs.map((p) => name(p.a === hub ? p.b : p.a)), 3)]
      : pairs.length === 1 ? [name(pairs[0].a), name(pairs[0].b)] : [null, some(pairs.map((p) => `${name(p.a)} with ${name(p.b)}`), 2)];
    // Changed in the approved architecture since the first analysis: a fact. Only named in the CR: a likely change.
    const changed = risks.some((r) => arr(r.facts).some((f) => /at the first analysis and is now/.test(f.text ?? '')));
    const title = one
      ? {
        build: changed ? `What ${one} exchanges with ${others} changes: update both sides in this CR` : `If what ${one} exchanges with ${others} changes, update both sides in this CR`,
        verify: `Test ${one} together with ${others}, not each on its own`,
        release: `Release ${one} together with ${others}: one without the other breaks the calls between them`,
      }[stage]
      : {
        build: `If what these parts exchange changes, update both sides in this CR: ${others}`,
        verify: `Test these parts together, not each on its own: ${others}`,
        release: `Release these parts together: ${others}`,
      }[stage];
    return { title, detail: exchangeDetail(pairs, name) };
  },
  'INT-2': (risks, { name, stage }) => ({
    title: stage === 'build'
      ? `Every part that reads the data of ${list(mainBlocks(risks).map(name))} must accept the change`
      : `Test every part that reads the data of ${list(mainBlocks(risks).map(name))} with the new data`,
    detail: exchangeDetail(exchanges(risks.flatMap((r) => arr(r.edges))), name),
  }),
  'INT-3': (risks, { name, blocks, stage }) => {
    const ext = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => blocks.get(b)?.role === 'external');
    const who = ext.length ? some(ext.map(name), 3) : 'An external system';
    const its = ext.length === 1 ? 'its' : 'their';
    return {
      title: {
        build: `${who} must change too: agree the change with ${its} owner now, it takes the longest`,
        verify: `Test against the new version of ${who}, not the old one`,
        release: `The new version of ${who} must be live before this release: agree the date with ${its} owner`,
      }[stage] ?? `${who} must change too: agree the release with ${its} owner`,
      detail: exchangeDetail(exchanges(risks.flatMap((r) => arr(r.edges))), name),
    };
  },
  'VER-1': (risks, { name, stage }) => ({
    title: stage === 'build'
      ? `Write tests for ${list(mainBlocks(risks).map(name))} with the change`
      : `${list(mainBlocks(risks).map(name))} changed and no tests are listed: name the tests that cover the change`,
    detail: 'The architecture lists no tests for it',
  }),
  'VER-2': (risks, { name, reqText, stage }) => {
    const ids = reqIdsOf(risks, reqText);
    const owners = list(mainBlocks(risks).map(name));
    const one = ids.length === 1;
    return {
      title: stage === 'build'
        ? (one ? `Write a test that fails if ${reqWords(ids[0], reqText)} breaks: none is listed for ${owners}` : `Write tests for the ${ids.length} requirements the CR names: none are listed for ${owners}`)
        : (one ? `No test is listed for ${owners}: show the test that covers ${reqWords(ids[0], reqText)}` : `No test is listed for ${owners}: show the tests that cover the ${ids.length} requirements the CR names`),
      detail: reqsDetail(ids, reqText),
    };
  },
  'SEC-1': (risks, { name, blocks, stage }) => {
    const edges = risks.flatMap((r) => arr(r.edges));
    const targets = uniq(edges.map((e) => e.to));
    const senders = uniq(edges.map((e) => e.from));
    const zone = (id) => blocks.get(id)?.trustZone ?? (blocks.get(id)?.role === 'external' ? 'external' : null);
    const zones = new Map();
    for (const id of [...senders, ...targets]) {
      const z = zone(id);
      if (!z) continue;
      if (!zones.has(z)) zones.set(z, []);
      zones.get(z).push(name(id));
    }
    const where = targets.length === 1 ? `from ${list(senders.map(name))} to ${name(targets[0])}` : `to ${list(targets.map(name))} from outside`;
    return {
      title: stage === 'build'
        ? `Do not send new logins or personal data ${where}: it goes over plain HTTP`
        : `Check what goes ${where} unencrypted: it goes over plain HTTP`,
      detail: zones.size
        ? [...zones].map(([z, names]) => `${z[0].toUpperCase()}${z.slice(1)}: ${names.join(', ')}`).join(' · ')
        : 'From outside the trusted zone',
    };
  },
  'SEC-2': (risks, { name, blocks, stage }) => {
    const parts = risks.map((r) => {
      const b = arr(r.blocks)[0];
      const senders = uniq(arr(r.edges).filter((e) => e.to === b).map((e) => e.from));
      const named = uniq(arr(r.facts)
        .filter((f) => f?.source?.kind === 'cr' && /^The change request mentions /.test(f.text ?? ''))
        .map((f) => f.text.replace(/^The change request mentions /, '')));
      const actions = arr(blocks.get(b)?.privileged).map(String);
      return { b, senders, named, actions };
    });
    const p = parts[0];
    const notNamed = p.senders.map(name).filter((n) => !p.named.includes(n));
    const what = list(p.actions, 'and') || `the privileged actions of ${name(p.b)}`;
    const verify = stage !== 'build';
    return {
      title: parts.length > 1
        ? (verify ? `Try every way into ${list(parts.map((x) => name(x.b)))} without permission` : `Ways in that the CR does not mention may skip the permission check on ${list(parts.map((x) => name(x.b)))}`)
        : verify
          ? `Try all ${p.senders.length} ways into ${what} without permission, not only the ${p.named.length || 'ones'} the CR mentions`
          : p.named.length
            ? `Put the new check on all ${p.senders.length} ways into ${what}: the CR mentions only ${p.named.length}`
            : `${plural(p.senders.length, 'way')} into ${what} may lack a check: the CR mentions none`,
      detail: [p.named.length ? `Mentioned: ${p.named.join(', ')}` : null, notNamed.length ? `Not mentioned: ${notNamed.join(', ')}` : null]
        .filter(Boolean).join(' · '),
    };
  },
  'SEC-3': (risks, { name, blocks, stage }) => {
    const owners = mainBlocks(risks);
    const actions = uniq(owners.flatMap((b) => arr(blocks.get(b)?.privileged).map(String)));
    const what = list(actions, 'or') || 'the privileged actions';
    return {
      title: stage === 'build'
        ? `Record who did ${what} on ${list(owners.map(name))}, and when: nothing does today`
        : `Check that ${what} on ${list(owners.map(name))} records who did it`,
      detail: 'Nothing logs who used them, or when',
    };
  },
};

// ------------------------------------------------------------ details: checks per item and the evidence table

/** The change request fact that mentions `what` (text contains every name), as an evidence cell; "no" when there is none. */
function mention(risks, names) {
  const f = risks.flatMap((r) => arr(r.facts)).find((x) => x?.source?.kind === 'cr'
    && /^The change request mentions /.test(x.text ?? '') && names.every((n) => x.text.includes(n)));
  return f ? { text: 'yes', source: f.source } : 'no';
}

/** "What X sends Y was … and is now …" facts: the evidence that a message changed since the first analysis. */
const changedSince = (risks, a, b) => risks.flatMap((r) => arr(r.facts))
  .some((f) => /^What .+ sends .+ was ".*" at the first analysis/.test(f.text ?? '') && f.text.includes(a) && f.text.includes(b));

// Up to this many calls a risk names them all; above, it leads with the calls the CR names or that changed.
const FEW_CALLS = 3;
const MAX_CALL_ROWS = 6;

/** The calls the CR names or that changed since the first analysis (`named`), and the rest; each with its "In the CR" cell. */
function splitCalls(pairs, risks, name) {
  const named = [];
  const rest = [];
  for (const p of pairs) {
    const m = mention(risks, [name(p.a), name(p.b)]);
    const changed = m === 'no' && changedSince(risks, name(p.a), name(p.b));
    const inCr = changed ? 'changed since the first analysis' : m;
    (m !== 'no' || changed ? named : rest).push({ ...p, inCr });
  }
  return { named, rest };
}

const reqTable = (ids, risks, reqText, { mentioned }) => ({
  columns: ['Requirement', 'What it says', 'In the CR'],
  rows: ids.map((id) => [id, reqText(id) ?? '', mentioned ? mention(risks, [id]) : 'no']),
});

/**
 * Per rule: the checks, one per item (part, pair, requirement or way in), and the evidence as a small table
 * { columns, rows: [[cell]] }, a cell being text or { text, source } (a source opens the CR or the architecture).
 * A rule without an entry keeps its rule checks and shows its facts as a list.
 */
const DETAILS = {
  'IMP-1': (risks, { name, direct }) => {
    const changed = mainBlocks(risks);
    const edges = risks.flatMap((r) => arr(r.edges));
    const others = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => !changed.includes(b) && !direct.includes(b));
    const rows = others.map((o) => {
      const pairs = exchanges(edges.filter((e) => e.from === o || e.to === o));
      return [name(o), pairs.map((p) => `${name(p.a === o ? p.b : p.a)}: ${quoted(p.messages)}`).join(' · ')];
    });
    return {
      checks: others.map((o) => `${name(o)} still works with the change`),
      evidence: rows.length ? { columns: ['Part', 'What it exchanges with the changed parts'], rows } : null,
    };
  },
  'IMP-3': (risks, { name, reqText }) => {
    const ids = reqIdsOf(risks, reqText);
    return {
      checks: ids.map((id) => `Retest: ${reqText(id) ? short(reqText(id), 90) : id}`),
      evidence: reqTable(ids, risks, reqText, { mentioned: false }),
    };
  },
  'VER-2': (risks, { name, reqText }) => {
    const ids = reqIdsOf(risks, reqText);
    const owners = list(mainBlocks(risks).map(name));
    return {
      checks: [
        ...ids.map((id) => `A test in ${owners} fails if this breaks: ${reqText(id) ? short(reqText(id), 90) : id}`),
        `List the tests of ${owners} in the architecture`,
      ],
      evidence: reqTable(ids, risks, reqText, { mentioned: true }),
    };
  },
  'INT-1': (risks, { name }) => {
    const pairs = exchanges(risks.flatMap((r) => arr(r.edges)));
    // @doppel:req R43 -- many calls: checks for the named ones only, one check to name the rest; the table named first, cut short
    if (pairs.length > FEW_CALLS) {
      const { named, rest } = splitCalls(pairs, risks, name);
      const shown = [...named, ...rest].slice(0, MAX_CALL_ROWS);
      const left = named.length + rest.length - shown.length;
      const example = rest[0] ?? named[0];
      return {
        checks: [
          ...named.slice(0, FEW_CALLS).flatMap((p) => [
            `${name(p.a)} and ${name(p.b)} are both updated for ${p.messages.length ? quoted(p.messages) : 'the new messages'}`,
            `A test runs ${name(p.a)} with ${name(p.b)}, not each on its own`,
          ]),
          ...(rest.length ? [
            `The CR says which of the ${named.length ? 'other ' : ''}${rest.length} calls change, if any (for example ${name(example.a)} with ${name(example.b)}${example.messages.length ? `: ${quoted(example.messages)}` : ''})`,
            'Each call that changes has a test that runs both sides together',
          ] : []),
        ],
        evidence: {
          columns: ['Between', 'What they exchange', 'In the CR'],
          rows: [
            ...shown.map((p) => [`${name(p.a)} and ${name(p.b)}`, quoted(p.messages), p.inCr]),
            ...(left > 0 ? [[`and ${plural(left, 'more call', 'more calls')}`, 'ask Phase Advisor for all of them', '']] : []),
          ],
        },
      };
    }
    return {
      checks: pairs.flatMap((p) => [
        `${name(p.a)} and ${name(p.b)} are both updated for ${p.messages.length ? quoted(p.messages) : 'the new messages'}`,
        `A test runs ${name(p.a)} with ${name(p.b)}, not each on its own`,
      ]),
      evidence: {
        columns: ['Between', 'What they exchange', 'In the CR'],
        rows: pairs.map((p) => {
          const m = mention(risks, [name(p.a), name(p.b)]);
          const cell = m === 'no' && changedSince(risks, name(p.a), name(p.b)) ? 'changed since the first analysis' : m;
          return [`${name(p.a)} and ${name(p.b)}`, quoted(p.messages), cell];
        }),
      },
    };
  },
  'INT-3': (risks, { name, blocks }) => {
    const pairs = exchanges(risks.flatMap((r) => arr(r.edges)));
    const ext = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => blocks.get(b)?.role === 'external');
    return {
      checks: [
        ...ext.map((x) => `The owner of ${name(x)} agrees to the change and a release date`),
        ...ext.map((x) => `A test runs against the new version of ${name(x)} before release`),
      ],
      evidence: { columns: ['Between', 'What they exchange'], rows: pairs.map((p) => [`${name(p.a)} and ${name(p.b)}`, quoted(p.messages)]) },
    };
  },
  'SEC-1': (risks, { name, blocks, stage }) => {
    const edges = risks.flatMap((r) => arr(r.edges));
    const zone = (id) => blocks.get(id)?.trustZone ?? (blocks.get(id)?.role === 'external' ? 'external' : '');
    return {
      checks: [
        ...uniq(edges.map((e) => `${e.from}->${e.to}`)).map((k) => {
          const [f, t] = k.split('->');
          return `No login or personal data goes from ${name(f)} to ${name(t)} unencrypted`;
        }),
        'This traffic can move to HTTPS',
      ],
      evidence: {
        columns: ['From', 'To', 'Sends', 'Zones'],
        rows: edges.map((e) => [name(e.from), name(e.to), `"${message(e.verb)}"`, [zone(e.from), zone(e.to)].filter(Boolean).join(' to ')]),
      },
    };
  },
  'SEC-2': (risks, { name, blocks, stage }) => {
    const r = risks[0];
    const b = arr(r.blocks)[0];
    const senders = uniq(arr(r.edges).filter((e) => e.to === b).map((e) => e.from));
    const rows = senders.map((s) => [
      name(s),
      quoted(uniq(arr(r.edges).filter((e) => e.from === s && e.to === b).map((e) => message(e.verb)))),
      mention(risks, [name(s)]),
    ]);
    const actions = list(arr(blocks.get(b)?.privileged).map(String), 'and') || 'the privileged actions';
    // The ways the CR mentions get the check through the change itself; the others are what to verify.
    const unmentioned = senders.filter((s) => mention(risks, [name(s)]) === 'no');
    return {
      checks: [
        ...unmentioned.map((s) => `${name(s)} gets the same permission check for ${actions}`),
        ...(unmentioned.length ? ['A test tries each of these ways in without permission'] : []),
      ],
      evidence: { columns: ['Way in', 'Sends', 'In the CR'], rows },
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
    const key = `${stateOf(r)}:${r.later ? 'later:' : ''}${r.rule ?? r.id}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const rows = [];
  for (const [key, rs] of groups) {
    const first = rs[0];
    // the stage the row is asked for: the current one, or the later one it waits for
    const rowCtx = { ...ctx, stage: first.stage ?? 'build' };
    // an AI suggestion outside the catalogue has no sentence of its own: its focus is the title
    const make = first.suggestion ? null : SENTENCES[first.rule];
    const sentence = make ? make(rs, rowCtx) : null;
    const details = !first.suggestion && DETAILS[first.rule] ? DETAILS[first.rule](rs, rowCtx) : null;
    // The architecture page the facts come from: one link instead of one per fact.
    const page = rs.flatMap((r) => arr(r.facts)).map((f) => f?.source).find((s) => s?.kind === 'model' && s.pageId) ?? null;
    const severity = rs.reduce((s, r) => ((RANK[r.severity] ?? 0) > (RANK[s] ?? 0) ? r.severity : s), first.severity);
    const facts = [];
    for (const f of rs.flatMap((r) => arr(r.facts))) {
      if (!facts.some((x) => x.text === f.text)) facts.push(f);
    }
    const handledMark = rs.find((r) => r.handled)?.handled ?? null;
    const fullTitle = sentence?.title ?? (first.suggestion ? first.focus : null) ?? ruleTitles.get(first.rule) ?? first.focus ?? first.rule ?? first.id;
    const fullDetail = sentence?.detail ?? (first.suggestion ? uniq(facts.map((f) => f.text)).slice(0, 2).join(' · ')
      : (rs.length > 1 || !first.focus ? mainBlocks(rs).map(name).join(' · ') : first.focus));
    rows.push({
      id: key,
      state: stateOf(first),
      severity,
      rule: first.rule ?? null,
      pack: first.pack ?? null,
      title: clip(fullTitle, TITLE_MAX),
      detail: fullDetail ? clip(fullDetail, DETAIL_MAX) : fullDetail,
      fullTitle,
      fullDetail: fullDetail ?? null,
      chip: first.suggestion ? 'AI suggestion' : (sentence?.chip ?? chipOf(rs, name)),
      stage: first.stage ?? 'build',
      later: first.later === true,
      suggestion: first.suggestion === true,
      riskIds: rs.map((r) => r.id),
      openIds: rs.filter((r) => stateOf(r) === 'open').map((r) => r.id),
      blocks: uniq(rs.flatMap((r) => arr(r.blocks))),
      // the requirements the risk names (ids, for finding them in the code; the panel shows their words)
      requirements: reqIdsOf(rs, reqText),
      edges: uniq(rs.flatMap((r) => arr(r.edges).map(edgeKey))),
      focus: uniq(rs.map((r) => r.focus).filter(Boolean)),
      facts,
      why: rs.find((r) => r.why)?.why ?? null,
      checks: details?.checks?.length ? uniq(details.checks) : uniq(rs.flatMap((r) => arr(r.checks))),
      evidence: details?.evidence?.rows?.length ? details.evidence : null,
      architecture: page ? { pageId: page.pageId, version: page.version ?? null } : null,
      files: uniq(rs.flatMap((r) => arr(r.files))),
      tests: uniq(rs.flatMap((r) => arr(r.tests))),
      mark: rs.find((r) => r.mark)?.mark ?? null,
      handled: handledMark,
    });
  }
  // High first, AI suggestions after the rule rows; rows of one severity keep the engine's rule order (the sort is stable).
  return rows.sort((a, b) => (a.suggestion - b.suggestion) || (RANK[b.severity] ?? 0) - (RANK[a.severity] ?? 0));
}

export function summarise(rows, { model, direct = [], indirect = [] } = {}) {
  const { name } = namer(model);
  const open = Object.fromEntries(SEVERITIES.map((s) => [s, 0]));
  for (const r of arr(rows)) if (r.state === 'open' && !r.later && open[r.severity] !== undefined) open[r.severity] += 1;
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
// What a missing model field means, in words a developer reads: what the architecture does not say.
const MISSING_WORDS = {
  edges: 'what the parts exchange',
  'edge.consumers or edge.data': 'which parts read which data',
  'block.tests': 'the tests of each part',
  'block.requirements': 'the requirements of each part',
  'block.privileged': 'which actions need a permission',
  'block.trustZone or role': 'which parts are public and which internal',
  'block.role': 'which systems someone else owns',
};

export function notRunLines(skipped, ruleTitles = new Map()) {
  return arr(skipped).map((s) => {
    if (typeof s === 'string') return s;
    const title = ruleTitles.get(s?.rule) ?? s?.rule ?? 'A check';
    const missing = arr(s?.missing).map((m) => MISSING_WORDS[m] ?? 'more detail');
    return missing.length ? `"${title}": the architecture does not say ${list(uniq(missing))}.` : `"${title}" did not run.`;
  });
}

// @doppel:end block=issue-panel
