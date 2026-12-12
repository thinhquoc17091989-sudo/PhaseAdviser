import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  browserEditorLink, codePlaces, editorLink, HOW_NOTE, lineLink, linesOf, placesForAgent, validPlaces,
} from '../src/code-places.js';
import { validateModel } from '../src/model-reader.js';

// @doppel:begin block=context-actions req=R43 design=codegeist-phase-advisor/evidence

const BASE = JSON.parse(readFileSync(new URL('./fixtures/bike-share/published-v1/model.json', import.meta.url), 'utf8'));
const COMMIT = '022b69b3f2190e050c0362df8dfe168df8f2880d';
const REPO = 'https://github.com/team/bike-share';

/** The fixture model with places as Doppelgeist exports them: marked code, legacy code found by name, a guess, a file. */
function withPlaces() {
  const m = structuredClone(BASE);
  const block = (id) => m.blocks.find((b) => b.id === id);
  block('billing').where = [{ file: 'src/billing.js', from: 1, to: 50, how: 'marker', at: 'export function createBilling(' }];
  block('billing').reqWhere = {
    R5: [{ file: 'src/billing.js', from: 33, to: 34, how: 'marker', at: 'async chargeRide({ memberId }) {' }],
    R6: [{ file: 'src/billing.js', from: 40, to: 40, how: 'phrase', at: 'if (!card.valid) throw new Error("card");' }],
  };
  block('pricing').where = [{ file: 'src/pricing.js', from: 12, to: 12, how: 'symbol', at: 'export function priceOf(minutes) {' }];
  block('maintenance').where = [{ file: 'src/maintenance.js', from: 1, to: 72, how: 'file', at: '' }];
  return m;
}

// @doppel:req R43 -- the new fields are optional: the model still validates with them
test('a model with where and reqWhere still validates', () => {
  assert.equal(validateModel(withPlaces()), null);
});

test('validPlaces keeps well formed places and drops the rest', () => {
  const kept = validPlaces([
    { file: 'src/a.js', from: 3, to: 9, how: 'marker', at: '  x();  ' },
    { file: 'src/a.js', from: 5, to: 2, how: 'anchor', at: 'y' },
    { file: '../etc/passwd', from: 1, to: 1, how: 'marker', at: '' },
    { file: '/abs.js', from: 1, to: 1, how: 'marker', at: '' },
    { file: 'C:/x.js', from: 1, to: 1, how: 'marker', at: '' },
    { file: 'src\\a.js', from: 1, to: 1, how: 'marker', at: '' },
    { file: 'src/a.js', from: 0, to: 1, how: 'marker', at: '' },
    { file: 'src/a.js', from: 1, to: 1, how: 'guess', at: '' },
    { file: 'src/a.js', from: 1, to: 1, how: 'marker', at: 'two\nlines' },
    'nonsense',
  ]);
  assert.deepEqual(kept, [
    { file: 'src/a.js', from: 3, to: 9, how: 'marker', at: 'x();' },
    { file: 'src/a.js', from: 5, to: 5, how: 'anchor', at: 'y' },
    { file: 'src/a.js', from: 1, to: 1, how: 'marker', at: '' },
  ]);
  assert.deepEqual(validPlaces(undefined), []);
});

// @doppel:req R43 -- the lines open highlighted on GitHub, GitLab and Bitbucket; a whole file opens without lines
test('lineLink highlights the lines on each host; github.dev only for GitHub', () => {
  const p = { file: 'src/billing.js', from: 33, to: 34, how: 'marker' };
  assert.equal(lineLink(REPO, COMMIT, p), `${REPO}/blob/${COMMIT}/src/billing.js#L33-L34`);
  assert.equal(lineLink(REPO, COMMIT, { ...p, to: 33 }), `${REPO}/blob/${COMMIT}/src/billing.js#L33`);
  assert.equal(lineLink('https://gitlab.com/g/r', COMMIT, p), `https://gitlab.com/g/r/-/blob/${COMMIT}/src/billing.js#L33-34`);
  assert.equal(lineLink('https://bitbucket.org/w/r', COMMIT, p), `https://bitbucket.org/w/r/src/${COMMIT}/src/billing.js#lines-33:34`);
  assert.equal(lineLink(REPO, COMMIT, { ...p, how: 'file' }), `${REPO}/blob/${COMMIT}/src/billing.js`);
  assert.equal(lineLink(REPO, null, p), null);
  assert.equal(lineLink('', COMMIT, p), null);
  assert.equal(browserEditorLink(REPO, COMMIT, p), `https://github.dev/team/bike-share/blob/${COMMIT}/src/billing.js`);
  assert.equal(browserEditorLink('https://gitlab.com/g/r', COMMIT, p), null);
  assert.equal(linesOf(p), 'lines 33–34');
  assert.equal(linesOf({ ...p, to: 33 }), 'line 33');
  assert.equal(linesOf({ ...p, how: 'file' }), '');
});

