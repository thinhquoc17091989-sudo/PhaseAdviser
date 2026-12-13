import { clipMarked, mark, plainText } from './marks.js';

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
 *         blocks, edges: ['a->b'], facts, checks, files, tests, mark, handled,
 *         titleMarks, detailMarks, fullTitleMarks, fullDetailMarks }]
 *     title and detail are plain words (for Rovo and for finding a risk by its title); the *Marks texts carry the
 *     marked names the panel draws (src/marks.js).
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
  // a part by its name, marked: a store or queue holds data (▤), anything else is a component (▣)
  const part = (id) => mark(['store', 'queue'].includes(blocks.get(id)?.type) ? 'd' : 'c', name(id));
  const ids = new Map([...blocks.values()].map((b) => [b.name ?? b.id, b.id]));
  const byName = (n) => (ids.has(n) ? part(ids.get(n)) : n);
  return { blocks, name, reqText, part, byName };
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

// @doppel:req R43 -- one review question per known rule: what the team should be able to answer while building,
// testing or releasing the change on the approved architecture. The detail line says why it is asked. Names are
// marked (src/marks.js): components ▣, interfaces ⇄, data ▤; requirements stay in quotes. Every other rule (custom
// packs, the reasoner) uses its title.
const pick = (stage, byStage) => byStage[stage] ?? byStage.build;
const markedPairs = (pairs, part) => pairs.map((p) => `${part(p.a)} and ${part(p.b)}${p.messages.length ? `: ${p.messages.map((m) => mark('i', m)).join(' / ')}` : ''}`);
/** How sure an interface risk is: the engine's hint, else (older analyses) read from its facts. */
const howOf = (r) => r.hint ?? (arr(r.facts).some((f) => /at the first analysis and is now/.test(f.text ?? '')) ? 'changed' : 'parts');

/**
 * INT-1 and INT-3 ask the same thing about an interface; INT-3's other side is outside this repository.
 *   changed  the architecture shows the interface changed: is the other side updated?
 *   named    the CR names something interfaces carry: are all the parts that carry it updated?
 *   parts    the CR only mentions both parts: does the interface change at all?
 */
