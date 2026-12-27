// Read projections only. The Firebase ID token is intentionally evaluated by
// Firestore rules, including the missing-or-expired parent check for every child.
type Value = { stringValue?: string; timestampValue?: string };
type RecordRef = { name: string; updateTime: string; fields?: Record<string, Value> };
type QueryRow = { document?: RecordRef; readTime?: string };
type Metric = 'notes' | 'commits' | 'adminCommits' | 'audits';
type Filter = { field: string; op: 'LESS_THAN_OR_EQUAL' | 'EQUAL'; value: Value };
const PAGE = 20;
const BATCH = 10;
const MAX_DELETES = 300;
const KEEP_MS = 7 * 86400000 + 120000;

// Used only by the owner's on-demand check. Firestore returns counts, not
// document names or bodies. Scheduled cleanup does not need a full count.
export async function countExpired(project: string, idToken: string) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || !idToken) throw new Error('Invalid cleanup configuration');
  const url = 'https://firestore.googleapis.com/v1/projects/' + project + '/databases/(default)/documents:runAggregationQuery';
  const timestampValue = new Date(Date.now() - KEEP_MS).toISOString();
  async function count(collectionId: string, fieldPath: string) {
    const response = await fetch(url, {
      method:'POST', headers:{'Content-Type':'application/json',Authorization:'Bearer ' + idToken},
      redirect:'error', signal:AbortSignal.timeout(12000),
      body:JSON.stringify({structuredAggregationQuery:{
        structuredQuery:{from:[{collectionId}],where:{fieldFilter:{
          field:{fieldPath},op:'LESS_THAN_OR_EQUAL',value:{timestampValue}
        }}},
        aggregations:[{alias:'pending',count:{}}]
      }})
    });
    if (!response.ok) return null;
    const rows = await response.json();
    if (!Array.isArray(rows)) return null;
    const results = rows.filter(row => row.result);
    const value = results[0]?.result?.aggregateFields?.pending?.integerValue;
    return results.length === 1 && /^\d+$/.test(String(value)) && Number.isSafeInteger(Number(value)) ? Number(value) : null;
  }
  const [notes,audits] = await Promise.all([count('notes','trashedAt'), count('audit_logs','deletedAt')]);
  return {notes,audits};
}

function validId(id: unknown): id is string {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,1500}$/.test(id) && !/^__.*__$/.test(id);
}

class Stop extends Error {}
class ApiError extends Error {
  http: number;
  code: string;
  constructor(http: number, code: string) {
    super('Firestore request failed');
    this.http = http;
    this.code = code;
  }
}