// @doppel:req R43 -- the editor link: the parts Doppelgeist's handler reads, in its order; ids it would refuse are left out
test('editorLink builds the Doppelgeist link for Kiro and VS Code', () => {
  const place = { file: 'src/billing.js', from: 33, to: 34, how: 'marker', at: 'async chargeRide({ memberId }) {' };
  const kiro = editorLink('kiro', { repoUrl: `${REPO}.git`, commit: COMMIT, block: 'billing', req: 'R5', place });
  assert.equal(kiro, `kiro://doppel.doppel/open?repo=${encodeURIComponent(REPO)}&commit=${COMMIT}&block=billing&req=R5&file=src%2Fbilling.js&line=33&at=async+chargeRide%28%7B+memberId+%7D%29+%7B`);
  const q = new URL(kiro.replace('kiro://', 'https://')).searchParams;
  assert.equal(q.get('at'), place.at);
  assert.match(editorLink('vscode', { repoUrl: REPO, block: 'billing', place }), /^vscode:\/\/doppel\.doppel\/open\?repo=/);
  // a requirement id of another scheme goes by file and line only
  const other = editorLink('vscode', { repoUrl: REPO, commit: COMMIT, block: 'billing', req: 'REQ-0042', place });
  assert.ok(!other.includes('req='));
  assert.ok(other.includes('line=33'));
  // a whole file: no line
  assert.ok(!editorLink('kiro', { repoUrl: REPO, block: 'billing', place: { ...place, how: 'file' } }).includes('line='));
  assert.equal(editorLink('ftp', { repoUrl: REPO, block: 'billing', place }), null);
  assert.equal(editorLink('kiro', { repoUrl: 'https://evil.example/a/b', block: 'billing', place }), null);
  assert.equal(editorLink('kiro', { repoUrl: REPO }), null);
});

// @doppel:req R43 -- a risk's places: its requirements' lines first, then its parts; sure places before guesses
test('codePlaces lists requirement and part places with links and how sure', () => {
  const model = withPlaces();
  const { places, more } = codePlaces(model, { blocks: ['billing', 'pricing'], requirements: ['R5', 'R6'], repoUrl: REPO, commit: 'deadbee' });
  assert.equal(more, 0);
  assert.deepEqual(places.map((p) => [p.kind, p.req, p.label, p.how]), [
    ['requirement', 'R5', 'src/billing.js lines 33–34', 'marker'],
    ['part', null, 'src/billing.js lines 1–50', 'marker'],
    ['part', null, 'src/pricing.js line 12', 'symbol'],
    ['requirement', 'R6', 'src/billing.js line 40', 'phrase'],
  ]);
  const [r5, billing, pricing, r6] = places;
  assert.match(r5.about, /^".+"$/, 'a requirement is named by its words');
  assert.equal(billing.about, model.blocks.find((b) => b.id === 'billing').name);
  // the commit of the part's view, not the fallback
  assert.equal(r5.link, `${REPO}/blob/${COMMIT}/src/billing.js#L33-L34`);
  assert.equal(r5.note, null);
  assert.equal(pricing.note, HOW_NOTE.symbol);
  assert.equal(r6.note, 'best guess from the requirement');
  // no editor links: Jira drops kiro:// and vscode://, and github.dev is VS Code in the browser
  assert.equal(r5.kiro, undefined);
  assert.equal(r5.vscode, undefined);
  assert.match(r5.dev, /^https:\/\/github\.dev\//);
  // the whole file of a part
  const [file] = codePlaces(model, { blocks: ['maintenance'], repoUrl: REPO }).places;
  assert.equal(file.label, 'src/maintenance.js');
  assert.equal(file.note, 'the part\'s file');
  // a requirement named by the risk is found in another part when the risk's parts do not have it
  assert.equal(codePlaces(model, { blocks: ['pricing'], requirements: ['R5'], repoUrl: REPO }).places[0].block, 'billing');
  // at most `max`, with the rest counted
  const cut = codePlaces(model, { blocks: ['billing', 'pricing'], requirements: ['R5', 'R6'], repoUrl: REPO, max: 2 });
  assert.equal(cut.places.length, 2);
  assert.equal(cut.more, 2);
  // without a repository the places stay, without links
  const bare = codePlaces(model, { blocks: ['billing'], requirements: [] }).places[0];
  assert.equal(bare.link, null);
  assert.equal(bare.dev, null);
  // a model without the fields gives nothing
  assert.deepEqual(codePlaces(BASE, { blocks: ['billing'], requirements: ['R5'], repoUrl: REPO }), { places: [], more: 0 });
});

test('placesForAgent gives words and the web link only', () => {
  const { places } = codePlaces(withPlaces(), { blocks: ['billing'], requirements: ['R6'], repoUrl: REPO });
  const out = placesForAgent(places);
  assert.deepEqual(Object.keys(out[0]).sort(), ['about', 'file', 'how', 'lines', 'link']);
  assert.ok(out.every((p) => !String(p.link).startsWith('kiro:')));
  assert.equal(out.find((p) => p.about.startsWith('part')).how, 'marked in the code');
  assert.equal(out.find((p) => p.about.startsWith('requirement')).how, 'best guess from the requirement');
});
// @doppel:end block=context-actions