function interfaceQuestion(risks, { part, blocks, stage }, outside) {
  const how = howOf(risks[0]);
  const ext = outside ? uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => blocks.get(b)?.role === 'external') : [];
  const X = ext.length ? list(ext.map(part)) : 'the outside part';
  const notHere = ext.length ? ` ${X} ${ext.length === 1 ? 'is' : 'are'} not in this repository.` : '';
  const pairs = exchanges(risks.flatMap((r) => arr(r.edges)));
  if (how === 'changed') {
    const changes = risks.map((r) => ({ c: r.change ?? null, e: arr(r.edges)[0] })).filter((x) => x.e);
    if (changes.length > 1) {
      // one question about what the CR changes (the word most of the changed labels add, such as "battery"; on a tie the
      // longer, more specific word), not a count
      const count = new Map();
      for (const w of risks.flatMap((r) => arr(r.topics))) count.set(w, (count.get(w) ?? 0) + 1);
      const theme = [...count].sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)[0]?.[0];
      const about = theme ? `the change to ${mark('d', theme)}` : 'the change';
      const parts = uniq(changes.flatMap(({ e }) => [e.from, e.to]));
      return {
        title: pick(stage, {
          build: outside ? `Is the ${X} side planned for ${about}?`
            : `Are ${parts.length === 2 ? `${part(parts[0])} and ${part(parts[1])} both` : `${some(parts.map(part), 4)} all`} updated for ${about}?`,
          verify: `Were ${some(parts.map(part), 4)} tested together for ${about}?`,
        }),
        before: stage === 'verify' ? (outside ? `Is the new ${X} live?` : 'Are they released together?') : null,
        detail: `${changes.length} interfaces changed for it in the architecture, for example ${part(changes[0].e.from)} to ${part(changes[0].e.to)}: ${mark('i', message(changes[0].e.verb))}.${notHere}`,
      };
    }
    const { c, e } = changes[0] ?? { c: null, e: risks[0]?.edges?.[0] ?? { from: '', to: '', verb: '' } };
    const [A, B] = [part(e.from), part(e.to)];
    const now = mark('i', message(e.verb)) || 'the interface';
    // what was added, by name when it is short; else the CR's words for it ("battery")
    const few = arr(c?.added).length && arr(c?.added).length <= 2 && arr(c?.added).join('').length <= 40;
    const topics = arr(risks[0]?.topics);
    const added = few ? arr(c?.added).map((x) => mark('d', x)) : [];
    const removed = arr(c?.removed).map((x) => mark('d', x));
    const inner = outside ? (ext.includes(e.from) ? B : A) : null;
    const sideOf = few ? list(added) : topics.length ? `the change to ${mark('d', topics[0])}` : now;
    return {
      title: pick(stage, {
        build: outside ? `Is the ${X} side of ${sideOf} planned and tested?`
          : added.length ? `Is ${B} updated for ${list(added)} that ${A} now sends?`
            : topics.length ? `Is ${B} updated for ${sideOf} in what ${A} sends?`
            : removed.length ? `Is ${B} updated now that ${A} no longer sends ${list(removed)}?`
              : `Are ${A} and ${B} both updated for ${now}?`,
        verify: outside ? `Was ${inner} tested against the new ${X}?` : `Were ${A} and ${B} tested together with ${now}?`,
      }),
      detail: `The interface changed in the architecture${c?.was ? `: was ${mark('i', message(c.was))}` : ''}.${notHere}`,
      before: stage === 'verify' ? (outside ? `Is the new ${X} live?` : 'Are they released together? One without the other breaks it.') : null,
    };
  }
  if (how === 'named') {
    const topics = uniq(risks.flatMap((r) => arr(r.topics)));
    const t = topics[0];
    const carrying = risks.filter((r) => arr(r.topics).includes(t));
    const parts = uniq(carrying.flatMap((r) => arr(r.blocks)));
    const who = parts.length === 2 ? `${part(parts[0])} and ${part(parts[1])} both` : `${some(parts.map(part), 4)} all`;
    const n = carrying.length;
    const also = topics.length > 1 ? ` It also mentions ${list(topics.slice(1, 3).map((x) => mark('i', x)))}.` : '';
    return {
      title: pick(stage, {
        build: outside ? `Is the ${X} side of the change to ${mark('i', t)} planned?` : `Are ${who} updated for the change to ${mark('i', t)}?`,
        verify: `Was ${mark('i', t)} tested end to end across ${some(parts.map(part), 4)}?`,
      }),
      before: stage === 'verify' ? (outside ? `Is the new ${X} live?` : 'Are they released together?') : null,
      detail: `The CR mentions ${mark('i', t)}; ${n === 1 ? 'one interface carries' : `${n} interfaces carry`} it.${notHere}${also}`,
    };
  }
  // only both parts are mentioned: a reminder; the interface may well stay as it is
  if (pairs.length === 1) {
    const p = pairs[0];
    const what = p.messages.length ? p.messages.map((m) => mark('i', m)).join(' / ') : 'the interface';
    const [A, B] = [part(p.a), part(p.b)];
    return {
      title: pick(stage, {
        build: outside ? `Does the CR change ${what} with ${X}?` : `Does the CR change ${what} between ${A} and ${B}?`,
        verify: `If ${what} changed, were ${A} and ${B} tested together?`,
      }),
      before: stage === 'verify' ? 'If it changed, are they released together?' : null,
      detail: outside
        ? `${notHere.trim()} If it stays the same, nothing to do; if it changes, ${X} must change too.`
        : 'If not, nothing to do; if it does, update and test both together.',
    };
  }
  // at most three pairs by name (the engine gives no more than that as reminders; older analyses may)
  const named = pairs.slice(0, 3).map((p) => `${part(p.a)} and ${part(p.b)}`);
  const between = pairs.length > 3 ? `${named.join(', ')} or ${pairs.length - 3} more` : list(named, 'or');
  return {
    title: pick(stage, {
      build: `Does the CR change the interfaces between ${between}?`,
      verify: `Were both sides of each interface that changed tested together: ${between}?`,
    }),
    before: stage === 'verify' ? 'Are both sides of each released together?' : null,
    detail: `${markedPairs(pairs.slice(0, 3), part).join(' · ')}${pairs.length > 3 ? ` · and ${pairs.length - 3} more` : ''}. If they stay the same, nothing to do.${notHere}`,
  };
}

