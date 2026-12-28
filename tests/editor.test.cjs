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

const timestamp = (ms = Date.now()) => ({ toDate: () => new Date(ms) });
async function openEditor(t, { emitOnCreate = true, uid = 'u1', email = 'a@example.org', storage = {}, beforeRetry, addons } = {}) {
  const { window } = new JSDOM(html, { runScripts: 'outside-only', url: 'https://notes.invalid/' });
  t.after(() => window.close());
  window.HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  window.HTMLDialogElement.prototype.close = function () {
    this.open = false;
    this.dispatchEvent(new window.Event('close'));
  };
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  if (addons === true) window.eval(read('addons.js'));
  else if (addons) window.installNoteAddons = addons;
  const el = id => window.document.getElementById(id);
  const auth = { currentUser: uid ? { uid, email } : null };
  const signIn = t.mock.fn(async () => {});
  const reauthenticate = t.mock.fn(async user => ({ user }));
  const changePassword = t.mock.fn(async () => {});
  const records = { a: { title: 'A', content: 'saved A', ownerUid: uid }, b: { title: 'B', content: 'saved B', ownerUid: uid } };
  const listeners = new Map();
  const writes = [];
  const emit = () => listeners.get('notes')({
    docs: Object.entries(records).map(([id, value]) => ({ id, data: () => value }))
  });
  let authChanged, generated = 0;
  const sdk = {
    Timestamp: { fromDate: d => timestamp(+d) }, getDoc() {},
    initializeApp() {}, getAuth: () => auth, getFirestore: () => ({}),
    signInWithEmailAndPassword: signIn,
    EmailAuthProvider: { credential: (email, password) => ({ email, password }) },
    reauthenticateWithCredential: reauthenticate, updatePassword: changePassword,
    onAuthStateChanged(_, listener) { authChanged = listener; },
    getDocs: async () => ({ empty: false, docs: [] }),
    collection: (_, ...parts) => parts.join('/'),
    doc(ref, ...parts) {
      const path = parts.length ? parts.join('/') : ref === 'notes' ? 'notes/new' : ref + '/entry' + (++generated);
      return { id: path.split('/').at(-1), path };
    },
    query: path => path, where() {}, orderBy() {}, limit() {}, startAfter() {}, serverTimestamp: () => timestamp(),
    onSnapshot(path, listener) {
      listeners.set(path, listener);
      return () => listeners.delete(path);
    },
    async setDoc(ref, data) {
      records[ref.id] = data;
      if (emitOnCreate) emit();
    },
    async addDoc(path, data) { writes.push({ path, data }); },
    async runTransaction(_, callback) {
      await nextTurn();
      for (let attempt = 0; ; attempt++) {
        const pending = [];
        await callback({
          async get({ id }) {
            assert.equal(pending.length, 0, 'Firestore requires all transaction reads before writes');
            const value = records[id];
            return { id, exists: () => !!value, data: () => value };
          },
          update({ path }, data) { pending.push({ path, data }); },
          set({ path }, data) { pending.push({ path, data }); }
        });
        if (!attempt && beforeRetry) { beforeRetry(records); continue; }
        writes.push(...pending);
        for (const { path, data } of pending) {
          if (/^notes\/[^/]+$/.test(path)) Object.assign(records[path.split('/')[1]], data);
        }
        emit();
        return;
      }
    }
  };
  window.confirm = () => true;
  window.prompt = () => 'C';
  window.Function(...Object.keys(sdk), script)(...Object.values(sdk));
  await authChanged(auth.currentUser);
  if (auth.currentUser) emit();
  function select(title) {
    [...el('noteList').querySelectorAll('strong')].find(row => row.textContent === title).click();
  }
  function edit(id, value) {
    el(id).value = value;
    el(id).dispatchEvent(new window.Event('input', { bubbles: true }));
  }
  function view(name) { el('noteViews').querySelector('[data-view="' + name + '"]').click(); }
  function filterFolder(value) {
    el('folderFilter').value = value;
    assert.equal(el('folderFilter').value, value);
    el('folderFilter').dispatchEvent(new window.Event('change'));
  }
  return { window, el, records, emit, edit, select, writes, auth, authChanged, signIn, reauthenticate, changePassword, view, listeners, filterFolder };
}

test('login requires an explicit password even when the form is submitted without native validation', async t => {
  const { el, edit, window, signIn } = await openEditor(t, { uid: null });
  const form = el('loginForm');
  const password = el('passwordInput');
  assert.equal(password.type, 'password');
  assert.equal(password.autocomplete, 'current-password');
  assert.ok(password.required && el('emailInput').required);
  assert.equal(password.value, '');
  assert.equal(el('emailInput').value, '');
  for (const account of ['reader', 'admin']) {
    edit('emailInput', account);
    assert.equal(form.checkValidity(), false);
    el('loginBtn').click();
    const submit = new window.Event('submit', { bubbles: true, cancelable: true });
    form.dispatchEvent(submit);
    assert.equal(submit.defaultPrevented, true);
    assert.match(el('loginStatus').textContent, /비밀번호/);
  }
  edit('emailInput', '   ');
  edit('passwordInput', 'entered');
  el('loginBtn').click();
  await nextTurn();
  assert.equal(signIn.mock.callCount(), 0);
});

