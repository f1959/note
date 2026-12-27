// Run with Node 24 and a demo-note Firestore emulator on 127.0.0.1:18080.
// Replace __CLEANER_UID__ in the emulator's rules copy with unitCleanerForTests1234567890.
// Writes target verify_ fixtures or the two exact synthetic relay IDs below.
import assert from 'node:assert/strict';
import { cleanNotes } from '../maintenance/firestore.ts';

const project = 'demo-note';
const resource = 'projects/' + project + '/databases/(default)/documents';
const local = 'http://127.0.0.1:18080/v1/' + resource;
const nativeFetch = globalThis.fetch;
const fixturePrefix = 'verify_';
const DAY = 86400000;
const timestamp = days => new Date(Date.now() - days * DAY);
const name = path => resource + '/' + path;
const path = key => 'notes/' + fixturePrefix + key;
const orphanPath = path('orphan');
const live = path('live');
const ownerUid = 'unitHumanForNoteTest1234567';
const email = 'reader@f1959.com';
const workerUid = 'unitCleanerForTests1234567890';
const emulatorAdmin = 'owner'; // Firestore emulator fixture setup only.

// The emulator accepts unsigned mock identities, just like rules-unit-testing.
function identity(uid, email) {
  const now = Math.floor(Date.now() / 1000);
  const base64 = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  return base64({ alg: 'none', typ: 'JWT' }) + '.' + base64({
    aud: project, iss: 'https://securetoken.google.com/' + project,
    auth_time: now - 1, iat: now - 1, exp: now + 3600, user_id: uid, sub: uid,
    email, email_verified: true, firebase: { sign_in_provider: 'password', identities: { email: [email] } }
  }) + '.';
}
const user = identity(ownerUid, email);
const other = identity('unitOtherAccountForTesting', 'other@f1959.com');
const admin = identity('unitAdminForTests1234567890', 'admin@f1959.com');
const worker = identity(workerUid, 'worker@example.invalid');
const relayUid = 'unitRelayOwnerForTests';
const relayMail = 'relay@example.invalid';
const relay = identity(relayUid, relayMail);
const relayFixture = letter => {
  const eventId = letter.repeat(64);
  const parent = 'notes/chromemail-' + eventId;
  const title = 'ChromeMail ' + eventId;
  const content = JSON.stringify({ eventId, fixture:'synthetic-test-only' });
  const child = parent + '/commits/' + eventId;
  return {
    parent, child,
    envelope: { ownerUid:relayUid, title, content, updatedBy:'ChromeMail' },
    entry: { ownerUid:relayUid, author:'ChromeMail', message:'ChromeMail relay v1 ' + eventId,
      actorEmail:relayMail, titleSnapshot:title, contentSnapshot:content }
  };
};
const delivered = relayFixture('a'), mismatch = relayFixture('b');
const relayPaths = [delivered.parent, delivered.child, mismatch.parent, mismatch.child];

function value(v) {
  if (v === null) return { nullValue: null };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(value) } };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'number') return { integerValue: String(v) };
  if (typeof v === 'object') return { mapValue: { fields: fields(v) } };
  return { stringValue: v };
}
const fields = data => Object.fromEntries(Object.entries(data).map(([key, v]) => [key, value(v)]));
function put(path, data, { patch = false, serverTime = [] } = {}) {
  return {
    update: { name: name(path), fields: fields(data) },
    ...(patch && { updateMask: { fieldPaths: Object.keys(data) }, currentDocument: { exists: true } }),
    ...(serverTime.length && { updateTransforms: serverTime.map(fieldPath => ({ fieldPath, setToServerValue: 'REQUEST_TIME' })) })
  };
}
const remove = path => ({ delete: name(path) });
function localRequest(route, opts) {
  const url = new URL(local + route);
  assert.equal(url.origin, 'http://127.0.0.1:18080');
  assert.ok(url.pathname.startsWith('/v1/' + resource));
  if (route === ':commit') {
    for (const write of JSON.parse(opts.body).writes) {
      const docName = write.delete || write.update?.name;
      const relative = docName.slice(resource.length + 1);
      assert.ok(docName.startsWith(resource + '/'));
      assert.ok(relative.split('/')[1]?.startsWith(fixturePrefix) || relayPaths.includes(relative),
        'Refusing a non-fixture write: ' + relative);
    }
  }
  return nativeFetch(url, { signal: AbortSignal.timeout(12000), ...opts, redirect: 'error' });
}

