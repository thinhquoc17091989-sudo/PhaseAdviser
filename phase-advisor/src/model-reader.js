// @doppel:begin block=model-reader req=R38,R45,R50,R53 design=codegeist-phase-advisor/evidence/analysis

/*
 * ModelReader: reads the architecture through the documented exchange format only
 * (docs/architecture-format.md). All page content is untrusted data.
 *
 * Injected dependencies, so nothing here depends on Forge or on ReviewState:
 *   client.confluence(path, init) -> fetch-like response ({ ok, status, json() }); a real client
 *                                    wraps `api.asUser().requestConfluence(...)`, so the viewing
 *                                    user's permissions apply (R38).
 *   cache  { get(pageId, version) -> value|undefined, set(pageId, version, value) }, sync or async;
 *          ReviewState supplies it. Optional: without it nothing is cached.
 *
 * readViewSvg returns only sanitized SVG (sanitizeSvg); the cache holds the sanitized text.
 * Errors carry the operation and the HTTP status, never the response body.
 */

export const ARCHITECTURE_LABEL = 'phase-advisor-architecture';

export class ModelReaderError extends Error {
  constructor(operation, status, detail) {
    super(`model-reader: ${operation} failed${status != null ? ` (status ${status})` : ''}${detail ? `: ${detail}` : ''}`);
    this.name = 'ModelReaderError';
    this.operation = operation;
    this.status = status ?? null;
  }
}

const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;
const MAX_CHILDREN = 200;

const decodeEntities = (s) => s
  .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
  .replace(/&amp;/g, '&');

/** Parses an ADF document given as an object or as the JSON string of body.atlas_doc_format.value. */
function asAdf(body) {
  if (body && typeof body === 'object' && body.type === 'doc') return body;
  if (typeof body !== 'string' || !body.trimStart().startsWith('{')) return null;
  try {
    const doc = JSON.parse(body);
    return doc && typeof doc === 'object' && doc.type === 'doc' ? doc : null;
  } catch {
    return null;
  }
}

/** All codeBlock nodes of an ADF document, in page order, as plain text. */
function adfCodeBlocks(doc) {
  const out = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== 'object' || depth > 50) return;
    if (node.type === 'codeBlock') {
      out.push((node.content ?? []).map((c) => (typeof c?.text === 'string' ? c.text : '')).join('').trim());
      return;
    }
    for (const child of Array.isArray(node.content) ? node.content : []) walk(child, depth + 1);
  };
  walk(doc, 0);
  return out;
}

/**
 * All code blocks of a page body, in page order. The body is ADF (Confluence REST API v2,
 * body-format=atlas_doc_format, as an object or its JSON string) or, as a fallback, storage format.
 */
// @doppel:req R38 -- model.json and the SVG are read from code blocks of the page body
export function extractCodeBlocks(storage) {
  const adf = asAdf(storage);
  if (adf) return adfCodeBlocks(adf);
  const out = [];
  if (typeof storage !== 'string') return out;
  const macro = /<ac:structured-macro\b[^>]*\bac:name="code"[^>]*>([\s\S]*?)<\/ac:structured-macro>/g;
  for (const m of storage.matchAll(macro)) {
    const body = /<ac:plain-text-body>([\s\S]*?)<\/ac:plain-text-body>/.exec(m[1]);
    if (!body) continue;
    const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(body[1]);
    out.push((cdata ? cdata[1] : decodeEntities(body[1])).trim());
  }
  return out;
}

// @doppel:req R38 -- model.json is the code block of the parent page that parses as a JSON object
export function extractModelJson(storage) {
  for (const block of extractCodeBlocks(storage)) {
    if (!block.startsWith('{')) continue;
    try {
      const value = JSON.parse(block);
      if (value && typeof value === 'object' && !Array.isArray(value)) return value;
    } catch { /* not the model block */ }
  }
  return null;
}

// @doppel:req R38 -- the SVG of a view is the code block of its child page that holds an svg element
export function extractSvg(storage) {
  return extractCodeBlocks(storage).find((b) => /<svg[\s>]/.test(b)) ?? null;
}

