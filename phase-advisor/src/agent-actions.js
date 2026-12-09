import api, { assumeTrustedRoute } from '@forge/api';
import { readFileSync } from 'node:fs';
import { getLatestReport as defaultGetLatestReport } from './publisher.js';
import { stripMarkers } from './panel.js';
// @doppel:begin block=advisor-agent req=R1,R2,R3,R9,R11,R18 design=codegeist-phase-advisor
/*
 * Actions of the interactive Rovo agent that are not part of the evidence actions.
 * `get-panel-report` returns the latest consolidated report stored by Publisher for an issue.
 * It is read-only: the invoking user must be able to browse the issue (checked with an
 * `asUser` read), and nothing here writes to Jira, Confluence or storage.
 * Injectable deps: `getLatestReport(issueKey)`, `client` (`{ jira(path, init) }`, as the invoking user).
 */
const ISSUE_KEY_PATTERN = /^[A-Z][A-Z0-9_]{1,19}-[1-9][0-9]*$/i;
const SPECIALIST_IDS = ['safety', 'traceability', 'testing', 'delivery', 'dependencies'];
const SPECIALISTS_DIR = new URL('./specialists/', import.meta.url);

/** The default client: every request is made as the invoking user. */
export function createUserClient() {
  return {
    jira: (path, init) => api.asUser().requestJira(assumeTrustedRoute(path), init),
  };
}

function resolveIssueKey(payload = {}) {
  const norm = (v) => (typeof v === 'string' ? v.trim().toUpperCase() : '');
  const supplied = norm(payload.issueKey);
  const key = ISSUE_KEY_PATTERN.test(supplied) ? supplied : norm(payload.context?.jira?.issueKey);
  if (!ISSUE_KEY_PATTERN.test(key)) {
    throw new Error('Provide a valid Jira issue key or invoke the Agent from an issue.');
  }
  return key;
}

/** Builds the action handlers. */
export function createAgentActions(deps = {}) {
  const getLatestReport = deps.getLatestReport ?? defaultGetLatestReport;
  const client = deps.client ?? createUserClient();

  // @doppel:req R11,R18 -- get-panel-report: the latest consolidated report, read-only, as the invoking user
  async function getPanelReport(payload = {}) {
    const issueKey = resolveIssueKey(payload);
    // The report is stored by the app; the invoking user must be allowed to see the issue.
    const res = await client.jira(`/rest/api/3/issue/${issueKey}?fields=summary`, { headers: { Accept: 'application/json' } });
    if (!res?.ok) {
      throw new Error(`Cannot read ${issueKey} as the current user (status ${res?.status}). No report is shown.`);
    }
    const report = await getLatestReport(issueKey);
    if (!report) {
      return { issueKey, report: null, note: 'No automated advice report exists for this issue yet. Say so; do not invent one.' };
    }
    return { issueKey, report };
  }

  return { getPanelReport };
}

/**
 * The specialist prompts, read from src/specialists/*.prompt.md: the same files the unattended
 * run uses, with the marker lines removed. Lets the agent apply the same checks.
 */
// @doppel:req R2,R3 -- one set of specialist prompts for the agent and the unattended run
export function loadSpecialistPrompts(read = (name) => readFileSync(new URL(name, SPECIALISTS_DIR), 'utf8')) {
  return SPECIALIST_IDS.map((id) => ({ id, prompt: stripMarkers(read(`${id}.prompt.md`)) }));
}

/** The action ids this module exposes (for the manifest, task 17.1). */
export const AGENT_ACTIONS = Object.freeze({ 'get-panel-report': 'getPanelReport' });

// Forge handler: called as (payload, context); runs as the invoking user.
export const getPanelReport = (payload) => createAgentActions().getPanelReport(payload);
// @doppel:end block=advisor-agent