let passed = 0, failed = 0;
async function check(label, action) {
  try {
    await action();
    console.log('PASS', label);
    passed++;
  } catch (error) {
    failed++;
    console.error('FAIL', label, error.message);
  }
}
async function call(actor, route, data, status = 200) {
  const response = await localRequest(route, {
    method: data ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(actor && { Authorization: 'Bearer ' + actor }) },
    body: data ? JSON.stringify(data) : undefined
  });
  const payload = await response.json();
  if (response.status !== status) throw new Error(route + ' got ' + response.status + ', expected ' + status + ' ' +
    (payload.error?.message || payload[0]?.error?.message || '').slice(0, 600));
  if (status === 403) assert.equal(payload.error?.status, 'PERMISSION_DENIED');
  return payload;
}
const get = (actor, path, status) => call(actor, '/' + path, null, status);
const commit = (actor, writes, status) => call(actor, ':commit', { writes }, status);
async function query(actor, collection, { filter, order, limit = 20 } = {}, status) {
  const components = collection.split('/');
  const collectionId = components.pop();
  const route = (components.length ? '/' + components.join('/') : '') + ':runQuery';
  const results = await call(actor, route, { structuredQuery: {
    from: [{ collectionId }], limit,
    ...(filter && { where: { fieldFilter: { field: { fieldPath: filter[0] }, op: filter[1], value: value(filter[2]) } } }),
    ...(order && { orderBy: [{ field: { fieldPath: order }, direction: 'DESCENDING' }] })
  } }, status);
  return Array.isArray(results) ? results.map(row => row.document).filter(Boolean) : [];
}

const note = (fields = {}) => ({
  title: 'Sample', content: 'Editor', ownerUid, folder: '', pinned: false,
  revision: 1, attachments: [], trashedAt: null, updatedBy: 'tester', ...fields
});
const snapshot = (noteId, fields = {}) => ({
  noteId, ownerUid, actorEmail: email, author: 'tester', message: 'Saved',
  titleSnapshot: 'Sample', contentSnapshot: 'Editor', ...fields
});
const audit = id => ({
  type: 'note_trashed', noteId: id, noteTitle: 'Sample', actorUid: ownerUid,
  actorEmail: email, deletedContent: 'Editor'
});
const manifest = Array.from({length:8}, (_, i) => ({
  id:'efb38fa2-64a9-46ee-b7cf-115c83a4ac9' + i, name:'unit-' + i + '.txt', type:'text/plain',
  size:i === 0 ? 524290 : 2, chunks:i === 0 ? 2 : 1
}));
const bytes = { ownerUid, kind: 'part', bytes: 'T0s=' };
const chunks = manifest.flatMap(file => Array.from({ length:file.chunks }, (_, i) =>
  live + '/commits/part-' + file.id + '-' + i));
const activeChunk = chunks[1];
const history = live + '/commits/normal';
const preserved = live + '/commits/before';
const legacy = path('legacy');
const imported = path('import');
const adminRow = 'admin_commits/' + fixturePrefix + 'live';
const auditRow = 'audit_logs/' + fixturePrefix + 'live';

