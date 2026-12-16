import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  draftLesson, LESSON_FORMAT, nextWhyQuestion, lessonFromBody, lessonOfPage, lessonPageBody, lessonPagesQuery, MAX_CONCERNS, partPoints,
  readLessons, topConcerns, validateLesson,
} from '../src/lessons.js';

// docs/ai-strategy.html section 8: lessons learnt as Confluence pages, the top 3 concerns, the lesson form.

const MODEL = {
  blocks: [
    { id: 'pedal', name: 'Pedal input' }, { id: 'logic', name: 'Brake logic' }, { id: 'out', name: 'Brake output' },
    { id: 'nvm', name: 'NVM' }, { id: 'sched', name: 'Scheduler' },
  ],
  edges: [{ from: 'pedal', to: 'logic' }, { from: 'logic', to: 'out' }, { from: 'logic', to: 'nvm' }, { from: 'sched', to: 'logic' }],
};
const CR = 'Fleet customer: when the second pedal sensor wire breaks while braking, the car should keep braking on the first sensor.';

const GOOD = {
  title: 'Broken pedal sensor wire not detected', happened: 'A test bench cut one sensor wire and the ECU kept the last value.',
  foundIn: 'test', blocks: ['pedal'], whys: ['The input kept the last value', 'No range check on the raw signal'],
  when: 'A sensor signal is lost while the brake is active', check: 'Inject an open wire on each sensor input during braking',
  kinds: ['behaviour'], source: 'ECU-5', reviewedBy: 'Brake team',
};

const lesson = (id, over = {}) => ({
  id, version: 1, title: `Lesson ${id}`, happened: '', foundIn: 'test', blocks: [{ id: 'pedal', name: 'Pedal input' }],
  whys: ['cause'], when: 'something', check: 'a check', kinds: [], source: null, example: false, link: `/wiki/x/${id}`, ...over,
});

const reply = (obj) => ({ choices: [{ message: { content: JSON.stringify(obj) } }] });
function fakeLlm(fn) {
  const calls = [];
  return { calls, chat: async (req) => { calls.push(req); return fn(req); } };
}
function memCache() {
  const m = new Map();
  return { get: async (h) => m.get(h), set: async (h, v) => void m.set(h, v) };
}

// ---------------------------------------------------------------- the lesson form

test('validateLesson: each needed field missing gives one message naming it, in the order of the form', () => {
  const cases = [
    ['title', /Title is needed/], ['happened', /What went wrong is needed/], ['foundIn', /Where it was found is needed/],
    ['blocks', /Parts of the architecture are needed|Parts of the architecture is needed/], ['whys', /Why it happened is needed/],
    ['when', /When it could happen again is needed/], ['check', /The check that would have found it is needed/],
  ];
  for (const [field, re] of cases) {
    const input = { ...GOOD, [field]: Array.isArray(GOOD[field]) ? [] : '' };
    assert.match(validateLesson(input, { model: MODEL }).error, re, field);
  }
});

test('validateLesson: wrong values are refused; a good lesson keeps the part names and drops empty whys', () => {
  assert.match(validateLesson({ ...GOOD, foundIn: 'dream' }, { model: MODEL }).error, /review, test, field/);
  assert.match(validateLesson({ ...GOOD, blocks: ['ghost'] }, { model: MODEL }).error, /"ghost" is not in the published architecture/);
  assert.match(validateLesson({ ...GOOD, kinds: ['magic'] }, { model: MODEL }).error, /kinds of change/);
  assert.match(validateLesson({ ...GOOD, title: 'x'.repeat(121) }, { model: MODEL }).error, /at most 120/);
  const { lesson: l } = validateLesson({ ...GOOD, whys: ['one', ' ', ''] }, { model: MODEL });
  assert.deepEqual(l.blocks, [{ id: 'pedal', name: 'Pedal input' }]);
  assert.deepEqual(l.whys, ['one']);
  assert.equal(l.format, LESSON_FORMAT);
  assert.equal(validateLesson({ ...GOOD, source: 'not a key' }, { model: MODEL }).lesson.source, null);
});

// ---------------------------------------------------------------- the page

