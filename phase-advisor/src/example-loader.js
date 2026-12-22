// @doppel:begin block=settings-page req=R43,R51 design=codegeist-phase-advisor/evidence

/*
 * The bike-share example, loaded from the Settings page into a Confluence space the person picks, so Phase Advisor
 * can be tried on a site with no architecture yet (a judge's test site, a team's first look).
 *
 * It writes exactly what any producer of the exchange format writes (docs/architecture-format.md): a parent page with
 * model.json, labelled for this project, one child page per view with its SVG, and the example lessons. Nothing is
 * written to Jira: the person creates an issue from one of the example change requests, and the same analysis runs as
 * on any project.
 *
 * Written as the viewing user (`client`), so Confluence permissions apply. Pages that are already there are kept as
 * they are: loading again adds what is missing and never makes copies. A project that has its own architecture is
 * refused, so the example never competes with it.
 */

import { ARCHITECTURE_LABEL } from './model-reader.js';
import { LESSON_FORMAT, LESSON_LABEL, LESSONS_LEARNT_LABEL, lessonPageBody, lessonTitle } from './lessons.js';
import { MAX_SPACES } from './knowledge.js';
import { EXAMPLE } from './examples/bike-share.js';

export const EXAMPLE_LABEL = 'phase-advisor-example';
const SPACE_KEY = /^~?[A-Za-z0-9][A-Za-z0-9_-]{0,254}$/;
const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' };

