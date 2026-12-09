// @doppel:begin block=settings-store req=R15,R16,R25 design=codegeist-phase-advisor/auto-advice

export const SITE_SETTINGS_KEY = 'site-settings';
export const settingsKey = (projectKey) => `project-settings:${projectKey}`;

export const DEFAULT_PROJECT_SETTINGS = Object.freeze({
  enabled: true,
  mode: 'post',
  postGeneric: false,
  evidenceScope: 'project',
  cooldownMinutes: 30,
  maxPostsPerHour: 20,
  agingThresholds: Object.freeze({}),
});

export const DEFAULT_SITE_SETTINGS = Object.freeze({
  autoAdviceEnabled: true,
  maxPostsPerDay: 100,
  scanBatchLimit: 25,
});

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const posNum = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const posInt = (v) => Number.isInteger(v) && v >= 0;

let defaultClient = null;
// Lazy so tests (and code that injects a client) never load @forge/kvs.
async function forgeKvs() {
  if (!defaultClient) defaultClient = (await import('@forge/kvs')).kvs;
  return defaultClient;
}

// @doppel:req R15,R25 -- strict validation; a malformed stored value is ignored and the defaults apply
export function isValidProjectSettings(s) {
  if (!isObj(s)) return false;
  if (typeof s.enabled !== 'boolean' || typeof s.postGeneric !== 'boolean') return false;
  if (s.mode !== 'post' && s.mode !== 'dry-run') return false;
  if (s.evidenceScope !== 'project' && s.evidenceScope !== 'site') return false;
  if (!posNum(s.cooldownMinutes) || !posInt(s.maxPostsPerHour)) return false;
  if (!isObj(s.agingThresholds)) return false;
  return Object.values(s.agingThresholds).every((h) => typeof h === 'number' && Number.isFinite(h) && h > 0);
}

export function isValidSiteSettings(s) {
  return isObj(s) && typeof s.autoAdviceEnabled === 'boolean' && posInt(s.maxPostsPerDay) && Number.isInteger(s.scanBatchLimit) && s.scanBatchLimit > 0;
}

// @doppel:req R15,R16,R25 -- fill missing fields from the defaults; an invalid result falls back to the defaults
export function withDefaults(partial) {
  const merged = { ...DEFAULT_PROJECT_SETTINGS, ...(isObj(partial) ? partial : {}) };
  merged.agingThresholds = isObj(merged.agingThresholds) ? { ...merged.agingThresholds } : {};
  return isValidProjectSettings(merged)
    ? merged
    : { ...DEFAULT_PROJECT_SETTINGS, agingThresholds: {} };
}

export function createSettingsStore({ kvs } = {}) {
  const client = async () => kvs ?? forgeKvs();

  async function read(key) {
    try {
      return await (await client()).get(key);
    } catch {
      return undefined;
    }
  }

  return {
    // @doppel:req R15,R16 -- per-project settings; absent or malformed means the defaults
    async getProjectSettings(projectKey) {
      const raw = await read(settingsKey(projectKey));
      if (raw === undefined || raw === null) return withDefaults(null);
      const merged = { ...DEFAULT_PROJECT_SETTINGS, ...(isObj(raw) ? raw : {}) };
      return isValidProjectSettings(merged) ? withDefaults(merged) : withDefaults(null);
    },
    // @doppel:req R15,R25 -- written by the settings page only; refuses a malformed value
    async saveProjectSettings(projectKey, settings) {
      const full = { ...DEFAULT_PROJECT_SETTINGS, ...settings };
      if (!isValidProjectSettings(full)) throw new Error('invalid project settings');
      await (await client()).set(settingsKey(projectKey), full);
      return full;
    },
    // @doppel:req R15 -- site-wide kill switch and site caps
    async getSiteSettings() {
      const raw = await read(SITE_SETTINGS_KEY);
      const merged = { ...DEFAULT_SITE_SETTINGS, ...(isObj(raw) ? raw : {}) };
      return isValidSiteSettings(merged) ? merged : { ...DEFAULT_SITE_SETTINGS };
    },
    async saveSiteSettings(settings) {
      const full = { ...DEFAULT_SITE_SETTINGS, ...settings };
      if (!isValidSiteSettings(full)) throw new Error('invalid site settings');
      await (await client()).set(SITE_SETTINGS_KEY, full);
      return full;
    },
    // @doppel:req R15 -- the site switch is checked before the project switch
    async isAutoAdviceOn(projectKey) {
      const site = await this.getSiteSettings();
      if (!site.autoAdviceEnabled) return { on: false, reason: 'site-disabled' };
      const p = await this.getProjectSettings(projectKey);
      if (!p.enabled) return { on: false, reason: 'opted-out' };
      return { on: true, mode: p.mode, reason: null };
    },
    // @doppel:req R25 -- aging threshold in hours for a board column; undefined means no aging check
    async getAgingThreshold(projectKey, columnId) {
      const p = await this.getProjectSettings(projectKey);
      return p.agingThresholds[columnId];
    },
  };
}

// @doppel:end block=settings-store