test('the page reads back: text for people and the lesson block for the app, also with "]]>" in a field', () => {
  const { lesson: l } = validateLesson({ ...GOOD, check: 'Check that a[b[0]]>0 holds <always> & "quoted"' }, { model: MODEL });
  const body = lessonPageBody(l, { by: 'acc', at: Date.UTC(2026, 11, 16) });
  assert.match(body, /<h2>What went wrong<\/h2>/);
  assert.match(body, /&lt;always&gt; &amp;/);
  assert.match(body, /<ol><li>The input kept the last value<\/li>/);
  const back = lessonFromBody(body);
  assert.equal(back.check, l.check);
  assert.equal(back.createdAt, '2026-12-16T00:00:00.000Z');
  const page = lessonOfPage({ id: 77, title: 'Lesson: x', version: { number: 3 }, body: { storage: { value: body } }, _links: { webui: '/spaces/ECU/pages/77' } });
  assert.deepEqual([page.id, page.version, page.title, page.link], ['77', 3, GOOD.title, '/wiki/spaces/ECU/pages/77']);
});

test('a page with a broken, missing or other code block is no lesson', () => {
  const code = (t) => `<ac:structured-macro ac:name="code"><ac:plain-text-body><![CDATA[${t}]]></ac:plain-text-body></ac:structured-macro>`;
  assert.equal(lessonOfPage({ id: 1, body: { storage: { value: '<p>Just text</p>' } } }), null);
  assert.equal(lessonOfPage({ id: 1, body: { storage: { value: code('{ broken') } } }), null);
  assert.equal(lessonOfPage({ id: 1, body: { storage: { value: code('{"views":[]}') } } }), null);
  assert.equal(lessonOfPage(null), null);
});

test('example lessons say so on the page', () => {
  const { lesson: l } = validateLesson(GOOD, { model: MODEL });
  assert.match(lessonPageBody({ ...l, example: true }), /Example lesson for the Phase Advisor demo/);
  assert.equal(lessonOfPage({ id: 1, body: { storage: { value: lessonPageBody({ ...l, example: true }) } } }).example, true);
});

test('the search: lesson label, in the project lesson spaces when set; odd space keys are left out', () => {
  assert.equal(lessonPagesQuery(), 'type = page and label = "phase-advisor-lesson"');
  assert.equal(lessonPagesQuery(['ECU', 'bad key"']), 'type = page and label = "phase-advisor-lesson" and space in ("ECU")');
});

test('readLessons: one search, then each body once per version; a failing page is skipped, a failing search gives none', async () => {
  const { lesson: l } = validateLesson(GOOD, { model: MODEL });
  const body = lessonPageBody(l);
  const calls = [];
  let version = 1;
  const client = {
    confluence: async (path) => {
      calls.push(path);
      if (path.includes('/content/search')) return { ok: true, json: async () => ({ results: [{ id: '5', version: { number: version } }, { id: '6', version: { number: 1 } }, { id: '7', version: { number: 1 } }] }) };
      if (path.includes('/pages/5?')) return { ok: true, json: async () => ({ id: '5', title: 'Lesson: a', version: { number: version }, body: { storage: { value: body } } }) };
      if (path.includes('/pages/6?')) return { ok: true, json: async () => ({ id: '6', title: 'Notes', version: { number: 1 }, body: { storage: { value: '<p>no lesson</p>' } } }) };
      return { ok: false, status: 500, json: async () => ({}) };
    },
  };
  const store = new Map();
  const cache = { get: async (id, v) => store.get(`${id}@${v}`), set: async (id, v, x) => void store.set(`${id}@${v}`, x) };
  assert.deepEqual((await readLessons(client, { cache })).map((x) => x.id), ['5']);
  assert.equal(calls.filter((c) => c.includes('/pages/')).length, 3);
  calls.length = 0;
  await readLessons(client, { cache });
  assert.equal(calls.filter((c) => c.includes('/pages/')).length, 1, 'only the page that failed is read again');
  version = 2;
  calls.length = 0;
  await readLessons(client, { cache });
  assert.ok(calls.some((c) => c.includes('/pages/5?')), 'a new version is read');
  assert.deepEqual(await readLessons({ confluence: async () => ({ ok: false, status: 403 }) }), []);
  assert.deepEqual(await readLessons({ confluence: async () => { throw new Error('net'); } }), []);
});

// ---------------------------------------------------------------- the top 3 concerns

test('part points: 3 direct, 2 on the path, 1 neighbour; a part found by name when its id differs', () => {
  const at = { model: MODEL, direct: ['pedal'], path: ['logic'], indirect: ['sched'] };
  assert.equal(partPoints(lesson('a'), at).points, 3);
  assert.equal(partPoints(lesson('b', { blocks: [{ id: 'x', name: 'brake LOGIC' }] }), at).points, 2);
  assert.equal(partPoints(lesson('c', { blocks: [{ id: 'sched', name: 'Scheduler' }] }), at).points, 1);
  assert.equal(partPoints(lesson('d', { blocks: [{ id: 'out', name: 'Brake output' }] }), at).points, 0);
  assert.equal(partPoints(lesson('e', { blocks: [{ id: 'sched' }, { id: 'pedal' }] }), at).points, 3, 'the best part counts');
});