export async function cleanNotes(project: string, idToken: string) {
  if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project) || !idToken) throw new Error('Invalid cleanup configuration');
  const root = 'projects/' + project + '/databases/(default)/documents';
  const base = 'https://firestore.googleapis.com/v1/' + root;
  const deadline = Date.now() + 22000;
  const cutoff = Date.now() - KEEP_MS;
  const stats: Record<Metric | 'skipped' | 'errors', number> & {
    limited: boolean; failures?: Record<string, number>;
  } = { notes: 0, commits: 0, adminCommits: 0, audits: 0, skipped: 0, errors: 0, limited: false };
  let budget = MAX_DELETES;

  // Never return paths, note data, account details or raw API error messages.
  function recordError(e: unknown) {
    const category = e instanceof ApiError ? 'http_' + e.http :
      e instanceof DOMException && e.name === 'TimeoutError' ? 'timeout' : 'request';
    const failures = stats.failures ??= {};
    failures[category] = (failures[category] ?? 0) + 1;
    stats.errors++;
  }

  async function request(path: string, data?: unknown) {
    const ms = deadline - Date.now();
    // A request started just before the budget expires can succeed remotely
    // after a local timeout. Allow the last request to finish within pg_net's
    // 60s timeout, then resume the remaining records at the next invocation.
    if (ms < 1000 || !budget) throw new Stop();
    const response = await fetch(base + path, {
      method: data === undefined ? 'GET' : 'POST',
      headers: { Authorization: 'Bearer ' + idToken, 'Content-Type': 'application/json' },
      body: data === undefined ? undefined : JSON.stringify(data),
      redirect: 'error',
      signal: AbortSignal.timeout(7500)
    });
    const result = await response.json();
    if (!response.ok) throw new ApiError(response.status, result?.error?.status || '');
    return result;
  }

  function identify(item: RecordRef, collection: string) {
    const prefix = root + '/' + collection + '/';
    const id = item?.name?.startsWith(prefix) && item.name.slice(prefix.length);
    if (!validId(id) || !item.updateTime || !Number.isFinite(Date.parse(item.updateTime))) {
      throw new Error('Invalid Firestore document reference');
    }
    return id;
  }

  function isExpired(item: RecordRef, key: string) {
    const value = item.fields?.[key]?.timestampValue;
    return !!value && Date.parse(value) <= cutoff;
  }

  async function list(collection: string, size: number, fields: string[], filter?: Filter) {
    const slash = collection.lastIndexOf('/');
    const collectionId = collection.slice(slash + 1);
    const parent = slash < 0 ? '' : '/' + collection.slice(0, slash);
    const order = filter?.op === 'LESS_THAN_OR_EQUAL' ? filter.field : '__name__';
    const result: QueryRow[] = await request(parent + ':runQuery', {
      structuredQuery: {
        select: { fields: fields.map(fieldPath => ({ fieldPath })) },
        from: [{ collectionId }],
        where: filter && { fieldFilter: { field: { fieldPath: filter.field }, op: filter.op, value: filter.value } },
        orderBy: [{ field: { fieldPath: order }, direction: 'ASCENDING' }],
        limit: size
      }
    });
    // A real empty runQuery returns a readTime-only row. Never interpret an
    // error, malformed stream or oversized response as a drained subcollection.
    if (!Array.isArray(result) || !result.length || result.length > size) throw new Error('Invalid query result');
    const docs: RecordRef[] = [];
    for (const row of result) {
      if (row.document) {
        identify(row.document, collection);
        docs.push(row.document);
      } else if (!row.readTime || !Number.isFinite(Date.parse(row.readTime))) throw new Error('Missing query result');
    }
    return docs;
  }

  async function remove(metric: Metric, records: RecordRef[]) {
    if (records.length > BATCH || records.length > budget) throw new Stop();
    const result = await request(':commit', {
      writes: records.map(doc => ({ delete: doc.name, currentDocument: { updateTime: doc.updateTime } }))
    });
    if (result?.writeResults?.length !== records.length) throw new Error('Incomplete commit');
    stats[metric] += records.length;
    budget -= records.length;
  }

  async function drainHistory(id: string) {
    // Start at the oldest remaining page after each successful atomic commit.
    // A failed batch leaves the parent/audit as a durable retry marker.
    for (const metric of ['commits', 'adminCommits'] as const) {
      const admin = metric === 'adminCommits';
      const collection = admin ? 'admin_commits' : 'notes/' + id + '/commits';
      const filter: Filter | undefined = admin ?
        { field: 'noteId', op: 'EQUAL', value: { stringValue: id } } : undefined;
      while (budget > 0) {
        const size = Math.min(budget, BATCH);
        const docs = await list(collection, size, admin ? ['noteId'] : ['__name__'], filter);
        if (admin && docs.some(d => d.fields?.noteId?.stringValue !== id)) throw new Error('Wrong note');
        if (docs.length) await remove(metric, docs);
        if (docs.length < size) break;
      }
      if (!budget) throw new Stop();
    }
  }

  async function parentState(id: string) {
    try {
      const doc: RecordRef = await request('/notes/' + id + '?mask.fieldPaths=trashedAt');
      if (identify(doc, 'notes') !== id) throw new Error('Wrong parent');
      return isExpired(doc, 'trashedAt') ? 'pending' : 'retained';
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.http === 404 && e.code === 'NOT_FOUND') return 'missing';
        if (e.http === 403 && e.code === 'PERMISSION_DENIED') return 'retained';
      }
      throw e;
    }
  }

  async function sweep(collection: 'notes' | 'audit_logs', field: string) {
    const audit = collection === 'audit_logs';
    const items = await list(collection, PAGE, audit ? [field, 'noteId'] : [field], {
      field, op: 'LESS_THAN_OR_EQUAL', value: { timestampValue: new Date(cutoff).toISOString() }
    });
    if (items.length === PAGE) stats.limited = true;
    for (const item of items) {
      try {
        if (!isExpired(item, field)) { stats.skipped++; continue; }
        if (audit) {
          const id = item.fields?.noteId?.stringValue;
          if (!validId(id)) { stats.skipped++; continue; }
          const state = await parentState(id);
          if (state === 'pending') { stats.skipped++; continue; }
          // ChromeMail retains its immutable delivery receipt after removing
          // the relay parent. The security rules protect that history too.
          if (state === 'missing' && !/^chromemail-[0-9a-f]{64}$/.test(id)) await drainHistory(id);
          await remove('audits', [item]);
        } else {
          await drainHistory(identify(item, 'notes'));
          await remove('notes', [item]);
        }
      } catch (e) {
        if (e instanceof Stop) throw e;
        recordError(e);
      }
    }
  }

  for (const [collection, field] of [['notes', 'trashedAt'], ['audit_logs', 'deletedAt']] as const) {
    try { await sweep(collection, field); }
    catch (e) {
      if (e instanceof Stop) { stats.limited = true; break; }
      recordError(e);
    }
  }
  return stats;
}
