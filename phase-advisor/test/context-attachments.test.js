import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readChangeRequest, readTextAttachments, attachmentText, ATTACHMENT_FILE_LIMIT } from '../src/context.js';

// @doppel:begin block=context-actions req=R54 design=codegeist-phase-advisor/evidence

const ok = (data) => ({ ok: true, status: 200, json: async () => data, text: async () => String(data) });
const fail = (status) => ({ ok: false, status, json: async () => ({ secret: 'body' }), text: async () => 'secret body' });

function client(contents, attachments) {
  const calls = [];
  return {
    calls,
    jira: async (path, init = {}) => {
      calls.push({ path, method: init.method ?? 'GET' });
      if (path.includes('/attachment/content/')) {
        const id = path.split('/').pop();
        return id in contents ? contents[id] : fail(404);
      }
      return ok({ key: 'BIKE-1', fields: { summary: 's', project: { key: 'BIKE' }, attachment: attachments } });
    },
  };
}

const files = [
  { id: '1', filename: 'mail.eml', size: 20 },
  { id: '2', filename: 'notes.MD', size: 20 },
  { id: '3', filename: 'a.txt', size: 20 },
  { id: '4', filename: 'shot.png', size: 20 },
  { id: '5', filename: 'spec.pdf', size: 20 },
  { id: '6', filename: 'old.msg', size: 20 },
  { id: '7', filename: 'big.txt', size: ATTACHMENT_FILE_LIMIT + 1 },
  { id: '8', filename: 'gone.txt', size: 20 },
];

// @doppel:req R54 -- .txt, .eml and .md are read verbatim; images, PDF and .msg are not read; GET only
test('text attachments are read, other types and oversized files are notRead, and only GET is used', async () => {
  const c = client({ 1: ok('Subject: change the lock\u0000'), 2: ok('# notes'), 3: ok('plain') }, files);
  const r = await readTextAttachments(c, files);
  assert.deepEqual(r.text.map((a) => [a.filename, a.text]), [['mail.eml', 'Subject: change the lock'], ['notes.MD', '# notes'], ['a.txt', 'plain']]);
  assert.deepEqual(r.notRead.map((a) => a.filename), ['shot.png', 'spec.pdf', 'old.msg', 'big.txt', 'gone.txt']);
  assert.equal(r.notRead.find((a) => a.filename === 'gone.txt').reason, 'read failed, status 404');
  assert.ok(c.calls.every((x) => x.method === 'GET'));
});

// @doppel:req R54 -- the text is capped at the size limit
test('text above the size limit is cut', async () => {
  const big = 'x'.repeat(ATTACHMENT_FILE_LIMIT + 50);
  const r = await readTextAttachments(client({ 1: ok(big) }, []), [{ id: '1', filename: 'a.txt' }]);
  assert.equal(r.text[0].text.length, ATTACHMENT_FILE_LIMIT);
  assert.equal(r.text[0].truncated, true);
});

// @doppel:req R54 -- readChangeRequest adds the attachment text and the notRead list, and an issue without attachments is unchanged
test('readChangeRequest returns attachmentText and notRead', async () => {
  const cr = await readChangeRequest('BIKE-1', { client: client({ 3: ok('block:gateway') }, [files[2], files[3]]) });
  assert.equal(cr.attachmentText, '[attachment a.txt]\nblock:gateway');
  assert.deepEqual(cr.notRead.map((a) => a.filename), ['shot.png']);
  const none = await readChangeRequest('BIKE-1', { client: client({}, undefined) });
  assert.equal(none.attachmentText, '');
  assert.deepEqual(none.notRead, []);
});

// @doppel:req R54 -- image and PDF are listed as not read with a reason, and readChangeRequest makes no write call
test('image and PDF are listed with a reason and readChangeRequest only reads', async () => {
  const c = client({ 3: ok('x') }, files.slice(2, 5));
  const cr = await readChangeRequest('BIKE-1', { client: c });
  assert.deepEqual(cr.notRead.map((a) => [a.filename, a.reason]), [['shot.png', 'file type not read'], ['spec.pdf', 'file type not read']]);
  assert.deepEqual(cr.attachmentsRead, [{ id: '3', filename: 'a.txt', truncated: false }]);
  assert.ok(c.calls.length > 0 && c.calls.every((x) => x.method === 'GET'));
});

// @doppel:req R54 -- every attachment text is quoted under its own file name, verbatim
test('attachmentText quotes each text under its file name', () => {
  assert.equal(attachmentText([{ filename: 'a.txt', text: 'one' }, { filename: 'b.md', text: '# two' }]), '[attachment a.txt]\none\n\n[attachment b.md]\n# two');
  assert.equal(attachmentText([]), '');
});
// @doppel:end block=context-actions
