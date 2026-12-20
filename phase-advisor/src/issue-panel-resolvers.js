import { aiTextOf, getCrRisks as defaultGetCrRisks, readChangeRequest, textHashOf } from './context.js';
import { createModelReader } from './model-reader.js';
import { createReviewState } from './review-state.js';
import { answerEvent, noteEvent, withEvent } from './timeline.js';
import { createKnowledgeStore } from './knowledge.js';
import { draftLesson as defaultDraftLesson, LESSON_LABEL, LESSONS_LEARNT_LABEL, lessonPageBody, lessonTitle, nextWhyQuestion as defaultNextWhy, validateLesson } from './lessons.js';
import { plainText } from './marks.js';
import { ago, DEFAULT_REFRESH_MINUTES, withLookupCache } from './lookup-cache.js';
import { createSettingsStore } from './settings.js';
import { needsConsent } from './example-loader.js';
import { addComment as withComment, MAX_COMMENT, setVerdict, VERDICTS, withTalk } from './talk.js';

// @doppel:begin block=issue-panel req=R35,R43,R44,R53 design=codegeist-phase-advisor/evidence/analysis

const ISSUE_KEY = /^[A-Z][A-Z0-9_]+-\d+$/;
const MAX_NOTE = 2000;
const MAX_QUESTION = 1000;

const MAX_DESCRIPTION = 2000;
const CHANGE_KINDS = ['behaviour', 'data', 'interface', 'UI'];
const STAGES = ['build', 'verify'];
const NEW_PART_CHOICES = ['yes', 'no', 'clear'];
const MAX_FIVE_WHY = 8000;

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

/**
 * Confluence as the app, for the lesson page: from a Jira issue Forge holds no user token for Confluence writes,
 * so a write as the person asks for consent again and again. `@forge/api` is loaded on first use.
 */
export function createAppWriter() {
  return {
    confluence: async (path, init) => {
      const { default: api, assumeTrustedRoute } = await import('@forge/api');
      return api.asApp().requestConfluence(assumeTrustedRoute(path), init);
    },
  };
}

