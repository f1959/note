const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { setImmediate: nextTurn } = require('node:timers/promises');
const { JSDOM } = require('jsdom');

const read = name => readFileSync(join(__dirname, '..', name), 'utf8');
const html = read('index.html');
// Replace the CDN imports with local doubles. No scripts or resources are fetched.
const script = read('main.js').replace(/^import\s*\{[^}]*\}\s*from\s*'https:[^']+';/gm, '');

async function openEditor(t, { emitOnCreate = true } = {}) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only' });
  t.after(() => window.close());
  const el = id => window.document.getElementById(id);
  const auth = { currentUser: { uid: 'u1', email: 'a@example.org' } };
  const records = { a: { title: 'A', content: 'saved A' }, b: { title: 'B', content: 'saved B' } };
  const listeners = new Map();
  const writes = [];
  const emit = () => listeners.get('notes')({
    docs: Object.entries(records).map(([id, value]) => ({ id, data: () => value }))
  });
  let authChanged;
  const sdk = {
    initializeApp() {}, getAuth: () => auth, getFirestore: () => ({}),
    onAuthStateChanged(_, listener) { authChanged = listener; },
    getDocs: async () => ({ empty: false }),
    collection: (_, ...parts) => parts.join('/'),
    doc(ref, ...parts) {
      const path = parts.length ? parts.join('/') : ref + '/new';
      return { id: path.split('/').at(-1), path };
    },
    query: path => path, where() {}, orderBy() {}, limit() {}, serverTimestamp() {},
    onSnapshot(path, listener) {
      listeners.set(path, listener);
      return () => listeners.delete(path);
    },
    async setDoc(ref, data) {
      records[ref.id] = data;
      if (emitOnCreate) emit();
    },
    async addDoc(path, data) { writes.push({ path, data }); },
    async deleteDoc({ path }) { writes.push({ path, deleted: true }); },
    writeBatch() {
      const pending = [];
      return {
        update({ path }, data) { pending.push({ path, data }); },
        set({ path }, data) { pending.push({ path, data }); },
        delete({ path }) { pending.push({ path, deleted: true }); },
        async commit() { await nextTurn(); writes.push(...pending); }
      };
    }
  };
  window.confirm = () => true;
  window.prompt = () => 'C';
  window.Function(...Object.keys(sdk), script)(...Object.values(sdk));
  await authChanged(auth.currentUser);
  emit();
  function select(title) {
    [...el('noteList').querySelectorAll('strong')].find(row => row.textContent === title).click();
  }
  function edit(id, value) {
    el(id).value = value;
    el(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  return { window, el, records, emit, edit, select, writes, auth, authChanged };
}

test('unrelated snapshots and note switches preserve an unsaved title and body', async t => {
  const { el, records, edit, emit, select } = await openEditor(t);
  edit('noteTitleInput', 'New title');
  edit('editor', 'Draft A');
  edit('messageInput', 'A only');
  records.b.content = 'Remote B';
  emit();
  assert.equal(el('editor').value, 'Draft A');
  select('B');
  assert.equal(el('editor').value, 'Remote B');
  assert.equal(el('messageInput').value, '');
  select('A');
  assert.equal(el('noteTitleInput').value, 'New title');
  assert.equal(el('editor').value, 'Draft A');
  assert.equal(el('messageInput').value, 'A only');
});

test('switching to B during deletion removes only A and leaves B open', async t => {
  const { el, select, writes } = await openEditor(t);
  el('deleteNoteBtn').click();
  select('B');
  await nextTurn();
  assert.deepEqual(writes.filter(w => w.deleted).map(w => w.path), ['notes/a']);
  assert.equal(writes.find(w => w.path.startsWith('audit_logs')).data.noteId, 'a');
  assert.equal(el('editor').value, 'saved B');
});

for (const timing of ['before', 'after']) {
  test(`snapshot ${timing} create completion selects the new note for editing`, async t => {
    const { el, emit, edit, writes } = await openEditor(t, { emitOnCreate: timing === 'before' });
    el('newNoteBtn').click();
    await nextTurn();
    if (timing === 'after') emit();
    assert.equal(el('noteList').querySelector('li.active strong').textContent, 'C');
    assert.equal(el('noteTitleInput').value, 'C');
    assert.equal(el('editor').value, '');
    edit('editor', 'First edit');
    el('commitBtn').click();
    await nextTurn();
    assert.equal(writes.find(w => w.path === 'notes/new').data.content, 'First edit');
  });
}

test('switching while saving keeps the same note and content in both histories', async t => {
  const { el, edit, select, writes } = await openEditor(t);
  edit('noteTitleInput', 'Edited A');
  edit('editor', 'Draft A');
  el('commitBtn').click();
  select('B');
  await nextTurn();
  const history = writes.find(w => w.path.startsWith('notes/a/commits/')).data;
  const admin = writes.find(w => w.path === 'admin_commits').data;
  assert.equal(admin.noteId, 'a');
  for (const entry of [history, admin]) {
    assert.equal(entry.titleSnapshot, 'Edited A');
    assert.equal(entry.contentSnapshot, 'Draft A');
  }
  assert.equal(el('editor').value, 'saved B');
});

test('declining a concurrent edit conflict keeps the draft and skips the write', async t => {
  const { window, el, edit, records, emit, writes } = await openEditor(t);
  edit('editor', 'Draft A');
  records.a.content = 'Remote A';
  emit();
  window.confirm = t.mock.fn(() => false);
  el('commitBtn').click();
  await nextTurn();
  assert.equal(window.confirm.mock.callCount(), 1);
  assert.equal(el('editor').value, 'Draft A');
  assert.equal(writes.length, 0);
});

test('a remote deletion leaves the edited copy available without writing it back', async t => {
  const { el, records, edit, emit, writes, select } = await openEditor(t);
  edit('editor', 'Unsaved work');
  delete records.a;
  emit();
  select('B');
  select('A');
  assert.equal(el('editor').value, 'Unsaved work');
  el('commitBtn').click();
  await nextTurn();
  assert.equal(writes.length, 0);
  el('deleteNoteBtn').click();
  await nextTurn();
  assert.equal(writes.length, 0);
  assert.equal(el('editor').value, 'saved B');
});

test('typing during a pending commit keeps the newer edit separate from the saved version', async t => {
  const { el, edit, select, writes } = await openEditor(t);
  edit('editor', 'First version');
  el('commitBtn').click();
  edit('editor', 'Second version');
  await nextTurn();
  assert.equal(writes.find(w => w.path === 'notes/a').data.content, 'First version');
  assert.equal(writes.find(w => w.path === 'admin_commits').data.contentSnapshot, 'First version');
  select('B');
  select('A');
  assert.equal(el('editor').value, 'Second version');
});

test('signing out clears the editor and discards drafts before the next login', async t => {
  const { el, edit, auth, authChanged, emit } = await openEditor(t);
  edit('editor', 'Private draft');
  const user = auth.currentUser;
  auth.currentUser = null;
  await authChanged(null);
  assert.equal(el('editor').value, '');
  auth.currentUser = user;
  await authChanged(user);
  emit();
  assert.equal(el('editor').value, 'saved A');
});
