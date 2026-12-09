import { isValidOverride, LIFECYCLE_PHASES, STYLE_PROFILES } from './lifecycle.js';

// @doppel:begin block=profile-store req=R10,R22,R23 design=codegeist-phase-advisor/evidence

export const ADMIN_PROFILE_KEY = 'profile:admin';
export const lifecycleKey = (projectKey) => `lifecycle:${projectKey}`;
export const styleKey = (projectKey) => `style:${projectKey}`;
export const setupKey = (projectKey) => `setup:${projectKey}`;

const STRICTNESS = ['soft', 'moderate', 'strict'];
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const present = (v) => v !== undefined && v !== null;

let defaultClient = null;
// Lazy so tests (and code that injects a client) never load @forge/kvs.
async function forgeKvs() {
  if (!defaultClient) defaultClient = (await import('@forge/kvs')).kvs;
  return defaultClient;
}

function isPhaseRecord(o) {
  return isObj(o) && Object.values(o).every((p) => LIFECYCLE_PHASES.includes(p));
}

// @doppel:req R23 -- a malformed SetupState is rejected, so the setup is reported as missing
export function isValidSetupState(s) {
  if (!isObj(s)) return false;
  if (typeof s.completed !== 'boolean') return false;
  if (!(s.completedAt === null || (typeof s.completedAt === 'number' && Number.isFinite(s.completedAt)))) return false;
  if (!(s.style === null || Object.hasOwn(STYLE_PROFILES, s.style))) return false;
  if (!isObj(s.phaseMap) || !isPhaseRecord(s.phaseMap.statuses) || !isPhaseRecord(s.phaseMap.issueTypes)) return false;
  if (!isObj(s.specialists) || !Object.values(s.specialists).every((b) => typeof b === 'boolean')) return false;
  if (!STRICTNESS.includes(s.strictness)) return false;
  return true;
}

function isValidAdminProfile(p) {
  return isObj(p);
}

const found = (value) => ({ value, missing: false });
const absent = (reason) => ({ value: null, missing: true, reason });

export function createProfileStore({ kvs } = {}) {
  const client = async () => kvs ?? forgeKvs();

  async function read(key, valid) {
    let raw;
    try {
      raw = await (await client()).get(key);
    } catch (e) {
      return absent(`read failed: ${e?.message ?? e}`);
    }
    if (!present(raw)) return absent('not set');
    if (!valid(raw)) return absent('malformed');
    return found(raw);
  }

  return {
    // @doppel:req R10 -- the admin process profile
    getAdminProfile: () => read(ADMIN_PROFILE_KEY, isValidAdminProfile),
    // @doppel:req R22 -- lifecycle override per project; malformed is ignored and reported missing
    getLifecycleOverride: (projectKey) => read(lifecycleKey(projectKey), isValidOverride),
    // @doppel:req R22 -- management style override per project
    getStyleOverride: (projectKey) => read(styleKey(projectKey), (v) => typeof v === 'string' && Object.hasOwn(STYLE_PROFILES, v)),
    // @doppel:req R23 -- saved setup per project
    getSetupState: (projectKey) => read(setupKey(projectKey), isValidSetupState),
    // @doppel:req R23 -- the saved setup is an admin override; refuses a malformed one
    async saveSetupState(projectKey, state) {
      const setup = { ...state, source: 'admin' };
      if (!isValidSetupState(setup)) throw new Error('invalid setup state');
      await (await client()).set(setupKey(projectKey), setup);
      return setup;
    },
    async saveLifecycleOverride(projectKey, override) {
      if (!isValidOverride(override)) throw new Error('invalid lifecycle override');
      await (await client()).set(lifecycleKey(projectKey), override);
    },
    async saveStyleOverride(projectKey, style) {
      if (typeof style !== 'string' || !Object.hasOwn(STYLE_PROFILES, style)) throw new Error('invalid style');
      await (await client()).set(styleKey(projectKey), style);
    },
    async saveAdminProfile(profile) {
      if (!isValidAdminProfile(profile)) throw new Error('invalid admin profile');
      await (await client()).set(ADMIN_PROFILE_KEY, profile);
    },
  };
}

// @doppel:end block=profile-store