// ---- SVG sanitizer (R38.5, R38.7) -------------------------------------------------------------
const SVG_ELEMENTS = new Set([
  'svg', 'g', 'defs', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan',
  'title', 'desc', 'marker', 'clippath', 'mask', 'lineargradient', 'radialgradient', 'stop', 'symbol', 'use', 'style',
]);
// Dropped together with everything inside them.
const SVG_DROP_SUBTREE = new Set([
  'script', 'foreignobject', 'iframe', 'object', 'embed', 'image', 'animate', 'set', 'animatetransform',
  'animatemotion', 'handler', 'audio', 'video', 'canvas', 'link', 'meta', 'base',
]);
const SVG_ATTRIBUTES = new Set([
  'id', 'class', 'style', 'transform', 'd', 'x', 'y', 'x1', 'y1', 'x2', 'y2', 'cx', 'cy', 'r', 'rx', 'ry', 'dx', 'dy',
  'width', 'height', 'viewbox', 'preserveaspectratio', 'points', 'fill', 'fill-opacity', 'fill-rule', 'stroke',
  'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin',
  'stroke-miterlimit', 'opacity', 'font-family', 'font-size', 'font-weight', 'font-style', 'text-anchor',
  'dominant-baseline', 'alignment-baseline', 'letter-spacing', 'text-decoration', 'visibility', 'display',
  'marker-start', 'marker-mid', 'marker-end', 'clip-path', 'clip-rule', 'mask', 'filter', 'offset', 'stop-color',
  'stop-opacity', 'gradientunits', 'gradienttransform', 'markerwidth', 'markerheight', 'markerunits', 'refx', 'refy',
  'orient', 'clippathunits', 'maskunits', 'maskcontentunits', 'fx', 'fy', 'xmlns', 'xmlns:xlink', 'version',
  'xml:space', 'role', 'href', 'xlink:href',
  // presentation only: label halos (paint-order) and text and line rendering
  'paint-order', 'vector-effect', 'shape-rendering', 'text-rendering', 'word-spacing', 'baseline-shift',
  'textlength', 'lengthadjust',
]);
// Bumped when the sanitizer keeps more: cached SVGs of an older sanitizer are read again.
export const SANITIZER_VERSION = 2;
const LOCAL_REF = /^#[A-Za-z_][\w:.-]*$/;

