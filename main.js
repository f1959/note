import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js';
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  limit,
  startAfter,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.4/firebase-firestore.js';

// 1) Paste your Firebase Web app config here.
const firebaseConfig = {
  apiKey: 'AIzaSyDbRIKSvB5OVK9Td8AklSLmayGwh9Geys0',
  authDomain: 'note-2a6f8.firebaseapp.com',
  projectId: 'note-2a6f8',
  storageBucket: 'note-2a6f8.firebasestorage.app',
  messagingSenderId: '556359673920',
  appId: '1:556359673920:web:0e56743418cb667d6797a5'
};
const EMAIL_DOMAIN = 'f1959.com';
const ADMIN_EMAILS = ['admin@f1959.com'];

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const loginCard = document.getElementById('loginCard');
const appCard = document.getElementById('appCard');
const emailInput = document.getElementById('emailInput');
const loginBtn = document.getElementById('loginBtn');
const loginStatus = document.getElementById('loginStatus');

const noteList = document.getElementById('noteList');
const noteTitleInput = document.getElementById('noteTitleInput');
const copyAllBtn = document.getElementById('copyAllBtn');
const editor = document.getElementById('editor');
const authorInput = document.getElementById('authorInput');
const messageInput = document.getElementById('messageInput');
const commitBtn = document.getElementById('commitBtn');
const deleteNoteBtn = document.getElementById('deleteNoteBtn');
const logoutBtn = document.getElementById('logoutBtn');
const appStatus = document.getElementById('appStatus');
const commitList = document.getElementById('commitList');
const newNoteBtn = document.getElementById('newNoteBtn');
const toggleSelectModeBtn = document.getElementById('toggleSelectModeBtn');
const bulkDeleteBtn = document.getElementById('bulkDeleteBtn');
const adminPanel = document.getElementById('adminPanel');
const adminCommitList = document.getElementById('adminCommitList');
const adminDeleteList = document.getElementById('adminDeleteList');
const adminCommitsRefreshBtn = document.getElementById('adminCommitsRefreshBtn');
const adminCommitsMoreBtn = document.getElementById('adminCommitsMoreBtn');
const adminCommitsPage = document.getElementById('adminCommitsPage');
const adminDeletesRefreshBtn = document.getElementById('adminDeletesRefreshBtn');
const adminDeletesMoreBtn = document.getElementById('adminDeletesMoreBtn');
const adminDeletesPage = document.getElementById('adminDeletesPage');
const adminPasswordModal = document.getElementById('adminPasswordModal');
const adminPasswordModalInput = document.getElementById('adminPasswordModalInput');
const adminPasswordConfirmBtn = document.getElementById('adminPasswordConfirmBtn');
const adminPasswordCancelBtn = document.getElementById('adminPasswordCancelBtn');
const detailModal = document.getElementById('detailModal');
const detailModalTitle = document.getElementById('detailModalTitle');
const detailModalContent = document.getElementById('detailModalContent');
const detailModalDownloadBtn = document.getElementById('detailModalDownloadBtn');
const detailModalCloseBtn = document.getElementById('detailModalCloseBtn');

let notes = [];
let selectedNoteId = null;
let session = 0;
let pendingCreatedId = null;
let savingId = null;
const drafts = new Map();
let unsubNotes = null;
let unsubCommits = null;
let commitFeedId = null;
let isAdmin = false;
let adminCommitsAll = [];
let adminDeletesAll = [];
let adminCommitsCursor = null;
let adminDeletesCursor = null;
let adminCommitsHasMore = true;
let adminDeletesHasMore = true;
let noteSelectionMode = false;
let selectedNoteIds = new Set();

const ADMIN_IDS = ADMIN_EMAILS.map((email) => email.split('@')[0].toLowerCase());
const ADMIN_PAGE_SIZE = 10;
let detailDownloadName = 'detail.txt';

function getUser() {
  return auth.currentUser;
}

function setStatus(text, isError = false) {
  appStatus.textContent = text;
  appStatus.style.color = isError ? '#f87171' : '#c5c5d2';
}

