import { LIFECYCLE_PHASES, STYLE_PROFILES } from './lifecycle.js';
import { createSettingsStore, validatePackSettings } from './settings.js';
import { CORE_PACKS } from './rule-engine.js';
import { createProfileStore } from './profile-store.js';
import { getSetupView as buildSetupView } from './profile.js';
import { checkSources, createKnowledgeStore, listSpaces, validateKnowledge } from './knowledge.js';
import { createModelReader } from './model-reader.js';
import { createViewerClient } from './issue-panel-resolvers.js';
import { createReviewState } from './review-state.js';
import { REFRESH_CHOICES } from './refresh-choices.js';
import { exampleCrs, exampleTitle, loadExample, needsConsent } from './example-loader.js';

// @doppel:begin block=settings-page req=R15,R23,R25,R51 design=codegeist-phase-advisor/evidence

const SPECIALIST_IDS = [
  'safety-compliance',
  'requirements-traceability',
  'quality-testing',
  'delivery-readiness',
  'dependencies-integration',
];
const STRICTNESS = ['soft', 'moderate', 'strict'];
const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]{1,19}$/;

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const fail = (error) => ({ ok: false, error });

// The project comes from the Forge context (trusted); the payload is only a fallback for tests.
function projectKeyOf(req) {
  const k = req?.context?.extension?.project?.key ?? req?.payload?.projectKey;
  return typeof k === 'string' && PROJECT_KEY.test(k.trim()) ? k.trim() : null;
}

// @doppel:req R15,R25 -- validate a settings change; unknown fields are dropped, bad values are refused
export function validateSettingsInput(input) {
  if (!isObj(input)) return { error: 'Settings must be an object.' };
  const out = {};
  for (const f of ['enabled', 'postGeneric']) {
    if (input[f] === undefined) continue;
    if (typeof input[f] !== 'boolean') return { error: `${f} must be true or false.` };
    out[f] = input[f];
  }
  if (input.mode !== undefined) {
    if (input.mode !== 'post' && input.mode !== 'dry-run') return { error: 'mode must be post or dry-run.' };
    out.mode = input.mode;
  }
  if (input.evidenceScope !== undefined) {
    if (input.evidenceScope !== 'project' && input.evidenceScope !== 'site') return { error: 'evidenceScope must be project or site.' };
    out.evidenceScope = input.evidenceScope;
  }
  if (input.cooldownMinutes !== undefined) {
    const v = input.cooldownMinutes;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) return { error: 'cooldownMinutes must be a number of 0 or more.' };
    out.cooldownMinutes = v;
  }
  if (input.maxPostsPerHour !== undefined) {
    const v = input.maxPostsPerHour;
    if (!Number.isInteger(v) || v < 0) return { error: 'maxPostsPerHour must be a whole number of 0 or more.' };
    out.maxPostsPerHour = v;
  }
  if (input.refreshMinutes !== undefined) {
    if (!REFRESH_CHOICES.includes(input.refreshMinutes)) return { error: `refreshMinutes must be one of: ${REFRESH_CHOICES.join(', ')}.` };
    out.refreshMinutes = input.refreshMinutes;
  }
  if (input.agingThresholds !== undefined) {
    if (!isObj(input.agingThresholds)) return { error: 'agingThresholds must map a column id to hours.' };
    const t = {};
    for (const [col, h] of Object.entries(input.agingThresholds)) {
      if (!col.trim()) return { error: 'agingThresholds needs a column id.' };
      if (typeof h !== 'number' || !Number.isFinite(h) || h <= 0) return { error: `Aging threshold for ${col} must be more than 0 hours.` };
      t[col] = h;
    }
    out.agingThresholds = t;
  }
  return { value: out };
}

const validPhaseRecord = (r) =>
  isObj(r) && Object.entries(r).every(([k, v]) => k.trim().length > 0 && LIFECYCLE_PHASES.includes(v));