/** Whether the person can see the space `key`: one Confluence search as them. */
export async function canSeeSpace(viewer, key) {
  const r = await viewer.confluence(`/wiki/rest/api/search?cql=${encodeURIComponent(`type = space and space = "${key}"`)}&limit=1`, { headers: { Accept: 'application/json' } });
  if (!r?.ok) return false;
  return (await r.json())?.results?.length > 0;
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

/** The published model of the issue's project, read as the viewing user: { projectKey, current } (current may be null). */
async function defaultReadModel(issueKey, { client, reviewState }) {
  const projectKey = await projectKeyOf(issueKey, client);
  const current = await createModelReader({ client, cache: reviewState.cache }).readModel(projectKey);
  return { projectKey, current };
}

const readBody = async (r, what) => {
  if (!r?.ok) {
    let detail = '';
    try { const j = await r.json(); detail = j?.errors?.[0]?.title ?? j?.message ?? ''; } catch { detail = ''; }
    const status = Number.isInteger(r?.status) ? r.status : 0;
    const why = status === 403 ? 'you may not add pages there: Phase Advisor needs to be allowed to add pages in that space (space settings, Permissions, Apps)' : status === 401 ? 'Phase Advisor is not allowed to write pages on this site' : `status ${status}`;
    const e = new Error(`The lesson could not be ${what}: ${why}${detail ? ` (${detail})` : ''}.`);
    e.status = status;
    throw e;
  }
  return r.json();
};

/**
 * Writes a lesson page as the app (`client`): in the first lesson space of the project settings, which the person must be
 * able to see (`canSee`), else in the space of the architecture page, which the person just read. A title taken in that
 * space gets the ticket key added. Then the two labels. -> { id, title, link }
 */
async function defaultWriteLessonPage({ lesson, body, projectKey, current, knowledge }, { client, canSee = null }) {
  const json = { Accept: 'application/json', 'Content-Type': 'application/json' };
  let spaceId = null;
  const key = knowledge?.lessons?.spaces?.[0];
  if (key && canSee && !(await canSee(key))) throw new Error(`You cannot see the lesson space ${key}, so the lesson is not saved there. Pick another space under Settings, Knowledge.`);
  if (key) {
    const r = await client.confluence(`/wiki/api/v2/spaces?keys=${encodeURIComponent(key)}`, { headers: { Accept: 'application/json' } });
    spaceId = (await readBody(r, 'saved'))?.results?.[0]?.id ?? null;
  }
  if (!spaceId && current?.pageId) {
    const r = await client.confluence(`/wiki/api/v2/pages/${encodeURIComponent(current.pageId)}`, { headers: { Accept: 'application/json' } });
    spaceId = (await readBody(r, 'saved'))?.spaceId ?? null;
  }
  if (!spaceId) throw new Error(`No Confluence space for lessons of ${projectKey}. Set one on the Phase Advisor project settings page.`);
  const create = (title) => client.confluence('/wiki/api/v2/pages', {
    method: 'POST', headers: json,
    body: JSON.stringify({ spaceId: String(spaceId), status: 'current', title, body: { representation: 'storage', value: body } }),
  });
  let title = lessonTitle(lesson);
  let r = await create(title);
  // a page title is unique per space
  if (!r?.ok && (r?.status === 400 || r?.status === 409) && lesson.source) {
    title = `${title} (${lesson.source})`;
    r = await create(title);
  }
  const page = await readBody(r, 'saved');
  const labels = await client.confluence(`/wiki/rest/api/content/${encodeURIComponent(page.id)}/label`, {
    method: 'POST', headers: json,
    body: JSON.stringify([{ prefix: 'global', name: LESSONS_LEARNT_LABEL }, { prefix: 'global', name: LESSON_LABEL }]),
  });
  const webui = page?._links?.webui;
  return {
    id: String(page.id), title,
    link: webui ? `/wiki${webui}` : `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(String(page.id))}`,
    labelled: !!labels?.ok,
  };
}

/**
 * Resolver functions behind the issue panel. Content is read as the viewing user (`client`);
 * the writes are the handled marks, comments and "relevant here?" answers, in Forge storage.
 */
export function createIssuePanelResolvers({
  client = createViewerClient(),
  reviewState = createReviewState(),
  getCrRisks = defaultGetCrRisks,
  readChecklist = defaultReadChecklist,
  readPickView = defaultReadPickView,
  readModel = defaultReadModel,
  writeLessonPage = defaultWriteLessonPage,
  // the lesson page is written as the app (see createAppWriter); null: made on first use
  writer = null,
  draftLesson = defaultDraftLesson,
  nextWhy = defaultNextWhy,
  knowledgeStore = createKnowledgeStore(),
  settingsStore = createSettingsStore(),
  llm,
  reasonerEnabled = false,
  now = () => Date.now(),
} = {}) {
  // The Confluence lookups are held for the time the project chose (the issue key starts with the project key).
  // `refresh` asks Confluence anyway; the new answers are kept.
  async function panelClient(issueKey, req, refresh = false) {
    let minutes = DEFAULT_REFRESH_MINUTES;
    try { minutes = (await settingsStore.getProjectSettings(issueKey.split('-')[0])).refreshMinutes; } catch { /* the default applies */ }
    const held = withLookupCache(client, {
      store: reviewState.lookups, scope: req?.context?.accountId ?? '', ttlMs: minutes * 60000, refresh, now,
    });
    return { held, minutes };
  }
  return {
    // @doppel:req R43 -- run or read the analysis as the viewing user; the panel JSON carries the overlay data URI in view.image
    async getPanel(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      try {
        const { held, minutes } = await panelClient(issueKey, req, req?.payload?.refresh === true);
        let panel = await getCrRisks(issueKey, { client: held, reviewState, llm, reasonerEnabled, now });
        // what this open took from the held lookups: the line "read 12 minutes ago · Refresh now"
        const used = held.lookupInfo();
        // always there, so Refresh stays: right after a fresh read the age is null ("read just now")
        if (panel && typeof panel === 'object') panel.lookups = { readAgo: used.cachedAt !== null ? ago(now() - used.cachedAt) : null, everyMinutes: minutes };
        // @doppel:req R43 -- what came after this person's last visit is fresh: a dot in the timeline and on the rows
        const viewer = req?.context?.accountId;
        // the comments on the lessons and questions, and the viewer's own "relevant here?" answers
        if (panel && typeof panel === 'object' && typeof reviewState.getTalk === 'function') {
          panel = withTalk(panel, await reviewState.getTalk(issueKey), viewer ?? null);
        }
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

    // A comment on a lesson (`lessonId`) or on a question (`riskIds`, the risks of its row). Anyone working on the
    // change request can add one; nobody edits another person's. Saved in Forge storage with the issue.
    async addComment(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const { lessonId = null, riskIds = null, text } = req?.payload ?? {};
      if (typeof text !== 'string' || !text.trim()) return fail('Write a comment first.');
      if (text.length > MAX_COMMENT) return fail(`A comment can be up to ${MAX_COMMENT} characters.`);
      if ((lessonId == null) === (riskIds == null)) return fail('A comment is on one lesson or on one question.');
      try {
        const analysis = await reviewState.getAnalysis(issueKey);
        if (!analysis) return fail('This change request has no analysis yet.');
        const at = now();
        let target;
        if (lessonId != null) {
          const lesson = (analysis.concerns ?? []).find((c) => String(c.id) === String(lessonId));
          if (!lesson) return fail('This lesson is not shown for the change request.');
          target = { on: 'lesson', lessonId: String(lessonId), title: lesson.title ?? '' };
        } else {
          const ids = Array.isArray(riskIds) ? riskIds : [];
          const known = new Set((analysis.risks ?? []).map((r) => r.id));
          if (!ids.length || ids.some((id) => typeof id !== 'string' || !known.has(id))) return fail('This question is not in the analysis of the change request.');
          const moved = typeof reviewState.getStage === 'function' ? await reviewState.getStage(issueKey) : null;
          const stage = STAGES.includes(moved?.stage) ? moved.stage : (analysis.stage ?? 'build');
          const title = typeof req.payload.question === 'string' ? plainText(req.payload.question).slice(0, MAX_QUESTION) : '';
          target = { on: 'risk', riskIds: ids, stage, title };
        }
        const { talk, comment } = withComment(await reviewState.getTalk(issueKey), { ...target, by, at, text });
        await reviewState.saveTalk(issueKey, talk);
        if (typeof reviewState.getTimeline === 'function') {
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), noteEvent({ at, by, cause: 'remark', on: target.on, title: target.title, text: comment.text.slice(0, 200) })));
        }
        return { ok: true, issueKey, comment };
      } catch (e) {
        return fail(e?.message ?? 'The comment could not be saved.');
      }
    },

    // "Relevant to <CR>?" on a lesson: one answer per person, `choice` 'relevant', 'not', or null to take it back
    async setRelevance(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const { lessonId, choice = null } = req?.payload ?? {};
      if (choice !== null && !VERDICTS.includes(choice)) return fail('The answer must be "relevant", "not" or empty.');
      try {
        const analysis = await reviewState.getAnalysis(issueKey);
        const lesson = (analysis?.concerns ?? []).find((c) => String(c.id) === String(lessonId));
        if (!lesson) return fail('This lesson is not shown for the change request.');
        const at = now();
        await reviewState.saveTalk(issueKey, setVerdict(await reviewState.getTalk(issueKey), { lessonId, by, at, v: choice }));
        if (typeof reviewState.getTimeline === 'function') {
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), noteEvent({ at, by, cause: 'relevance', choice: choice ?? 'clear', title: lesson.title ?? '' })));
        }
        return { ok: true, issueKey, lessonId: String(lessonId), choice };
      } catch (e) {
        return fail(e?.message ?? 'The answer could not be saved.');
      }
    },

    // Reopen a handled question in the stage the issue is in now; its comments and the earlier answer stay
    async reopen(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const ids = Array.isArray(req?.payload?.riskIds) ? req.payload.riskIds : [];
      try {
        const analysis = await reviewState.getAnalysis(issueKey);
        const known = new Set((analysis?.risks ?? []).map((r) => r.id));
        if (!ids.length || ids.some((id) => typeof id !== 'string' || !known.has(id))) return fail('This question is not in the analysis of the change request.');
        const moved = typeof reviewState.getStage === 'function' ? await reviewState.getStage(issueKey) : null;
        const stage = STAGES.includes(moved?.stage) ? moved.stage : (analysis.stage ?? 'build');
        for (const id of new Set(ids)) {
          await reviewState.clearHandled(issueKey, id, stage);
          // a mark kept before stages were apart counts as the design-and-code answer, so it goes too
          if (stage === 'build') await reviewState.clearHandled(issueKey, id);
        }
        const at = now();
        if (typeof reviewState.getTimeline === 'function') {
          const title = typeof req.payload.question === 'string' ? plainText(req.payload.question).slice(0, MAX_QUESTION) : '';
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), noteEvent({ at, by, cause: 'reopen', title, stage })));
        }
        return { ok: true, issueKey, riskIds: [...new Set(ids)], stage };
      } catch (e) {
        return fail(e?.message ?? 'The question could not be reopened.');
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

    // docs/ai-strategy.html section 5 -- the person's answer to "this may need a new part": yes, no, or clear.
    // The answer is kept with the CR text it was about: a "no" stays hidden until that text changes.
    async decideNewPart(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      const { choice, name } = req?.payload ?? {};
      if (!NEW_PART_CHOICES.includes(choice)) return fail('The answer must be yes, no or clear.');
      if (choice !== 'clear' && (typeof name !== 'string' || !name.trim() || name.length > 80)) return fail('The name of the new part is required.');
      try {
        const cr = await readChangeRequest(issueKey, { client });
        const textHash = textHashOf(aiTextOf(cr));
        const was = await reviewState.getNewPart(issueKey);
        const at = now();
        const stored = choice === 'clear' ? null : { state: choice === 'yes' ? 'confirmed' : 'rejected', name: name.trim(), textHash, by, at };
        await reviewState.setNewPart(issueKey, stored);
        if (typeof reviewState.getTimeline === 'function') {
          const shown = choice === 'clear' ? (was?.name ?? 'new part') : name.trim();
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), noteEvent({ at, by, cause: 'newpart', choice, name: shown })));
        }
        return { ok: true, issueKey, newPart: stored };
      } catch (e) {
        return fail(e?.message ?? 'The answer could not be saved.');
      }
    },

    // docs/ai-strategy.html section 8 -- helper E: the lesson form filled from a pasted 5-why; the person checks it all
    async draftLesson(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const text = req?.payload?.text;
      if (typeof text !== 'string' || !text.trim()) return fail('Paste the 5-why first.');
      if (text.length > MAX_FIVE_WHY) return fail(`The 5-why must be at most ${MAX_FIVE_WHY} characters.`);
      try {
        const { current } = await readModel(issueKey, { client, reviewState });
        const draft = await draftLesson({ text, model: current?.model ?? null }, { llm });
        if (!draft) return fail('The AI could not read the 5-why. Answer the questions instead.');
        return { ok: true, issueKey, draft: { ...draft, source: issueKey } };
      } catch (e) {
        return fail(e?.message ?? 'The 5-why could not be read.');
      }
    },

    // docs/ai-strategy.html section 8 -- "Ask me": the AI asks the next why from the problem and the whys so far
    async nextWhy(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const { happened = '', whys = [] } = req?.payload ?? {};
      if (typeof happened !== 'string' || happened.length > 1000) return fail('What went wrong must be text of up to 1000 characters.');
      if (!Array.isArray(whys) || whys.length > 5 || whys.some((w) => typeof w !== 'string' || w.length > 500)) return fail('The whys must be up to 5 texts.');
      if (!happened.trim() && !whys.some((w) => w.trim())) return fail('Write what went wrong first.');
      try {
        const question = await nextWhy({ happened, whys }, { llm });
        if (!question) return fail('The AI could not suggest a question. Ask: why did that happen?');
        return { ok: true, issueKey, question };
      } catch (e) {
        return fail(e?.message ?? 'The AI could not suggest a question.');
      }
    },

    // docs/ai-strategy.html section 8 -- save a lesson as a Confluence page, written as the app after a check as the person, then a
    // Timeline line on the ticket. This and the Forge storage marks are the only writes of the panel.
    async saveLesson(req) {
      const issueKey = issueKeyOf(req);
      if (!issueKey) return fail('No valid Jira issue in this context.');
      const by = req?.context?.accountId;
      if (typeof by !== 'string' || !by) return fail('The viewing user is unknown.');
      try {
        const { projectKey, current } = await readModel(issueKey, { client, reviewState });
        if (!current?.model) return fail('No architecture is published for this project, so the lesson has no parts to point to.');
        const checked = validateLesson({ ...(req?.payload?.lesson ?? {}), source: req?.payload?.lesson?.source ?? issueKey }, { model: current.model });
        if (checked.error) return fail(checked.error);
        const at = now();
        const knowledge = await knowledgeStore.getKnowledge(projectKey).catch(() => null);
        const page = await writeLessonPage({ lesson: checked.lesson, body: lessonPageBody(checked.lesson, { by, at }), projectKey, current, knowledge },
          { client: writer ?? createAppWriter(), canSee: (key) => canSeeSpace(client, key) });
        if (typeof reviewState.getTimeline === 'function') {
          await reviewState.saveTimeline(issueKey, withEvent(await reviewState.getTimeline(issueKey), noteEvent({ at, by, cause: 'lesson', title: checked.lesson.title, page: page.id })));
        }
        return { ok: true, issueKey, page, lesson: checked.lesson };
      } catch (e) {
        // Forge asks the person to allow access only when this error leaves the resolver
        if (needsConsent(e)) throw e;
        return fail(e?.message ?? 'The lesson could not be saved.');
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
