import { withSafeKeys } from './storage-key.js';

// @doppel:begin block=review-state req=R44,R53 design=codegeist-phase-advisor/evidence/analysis

export const MAX_VALUE_BYTES = 240 * 1024;
// A character takes at most 4 UTF-8 bytes, so chunks of this many characters stay within the limit.
const CHUNK_CHARS = MAX_VALUE_BYTES / 4;

export const analysisKey = (issue) => `analysis:${issue}`;
// @doppel:req R44 -- one handled mark per stage: an answer in design and code does not answer the verify question.
// A mark from before stages were kept apart has no stage in its key; it counts as the design-and-code answer.
export const handledKey = (issue, risk, stage = null) => `handled:${issue}:${risk}${stage ? `:${stage}` : ''}`;
export const flaggedKey = (issue, transition) => `flagged:${issue}:${transition}`;
export const transitionKey = (issue) => `transition:${issue}`;
export const modelKey = (pageId, version) => `model:${pageId}:${version}`;
export const confirmedKey = (issue) => `confirmed:${issue}`;
export const impactKey = (hash) => `impact:${hash}`;
export const lookupKey = (hash) => `lookup:${hash}`;
export const timelineKey = (issue) => `timeline:${issue}`;
export const seenKey = (issue, account) => `seen:${issue}:${account}`;
// @doppel:req R43 -- the stage a person moved the ticket to, with the button in the panel: { stage, by, at, reason }
export const stageKey = (issue) => `stage:${issue}`;
// the person's answer to the AI's "this may need a new part": { state: confirmed|rejected, name, textHash, by, at }
export const newPartKey = (issue) => `newpart:${issue}`;
// the comments on the lessons and questions of a Change_Request, and each person's "relevant here?" (src/talk.js)
export const talkKey = (issue) => `talk:${issue}`;
const metaKey = (key) => `${key}:meta`;
const chunkKey = (key, n) => `${key}:chunk:${n}`;

const present = (v) => v !== undefined && v !== null;

let defaultClient = null;
// Lazy so tests (and code that injects a client) never load @forge/kvs.
async function forgeKvs() {
  if (!defaultClient) defaultClient = (await import('@forge/kvs')).kvs;
  return defaultClient;
}

// Fills the stable fields of an analysis from the older `model` and `impacted` fields when a caller did not give them.
function storedAnalysis(analysis) {
  if (analysis === null || typeof analysis !== 'object' || Array.isArray(analysis)) return analysis;
  const a = analysis.approved ?? analysis.model?.approved ?? null;
  const approved = a && typeof a === 'object' ? { commit: a.commit ?? null, at: a.at ?? null, by: a.by ?? null } : null;
  const blocks = Array.isArray(analysis.blocks)
    ? analysis.blocks
    : Array.isArray(analysis.impacted) ? [...new Set(analysis.impacted.map((i) => i?.block).filter((b) => typeof b === 'string'))] : undefined;
  const out = { ...analysis };
  if ('approved' in analysis || analysis.model?.approved !== undefined) out.approved = approved;
  if (analysis.modelPageId === undefined && analysis.model?.pageId !== undefined) out.modelPageId = analysis.model.pageId;
  if (analysis.modelPageVersion === undefined && analysis.model?.version !== undefined) out.modelPageVersion = analysis.model.version;
  if (blocks !== undefined) out.blocks = blocks;
  return out;
}