function toKoreanErrorMessage(err) {
  const raw = err?.message || '';
  const lower = raw.toLowerCase();
  if (lower.includes('permission') || lower.includes('insufficient')) {
    return '권한 오류입니다. Firestore Rules와 관리자 이메일 설정을 확인해주세요.';
  }
  if (lower.includes('network')) {
    return '네트워크 오류입니다. 잠시 후 다시 시도해주세요.';
  }
  if (lower.includes('index')) {
    return '인덱스 설정이 필요합니다. Firebase Console에서 인덱스를 생성해주세요.';
  }
  return raw || '알 수 없는 오류가 발생했습니다.';
}

function showApp() {
  loginCard.classList.add('hidden');
  appCard.classList.remove('hidden');
}

function showLogin() {
  appCard.classList.add('hidden');
  loginCard.classList.remove('hidden');
}

function clearRealtime() {
  commitFeedId = null;
  if (unsubNotes) {
    unsubNotes();
    unsubNotes = null;
  }
  if (unsubCommits) {
    unsubCommits();
    unsubCommits = null;
  }
}

function renderNotes() {
  noteList.innerHTML = '';

  notes.forEach((note) => {
    const li = document.createElement('li');
    li.className = note.id === selectedNoteId ? 'active' : '';
    if (selectedNoteIds.has(note.id)) li.classList.add('selected');

    const noteItemMain = document.createElement('div');
    noteItemMain.className = 'noteItemMain';
    if (noteSelectionMode) {
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = selectedNoteIds.has(note.id);
      checkbox.addEventListener('click', (event) => {
        event.stopPropagation();
      });
      checkbox.addEventListener('change', (event) => {
        if (event.target.checked) selectedNoteIds.add(note.id);
        else selectedNoteIds.delete(note.id);
        updateSelectModeUi();
        renderNotes();
      });
      noteItemMain.appendChild(checkbox);
    }

    const updatedAtText = note.updatedAt ? new Date(note.updatedAt).toLocaleString() : 'just now';
    const titleWrap = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = note.title || 'Untitled note';
    const timestamp = document.createElement('small');
    timestamp.textContent = note.localOnly ? '이 탭의 초안' : updatedAtText;
    titleWrap.appendChild(title);
    titleWrap.appendChild(timestamp);
    noteItemMain.appendChild(titleWrap);
    li.appendChild(noteItemMain);
    li.addEventListener('click', () => {
      if (noteSelectionMode) {
        if (selectedNoteIds.has(note.id)) selectedNoteIds.delete(note.id);
        else selectedNoteIds.add(note.id);
        updateSelectModeUi();
        renderNotes();
        return;
      }
      selectNote(note.id);
    });

    noteList.appendChild(li);
  });
}

function updateSelectModeUi() {
  if (noteSelectionMode) {
    toggleSelectModeBtn.textContent = '선택 취소';
    bulkDeleteBtn.classList.remove('hidden');
    bulkDeleteBtn.textContent = `선택 삭제 (${selectedNoteIds.size})`;
    bulkDeleteBtn.disabled = selectedNoteIds.size === 0;
  } else {
    toggleSelectModeBtn.textContent = '선택하기';
    bulkDeleteBtn.classList.add('hidden');
    bulkDeleteBtn.disabled = true;
    selectedNoteIds.clear();
  }
}

function byUpdatedDesc(a, b) {
  const aTime = a.updatedAt ? a.updatedAt.getTime() : 0;
  const bTime = b.updatedAt ? b.updatedAt.getTime() : 0;
  return bTime - aTime;
}

function byTimeDesc(a, b, key) {
  const aTime = a[key] ? a[key].getTime() : 0;
  const bTime = b[key] ? b[key].getTime() : 0;
  return bTime - aTime;
}

function renderCommits(items = []) {
  commitList.innerHTML = '';

  items.forEach((item) => {
    const li = document.createElement('li');
    const ts = item.ts ? new Date(item.ts).toLocaleString() : 'just now';
    li.textContent = `[${ts}] ${item.author || 'anonymous'}: ${item.message || 'Updated note'}`;
    commitList.appendChild(li);
  });
}