const SENTENCES = {
  'IMP-1': (risks, { name, part, direct, stage }) => {
    const changed = mainBlocks(risks);
    const others = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => !changed.includes(b) && !direct.includes(b));
    const chip = changed.length === 1 ? name(changed[0]) : `${changed.length} parts changed`;
    if (!others.length) {
      return {
        title: pick(stage, { build: `Are ${list(changed.map(part))} changed and tested together?`, verify: `Were ${list(changed.map(part))} tested together?` }),
        detail: 'They work with each other through their interfaces.',
        chip,
      };
    }
    const one = others.length === 1;
    const subject = changed.length === 1 ? `the changed ${part(changed[0])}` : 'the changed parts';
    return {
      title: pick(stage, {
        build: `${one ? 'Does' : 'Do'} ${some(others.map(part))} still work with ${subject}?`,
        verify: `${one ? 'Was' : 'Were'} ${some(others.map(part))} tested with ${subject}?`,
      }),
      detail: `${one ? 'It uses' : 'They use'} ${changed.length === 1 ? 'its' : 'their'} interfaces but ${one ? 'is' : 'are'} not in this CR. If those stay the same, nothing to do.`,
      chip,
    };
  },
  'IMP-2': (risks, { part, blocks, stage }) => {
    const main = mainBlocks(risks);
    const values = uniq(risks.flatMap((r) => arr(r.facts)).map((f) => /^Data "(.+)" of /.exec(f?.text ?? '')?.[1]).filter(Boolean));
    const stores = main.filter((b) => blocks.get(b)?.type === 'store');
    const what = stores.length ? list(stores.map(part))
      : values.length ? some(values.map((v) => mark('d', v)), 2) : `the data of ${list(main.map(part))}`;
    const readers = uniq(risks.flatMap((r) => arr(r.blocks))).filter((b) => !main.includes(b));
    const n = readers.length;
    const who = n ? some(readers.map(part)) : 'the parts that use it';
    const uses = n ? `${who} ${n === 1 ? 'uses' : 'use'} it.` : 'Other parts use it.';
    return {
      title: pick(stage, {
        build: `Does the CR change ${what}?`,
        verify: `${n === 1 ? 'Does' : 'Do'} ${who} still read ${what} correctly?`,
      }),
      detail: pick(stage, {
        build: `${uses} If it stays the same, nothing to do; if it changes, test ${n === 1 ? 'it' : n === 2 ? 'both' : `all ${n}`} with it.`,
        verify: `${uses} A changed field can make ${n === 1 ? 'it' : 'them'} work wrongly.`,
      }),
      before: stage === 'verify' ? `Is ${what} stored in the old form migrated?` : null,
    };
  },
  'IMP-3': (risks, { part, reqText, stage }) => {
    const ids = reqIdsOf(risks, reqText);
    const ownerIds = mainBlocks(risks);
    const owners = list(ownerIds.map(part));
    const build = stage === 'build';
    // the CR names no requirement at all: it cannot be read as leaving these alone
    if (risks.some((r) => r.hint === 'cr-names-no-requirement')) {
      return {
        title: build ? `Which requirements of ${owners} does the CR change?` : `Were the requirements of ${owners} retested?`,
        detail: build ? 'The CR names none; the ones it leaves alone need a retest.' : 'The CR does not say which ones it changes.',
      };
    }
    if (ids.length === 1) {
      return {
        title: build ? `Is ${reqWords(ids[0], reqText)} retested with this change?` : `Was ${reqWords(ids[0], reqText)} retested?`,
        detail: `${owners} ${ownerIds.length === 1 ? 'carries' : 'carry'} it and the CR does not mention it.`,
      };
    }
    return {
      title: build ? `Are the ${ids.length} other requirements of ${owners} retested with this change?` : `Were the ${ids.length} other requirements of ${owners} retested?`,
      detail: `The CR does not mention them: ${reqsDetail(ids, reqText)}`,
    };
  },
  'INT-1': (risks, ctx) => interfaceQuestion(risks, ctx, false),
  'INT-2': (risks, { part, byName, stage }) => {
    const items = risks.map((r) => {
      const e = arr(r.edges)[0];
      const f = arr(r.facts).find((x) => / is read by /.test(x?.text ?? ''));
      const data = /^Data "(.+)" of /.exec(f?.text ?? '')?.[1];
      const users = (/ is read by (.+)$/.exec(f?.text ?? '')?.[1] ?? '').split(', ').filter(Boolean);
      const what = data ? mark('d', data) : (mark('i', message(e?.verb)) || `the interface of ${part(e?.from)}`);
      return { what, users };
    });
    const { what, users } = items[0];
    const n = users.length;
    const more = items.length > 1 ? ` (and ${plural(items.length - 1, 'other shared interface')})` : '';
    return {
      title: pick(stage, {
        build: `Does the CR change ${what}${more}?`,
        verify: `If ${what} changed, were all ${n} parts that use it tested with it?`,
      }),
      detail: `${some(users.map(byName))} use it. If it stays the same, nothing to do; if it changes, test all ${n}.`,
    };
  },
  'INT-3': (risks, ctx) => interfaceQuestion(risks, ctx, true),
  'VER-1': (risks, { part, stage }) => {
    const owners = list(mainBlocks(risks).map(part));
    return {
      title: pick(stage, { build: `Which test covers the change to ${owners}?`, verify: `Which test shows the change to ${owners} works?` }),
      detail: 'None is listed in the architecture.',
    };
  },
  'VER-2': (risks, { part, reqText }) => {
    const ids = reqIdsOf(risks, reqText);
    const owners = list(mainBlocks(risks).map(part));
    return ids.length === 1
      ? { title: `Which test fails if ${reqWords(ids[0], reqText)} breaks?`, detail: `The CR changes it, and no test is listed for ${owners}.` }
      : { title: `Which tests fail if the ${ids.length} requirements the CR names break?`, detail: `No test is listed for ${owners}: ${reqsDetail(ids, reqText)}` };
  },
  'SEC-1': (risks, { part, stage }) => {
    const edges = risks.flatMap((r) => arr(r.edges));
    const targets = uniq(edges.map((e) => e.to));
    const senders = uniq(edges.map((e) => e.from));
    const where = targets.length === 1 ? `from ${list(senders.map(part))} to ${part(targets[0])}` : `to ${list(targets.map(part))} from outside`;
    return {
      title: pick(stage, {
        build: `Does the change send logins or personal data ${where}?`,
        verify: `Was it checked that no logins or personal data go ${where}?`,
      }),
      detail: `${uniq(edges.map(edgeKey)).length === 1 ? 'That interface is' : 'Those interfaces are'} plain HTTP from outside, so anything on ${uniq(edges.map(edgeKey)).length === 1 ? 'it' : 'them'} can be read on the way.`,
    };
  },
  'SEC-2': (risks, { name, part, blocks, stage }) => {
    const parts = risks.map((r) => {
      const b = arr(r.blocks)[0];
      const senders = uniq(arr(r.edges).filter((e) => e.to === b).map((e) => e.from));
      const said = uniq(arr(r.facts)
        .filter((f) => f?.source?.kind === 'cr' && /^The change request mentions /.test(f.text ?? ''))
        .map((f) => f.text.replace(/^The change request mentions /, '')));
      const actions = arr(blocks.get(b)?.privileged).map(String);
      return { b, senders, named: senders.filter((s) => said.includes(name(s))), actions };
    });
    const verify = stage !== 'build';
    if (parts.length > 1) {
      const where = list(parts.map((x) => part(x.b)));
      return {
        title: verify ? `Were all entry points into ${where} tried without permission?` : `Are all entry points into ${where} protected?`,
        detail: 'The CR does not mention every part that leads into them.',
      };
    }
    const p = parts[0];
    const what = list(p.actions, 'and') || `the privileged actions of ${part(p.b)}`;
    const rest = p.senders.filter((s) => !p.named.includes(s));
    const n = p.senders.length;
    return {
      title: verify
        ? `${rest.length === 1 ? 'Was' : 'Were'} ${rest.length && p.named.length ? some(rest.map(part)) : `all ${n} entry points`} tried without permission for ${what}?`
        : p.named.length
          ? `${rest.length === 1 ? 'Is' : 'Are'} ${some(rest.map(part))} protected for ${what} the same way as ${list(p.named.map(part))}?`
          : `Are all ${n} entry points into ${what} protected?`,
      detail: p.named.length
        ? `All ${n} lead into ${what} on ${part(p.b)}; the CR mentions only ${list(p.named.map(part))}.`
        : `The CR mentions none of them: ${some(p.senders.map(part))}.`,
    };
  },
  'SEC-3': (risks, { part, blocks, stage }) => {
    const owners = mainBlocks(risks);
    const actions = uniq(owners.flatMap((b) => arr(blocks.get(b)?.privileged).map(String)));
    const what = list(actions, 'or') || 'the privileged actions';
    return {
      title: pick(stage, {
        build: `Is it recorded who did ${what} on ${list(owners.map(part))}, and when?`,
        verify: `Does ${what} on ${list(owners.map(part))} now record who did it?`,
      }),
      detail: 'Nothing records it today, so misuse cannot be traced.',
    };
  },
  // Design checks (SWEBOK v4, ISO 26262-6, Automotive SPICE SWE.2). INT-4, INT-5 and INT-6 usually join the question
  // about the same interface (JOINS); these sentences are for when they stand alone.
  'INT-4': (risks, ctx) => {
    const { inner, X, many } = outsideOf(risks, ctx);
    return {
      title: pick(ctx.stage, {
        build: `What does ${inner} do with requests from ${X} still on the old version?`,
        verify: `Was ${inner} tested with ${X} on the old and the new version?`,
      }),
      detail: `The update of ${X} runs on ${many ? 'their' : 'its'} own schedule, so for a while old and new versions talk to each other.`,
    };
  },
  'INT-5': (risks, ctx) => {
    const sides = remoteSides(risks, ctx);
    const s = sides[0];
    if (sides.length > 1) {
      const parts = uniq(sides.flatMap((x) => [x.remote, x.other])).map(ctx.part);
      return {
        title: pick(ctx.stage, {
          build: `What happens on ${some(parts)} when the other side refuses or does not answer?`,
          verify: `Was it tested what happens on ${some(parts)} when the other side does not answer?`,
        }),
        detail: `${plural(sides.length, 'changed interface')} go over the network, where a refused or missing answer is a normal case.`,
      };
    }
    const [R, S] = [ctx.part(s.remote), ctx.part(s.other)];
    return {
      title: pick(ctx.stage, s.ui
        ? { build: `What does ${R} show when ${S} refuses or does not answer?`, verify: `Was it tested what ${R} shows when ${S} does not answer?` }
        : { build: `What does ${S} do when the answer from ${R} is slow or missing?`, verify: `Was it tested what ${S} does when the answer from ${R} is missing?` }),
      detail: `${R} ${s.where} and reaches ${S} over the network, so a refused or missing answer is a normal case.`,
    };
  },
  'INT-6': (risks, ctx) => {
    const { q, msg } = queueOf(risks, ctx);
    return {
      title: pick(ctx.stage, {
        build: `What happens if ${mark('i', msg)} arrives twice or out of order?`,
        verify: `Was ${mark('i', msg)} tested arriving twice and out of order?`,
      }),
      detail: `It goes through ${ctx.part(q)}, which can deliver late or twice, and still holds messages in the old form when the change goes live.`,
    };
  },
  'IMP-4': (risks, { part, stage }) => {
    const edges = risks.flatMap((r) => arr(r.edges));
    const e = edges[0];
    const one = edges.length === 1;
    return {
      title: pick(stage, {
        build: one ? `${part(e.from)} now also sends ${mark('i', message(e.verb))} to ${part(e.to)}. Is that needed?`
          : `${plural(edges.length, 'new connection')} between parts, such as ${part(e.from)} to ${part(e.to)}. Are they all needed?`,
      }),
      detail: `${one ? 'It was' : 'They were'} not in the architecture at the first analysis. Each new connection is one more place a later change has to reach.`,
    };
  },
  'IMP-5': (risks, { part, stage }) => {
    const { S, A, what } = storeOf(risks, part);
    return {
      title: pick(stage, {
        build: `Does data already in ${S} still work after the change to ${what}?`,
        verify: `Was data saved before the change tested with the new ${what}?`,
      }),
      detail: `${S} keeps what ${A} sends it, and that changes. Data saved before stays in the old form.`,
    };
  },
  'IMP-6': (risks, { part, stage }) => {
    const rules = platformRulesOf(risks);
    const X = list(mainBlocks(risks).map(part));
    const what = rules.length === 1 ? `"${short(rules[0].text, 80)}"` : `its ${rules.length} platform rules`;
    return {
      title: pick(stage, { build: `Does the change to ${X} still meet ${what}?`, verify: `Was it checked that ${X} still meets ${what}?` }),
      detail: rules.length === 1 ? `Platform rule ${rules[0].id} applies to it.` : rules.map((r) => `${r.id}: ${short(r.text, 60)}`).join(' · '),
    };
  },
  'IMP-7': (risks, { part, stage }) => {
    const owners = ownersOf(risks);
    const o = owners[0];
    return {
      title: pick(stage, {
        build: owners.length === 1 ? `Has ${o.owner}, the owner of ${part(o.block)}, agreed to the change?` : `Have the owners of ${some(owners.map((x) => part(x.block)))} agreed to the change?`,
      }),
      detail: owners.length === 1 ? 'The owner knows what else relies on the part.' : owners.map((x) => `${part(x.block)}: ${x.owner}`).join(' · '),
    };
  },
};

