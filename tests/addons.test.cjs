const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { JSDOM } = require('jsdom');

const read = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const source = read('addons.js');
const html = read('index.html');
const stamp = num => ({ toDate: () => new Date(num) });
const oneDay = 86400000;
const now = Date.now();

function tools(t) {
  const { window: w } = new JSDOM(html, { runScripts: 'outside-only' });
  t.after(() => w.close());
  const el = id => w.document.getElementById(id);
  const find = (selector, text) => [...w.document.querySelectorAll(selector)].find(e => e.textContent === text);
  const press = text => {
    const btn = find('button', text);
    assert.ok(btn, 'button ' + text);
    btn.click();
  };
  w.confirm = () => true;
  w.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  w.HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new w.Event('close')); };
  const downloads = [];
  w.URL.createObjectURL = blob => { downloads.push(blob); return 'blob:test'; };
  w.URL.revokeObjectURL = () => {};
  w.HTMLAnchorElement.prototype.click = () => {};
  const note = { id: 'a', title: 'A', content: 'line\nnow', attachments: [], folder: 'work',
    pinned: true, revision: 2, updatedAt: new Date(now) };
  const notes = [note];
  let draft = { ...note }, seq = 0, user = { uid: 'owner', email: 'user@example.org' }, session = 1;
  const docs = new Map();
  const status = [], copies = [], items = [], writes = [], queries = [];
  const snap = (key, data) => ({ id: key.split('/').at(-1), path: key, data: () => data, exists: () => data != null });
  const api = {
    db: {}, getSession: () => session, getUser: () => user, getSelectedNote: () => note,
    getDraft: () => draft, setDraft: values => { Object.assign(draft, values); },
    setAttachments(files) { draft.attachments = files; },
    getNotes: () => notes, getCommits: () => items, isAdmin: () => !!user,
    setStatus: text => status.push(text), createCopy: async (fields, options) => copies.push({ fields, options }),
    doc(ref, ...parts) { const p = parts.length ? parts.join('/') : ref + '/auto' + (++seq); return { path:p, id:p.split('/').at(-1) }; },
    collection: (_, ...parts) => parts.join('/'),
    query: (ref, ...filters) => ({ ref, ...Object.assign({}, ...filters) }),
    orderBy: key => ({ key }), where: (key, op, value) => ({ [op]: value }),
    limit: size => ({ size }), startAfter: after => ({ after }), serverTimestamp: () => stamp(now),
    async getDocs(req) {
      queries.push(req);
      let found = [...docs.entries()].filter(([p, data]) => p.slice(0,p.lastIndexOf('/')) === req.ref && data[req.key]);
      if (req.after) found = found.slice(found.findIndex(([key]) => key === req.after.path) + 1);
      return { docs: found.slice(0, req.size).map(([key, data]) => snap(key, data)) };
    },
    async getDoc(ref) { return snap(ref.path, docs.get(ref.path)); },
    async setDoc(ref, data) {
      writes.push(ref.path);
      docs.set(ref.path, data);
      if (ref.path.split('/').length === 2) notes.push({ ...data, id:ref.id, updatedAt:new Date(now) });
    },
    async runTransaction(db, fn) {
      await fn({
        get: api.getDoc,
        set(ref, data) { writes.push(ref.path); docs.set(ref.path, data); },
        update(ref, patch) {
          writes.push(ref.path);
          Object.assign(docs.get(ref.path), patch);
          Object.assign(notes.find(n => n.id === ref.id), patch);
        }
      });
    }
  };
  w.eval(source);
  const addons = w.installNoteAddons(api);
  addons.onAuth();
  addons.refresh();
  function logout() { session++; user = null; addons.onAuth(); }
  function uploadArchive(raw) {
    const input = w.document.querySelector('dialog[open] input[type=file]');
    Object.defineProperty(input, 'files', { value: [{ text: async () => raw }], configurable: true });
    input.dispatchEvent(new w.Event('change'));
  }
  const text = blob => new Promise((resolve, reject) => {
    const reader = new w.FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(blob);
  });
  return { w, el, find, press, api, docs, writes, items, addons, status, copies, downloads, queries, uploadArchive, text, logout };
}