function renderAdminCommits(items = []) {
  adminCommitList.innerHTML = '';
  items.forEach((item) => {
    const li = document.createElement('li');
    const ts = item.ts ? new Date(item.ts).toLocaleString() : 'just now';
    li.textContent = `[${ts}] ${item.actorEmail || item.ownerUid || 'unknown'} | ${item.author || 'anonymous'}: ${item.message || 'Updated note'}`;
    li.style.cursor = 'pointer';
    li.title = '클릭해서 상세 보기';
    li.addEventListener('click', () => {
      openDetailModal(
        'Commit 상세',
        `사용자: ${item.actorEmail || item.ownerUid || 'unknown'}\n날짜: ${ts}\n제목: ${item.titleSnapshot || '(없음)'}\n메시지: ${item.message || 'Updated note'}\n\n내용:\n${item.contentSnapshot || '(내용 없음)'}`,
        `commit-${(item.ts && item.ts.getTime()) || Date.now()}.txt`
      );
    });
    adminCommitList.appendChild(li);
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.textContent = '표시할 커밋이 없습니다.';
    adminCommitList.appendChild(li);
  }

  adminCommitsPage.textContent = `${items.length}개${adminCommitsHasMore ? ' +' : ''}`;
  adminCommitsMoreBtn.disabled = !adminCommitsHasMore;
}

function renderAdminDeletes(items = []) {
  adminDeleteList.innerHTML = '';
  items.forEach((item) => {
    const li = document.createElement('li');
    const ts = item.deletedAt ? new Date(item.deletedAt).toLocaleString() : 'just now';
    li.textContent = `[${ts}] ${item.actorEmail || item.actorUid || 'unknown'} deleted "${item.noteTitle || 'Untitled note'}"`;
    li.style.cursor = 'pointer';
    li.title = '클릭해서 상세 보기';
    li.addEventListener('click', () => {
      openDetailModal(
        'Delete 상세',
        `사용자: ${item.actorEmail || item.actorUid || 'unknown'}\n날짜: ${ts}\n삭제된 노트: ${item.noteTitle || 'Untitled note'}\n노트 ID: ${item.noteId || 'n/a'}\n\n삭제 당시 내용:\n${item.deletedContent || '(내용 없음)'}`,
        `delete-${(item.deletedAt && item.deletedAt.getTime()) || Date.now()}.txt`
      );
    });
    adminDeleteList.appendChild(li);
  });
  if (!items.length) {
    const li = document.createElement('li');
    li.textContent = '표시할 삭제 기록이 없습니다.';
    adminDeleteList.appendChild(li);
  }

  adminDeletesPage.textContent = `${items.length}개${adminDeletesHasMore ? ' +' : ''}`;
  adminDeletesMoreBtn.disabled = !adminDeletesHasMore;
}

function getSelectedNote() {
  return notes.find((n) => n.id === selectedNoteId) || null;
}

function clearEditorPanels() {
  noteTitleInput.value = '';
  editor.value = '';
  messageInput.value = '';
  renderCommits([]);
}

function sameText(a, b) {
  return a.title === b.title && a.content === b.content;
}

// Capture the editor before replacing the list or switching notes. Keep the
// original version for conflict detection, including during optimistic writes.
function rememberDraft() {
  const selected = getSelectedNote();
  if (!selected) return;
  const edit = { title: noteTitleInput.value, content: editor.value, message: messageInput.value };
  if (selected.localOnly || !sameText(edit, selected) || savingId === selected.id) {
    edit.base = drafts.get(selected.id)?.base || selected;
  }
  if (edit.base || edit.message) drafts.set(selected.id, edit);
  else drafts.delete(selected.id);
}

function hasConflict(note, draft) {
  return draft?.base && !sameText(draft.base, note) && !sameText(draft, note);
}

function showSelection(noteId) {
  if (noteId !== selectedNoteId && noteId !== pendingCreatedId) setStatus('');
  selectedNoteId = noteId;
  const selected = getSelectedNote();
  const draft = drafts.get(noteId);
  const text = draft?.base ? draft : selected;
  if (selected) {
    if (noteTitleInput.value !== text.title) noteTitleInput.value = text.title;
    if (editor.value !== text.content) editor.value = text.content;
    const message = draft?.message || '';
    if (messageInput.value !== message) messageInput.value = message;
    if (selected.localOnly) {
      setStatus('원본 노트가 목록에서 사라졌습니다. 이 탭을 닫기 전에 초안을 복사해 새 노트에 저장하세요.', true);
    } else if (savingId !== noteId && hasConflict(selected, draft)) {
      setStatus('다른 곳에서 이 노트를 수정했습니다. 현재 초안을 유지합니다. 저장 시 덮어쓰기를 확인하세요.', true);
    }
  } else {
    clearEditorPanels();
  }
  renderNotes();
  startCommitListener();
}

function selectNote(noteId) {
  rememberDraft();
  showSelection(noteId);
}

async function ensureInitialData() {
  const currentSession = session;
  const user = getUser();
  if (!user) return;

  const notesQuery = query(collection(db, 'notes'), where('ownerUid', '==', user.uid));
  const notesSnap = await getDocs(notesQuery);
  if (currentSession !== session) return;
  const hasAnyNote = !notesSnap.empty;

  if (!hasAnyNote) {
    const noteRef = doc(collection(db, 'notes'));
    await setDoc(noteRef, {
      title: 'Welcome note',
      content: 'Welcome!\n\nCreate notes, edit title/content, and commit changes.',
      updatedAt: serverTimestamp(),
      updatedBy: 'system',
      ownerUid: user.uid
    });

    if (currentSession !== session) return;
    await addDoc(collection(db, 'notes', noteRef.id, 'commits'), {
      author: 'system',
      message: 'Initial note created',
      ts: serverTimestamp(),
      ownerUid: user.uid,
      actorEmail: user.email || null,
      titleSnapshot: 'Welcome note',
      contentSnapshot: 'Welcome!\n\nCreate notes, edit title/content, and commit changes.'
    });
    if (currentSession !== session) return;
    await tryWriteAdminCommit({
      noteId: noteRef.id,
      ownerUid: user.uid,
      actorEmail: user.email || null,
      author: 'system',
      message: 'Initial note created',
      titleSnapshot: 'Welcome note',
      contentSnapshot: 'Welcome!\n\nCreate notes, edit title/content, and commit changes.'
    });
  }
}

async function createNote() {
  const currentSession = session;
  const rawTitle = window.prompt('New note title:', 'New note');
  if (!rawTitle) return;

  const title = rawTitle.trim() || 'Untitled note';
  const author = authorInput.value.trim() || 'anonymous';
  const user = getUser();
  if (!user) return;
  const noteRef = doc(collection(db, 'notes'));
  await setDoc(noteRef, {
    title,
    content: '',
    updatedAt: serverTimestamp(),
    updatedBy: author,
    ownerUid: user.uid
  });

  if (currentSession !== session) return;
  await addDoc(collection(db, 'notes', noteRef.id, 'commits'), {
    author,
    message: `Created note "${title}"`,
    ts: serverTimestamp(),
    ownerUid: user.uid,
    actorEmail: user.email || null,
    titleSnapshot: title,
    contentSnapshot: ''
  });

  if (currentSession !== session) return;
  await tryWriteAdminCommit({
    noteId: noteRef.id,
    ownerUid: user.uid,
    actorEmail: user.email || null,
    author,
    message: `Created note "${title}"`,
    titleSnapshot: title,
    contentSnapshot: ''
  });

  if (currentSession !== session) return;
  // The listener may deliver the new note before or after the write resolves.
  if (notes.some((note) => note.id === noteRef.id)) selectNote(noteRef.id);
  else pendingCreatedId = noteRef.id;
  setStatus('New note created.');
}

async function commitCurrentNote() {
  const currentSession = session;
  const selected = getSelectedNote();
  const user = getUser();
  if (!selected || !user) {
    setStatus('Select a note first.', true);
    return;
  }
  if (selected.localOnly) {
    setStatus('원본 노트가 없습니다. 초안을 복사해 새 노트에 저장하세요.', true);
    return;
  }
  if (savingId) return;
  const noteId = selected.id;
  rememberDraft();
  if (hasConflict(selected, drafts.get(noteId)) &&
      !window.confirm('다른 곳에서 이 노트를 수정했습니다. 현재 초안으로 덮어쓸까요?')) return;

  const inputMessage = messageInput.value;
  const input = { title: noteTitleInput.value, content: editor.value };
  const entry = {
    author: authorInput.value.trim() || 'anonymous',
    message: inputMessage.trim() || 'Updated note',
    ownerUid: user.uid,
    actorEmail: user.email || null,
    titleSnapshot: input.title.trim() || 'Untitled note',
    contentSnapshot: input.content
  };

  savingId = noteId;
  commitBtn.disabled = true;
  setStatus('Committing note...');

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'notes', noteId), {
      title: entry.titleSnapshot,
      content: entry.contentSnapshot,
      updatedAt: serverTimestamp(),
      updatedBy: entry.author
    });
    batch.set(doc(collection(db, 'notes', noteId, 'commits')), { ...entry, ts: serverTimestamp() });
    await batch.commit();
    if (currentSession !== session) return;

    // A newer edit or a different selection may already be visible.
    if (selectedNoteId === noteId) rememberDraft();
    const draft = drafts.get(noteId);
    const saved = { title: entry.titleSnapshot, content: entry.contentSnapshot };
    const current = notes.find((note) => note.id === noteId);
    if (current && sameText(current, selected)) Object.assign(current, saved);
    if (draft) {
      if (draft.message === inputMessage) draft.message = '';
      draft.base = sameText(draft, input) ? null : saved;
      if (!draft.base && !draft.message) drafts.delete(noteId);
    }
    savingId = null;
    if (selectedNoteId === noteId) showSelection(noteId);
    await tryWriteAdminCommit({ ...entry, noteId });
    if (currentSession === session && selectedNoteId === noteId && !getSelectedNote()?.localOnly) {
      rememberDraft();
      if (drafts.get(noteId)?.base) setStatus('저장 후 추가로 수정한 내용이 있습니다.');
      else setStatus('Committed! Everyone will see this note update.');
    }
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) {
      savingId = null;
      commitBtn.disabled = false;
    }
  }
}