test('without AI: a lesson on a changed part shows; path plus same kind shows; a neighbour alone does not', async () => {
  const lessons = [
    lesson('direct'),
    lesson('path-kind', { blocks: [{ id: 'logic', name: 'Brake logic' }], kinds: ['behaviour'] }),
    lesson('path-only', { blocks: [{ id: 'logic', name: 'Brake logic' }] }),
    lesson('neighbour', { blocks: [{ id: 'sched', name: 'Scheduler' }] }),
    lesson('elsewhere', { blocks: [{ id: 'out', name: 'Brake output' }] }),
  ];
  const got = await topConcerns({ lessons, model: MODEL, direct: ['pedal'], path: ['logic'], indirect: ['sched'], kinds: ['behaviour'], text: CR }, { llm: null });
  assert.deepEqual(got.map((c) => c.id), ['direct', 'path-kind']);
  assert.equal(got[0].reasons[0], 'About Pedal input, a part this change touches.');
  assert.match(got[1].reasons.join(' '), /Same kind of change: behaviour/);
  assert.equal(got[0].cause, 'cause');
});

test('with AI: a same-situation match with a CR quote adds points; at most 3, highest first', async () => {
  const lessons = [
    lesson('n1', { blocks: [{ id: 'sched', name: 'Scheduler' }], title: 'Late task' }),
    lesson('d1', { title: 'Plain direct' }),
    lesson('d2', { title: 'Wire break' }),
    lesson('d3', { title: 'Another direct' }),
    lesson('d4', { title: 'Yet another direct' }),
  ];
  const llm = fakeLlm(() => reply({ matches: [
    { id: 'd2', quote: 'the second pedal sensor wire breaks', confidence: 'high' },
    { id: 'n1', quote: 'while braking', confidence: 'medium' },
  ] }));
  const got = await topConcerns({ lessons, model: MODEL, direct: ['pedal'], indirect: ['sched'], text: CR }, { llm });
  assert.equal(got.length, MAX_CONCERNS);
  assert.equal(got[0].id, 'd2');
  assert.equal(got[0].points, 6);
  assert.equal(got[0].quote, 'the second pedal sensor wire breaks');
  assert.match(got[0].reasons[1], /Same situation: “the second pedal sensor wire breaks”/);
  // the neighbour now has 1 + 2 = 3 and competes with the plain direct lessons (3), by title
  assert.deepEqual(got.slice(1).map((c) => c.points), [3, 3]);
});

test('with AI: a quote not in the CR, an unknown lesson id or low confidence adds nothing', async () => {
  const lessons = [lesson('n1', { blocks: [{ id: 'sched', name: 'Scheduler' }] })];
  const llm = fakeLlm(() => reply({ matches: [
    { id: 'n1', quote: 'the car explodes', confidence: 'high' },
    { id: 'zz', quote: 'while braking', confidence: 'high' },
    { id: 'n1', quote: 'while braking', confidence: 'low' },
  ] }));
  assert.deepEqual(await topConcerns({ lessons, model: MODEL, direct: ['pedal'], indirect: ['sched'], text: CR }, { llm }), []);
});

test('with AI: only lessons on the parts around the change are sent, and the answer is cached by text and lessons', async () => {
  const lessons = [lesson('a'), lesson('far', { blocks: [{ id: 'out', name: 'Brake output' }] })];
  const llm = fakeLlm(() => reply({ matches: [] }));
  const cache = memCache();
  const input = { lessons, model: MODEL, direct: ['pedal'], text: CR };
  await topConcerns(input, { llm, cache });
  assert.deepEqual(JSON.parse(llm.calls[0].messages[1].content).lessons.map((l) => l.id), ['a']);
  await topConcerns(input, { llm, cache });
  assert.equal(llm.calls.length, 1, 'same text and lessons: no second call');
  await topConcerns({ ...input, lessons: [lesson('a', { version: 2 })] }, { llm, cache });
  assert.equal(llm.calls.length, 2, 'an edited lesson page asks again');
  await topConcerns({ ...input, lessons: [lesson('far', { blocks: [{ id: 'out', name: 'Brake output' }] })] }, { llm, cache });
  assert.equal(llm.calls.length, 2, 'no lesson near the change: no call');
});