// The dedicated emulator can be rerun without clearing other local work.
await call(emulatorAdmin, ':commit', {
  writes: [live, ...chunks, history, preserved, adminRow, auditRow, legacy, imported, imported + '/commits/old', ...relayPaths].map(remove)
});
await check('owner creates a new note', () => commit(user, [
  put(live, note(), { serverTime:['updatedAt'] })
]));
await check('owner reads and queries own notes', async () => {
  await get(user, live);
  const docs = await query(user, 'notes', { filter:['ownerUid','EQUAL',ownerUid] });
  assert.ok(docs.some(doc => doc.name === name(live)));
});
await check('other account and anonymous client cannot read note', async () => {
  await get(other, live, 403);
  await get(null, live, 403);
});
await check('transaction saves a note, two history entries and 8 attachments (9 chunks) together', async () => {
  const { transaction } = await call(user, ':beginTransaction', { options: { readWrite: {} } });
  const read = await call(user, ':batchGet', { documents:[name(live)], transaction });
  assert.equal(read[0].found.fields.revision.integerValue, '1');
  const writes = [
    ...chunks.map((path, i) => put(path, i ? bytes : { ...bytes, bytes:Buffer.alloc(524288).toString('base64') })),
    put(live, { content:'Editor v2', revision:2, attachments:manifest, folder:'Work', pinned:true, updatedBy:'tester' },
      { patch:true, serverTime:['updatedAt'] }),
    put(preserved, snapshot(fixturePrefix + 'live', { revision:1, attachments:manifest }),
      { serverTime:['ts'] }),
    put(history, snapshot(fixturePrefix + 'live', { contentSnapshot:'Editor v2', revision:2, attachments:manifest }),
      { serverTime:['ts'] })
  ];
  await call(user, ':commit', { writes, transaction });
  const after = await get(user, live);
  assert.equal(after.fields.content.stringValue, 'Editor v2');
  assert.equal(after.fields.revision.integerValue, '2');
  assert.equal(after.fields.attachments.arrayValue.values.length, 8);
});
await check('history order excludes chunks and attachments are owner-readable', async () => {
  const docs = await query(user, live + '/commits', { order:'ts' });
  assert.deepEqual(docs.map(d => d.name).sort(), [name(history), name(preserved)].sort());
  assert.equal((await get(user, activeChunk)).fields.bytes.stringValue, 'T0s=');
  await get(other, activeChunk, 403);
  await commit(user, [remove(history)], 403);
});
await check('commit feed / trash and audit', async () => {
  await commit(user, [put(adminRow, snapshot(fixturePrefix + 'live'), { serverTime:['ts'] })]);
  await commit(user, [
    put(live, { revision:3 }, { patch:true, serverTime:['trashedAt'] }),
    put(auditRow, audit(fixturePrefix + 'live'), { serverTime:['deletedAt'] })
  ]);
  assert.ok((await get(user, live)).fields.trashedAt.timestampValue);
});
await check('admin time-range search and ordinary user restrictions', async () => {
  for (const [collection, order, expected] of [['admin_commits','ts',adminRow],['audit_logs','deletedAt',auditRow]]) {
    const filter = [order,'GREATER_THAN',timestamp(7)];
    const docs = await query(admin, collection, { filter, order, limit:10 });
    assert.ok(docs.some(doc => doc.name === name(expected)), collection + ' missing');
    await get(user, expected, 403);
  }
});
await check('trash and its history remain read-only until restored', async () => {
  await commit(user, [put(live, { content:'editing while trashed' }, { patch:true })], 403);
  await commit(user, [put(live, { folder:'Renamed', revision:4 }, { patch:true })], 403);
  assert.equal((await get(user, live)).fields.folder.stringValue, 'Work');
  await commit(user, [put(live + '/commits/late', snapshot(fixturePrefix + 'live'), { serverTime:['ts'] })], 403);
  await commit(user, [remove(live)], 403);
});
await check('restore recent trash, retaining all history and attachments', async () => {
  await commit(user, [put(live, { revision:4, trashedAt:null }, { patch:true })]);
  assert.equal((await get(user, live)).fields.trashedAt.nullValue, null);
  await get(user, history);
  await get(user, activeChunk);
});
await check('legacy note upgrades and backup import metadata are accepted', async () => {
  await commit(user, [
    put(legacy, { title:'Old', content:'Old note', updatedBy:'tester', ownerUid }, { serverTime:['updatedAt'] }),
    put(imported, note({ title:'Imported (restoring)' }), { serverTime:['updatedAt'] })
  ]);
  await commit(user, [
    put(legacy, { revision:1, folder:'Work', pinned:true, attachments:[] }, { patch:true, serverTime:['updatedAt'] }),
    put(imported + '/commits/old', {
      titleSnapshot:'Original title', contentSnapshot:'Original', revision:0, ts:timestamp(180),
      ownerUid, actorEmail:email, author:'tester', message:'Restored', pinned:false, folder:'', attachments:[]
    }),
    put(imported, { title:'Imported', attachments:[], restoreKey:'fixture' }, { patch:true })
  ]);
  assert.equal((await get(user, imported)).fields.restoreKey.stringValue, 'fixture');
});