async function tryWriteAdminCommit(entry) {
  try {
    await addDoc(collection(db, 'admin_commits'), {
      noteId: entry.noteId || null,
      ownerUid: entry.ownerUid || null,
      actorEmail: entry.actorEmail || null,
      author: entry.author || 'anonymous',
      message: entry.message || 'Updated note',
      titleSnapshot: entry.titleSnapshot || null,
      contentSnapshot: entry.contentSnapshot || '',
      ts: serverTimestamp()
    });
  } catch (_err) {
    // Do not block normal users when admin_commits rules are missing/misconfigured.
  }
}

async function deleteWithAudit(note, user) {
  const batch = writeBatch(db);
  batch.set(doc(collection(db, 'audit_logs')), {
    type: 'note_deleted',
    noteId: note.id,
    noteTitle: note.title,
    actorUid: user.uid,
    actorEmail: user.email || null,
    deletedContent: note.content,
    deletedAt: serverTimestamp()
  });
  batch.delete(doc(db, 'notes', note.id));
  await batch.commit();
}

async function removeNote(note, user) {
  const currentSession = session;
  if (!note.localOnly) await deleteWithAudit(note, user);
  if (currentSession !== session) return;
  drafts.delete(note.id);
  selectedNoteIds.delete(note.id);
  notes = notes.filter((item) => item.id !== note.id);
  if (selectedNoteId === note.id) showSelection(notes[0]?.id || null);
  else renderNotes();
  updateSelectModeUi();
}

