import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanNotes, countExpired } from './firestore.ts';

const root = 'projects/demo-note/databases/(default)/documents';
const prefix = 'https://firestore.googleapis.com/v1/' + root;
const daysAgo = n => ({ timestampValue: new Date(Date.now() - n * 86400000).toISOString() });
const id = stringValue => ({ stringValue });
const old = { trashedAt: daysAgo(8) };
const audit = value => ({ deletedAt: daysAgo(8), noteId: id(value) });
const run = () => cleanNotes('demo-note', 'fixture-token');

test('count-only status distinguishes zero eligible notes from a failed audit query', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, prefix + ':runAggregationQuery');
    const {structuredQuery:q,aggregations} = JSON.parse(options.body).structuredAggregationQuery;
    assert.deepEqual(aggregations, [{alias:'pending',count:{}}]);
    const notes = q.from[0].collectionId === 'notes';
    assert.equal(q.where.fieldFilter.field.fieldPath, notes ? 'trashedAt' : 'deletedAt');
    assert.equal(q.where.fieldFilter.op, 'LESS_THAN_OR_EQUAL');
    assert.ok(Date.parse(q.where.fieldFilter.value.timestampValue) <= Date.now() - 7 * 86400000 - 120000);
    return notes ? Response.json([{result:{aggregateFields:{pending:{integerValue:'0'}}}}]) :
      Response.json({error:{status:'PERMISSION_DENIED'}},{status:403});
  });
  assert.deepEqual(await countExpired('demo-note','fixture-token'),{notes:0,audits:null});
});

function mockFirestore(t, { denied = [], rejectDelete = '', bad = '' } = {}) {
  const docs = new Map(), deleted = [], paths = [], sizes = [];
  const put = (path, fields = {}) => docs.set(path, { name: root + '/' + path, updateTime: daysAgo(1).timestampValue, fields });
  const reply = (body, status = 200) => Response.json(body, { status });
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.ok(url.startsWith(prefix));
    assert.equal(options.headers.Authorization, 'Bearer fixture-token');
    assert.equal(options.redirect, 'error');
    const path = url.slice(prefix.length);
    paths.push(path);
    if (options.method === 'GET') {
      assert.match(path, /^\/notes\/[a-z0-9_-]+\?mask.fieldPaths=trashedAt$/i);
      const ref = path.slice(1).split('?')[0];
      if (denied.includes(ref)) return reply({ error:{ status:'PERMISSION_DENIED' } }, 403);
      if (ref === bad) return reply({ error:{ status:'INTERNAL' } }, 404);
      return docs.has(ref) ? reply(docs.get(ref)) : reply({ error:{ status:'NOT_FOUND' } }, 404);
    }
    const req = JSON.parse(options.body);
    if (path.endsWith(':runQuery')) {
      const q = req.structuredQuery;
      const parent = path.slice(0, -9).replace(/^\//, '');
      const collection = [parent, q.from[0].collectionId].filter(Boolean).join('/');
      const keys = q.select.fields.map(f => f.fieldPath);
      assert.ok(keys.every(k => ['__name__', 'deletedAt', 'noteId', 'trashedAt'].includes(k)));
      assert.ok(q.limit <= (parent || collection === 'admin_commits' ? 10 : 20));
      const f = q.where?.fieldFilter;
      if (!parent) assert.ok(f);
      if (collection === 'admin_commits') assert.equal(f.op, 'EQUAL');
      if (collection === 'notes' || collection === 'audit_logs') {
        assert.equal(f.op, 'LESS_THAN_OR_EQUAL');
        assert.ok(Date.parse(f.value.timestampValue) <= Date.now() - 7 * 86400000 - 120000);
      }
      const matches = [];
      for (const [key, doc] of docs) {
        if (key.slice(0, key.lastIndexOf('/')) !== collection) continue;
        if (f) {
          const value = doc.fields[f.field.fieldPath];
          if (!value || (f.op === 'EQUAL' ? value.stringValue !== f.value.stringValue :
              value.timestampValue > f.value.timestampValue)) continue;
        }
        matches.push({ document: { ...doc, fields:Object.fromEntries(keys.map(k => [k, doc.fields[k]])) } });
      }
      return reply(matches.length ? matches.slice(0, q.limit) : [{ readTime:new Date().toISOString() }]);
    }
    assert.equal(path, ':commit');
    assert.ok(req.writes.length > 0 && req.writes.length <= 10);
    sizes.push(req.writes.length);
    const remove = req.writes.map(write => {
      const ref = write.delete.slice(root.length + 1);
      assert.equal(write.currentDocument.updateTime, docs.get(ref).updateTime);
      return ref;
    });
    if (rejectDelete && remove.includes(rejectDelete)) return reply({ error:{ status:'FAILED_PRECONDITION' } }, 409);
    for (const key of remove) { docs.delete(key); deleted.push(key); }
    return reply({ writeResults:remove.map(() => ({})) });
  });
  return { put, docs, deleted, paths, sizes };
}