// ------------------------------------------------------------ helpers of the design checks

/** The outside part(s) of an INT-4 row and the part on this side. */
function outsideOf(risks, { part, blocks }) {
  const all = uniq(risks.flatMap((r) => arr(r.blocks)));
  const ext = all.filter((b) => blocks.get(b)?.role === 'external');
  const inner = all.filter((b) => !ext.includes(b));
  return { ext, X: ext.length ? list(ext.map(part)) : 'the outside part', inner: inner.length ? list(inner.map(part)) : 'this side', many: ext.length > 1 };
}

/** Per changed interface across machines: the part on the other machine, the part it reaches, and where it runs. */
function remoteSides(risks, { blocks }) {
  const out = [];
  for (const r of risks) {
    const e = arr(r.edges)[0];
    if (!e) continue;
    const far = (id) => blocks.get(id)?.type === 'ui' || blocks.get(id)?.role === 'external';
    const remote = far(e.from) ? e.from : far(e.to) ? e.to : e.to;
    const other = remote === e.from ? e.to : e.from;
    if (out.some((x) => x.remote === remote && x.other === other)) continue;
    const b = blocks.get(remote);
    const ui = b?.type === 'ui';
    out.push({ remote, other, ui, where: ui ? 'runs in the browser' : b?.role === 'external' ? 'is outside this repository' : 'runs on another machine' });
  }
  return out;
}