async function deleteCurrentNote() {
  const currentSession = session;
  const selected = getSelectedNote();
  const user = getUser();
  if (!selected || !user) {
    setStatus('Select a note first.', true);
    return;
  }

  const prompt = selected.localOnly ? '이 탭에 남아 있는 초안을 버릴까요?' : `Delete note "${selected.title}"?`;
  if (!window.confirm(prompt)) return;
  await removeNote(selected, user);
  if (currentSession === session) setStatus('Note deleted.');
}

async function deleteSelectedNotes() {
  const currentSession = session;
  const user = getUser();
  const targets = notes.filter((note) => selectedNoteIds.has(note.id));
  if (!user || !targets.length) return;
  if (!window.confirm(`선택한 노트 ${targets.length}개를 삭제할까요?`)) return;

  for (const note of targets) {
    await removeNote(note, user);
    if (currentSession !== session) return;
  }

  noteSelectionMode = false;
  updateSelectModeUi();
  renderNotes();
  setStatus(`노트 ${targets.length}개를 삭제했습니다.`);
}

function showAdminPanel() {
  adminPanel.classList.remove('hidden');
}

function hideAdminPanel() {
  adminPanel.classList.add('hidden');
  adminCommitsAll = [];
  adminDeletesAll = [];
  adminCommitsCursor = null;
  adminDeletesCursor = null;
  adminCommitsHasMore = true;
  adminDeletesHasMore = true;
  renderAdminCommits(adminCommitsAll);
  renderAdminDeletes(adminDeletesAll);
}