const decodeAttr = (s) => s
  .replace(/&#x([0-9a-f]+);?/gi, (_, h) => safeChar(parseInt(h, 16)))
  .replace(/&#(\d+);?/g, (_, d) => safeChar(parseInt(d, 10)))
  .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&apos;/gi, "'")
  .replace(/&amp;/gi, '&');
const safeChar = (n) => (Number.isInteger(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
const escapeText = (s) => s.replace(/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-f]+);)/gi, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const escapeAttr = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** True when every url(...) in the text points to a local #id and nothing else can load a resource. */
function cssIsSafe(css) {
  if (/\\|@import|expression\s*\(|javascript:|<|-moz-binding|behavior\s*:/i.test(css)) return false;
  for (const m of css.matchAll(/url\s*\(([^)]*)\)?/gi)) {
    const ref = m[1].trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (!LOCAL_REF.test(ref)) return false;
  }
  return true;
}

function cleanAttributes(raw) {
  const out = [];
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const m of raw.matchAll(re)) {
    const name = m[1];
    const lower = name.toLowerCase();
    if (!/^[A-Za-z_][\w:.-]*$/.test(name) || lower.startsWith('on')) continue;
    if (!(SVG_ATTRIBUTES.has(lower) || lower.startsWith('data-') || lower.startsWith('aria-'))) continue;
    const value = decodeAttr(m[2] ?? m[3] ?? m[4] ?? '');
    if (lower === 'href' || lower === 'xlink:href') {
      if (!LOCAL_REF.test(value.trim())) continue;
    } else if (/url\s*\(|javascript:|data:|@import|expression\s*\(/i.test(value) && !cssIsSafe(value)) {
      continue;
    } else if (lower === 'style' && !cssIsSafe(value)) {
      continue;
    }
    out.push(`${name}="${escapeAttr(value)}"`);
  }
  return out.join(' ');
}

/**
 * Allowlist sanitizer over SVG text. Keeps only known SVG elements and attributes (and `data-*`,
 * so `data-block` survives); drops script, foreignObject, on* attributes, comments, processing
 * instructions, and any href/xlink:href or url(...) that is not a local #id. Returns '' when the
 * input holds no svg root. Never throws.
 */
// @doppel:req R38 -- the SVG is sanitized before use: no active content, no external references, data-block kept
export function sanitizeSvg(svg) {
  if (typeof svg !== 'string') return '';
  const out = [];
  const open = []; // names of emitted, still-open elements
  let skip = null; // { name, depth } while inside a dropped subtree
  let i = 0;
  const n = svg.length;
  while (i < n) {
    if (svg[i] !== '<') {
      const next = svg.indexOf('<', i);
      const end = next === -1 ? n : next;
      if (!skip && open.length) out.push(escapeText(svg.slice(i, end)));
      i = end;
      continue;
    }
    if (svg.startsWith('<!--', i)) {
      const end = svg.indexOf('-->', i + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (svg.startsWith('<![CDATA[', i)) {
      const end = svg.indexOf(']]>', i + 9);
      const body = svg.slice(i + 9, end === -1 ? n : end);
      if (!skip && open.length) {
        const top = open[open.length - 1].toLowerCase();
        const text = top === 'style' ? (cssIsSafe(body) ? body : '') : body;
        out.push(top === 'style' ? text : escapeText(text.replace(/&/g, '&amp;')));
      }
      i = end === -1 ? n : end + 3;
      continue;
    }
    if (svg[i + 1] === '!' || svg[i + 1] === '?') {
      const end = svg.indexOf('>', i);
      i = end === -1 ? n : end + 1;
      continue;
    }
    const tag = /^<(\/?)([A-Za-z_][\w:.-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/.exec(svg.slice(i, i + 20000));
    if (!tag) {
      if (!skip && open.length) out.push('&lt;');
      i += 1;
      continue;
    }
    i += tag[0].length;
    const closing = tag[1] === '/';
    const name = tag[2];
    const lower = name.toLowerCase();
    const selfClosing = !closing && /\/\s*$/.test(tag[3]);

    if (skip) {
      if (lower === skip.name) {
        if (closing) { skip.depth -= 1; if (skip.depth === 0) skip = null; }
        else if (!selfClosing) skip.depth += 1;
      }
      continue;
    }
    if (!closing && SVG_DROP_SUBTREE.has(lower)) {
      if (selfClosing) continue;
      if (lower === 'script') { // raw text: skip to the closing tag
        const end = svg.slice(i).search(/<\/script\s*>/i);
        i = end === -1 ? n : i + end + svg.slice(i + end).indexOf('>') + 1;
      } else {
        skip = { name: lower, depth: 1 };
      }
      continue;
    }
    if (closing) {
      const at = open.map((o) => o.toLowerCase()).lastIndexOf(lower);
      if (at === -1) continue;
      while (open.length > at) out.push(`</${open.pop()}>`);
      continue;
    }
    if (!SVG_ELEMENTS.has(lower) || (open.length === 0 && lower !== 'svg')) continue;
    const attrs = cleanAttributes(tag[3].replace(/\/\s*$/, ''));
    if (lower === 'style' && !selfClosing) { // raw text element: keep only safe CSS
      const end = svg.slice(i).search(/<\/style\s*>/i);
      const css = svg.slice(i, end === -1 ? n : i + end);
      i = end === -1 ? n : i + end + svg.slice(i + end).indexOf('>') + 1;
      out.push(`<${name}${attrs ? ` ${attrs}` : ''}>${cssIsSafe(css) ? css : ''}</${name}>`);
      continue;
    }
    out.push(`<${name}${attrs ? ` ${attrs}` : ''}${selfClosing ? '/>' : '>'}`);
    if (!selfClosing) open.push(name);
  }
  while (open.length) out.push(`</${open.pop()}>`);
  const result = out.join('');
  return /^<svg[\s>\/]/i.test(result) ? result : '';
}

const BLOCK_TYPES = ['component', 'external', 'store', 'queue', 'ui'];
const BLOCK_ROLES = ['internal', 'external'];
const PLATFORM_KINDS = ['client', 'runtime', 'store', 'queue', 'external', 'host'];

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string';
const isNonEmpty = (v) => isStr(v) && v.length > 0;
const isStrArray = (v) => Array.isArray(v) && v.every(isStr);

/**
 * Validates a parsed model.json against schema v1 and the optional v2 fields
 * (docs/architecture-format.md). Returns the first error as text, or null when valid.
 * Unknown and producer-specific fields are ignored. The error names fields and ids from the
 * model, never values, so no page content is echoed.
 */
// @doppel:req R38,R50 -- schema v1 and the optional v2 fields are validated; the first error is returned as text
export function validateModel(model) {
  if (!isObj(model)) return 'model must be a JSON object';
  if (model.schemaVersion !== 1) return 'schemaVersion must be 1';
  if (model.project !== undefined && !isStr(model.project)) return 'project must be a string';
  if (model.repository !== undefined && !isStr(model.repository)) return 'repository must be a string';
  for (const key of ['views', 'blocks', 'edges']) {
    if (!Array.isArray(model[key])) return `${key} must be an array`;
  }
  for (const key of ['contexts', 'platform', 'constraints']) {
    if (model[key] !== undefined && !Array.isArray(model[key])) return `${key} must be an array`;
  }

  const where = (kind, i) => `${kind}[${i}]`;

  for (const [i, v] of model.views.entries()) {
    const at = where('views', i);
    if (!isObj(v)) return `${at} must be an object`;
    if (!isNonEmpty(v.id)) return `${at}.id must be a non-empty string`;
    if (v.parent !== undefined && v.parent !== null && !isStr(v.parent)) return `${at}.parent must be a string or null`;
    if (v.title !== undefined && !isStr(v.title)) return `${at}.title must be a string`;
    if (v.svg !== undefined && v.svg !== null && !isStr(v.svg)) return `${at}.svg must be a string or null`;
    if (v.approved !== undefined && v.approved !== null && !isObj(v.approved)) return `${at}.approved must be an object`;
  }

  for (const [i, b] of model.blocks.entries()) {
    const at = where('blocks', i);
    if (!isObj(b)) return `${at} must be an object`;
    if (!isNonEmpty(b.id)) return `${at}.id must be a non-empty string`;
    if (!isStr(b.name)) return `${at}.name must be a string`;
    if (!isNonEmpty(b.view)) return `${at}.view must be a non-empty string`;
    if (!BLOCK_TYPES.includes(b.type)) return `${at}.type must be one of ${BLOCK_TYPES.join(', ')}`;
    if (!BLOCK_ROLES.includes(b.role)) return `${at}.role must be internal or external`;
    if (b.stereotype !== undefined && b.stereotype !== null && !isStr(b.stereotype)) return `${at}.stereotype must be a string`;
    if (b.detail !== undefined && b.detail !== null && !isStr(b.detail)) return `${at}.detail must be a string or null`;
    if (b.requirements !== undefined) {
      if (!Array.isArray(b.requirements)) return `${at}.requirements must be an array`;
      for (const [j, r] of b.requirements.entries()) {
        if (!isObj(r) || !isNonEmpty(r.id) || !isStr(r.text)) return `${at}.requirements[${j}] must be { id, text } strings`;
      }
    }
    if (b.code !== undefined && !isStrArray(b.code)) return `${at}.code must be an array of strings`;
    if (b.tests !== undefined && !isStrArray(b.tests)) return `${at}.tests must be an array of strings`;
    if (b.box !== undefined && b.box !== null) {
      if (!isObj(b.box) || !['x', 'y', 'w', 'h'].every((k) => Number.isFinite(b.box[k]))) return `${at}.box must be { x, y, w, h } numbers`;
    }
    // optional v2 fields
    if (b.owner !== undefined && !isStr(b.owner)) return `${at}.owner must be a string`;
    if (b.external !== undefined && typeof b.external !== 'boolean') return `${at}.external must be a boolean`;
    if (b.privileged !== undefined && !isStrArray(b.privileged)) return `${at}.privileged must be an array of strings`;
    if (b.trustZone !== undefined && !isStr(b.trustZone)) return `${at}.trustZone must be a string`;
  }

  for (const [i, e] of model.edges.entries()) {
    const at = where('edges', i);
    if (!isObj(e)) return `${at} must be an object`;
    if (!isNonEmpty(e.from)) return `${at}.from must be a non-empty string`;
    if (!isNonEmpty(e.to)) return `${at}.to must be a non-empty string`;
    if (!isStr(e.verb)) return `${at}.verb must be a string`;
    if (e.view !== undefined && !isStr(e.view)) return `${at}.view must be a string`;
    // optional v2 fields
    if (e.data !== undefined && !isStrArray(e.data)) return `${at}.data must be an array of strings`;
    if (e.consumers !== undefined && !isStrArray(e.consumers)) return `${at}.consumers must be an array of strings`;
    if (e.protocol !== undefined && !isStr(e.protocol)) return `${at}.protocol must be a string`;
    if (e.auth !== undefined && !isStr(e.auth)) return `${at}.auth must be a string`;
  }

  for (const [i, c] of (model.contexts ?? []).entries()) {
    const at = where('contexts', i);
    if (!isObj(c) || !isNonEmpty(c.id) || !isNonEmpty(c.view) || !isNonEmpty(c.from)) return `${at} must have string id, view and from`;
  }

  for (const [i, p] of (model.platform ?? []).entries()) {
    const at = where('platform', i);
    if (!isObj(p)) return `${at} must be an object`;
    if (!isNonEmpty(p.id)) return `${at}.id must be a non-empty string`;
    if (!isStr(p.name)) return `${at}.name must be a string`;
    if (!PLATFORM_KINDS.includes(p.kind)) return `${at}.kind must be one of ${PLATFORM_KINDS.join(', ')}`;
    if (p.tech !== undefined && !isStr(p.tech)) return `${at}.tech must be a string`;
    if (p.runs !== undefined && !isStrArray(p.runs)) return `${at}.runs must be an array of strings`;
  }

  for (const [i, c] of (model.constraints ?? []).entries()) {
    const at = where('constraints', i);
    // Doppelgeist exports platform rules as { id, text, source }: applies is optional (a rule for the whole system)
    if (!isObj(c) || !isNonEmpty(c.id) || !isStr(c.text)) return `${at} must have string id and text`;
    if (c.applies !== undefined && !isStrArray(c.applies)) return `${at}.applies must be an array of strings`;
  }
  return null;
}

// @doppel:req R45 -- the approval fields of a model: commit, at and by, from the model or its first approved view
export function approvalOf(model) {
  const a = model?.approved ?? (Array.isArray(model?.views) ? model.views.find((v) => v?.approved && typeof v.approved === 'object')?.approved : null);
  if (!a || typeof a !== 'object') return null;
  return { commit: a.commit ?? null, at: a.at ?? null, by: a.by ?? null };
}

// @doppel:req R45 -- the link to the version history of a Confluence page
export const pageHistoryPath = (pageId) => `/wiki/pages/viewpreviousversions.action?pageId=${encodeURIComponent(pageId)}`;

// @doppel:req R45 -- the latest page version, the approval fields and the history link ride along with every model read
function withPageFacts(result, parent) {
  return {
    ...result,
    latestVersion: parent.version ?? result.version,
    approved: approvalOf(result.model),
    historyPath: pageHistoryPath(result.pageId),
  };
}

const cqlString = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
const norm = (s) => String(s ?? '').trim().toLowerCase();

/**
 * @param {{ client: { confluence: Function }, cache?: { get: Function, set: Function } }} deps
 */
export function createModelReader({ client, cache } = {}) {
  if (!client || typeof client.confluence !== 'function') throw new TypeError('model-reader: client.confluence is required');

  async function request(operation, path) {
    let res;
    try {
      res = await client.confluence(path, { headers: { Accept: 'application/json' } });
    } catch (e) {
      // The cause is the platform's error message (no headers, no tokens); without it a live failure is opaque.
      const cause = String(e?.message ?? e ?? 'unknown error').slice(0, 300);
      console.error(`model-reader: ${operation}: ${path.split('?')[0]}: ${cause}`);
      throw new ModelReaderError(operation, null, `request not sent (${cause})`);
    }
    if (!res || !res.ok) {
      console.error(`model-reader: ${operation}: ${path.split('?')[0]}: status ${res?.status ?? 'none'}`);
      throw new ModelReaderError(operation, res?.status ?? null);
    }
    try {
      return await res.json();
    } catch {
      throw new ModelReaderError(operation, res.status, 'response is not JSON');
    }
  }

  const cached = async (pageId, version) => (cache ? cache.get(pageId, version) : undefined);
  const remember = async (pageId, version, value) => { if (cache) await cache.set(pageId, version, value); };

  async function search(operation, cql) {
    const data = await request(operation, `/wiki/rest/api/content/search?limit=25&expand=version&cql=${encodeURIComponent(cql)}`);
    return Array.isArray(data?.results) ? data.results : [];
  }

  // View pages carry the same label as the parent; their title ends with " · <view id>".
  const isViewPage = (p) => / · /.test(String(p?.title ?? ''));

  // @doppel:req R38 -- find the parent page: label in the space whose key is the project key, else a second label, else the title
  async function findParent(projectKey) {
    if (typeof projectKey !== 'string' || !PROJECT_KEY.test(projectKey)) {
      throw new ModelReaderError('find parent page', null, 'invalid project key');
    }
    const base = `type = page AND label = ${cqlString(ARCHITECTURE_LABEL)}`;
    const parentOf = (results) => results.find((p) => !isViewPage(p)) ?? null;
    let found = parentOf(await search('find parent page in space', `${base} AND space = ${cqlString(projectKey.toUpperCase())}`));
    if (!found) found = parentOf(await search('find parent page by label', `${base} AND label = ${cqlString(projectKey.toLowerCase())}`));
    if (!found) {
      found = (await search('find parent page by title', `${base} AND title ~ ${cqlString(projectKey)}`))
        .find((p) => !isViewPage(p) && norm(p.title).split(/[^a-z0-9_]+/).includes(norm(projectKey))) ?? null;
    }
    if (!found) return null;
    return { id: String(found.id), title: found.title, version: found.version?.number ?? null };
  }

  // @doppel:req R38 -- page bodies are read with the Confluence REST API v2 in ADF (verified live); storage format is a fallback
  async function readBody(operation, pageId, version) {
    const q = version != null ? `&version=${encodeURIComponent(version)}` : '';
    const data = await request(operation, `/wiki/api/v2/pages/${encodeURIComponent(pageId)}?body-format=atlas_doc_format${q}`);
    const body = data?.body?.atlas_doc_format?.value ?? data?.body?.storage?.value ?? '';
    return { storage: body, version: data?.version?.number ?? version ?? null };
  }

  // @doppel:req R38,R45 -- read model.json from the parent page body; a former version on request; cached by page id and version
  async function readModel(projectKey, { version } = {}) {
    const parent = await findParent(projectKey);
    if (!parent) return null;
    const wanted = version ?? parent.version;
    if (wanted != null) {
      const hit = await cached(parent.id, wanted);
      if (hit) return withPageFacts(hit, parent);
    }
    const { storage, version: got } = await readBody('read parent page', parent.id, version);
    const model = extractModelJson(storage);
    if (!model) throw new ModelReaderError('read model.json', null, 'no model.json code block on the parent page');
    const invalid = validateModel(model);
    if (invalid) throw new ModelReaderError('validate model', null, invalid);
    const result = { pageId: parent.id, version: got, title: parent.title, model };
    await remember(parent.id, got, result);
    return withPageFacts(result, parent);
  }

  async function listChildren(parentId) {
    const data = await request('list child pages',
      `/wiki/api/v2/pages/${encodeURIComponent(parentId)}/children?limit=${MAX_CHILDREN}`);
    return Array.isArray(data?.results) ? data.results : [];
  }

  /** `view` is a model.json view ({ id, title, svg }) or a view id string. */
  function matchChild(children, view) {
    const v = typeof view === 'string' ? { id: view } : view ?? {};
    // Published layout: "<parent title> · <view id>". Exact suffix first, so "bike-share" never picks "bike-share/riding".
    if (v.id) {
      const bySuffix = children.find((c) => norm(c.title).endsWith(` · ${norm(v.id)}`));
      if (bySuffix) return bySuffix;
    }
    const names = [v.id, v.title, v.svg].filter(Boolean).map(norm);
    for (const n of names) {
      const exact = children.find((c) => norm(c.title) === n);
      if (exact) return exact;
    }
    for (const n of names) {
      const part = children.find((c) => norm(c.title).includes(n));
      if (part) return part;
    }
    return null;
  }

  // @doppel:req R38,R45 -- read the SVG of the needed view from its child page; a former version on request; cached by page id and version
  async function readViewSvg(projectKey, view, { version } = {}) {
    const parent = await findParent(projectKey);
    if (!parent) return null;
    const child = matchChild(await listChildren(parent.id), view);
    if (!child) return null;
    const pageId = String(child.id);
    const wanted = version ?? child.version?.number ?? null;
    if (wanted != null) {
      const hit = await cached(pageId, wanted);
      if (hit?.sanitizer === SANITIZER_VERSION) return hit;
    }
    const { storage, version: got } = await readBody('read view page', pageId, version);
    const svg = sanitizeSvg(extractSvg(storage));
    if (!svg) throw new ModelReaderError('read view svg', null, 'no SVG code block on the view page');
    const result = { pageId, version: got, title: child.title, svg, sanitizer: SANITIZER_VERSION };
    await remember(pageId, got, result);
    return result;
  }

  return { findParent, readModel, readViewSvg };
}

// @doppel:end block=model-reader