export function createReviewState({ kvs } = {}) {
  // Risk ids and transition keys contain characters Forge keys refuse (> , |): see storage-key.js.
  const client = async () => withSafeKeys(kvs ?? (await forgeKvs()));

  // @doppel:req R44 -- a value above 240 KB is split into <key>:meta and <key>:chunk:<n>
  async function removeChunks(db, key) {
    const meta = await db.get(metaKey(key));
    if (present(meta) && Number.isInteger(meta.chunks)) {
      for (let n = 0; n < meta.chunks; n += 1) await db.delete(chunkKey(key, n));
    }
    if (present(meta)) await db.delete(metaKey(key));
  }

  async function put(key, value) {
    const db = await client();
    const json = JSON.stringify(value);
    await removeChunks(db, key);
    if (Buffer.byteLength(json, 'utf8') <= MAX_VALUE_BYTES) {
      await db.set(key, value);
      return;
    }
    const parts = [];
    for (let i = 0; i < json.length; i += CHUNK_CHARS) parts.push(json.slice(i, i + CHUNK_CHARS));
    for (let n = 0; n < parts.length; n += 1) await db.set(chunkKey(key, n), parts[n]);
    await db.set(metaKey(key), { chunks: parts.length });
    await db.delete(key);
  }

  async function get(key) {
    const db = await client();
    const meta = await db.get(metaKey(key));
    if (present(meta) && Number.isInteger(meta.chunks)) {
      let json = '';
      for (let n = 0; n < meta.chunks; n += 1) {
        const part = await db.get(chunkKey(key, n));
        if (typeof part !== 'string') return null;
        json += part;
      }
      try {
        return JSON.parse(json);
      } catch {
        return null;
      }
    }
    const raw = await db.get(key);
    return present(raw) ? raw : null;
  }

  async function remove(key) {
    const db = await client();
    await removeChunks(db, key);
    await db.delete(key);
  }

  // a stage's mark; for design and code, a mark kept before stages were apart counts too
  async function getHandled(issue, risk, stage = null) {
    const mark = await get(handledKey(issue, risk, stage));
    if (mark || stage !== 'build') return mark;
    const old = await get(handledKey(issue, risk));
    return old ? { ...old, stage: 'build' } : null;
  }

  return {
    // @doppel:req R44 -- analysis per Change_Request: model page id, version, commit, impacted blocks, risks
    // @doppel:req R44,R45 -- stored shape { modelPageId, modelPageVersion, approved { commit, at, by }, analysedAt, blocks, risks } plus the frozen SVG
    saveAnalysis: (issue, analysis) => put(analysisKey(issue), storedAnalysis(analysis)),
    getAnalysis: (issue) => get(analysisKey(issue)),

    // @doppel:req R43,R45 -- the timeline per Change_Request: { facts, rows, events } (src/timeline.js)
    saveTimeline: (issue, timeline) => put(timelineKey(issue), timeline),
    getTimeline: (issue) => get(timelineKey(issue)),
    // @doppel:req R43 -- when a person last opened the panel of a Change_Request: the timeline marks what came after
    setSeen: (issue, account, at) => put(seenKey(issue, account), { at }),
    async getSeen(issue, account) { const v = await get(seenKey(issue, account)); return Number.isFinite(v?.at) ? v.at : null; },

    // @doppel:req R53 -- the blocks and change kinds the user picked: { blocks, changeKinds, description, by, at }
    setConfirmed: (issue, confirmed) => put(confirmedKey(issue), confirmed),
    // @doppel:req R43 -- the stage of a Change_Request is moved only by a person (Start verifying, Back to design and
    // code) or by a reopen; never by the name of a status
    setStage: (issue, choice) => put(stageKey(issue), choice),
    getStage: (issue) => get(stageKey(issue)),
    getConfirmed: (issue) => get(confirmedKey(issue)),
    // the answer to the AI's new-part suggestion; null after Clear
    setNewPart: (issue, choice) => (choice ? put(newPartKey(issue), choice) : remove(newPartKey(issue))),
    getNewPart: (issue) => get(newPartKey(issue)),
    // comments and "relevant here?" answers; large threads are split into chunks like any other value
    saveTalk: (issue, talk) => put(talkKey(issue), talk),
    getTalk: (issue) => get(talkKey(issue)),

    // @doppel:req R44 -- handled mark per Change_Request, risk and stage: who, when, note, evidence, and the question
    // as it was asked (the wording of a later version may differ)
    async markHandled(issue, risk, { by, at = Date.now(), note = '', evidence = null, stage = null, question = null, skipped = false } = {}) {
      const mark = { by, at, note, evidence, ...(stage ? { stage } : {}), ...(question ? { question } : {}), ...(skipped ? { skipped: true } : {}) };
      await put(handledKey(issue, risk, stage), mark);
      return mark;
    },
    getHandled,
    clearHandled: (issue, risk, stage = null) => remove(handledKey(issue, risk, stage)),

    // @doppel:req R44 -- open-risk count = risks without a handled mark for the stage of the stored analysis
    async openRiskCount(issue) {
      const analysis = await get(analysisKey(issue));
      const risks = Array.isArray(analysis?.risks) ? analysis.risks : [];
      const stage = analysis?.stage ?? null;
      let open = 0;
      for (const risk of risks) {
        const mark = stage ? await getHandled(issue, risk.id, stage) : await get(handledKey(issue, risk.id));
        if (!present(mark)) open += 1;
      }
      return open;
    },

    // @doppel:req R44 -- flag marker per Change_Request and transition
    setFlagged: (issue, transition, marker = { at: Date.now() }) => put(flaggedKey(issue, transition), marker),
    getFlagged: (issue, transition) => get(flaggedKey(issue, transition)),

    // @doppel:req R44 -- the last transition into review per Change_Request
    setTransition: (issue, transition) => put(transitionKey(issue), transition),
    getTransition: (issue) => get(transitionKey(issue)),

    // @doppel:req R44 -- model cache by page id and version
    saveModel: (pageId, version, model) => put(modelKey(pageId, version), model),
    getModel: (pageId, version) => get(modelKey(pageId, version)),

    // @doppel:req R44 -- the cache shape model-reader expects; a miss is undefined
    cache: {
      get: async (pageId, version) => (await get(modelKey(pageId, version))) ?? undefined,
      set: (pageId, version, value) => put(modelKey(pageId, version), value),
    },

    // the held Confluence lookups (lookup-cache.js): one answer per person and request, with the time it was read
    lookups: {
      get: async (hash) => (await get(lookupKey(hash))) ?? undefined,
      set: (hash, value) => put(lookupKey(hash), value),
    },

    // @doppel:req R44 -- the cache shape impact-mapper expects: keyed by the CR content hash, a miss is undefined
    hashCache: {
      get: async (hash) => (await get(impactKey(hash))) ?? undefined,
      set: (hash, value) => put(impactKey(hash), value),
    },
  };
}

// @doppel:end block=review-state