function startNotesListener() {
  const currentSession = session;
  const user = getUser();
  if (!user) return;

  const notesQuery = query(collection(db, 'notes'), where('ownerUid', '==', user.uid));

  unsubNotes = onSnapshot(
    notesQuery,
    (snapshot) => {
      if (currentSession !== session) return;
      rememberDraft();
      notes = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          id: snap.id,
          title: data.title || 'Untitled note',
          content: data.content || '',
          updatedAt: data.updatedAt?.toDate?.() ?? null,
          updatedBy: data.updatedBy || null
        };
      });
      notes.sort(byUpdatedDesc);

      // A remote deletion must not take the only accessible copy of an edit.
      const liveIds = new Set(notes.map((note) => note.id));
      for (const [id, draft] of drafts) {
        if (draft.base && !liveIds.has(id)) {
          notes.push({ id, title: draft.title, content: draft.content, localOnly: true });
        }
      }

      if (pendingCreatedId && notes.some((note) => note.id === pendingCreatedId)) {
        showSelection(pendingCreatedId);
        pendingCreatedId = null;
      } else {
        showSelection(getSelectedNote()?.id || notes[0]?.id || null);
      }
    },
    (err) => {
      if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
    }
  );
}

function startCommitListener() {
  const currentSession = session;
  const noteId = getSelectedNote()?.localOnly ? null : selectedNoteId;
  if (commitFeedId === noteId && unsubCommits) return;
  if (unsubCommits) {
    unsubCommits();
    unsubCommits = null;
  }

  commitFeedId = noteId;
  renderCommits([]);
  if (!noteId) return;

  const commitsQuery = query(
    collection(db, 'notes', noteId, 'commits'),
    orderBy('ts', 'desc'),
    limit(20)
  );

  unsubCommits = onSnapshot(
    commitsQuery,
    (snapshot) => {
      if (currentSession !== session || noteId !== selectedNoteId) return;
      const items = snapshot.docs.map((snap) => {
        const data = snap.data();
        return {
          author: data.author || 'anonymous',
          message: data.message || 'Updated note',
          ts: data.ts?.toDate?.() ?? null
        };
      });

      renderCommits(items);
    },
    (err) => {
      if (currentSession !== session || noteId !== selectedNoteId) return;
      commitFeedId = null;
      setStatus(toKoreanErrorMessage(err), true);
    }
  );
}

function startAdminListeners() {
  if (!isAdmin) {
    hideAdminPanel();
    return;
  }

  showAdminPanel();
  loadMoreAdminCommits(true);
  loadMoreAdminDeletes(true);
}