// @doppel:req R23 -- validate the setup the admin saved (style, phase map, specialists, strictness)
export function validateSetupInput(input) {
  if (!isObj(input)) return { error: 'Setup must be an object.' };
  if (typeof input.style !== 'string' || !Object.hasOwn(STYLE_PROFILES, input.style)) return { error: 'Pick a known management style.' };
  const pm = input.phaseMap;
  if (!isObj(pm) || !validPhaseRecord(pm.statuses ?? {}) || !validPhaseRecord(pm.issueTypes ?? {})) {
    return { error: 'The phase mapping must map names to lifecycle phases.' };
  }
  if (!isObj(input.specialists)) return { error: 'Specialists must be on or off per specialist.' };
  const specialists = {};
  for (const [id, on] of Object.entries(input.specialists)) {
    if (!SPECIALIST_IDS.includes(id)) return { error: `Unknown specialist ${id}.` };
    if (typeof on !== 'boolean') return { error: `Specialist ${id} must be on or off.` };
    specialists[id] = on;
  }
  if (!STRICTNESS.includes(input.strictness)) return { error: 'Strictness must be soft, moderate or strict.' };
  return {
    value: {
      style: input.style,
      phaseMap: { statuses: { ...(pm.statuses ?? {}) }, issueTypes: { ...(pm.issueTypes ?? {}) } },
      specialists,
      strictness: input.strictness,
    },
  };
}

/**
 * Resolver functions behind the project settings page. They read and write Forge storage only
 * and read Jira (through `client`) for the style scan; nothing here writes to Jira.
 */
