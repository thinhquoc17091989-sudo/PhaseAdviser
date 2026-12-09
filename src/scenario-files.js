import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
// @doppel:begin block=scenario-files req=R101,R102,R103,R108,R109,R110 design=phase-advisor-test-env/run-control
// Loads and validates the scenario data under test-env/scenarios/. JSON cannot hold markers,
// so the data files this block owns are named here:
//   test-env/scenarios/shared.json                   process space pages and dummy people
//   test-env/scenarios/scrum-mobile-banking.json     PAS
//   test-env/scenarios/kanban-web-shop.json          PAK
//   test-env/scenarios/vmodel-brake-ecu.json         PAV
//   test-env/scenarios/hybrid-infotainment.json      PAH
//   test-env/scenarios/adhoc-marketing-site.json     PAA
// A missing or invalid file throws ScenarioFileError naming the file; callers load before any write.
export const SHARED_FILE = 'shared.json';
export const STYLE_FILES = {
  scrum: 'scrum-mobile-banking.json',
  kanban: 'kanban-web-shop.json',
  vmodel: 'vmodel-brake-ecu.json',
  hybrid: 'hybrid-infotainment.json',
  adhoc: 'adhoc-marketing-site.json',
};
export const DEFAULT_SCENARIO_DIR = 'test-env/scenarios';

export class ScenarioFileError extends Error {
  constructor(file, reason) {
    super(`Scenario file ${file}: ${reason}`);
    this.name = 'ScenarioFileError';
    this.file = file;
    this.reason = reason;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.length > 0;

// @doppel:req R103 -- every page carries a dummy-data statement; people use reserved example.com addresses
export function validateShared(data, file = SHARED_FILE) {
  const fail = (reason) => { throw new ScenarioFileError(file, reason); };
  if (!isObj(data)) fail('top level must be an object');
  if (!Array.isArray(data.pages) || data.pages.length === 0) fail('"pages" must be a non-empty array');
  if (!Array.isArray(data.people) || data.people.length === 0) fail('"people" must be a non-empty array');
  data.pages.forEach((p, i) => {
    if (!isObj(p) || !isStr(p.ref) || !isStr(p.title) || !isStr(p.body)) fail(`pages[${i}] needs ref, title and body`);
    if (!/dummy data/i.test(p.body)) fail(`pages[${i}] (${p.ref}) must say it is dummy data`);
  });
  data.people.forEach((p, i) => {
    if (!isObj(p) || !isStr(p.ref) || !isStr(p.displayName) || !isStr(p.email)) fail(`people[${i}] needs ref, displayName and email`);
    if (!/^[^@\s]+@example\.com$/i.test(p.email)) fail(`people[${i}] (${p.ref}) email must end in @example.com`);
  });
  return data;
}

// @doppel:req R101,R102,R110 -- a style scenario needs its style, project key and issue list
export function validateStyle(data, file) {
  const fail = (reason) => { throw new ScenarioFileError(file, reason); };
  if (!isObj(data)) fail('top level must be an object');
  if (!isStr(data.style)) fail('"style" must be a non-empty string');
  if (!isStr(data.projectKey)) fail('"projectKey" must be a non-empty string');
  if (!Array.isArray(data.issues)) fail('"issues" must be an array');
  if (data.people !== undefined && !Array.isArray(data.people)) fail('"people" must be an array');
  for (const [i, p] of (data.people ?? []).entries()) {
    if (!isObj(p) || !isStr(p.email) || !/^[^@\s]+@example\.com$/i.test(p.email)) fail(`people[${i}] email must end in @example.com`);
  }
  return data;
}

// @doppel:req R109 -- a missing or invalid JSON file stops the run and names the file
export async function readJsonFile(dir, file) {
  let text;
  try {
    text = await readFile(join(dir, file), 'utf8');
  } catch (e) {
    throw new ScenarioFileError(file, e?.code === 'ENOENT' ? 'file is missing' : 'file cannot be read');
  }
  try {
    return JSON.parse(text);
  } catch {
    throw new ScenarioFileError(file, 'not valid JSON');
  }
}

// Returns { shared, styles: { scrum, kanban, vmodel, hybrid, adhoc } }.
// `files` may narrow the styles to load (for --style); shared.json is always loaded.
export async function loadScenarios(dir = DEFAULT_SCENARIO_DIR, { styles = Object.keys(STYLE_FILES) } = {}) {
  const shared = validateShared(await readJsonFile(dir, SHARED_FILE));
  const out = {};
  for (const style of styles) {
    const file = STYLE_FILES[style];
    if (!file) throw new ScenarioFileError(String(style), 'unknown style');
    out[style] = validateStyle(await readJsonFile(dir, file), file);
  }
  return { shared, styles: out };
}
// @doppel:end block=scenario-files