async function loadMoreAdminCommits(reset = false) {
  const currentSession = session;
  if (reset) {
    adminCommitsAll = [];
    adminCommitsCursor = null;
    adminCommitsHasMore = true;
  }
  if (!adminCommitsHasMore) return;

  try {
    const base = [collection(db, 'admin_commits'), orderBy('ts', 'desc'), limit(ADMIN_PAGE_SIZE)];
    const q = adminCommitsCursor ? query(...base, startAfter(adminCommitsCursor)) : query(...base);
    const snapshot = await getDocs(q);
    if (currentSession !== session) return;
    const items = snapshot.docs.map((snap) => {
      const data = snap.data();
      return {
        ownerUid: data.ownerUid || null,
        actorEmail: data.actorEmail || null,
        author: data.author || 'anonymous',
        message: data.message || 'Updated note',
        titleSnapshot: data.titleSnapshot || null,
        contentSnapshot: data.contentSnapshot || null,
        ts: data.ts?.toDate?.() ?? null
      };
    });
    adminCommitsAll = reset ? items : adminCommitsAll.concat(items);
    adminCommitsCursor = snapshot.docs[snapshot.docs.length - 1] || adminCommitsCursor;
    adminCommitsHasMore = snapshot.docs.length === ADMIN_PAGE_SIZE;
    renderAdminCommits(adminCommitsAll);
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  }
}

async function loadMoreAdminDeletes(reset = false) {
  const currentSession = session;
  if (reset) {
    adminDeletesAll = [];
    adminDeletesCursor = null;
    adminDeletesHasMore = true;
  }
  if (!adminDeletesHasMore) return;

  try {
    const base = [collection(db, 'audit_logs'), orderBy('deletedAt', 'desc'), limit(ADMIN_PAGE_SIZE)];
    const q = adminDeletesCursor ? query(...base, startAfter(adminDeletesCursor)) : query(...base);
    const snapshot = await getDocs(q);
    if (currentSession !== session) return;
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    for (const snap of snapshot.docs) {
      const data = snap.data();
      const dt = data.deletedAt?.toDate?.();
      if (dt && dt.getTime() < cutoff) {
        try {
          await deleteDoc(snap.ref);
        } catch (_err) {}
        if (currentSession !== session) return;
      }
    }
    const items = snapshot.docs
      .map((snap) => snap.data())
      .map((data) => ({
        actorUid: data.actorUid || null,
        actorEmail: data.actorEmail || null,
        noteId: data.noteId || null,
        noteTitle: data.noteTitle || 'Untitled note',
        deletedContent: data.deletedContent || '',
        deletedAt: data.deletedAt?.toDate?.() ?? null
      }))
      .filter((item) => !item.deletedAt || item.deletedAt.getTime() >= cutoff);

    adminDeletesAll = reset ? items : adminDeletesAll.concat(items);
    adminDeletesCursor = snapshot.docs[snapshot.docs.length - 1] || adminDeletesCursor;
    adminDeletesHasMore = snapshot.docs.length === ADMIN_PAGE_SIZE;
    renderAdminDeletes(adminDeletesAll);
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  }
}

function openAdminPasswordModal() {
  return new Promise((resolve) => {
    adminPasswordModal.classList.remove('hidden');
    adminPasswordModalInput.value = '';
    adminPasswordModalInput.focus();

    const cleanup = () => {
      adminPasswordConfirmBtn.removeEventListener('click', onConfirm);
      adminPasswordCancelBtn.removeEventListener('click', onCancel);
      adminPasswordModal.classList.add('hidden');
    };

    const onConfirm = () => {
      const value = adminPasswordModalInput.value;
      cleanup();
      resolve(value || null);
    };

    const onCancel = () => {
      cleanup();
      resolve(null);
    };

    adminPasswordConfirmBtn.addEventListener('click', onConfirm);
    adminPasswordCancelBtn.addEventListener('click', onCancel);
  });
}

function openDetailModal(title, content, filename) {
  detailModalTitle.textContent = title;
  detailModalContent.value = content;
  detailDownloadName = filename || 'detail.txt';
  detailModal.classList.remove('hidden');
}

function closeDetailModal() {
  detailModal.classList.add('hidden');
}