export function createSettingsResolvers({
  settingsStore = createSettingsStore(),
  profileStore = createProfileStore(),
  getSetupView = buildSetupView,
  client,
  kvs,
  now = () => Date.now(),
  knowledgeStore = createKnowledgeStore({ kvs }),
  // the knowledge check reads as the person on the page, so it shows what they can see
  viewerClient = null,
  readModel = null,
} = {}) {
  const viewer = () => viewerClient ?? createViewerClient();
  const modelOf = (projectKey) => (readModel
    ? readModel(projectKey)
    : createModelReader({ client: viewer(), cache: createReviewState({ kvs }).cache }).readModel(projectKey));
  return {
    // @doppel:req R43 -- the expert's knowledge settings and the spaces the person can pick from
    async getKnowledge(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      let spaces = [];
      let spacesError = null;
      try { spaces = await listSpaces(viewer()); } catch (e) { spacesError = e?.message ?? 'The spaces could not be listed.'; }
      return { ok: true, projectKey, knowledge: await knowledgeStore.getKnowledge(projectKey), spaces, spacesError };
    },

    // @doppel:req R43 -- save the expert's sources: lesson spaces and labels, knowledge spaces, the repository
    async saveKnowledge(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const v = validateKnowledge(req?.payload?.knowledge);
      if (v.error) return fail(v.error);
      try {
        return { ok: true, projectKey, knowledge: await knowledgeStore.saveKnowledge(projectKey, v.value) };
      } catch (e) {
        return fail(e?.message ?? 'The knowledge settings could not be saved.');
      }
    },

    // @doppel:req R43,R51 -- the example: whether the project has an architecture, and whether it is the example
    async getExample(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      let current = null;
      let readError = null;
      try { current = await modelOf(projectKey); } catch (e) { if (needsConsent(e)) throw e; readError = e?.message ?? 'The architecture could not be read.'; }
      const link = current?.pageId ? `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(current.pageId)}` : null;
      return {
        ok: true, projectKey,
        architecture: current ? { title: current.title, link, example: current.title === exampleTitle(projectKey) } : null,
        readError, crs: exampleCrs(),
      };
    },

    // @doppel:req R43,R51 -- load the example into the space the person picked, as that person
    async loadExample(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      // Confluence writes as the app: from a Jira page Forge holds no user token for them; the person must see the space
      const canSee = async (key) => (await viewer().confluence(`/wiki/rest/api/search?cql=${encodeURIComponent(`type = space and space = "${key}"`)}&limit=1`, { headers: { Accept: 'application/json' } }).then((x) => (x?.ok ? x.json() : null)))?.results?.length > 0;
      const r = await loadExample({ projectKey, spaceKey: req?.payload?.spaceKey }, { client: client ?? viewer(), canSee, readModel: modelOf, knowledgeStore });
      return r.ok ? { ...r, projectKey, crs: exampleCrs() } : r;
    },

    // @doppel:req R43,R45 -- what the expert is connected to now, read-only
    async checkKnowledge(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const knowledge = await knowledgeStore.getKnowledge(projectKey);
      return { ok: true, sources: await checkSources(projectKey, { client: viewer(), readModel: modelOf, knowledge }) };
    },

    // @doppel:req R15,R25 -- current settings for the project (defaults when none are stored)
    async getSettings(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      return { ok: true, projectKey, settings: await settingsStore.getProjectSettings(projectKey) };
    },

    // @doppel:req R15,R25 -- save switch, mode, postGeneric, scope, caps and aging thresholds
    async saveSettings(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const v = validateSettingsInput(req?.payload?.settings);
      if (v.error) return fail(v.error);
      try {
        const current = await settingsStore.getProjectSettings(projectKey);
        const settings = await settingsStore.saveProjectSettings(projectKey, { ...current, ...v.value });
        return { ok: true, projectKey, settings };
      } catch (e) {
        return fail(e?.message ?? 'Settings could not be saved.');
      }
    },

    // @doppel:req R51 -- the project's packs: core packs always on, security and custom packs as stored
    async getPackSettings(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const packs = await settingsStore.getPackSettings(projectKey);
      return { ok: true, projectKey, corePacks: CORE_PACKS, packs };
    },

    // @doppel:req R51 -- save the security switch and custom packs; an invalid custom pack is rejected with its first invalid field
    async savePackSettings(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const input = req?.payload?.packs;
      if (!isObj(input)) return fail('Pack settings must be an object.');
      const err = validatePackSettings({ security: input.security, custom: input.custom });
      if (err) return fail(err);
      try {
        const packs = await settingsStore.savePackSettings(projectKey, { security: input.security, custom: input.custom });
        return { ok: true, projectKey, corePacks: CORE_PACKS, packs };
      } catch (e) {
        return fail(e?.message ?? 'Pack settings could not be saved.');
      }
    },

    // @doppel:req R23 -- the detected style, confidence, signals and pre-filled mapping from ProfileBuilder
    async getSetupView(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      try {
        const view = await getSetupView(projectKey, {
          client,
          store: profileStore,
          kvs,
          refresh: req?.payload?.refresh === true,
          now: now(),
        });
        if (view?.error) return fail(view.error);
        return { ok: true, projectKey, view };
      } catch (e) {
        return fail(e?.message ?? 'The detected style could not be read.');
      }
    },

    // @doppel:req R23 -- save the setup as an admin override; it wins over the scan (R23.6)
    async saveSetup(req) {
      const projectKey = projectKeyOf(req);
      if (!projectKey) return fail('No valid Jira project in this context.');
      const v = validateSetupInput(req?.payload?.setup);
      if (v.error) return fail(v.error);
      const warnings = [];
      if (v.value.style === 'v-model-regulated' && v.value.specialists['safety-compliance'] === false) {
        warnings.push('Safety is turned off in a V-model project.');
      }
      try {
        const setup = await profileStore.saveSetupState(projectKey, { ...v.value, completed: true, completedAt: now() });
        return { ok: true, projectKey, setup, warnings };
      } catch (e) {
        return fail(e?.message ?? 'The setup could not be saved.');
      }
    },
  };
}

// @doppel:end block=settings-page