/** The title of the example's architecture page for a project: unique per project, and it names the project. */
export const exampleTitle = (projectKey) => `Bike share architecture (${projectKey})`;
/** A view page: "<parent title> · <view id>", the layout the model reader looks for. */
export const viewTitle = (projectKey, viewId) => `${exampleTitle(projectKey)} · ${viewId}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// the example's model and SVGs never hold "]]>" (a test checks), so one CDATA section holds each
const cdata = (s) => `<![CDATA[${String(s)}]]>`;
const code = (language, text) => `<ac:structured-macro ac:name="code"><ac:parameter ac:name="language">${language}</ac:parameter><ac:plain-text-body>${cdata(text)}</ac:plain-text-body></ac:structured-macro>`;
const info = (text) => `<ac:structured-macro ac:name="info"><ac:rich-text-body><p>${esc(text)}</p></ac:rich-text-body></ac:structured-macro>`;

/** The parent page: what it is, then model.json in one code block. */
export function architectureBody(model = EXAMPLE.model) {
  return [
    info('Example architecture for trying Phase Advisor. All of it is invented demo data. Delete this page and its child pages when you are done.'),
    `<p>A small bike-share system: ${model.blocks.length} parts in ${model.views.length} diagrams. Phase Advisor reads the model.json below; each diagram is on a child page.</p>`,
    code('json', JSON.stringify(model, null, 2)),
  ].join('');
}

/** A view page: its SVG in one code block. */
export const viewBody = (svg) => [info('Example diagram for trying Phase Advisor.'), code('xml', svg)].join('');

/** The example lessons as Phase Advisor writes a lesson page, marked as examples. */
export const exampleLessons = () => EXAMPLE.lessons.map((l) => ({ format: LESSON_FORMAT, source: null, reviewedBy: '', kinds: [], ...l, example: true }));

/** The change requests to try, as plain text. */
export const exampleCrs = () => EXAMPLE.crs.map((c) => ({ summary: c.summary, description: c.description }));

async function answer(r, what) {
  if (r?.ok) return r.json();
  const status = Number.isInteger(r?.status) ? r.status : 0;
  let detail = '';
  try { const j = await r.json(); detail = j?.errors?.[0]?.title ?? j?.message ?? ''; } catch { detail = ''; }
  const why = status === 403 ? 'Phase Advisor may not add pages in that space (space settings, Permissions, Apps)'
    : status === 401 ? 'Phase Advisor is not allowed to write pages on this site'
      : status === 404 ? 'not found' : `status ${status}`;
  const e = new Error(`The example could not be loaded: ${what}: ${why}${detail ? ` (${String(detail).slice(0, 200)})` : ''}.`);
  e.status = status;
  throw e;
}

// Forge asks the person to allow access only when this error leaves the resolver
export const needsConsent = (e) => e?.name === 'NEEDS_AUTHENTICATION_ERR';

const linkOf = (page) => (page?._links?.webui ? `/wiki${page._links.webui}` : `/wiki/pages/viewpage.action?pageId=${encodeURIComponent(String(page?.id ?? ''))}`);

/**
 * Loads the example for `projectKey` into the space `spaceKey`.
 * deps: client ({ confluence }) writes as the app; canSee(spaceKey) -> boolean checks as the person; readModel(projectKey) -> { title, pageId } | null, knowledgeStore ({ getKnowledge, saveKnowledge }).
 * -> { ok: true, created, kept, link, title, spaceKey, addedToKnowledge } or { ok: false, error }
 */
export async function loadExample({ projectKey, spaceKey }, { client, canSee = null, readModel, knowledgeStore }) {
  if (typeof spaceKey !== 'string' || !SPACE_KEY.test(spaceKey.trim())) return { ok: false, error: 'Pick a Confluence space for the example.' };
  const key = spaceKey.trim();
  const title = exampleTitle(projectKey);

  // a project with its own architecture keeps it: two parent pages for one project would compete
  let current = null;
  try { current = await readModel(projectKey); } catch (e) {
    if (needsConsent(e)) throw e;
    return { ok: false, error: `${projectKey} already has an architecture page that could not be read (${e?.message ?? 'unknown error'}). Fix or remove it before loading the example.` };
  }
  if (current && current.title !== title) {
    return { ok: false, error: `${projectKey} already has an architecture: "${current.title}". The example is for a project without one.` };
  }

  // the app writes, so first the person must be able to see the space: nobody loads into a space they cannot open
  if (canSee) {
    let visible = false;
    try { visible = await canSee(key); } catch (e) { if (needsConsent(e)) throw e; visible = false; }
    if (!visible) return { ok: false, error: `The space ${key} was not found, or you cannot see it.` };
  }

  try {
    const space = (await answer(await client.confluence(`/wiki/api/v2/spaces?keys=${encodeURIComponent(key)}`, { headers: { Accept: 'application/json' } }), `the space ${key}`))?.results?.[0];
    if (!space?.id) return { ok: false, error: `The space ${key} was not found, or you cannot see it.` };
    const spaceId = String(space.id);
    const created = [];
    const kept = [];

    // one page: kept when a page of that title is already in the space, else created; the labels either way
    const ensure = async ({ pageTitle, body, parentId = null, labels }) => {
      const found = await answer(await client.confluence(
        `/wiki/api/v2/pages?space-id=${encodeURIComponent(spaceId)}&title=${encodeURIComponent(pageTitle)}&status=current&limit=1`,
        { headers: { Accept: 'application/json' } },
      ), `look for "${pageTitle}"`);
      let page = found?.results?.[0] ?? null;
      if (page) kept.push(pageTitle);
      else {
        page = await answer(await client.confluence('/wiki/api/v2/pages', {
          method: 'POST', headers: JSON_HEADERS,
          body: JSON.stringify({ spaceId, status: 'current', title: pageTitle, ...(parentId ? { parentId: String(parentId) } : {}), body: { representation: 'storage', value: body } }),
        }), `create "${pageTitle}"`);
        created.push(pageTitle);
      }
      // without its labels the page is there but never found: a failed label call is an error, not a quiet pass
      await answer(await client.confluence(`/wiki/rest/api/content/${encodeURIComponent(String(page.id))}/label`, {
        method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(labels.map((name) => ({ prefix: 'global', name }))),
      }), `label "${pageTitle}"`);
      return page;
    };

    const parent = await ensure({ pageTitle: title, body: architectureBody(), labels: [ARCHITECTURE_LABEL, projectKey.toLowerCase(), EXAMPLE_LABEL] });
    // the views and lessons side by side: one after another they can pass the 25 s a resolver may run
    await Promise.all([
      ...EXAMPLE.model.views.map((view) => ensure({ pageTitle: viewTitle(projectKey, view.id), body: viewBody(EXAMPLE.svgs[view.id]), parentId: parent.id, labels: [ARCHITECTURE_LABEL, EXAMPLE_LABEL] })),
      ...exampleLessons().map((lesson) => ensure({ pageTitle: lessonTitle(lesson), body: lessonPageBody(lesson), labels: [LESSONS_LEARNT_LABEL, LESSON_LABEL, EXAMPLE_LABEL] })),
    ]);

    // lessons are read from every space unless the project names some: then this space joins them
    let addedToKnowledge = false;
    const knowledge = await knowledgeStore.getKnowledge(projectKey);
    const spaces = Array.isArray(knowledge?.lessons?.spaces) ? knowledge.lessons.spaces : [];
    if (spaces.length && !spaces.includes(key) && spaces.length < MAX_SPACES) {
      await knowledgeStore.saveKnowledge(projectKey, { ...knowledge, lessons: { ...knowledge.lessons, spaces: [...spaces, key] } });
      addedToKnowledge = true;
    }
    return { ok: true, title, link: linkOf(parent), spaceKey: key, created, kept, addedToKnowledge };
  } catch (e) {
    if (needsConsent(e)) throw e;
    return { ok: false, error: e?.message ?? 'The example could not be loaded.' };
  }
}
// @doppel:end block=settings-page