for (const [account, expected] of [
  ['  ReAder  ', 'reader@f1959.com'],
  ['  User@Example.ORG  ', 'user@example.org'],
  ['ADMIN', 'admin@f1959.com']
]) {
  test('login normalizes ' + expected + ' and forwards the entered password unchanged only once', async t => {
    const { el, edit, auth, signIn, window } = await openEditor(t, { uid: null });
    const pending = Promise.withResolvers();
    signIn.mock.mockImplementation(() => pending.promise);
    edit('emailInput', account);
    edit('passwordInput', '  Fixture Text  ');
    el('loginBtn').click();
    assert.ok(el('loginBtn').disabled);
    assert.ok(el('emailInput').readOnly && el('passwordInput').readOnly);
    el('loginForm').dispatchEvent(new window.Event('submit', { cancelable: true }));
    assert.equal(signIn.mock.callCount(), 1);
    const [client, email, password] = signIn.mock.calls[0].arguments;
    assert.equal(client, auth);
    assert.equal(email, expected);
    assert.equal(password, '  Fixture Text  ');
    pending.resolve();
    await nextTurn();
    assert.equal(el('passwordInput').value, '');
    assert.equal(el('emailInput').value, '');
    assert.equal(el('loginStatus').textContent, '');
    assert.equal(el('loginBtn').disabled, false);
    assert.equal(el('passwordInput').readOnly, false);
    assert.equal(el('emailInput').readOnly, false);
  });
}

test('failed logins clear the password, allow retry and hide account-specific Firebase errors', async t => {
  const { el, edit, signIn } = await openEditor(t, { uid: null });
  edit('emailInput', 'reader');
  const messages = [];
  for (const code of ['auth/user-not-found', 'auth/wrong-password']) {
    signIn.mock.mockImplementation(async () => {
      throw Object.assign(new Error('Private provider detail ' + code), { code });
    });
    edit('passwordInput', 'Fixture Text');
    el('loginBtn').click();
    await nextTurn();
    const message = el('loginStatus').textContent;
    assert.ok(message);
    assert.doesNotMatch(message, /Private provider detail|auth\/|Fixture Text/);
    messages.push(message);
    assert.equal(el('emailInput').value, 'reader');
    assert.equal(el('passwordInput').value, '');
    assert.equal(el('passwordInput').readOnly, false);
    assert.equal(el('loginBtn').disabled, false);
  }
  assert.equal(signIn.mock.callCount(), 2);
  assert.equal(messages[0], messages[1]);
});

function enterPasswordFields(el, current, next, confirm = next) {
  el('currentPassword').value = current;
  el('newPassword').value = next;
  el('confirmPassword').value = confirm;
}

function verifyClearedPasswords(el) {
  for (const id of ['currentPassword', 'newPassword', 'confirmPassword']) assert.equal(el(id).value, '');
}

for (const id of ['ordinary', 'admin']) {
  test(id + ' changes only their own password after reauthentication and keeps unsaved work', async t => {
    const email = id + '@f1959.com';
    const { el, edit, window, auth, changePassword, reauthenticate, signIn, writes } = await openEditor(t, { email });
    edit('editor', 'Draft must remain');
    const storage = JSON.stringify(window.localStorage);
    assert.equal(el('accountName').textContent, id);
    el('passwordBtn').click();
    assert.ok(el('passwordDialog').open);
    assert.ok(el('passwordHelp').textContent.includes(id));
    assert.equal(el('passwordAccount').value, email);
    assert.equal(el('passwordAccount').readOnly, true);
    assert.equal(el('currentPassword').autocomplete, 'current-password');
    assert.equal(el('newPassword').autocomplete, 'new-password');
    for (const field of ['currentPassword', 'newPassword', 'confirmPassword']) {
      assert.equal(el(field).type, 'password');
      assert.ok(el(field).required);
    }
    el('passwordAccount').value = 'unrelated@example.org';
    const old = '  Old fixture  ', next = '  새 암호 Fixture  ';
    enterPasswordFields(el, old, next);
    el('passwordSubmit').click();
    await nextTurn();
    assert.equal(reauthenticate.mock.callCount(), 1);
    const [verifiedAccount, credential] = reauthenticate.mock.calls[0].arguments;
    assert.equal(verifiedAccount, auth.currentUser);
    assert.equal(credential.email, email);
    assert.equal(credential.password, old);
    assert.equal(changePassword.mock.callCount(), 1);
    const [updatedAccount, updatedValue] = changePassword.mock.calls[0].arguments;
    assert.equal(updatedAccount, auth.currentUser);
    assert.equal(updatedValue, next);
    assert.equal(signIn.mock.callCount(), 0);
    assert.equal(writes.length, 0);
    assert.equal(JSON.stringify(window.localStorage), storage);
    assert.equal(el('editor').value, 'Draft must remain');
    assert.equal(el('passwordDialog').open, false);
    assert.match(el('appStatus').textContent, /비밀번호를 변경했습니다/);
    verifyClearedPasswords(el);
  });
}