test('history highlights changed lines, treats markup as text, and restores only on explicit action', async t => {
  const { w, el, api, items, addons, copies, press, writes } = tools(t);
  items.push({ titleSnapshot:'Before', contentSnapshot:'line\n<b>old</b>', ts:new Date(now), attachments: [] });
  el('commitList').append(w.document.createElement('li'));
  addons.onCommits();
  press('비교');
  assert.match(w.document.querySelector('.note-diff .removed').textContent, /Before/);
  assert.match(w.document.querySelector('.note-diff').textContent, /<b>old<\/b>/);
  assert.equal(w.document.querySelector('.note-diff b'), null);
  assert.match(w.document.querySelector('.note-diff').textContent, /\+ now/);
  press('새 노트로 복원');
  await nextTurn();
  assert.equal(copies[0].options.sourceId, 'a');
  assert.equal(copies[0].fields.content, 'line\n<b>old</b>');
  assert.equal(api.getDraft().title, 'A');
  press('비교');
  press('편집창에 불러오기');
  assert.equal(api.getDraft().title, 'Before');
  assert.equal(writes.length, 0);
});

test('pasted images stage only at commit and versioned bytes stay downloadable after removal', async t => {
  const { w, el, press, api, docs, writes, addons, downloads, text } = tools(t);
  const paste = new w.Event('paste', { cancelable:true });
  paste.clipboardData = { files:[new w.File(['image bytes'], 'screen.png', { type:'image/png' })] };
  el('editor').dispatchEvent(paste);
  assert.ok(paste.defaultPrevented);
  for (let i = 0; i < 30 && !api.getDraft().attachments.length; i++) await nextTurn();
  const files = api.getDraft().attachments;
  assert.equal(files.length, 1);
  const work = await addons.prepareAttachments('a', files);
  assert.equal(writes.length, 0);
  await api.runTransaction(api.db, async tx => work.stage(tx));
  await work.finish();
  assert.equal(writes.length, 1);
  assert.ok(writes[0].startsWith('notes/a/commits/part-'));
  assert.equal(docs.get(writes[0]).ts, undefined);
  press('제거');
  assert.equal(api.getDraft().attachments.length, 0);
  assert.equal(docs.size, 1);
  api.setAttachments(files);
  addons.refresh();
  press('다운로드');
  await nextTurn();
  assert.equal(await text(downloads[0]), 'image bytes');
  await addons.copyAttachments('a','copy',files);
  assert.match(writes[1], /^notes\/copy\/commits\/part-/);
});

test('admin filters scan additional pages and exclude expired deleted notes', async t => {
  const { w, docs, press, queries, logout } = tools(t);
  for (let i=0; i<=50; i++) docs.set('admin_commits/c'+i, {
    actorEmail:'USER@example.org', ts:stamp(now), titleSnapshot:i===50?'Saved target':'no match'
  });
  docs.set('audit_logs/a', { actorEmail:'user@example.org', deletedAt:stamp(now - oneDay), noteTitle:'Deleted target' });
  docs.set('audit_logs/b', { actorEmail:'user@example.org', deletedAt:stamp(now - 8 * oneDay), noteTitle:'Old target' });
  const box = w.document.querySelector('.admin-results');
  const [who, words] = w.document.querySelectorAll('#adminTools input');
  who.value = 'user';
  words.value = 'target';
  press('기록 검색');
  await nextTurn();
  assert.match(box.textContent, /Deleted target/);
  assert.doesNotMatch(box.textContent, /Saved target|Old target/);
  press('다음 기록 검색');
  await nextTurn();
  assert.match(box.textContent, /Saved target/);
  assert.ok(queries.at(-1).after);
  assert.ok(queries.every(q => q.size === 50));
  logout();
  assert.equal(box.textContent, '');
  assert.equal(who.value, '');
});