function queueOf(risks, { blocks }) {
  const e = arr(risks[0]?.edges)[0] ?? { from: '', to: '', verb: '' };
  const q = blocks.get(e.from)?.type === 'queue' ? e.from : e.to;
  return { q, msg: message(e.verb) || 'the message' };
}

function storeOf(risks, part) {
  const r = risks[0];
  const e = arr(r?.edges)[0] ?? { from: '', to: '', verb: '' };
  const added = arr(r?.change?.added);
  const topics = arr(r?.topics);
  const what = added.length && added.length <= 2 ? list(added.map((x) => mark('d', x))) : topics.length ? mark('d', topics[0]) : mark('i', message(e.verb));
  return { S: part(e.to), A: part(e.from), what, whatText: plainText(what) };
}

const platformRulesOf = (risks) => uniq(risks.flatMap((r) => arr(r.facts)).map((f) => f?.text ?? '').filter((t) => /^Platform rule /.test(t)))
  .map((t) => /^Platform rule (\S+) applies to .+?: (.*)$/.exec(t)).filter(Boolean).map((m) => ({ id: m[1], text: m[2] }));

const ownersOf = (risks) => risks.map((r) => {
  const f = arr(r.facts).find((x) => / is owned by /.test(x?.text ?? ''));
  return { block: arr(r.blocks)[0], owner: f ? f.text.replace(/^.* is owned by /, '') : 'its owner' };
});