test('empty, repeated, short, identifier-based and mistyped password changes never reach Firebase', async t => {
  const { el, reauthenticate, changePassword } = await openEditor(t, { email: 'ordinary@f1959.com' });
  el('passwordBtn').click();
  for (const [current, next, confirm] of [
    ['','New fixture'], ['Old fixture',''], ['Old fixture','       '], ['Old fixture','short'],
    ['Old fixture','Old fixture'], ['Old fixture','Ordinary'], ['Old fixture','ordinary@f1959.com'],
    ['Old fixture','New fixture','New fixture ']
  ]) {
    enterPasswordFields(el, current, next, confirm);
    el('passwordSubmit').click();
    assert.ok(!el('passwordForm').checkValidity() || el('passwordError').textContent);
    assert.equal(el('passwordDialog').open, true);
  }
  await nextTurn();
  assert.equal(reauthenticate.mock.callCount(), 0);
  assert.equal(changePassword.mock.callCount(), 0);
});

test('cancel, escape, page exit and logout clear all password fields without changing credentials', async t => {
  const { el, window, auth, authChanged, reauthenticate, changePassword } = await openEditor(t);
  for (const exit of ['cancel', 'escape', 'pagehide', 'logout']) {
    el('passwordBtn').click();
    verifyClearedPasswords(el);
    enterPasswordFields(el, 'Old fixture', 'New fixture');
    if (exit === 'cancel') el('passwordCancel').click();
    if (exit === 'escape') el('passwordDialog').dispatchEvent(new window.Event('cancel', { cancelable: true }));
    if (exit === 'pagehide') window.dispatchEvent(new window.Event('pagehide'));
    if (exit === 'logout') {
      auth.currentUser = null;
      await authChanged(null);
    }
    assert.equal(el('passwordDialog').open, false);
    verifyClearedPasswords(el);
    assert.equal(el('passwordAccount').value, '');
  }
  assert.equal(el('accountName').textContent, '');
  assert.ok(el('passwordBtn').disabled);
  assert.equal(reauthenticate.mock.callCount(), 0);
  assert.equal(changePassword.mock.callCount(), 0);
});