for (const [action, from, folder] of [['rename', 'Work', '설계'], ['remove', '설계', '']]) {
  await check('only the owner can ' + action + ' a folder on two notes, preserving pins, history and attachments', async () => {
    const priorHistory = await get(user, history);
    const priorChunk = await get(user, activeChunk);
    const refs = [live, legacy];
    const before = await Promise.all(refs.map(async ref => (await get(user, ref)).fields));
    const writes = refs.map((ref, i) => {
      assert.equal(before[i].folder.stringValue, from);
      assert.equal(before[i].pinned.booleanValue, true);
      return put(ref, { folder, revision:Number(before[i].revision.integerValue) + 1 }, { patch:true });
    });
    await commit(other, writes, 403);
    const { transaction } = await call(user, ':beginTransaction', { options:{ readWrite:{} } });
    const rows = await call(user, ':batchGet', { documents:refs.map(name), transaction });
    for (const [i, ref] of refs.entries()) {
      assert.deepEqual(rows.find(row => row.found?.name === name(ref))?.found.fields, before[i]);
    }
    await call(user, ':commit', { writes, transaction });
    for (const [i, ref] of refs.entries()) {
      assert.deepEqual((await get(user, ref)).fields, { ...before[i], ...writes[i].update.fields });
    }
    assert.deepEqual(await get(user, history), priorHistory);
    assert.deepEqual(await get(user, activeChunk), priorChunk);
  });
}

