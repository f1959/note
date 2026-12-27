import { createClient } from 'npm:@supabase/supabase-js@2.99.2';
import { cleanNotes } from './firestore.ts';

const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
  { auth: { persistSession: false, autoRefreshToken: false } });
// Inject the note site's public Firebase web configuration at deploy time.
const project = 'note-2a6f8';
const webKey = '__FIREBASE_WEB_KEY__';
const respond = (body: unknown, status = 200) => Response.json(body, {status});
async function rpc(name: string, args: Record<string,unknown> = {}) {
  const {data, error} = await client.rpc(name, args);
  if (error) throw new Error('database');
  return data;
}
async function login(account: {email:string;password:string;uid:string|null}, provision:boolean) {
  const request = async (action:string) => {
    const response = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:' + action + '?key=' + webKey, {
      method:'POST', headers:{'Content-Type':'application/json'}, redirect:'error', signal:AbortSignal.timeout(10000),
      body:JSON.stringify({email:account.email, password:account.password, returnSecureToken:true})
    });
    return await response.json();
  };
  let login = await request('signInWithPassword');
  if (!login.idToken && provision && !account.uid &&
      ['EMAIL_NOT_FOUND','INVALID_LOGIN_CREDENTIALS'].includes(login.error?.message)) {
    login = await request('signUp');
  }
  if (!login.idToken || !login.localId || (account.uid && account.uid !== login.localId)) {
    const err = login.error?.message;
    throw new Error(['OPERATION_NOT_ALLOWED','INVALID_EMAIL','EMAIL_EXISTS','INVALID_LOGIN_CREDENTIALS','API_KEY_INVALID'].includes(err) ? err : 'firebase-auth');
  }
  if (!account.uid && (!provision || !(await rpc('file_bind_worker',{p_uid:login.localId})))) throw new Error('identity');
  return login.idToken as string;
}
async function cleanFiles() {
  const expired: string[] = await rpc('file_expired_paths');
  let removed = 0, failed = 0;
  for (let i = 0; i < expired.length; i += 50) {
    const paths = expired.slice(i,i+50);
    const { data, error } = await client.storage.from('private-send-files').remove(paths);
    if (error) failed += paths.length;
    else removed += data?.length || 0;
  }
  const records = await rpc('file_finish_cleanup');
  return {eligible: expired.length, removed, records, failed};
}
// Custom bearer auth instead of user JWT. The credential exists only in Vault and
// is verified via a service-role-only RPC before any Firebase or storage operation.
Deno.serve(async req => {
  const key = req.headers.get('authorization')?.match(/^Bearer ([a-f0-9-]{72})$/i)?.[1];
  if (!key || req.method!=='POST') return respond({error:'denied'},403);
  const account = await rpc('file_worker_login',{p_key:key}).catch(()=>null);
  if (!account) return respond({error:'denied'},403);
  const { mode } = await req.json().catch(()=>({}));
  if (mode==='provision' || mode==='check') {
    try {
      const idToken = await login(account,mode==='provision');
      if (mode==='check') {
        const base='https://firestore.googleapis.com/v1/projects/'+project+'/databases/(default)/documents:runQuery';
        const checks = await Promise.all(['notes','audit_logs'].map(async name=>{
          const fieldPath = name==='notes' ? 'trashedAt' : 'deletedAt';
          const r=await fetch(base, {method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+idToken},
            body:JSON.stringify({structuredQuery:{select:{fields:[{fieldPath:'__name__'}]},from:[{collectionId:name}],
              where:{fieldFilter:{field:{fieldPath},op:'LESS_THAN_OR_EQUAL',value:{timestampValue:new Date(Date.now()-7*86400000-120000).toISOString()}}},limit:1}})});
          const rows=await r.json();
          return r.ok && Array.isArray(rows);
        }));
        return respond({authenticated:true,expiryQueries:checks}, checks.every(Boolean)?200:409);
      }
      return respond({provisioned:true});
    } catch(e) {
      const msg=e instanceof Error ? e.message : '';
      return respond({error:/^[A-Za-z_-]{1,45}$/.test(msg)?msg:'setup'},502);
    }
  }
  if (mode!=='run' || !account.enabled) return respond({error:'inactive'},409);
  const [files,notes]=await Promise.all([
    cleanFiles().catch(()=>({failed:1})),
    login(account,false).then(token=>cleanNotes(project,token)).catch(()=>({errors:1}))
  ]);
  return respond({files,notes}, files.failed || notes.errors ? 502 : 200);
});