test('backup contains saved versions, omitted drafts, and confirms restore only into fresh documents', async t => {
  const { w, api, docs, downloads, writes, uploadArchive, press, text } = tools(t);
  docs.set('notes/a/commits/first', { titleSnapshot:'A', contentSnapshot:'first', ts:stamp(now - oneDay) });
  api.setDraft({ content:'unsaved' });
  press('백업 · 복원');
  press('JSON 전체 백업');
  await nextTurn();
  const raw = await text(downloads[0]);
  const archive = JSON.parse(raw);
  assert.equal(archive.notes[0].folder, 'work');
  assert.equal(archive.notes[0].content, 'line\nnow');
  assert.equal(archive.notes[0].versions[0].contentSnapshot, 'first');
  uploadArchive(raw);
  await nextTurn();
  assert.equal(writes.length, 0);
  w.confirm = () => false;
  press('새 노트로 복원');
  await nextTurn();
  assert.equal(writes.length, 0);
  w.confirm = () => true;
  press('새 노트로 복원');
  await nextTurn();
  assert.ok(writes.length >= 3);
  assert.ok(writes.every(p => p.split('/')[1] !== 'a'));
  const restored = docs.get(writes[0]);
  assert.equal(restored.trashedAt, null);
  assert.equal(restored.pinned, true);
  assert.equal(restored.title, 'A');
  assert.equal(restored.ownerUid, 'owner');
  uploadArchive(raw);
  await nextTurn();
  assert.match(w.document.querySelector('dialog[open]').textContent, /복원할 노트 0개/);
});

test('a removed attachment and its old folder survive backup, validation and import', async t => {
  const { w, docs, downloads, writes, uploadArchive, press, text } = tools(t);
  const file = { id:w.crypto.randomUUID(), name:'archived.txt', type:'text/plain', chunks:1, size:3 };
  const part = '/commits/part-' + file.id + '-0';
  docs.set('notes/a' + part, { kind:'part', bytes:'YWJj' });
  docs.set('notes/a/commits/old', { titleSnapshot:'Old', contentSnapshot:'Then', ts:stamp(now - oneDay),
    folder:'former folder', pinned:false, attachments:[file] });
  press('백업 · 복원');
  press('JSON 전체 백업');
  await nextTurn();
  const raw = await text(downloads[0]);
  const archive = JSON.parse(raw);
  assert.deepEqual(archive.notes[0].parts[file.id], ['YWJj']);
  archive.notes[0].parts = {};
  uploadArchive(JSON.stringify(archive));
  await nextTurn();
  assert.match(w.document.querySelector('dialog[open]').textContent, /첨부 조각이 누락/);
  assert.equal(writes.length, 0);
  uploadArchive(raw);
  await nextTurn();
  press('새 노트로 복원');
  await nextTurn();
  const copy = writes[0];
  assert.equal(docs.get(copy).attachments.length, 0);
  assert.equal(docs.get(copy + part).bytes, 'YWJj');
  const historic = writes.map(key => docs.get(key)).find(item => item.titleSnapshot === 'Old');
  assert.equal(historic.folder, 'former folder');
  assert.equal(historic.pinned, false);
  assert.equal(historic.attachments[0].id, file.id);
});

test('attachment size and count violations stop before opening a write transaction', async t => {
  const { w, addons, writes } = tools(t);
  const file = { id:w.crypto.randomUUID(), name:'big.bin', type:'', chunks:9, size:4 * 1024 * 1024 + 1 };
  await assert.rejects(addons.prepareAttachments('a', [file]), /4 MiB/);
  await assert.rejects(addons.prepareAttachments('a', Array(9).fill(file)), /최대 8개/);
  assert.equal(writes.length, 0);
});