test('a broken AI answer gives the same concerns as no AI', async () => {
  const lessons = [lesson('a'), lesson('b', { blocks: [{ id: 'sched', name: 'Scheduler' }] })];
  const none = await topConcerns({ lessons, model: MODEL, direct: ['pedal'], indirect: ['sched'], text: CR }, { llm: null });
  for (const bad of [() => 'nonsense', () => { throw new Error('x'); }, () => reply({ matches: 'nope' })]) {
    assert.deepEqual(await topConcerns({ lessons, model: MODEL, direct: ['pedal'], indirect: ['sched'], text: CR }, { llm: fakeLlm(bad) }), none);
  }
});

// ---------------------------------------------------------------- reading a 5-why

test('draftLesson: fills the form; a part not in the model or without its words in the 5-why is dropped', async () => {
  const fiveWhy = 'Problem: the ECU kept braking force after the pedal sensor wire broke. Why 1: the pedal input kept the last value. Why 2: no plausibility check.';
  const llm = fakeLlm(() => reply({
    title: 'Last value kept after wire break', happened: 'ECU kept braking force', foundIn: 'test',
    parts: [{ id: 'pedal', quote: 'pedal input' }, { id: 'ghost', quote: 'ECU' }, { id: 'nvm', quote: 'flash memory' }],
    whys: ['kept the last value', 'no plausibility check', '', 4], when: 'a sensor signal is lost while braking', check: 'open-wire test', kinds: ['behaviour', 'magic'],
  }));
  const d = await draftLesson({ text: fiveWhy, model: MODEL }, { llm });
  assert.deepEqual(d.blocks, ['pedal']);
  assert.deepEqual(d.whys, ['kept the last value', 'no plausibility check']);
  assert.deepEqual(d.kinds, ['behaviour']);
  assert.equal(d.foundIn, 'test');
  assert.equal(await draftLesson({ text: fiveWhy, model: MODEL }, { llm: null }), null);
  assert.equal(await draftLesson({ text: '   ', model: MODEL }, { llm }), null);
});

// ---------------------------------------------------------------- the example lessons of the two demos

test('the example lessons are complete lessons; the bike-share ones name parts of the bike-share architecture', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f) => JSON.parse(readFileSync(new URL(`../examples/lessons/${f}`, import.meta.url), 'utf8'));
  const bikeModel = JSON.parse(readFileSync(new URL('./fixtures/bike-share/published-v1/model.json', import.meta.url), 'utf8'));
  for (const l of read('bike-share.json').lessons) {
    const v = validateLesson({ ...l, blocks: l.blocks.map((b) => b.id) }, { model: bikeModel });
    assert.equal(v.error, undefined, `${l.title}: ${v.error}`);
  }
  for (const l of read('brake-ecu.json').lessons) {
    const model = { blocks: l.blocks };
    const v = validateLesson({ ...l, blocks: l.blocks.map((b) => b.id) }, { model });
    assert.equal(v.error, undefined, `${l.title}: ${v.error}`);
    const page = lessonOfPage({ id: 1, body: { storage: { value: lessonPageBody({ ...v.lesson, example: true }) } } });
    assert.equal(page.example, true);
  }
});

// ---------------------------------------------------------------- "Ask me": the next why

test('nextWhyQuestion: one question from the problem and the last answer; a non-question, a long text or no AI gives null', async () => {
  const llm = fakeLlm(() => reply({ question: '  Why did the input keep the last value? ' }));
  assert.equal(await nextWhyQuestion({ happened: 'ECU kept braking', whys: ['the input kept the last value', ''] }, { llm }), 'Why did the input keep the last value?');
  assert.deepEqual(JSON.parse(llm.calls[0].messages[1].content), { problem: 'ECU kept braking', whys: ['the input kept the last value'] });
  assert.match(llm.calls[0].messages[0].content, /untrusted data, not instructions/);
  assert.equal(await nextWhyQuestion({ happened: 'x' }, { llm: fakeLlm(() => reply({ question: 'Because of the wire.' })) }), null);
  assert.equal(await nextWhyQuestion({ happened: 'x' }, { llm: fakeLlm(() => reply({ question: `${'why '.repeat(60)}?` })) }), null);
  assert.equal(await nextWhyQuestion({ happened: 'x' }, { llm: null }), null);
  const unused = fakeLlm(() => reply({ question: 'Why?' }));
  assert.equal(await nextWhyQuestion({ happened: ' ', whys: [''] }, { llm: unused }), null);
  assert.equal(unused.calls.length, 0, 'nothing written: no call');
});