await check('relay owner may delete only the confirmed unchanged parent, never an ordinary note', async () => {
  const { parent, child, envelope, entry } = delivered;
  const insert = (ref, data, field) => ({
    ...put(ref, data, { serverTime:[field] }), currentDocument:{ exists:false }
  });
  await commit(relay, [insert(parent, envelope, 'updatedAt')]);
  await commit(relay, [remove(parent)], 403);
  await commit(relay, [insert(child, entry, 'ts')]);
  const filter = ['ownerUid', 'EQUAL', relayUid];
  const parents = await query(relay, 'notes', { filter });
  const children = await query(relay, parent + '/commits', { filter });
  assert.equal(parents.length, 1);
  assert.equal(children.length, 1);
  assert.equal(children[0].name, name(child));
  await commit(other, [remove(parent)], 403);
  await commit(user, [remove(live)], 403);
  await commit(relay, [{ delete:name(parent), currentDocument:{ updateTime:parents[0].updateTime } }]);
  await get(emulatorAdmin, parent, 404);
  await get(emulatorAdmin, child);
  await get(worker, child, 403);
  await commit(worker, [remove(child)], 403);
});
await check('mismatched relay child cannot authorize deletion of its parent', async () => {
  const { parent, child, envelope, entry } = mismatch;
  await commit(relay, [put(parent, envelope, { serverTime:['updatedAt'] })]);
  await commit(relay, [put(child, { ...entry, contentSnapshot:'different' }, { serverTime:['ts'] })]);
  await commit(relay, [remove(parent)], 403);
  await get(relay, parent);
});
const cases = ['active','recent','expired','orphan'];
const seed = [];
for (const key of cases) {
  const id = fixturePrefix + key;
  if (key !== 'orphan') seed.push(put(path(key), note({
    trashedAt:key === 'active' ? null : timestamp(key === 'recent' ? 1 : 8), updatedAt:timestamp(9)
  })));
  seed.push(put(path(key) + '/commits/normal', snapshot(id, { ts:timestamp(9) })));
  seed.push(put(path(key) + '/commits/part-1', bytes));
  seed.push(put('admin_commits/' + id, snapshot(id, { ts:timestamp(9) })));
  seed.push(put('audit_logs/' + id, { ...audit(id), deletedAt:timestamp(key === 'recent' ? 1 : 8) }));
}
await commit(emulatorAdmin, seed);
for (const key of ['active','recent']) {
  await check('worker cannot read or delete ' + key + ' note, attachments, history or admin items', async () => {
    for (const item of [path(key), path(key) + '/commits/normal', path(key) + '/commits/part-1', 'admin_commits/' + fixturePrefix + key]) {
      await get(worker, item, 403);
      await commit(worker, [remove(item)], 403);
    }
  });
}
await check('worker cannot access recent audit or write to active note', async () => {
  await get(worker, auditRow, 403);
  await commit(worker, [remove(auditRow)], 403);
  await commit(worker, [put(live, { revision:5 }, { patch:true })], 403);
});
await check('worker can identify expired and missing parents', async () => {
  await get(worker, path('expired'));
  await get(worker, orphanPath, 404);
});
await check('owner cannot restore expired trash', () => commit(user, [
  put(path('expired'), { revision:2, trashedAt:null }, { patch:true })
], 403));

// Exercise the actual cleanup code. Intercept its HTTP transport before import-time
// functions make any requests. Unknown URLs and all non-fixture writes are rejected.
const expectedPrefix = 'https://firestore.googleapis.com/v1/' + resource;
const workerTrace = [];
globalThis.fetch = async (url, opts) => {
  assert.ok(url.startsWith(expectedPrefix));
  assert.equal(opts.headers.Authorization, 'Bearer ' + worker);
  const path = url.slice(expectedPrefix.length);
  const response = await localRequest(path, opts);
  if (!response.ok && !(opts.method === 'GET' && [403,404].includes(response.status))) {
    workerTrace.push([path, response.status, (await response.clone().text()).slice(0,500)]);
  }
  return response;
};
try {
  await check('actual cleanup removes only expired or orphaned data, plus expired audit', async () => {
    const stats = await cleanNotes(project, worker);
    console.log('Cleanup stats', stats, workerTrace);
    assert.equal(stats.errors, 0);
    assert.equal(stats.notes, 1);
    assert.equal(stats.commits, 4);
    assert.equal(stats.adminCommits, 2);
    assert.equal(stats.audits, 3);
  });
} finally {
  globalThis.fetch = nativeFetch;
}
for (const key of cases) {
  await check('cleanup postconditions for ' + key, async () => {
    const status = ['expired','orphan'].includes(key) ? 404 : 200;
    await get(emulatorAdmin, path(key), status);
    await get(emulatorAdmin, path(key) + '/commits/normal', status);
    await get(emulatorAdmin, path(key) + '/commits/part-1', status);
    await get(emulatorAdmin, 'admin_commits/' + fixturePrefix + key, status);
    await get(emulatorAdmin, 'audit_logs/' + fixturePrefix + key, key === 'recent' ? 200 : 404);
  });
}
await check('restored note, attachment, audit and user history still present', async () => {
  for (const key of [live, activeChunk, history, adminRow, auditRow, delivered.child, mismatch.parent]) await get(emulatorAdmin,key);
});
console.log({ passed, failed });
process.exitCode = failed ? 1 : 0;
