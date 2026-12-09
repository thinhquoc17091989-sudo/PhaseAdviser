// @doppel:begin block=phase-gap-checker req=R19 design=codegeist-phase-advisor/evidence

/*
 * `found` is a list of evidence items read for the issue:
 *   { kind: 'link'|'field'|'page'|'graph'|'dev', name: string,
 *     done?: boolean,      // links: the linked ticket is in a done phase
 *     open?: boolean,      // links: the linked ticket is still open
 *     value?: string,      // fields: a single value (e.g. statusCategory)
 *     values?: string[] }  // fields: several values (e.g. labels)
 * An item's presence means that evidence exists for the issue.
 *
 * Evidence names in the model may carry a condition after a colon:
 *   labels:approved         a `labels` field item holding the value "approved"
 *   statusCategory:done     a `statusCategory` field item whose value is "done"
 *   is tested by:done       linked items exist and every one of them is done
 *   blocks:none-open        no `blocks` link item is open
 */

const norm = (s) => String(s ?? '').trim().toLowerCase();

function splitCondition(name) {
  const text = String(name ?? '');
  const i = text.lastIndexOf(':');
  if (i <= 0) return { base: norm(text), condition: null };
  return { base: norm(text.slice(0, i)), condition: norm(text.slice(i + 1)) };
}

function itemsOf(found, kind, base) {
  const list = Array.isArray(found) ? found : [];
  return list.filter((it) => it && norm(it.kind) === norm(kind) && norm(it.name) === base);
}

function holdsValue(item, wanted) {
  if (norm(item.value) === wanted) return true;
  return Array.isArray(item.values) && item.values.some((v) => norm(v) === wanted);
}

function isSatisfied(found, wanted) {
  const { base, condition } = splitCondition(wanted.name);
  const items = itemsOf(found, wanted.kind, base);
  if (condition === 'none-open') return !items.some((it) => it.open === true);
  if (items.length === 0) return false;
  if (condition === null) return true;
  if (condition === 'done') {
    return items.every((it) => it.done === true || holdsValue(it, 'done'));
  }
  return items.some((it) => holdsValue(it, condition));
}

// @doppel:req R19 -- one gap finding per phase action with no matching evidence, naming the absent evidence
/**
 * Pure and deterministic. Returns one GapFinding per action of `phase` in
 * `model` where none of the action's evidence is found, in model order:
 *   { actionId, phase, missingEvidence: [{ kind, name }] }
 * An unknown phase, or a phase absent from the model, yields no findings.
 */
export function findGaps(model, phase, found) {
  const def = (model?.phases ?? []).find((p) => p.phase === phase);
  if (!def) return [];
  const gaps = [];
  for (const action of def.actions ?? []) {
    const wanted = action.evidence ?? [];
    if (wanted.some((w) => isSatisfied(found, w))) continue;
    gaps.push({
      actionId: action.id,
      phase,
      missingEvidence: wanted.map((w) => ({ kind: w.kind, name: w.name })),
    });
  }
  return gaps;
}

// @doppel:end block=phase-gap-checker