loginBtn.addEventListener('click', async () => {
  loginStatus.textContent = '';

  try {
    const idValue = emailInput.value.trim().toLowerCase();
    if (!idValue) {
      loginStatus.textContent = 'Please enter ID.';
      loginStatus.style.color = '#f87171';
      return;
    }

    const email = idValue.includes('@') ? idValue : `${idValue}@${EMAIL_DOMAIN}`;
    const idPart = idValue.includes('@') ? idValue.split('@')[0] : idValue;
    const isAdminLogin = ADMIN_IDS.includes(idPart) || ADMIN_EMAILS.includes(email);

    const password = isAdminLogin ? await openAdminPasswordModal() : idPart;
    if (isAdminLogin && !password) {
      loginStatus.textContent = '관리자 비밀번호를 입력해주세요.';
      loginStatus.style.color = '#f87171';
      return;
    }

    await signInWithEmailAndPassword(auth, email, password);
    emailInput.value = '';
  } catch (err) {
    loginStatus.textContent = `로그인 실패: ${toKoreanErrorMessage(err)}`;
    loginStatus.style.color = '#f87171';
  }
});

adminCommitsRefreshBtn.addEventListener('click', () => {
  loadMoreAdminCommits(true);
});
adminCommitsMoreBtn.addEventListener('click', () => {
  loadMoreAdminCommits(false);
});
adminDeletesRefreshBtn.addEventListener('click', () => {
  loadMoreAdminDeletes(true);
});
adminDeletesMoreBtn.addEventListener('click', () => {
  loadMoreAdminDeletes(false);
});
toggleSelectModeBtn.addEventListener('click', () => {
  noteSelectionMode = !noteSelectionMode;
  if (!noteSelectionMode) selectedNoteIds.clear();
  updateSelectModeUi();
  renderNotes();
});
bulkDeleteBtn.addEventListener('click', async () => {
  const currentSession = session;
  try {
    await deleteSelectedNotes();
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  }
});

detailModalCloseBtn.addEventListener('click', closeDetailModal);
detailModalDownloadBtn.addEventListener('click', () => {
  const blob = new Blob([detailModalContent.value || ''], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = detailDownloadName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
});

newNoteBtn.addEventListener('click', async () => {
  const currentSession = session;
  newNoteBtn.disabled = true;
  try {
    await createNote();
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) newNoteBtn.disabled = false;
  }
});

commitBtn.addEventListener('click', commitCurrentNote);
deleteNoteBtn.addEventListener('click', async () => {
  const currentSession = session;
  deleteNoteBtn.disabled = true;
  try {
    await deleteCurrentNote();
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) deleteNoteBtn.disabled = false;
  }
});

logoutBtn.addEventListener('click', async () => {
  await signOut(auth);
});

copyAllBtn.addEventListener('click', async () => {
  try {
    if (!editor.value) {
      setStatus('복사할 내용이 없습니다.', true);
      return;
    }
    await navigator.clipboard.writeText(editor.value);
    setStatus('내용 전체를 복사했습니다.');
  } catch (_err) {
    setStatus('복사에 실패했습니다. 브라우저 권한을 확인해주세요.', true);
  }
});

onAuthStateChanged(auth, async (user) => {
  const currentSession = ++session;
  clearRealtime();
  notes = [];
  selectedNoteId = null;
  pendingCreatedId = null;
  savingId = null;
  drafts.clear();
  noteSelectionMode = false;
  updateSelectModeUi();
  renderNotes();
  clearEditorPanels();
  authorInput.value = '';
  adminPasswordModalInput.value = '';
  commitBtn.disabled = false;
  newNoteBtn.disabled = false;
  deleteNoteBtn.disabled = false;
  isAdmin = false;
  hideAdminPanel();
  closeDetailModal();
  detailModalTitle.textContent = '';
  detailModalContent.value = '';
  setStatus('');
  if (!user) {
    showLogin();
    return;
  }

  try {
    isAdmin = ADMIN_EMAILS.includes((user.email || '').toLowerCase());
    await ensureInitialData();
    if (currentSession !== session) return;

    startNotesListener();
    startAdminListeners();

    showApp();
    setStatus('Connected.');
  } catch (err) {
    if (currentSession !== session) return;
    showLogin();
    loginStatus.textContent = `설정 오류: ${toKoreanErrorMessage(err)}`;
    loginStatus.style.color = '#f87171';
  }
});