/**
 * Design checks about an interface join the question already asked about it: the rollout of an outside part joins
 * INT-3, errors across machines and messages through a queue join INT-1 (or INT-3). Their lines are added to the
 * host's What to do, their risks to its risks; a check with no host question stands as its own row.
 */
const JOINS = { 'INT-4': ['INT-3'], 'INT-5': ['INT-1', 'INT-3'], 'INT-6': ['INT-1'] };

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

// Up to this many interfaces a risk names them all; above, it leads with the ones the CR names or that changed.
const FEW_CALLS = 3;
const MAX_CALL_ROWS = 6;

/** The interfaces the CR names or that changed since the first analysis (`named`), and the rest; each with its "In the CR" cell. */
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
      checks: others.map((o) => `Check that ${name(o)} still works after the change`),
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
        ...ids.map((id) => `Add a test in ${owners} that catches a break in: ${reqText(id) ? short(reqText(id), 90) : id}`),
        `Add the tests of ${owners} to the architecture`,
      ],
      evidence: reqTable(ids, risks, reqText, { mentioned: true }),
    };
  },
  'INT-1': (risks, { name }) => {
    const pairs = exchanges(risks.flatMap((r) => arr(r.edges)));
    // @doppel:req R43 -- many interfaces: checks for the named ones only, one check to name the rest; the table named first, cut short
    if (pairs.length > FEW_CALLS) {
      const { named, rest } = splitCalls(pairs, risks, name);
      const shown = [...named, ...rest].slice(0, MAX_CALL_ROWS);
      const left = named.length + rest.length - shown.length;
      const example = rest[0] ?? named[0];
      return {
        checks: [
          ...named.slice(0, FEW_CALLS).flatMap((p) => [
            `Update both ${name(p.a)} and ${name(p.b)} for ${p.messages.length ? quoted(p.messages) : 'the new interface'}`,
            `Test ${name(p.a)} and ${name(p.b)} together`,
          ]),
          ...(rest.length ? [
            `Say in the CR which of the ${named.length ? 'other ' : ''}${rest.length} interfaces change (for example ${name(example.a)} and ${name(example.b)}${example.messages.length ? `: ${quoted(example.messages)}` : ''})`,
            'Test both sides together for each interface that changes',
          ] : []),
        ],
        evidence: {
          columns: ['Between', 'What they exchange', 'In the CR'],
          rows: [
            ...shown.map((p) => [`${name(p.a)} and ${name(p.b)}`, quoted(p.messages), p.inCr]),
            ...(left > 0 ? [[`and ${plural(left, 'more interface', 'more interfaces')}`, 'ask Phase Advisor for all of them', '']] : []),
          ],
        },
      };
    }
    return {
      checks: pairs.flatMap((p) => [
        `Update both ${name(p.a)} and ${name(p.b)} for ${p.messages.length ? quoted(p.messages) : 'the new interface'}`,
        `Test ${name(p.a)} and ${name(p.b)} together`,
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
        ...ext.map((x) => `Plan the change on the ${name(x)} side and agree when it goes live`),
        ...ext.map((x) => `Test against the new ${name(x)} before release`),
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
          return `Make sure no login or personal data goes from ${name(f)} to ${name(t)} unencrypted`;
        }),
        'Check whether this traffic can move to HTTPS',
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
        ...unmentioned.map((s) => `Add the same permission check for ${actions} to ${name(s)}`),
        ...(unmentioned.length ? ['Test each way in without permission; each one should be refused'] : []),
      ],
      evidence: { columns: ['Way in', 'Sends', 'In the CR'], rows },
    };
  },
  'INT-4': (risks, ctx) => {
    const { ext, inner } = outsideOf(risks, ctx);
    return {
      checks: ext.flatMap((x) => [
        `Decide what ${plainText(inner)} does with requests from ${ctx.name(x)} still on the old version`,
        `Test ${plainText(inner)} with ${ctx.name(x)} on the old and the new version`,
      ]),
      evidence: null,
    };
  },
  'INT-5': (risks, ctx) => ({
    checks: [
      ...remoteSides(risks, ctx).map((s) => (s.ui
        ? `Decide what ${ctx.name(s.remote)} shows when ${ctx.name(s.other)} refuses or does not answer`
        : `Decide what ${ctx.name(s.other)} does when the answer from ${ctx.name(s.remote)} is slow, missing or unexpected`)),
      'Make sure a request that fails is reported, not lost',
    ],
    evidence: null,
  }),
  'INT-6': (risks, ctx) => {
    const { q, msg } = queueOf(risks, ctx);
    return {
      checks: [`Decide what happens when "${msg}" arrives twice or out of order`, `Decide what happens to messages already waiting in ${ctx.name(q)} when the change goes live`],
      evidence: null,
    };
  },
  'IMP-4': (risks, { name }) => {
    const edges = risks.flatMap((r) => arr(r.edges));
    return {
      checks: [...uniq(edges.map((e) => `Write down in the design why ${name(e.from)} now needs ${name(e.to)}`)), 'Check whether a connection that exists already can carry it instead'],
      evidence: { columns: ['From', 'To', 'Sends'], rows: edges.map((e) => [name(e.from), name(e.to), `"${message(e.verb)}"`]) },
    };
  },
  'IMP-5': (risks, { part }) => {
    const { whatText } = storeOf(risks, part);
    return {
      checks: [`Decide what data saved before the change shows for ${whatText}`, 'If old data needs it, plan who fills it in, and when'],
      evidence: null,
    };
  },
  'IMP-6': (risks, { name }) => {
    const X = list(mainBlocks(risks).map(name));
    const rules = platformRulesOf(risks);
    return {
      checks: rules.map((r) => `Check that ${X} still meets ${r.id}: ${short(r.text, 90)}`),
      evidence: { columns: ['Rule', 'What it says'], rows: rules.map((r) => [r.id, r.text]) },
    };
  },
  'IMP-7': (risks, { name }) => ({
    checks: ownersOf(risks).map((o) => `Get the OK of ${o.owner} for the change to ${name(o.block)}`),
    evidence: null,
  }),
};

