import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.4/firebase-app.js';
import {
  EmailAuthProvider,
  getAuth,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signOut,
  updatePassword,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.4/firebase-auth.js';
import {
  getFirestore,
  collection,
  addDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
  limit,
  startAfter,
  Timestamp,
  runTransaction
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
const passwordInput = document.getElementById('passwordInput');
const loginBtn = document.getElementById('loginBtn');
const loginStatus = document.getElementById('loginStatus');
const accountName = document.getElementById('accountName');
const passwordBtn = document.getElementById('passwordBtn');
const passwordDialog = document.getElementById('passwordDialog');
const passwordForm = document.getElementById('passwordForm');
const passwordAccount = document.getElementById('passwordAccount');
const passwordHelp = document.getElementById('passwordHelp');
const currentPassword = document.getElementById('currentPassword');
const newPassword = document.getElementById('newPassword');
const confirmPassword = document.getElementById('confirmPassword');
const passwordError = document.getElementById('passwordError');
const passwordCancel = document.getElementById('passwordCancel');
const passwordSubmit = document.getElementById('passwordSubmit');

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
const detailModal = document.getElementById('detailModal');
const detailModalTitle = document.getElementById('detailModalTitle');
const detailModalContent = document.getElementById('detailModalContent');
const detailModalDownloadBtn = document.getElementById('detailModalDownloadBtn');
const detailModalCloseBtn = document.getElementById('detailModalCloseBtn');
const noteSearch = document.getElementById('noteSearch');
const folderFilter = document.getElementById('folderFilter');
const renameFolderBtn = document.getElementById('renameFolderBtn');
const renameFolderDialog = document.getElementById('renameFolderDialog');
const renameFolderInput = document.getElementById('renameFolderInput');
const renameFolderError = document.getElementById('renameFolderError');
const deleteFolderBtn = document.getElementById('deleteFolderBtn');
const folderList = document.getElementById('folderList');
const folderInput = document.getElementById('folderInput');
const pinNoteBtn = document.getElementById('pinNoteBtn');
const saveCopyBtn = document.getElementById('saveCopyBtn');
const originalBtn = document.getElementById('originalBtn');
const discardDraftBtn = document.getElementById('discardDraftBtn');
const draftStatus = document.getElementById('draftStatus');
const restoreNoteBtn = document.getElementById('restoreNoteBtn');
const viewButtons = document.querySelectorAll('#noteViews [data-view]');

let notes = [];
let selectedNoteId = null;
let session = 0;
let signedInUid = null;
let passwordRequest = null;
let pendingCreatedId = null;
let savingId = null;
let copying = false;
let pendingWrite = false;
let listBusy = false;
let renamePlan = null;
let noteView = 'all';
let draftUid = null;
let storageFailed = false;
let editorAttachments = [];
let currentCommits = [];
let addons;
const savedDrafts = new Map();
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

const ADMIN_PAGE_SIZE = 10;
const DAY = 24 * 60 * 60 * 1000;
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

function visibleNotes() {
  const search = noteSearch.value.trim().toLocaleLowerCase();
  return notes.filter(note => {
    if (Boolean(note.trashedAt) !== (noteView === 'trash')) return false;
    if (noteView === 'pinned' && !note.pinned) return false;
    if (folderFilter.value && folderFilter.value !== '/' + (note.folder || '')) return false;
    return !search || [note.title, note.content].some(value => value.toLocaleLowerCase().includes(search));
  });
}

function updateFolderAction() {
  const folder = folderFilter.value.slice(1);
  for (const button of [renameFolderBtn, deleteFolderBtn]) {
    button.hidden = noteView === 'trash';
    button.disabled = !folder || noteView === 'trash' || noteSelectionMode ||
      listBusy || !!savingId || copying || newNoteBtn.disabled;
  }
  renameFolderBtn.parentElement.hidden = noteView === 'trash';
  renameFolderBtn.title = noteSelectionMode ? '선택 모드를 종료하세요.' :
    folder ? '선택한 폴더의 이름을 변경합니다.' : '이름을 변경할 폴더를 먼저 선택하세요.';
  deleteFolderBtn.title = noteSelectionMode ? '선택 모드를 종료하세요.' :
    folder ? '폴더 안의 노트를 미분류로 옮깁니다.' : '삭제할 폴더를 먼저 선택하세요.';
}

function refreshFolders() {
  const previous = folderFilter.value;
  // A folder is derived from saved notes. Trash retains its own labels for restoration.
  const folders = [...new Set(notes
    .filter(note => !note.localOnly && !!note.trashedAt === (noteView === 'trash'))
    .map(note => note.folder).filter(Boolean))].sort();
  folderFilter.replaceChildren(new Option('모든 폴더', ''), new Option('미분류', '/'));
  folderList.replaceChildren();
  for (const name of folders) {
    folderFilter.add(new Option(name, '/' + name));
    folderList.append(new Option(name, name));
  }
  folderFilter.value = previous;
  if (folderFilter.selectedIndex < 0) {
    // Follow a completed rename even if the listener fires before the transaction resolves.
    const follow = renamePlan?.destination && previous === '/' + renamePlan.folder &&
      folders.includes(renamePlan.destination);
    folderFilter.value = follow ? '/' + renamePlan.destination : '';
  }
  updateFolderAction();
}

function setView(view, clearSearch = false) {
  noteView = view;
  if (clearSearch) {
    noteSearch.value = '';
    folderFilter.value = '';
  }
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(view === button.dataset.view));
  document.getElementById('trashInfo').hidden = view !== 'trash';
  toggleSelectModeBtn.hidden = view === 'trash';
  noteSelectionMode = false;
  updateSelectModeUi();
}

function trashRemaining(note) {
  return Math.max(0, Math.ceil((note.trashedAt.getTime() + 7 * DAY - Date.now()) / DAY));
}

function renderNotes() {
  const focused = document.activeElement?.closest('#noteList li')?.dataset.id;
  noteList.replaceChildren();
  const visible = visibleNotes();
  document.getElementById('noteCount').textContent = visible.length ? `${visible.length}개 노트` : '표시할 노트가 없습니다.';
  visible.forEach(note => {
    const li = document.createElement('li');
    li.dataset.id = note.id;
    li.classList.toggle('active', note.id === selectedNoteId);
    li.classList.toggle('selected', selectedNoteIds.has(note.id));
    const button = document.createElement('button');
    button.className = 'noteButton';
    if (noteSelectionMode) {
      button.disabled = !!note.localOnly;
      button.setAttribute('aria-pressed', String(selectedNoteIds.has(note.id)));
    } else if (note.id === selectedNoteId) {
      button.setAttribute('aria-current', 'true');
    }
    const title = document.createElement('strong');
    title.textContent = note.title || 'Untitled note';
    const info = document.createElement('small');
    const remaining = note.trashedAt && trashRemaining(note);
    const time = note.trashedAt ? (remaining ? `복원 기한 ${remaining}일 남음` : '복원 기한 지남')
      : note.updatedAt?.toLocaleString() || '방금';
    info.textContent = [
      noteSelectionMode && (selectedNoteIds.has(note.id) ? '☑ 선택됨' : '☐'),
      note.pinned && '★', note.folder, drafts.has(note.id) && '초안',
      note.localOnly ? '이 기기에만 있음' : time
    ].filter(Boolean).join(' · ');
    button.append(title, info);
    li.append(button);
    li.addEventListener('click', () => {
      if (!noteSelectionMode) return selectNote(note.id);
      if (note.localOnly) return;
      if (selectedNoteIds.has(note.id)) selectedNoteIds.delete(note.id);
      else selectedNoteIds.add(note.id);
      updateSelectModeUi();
      renderNotes();
    });
    noteList.append(li);
    if (focused === note.id) button.focus({ preventScroll: true });
  });
}

function updateSelectModeUi() {
  updateFolderAction();
  toggleSelectModeBtn.textContent = noteSelectionMode ? '선택 취소' : '선택하기';
  if (!noteSelectionMode) selectedNoteIds.clear();
  bulkDeleteBtn.classList.toggle('hidden', !noteSelectionMode);
  bulkDeleteBtn.textContent = `선택 항목 휴지통으로 (${selectedNoteIds.size})`;
  bulkDeleteBtn.disabled = listBusy || !selectedNoteIds.size;
}

function byUpdatedDesc(a, b) {
  if (a.trashedAt && b.trashedAt) return b.trashedAt - a.trashedAt;
  if (!!a.trashedAt !== !!b.trashedAt) return a.trashedAt ? 1 : -1;
  if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
  return (b.updatedAt?.getTime() || 0) - (a.updatedAt?.getTime() || 0);
}

function renderCommits(items = []) {
  currentCommits = items;
  commitList.innerHTML = '';

  items.forEach((item) => {
    const li = document.createElement('li');
    const ts = item.ts ? new Date(item.ts).toLocaleString() : 'just now';
    li.textContent = `[${ts}] ${item.author || 'anonymous'}: ${item.message || 'Updated note'}`;
    commitList.appendChild(li);
  });
  notifyAddon('onCommits');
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
    const action = item.type === 'note_trashed' ? '휴지통 이동' : '삭제';
    li.textContent = `[${ts}] ${item.actorEmail || item.actorUid || 'unknown'} · ${action} · ${item.noteTitle || 'Untitled note'}`;
    li.style.cursor = 'pointer';
    li.title = '클릭해서 상세 보기';
    li.addEventListener('click', () => {
      openDetailModal(
        action + ' 상세',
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
  folderInput.value = '';
  setPinned(false);
  editorAttachments = [];
  messageInput.value = '';
  renderCommits([]);
}

function noteFields(data) {
  return {
    title: data.title || 'Untitled note',
    content: data.content || '',
    folder: data.folder || '',
    pinned: data.pinned === true,
    attachments: Array.isArray(data.attachments) ? data.attachments : []
  };
}

function readNote(snap) {
  const data = snap.data({ serverTimestamps: 'estimate' });
  if (data.purgeStartedAt) return null;
  return {
    ...noteFields(data), id: snap.id, ownerUid: data.ownerUid,
    revision: Number.isSafeInteger(data.revision) ? data.revision : 0,
    updatedAt: data.updatedAt?.toDate?.() || null,
    trashedAt: data.trashedAt?.toDate?.() || null,
    restoreKey: data.restoreKey || '',
    updatedBy: data.updatedBy || null
  };
}

function sameAttachments(left, right) {
  return left.length === right.length && left.every((file, i) => {
    const other = right[i];
    return file && other && Object.keys(file).length === Object.keys(other).length &&
      Object.keys(file).every(key => file[key] === other[key]);
  });
}

function sameData(a, b) {
  return a.title === b.title && a.content === b.content && a.folder === b.folder &&
    a.pinned === b.pinned && sameAttachments(a.attachments, b.attachments);
}

function sameVersion(a, b) {
  return a.revision === b.revision && sameData(a, b);
}

// Each note has its own storage record. Switching accounts never reuses drafts.
function draftPrefix() {
  return 'f1959.note.draft.v1.' + encodeURIComponent(draftUid) + ':';
}

function loadDrafts(uid) {
  draftUid = uid;
  storageFailed = false;
  try {
    const prefix = draftPrefix();
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue;
      const id = key.slice(prefix.length);
      const raw = localStorage.getItem(key);
      try {
        const draft = JSON.parse(raw);
        if (typeof draft.title !== 'string' || typeof draft.content !== 'string' ||
            !Array.isArray(draft.attachments) || (draft.base && !Array.isArray(draft.base.attachments))) continue;
        drafts.set(id, draft);
        savedDrafts.set(id, raw);
      } catch { /* A malformed record should not prevent other drafts from loading. */ }
    }
  } catch {
    storageFailed = true;
  }
}

function clearDrafts() {
  if (draftUid) {
    try {
      const prefix = draftPrefix();
      for (const key of Object.keys(localStorage)) if (key.startsWith(prefix)) localStorage.removeItem(key);
    } catch { /* Storage may be disabled. */ }
  }
  draftUid = null;
  savedDrafts.clear();
  drafts.clear();
}

function storeDraft(id, draft) {
  if (!draftUid || draftUid !== getUser()?.uid) return;
  if (draft) drafts.set(id, draft);
  else drafts.delete(id);
  const raw = draft && JSON.stringify(draft);
  const previous = savedDrafts.get(id);
  if (raw === previous) return;
  const key = draftPrefix() + id;
  try {
    if (draft) {
      localStorage.setItem(key, raw);
      savedDrafts.set(id, raw);
    } else {
      // A clean editor in a second tab must not erase another tab's changes.
      if (localStorage.getItem(key) === previous) localStorage.removeItem(key);
      savedDrafts.delete(id);
    }
  } catch {
    storageFailed = true;
  }
}

function getDraft() {
  return {
    title: noteTitleInput.value, content: editor.value, message: messageInput.value,
    folder: folderInput.value, pinned: pinNoteBtn.getAttribute('aria-pressed') === 'true',
    attachments: editorAttachments
  };
}

function setPinned(value) {
  pinNoteBtn.setAttribute('aria-pressed', String(value));
  pinNoteBtn.textContent = value ? '★ 즐겨찾기' : '☆ 즐겨찾기';
}

function setDraft(values) {
  const note = getSelectedNote();
  if (!note || note.trashedAt) throw new Error('편집할 수 있는 노트를 선택하세요.');
  if (values.title !== undefined) noteTitleInput.value = values.title;
  if (values.content !== undefined) editor.value = values.content;
  if (values.message !== undefined) messageInput.value = values.message;
  if (values.attachments !== undefined) editorAttachments = values.attachments;
  rememberDraft();
  updateEditorState();
  notifyAddon('refresh');
}

function rememberDraft() {
  const selected = getSelectedNote();
  if (!selected || selected.trashedAt) return;
  const edit = getDraft();
  if (selected.localOnly || !sameData(edit, selected) || (pendingWrite && savingId === selected.id)) {
    edit.base = drafts.get(selected.id)?.base || { ...noteFields(selected), revision: selected.revision };
  }
  storeDraft(selected.id, edit.base || edit.message ? edit : undefined);
}

function hasConflict(note, draft) {
  return draft?.base && !sameVersion(draft.base, note) && !sameData(draft, note);
}

function updateEditorState() {
  updateFolderAction();
  const note = getSelectedNote();
  const draft = drafts.get(selectedNoteId);
  const trash = !!note?.trashedAt;
  const conflict = note && !trash && !note.localOnly && hasConflict(note, draft);
  const readOnly = !note || trash;
  for (const field of [noteTitleInput, editor, folderInput, messageInput]) field.readOnly = readOnly;
  pinNoteBtn.disabled = readOnly;
  commitBtn.disabled = readOnly || !!note?.localOnly || !!savingId || listBusy;
  commitBtn.hidden = trash;
  deleteNoteBtn.hidden = trash;
  deleteNoteBtn.disabled = !note || !!savingId || listBusy;
  deleteNoteBtn.textContent = note?.localOnly ? '초안 버리기' : '휴지통으로';
  restoreNoteBtn.hidden = !trash;
  restoreNoteBtn.disabled = !trash || !trashRemaining(note) || listBusy;
  saveCopyBtn.disabled = !note || copying || listBusy || !!savingId || (trash && !trashRemaining(note));
  saveCopyBtn.textContent = trash && draft?.base ? '초안 사본 저장' : '사본으로 저장';
  originalBtn.hidden = !conflict;
  discardDraftBtn.hidden = !draft || !!note?.localOnly || trash;
  discardDraftBtn.disabled = !!savingId;
  draftStatus.dataset.warning = String(!!(conflict || storageFailed || note?.localOnly));
  if (!note) draftStatus.textContent = '노트를 선택하거나 새 노트를 만드세요.';
  else if (trash) draftStatus.textContent = trashRemaining(note)
    ? `${new Date(note.trashedAt.getTime() + 7 * DAY).toLocaleString()}까지 복원 가능`
    : '7일이 지나 복원할 수 없습니다.';
  else if (conflict) draftStatus.textContent = '다른 곳에서 수정되었습니다. 서버 원본을 확인하거나 사본으로 저장하세요.';
  else if (storageFailed) draftStatus.textContent = '기기 저장 공간을 사용할 수 없습니다. 창을 닫기 전에 변경 사항을 저장하세요.';
  else if (note.localOnly) draftStatus.textContent = '원본이 없는 초안입니다. 사본으로 저장하세요.';
  else if (draft) draftStatus.textContent = '이 브라우저에 초안 저장됨 · 로그아웃하면 삭제됩니다.';
  else draftStatus.textContent = '변경 사항은 Commit changes로 저장하세요.';
}

function showSelection(noteId) {
  if (noteId !== selectedNoteId && noteId !== pendingCreatedId) setStatus('');
  selectedNoteId = noteId;
  const selected = getSelectedNote();
  const draft = selected?.trashedAt ? null : drafts.get(noteId);
  const text = draft?.base ? draft : selected;
  if (selected) {
    if (noteTitleInput.value !== text.title) noteTitleInput.value = text.title;
    if (editor.value !== text.content) editor.value = text.content;
    if (folderInput.value !== text.folder) folderInput.value = text.folder;
    setPinned(text.pinned);
    editorAttachments = text.attachments;
    const message = draft?.message || '';
    if (messageInput.value !== message) messageInput.value = message;
  } else {
    clearEditorPanels();
  }
  updateEditorState();
  renderNotes();
  startCommitListener();
  notifyAddon('refresh');
}

function selectNote(noteId) {
  rememberDraft();
  const note = notes.find(item => item.id === noteId);
  if (note && !visibleNotes().includes(note)) setView(note.trashedAt ? 'trash' : 'all', true);
  showSelection(note?.id || null);
}

async function ensureInitialData() {
  const currentSession = session;
  const user = getUser();
  if (!user) return;
  const notesSnap = await getDocs(query(collection(db, 'notes'), where('ownerUid', '==', user.uid), limit(1)));
  if (currentSession === session && notesSnap.empty) {
    await createCopy({
      title: 'Welcome note',
      content: 'Welcome!\n\nCreate notes, edit title/content, and commit changes.',
      message: 'Initial note created'
    }, { select: false, author: 'system' });
  }
}

function historyEntry(fields, user, author, message, revision) {
  return {
    author, message, revision, ownerUid: user.uid, actorEmail: user.email || null,
    titleSnapshot: fields.title, contentSnapshot: fields.content, attachments: fields.attachments,
    folder: fields.folder, pinned: fields.pinned
  };
}

async function createCopy(input, { select = true, sourceId, author } = {}) {
  const currentSession = session;
  const user = getUser();
  if (!user) throw new Error('로그인이 필요합니다.');
  const source = notes.find(note => note.id === sourceId);
  if (source?.trashedAt && !trashRemaining(source)) throw new Error('7일이 지나 복원할 수 없습니다.');
  const fields = noteFields(input);
  if (fields.attachments.length && (!sourceId || !addons?.copyAttachments)) {
    throw new Error('첨부 파일을 복사할 수 없습니다. 첨부 기능을 확인하세요.');
  }
  const ref = doc(collection(db, 'notes'));
  const writer = author || authorInput.value.trim() || 'anonymous';
  const entry = historyEntry(fields, user, writer, input.message || `Created note "${fields.title}"`, 1);
  const initial = { ...fields, attachments: [], revision: 1, trashedAt: null };
  // The existing rules require a parent note before subcollection writes.
  await setDoc(ref, { ...initial, updatedAt: serverTimestamp(), updatedBy: writer, ownerUid: user.uid });
  if (currentSession !== session) return;
  const commits = collection(db, 'notes', ref.id, 'commits');
  if (fields.attachments.length) {
    try {
      const attachments = await addons.copyAttachments(sourceId, ref.id, fields.attachments);
      if (currentSession !== session) return;
      await transactNote({ ...initial, id: ref.id }, (tx, target) => {
        tx.update(target, { attachments });
        tx.set(doc(commits), { ...entry, attachments, ts: serverTimestamp() });
      });
    } catch (err) {
      throw new Error('본문 사본은 만들었지만 첨부 저장이 완료되지 않았습니다. ' + toKoreanErrorMessage(err));
    }
  } else {
    await addDoc(commits, { ...entry, ts: serverTimestamp() });
  }
  if (currentSession !== session) return;
  await tryWriteAdminCommit({ ...entry, noteId: ref.id });
  if (currentSession !== session) return;
  if (select) {
    setView('all', true);
    if (notes.some(note => note.id === ref.id)) selectNote(ref.id);
    else pendingCreatedId = ref.id;
    setStatus('New note created.');
  }
  return ref.id;
}

async function createNote() {
  const rawTitle = window.prompt('New note title:', 'New note');
  if (!rawTitle) return;
  await createCopy({ title: rawTitle.trim(), folder: folderFilter.value.slice(1) });
}

// Firestore may retry this callback. The expected version stays fixed across
// retries, including after the user has confirmed a particular overwrite.
async function transactNotes(expected, stage) {
  const currentSession = session;
  const uid = getUser()?.uid;
  const refs = expected.map(note => doc(db, 'notes', note.id));
  return runTransaction(db, async tx => {
    // Firestore requires every read to finish before the first write.
    const snapshots = await Promise.all(refs.map(ref => tx.get(ref)));
    if (currentSession !== session || getUser()?.uid !== uid) throw new Error('계정이 변경되었습니다.');
    for (const [i, snapshot] of snapshots.entries()) {
      const latest = snapshot.exists() && readNote(snapshot);
      if (!latest || latest.ownerUid !== uid || !!latest.trashedAt !== !!expected[i].trashedAt ||
          !sameVersion(latest, expected[i])) {
        throw new Error('서버의 노트가 변경되어 작업을 중단했습니다. 최신 원본을 확인하거나 사본으로 저장하세요.');
      }
      if (latest.trashedAt && !trashRemaining(latest)) throw new Error('7일이 지나 복원할 수 없습니다.');
    }
    refs.forEach((ref, i) => stage(tx, ref, expected[i]));
  });
}

function transactNote(expected, stage) {
  return transactNotes([expected], stage);
}

async function commitCurrentNote() {
  const currentSession = session;
  const selected = getSelectedNote();
  const user = getUser();
  if (!selected || selected.localOnly || selected.trashedAt || !user || savingId || listBusy) return;
  const noteId = selected.id;
  rememberDraft();
  const conflict = hasConflict(selected, drafts.get(noteId));
  if (conflict && !window.confirm('서버 원본을 이전 버전으로 보관하고 현재 초안으로 덮어쓸까요? 취소 후 사본으로 저장할 수 있습니다.')) return;

  const input = getDraft();
  const fields = noteFields({ ...input, title: input.title.trim(), folder: input.folder.trim() });
  const saved = { ...fields, revision: selected.revision + 1 };
  const entry = historyEntry(fields, user, authorInput.value.trim() || 'anonymous',
    input.message.trim() || 'Updated note', saved.revision);

  savingId = noteId;
  pendingWrite = true;
  updateEditorState();
  setStatus('Committing note...');
  try {
    const changedFiles = !sameAttachments(fields.attachments, selected.attachments);
    if (changedFiles && !addons?.prepareAttachments) throw new Error('첨부 기능이 준비되지 않았습니다.');
    const files = changedFiles ? await addons.prepareAttachments(noteId, fields.attachments) : null;
    if (currentSession !== session) return;
    const commits = collection(db, 'notes', noteId, 'commits');
    await transactNote(selected, (tx, ref) => {
      if (conflict) {
        const original = historyEntry(selected, user, selected.updatedBy || 'anonymous', '덮어쓰기 전 원본', selected.revision);
        tx.set(doc(commits), { ...original, ts: serverTimestamp() });
      }
      files?.stage(tx);
      tx.update(ref, { ...saved, updatedAt: serverTimestamp(), updatedBy: entry.author });
      tx.set(doc(commits), { ...entry, ts: serverTimestamp() });
    });
    if (currentSession !== session) return;
    if (selectedNoteId === noteId) rememberDraft();
    pendingWrite = false;
    const draft = drafts.get(noteId);
    const index = notes.findIndex(note => note.id === noteId);
    if (index >= 0 && sameVersion(notes[index], selected)) {
      notes[index] = { ...notes[index], ...saved };
      notes.sort(byUpdatedDesc);
      refreshFolders();
    }
    if (draft) {
      if (draft.message === input.message) draft.message = '';
      draft.base = sameData(draft, input) ? null : saved;
      storeDraft(noteId, draft.base || draft.message ? draft : undefined);
    }
    if (selectedNoteId === noteId) showSelection(noteId);
    if (files) await files.finish();
    if (currentSession !== session) return;
    await tryWriteAdminCommit({ ...entry, noteId });
    if (currentSession === session && selectedNoteId === noteId) {
      savingId = null;
      rememberDraft();
      if (drafts.get(noteId)?.base) setStatus('저장 후 추가로 수정한 내용이 있습니다.');
      else setStatus('Committed! Everyone will see this note update.');
    }
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) {
      savingId = null;
      pendingWrite = false;
      updateEditorState();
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

// A folder-only move should neither discard edits nor put the note back in
// the old folder on the next save. Keep explicit draft moves and real conflicts.
function syncFolderDraft(note) {
  if (note.localOnly || note.trashedAt) return;
  const draft = drafts.get(note.id);
  const base = draft?.base;
  if (!base?.folder || note.folder === base.folder || note.revision !== base.revision + 1 ||
      !sameData(note, { ...base, folder: note.folder })) return;
  if (draft.folder === base.folder) draft.folder = note.folder;
  draft.base = { ...noteFields(note), revision: note.revision };
  storeDraft(note.id, draft);
}

function refreshList() {
  for (const note of notes) syncFolderDraft(note);
  notes.sort(byUpdatedDesc);
  refreshFolders();
  const shown = visibleNotes();
  const next = shown.find(note => note.id === selectedNoteId) || shown[0];
  showSelection(next?.id || null);
  updateSelectModeUi();
}

function selectedFolder() {
  const user = getUser();
  const folder = folderFilter.value.slice(1);
  if (!user || !folder || renameFolderBtn.disabled || deleteFolderBtn.disabled || noteView === 'trash') return;
  // Freeze the confirmed set, including matches hidden by search or favorites.
  const targets = notes.filter(note => note.ownerUid === user.uid && !note.trashedAt &&
    !note.localOnly && note.folder === folder);
  if (targets.length) return { folder, targets };
}

function openFolderRename() {
  const plan = selectedFolder();
  if (!plan || renameFolderDialog.open) return;
  renamePlan = plan;
  document.getElementById('renameFolderInfo').textContent =
    `“${plan.folder}” 폴더의 노트 ${plan.targets.length}개에 적용합니다. 검색과 즐겨찾기에서 보이지 않는 노트도 포함됩니다.`;
  renameFolderInput.value = plan.folder;
  renameFolderError.textContent = '';
  renameFolderDialog.showModal();
  renameFolderInput.select();
}

function submitFolderRename(event) {
  event.preventDefault();
  if (!renameFolderDialog.open || !renamePlan) return;
  const { folder, targets } = renamePlan;
  const current = selectedFolder();
  const ids = new Set(current?.targets.map(note => note.id));
  if (current?.folder !== folder || ids.size !== targets.length || targets.some(note => !ids.has(note.id))) {
    renameFolderDialog.close();
    setStatus('폴더의 노트가 변경되었습니다. 목록을 확인한 뒤 다시 시도하세요.', true);
    return;
  }
  const name = renameFolderInput.value.trim().normalize('NFC');
  let error;
  if (!name || name.length > renameFolderInput.maxLength) error = '폴더 이름을 1~80자로 입력하세요.';
  else if (name === folder.normalize('NFC')) error = '현재 이름과 다른 이름을 입력하세요.';
  else if (['미분류', '모든 폴더'].includes(name)) error = '필터 이름은 사용할 수 없습니다.';
  else if (notes.some(note => !note.trashedAt && !note.localOnly && note.folder.trim().normalize('NFC') === name)) {
    error = '이미 사용 중인 폴더 이름입니다. 다른 이름을 입력하세요.';
  }
  if (error) {
    renameFolderError.textContent = error;
    renameFolderInput.focus();
    return;
  }
  renamePlan.destination = name;
  renameFolderDialog.close();
  moveFolderNotes(renamePlan);
}

function deleteFolder() {
  const plan = selectedFolder();
  if (!plan) return;
  const { folder, targets } = plan;
  if (!window.confirm(
    `“${folder}” 폴더를 삭제할까요?\n\n검색과 즐겨찾기 필터에 관계없이 이 폴더의 노트 ${targets.length}개를 모두 미분류로 옮깁니다. 노트와 첨부 파일은 그대로 보관됩니다.`
  )) return;
  moveFolderNotes(plan);
}

async function moveFolderNotes({ folder, targets, destination = '' }) {
  const currentSession = session;
  rememberDraft();
  listBusy = true;
  newNoteBtn.disabled = true;
  updateEditorState();
  updateSelectModeUi();
  let moved = 0;
  try {
    const batchSize = 50;
    for (let start = 0; start < targets.length; start += batchSize) {
      const batch = targets.slice(start, start + batchSize);
      setStatus(`${destination ? '폴더 이름을 변경하는 중' : '미분류로 옮기는 중'}… ${moved}/${targets.length}`);
      await transactNotes(batch, (tx, ref, note) => {
        tx.update(ref, { folder: destination, revision: note.revision + 1 });
      });
      if (currentSession !== session) return;
      moved += batch.length;
      rememberDraft();
      // A listener can arrive before or after the transaction resolves.
      const originals = new Map(batch.map(note => [note.id, note]));
      notes = notes.map(note => {
        const before = originals.get(note.id);
        return before && !note.trashedAt && !note.localOnly && sameVersion(note, before)
          ? { ...note, folder: destination, revision: note.revision + 1 } : note;
      });
      refreshList();
    }
    const remaining = notes.some(note => !note.trashedAt && !note.localOnly && note.folder === folder);
    if (remaining) setStatus(`노트 ${moved}개를 옮겼습니다. 새로 추가된 노트가 있어 기존 폴더가 남아 있습니다.`);
    else if (destination) setStatus(`폴더 이름을 변경했습니다. “${folder}” → “${destination}” · 노트 ${moved}개`);
    else setStatus(`“${folder}” 폴더를 삭제하고 노트 ${moved}개를 미분류로 옮겼습니다.`);
  } catch (err) {
    if (currentSession === session) {
      setStatus((moved ? `노트 ${moved}개를 옮긴 후 중단했습니다. ` : '') + toKoreanErrorMessage(err), true);
    }
  } finally {
    if (currentSession === session) {
      renamePlan = null;
      listBusy = false;
      newNoteBtn.disabled = false;
      updateEditorState();
      updateSelectModeUi();
    }
  }
}

async function changeTrash(targets, restore = false) {
  const currentSession = session;
  const user = getUser();
  if (!targets.length || !user || listBusy || savingId) return;
  if (!restore && !window.confirm(targets.length === 1
    ? `"${targets[0].title}" 노트를 휴지통으로 옮길까요? 7일 후 영구 삭제됩니다.`
    : `선택한 노트 ${targets.length}개를 휴지통으로 옮길까요? 7일 후 영구 삭제됩니다.`)) return;
  rememberDraft();
  listBusy = true;
  updateEditorState();
  updateSelectModeUi();
  let count = 0;
  try {
    for (const note of targets) {
      if (note.localOnly || !!note.trashedAt !== restore) continue;
      const revision = note.revision + 1;
      await transactNote(note, (tx, ref) => {
        tx.update(ref, { trashedAt: restore ? null : serverTimestamp(), revision });
        if (!restore) {
          tx.set(doc(collection(db, 'audit_logs')), {
            type: 'note_trashed', noteId: note.id, noteTitle: note.title,
            actorUid: user.uid, actorEmail: user.email || null,
            deletedContent: note.content, deletedAt: serverTimestamp()
          });
        }
      });
      if (currentSession !== session) return;
      rememberDraft();
      const index = notes.findIndex(item => item.id === note.id);
      if (index >= 0 && sameVersion(notes[index], note)) {
        notes[index] = { ...note, revision, trashedAt: restore ? null : new Date() };
      }
      selectedNoteIds.delete(note.id);
      count++;
      refreshList();
    }
    noteSelectionMode = false;
    renderNotes();
    setStatus(restore ? '노트를 복원했습니다.' : `노트 ${count}개를 휴지통으로 옮겼습니다.`);
  } catch (err) {
    if (currentSession === session) {
      setStatus((count ? `${count}개 처리 후 중단했습니다. ` : '') + toKoreanErrorMessage(err), true);
    }
  } finally {
    if (currentSession === session) {
      listBusy = false;
      updateEditorState();
      updateSelectModeUi();
    }
  }
}

function discardDraft() {
  const note = getSelectedNote();
  if (!note || !window.confirm('저장하지 않은 초안을 버릴까요?')) return;
  storeDraft(note.id, undefined);
  if (note.localOnly) {
    notes = notes.filter(item => item.id !== note.id);
    refreshList();
  } else {
    showSelection(note.id);
  }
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

  unsubNotes = onSnapshot(notesQuery, snapshot => {
    if (currentSession !== session) return;
    rememberDraft();
    notes = snapshot.docs.map(readNote).filter(Boolean);
    // Retain drafts of missing notes without writing the draft to a deleted path.
    const liveIds = new Set(snapshot.docs.map(snap => snap.id));
    for (const [id, draft] of drafts) {
      if (draft.base && !liveIds.has(id)) {
        notes.push({ ...noteFields(draft), id, localOnly: true });
      }
    }
    for (const id of selectedNoteIds) {
      if (!notes.some(note => note.id === id && !note.trashedAt && !note.localOnly)) selectedNoteIds.delete(id);
    }
    if (pendingCreatedId && notes.some(note => note.id === pendingCreatedId)) {
      selectedNoteId = pendingCreatedId;
      pendingCreatedId = null;
      setView('all', true);
    }
    refreshList();
  }, err => {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  });
}

function startCommitListener() {
  const currentSession = session;
  const note = getSelectedNote();
  const noteId = note?.localOnly || (note?.trashedAt && !trashRemaining(note)) ? null : selectedNoteId;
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
          id: snap.id,
          refSnap: snap,
          titleSnapshot: data.titleSnapshot,
          contentSnapshot: data.contentSnapshot,
          folder: data.folder || '',
          pinned: data.pinned === true,
          revision: data.revision || 0,
          attachments: data.attachments || [],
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
    const cutoff = Date.now() - 7 * DAY;
    const base = [collection(db, 'audit_logs'), where('deletedAt', '>', new Date(cutoff)),
      orderBy('deletedAt', 'desc'), limit(ADMIN_PAGE_SIZE)];
    const q = adminDeletesCursor ? query(...base, startAfter(adminDeletesCursor)) : query(...base);
    const snapshot = await getDocs(q);
    if (currentSession !== session) return;
    const items = snapshot.docs
      .map((snap) => snap.data())
      .map((data) => ({
        type: data.type,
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

function openDetailModal(title, content, filename) {
  detailModalTitle.textContent = title;
  detailModalContent.value = content;
  detailDownloadName = filename || 'detail.txt';
  detailModal.classList.remove('hidden');
}

function closeDetailModal() {
  detailModal.classList.add('hidden');
}

function displayAccount(email) {
  return email.endsWith('@' + EMAIL_DOMAIN) ? email.split('@')[0] : email;
}

function setPasswordBusy(busy) {
  passwordSubmit.disabled = passwordCancel.disabled = busy;
  currentPassword.readOnly = newPassword.readOnly = confirmPassword.readOnly = busy;
  passwordSubmit.textContent = busy ? '변경 중…' : '변경하기';
}

function clearPasswordForm() {
  passwordRequest = null;
  passwordForm.reset();
  passwordAccount.value = '';
  passwordHelp.textContent = '';
  passwordError.textContent = '';
  setPasswordBusy(false);
}

function closePasswordDialog() {
  clearPasswordForm();
  if (passwordDialog.open) passwordDialog.close();
}

passwordBtn.addEventListener('click', () => {
  const user = getUser();
  if (!user?.email || passwordDialog.open || user.uid !== signedInUid) return;
  clearPasswordForm();
  // Bind both Auth operations to this signed-in user, including for administrators.
  passwordRequest = { session, user, uid: user.uid, email: user.email };
  passwordAccount.value = user.email;
  passwordHelp.textContent = `“${displayAccount(user.email)}” 계정의 비밀번호를 변경합니다. 이메일 인증은 필요하지 않습니다.`;
  passwordDialog.showModal();
  currentPassword.focus();
});
passwordCancel.addEventListener('click', closePasswordDialog);
passwordDialog.addEventListener('cancel', event => {
  event.preventDefault();
  if (!passwordSubmit.disabled) closePasswordDialog();
});
passwordDialog.addEventListener('close', () => {
  if (!passwordDialog.open) clearPasswordForm();
});
window.addEventListener('pagehide', () => {
  if (passwordDialog.open) closePasswordDialog();
});
passwordForm.addEventListener('input', () => { passwordError.textContent = ''; });

function isCurrentPasswordRequest(request) {
  if (!request || request !== passwordRequest || !passwordDialog.open) return false;
  if (request.session === session && request.user === getUser() &&
      request.uid === request.user.uid && request.email === request.user.email) return true;
  closePasswordDialog();
  return false;
}

function passwordFailure(code, updating) {
  if (code === 'auth/network-request-failed') return updating
    ? '연결이 끊겨 변경 여부를 확인하지 못했습니다. 시크릿 창에서 새 비밀번호로 로그인을 확인하세요.'
    : '네트워크 연결을 확인하고 다시 시도하세요.';
  if (code === 'auth/too-many-requests') return '요청이 너무 많습니다. 잠시 후 다시 시도하세요.';
  if (['auth/wrong-password', 'auth/invalid-credential', 'auth/invalid-login-credentials'].includes(code))
    return '현재 비밀번호를 확인하세요.';
  if (['auth/weak-password', 'auth/password-does-not-meet-requirements'].includes(code))
    return '새 비밀번호가 보안 기준을 충족하지 않습니다. 더 긴 비밀번호를 사용하세요.';
  if (['auth/requires-recent-login', 'auth/user-token-expired', 'auth/invalid-user-token', 'auth/user-mismatch'].includes(code))
    return '로그인 상태가 변경되었습니다. 초안을 저장한 뒤 다시 로그인하세요.';
  return '비밀번호를 변경하지 못했습니다. 잠시 후 다시 시도하세요.';
}

passwordForm.addEventListener('submit', async event => {
  event.preventDefault();
  const request = passwordRequest;
  if (passwordSubmit.disabled || !isCurrentPasswordRequest(request)) return;
  const next = newPassword.value;
  function invalid(field, message) {
    passwordError.textContent = message;
    field.focus();
  }
  if (!currentPassword.value) return invalid(currentPassword, '현재 비밀번호를 입력하세요.');
  if (!next.trim() || [...next].length < 6) return invalid(newPassword, '새 비밀번호를 6자 이상 입력하세요.');
  if (next === currentPassword.value) return invalid(newPassword, '현재 비밀번호와 다른 비밀번호를 입력하세요.');
  const id = request.email.split('@')[0].toLowerCase();
  if ([id, request.email.toLowerCase()].includes(next.trim().toLowerCase()))
    return invalid(newPassword, '아이디나 이메일과 다른 비밀번호를 입력하세요.');
  if (next !== confirmPassword.value) return invalid(confirmPassword, '새 비밀번호가 일치하지 않습니다.');

  let updating = false;
  setPasswordBusy(true);
  passwordError.textContent = '';
  try {
    const credential = EmailAuthProvider.credential(request.email, currentPassword.value);
    const verified = await reauthenticateWithCredential(request.user, credential);
    if (!isCurrentPasswordRequest(request)) return;
    if (verified.user.uid !== request.uid) {
      closePasswordDialog();
      setStatus('계정이 변경되어 비밀번호 변경을 중단했습니다.', true);
      return;
    }
    updating = true;
    await updatePassword(request.user, next);
    if (!isCurrentPasswordRequest(request)) return;
    closePasswordDialog();
    setStatus('비밀번호를 변경했습니다. 다음 로그인부터 새 비밀번호를 사용하세요.');
  } catch (error) {
    if (!isCurrentPasswordRequest(request)) return;
    passwordForm.reset();
    passwordAccount.value = request.email;
    setPasswordBusy(false);
    invalid(currentPassword, passwordFailure(error?.code, updating));
  }
});

document.getElementById('loginForm').addEventListener('submit', async event => {
  event.preventDefault();
  if (loginBtn.disabled) return;
  loginStatus.textContent = '';
  const idValue = emailInput.value.trim().toLowerCase();
  if (!idValue || !passwordInput.value) {
    loginStatus.textContent = '아이디와 비밀번호를 입력하세요.';
    (idValue ? passwordInput : emailInput).focus();
    return;
  }
  const email = idValue.includes('@') ? idValue : `${idValue}@${EMAIL_DOMAIN}`;
  loginBtn.disabled = true;
  loginBtn.textContent = '로그인 중…';
  emailInput.readOnly = passwordInput.readOnly = true;
  try {
    await signInWithEmailAndPassword(auth, email, passwordInput.value);
    emailInput.value = '';
  } catch (err) {
    loginStatus.textContent = err?.code === 'auth/network-request-failed'
      ? '네트워크 연결을 확인하고 다시 시도하세요.'
      : err?.code === 'auth/too-many-requests'
        ? '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.'
        : '로그인에 실패했습니다. 아이디와 비밀번호를 확인하세요.';
  } finally {
    passwordInput.value = '';
    emailInput.readOnly = passwordInput.readOnly = false;
    loginBtn.disabled = false;
    loginBtn.textContent = '로그인';
    if (loginStatus.textContent) passwordInput.focus();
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
bulkDeleteBtn.addEventListener('click', () => {
  changeTrash(visibleNotes().filter(note => selectedNoteIds.has(note.id)));
});

for (const field of [noteTitleInput, editor, folderInput, messageInput]) {
  field.addEventListener('input', () => {
    rememberDraft();
    updateEditorState();
  });
}
pinNoteBtn.addEventListener('click', () => {
  setPinned(!getDraft().pinned);
  rememberDraft();
  updateEditorState();
});
for (const button of viewButtons) {
  button.addEventListener('click', () => {
    rememberDraft();
    setView(button.dataset.view, true);
    refreshList();
  });
}
function filterNotes() {
  rememberDraft();
  selectedNoteIds.clear();
  refreshList();
}
noteSearch.addEventListener('input', filterNotes);
folderFilter.addEventListener('change', filterNotes);
renameFolderBtn.addEventListener('click', openFolderRename);
document.getElementById('renameFolderForm').addEventListener('submit', submitFolderRename);
document.getElementById('renameFolderCancel').addEventListener('click', () => renameFolderDialog.close());
renameFolderInput.addEventListener('input', () => { renameFolderError.textContent = ''; });
renameFolderDialog.addEventListener('close', () => {
  if (!renameFolderDialog.open && !renamePlan?.destination) renamePlan = null;
});
deleteFolderBtn.addEventListener('click', deleteFolder);
originalBtn.addEventListener('click', () => {
  const note = getSelectedNote();
  if (note) openDetailModal('서버 원본', note.title + '\n\n' + note.content, 'original.txt');
});
discardDraftBtn.addEventListener('click', discardDraft);
saveCopyBtn.addEventListener('click', async () => {
  const note = getSelectedNote();
  if (!note || (note.trashedAt && !trashRemaining(note))) return;
  const currentSession = session;
  const draft = drafts.get(note.id);
  const fields = note.trashedAt && draft?.base ? draft : getDraft();
  copying = true;
  saveCopyBtn.disabled = true;
  updateFolderAction();
  try {
    await createCopy({ ...fields, title: (fields.title.trim() || 'Untitled note') + ' (사본)' }, { sourceId: note.id });
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) {
      copying = false;
      updateEditorState();
    }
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
  updateFolderAction();
  try {
    await createNote();
  } catch (err) {
    if (currentSession === session) setStatus(toKoreanErrorMessage(err), true);
  } finally {
    if (currentSession === session) {
      newNoteBtn.disabled = false;
      updateFolderAction();
    }
  }
});

commitBtn.addEventListener('click', commitCurrentNote);
deleteNoteBtn.addEventListener('click', () => {
  const note = getSelectedNote();
  if (note?.localOnly) discardDraft();
  else if (note) changeTrash([note]);
});
restoreNoteBtn.addEventListener('click', () => {
  const note = getSelectedNote();
  if (note?.trashedAt && trashRemaining(note)) changeTrash([note], true);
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

// Keep the core editor available if an optional tool fails to load or render.
function notifyAddon(method) {
  try { addons?.[method]?.(); }
  catch (err) { console.warn('노트 도구를 갱신할 수 없습니다.', err); }
}

try {
  addons = window.installNoteAddons?.({
    db, collection, doc, getDoc, getDocs, setDoc, addDoc, query, where, orderBy, startAfter, limit,
    serverTimestamp, runTransaction, Timestamp, getUser, getSession: () => session, isAdmin: () => isAdmin,
    getNotes: () => notes, getSelectedNote, getDraft, setDraft, setAttachments: attachments => setDraft({ attachments }),
    getCommits: () => currentCommits, getAdminCommits: () => adminCommitsAll, getAdminDeletes: () => adminDeletesAll,
    setStatus, selectNote, createCopy, openDetailModal
  });
} catch (err) {
  console.warn('추가 노트 도구를 불러올 수 없습니다.', err);
}

onAuthStateChanged(auth, async (user) => {
  const currentSession = ++session;
  signedInUid = user?.uid || null;
  closePasswordDialog();
  accountName.textContent = '';
  passwordBtn.disabled = true;
  renamePlan = null;
  if (renameFolderDialog.open) renameFolderDialog.close();
  renameFolderInput.value = '';
  renameFolderError.textContent = '';
  document.getElementById('renameFolderInfo').textContent = '';
  clearRealtime();
  notes = [];
  selectedNoteId = null;
  pendingCreatedId = null;
  savingId = null;
  pendingWrite = false;
  copying = false;
  listBusy = false;
  clearDrafts();
  setView('all', true);
  refreshFolders();
  renderNotes();
  clearEditorPanels();
  authorInput.value = '';
  passwordInput.value = '';
  loginStatus.textContent = '';
  newNoteBtn.disabled = false;
  isAdmin = false;
  hideAdminPanel();
  closeDetailModal();
  detailModalTitle.textContent = '';
  detailModalContent.value = '';
  setStatus('');
  updateEditorState();
  notifyAddon('onAuth');
  if (!user) {
    showLogin();
    return;
  }

  try {
    loadDrafts(user.uid);
    isAdmin = ADMIN_EMAILS.includes((user.email || '').toLowerCase());
    await ensureInitialData();
    if (currentSession !== session) return;

    startNotesListener();
    startAdminListeners();

    accountName.textContent = displayAccount(user.email || '');
    passwordBtn.disabled = !user.email;
    showApp();
    setStatus('Connected.');
  } catch (err) {
    if (currentSession !== session) return;
    showLogin();
    loginStatus.textContent = `설정 오류: ${toKoreanErrorMessage(err)}`;
    loginStatus.style.color = '#f87171';
  }
});