test('only expired notes drain all history and chunks before parent; live and recent notes survive', async t => {
  const { put, docs, deleted, sizes } = mockFirestore(t);
  put('notes/old', old);
  put('notes/active');
  put('notes/recent', { trashedAt:daysAgo(7) });
  for (let i=0; i<24; i++) put('notes/old/commits/part-' + i);
  put('admin_commits/archive', { noteId:id('old') });
  put('admin_commits/keep', { noteId:id('active') });
  put('audit_logs/history', audit('old'));
  const result = await run();
  assert.deepEqual(result, { notes:1, commits:24, adminCommits:1, audits:1, skipped:0, errors:0, limited:false });
  assert.deepEqual(sizes.slice(0,3), [10, 10, 4]);
  assert.deepEqual(deleted.slice(-3), ['admin_commits/archive','notes/old','audit_logs/history']);
  assert.deepEqual([...docs.keys()], ['notes/active','notes/recent','admin_commits/keep']);
});

test('403 and active parents lose only expired audit; 404 cleans legacy history; invalid IDs never become paths', async t => {
  const { put, docs, paths } = mockFirestore(t, { denied:['notes/private'], bad:'notes/retry' });
  put('notes/active');
  for (const name of ['private', 'active', 'missing', 'retry']) {
    put('audit_logs/' + name, audit(name));
    put('notes/' + name + '/commits/part');
    put('admin_commits/' + name, { noteId:id(name) });
  }
  put('audit_logs/invalid', audit('x/y'));
  const result = await run();
  assert.equal(result.audits, 3);
  assert.equal(result.commits, 1);
  assert.equal(result.adminCommits, 1);
  assert.equal(result.errors, 1);
  assert.equal(result.skipped, 1);
  assert.equal(paths.some(path => path.includes('x/y')), false);
  for (const name of ['private', 'active', 'retry']) assert.ok(docs.has('notes/' + name + '/commits/part'));
  assert.ok(docs.has('audit_logs/retry'));
  assert.ok(!docs.has('notes/missing/commits/part'));
});

test('failed child precondition retains expired parent and audit for the next run', async t => {
  const { put, deleted } = mockFirestore(t, { rejectDelete:'notes/old/commits/retry' });
  put('notes/old', old);
  put('notes/old/commits/retry');
  put('audit_logs/log', audit('old'));
  const result = await run();
  assert.equal(result.errors, 1);
  assert.deepEqual(result.failures, { http_409:1 });
  assert.equal(result.skipped, 1);
  assert.deepEqual(deleted, []);
});

test('expired audit can be removed without touching a delivered relay receipt', async t => {
  const { put, docs, paths } = mockFirestore(t);
  const id = 'chromemail-' + 'd'.repeat(64);
  put('notes/' + id + '/commits/receipt');
  put('audit_logs/old', audit(id));
  const result = await run();
  assert.equal(result.audits, 1);
  assert.equal(result.errors, 0);
  assert.equal(paths.some(p => p.includes('/commits')), false);
  assert.ok(docs.has('notes/' + id + '/commits/receipt'));
});

test('per-run budget leaves a durable retry marker and next run resumes', async t => {
  const { put, deleted, docs } = mockFirestore(t);
  put('notes/old', old);
  for (let i=0;i<302;i++) put('notes/old/commits/p' + i);
  assert.equal((await run()).limited, true);
  assert.equal(deleted.length, 300);
  assert.ok(docs.has('notes/old'));
  assert.equal((await run()).notes, 1);
  assert.equal(docs.size, 0);
});