const stateOf = (r) => (r.status === 'closed' ? 'closed' : r.status === 'handled' ? 'handled' : 'open');

/** The stage before and after `stage` (two stages: design and code, then verify). */
const STAGE_ORDER = ['build', 'verify'];
const otherStage = (stage, step) => STAGE_ORDER[STAGE_ORDER.indexOf(stage) + step] ?? null;

// @doppel:req R43,R44 -- `stage` is the stage of the issue now. A row also carries the question of the stage before
// (`earlier`, with the answer given then) and of the stage after (`next`), so the panel can fold one phase into the other.
export function buildRows(risks, { model, direct = [], ruleTitles = new Map(), stage: now = null } = {}) {
  const { blocks, name, reqText, part, byName } = namer(model);
  const ctx = { blocks, name, reqText, part, byName, direct };
  const groups = new Map();
  for (const r of arr(risks)) {
    // Open and handled risks of one rule stay apart, so a half-handled rule shows what is left; so do findings of
    // one rule that differ in how sure they are (an interface that changed, and one the CR only mentions).
    const key = `${stateOf(r)}:${r.later ? 'later:' : ''}${r.rule ?? r.id}${r.hint ? `:${r.hint}` : ''}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  // design checks about an interface join the question about the same interface, when there is one (JOINS)
  const joined = new Map();
  const pairOf = (e) => [e.from, e.to].sort().join('|');
  for (const [key, rs] of groups) {
    const hosts = JOINS[rs[0]?.rule];
    if (!hosts) continue;
    const stay = [];
    for (const r of rs) {
      const pair = arr(r.edges)[0] ? pairOf(r.edges[0]) : null;
      const host = pair && [...groups].find(([k, hs]) => k !== key && hosts.includes(hs[0]?.rule)
        && stateOf(hs[0]) === stateOf(r) && Boolean(hs[0].later) === Boolean(r.later)
        && hs.some((h) => arr(h.edges).some((e) => pairOf(e) === pair)));
      if (!host) { stay.push(r); continue; }
      if (!joined.has(host[0])) joined.set(host[0], []);
      joined.get(host[0]).push(r);
    }
    groups.set(key, stay);
  }
  const rows = [];
  for (const [key, own] of groups) {
    if (!own.length) continue;
    const first = own[0];
    const extra = joined.get(key) ?? [];
    // the question is the host's own; the joined risks add their lines to What to do and count for handled
    const rs = [...own, ...extra];
    // the stage the row is asked for: the current one, or the later one it waits for
    const rowCtx = { ...ctx, stage: first.stage ?? 'build' };
    // an AI suggestion outside the catalogue has no sentence of its own: its focus is the title
    const make = first.suggestion ? null : SENTENCES[first.rule];
    const sentence = make ? make(own, rowCtx) : null;
    // the question of another stage, and (for the stage before) the answer given then
    const askAt = (st) => {
      if (!make || !st) return null;
      const s = make(own, { ...ctx, stage: st });
      return s?.title ? { stage: st, titleMarks: s.title, title: plainText(s.title), beforeMarks: s.before ?? null, before: s.before ? plainText(s.before) : null } : null;
    };
    const atNow = now ?? rowCtx.stage;
    const prevStage = first.later ? null : otherStage(atNow, -1);
    const answered = prevStage ? rs.map((r) => r.earlier).find((m) => m && m.stage === prevStage) ?? null : null;
    const earlier = prevStage ? askAt(prevStage) : null;
    if (earlier) {
      // the question as it was asked then, when the answer kept it; else as it is asked now
      if (answered?.question) Object.assign(earlier, { titleMarks: answered.question, title: plainText(answered.question) });
      earlier.handled = answered ? { by: answered.by ?? null, at: answered.at ?? null, note: answered.note ?? '', ...(answered.skipped ? { skipped: true } : {}) } : null;
    }
    const next = first.later ? null : askAt(otherStage(atNow, 1));
    const details = !first.suggestion && DETAILS[first.rule] ? DETAILS[first.rule](own, rowCtx) : null;
    const ownChecks = details?.checks?.length ? details.checks : own.flatMap((r) => arr(r.checks));
    const byRule = new Map();
    for (const r of extra) byRule.set(r.rule, [...(byRule.get(r.rule) ?? []), r]);
    const extraChecks = [...byRule].flatMap(([rule, xs]) => (DETAILS[rule] ? DETAILS[rule](xs, rowCtx).checks : xs.flatMap((r) => arr(r.checks))));
    // The architecture page the facts come from: one link instead of one per fact.
    const page = rs.flatMap((r) => arr(r.facts)).map((f) => f?.source).find((s) => s?.kind === 'model' && s.pageId) ?? null;
    const severity = own.reduce((s, r) => ((RANK[r.severity] ?? 0) > (RANK[s] ?? 0) ? r.severity : s), first.severity);
    const facts = [];
    for (const f of rs.flatMap((r) => arr(r.facts))) {
      if (!facts.some((x) => x.text === f.text)) facts.push(f);
    }
    const handledMark = rs.find((r) => r.handled)?.handled ?? null;
    // Free text (AI suggestions, custom rules) is taken as it is: token characters in it are not marks.
    const free = (s) => (s == null ? s : String(s).replace(/[⟦⟧]/g, ''));
    const titleMarks = sentence?.title ?? free((first.suggestion ? first.focus : null) ?? ruleTitles.get(first.rule) ?? first.focus ?? first.rule ?? first.id);
    const detailMarks = sentence?.detail ?? (first.suggestion ? free(uniq(facts.map((f) => f.text)).slice(0, 2).join(' · '))
      : (rs.length > 1 || !first.focus ? mainBlocks(rs).map(part).join(' · ') : free(first.focus)));
    const fullTitle = plainText(titleMarks);
    const fullDetail = detailMarks ? plainText(detailMarks) : detailMarks;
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
      titleMarks: clipMarked(titleMarks, TITLE_MAX),
      detailMarks: detailMarks ? clipMarked(detailMarks, DETAIL_MAX) : null,
      fullTitleMarks: titleMarks,
      fullDetailMarks: detailMarks ?? null,
      chip: first.suggestion ? 'AI suggestion' : (sentence?.chip ?? chipOf(own, name)),
      // what must hold before release, asked in verify
      beforeMarks: sentence?.before ?? null,
      before: sentence?.before ? plainText(sentence.before) : null,
      earlier,
      next,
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
      why: uniq([own.find((r) => r.why)?.why, ...[...byRule.values()].map((xs) => xs.find((r) => r.why)?.why)].filter(Boolean)).join(' ') || null,
      checks: uniq([...ownChecks, ...extraChecks]),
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
  'block.role': 'which parts are outside this repository',
  'block.owner': 'who owns each part',
  constraints: 'which platform rules apply to each part',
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