test('reauthentication failure cannot update, clears secrets, masks details, and allows another attempt', async t => {
  const { el, reauthenticate, changePassword } = await openEditor(t);
  const failure = Object.assign(new Error('private provider detail'), {code:'auth/invalid-credential'});
  reauthenticate.mock.mockImplementationOnce(async () => { throw failure; });
  el('passwordBtn').click();
  enterPasswordFields(el, 'Old fixture', 'New fixture');
  el('passwordSubmit').click();
  await nextTurn();
  assert.match(el('passwordError').textContent, /현재 비밀번호/);
  assert.doesNotMatch(el('passwordError').textContent, /private|fixture|auth\//);
  assert.ok(el('passwordDialog').open);
  assert.equal(changePassword.mock.callCount(), 0);
  verifyClearedPasswords(el);
  enterPasswordFields(el, 'Right fixture', 'New fixture');
  el('passwordSubmit').click();
  await nextTurn();
  assert.equal(changePassword.mock.callCount(), 1);
});

test('duplicate submits, escape during a request, and network uncertainty never cause a second write', async t => {
  const { el, window, reauthenticate, changePassword } = await openEditor(t);
  const pending = Promise.withResolvers();
  changePassword.mock.mockImplementation(() => pending.promise);
  el('passwordBtn').click();
  enterPasswordFields(el, 'Old fixture', 'New fixture');
  el('passwordSubmit').click();
  el('passwordForm').dispatchEvent(new window.Event('submit', {cancelable:true}));
  await nextTurn();
  assert.ok(el('passwordCancel').disabled && el('passwordSubmit').disabled);
  el('passwordDialog').dispatchEvent(new window.Event('cancel', {cancelable:true}));
  assert.ok(el('passwordDialog').open);
  pending.reject(Object.assign(new Error('detail'),{code:'auth/network-request-failed'}));
  await nextTurn();
  assert.equal(reauthenticate.mock.callCount(), 1);
  assert.equal(changePassword.mock.callCount(), 1);
  assert.match(el('passwordError').textContent, /변경 여부를 확인하지 못했습니다/);
  assert.ok(!el('passwordCancel').disabled);
  verifyClearedPasswords(el);
});

test('a different account or a new session during reauthentication cancels the pending password change', async t => {
  const { auth, authChanged, el, reauthenticate, changePassword } = await openEditor(t);
  const first = auth.currentUser;
  const pending = Promise.withResolvers();
  reauthenticate.mock.mockImplementation(() => pending.promise);
  el('passwordBtn').click();
  enterPasswordFields(el, 'Old fixture', 'New fixture');
  el('passwordSubmit').click();
  auth.currentUser = { uid: 'other', email: 'other@example.org' };
  await authChanged(auth.currentUser);
  assert.ok(!el('passwordDialog').open);
  verifyClearedPasswords(el);
  el('passwordBtn').click();
  pending.resolve({ user: first });
  await nextTurn();
  assert.equal(changePassword.mock.callCount(), 0);
  assert.ok(el('passwordDialog').open);
  assert.equal(el('passwordAccount').value, 'other@example.org');
});

test('reauthentication returning a different UID never updates a password', async t => {
  const { el, reauthenticate, changePassword } = await openEditor(t);
  reauthenticate.mock.mockImplementation(async () => ({ user: { uid: 'other' } }));
  el('passwordBtn').click();
  enterPasswordFields(el, 'Old fixture', 'New fixture');
  el('passwordSubmit').click();
  await nextTurn();
  assert.equal(changePassword.mock.callCount(), 0);
  assert.equal(el('passwordDialog').open, false);
  verifyClearedPasswords(el);
});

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

test('switching to B while moving A to trash leaves B open and untouched', async t => {
  const { el, select, writes, records } = await openEditor(t);
  el('deleteNoteBtn').click();
  select('B');
  await nextTurn();
  assert.ok(records.a.trashedAt);
  assert.equal(records.b.trashedAt, undefined);
  assert.equal(records.a.content, 'saved A');
  assert.equal(writes.find(w => w.path.startsWith('audit_logs')).data.type, 'note_trashed');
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
  const { el, edit, auth, authChanged, emit, window } = await openEditor(t);
  edit('editor', 'Private draft');
  assert.ok(window.localStorage.length);
  const user = auth.currentUser;
  auth.currentUser = null;
  await authChanged(null);
  assert.equal(el('editor').value, '');
  assert.equal(window.localStorage.length, 0);
  auth.currentUser = user;
  await authChanged(user);
  emit();
  assert.equal(el('editor').value, 'saved A');
});

test('draft fields survive reopening, stay account scoped, and clear after save', async t => {
  const first = await openEditor(t);
  first.edit('editor', 'Recovered draft');
  first.edit('folderInput', '설계');
  first.edit('messageInput', 'Change message');
  first.el('pinNoteBtn').click();
  const storage = { ...first.window.localStorage };
  const other = await openEditor(t, { storage, uid: 'u2' });
  assert.equal(other.el('editor').value, 'saved A');
  other.edit('editor', 'Other account');
  await other.authChanged(null);
  const reopened = await openEditor(t, { storage: { ...other.window.localStorage } });
  assert.equal(reopened.el('editor').value, 'Recovered draft');
  assert.equal(reopened.el('folderInput').value, '설계');
  assert.equal(reopened.el('messageInput').value, 'Change message');
  assert.equal(reopened.el('pinNoteBtn').getAttribute('aria-pressed'), 'true');
  reopened.el('commitBtn').click();
  await nextTurn();
  assert.equal(reopened.window.localStorage.length, 0);
  assert.equal(reopened.records.a.revision, 1);
  assert.equal(reopened.records.a.pinned, true);
  assert.equal(reopened.records.a.folder, '설계');
});

test('storage quota failures keep the draft editable in the current tab', async t => {
  const { window, edit, el, select } = await openEditor(t);
  window.Storage.prototype.setItem = () => { throw new Error('quota'); };
  edit('editor', 'Memory only');
  assert.equal(el('draftStatus').dataset.warning, 'true');
  select('B');
  select('A');
  assert.equal(el('editor').value, 'Memory only');
});

test('signing out while saving prevents a late transaction and stale editor updates', async t => {
  const { auth, authChanged, el, edit, writes, window } = await openEditor(t);
  edit('editor', 'Do not leak');
  el('commitBtn').click();
  auth.currentUser = null;
  await authChanged(null);
  await nextTurn();
  assert.equal(writes.length, 0);
  assert.equal(window.localStorage.length, 0);
  assert.equal(el('appStatus').textContent, '');
  assert.equal(el('editor').value, '');
});

test('without optional tools a text edit retains existing attachments', async t => {
  const { records, emit, edit, el } = await openEditor(t);
  records.a.attachments = [{ id: 'preserved' }];
  emit();
  edit('editor', 'New body');
  el('commitBtn').click();
  await nextTurn();
  assert.equal(records.a.content, 'New body');
  assert.equal(records.a.attachments[0].id, 'preserved');
});

for (const changed of ['content', 'title', 'revision']) {
  test('an unseen server ' + changed + ' change stops the transaction, retaining the draft', async t => {
    const { el, edit, records, writes } = await openEditor(t);
    edit('editor', 'Local work');
    records.a[changed] = changed === 'revision' ? 1 : 'Remote work';
    el('commitBtn').click();
    await nextTurn();
    assert.equal(writes.length, 0);
    assert.equal(el('editor').value, 'Local work');
    assert.match(el('appStatus').textContent, /중단/);
    assert.equal(el('commitBtn').disabled, false);
  });
}

test('accepting an observed conflict preserves both original and new content', async t => {
  const { el, edit, records, emit, writes } = await openEditor(t);
  edit('editor', 'Local work');
  Object.assign(records.a, { content: 'Remote work', revision: 9 });
  emit();
  assert.equal(el('originalBtn').hidden, false);
  el('commitBtn').click();
  await nextTurn();
  const history = writes.filter(w => w.path.startsWith('notes/a/commits/'));
  assert.deepEqual(history.map(w => w.data.contentSnapshot), ['Remote work', 'Local work']);
  assert.equal(records.a.revision, 10);
});

test('a retry after overwrite approval cannot overwrite a newer revision', async t => {
  const beforeRetry = records => Object.assign(records.a, { revision: 3, content: 'Third version' });
  const { el, edit, records, emit, writes } = await openEditor(t, { beforeRetry });
  edit('editor', 'Local work');
  Object.assign(records.a, { content: 'Second version', revision: 2 });
  emit();
  el('commitBtn').click();
  await nextTurn();
  assert.equal(writes.length, 0);
  assert.equal(records.a.content, 'Third version');
  assert.equal(el('editor').value, 'Local work');
});

test('saving a conflicting draft as a copy never updates the existing note', async t => {
  const { el, edit, records, emit, select } = await openEditor(t);
  edit('editor', 'Local work');
  records.a.content = 'Remote work';
  emit();
  el('saveCopyBtn').click();
  await nextTurn();
  assert.equal(records.new.content, 'Local work');
  assert.equal(records.a.content, 'Remote work');
  assert.equal(el('noteTitleInput').value, 'A (사본)');
  select('A');
  el('discardDraftBtn').click();
  assert.equal(el('editor').value, 'Remote work');
});

test('trash is read-only and restoration preserves contents, attachments and history', async t => {
  const { el, records, emit, view, writes } = await openEditor(t);
  records.a.attachments = [{ id: 'file1' }];
  emit();
  el('deleteNoteBtn').click();
  await nextTurn();
  view('trash');
  assert.equal(el('editor').value, 'saved A');
  assert.equal(el('editor').readOnly, true);
  assert.equal(el('commitBtn').disabled, true);
  assert.equal(el('restoreNoteBtn').disabled, false);
  el('restoreNoteBtn').click();
  await nextTurn();
  assert.equal(records.a.trashedAt, null);
  assert.equal(records.a.revision, 2);
  assert.equal(records.a.attachments[0].id, 'file1');
  assert.equal(writes.filter(w => w.path.includes('/commits/')).length, 0);
  assert.equal(writes.filter(w => w.path.startsWith('audit_logs/')).length, 1);
  view('all');
  assert.equal(el('editor').readOnly, false);
});

test('expired notes cannot be restored and notes being purged disappear', async t => {
  const { el, emit, records, view, writes } = await openEditor(t);
  records.a.trashedAt = timestamp(Date.now() - 7 * 86400000);
  emit();
  view('trash');
  assert.equal(el('restoreNoteBtn').disabled, true);
  el('restoreNoteBtn').click();
  await nextTurn();
  assert.equal(writes.length, 0);
  records.a.purgeStartedAt = timestamp();
  emit();
  assert.equal(el('noteList').children.length, 0);
  assert.equal(el('editor').value, '');
});

test('search covers title and body, and pinned notes and folders filter independently', async t => {
  const { el, edit, view, records, emit, filterFolder } = await openEditor(t);
  Object.assign(records.b, { title: 'Flagged', content: 'Unique content', pinned: true, folder: 'R&D' });
  emit();
  assert.equal(el('noteList').querySelector('strong').textContent, 'Flagged');
  edit('noteSearch', 'flag');
  assert.equal(el('noteList').children.length, 1);
  edit('noteSearch', 'UNIQUE');
  assert.equal(el('editor').value, 'Unique content');
  view('pinned');
  assert.equal(el('noteList').children.length, 1);
  view('all');
  filterFolder('/R&D');
  assert.equal(el('noteList').children.length, 1);
  assert.equal(el('noteList').querySelector('button').getAttribute('aria-current'), 'true');
});

test('folder rename updates the visible and hidden members exactly once, leaving trash and siblings alone', async t => {
  const { el, emit, edit, records, view, filterFolder, writes } = await openEditor(t, { addons: true });
  Object.assign(records.a, { folder: 'Old', pinned: true, revision: 3, attachments: [{ id: 'keep' }] });
  records.b.folder = 'Old';
  records.c = { ...records.b, title: 'C', pinned: true };
  records.d = { ...records.b, title: 'D', trashedAt: timestamp() };
  records.e = { ...records.b, title: 'E', folder: 'Old 2' };
  const before = { ...records.a };
  emit();
  view('pinned');
  filterFolder('/Old');
  edit('noteSearch', 'saved A');
  assert.equal(el('noteList').children.length, 1);
  el('renameFolderBtn').click();
  assert.ok(el('renameFolderDialog').open);
  assert.equal(el('renameFolderInput').value, 'Old');
  assert.match(el('renameFolderInfo').textContent, /3개/);
  edit('renameFolderInput', '  ' + '새 폴더'.normalize('NFD') + '  ');
  el('renameFolderSubmit').click();
  assert.equal(el('renameFolderDialog').open, false);
  assert.ok(el('renameFolderBtn').disabled && el('deleteFolderBtn').disabled);
  el('renameFolderSubmit').click();
  el('renameFolderBtn').click();
  await nextTurn();
  assert.deepEqual(writes.map(w => w.path).sort(), ['notes/a', 'notes/b', 'notes/c']);
  for (const { data } of writes) {
    assert.deepEqual(Object.keys(data).sort(), ['folder', 'revision']);
    assert.equal(data.folder, '새 폴더');
  }
  assert.deepEqual(records.a, { ...before, folder: '새 폴더', revision: 4 });
  assert.equal(records.d.folder, 'Old');
  assert.equal(records.e.folder, 'Old 2');
  assert.equal(el('folderFilter').value, '/새 폴더');
  assert.equal(el('folderInput').value, '새 폴더');
  assert.equal(el('noteSearch').value, 'saved A');
  assert.equal(el('noteList').children.length, 1);
  assert.equal(el('renameFolderBtn').disabled, false);
});

test('rename rejects empty, unchanged, reserved, oversized and equivalent names and respects cancellation', async t => {
  const { el, emit, edit, records, view, writes, filterFolder } = await openEditor(t);
  records.a.folder = '설계';
  records.b.folder = '기존';
  records.c = { ...records.b, title: 'C', trashedAt: timestamp() };
  emit();
  assert.ok(el('renameFolderBtn').disabled);
  filterFolder('/');
  assert.ok(el('renameFolderBtn').disabled);
  filterFolder('/설계');
  el('renameFolderBtn').click();
  for (const invalid of ['  ', ' 설계 ', '미분류', '모든 폴더', 'x'.repeat(81), '기존'.normalize('NFD')]) {
    edit('renameFolderInput', invalid);
    assert.equal(el('renameFolderError').textContent, '');
    el('renameFolderSubmit').click();
    assert.ok(el('renameFolderDialog').open);
    assert.ok(el('renameFolderError').textContent);
  }
  edit('renameFolderInput', 'Valid');
  el('renameFolderCancel').click();
  assert.equal(el('renameFolderDialog').open, false);
  view('trash');
  filterFolder('/기존');
  assert.ok(el('renameFolderBtn').hidden && el('renameFolderBtn').disabled);
  await nextTurn();
  assert.equal(writes.length, 0);
  assert.equal(records.a.folder, '설계');
});

test('rename keeps unsaved content and messages while respecting an explicit draft folder change', async t => {
  const { el, edit, emit, select, records, window, filterFolder } = await openEditor(t);
  records.a.folder = records.b.folder = 'Old';
  emit();
  filterFolder('/Old');
  select('B');
  edit('folderInput', 'Draft choice');
  select('A');
  edit('editor', 'Uncommitted changes');
  edit('messageInput', 'Still editing');
  el('renameFolderBtn').click();
  edit('renameFolderInput', 'Renamed');
  el('renameFolderSubmit').click();
  await nextTurn();
  assert.equal(records.a.content, 'saved A');
  assert.equal(el('editor').value, 'Uncommitted changes');
  assert.equal(el('messageInput').value, 'Still editing');
  assert.equal(el('folderInput').value, 'Renamed');
  window.confirm = t.mock.fn(() => false);
  el('commitBtn').click();
  await nextTurn();
  assert.equal(records.a.content, 'Uncommitted changes');
  assert.equal(records.a.folder, 'Renamed');
  select('B');
  assert.equal(records.b.folder, 'Renamed');
  assert.equal(el('folderInput').value, 'Draft choice');
  el('commitBtn').click();
  await nextTurn();
  assert.equal(records.b.folder, 'Draft choice');
  assert.equal(window.confirm.mock.callCount(), 0);
});

test('rename refuses a changed membership even if the folder count stays the same', async t => {
  const { el, edit, emit, records, filterFolder, writes } = await openEditor(t);
  records.a.folder = 'Old';
  emit();
  filterFolder('/Old');
  el('renameFolderBtn').click();
  edit('renameFolderInput', 'New');
  records.a.folder = 'Other';
  records.b.folder = 'Old';
  emit();
  el('renameFolderSubmit').click();
  await nextTurn();
  assert.equal(el('renameFolderDialog').open, false);
  assert.match(el('appStatus').textContent, /변경되었습니다/);
  assert.equal(writes.length, 0);
  assert.equal(records.b.folder, 'Old');
});

test('a concurrent edit on transaction retry cancels the entire rename batch', async t => {
  const beforeRetry = records => Object.assign(records.b, { content: 'Remote change', revision: 3 });
  const { el, edit, emit, records, filterFolder, writes } = await openEditor(t, { beforeRetry });
  records.a.folder = records.b.folder = 'Old';
  emit();
  filterFolder('/Old');
  el('renameFolderBtn').click();
  edit('renameFolderInput', 'New');
  el('renameFolderSubmit').click();
  await nextTurn();
  assert.equal(records.a.folder, 'Old');
  assert.equal(records.b.content, 'Remote change');
  assert.equal(writes.length, 0);
  assert.equal(el('renameFolderBtn').disabled, false);
});

test('only named active folders can be removed and cancellation writes nothing', async t => {
  const { el, emit, records, window, writes, view, filterFolder } = await openEditor(t);
  records.a.folder = '설계';
  records.b = { ...records.b, folder: '보관', trashedAt: timestamp() };
  emit();
  const button = el('deleteFolderBtn');
  const unavailable = () => button.disabled || button.hidden;
  assert.ok(unavailable());
  assert.ok(![...el('folderFilter').options].some(option => option.value === '/보관'));
  filterFolder('/');
  assert.ok(unavailable());
  filterFolder('/설계');
  assert.ok(!unavailable());
  window.confirm = t.mock.fn(() => false);
  button.click();
  await nextTurn();
  assert.equal(window.confirm.mock.callCount(), 1);
  assert.equal(el('folderFilter').value, '/설계');
  assert.equal(records.a.folder, '설계');
  view('trash');
  filterFolder('/보관');
  assert.ok(unavailable());
  assert.equal(writes.length, 0);
});

test('removing a folder unfiles every exact match, including notes hidden by search and pins', async t => {
  const { el, emit, edit, records, view, window, writes, filterFolder } = await openEditor(t);
  Object.assign(records.a, { folder: 'R&D', pinned: true, attachments: [{ id: 'keep' }], revision: 8 });
  records.b.folder = 'R&D';
  records.c = { ...records.b, title: 'C', folder: 'R&D 2' };
  records.d = { ...records.b, title: 'D', trashedAt: timestamp() };
  const before = { ...records.a };
  emit();
  view('pinned');
  filterFolder('/R&D');
  edit('noteSearch', 'saved A');
  assert.equal(el('noteList').children.length, 1);
  window.confirm = t.mock.fn(() => true);
  el('deleteFolderBtn').click();
  await nextTurn();
  assert.equal(window.confirm.mock.callCount(), 1);
  const [prompt] = window.confirm.mock.calls[0].arguments;
  for (const term of ['R&D', '2', '미분류']) assert.ok(prompt.includes(term));
  assert.deepEqual(writes.map(w => w.path).sort(), ['notes/a', 'notes/b']);
  for (const w of writes) assert.deepEqual(Object.keys(w.data).sort(), ['folder', 'revision']);
  assert.deepEqual(records.a, { ...before, folder: '', revision: 9 });
  assert.equal(records.b.folder, '');
  assert.equal(records.b.revision, 1);
  assert.equal(records.c.folder, 'R&D 2');
  assert.equal(records.d.folder, 'R&D');
  assert.equal(el('folderFilter').value, '');
  assert.ok(![...el('folderFilter').options].some(o => o.value === '/R&D'));
  assert.ok(![...el('folderList').options].some(o => o.value === 'R&D'));
  view('all');
  filterFolder('/');
  assert.equal(el('noteList').children.length, 2);
});

test('saving a preexisting draft after folder removal keeps the edit without reviving the folder', async t => {
  const { el, edit, emit, filterFolder, records, window } = await openEditor(t);
  records.a.folder = '설계';
  emit();
  filterFolder('/설계');
  edit('editor', 'Work in progress');
  edit('messageInput', 'Keep message');
  el('deleteFolderBtn').click();
  await nextTurn();
  assert.equal(records.a.content, 'saved A');
  assert.equal(el('editor').value, 'Work in progress');
  assert.equal(el('messageInput').value, 'Keep message');
  assert.equal(el('folderInput').value, '');
  window.confirm = t.mock.fn(() => false);
  el('commitBtn').click();
  await nextTurn();
  assert.equal(window.confirm.mock.callCount(), 0);
  assert.equal(records.a.content, 'Work in progress');
  assert.equal(records.a.folder, '');
});

test('a different folder explicitly chosen in a draft survives removal of its original folder', async t => {
  const { el, edit, emit, filterFolder, records, select } = await openEditor(t);
  records.a.folder = records.b.folder = 'Old';
  emit();
  filterFolder('/Old');
  select('B');
  edit('folderInput', 'New');
  select('A');
  el('deleteFolderBtn').click();
  await nextTurn();
  assert.equal(records.b.folder, '');
  select('B');
  assert.equal(el('folderInput').value, 'New');
  assert.equal(el('originalBtn').hidden, true);
  el('commitBtn').click();
  await nextTurn();
  assert.equal(records.b.folder, 'New');
});

test('a concurrent move on transaction retry cancels the whole folder batch', async t => {
  const beforeRetry = records => Object.assign(records.b, { folder: 'Another', revision: 2 });
  const { el, emit, filterFolder, records, writes } = await openEditor(t, { beforeRetry });
  records.b.folder = 'Old';
  Object.assign(records.a, { folder: 'Old', revision: 1 });
  emit();
  filterFolder('/Old');
  el('deleteFolderBtn').click();
  await nextTurn();
  assert.equal(records.a.folder, 'Old');
  assert.equal(records.b.folder, 'Another');
  assert.equal(records.b.revision, 2);
  assert.equal(writes.length, 0);
});

test('repeat clicks and a filter change do not retarget a large folder deletion', async t => {
  const { el, emit, records, writes, window, filterFolder } = await openEditor(t);
  for (let i = 0; i < 51; i++) records['n' + i] = { ...records.a, folder: 'Large' };
  records.b.folder = 'Keep';
  emit();
  filterFolder('/Large');
  window.confirm = t.mock.fn(() => true);
  el('deleteFolderBtn').click();
  el('deleteFolderBtn').click();
  await nextTurn();
  assert.equal(writes.length, 50);
  filterFolder('/Keep');
  await nextTurn();
  assert.equal(window.confirm.mock.callCount(), 1);
  assert.equal(writes.length, 51);
  assert.equal(new Set(writes.map(w => w.path)).size, 51);
  assert.ok(!Object.values(records).some(n => n.folder === 'Large'));
  assert.equal(records.b.folder, 'Keep');
  assert.equal(el('folderFilter').value, '/Keep');
  assert.equal(el('editor').value, 'saved B');
});

test('drafts without a server note do not leave a removable ghost folder', async t => {
  const { el, emit, edit, records } = await openEditor(t);
  records.a.folder = 'Local';
  emit();
  edit('editor', 'Saved only in this browser');
  delete records.a;
  emit();
  assert.ok(![...el('folderFilter').options].some(o => o.value === '/Local'));
  assert.equal(el('editor').value, 'Saved only in this browser');
});

test('the optional add-on integrates with live history and ChromeMail status text', async t => {
  const { el, listeners, edit } = await openEditor(t, { addons: true });
  assert.ok(el('editorTools').querySelector('input[type=file]'));
  listeners.get('notes/a/commits')({
    docs: [{ id: 'test', data: () => ({ titleSnapshot: 'A', contentSnapshot: 'Old', message: 'first' }) }]
  });
  assert.ok(el('commitList').querySelector('button'));
  el('newNoteBtn').click();
  await nextTurn();
  assert.equal(el('appStatus').textContent, 'New note created.');
  edit('noteTitleInput', 'example mail id');
  edit('editor', 'test');
  edit('messageInput', 'ChromeMail test 1234');
  el('commitBtn').click();
  assert.equal(el('appStatus').textContent, 'Committing note...');
  assert.equal(el('commitBtn').disabled, true);
  await nextTurn();
  assert.equal(el('appStatus').textContent, 'Committed! Everyone will see this note update.');
  assert.equal(el('commitBtn').disabled, false);
  assert.equal(el('noteList').querySelector('li.active strong').textContent, 'example mail id');
});
