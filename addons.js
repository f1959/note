// Optional editor tools. All Firestore requests use the signed-in app's existing SDK instance.
(() => {
  'use strict';

  const PART = 512 * 1024;
  const MAX_BYTES = 4 * 1024 * 1024;
  const MAX_PARTS = 9;
  const MAX_FILES = 8;
  const PAGE = 50;
  const $ = id => document.getElementById(id);
  const node = (tag, text, className) => {
    const el = document.createElement(tag);
    if (text != null) el.textContent = text;
    if (className) el.className = className;
    return el;
  };
  const datestr = d => d ? new Date(d).toLocaleString() : '날짜 없음';
  const iso = d => d ? new Date(d).toISOString() : null;
  const label = file => file.name + ' · ' + Math.ceil(file.size / 1024).toLocaleString() + ' KB';
  const safeName = name => name.replace(/[/\\:*?"<>|\x00-\x1f]/g, '_').slice(0, 200) || 'file';
  const error = message => { throw new Error(message); };

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = node('a');
    a.href = url;
    a.download = safeName(name);
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }

  // Long notes fall back to a linear comparison of the changed region.
  function compare(oldText, newText) {
    const a = oldText.split('\n'), b = newText.split('\n');
    let start = 0, endA = a.length, endB = b.length;
    while (start < endA && start < endB && a[start] === b[start]) start++;
    while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
    const changes = [];
    const output = (type, line) => {
      const last = changes[changes.length - 1];
      if (last?.type === type) last.lines.push(line);
      else changes.push({ type, lines: [line] });
    };
    const rows = endA - start, cols = endB - start;
    const bounded = (rows + 1) * (cols + 1) <= 500000;
    const stride = cols + 1;
    const lcs = bounded ? new Uint32Array((rows + 1) * stride) : null;
    if (lcs) {
      for (let i = rows - 1; i >= 0; i--) {
        for (let j = cols - 1; j >= 0; j--) {
          const k = i * stride + j;
          lcs[k] = a[i + start] === b[j + start] ? 1 + lcs[k + stride + 1] : Math.max(lcs[k + 1], lcs[k + stride]);
        }
      }
    }
    for (let i = 0, j = 0; i < rows || j < cols;) {
      if (i < rows && j < cols && a[i + start] === b[j + start]) {
        output('equal', a[start + i]); i++; j++;
      } else if (i < rows && (j === cols || !lcs || lcs[(i + 1) * stride + j] >= lcs[i * stride + j + 1])) {
        output('removed', a[start + i++]);
      } else output('added', b[start + j++]);
    }
    return changes;
  }

  function validateFiles(items) {
    if (!Array.isArray(items) || items.length > MAX_FILES) error('한 노트에 최대 8개까지 첨부할 수 있습니다.');
    let bytes = 0, count = 0;
    const ids = new Set();
    const files = items.map(({ id, name, type, size, chunks }) => {
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id) || ids.has(id) || !Number.isSafeInteger(size) || size < 0 ||
          chunks !== Math.max(1, Math.ceil(size / PART)) || typeof name !== 'string' || name.length > 255 ||
          typeof type !== 'string' || type.length > 200) error('첨부 정보가 올바르지 않습니다.');
      ids.add(id);
      bytes += size;
      count += chunks;
      return { id, name, type, size, chunks };
    });
    if (bytes > MAX_BYTES || count > MAX_PARTS) error('노트당 최대 4 MiB, 512 KiB 단위로 합계 9개 조각까지 첨부할 수 있습니다.');
    return files;
  }

  function validateParts(file, parts) {
    if (!Array.isArray(parts) || parts.length !== file.chunks) error('첨부 조각이 누락되었습니다.');
    return parts.map((part, i) => {
      const size = Math.min(PART, file.size - i * PART);
      if (typeof part !== 'string' || part.length !== 4 * Math.ceil(size / 3) || atob(part).length !== size) {
        error('첨부 크기가 일치하지 않습니다.');
      }
      return part;
    });
  }

  function encode(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result.split(',').pop());
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  // Draft bytes stay local until a note commit. IndexedDB failures leave a tab-only copy.
  function localFiles() {
    const pending = new Map();
    let connection;
    function requestStore() {
      return connection ||= new Promise((resolve, reject) => {
        const req = indexedDB.open('note-local-files-v1', 1);
        req.onupgradeneeded = () => req.result.createObjectStore('parts');
        req.onerror = () => reject(req.error);
        req.onblocked = () => reject(new Error('첨부 임시 저장소 잠김'));
        req.onsuccess = () => resolve(req.result);
      });
    }
    async function store(operation) {
      const db = await requestStore();
      return new Promise((resolve, reject) => {
        const tx = db.transaction('parts', 'readwrite');
        const request = operation(tx.objectStore('parts'));
        tx.oncomplete = () => resolve(request?.result);
        tx.onabort = () => reject(tx.error);
      });
    }
    return {
      async put(key, parts) {
        pending.set(key, parts);
        try { await store(s => s.put(parts, key)); return true; }
        catch { return false; }
      },
      async get(key) { return pending.get(key) || await store(s => s.get(key)).catch(() => null); },
      async remove(key) {
        pending.delete(key);
        await store(s => s.delete(key)).catch(() => {});
      },
      async clear(uid) {
        const prefix = uid + '/';
        for (const key of pending.keys()) if (key.startsWith(prefix)) pending.delete(key);
        await store(s => {
          const keys = s.openKeyCursor(IDBKeyRange.bound(prefix, prefix + '\uffff'));
          keys.onsuccess = () => {
            if (!keys.result) return;
            s.delete(keys.result.key);
            keys.result.continue();
          };
        }).catch(() => {});
      }
    };
  }

  window.installNoteAddons = api => {
    const { db, doc, collection, getDocs, getDoc, query, orderBy, startAfter, limit, serverTimestamp,
      getUser, getSession, getSelectedNote, getNotes, getDraft, setStatus } = api;
    const local = localFiles();
    let uid = getUser()?.uid;
    let displayedId = null;
    let modalVersion = 0;
    let previewUrl;
    const guard = (id = null) => {
      const session = getSession(), owner = getUser()?.uid;
      return () => {
        if (!owner || session !== getSession() || getUser()?.uid !== owner) error('계정이 변경되었습니다.');
        if (id && getSelectedNote()?.id !== id) error('선택한 노트가 변경되었습니다.');
        return owner;
      };
    };
    const historyRef = id => collection(db, 'notes', id, 'commits');
    const partRef = (id, file, i) => doc(db, 'notes', id, 'commits', 'part-' + file.id + '-' + i);
    const fileKey = (id, file) => getUser().uid + '/' + id + '/' + file.id;
    const editable = () => {
      const n = getSelectedNote();
      return n && !n.localOnly && !n.trashedAt;
    };

    const modal = node('dialog', null, 'note-dialog');
    const modalHead = node('div', null, 'tool-row');
    const heading = node('h2');
    const details = node('div');
    const info = node('p', '', 'status');
    info.setAttribute('role', 'status');
    heading.id = 'noteDialogTitle';
    modal.setAttribute('aria-labelledby', heading.id);
    function showError(e) {
      if (modal.open) info.textContent = e.message;
      else setStatus(e.message, true);
    }
    function button(title, action, primary = false) {
      const btn = node('button', title, primary ? '' : 'secondary');
      btn.type = 'button';
      btn.addEventListener('click', async () => {
        const session = getSession();
        btn.disabled = true;
        try { await action(); }
        catch (e) { if (session === getSession()) showError(e); }
        finally { if (session === getSession()) btn.disabled = false; }
      });
      return btn;
    }
    modalHead.append(heading, button('닫기', () => modal.close()));
    modal.append(modalHead, info, details);
    document.body.append(modal);
    function clearDialog() {
      modalVersion++;
      details.replaceChildren();
      info.textContent = '';
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      previewUrl = null;
    }
    modal.addEventListener('close', () => { if (!modal.open) clearDialog(); });
    function dialog(title) {
      clearDialog();
      heading.textContent = title;
      if (!modal.open) modal.showModal();
      const version = modalVersion;
      return () => modal.open && modalVersion === version;
    }

    async function readParts(noteId, file, check, allowDraft = true) {
      check();
      const pending = allowDraft && await local.get(fileKey(noteId, file));
      if (pending) return validateParts(file, pending);
      const parts = [];
      for (let i = 0; i < file.chunks; i++) {
        check();
        const snap = await getDoc(partRef(noteId, file, i));
        if (!snap.exists()) error('첨부를 찾지 못했습니다. 파일을 다시 추가해 주세요.');
        parts.push(snap.data().bytes);
      }
      check();
      return validateParts(file, parts);
    }

    // Binary parts do not have ts, so normal orderBy('ts') history never downloads them.
    function stageParts(tx, noteId, file, parts, check) {
      const ownerUid = check();
      parts.forEach((bytes, i) => tx.set(partRef(noteId, file, i), { ownerUid, kind: 'part', bytes }));
    }

    async function prepareAttachments(id, manifest) {
      const files = validateFiles(manifest);
      const check = guard();
      const saved = getNotes().find(n => n.id === id)?.attachments || [];
      const staged = [];
      for (const file of files) {
        check();
        if (saved.some(stored => stored.id === file.id)) continue;
        const key = fileKey(id, file);
        const parts = await local.get(key);
        if (parts) staged.push({ key, file, parts: validateParts(file, parts) });
        else await readParts(id, file, check, false);
      }
      return {
        stage(tx) {
          for (const part of staged) stageParts(tx, id, part.file, part.parts, check);
        },
        finish() { return Promise.all(staged.map(p => local.remove(p.key))); }
      };
    }

    async function copyAttachments(source, target, manifest) {
      const check = guard();
      const files = validateFiles(manifest);
      const all = [];
      for (const file of files) all.push(await readParts(source, file, check));
      check();
      if (files.length) await api.runTransaction(db, async tx => {
        files.forEach((file, i) => stageParts(tx, target, file, all[i], check));
      });
      return files;
    }

    const picker = node('input');
    picker.type = 'file';
    picker.multiple = true;
    picker.hidden = true;
    const addFile = button('파일 첨부', () => picker.click());
    const fileList = node('div', null, 'attachment-list');
    const fileBar = node('div', null, 'tool-row');
    fileBar.append(picker, addFile, node('span', '캡처 붙여넣기 가능 · 합계 4 MiB', 'status'));
    $('editorTools').append(fileBar, fileList);
    let preparing = false;
    async function attach(input) {
      if (!input.length || !editable() || preparing) return;
      preparing = true;
      const id = getSelectedNote().id, check = guard(id), session = getSession();
      const keys = [];
      try {
        const files = input.map(file => ({
          name: file.name || 'image.png', type: file.type, size: file.size, id: crypto.randomUUID(),
          chunks: Math.max(1, Math.ceil(file.size / PART))
        }));
        validateFiles([...(getDraft().attachments || []), ...files]);
        let persistent = true;
        for (const [i, f] of files.entries()) {
          const parts = [];
          for (let j = 0; j < f.chunks; j++) parts.push(await encode(input[i].slice(j * PART, (j + 1) * PART)));
          check();
          const key = fileKey(id, f);
          keys.push(key);
          if (!await local.put(key, parts)) persistent = false;
        }
        check();
        if (!editable()) error('첨부할 수 없는 노트입니다.');
        api.setAttachments(validateFiles([...(getDraft().attachments || []), ...files]));
        renderFiles();
        setStatus(persistent ? '첨부를 추가했습니다. 변경 내용을 저장하면 업로드됩니다.' :
          '브라우저 임시 저장소를 사용할 수 없습니다. 탭을 닫기 전에 저장하세요.', !persistent);
      } catch (e) {
        await Promise.all(keys.map(key => local.remove(key)));
        if (session === getSession()) showError(e);
      } finally {
        preparing = false;
      }
    }
    picker.addEventListener('change', () => {
      const files = Array.from(picker.files);
      picker.value = '';
      attach(files);
    });
    $('editor').addEventListener('paste', event => {
      const files = Array.from(event.clipboardData?.files || []);
      if (!files.length || !editable()) return;
      event.preventDefault();
      attach(files);
    });

    async function openFile(id, file, preview) {
      const check = guard(id);
      const parts = await readParts(id, file, check);
      check();
      const blob = new Blob(parts.map(p => Uint8Array.from(atob(p), c => c.charCodeAt(0))),
        { type: preview ? file.type : 'application/octet-stream' });
      if (!preview) return download(blob, file.name);
      dialog(label(file));
      const image = node('img');
      image.alt = file.name;
      previewUrl = URL.createObjectURL(blob);
      image.src = previewUrl;
      image.onerror = () => { if (details.contains(image)) info.textContent = '이미지를 열 수 없습니다.'; };
      details.append(image);
    }
    function renderFiles() {
      addFile.disabled = !editable();
      fileBar.hidden = !editable();
      fileList.replaceChildren();
      const selected = getSelectedNote();
      if (!selected) return;
      const files = getDraft().attachments || [];
      for (const file of files) {
        const row = node('div', null, 'tool-row');
        row.append(node('span', label(file)));
        if (/^image\/(png|webp|gif|jpeg|avif)$/i.test(file.type)) {
          row.append(button('보기', () => openFile(selected.id, file, true)));
        }
        row.append(button('다운로드', () => openFile(selected.id, file, false)));
        if (editable()) row.append(button('제거', async () => {
          if (selected.id !== getSelectedNote()?.id || !editable()) return;
          api.setAttachments(getDraft().attachments.filter(item => item.id !== file.id));
          renderFiles();
          setStatus('현재 초안에서 첨부를 제거했습니다. 이전 저장 이력은 유지됩니다.');
          await local.remove(fileKey(selected.id, file));
        }));
        fileList.append(row);
      }
    }

    function mapCommit(snap) {
      const item = snap.data();
      return {
        titleSnapshot: item.titleSnapshot ?? '', contentSnapshot: item.contentSnapshot ?? '',
        message: item.message || '', author: item.author || '', revision: item.revision || 0,
        folder: item.folder, pinned: item.pinned,
        attachments: item.attachments || [], ts: item.ts?.toDate?.() || null, refSnap: snap
      };
    }
    function showVersion(selected, version) {
      const previous = { title: version.titleSnapshot ?? '', content: version.contentSnapshot ?? '',
        attachments: version.attachments || [] };
      const current = getDraft();
      const check = guard(selected.id);
      const live = dialog('이전 버전과 현재 편집본 비교');
      info.textContent = [datestr(version.ts), version.author, version.message].filter(Boolean).join(' · ');
      const legend = node('div', null, 'tool-row');
      legend.append(node('span', '− 이전 버전', 'removed'), node('span', '+ 현재 편집본', 'added'));
      const diff = node('pre', null, 'note-diff');
      const lines = item => [item.title, ...item.attachments.map(file => '첨부 ' + label(file)), '', item.content].join('\n');
      const changes = compare(lines(previous), lines(current));
      if (!changes.length) diff.textContent = '변경된 내용이 없습니다.';
      for (const change of changes) {
        const prefix = { removed: '− ', added: '+ ', equal: '  ' }[change.type];
        diff.append(node('span', change.lines.map(line => prefix + line).join('\n') + '\n', change.type));
      }
      const old = node('details');
      old.append(node('summary', '이전 버전 전체 보기'), node('pre', previous.title + '\n\n' + previous.content));
      for (const file of previous.attachments) old.append(button(label(file), () => openFile(selected.id, file, false)));
      const actions = node('div', null, 'tool-row');
      actions.append(button('새 노트로 복원', async () => {
        check();
        if (!window.confirm('이전 버전을 별도 노트로 저장할까요?')) return;
        await api.createCopy({ ...previous, title: previous.title + ' (복원)', folder: selected.folder || '',
          pinned: false, message: '이전 버전 복원' }, { sourceId: selected.id });
        if (live()) modal.close();
      }));
      if (editable()) actions.append(button('편집창에 불러오기', () => {
        check();
        if (!editable()) return;
        if (!window.confirm('현재 초안을 이전 버전으로 바꿀까요? 저장 버튼을 누르면 새 이력으로 기록됩니다.')) return;
        api.setDraft({ ...previous, message: datestr(version.ts) + ' 버전 복원' });
        renderFiles();
        modal.close();
        setStatus('이전 버전을 불러왔습니다. 확인 후 저장하세요.');
      }, true));
      details.append(legend, diff, old, actions);
    }

    const historyMore = button('이전 이력 더보기', async () => {
      const selected = getSelectedNote();
      if (!selected || !cursor) return;
      const check = guard(selected.id), after = cursor;
      const page = await getDocs(query(historyRef(selected.id), orderBy('ts', 'desc'), startAfter(cursor), limit(20)));
      check();
      if (after !== cursor) return;
      cursor = page.docs.at(-1);
      for (const snap of page.docs) {
        const item = mapCommit(snap);
        const li = node('li', [datestr(item.ts), item.author, item.message].join(' · '));
        li.append(button('비교', () => showVersion(selected, item)));
        $('commitList').append(li);
      }
      historyMore.hidden = page.docs.length < 20;
    });
    let cursor = null;
    $('historyTools').append(historyMore);
    historyMore.hidden = true;
    function onCommits() {
      const selected = getSelectedNote(), items = api.getCommits();
      cursor = items.at(-1)?.refSnap;
      historyMore.hidden = !cursor || items.length < 20;
      const rows = $('commitList').children;
      if (selected) items.forEach((item, i) => {
        if (rows[i] && !rows[i].querySelector('button')) {
          rows[i].append(button('비교', () => showVersion(selected, item)));
        }
      });
    }

    // Read each feed in time order. User and text filters only apply to scanned pages.
    const adminBox = node('details');
    const filters = node('form', null, 'tool-row admin-filters');
    function field(name, type = 'search') {
      const input = node('input');
      input.type = type;
      input.placeholder = name;
      input.setAttribute('aria-label', name);
      const wrapper = node('label', name);
      wrapper.append(input);
      filters.append(wrapper);
      return input;
    }
    const actor = field('계정 · 작성자'), keyword = field('제목 · 본문 · 메시지');
    const from = field('시작일', 'date'), until = field('종료일', 'date');
    const results = node('div', null, 'admin-results');
    const progress = node('p', '', 'status');
    const next = button('다음 기록 검색', () => scan(false));
    const search = button('기록 검색', () => scan(true), true);
    next.hidden = true;
    filters.append(search);
    filters.addEventListener('submit', event => { event.preventDefault(); search.click(); });
    adminBox.append(node('summary', '사용자 및 이력 검색'), filters, progress, results, next);
    $('adminTools').append(adminBox);
    let searchState;
    function resetSearch() {
      searchState = null;
      results.replaceChildren();
      progress.textContent = '';
      next.hidden = true;
      search.disabled = false;
    }
    filters.addEventListener('input', resetSearch);
    const day = value => new Date(value + 'T00:00:00');
    async function scan(reset) {
      if (!api.isAdmin()) return;
      const check = guard();
      if (reset) {
        resetSearch();
        const begin = from.value && day(from.value);
        const end = until.value && day(until.value);
        if (end) end.setDate(end.getDate() + 1);
        if (begin && end && begin >= end) error('시작일과 종료일을 확인하세요.');
        searchState = {
          user: actor.value.trim().toLowerCase(), term: keyword.value.trim().toLowerCase(),
          feeds: [{ name: 'admin_commits', key: 'ts' }, { name: 'audit_logs', key: 'deletedAt' }],
          begin, end, scanned: 0, hits: 0
        };
      }
      const state = searchState;
      if (!state || state.busy) return;
      state.busy = true;
      progress.textContent = '검색 중…';
      search.disabled = true;
      try {
        for (const feed of state.feeds) {
          if (feed.done) continue;
          const clauses = [orderBy(feed.key, 'desc'), limit(PAGE)];
          let low = state.begin;
          const deletion = feed.key === 'deletedAt';
          if (deletion) low = new Date(Math.max(Number(low), Date.now() - 7 * 86400000));
          if (low) clauses.push(api.where(feed.key, '>=', low));
          if (state.end) clauses.push(api.where(feed.key, '<', state.end));
          if (feed.cursor) clauses.push(startAfter(feed.cursor));
          const page = await getDocs(query(collection(db, feed.name), ...clauses));
          check();
          if (searchState !== state || !api.isAdmin()) return;
          feed.cursor = page.docs.at(-1);
          feed.done = page.docs.length < PAGE;
          state.scanned += page.docs.length;
          for (const snap of page.docs) {
            const d = snap.data();
            const date = d[feed.key]?.toDate?.();
            if (!date || (low && date < low) || (state.end && date >= state.end)) continue;
            const user = [d.actorEmail, d.author, d.actorUid, d.ownerUid].filter(Boolean).join(' ');
            const title = deletion ? d.noteTitle : d.titleSnapshot;
            const body = deletion ? d.deletedContent : d.contentSnapshot;
            if (!user.toLowerCase().includes(state.user) ||
                ![title, body, d.message].join(' ').toLowerCase().includes(state.term)) continue;
            const result = node('details');
            result.append(node('summary', [deletion ? '삭제' : '저장', datestr(date),
              d.actorEmail || d.author || d.actorUid || d.ownerUid, title].join(' · ')));
            result.append(node('pre', [d.message, body].filter(Boolean).join('\n\n')));
            results.append(result);
            state.hits++;
          }
        }
        const done = state.feeds.every(f => f.done);
        next.hidden = done;
        progress.textContent = state.scanned + '건 확인 · 일치 ' + state.hits + '건 · ' +
          (done ? '검색 완료' : '더 검색할 기록이 있습니다.') + ' 삭제 이력은 최근 7일만 조회합니다.';
      } catch (e) {
        if (state === searchState) progress.textContent = '검색을 완료하지 못했습니다. ' + e.message;
      } finally {
        if (state === searchState) { state.busy = false; search.disabled = false; }
      }
    }

    // Backup format contains only the current user's saved notes. Never serialize SDK refs or credentials.
    const backupNotes = () => getNotes().filter(n => !n.localOnly &&
      (!n.trashedAt || Number(n.trashedAt) > Date.now() - 7 * 86400000));
    const fileName = ext => 'notes-' + new Date().toISOString().slice(0, 10) + '.' + ext;
    const backup = button('백업 · 복원', openBackup);
    $('noteTools').append(backup);
    async function collectNote(note, check) {
      const versions = [], parts = {};
      let after;
      do {
        check();
        const page = await getDocs(query(historyRef(note.id), orderBy('ts', 'desc'),
          ...(after ? [startAfter(after)] : []), limit(PAGE)));
        check();
        for (const snap of page.docs) {
          const { refSnap, ts, ...version } = mapCommit(snap);
          versions.push({ ...version, ts: iso(ts) });
        }
        after = page.docs.length === PAGE ? page.docs.at(-1) : null;
      } while (after);
      const attachments = note.attachments || [];
      for (const item of [note, ...versions]) {
        for (const f of validateFiles(item.attachments || [])) {
          if (!parts[f.id]) parts[f.id] = await readParts(note.id, f, check, false);
        }
      }
      const { title, content, folder = '', pinned = false, revision = 0 } = note;
      return { id: note.id, title, content, folder, pinned, revision, updatedAt: iso(note.updatedAt),
        trashedAt: iso(note.trashedAt), attachments, versions, parts };
    }

    async function exportJson(live) {
      const check = guard(), notes = backupNotes();
      const blobs = ['{"format":"shared-notes-v1","notes":['];
      for (const [i, n] of notes.entries()) {
        if (!live()) return;
        info.textContent = '이력 및 첨부 읽는 중 · ' + (i + 1) + ' / ' + notes.length;
        const data = await collectNote(n, check);
        if (i) blobs.push(',');
        blobs.push(new Blob([JSON.stringify(data)]));
      }
      check();
      if (!live()) return;
      download(new Blob([...blobs, ']}'], { type: 'application/json' }), fileName('json'));
      info.textContent = notes.length + '개 노트의 백업을 생성했습니다. 다운로드 목록을 확인하세요.';
    }

    function previewArchive(raw) {
      const pack = JSON.parse(raw);
      if (pack?.format !== 'shared-notes-v1' || !Array.isArray(pack.notes)) error('이 사이트에서 내보낸 JSON 백업을 선택하세요.');
      const present = new Set(getNotes().map(n => n.restoreKey).filter(Boolean));
      const eligible = [];
      let duplicate = 0;
      for (const n of pack.notes) {
        if (typeof n?.id !== 'string' || n.id.length > 300 || !n.id || !Array.isArray(n.versions) ||
            typeof n.title !== 'string' || typeof n.content !== 'string' || typeof n.folder !== 'string' ||
            !Number.isSafeInteger(n.revision) || n.revision < 0 || typeof n.pinned !== 'boolean') error('노트 정보가 올바르지 않습니다.');
        const restoreKey = JSON.stringify([n.id, n.revision, iso(n.updatedAt), n.versions.length]);
        if (present.has(restoreKey)) { duplicate++; continue; }
        present.add(restoreKey);
        for (const v of n.versions) {
          if ([v.author, v.message, v.titleSnapshot, v.contentSnapshot].some(s => typeof s !== 'string')) {
            error('이전 버전의 형식을 확인하세요.');
          }
          if (v.ts) iso(v.ts);
        }
        for (const version of [n, ...n.versions]) {
          version.attachments = validateFiles(version.attachments);
          for (const file of version.attachments) validateParts(file, n.parts?.[file.id]);
        }
        eligible.push({ ...n, restoreKey });
      }
      return { eligible, duplicate };
    }

    async function restoreNote(n, check) {
      const ownerUid = check();
      const ref = doc(collection(db, 'notes'));
      const body = {
        title: n.title, content: n.content, ownerUid, pinned: n.pinned, folder: n.folder,
        revision: Math.max(1, n.revision), trashedAt: null, updatedBy: 'backup',
        updatedAt: serverTimestamp(), attachments: []
      };
      // Current rules require a persisted parent before any commit writes. Only create new docs.
      await api.setDoc(ref, { ...body, title: n.title + ' (복원 중)' });
      const uploaded = new Set();
      for (const version of [...n.versions].reverse().concat([null])) {
        check();
        const manifest = (version || n).attachments;
        const add = manifest.filter(file => !uploaded.has(file.id));
        const commit = doc(historyRef(ref.id));
        const entry = {
          author: version?.author || 'backup', message: version ? version.message : '백업에서 복원',
          titleSnapshot: version ? version.titleSnapshot : n.title,
          contentSnapshot: version ? version.contentSnapshot : n.content,
          ts: version?.ts ? new Date(version.ts) : serverTimestamp(), attachments: manifest,
          folder: typeof version?.folder === 'string' ? version.folder : n.folder,
          pinned: typeof version?.pinned === 'boolean' ? version.pinned : n.pinned,
          revision: Number.isSafeInteger(version?.revision) ? version.revision : body.revision,
          ownerUid, actorEmail: getUser().email || null
        };
        await api.runTransaction(db, async tx => {
          check();
          const stored = await tx.get(ref);
          const existing = stored.data();
          if (!stored.exists() || existing.ownerUid !== ownerUid || existing.trashedAt ||
              existing.revision !== body.revision || existing.title !== n.title + ' (복원 중)') {
            error('복원 중인 노트가 다른 창에서 변경되었습니다.');
          }
          for (const file of add) stageParts(tx, ref.id, file, n.parts[file.id], check);
          tx.set(commit, entry);
          if (!version) tx.update(ref, { title: n.title, attachments: manifest, restoreKey: n.restoreKey });
        });
        for (const file of add) uploaded.add(file.id);
      }
    }

    function openBackup() {
      const live = dialog('노트 백업 및 복원');
      info.textContent = '저장된 노트 ' + backupNotes().length + '개 · 휴지통 포함 · 작성 중인 초안 제외';
      const controls = node('div', null, 'tool-row');
      const choose = node('input');
      choose.type = 'file';
      choose.accept = '.json,application/json';
      choose.hidden = true;
      const summary = node('div');
      let busy = false;
      controls.append(button('JSON 전체 백업', () => exportJson(live), true), button('TXT 모아 받기', () => {
        const text = backupNotes().map(n =>
          [n.trashedAt ? '[휴지통]' : '', n.folder, n.title, datestr(n.updatedAt)].filter(Boolean).join(' · ') +
          '\n\n' + n.content).join('\n\n────────────────────────\n\n');
        download(new Blob(['\ufeff', text], { type: 'text/plain;charset=utf-8' }), fileName('txt'));
      }), button('JSON 가져오기', () => { if (!busy) choose.click(); }), choose);
      choose.addEventListener('change', async () => {
        const file = choose.files[0];
        choose.value = '';
        if (!file || busy) return;
        summary.replaceChildren();
        try {
          const raw = await file.text();
          if (!live()) return;
          const { eligible, duplicate } = previewArchive(raw);
          summary.append(node('p', '복원할 노트 ' + eligible.length + '개 · 이미 가져온 버전 ' + duplicate + '개 제외'));
          if (!eligible.length) return;
          const list = node('ul');
          for (const item of eligible) list.append(node('li', item.title + ' · 이력 ' + item.versions.length + '건'));
          summary.append(list, button('새 노트로 복원', async () => {
            if (busy || !live() || !window.confirm(eligible.length + '개를 새 노트로 저장할까요? 휴지통에 있던 노트도 정상 노트로 복원됩니다.')) return;
            const check = guard();
            busy = true;
            summary.replaceChildren();
            let successes = 0;
            const failures = [];
            try {
              for (const [i, note] of eligible.entries()) {
                if (!live()) return;
                check();
                info.textContent = '복원 중 · ' + (i + 1) + ' / ' + eligible.length;
                try { await restoreNote(note, check); successes++; }
                catch (e) { failures.push(note.title + ' — ' + e.message); }
              }
              if (!live()) return;
              info.textContent = successes + '개 복원 · 실패 ' + failures.length + '개';
              if (failures.length) summary.append(node('p', '일부 복사본이 ‘복원 중’으로 남았을 수 있습니다.'), node('pre', failures.join('\n')));
            } finally { busy = false; }
          }, true));
        } catch (e) { if (live()) showError(e); }
      });
      details.append(controls, node('p', 'JSON은 폴더, 즐겨찾기, 저장 이력 및 첨부 파일을 포함합니다. TXT는 현재 본문만 묶습니다. 백업 파일은 안전한 위치에 보관하세요.', 'status'), summary);
    }

    function refresh() {
      const id = getSelectedNote()?.id;
      if (id !== displayedId && modal.open && !heading.textContent.includes('백업')) modal.close();
      displayedId = id;
      renderFiles();
    }
    function onAuth() {
      if (uid && uid !== getUser()?.uid) local.clear(uid);
      uid = getUser()?.uid;
      if (modal.open) modal.close();
      clearDialog();
      resetSearch();
      filters.reset();
      adminBox.open = false;
      search.disabled = next.disabled = false;
      backup.disabled = historyMore.disabled = false;
      fileList.replaceChildren();
      historyMore.hidden = true;
      cursor = null;
      displayedId = null;
    }
    return { refresh, onCommits, onAuth, prepareAttachments, copyAttachments };
  };
})();
