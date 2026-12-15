import { getCrRisks as defaultGetCrRisks, readChangeRequest } from './context.js';
import { createModelReader } from './model-reader.js';
import { createReviewState } from './review-state.js';
import { answerEvent, withEvent } from './timeline.js';
import { plainText } from './marks.js';

// @doppel:begin block=issue-panel req=R35,R43,R44,R53 design=codegeist-phase-advisor/evidence/analysis

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_NOTE = 2000;
const MAX_QUESTION = 1000;

const MAX_DESCRIPTION = 2000;
const CHANGE_KINDS = ['behaviour', 'data', 'interface', 'UI'];
const STAGES = ['build', 'verify'];

const fail = (error) => ({ ok: false, error });

// The issue comes from the Forge context (trusted); the payload is only a fallback for tests.
function issueKeyOf(req) {
  const k = req?.context?.extension?.issue?.key ?? req?.payload?.issueKey;
  return typeof k === 'string' && ISSUE_KEY.test(k.trim()) ? k.trim() : null;
}

/** Jira and Confluence as the viewing user. `@forge/api` is loaded on first use, so tests never need it. */
export function createViewerClient() {
  const call = (product) => async (path, init) => {
    const { default: api, assumeTrustedRoute } = await import('@forge/api');
    const as = api.asUser();
    return (product === 'jira' ? as.requestJira : as.requestConfluence)(assumeTrustedRoute(path), init);
  };
  return { jira: call('jira'), confluence: call('confluence') };
}

/** The block ids of the published model of the issue's project, read as the viewing user. */
async function defaultReadChecklist(issueKey, { client, reviewState }) {
  const cr = await readChangeRequest(issueKey, { client });
  const current = await createModelReader({ client, cache: reviewState.cache }).readModel(cr.projectKey);
  return (current?.model?.blocks ?? []).map((b) => b.id);
}

/** The project key of an issue, read as the viewing user (only the project field). */
async function projectKeyOf(issueKey, client) {
  const r = await client.jira(`/rest/api/3/issue/${encodeURIComponent(issueKey)}?fields=project`, { headers: { Accept: 'application/json' } });
  if (!r?.ok) throw new Error(`The issue could not be read (status ${Number.isInteger(r?.status) ? r.status : 0}).`);
  const key = (await r.json())?.fields?.project?.key;
  return typeof key === 'string' && key ? key.toUpperCase() : issueKey.split('-')[0];
}

/** One view of the published architecture with its SVG (sanitized by the reader), for the part picker. */
async function defaultReadPickView(issueKey, viewId, { client, reviewState }) {
  const projectKey = await projectKeyOf(issueKey, client);
  const reader = createModelReader({ client, cache: reviewState.cache });
  const current = await reader.readModel(projectKey);
  const def = (current?.model?.views ?? []).find((v) => v.id === viewId);
  if (!def) return null;
  const page = await reader.readViewSvg(projectKey, def);
  return { id: def.id, image: page?.svg ?? null };
}

/**
 * Resolver functions behind the issue panel. Content is read as the viewing user (`client`);
 * the only write is the handled mark in Forge storage.
 */
