/**
 * MVP-HARDENING-002 — Storage P0 (TUS + políticas + acceso directo).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { Client } from 'pg';
import {
  storageObjectByteSize,
  storagePolicyExists,
  tusCreateAndUpload,
} from './sap-g985-storage-qa.ts';

const isolatedEnv = join(process.cwd(), '.env.isolated.qa');
if (existsSync(isolatedEnv)) loadDotenv({ path: isolatedEnv, override: true });

const apiUrl = process.env.ISOLATED_SUPABASE_URL ?? 'http://127.0.0.1:54331';
const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY ?? '';
const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY ?? '';
const dbUrl = 'postgresql://postgres:postgres@127.0.0.1:54332/postgres';
const TUS_CHUNK = 6 * 1024 * 1024;

type Row = { id: string; pass: boolean; detail: string };

async function main() {
  const rows: Row[] = [];
  const pg = new Client({ connectionString: dbUrl });
  await pg.connect();
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });
  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });

  const emailA = `qa-stg-a-${Date.now()}@isolated.test`;
  const emailB = `qa-stg-b-${Date.now()}@isolated.test`;
  const password = 'Qa-Storage-P0-9!';
  for (const email of [emailA, emailB]) {
    await admin.auth.admin.createUser({ email, password, email_confirm: true });
  }
  const signA = await auth.auth.signInWithPassword({ email: emailA, password });
  const signB = await auth.auth.signInWithPassword({ email: emailB, password });
  const tokenA = signA.data.session?.access_token;
  const tokenB = signB.data.session?.access_token;
  if (!tokenA || !tokenB) throw new Error('signIn');

  const uidA = signA.data.user!.id;
  const uidB = signB.data.user!.id;
  const foreignPath = `${uidB}/fake-job/foreign.xlsx`;

  const direct = await auth.storage.from('sap-imports').upload(foreignPath, new Uint8Array([1, 2, 3]), {
    upsert: false,
  });
  const foreignBytes = await storageObjectByteSize(pg, 'sap-imports', foreignPath);
  rows.push({
    id: 'STG-DIRECT-FOREIGN',
    pass: direct.error !== null && foreignBytes === 0,
    detail: `upload ruta otro uid error=${direct.error?.message ?? 'none'} bytes=${foreignBytes}`,
  });

  rows.push({
    id: 'STG-POLICY-NO-UPDATE',
    pass: !(await storagePolicyExists(pg, 'sap_imports_user_update')),
    detail: 'policy sap_imports_user_update',
  });
  rows.push({
    id: 'STG-POLICY-NO-DELETE',
    pass: !(await storagePolicyExists(pg, 'sap_imports_user_delete')),
    detail: 'policy sap_imports_user_delete',
  });

  const legitPath = `${uidA}/00000000-0000-4000-8000-000000000099/legit.xlsx`;
  const { data: signed, error: signErr } = await admin.storage
    .from('sap-imports')
    .createSignedUploadUrl(legitPath, { upsert: false });
  if (signErr || !signed?.token) throw signErr ?? new Error('signed');
  const legitBytes = Buffer.alloc(1024, 7);
  const ok = await tusCreateAndUpload({
    apiUrl,
    anonKey,
    token: tokenA,
    signedToken: signed.token,
    bucket: 'sap-imports',
    path: legitPath,
    bytes: legitBytes,
    chunkBytes: TUS_CHUNK,
  });
  const storedLegit = await storageObjectByteSize(pg, 'sap-imports', legitPath);
  rows.push({
    id: 'STG-LEGIT-CONTROL',
    pass: ok.patchOk && storedLegit === legitBytes.length,
    detail: `control legit bytes=${storedLegit}`,
  });

  const authClient = createClient(apiUrl, anonKey, {
    auth: { persistSession: false },
    global: { headers: { Authorization: `Bearer ${tokenA}` } },
  });
  const upsertTry = await authClient.storage.from('sap-imports').upload(legitPath, legitBytes, {
    upsert: true,
    contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const removeTry = await authClient.storage.from('sap-imports').remove([legitPath]);
  const afterMutate = await storageObjectByteSize(pg, 'sap-imports', legitPath);
  rows.push({
    id: 'STG-NO-UPSERT-338',
    pass: upsertTry.error !== null,
    detail: `upsert confirmado error=${upsertTry.error?.message ?? 'none'}`,
  });
  rows.push({
    id: 'STG-NO-DELETE-338',
    pass: afterMutate === legitBytes.length,
    detail: `delete api error=${removeTry.error?.message ?? 'none'} bytes=${afterMutate}`,
  });
  rows.push({
    id: 'STG-BYTES-INTACT',
    pass: afterMutate === legitBytes.length,
    detail: `bytes tras upsert/delete=${afterMutate}`,
  });

  await pg.end();
  const failed = rows.filter((r) => !r.pass);
  console.log(JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
  if (failed.length) process.exitCode = 1;
}

void main();