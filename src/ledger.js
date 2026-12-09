import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { homedir } from 'node:os';
// @doppel:begin block=ledger req=R105 design=phase-advisor-test-env/seeding
// Marker and state ledger: a JSON file outside the repository holding the PA-TEST marker, the site URL,
// created ids per object kind, completed steps, limitations and fallbacks. Holds ids only, no credential.
export const MARKER = 'PA-TEST';
export const KINDS = ['projects', 'spaces', 'issues', 'pages'];

export function defaultLedgerPath() {
  return join(homedir(), '.pa-test-env', 'ledger.json');
}

function emptyState(siteUrl) {
  return {
    marker: MARKER, siteUrl,
    projects: {}, spaces: {}, issues: {}, pages: {},
    links: [], transitions: [],
    completedSteps: [], limitations: [], fallbacks: {},
  };
}

function checkKind(kind) {
  if (!KINDS.includes(kind)) throw new Error(`ledger: unknown object kind "${kind}"`);
}

export function createLedger({ path = defaultLedgerPath(), siteUrl } = {}) {
  if (!siteUrl) throw new Error('ledger: siteUrl is required');
  let state = emptyState(siteUrl);

  // Atomic write so a crash never leaves half a file.
  function save() {
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2), 'utf8');
    renameSync(tmp, path);
  }

  // @doppel:req R105 -- reload what an earlier run recorded, so a repeated seed creates nothing
  function load() {
    if (!existsSync(path)) { state = emptyState(siteUrl); return ledger; }
    let parsed;
    try { parsed = JSON.parse(readFileSync(path, 'utf8')); }
    catch { throw new Error('ledger: file is not valid JSON'); }
    if (parsed.marker !== MARKER) throw new Error('ledger: file does not carry the PA-TEST marker');
    if (parsed.siteUrl !== siteUrl) throw new Error(`ledger: file belongs to another site (${parsed.siteUrl})`);
    state = { ...emptyState(siteUrl), ...parsed };
    return ledger;
  }

  const ledger = {
    path,
    load,
    // @doppel:req R105 -- ask before a create whether the object is already recorded
    lookup(kind, ref) {
      checkKind(kind);
      return Object.hasOwn(state[kind], ref) ? state[kind][ref] : undefined;
    },
    // @doppel:req R105 -- write an entry after each successful create
    record(kind, ref, id) {
      checkKind(kind);
      state[kind][ref] = id;
      save();
    },
    recordLink(link) {
      const key = JSON.stringify(link);
      if (!state.links.some((l) => JSON.stringify(l) === key)) state.links.push(link);
      save();
    },
    hasLink(link) {
      const key = JSON.stringify(link);
      return state.links.some((l) => JSON.stringify(l) === key);
    },
    recordTransition(entry) {
      const key = JSON.stringify(entry);
      if (!state.transitions.some((t) => JSON.stringify(t) === key)) state.transitions.push(entry);
      save();
    },
    hasTransition(entry) {
      const key = JSON.stringify(entry);
      return state.transitions.some((t) => JSON.stringify(t) === key);
    },
    completeStep(step) {
      if (!state.completedSteps.includes(step)) state.completedSteps.push(step);
      save();
    },
    isStepDone(step) { return state.completedSteps.includes(step); },
    addLimitation(text) {
      if (!state.limitations.includes(text)) state.limitations.push(text);
      save();
    },
    setFallback(name, value) { state.fallbacks[name] = value; save(); },
    get limitations() { return [...state.limitations]; },
    get fallbacks() { return { ...state.fallbacks }; },
    get completedSteps() { return [...state.completedSteps]; },
    counts() {
      const c = Object.fromEntries(KINDS.map((k) => [k, Object.keys(state[k]).length]));
      c.links = state.links.length;
      return c;
    },
    // @doppel:req R105 -- list every recorded id for the reset tool
    listMarkedIds() {
      const out = Object.fromEntries(KINDS.map((k) => [k, Object.values(state[k])]));
      out.links = state.links.map((l) => ({ ...l }));
      return out;
    },
    // @doppel:req R105 -- empty the ledger after a reset
    clear() {
      state = emptyState(siteUrl);
      if (existsSync(path)) rmSync(path);
    },
  };
  return ledger;
}
// @doppel:end block=ledger