export function createIssuePanelResolvers({
  client = createViewerClient(),
  reviewState = createReviewState(),
  getCrRisks = defaultGetCrRisks,
  readChecklist = defaultReadChecklist,
  readPickView = defaultReadPickView,
  llm,
  reasonerEnabled = false,
  now = () => Date.now(),
} = {}) {
  return {
    // @doppel:req R43 -- run or read the analysis as the viewing user; the panel JSON carries the overlay data URI in view.image
    async getPanel(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      try {
        const panel = await getCrRisks(issueKey, { client, reviewState, llm, reasonerEnabled, now });
        // @doppel:req R43 -- what came after this person's last visit is fresh: a dot in the timeline and on the rows
        const viewer = req?.context?.accountId;
        if (viewer && Array.isArray(panel?.timeline) && typeof reviewState.getSeen === 'function') {
          const seen = await reviewState.getSeen(issueKey, viewer);
          for (const e of panel.timeline) e.fresh = seen != null && e.at > seen;
          for (const r of panel.rows ?? []) if (r.change) r.change.fresh = seen != null && r.change.at > seen;
          panel.freshCount = panel.timeline.filter((e) => e.fresh).length;
          await reviewState.setSeen(issueKey, viewer, now());
        }
        return { ok: true, issueKey, panel };
      } catch (e) {
        return fail(e?.message ?? 'The panel could not be loaded.');
      }
    },

    // @doppel:req R43,R44 -- store who marked the risk handled, when, the note and the evidence
    // A panel row merges the risks of one rule, so `riskIds` marks them all with one note; `riskId` marks one.
    async markHandled(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const { riskId, riskIds, note = '', evidence = null, question = null, skipped = false } = req?.payload ?? {};
      const ids = Array.isArray(riskIds) ? riskIds : [riskId];
      if (ids.length === 0 || ids.some((id) => typeof id !== 'string' || !id)) return fail('A risk id is required.');
      if (typeof note !== 'string' || note.length > MAX_NOTE) return fail(`The note must be text of up to ${MAX_NOTE} characters.`);
      if (evidence !== null && typeof evidence !== 'string' && (typeof evidence !== 'object' || Array.isArray(evidence))) {
        return fail('The evidence must be text or an object.');
      }
      if (question !== null && (typeof question !== 'string' || question.length > MAX_QUESTION)) return fail(`The question must be text of up to ${MAX_QUESTION} characters.`);
      try {
        const analysis = await reviewState.getAnalysis(issueKey);
        // @doppel:req R44 -- the mark is for the stage the issue is in now, with the question as it was asked
        const moved = typeof reviewState.getStage === 'function' ? await reviewState.getStage(issueKey) : null;
        const stage = STAGES.includes(moved?.stage) ? moved.stage : (analysis?.stage ?? 'build');
        const known = new Set((analysis?.risks ?? []).map((r) => r.id));
        if (ids.some((id) => !known.has(id))) return fail('This risk is not in the analysis of the change request.');
        const at = now();
        let mark = null;
        for (const id of new Set(ids)) mark = await reviewState.markHandled(issueKey, id, { by, at, note: note.trim(), evidence, stage, question, skipped: skipped === true });
        // @doppel:req R43 -- the answer goes into the timeline, with the question as it was asked
        if (typeof reviewState.getTimeline === 'function') {
          const title = question ? plainText(question) : '';
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), answerEvent({ at, by, title, note: note.trim(), stage, skipped: skipped === true })));
        }
        return { ok: true, issueKey, riskId: ids[0], riskIds: [...new Set(ids)], mark };
      } catch (e) {
        return fail(e?.message ?? 'The mark could not be saved.');
      }
    },

    // @doppel:req R43 -- Start verifying and Back to design and code: the one control that moves the stage of the
    // ticket, for everyone who opens it. Opening a tab only looks; it moves nothing.
    async setStage(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const stage = req?.payload?.stage;
      if (!STAGES.includes(stage)) return fail('The stage must be "build" or "verify".');
      try {
        const analysis = await reviewState.getAnalysis(issueKey);
        if (!analysis) return fail('This change request has no analysis yet.');
        const was = (await reviewState.getStage(issueKey))?.stage ?? analysis.stage ?? 'build';
        if (was === stage) return { ok: true, issueKey, stage, unchanged: true };
        const move = { stage, by, at: now(), reason: 'button' };
        await reviewState.setStage(issueKey, move);
        return { ok: true, issueKey, stage, move };
      } catch (e) {
        return fail(e?.message ?? 'The stage could not be changed.');
      }
    },

    // @doppel:req R53 -- the part picker opens one view at a time: its diagram is read only when it is opened
    async getPickView(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const viewId = req?.payload?.viewId;
      if (typeof viewId !== 'string' || !viewId || viewId.length > 200) return fail('A view id is required.');
      try {
        const view = await readPickView(issueKey, viewId, { client, reviewState });
        if (!view) return fail('This view is not in the published architecture.');
        return { ok: true, issueKey, view };
      } catch (e) {
        return fail(e?.message ?? 'The diagram could not be read.');
      }
    },

    // @doppel:req R43,R44,R53 -- store the blocks, change kinds and description the user picked, with who and when
    async saveConfirmed(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const { blocks = [], changeKinds = [], description = '' } = req?.payload ?? {};
      if (!Array.isArray(blocks) || blocks.some((b) => typeof b !== 'string')) return fail('The blocks must be a list of block ids.');
      if (!Array.isArray(changeKinds) || changeKinds.some((k) => !CHANGE_KINDS.includes(k))) {
        return fail(`The kinds of change must be from: ${CHANGE_KINDS.join(', ')}.`);
      }
      if (typeof description !== 'string' || description.length > MAX_DESCRIPTION) {
        return fail(`The description must be text of up to ${MAX_DESCRIPTION} characters.`);
      }
      try {
        const known = new Set(await readChecklist(issueKey, { client, reviewState }));
        if (blocks.some((b) => !known.has(b))) return fail('A block is not in the published architecture.');
        const confirmed = {
          blocks: [...new Set(blocks)],
          changeKinds: [...new Set(changeKinds)],
          description: description.trim(),
          by,
          at: now(),
        };
        await reviewState.setConfirmed(issueKey, confirmed);
        return { ok: true, issueKey, confirmed };
      } catch (e) {
        return fail(e?.message ?? 'The choice could not be saved.');
      }
    },
  };
}

// @doppel:end block=issue-panel
