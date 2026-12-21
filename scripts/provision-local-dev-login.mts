/**
 * Usuario admin de desarrollo — solo Supabase local 54321 (idempotente).
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { LOCAL_API_URL, readLocalSupabaseStatus } from '../src/lib/dev-env/localDevStack.ts';

const DEV_EMAIL = 'dev-admin@tc-erp.local';
const DEV_FULL_NAME = 'Dev Admin (local)';

function assertLocalOnly(apiUrl: string) {
  const u = apiUrl.trim().replace(/\/$/, '');
  if (u !== LOCAL_API_URL) throw new Error(`Refusing: API must be ${LOCAL_API_URL}`);
  if (u.includes('.supabase.co') || u.includes('gpvocfpt')) throw new Error('Refusing: cloud URL');
}

function resolvePassword(credPath: string): string {
  const fromEnv = process.env.DEV_LOCAL_LOGIN_PASSWORD?.trim();
  if (fromEnv && fromEnv.length >= 12) return fromEnv;
  if (existsSync(credPath)) {
    const cur = readFileSync(credPath, 'utf8');
    const m = /^PASSWORD=(.+)$/m.exec(cur);
    if (m?.[1]?.trim() && m[1].trim().length >= 12) return m[1].trim();
  }
  return `Dev-${randomBytes(16).toString('base64url')}!9`;
}

async function grantAdminModulePerms(client: pg.Client, roleId: string) {
  const modules = [
    'produccion',
    'taller',
    'recepcion',
    'bodega',
    'dashboard',
    'configuracion',
    'reportes',
  ];
  for (const moduleName of modules) {
    await client.query(
      `INSERT INTO public.erp_role_permissions (
         role_id, module_name, can_view, can_create, can_edit, can_delete, can_approve, can_export
       ) VALUES ($1, $2, true, true, true, true, true, true)
       ON CONFLICT (role_id, module_name) DO UPDATE SET
         can_view = true, can_create = true, can_edit = true,
         can_delete = true, can_approve = true, can_export = true`,
      [roleId, moduleName],
    );
  }
}

async function main() {
  const cwd = process.cwd();
  const status = readLocalSupabaseStatus(cwd);
  assertLocalOnly(status.API_URL);

  const password = resolvePassword(join(cwd, '.local', 'dev-login.credentials'));
  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
  const existing = list?.users?.find((u) => u.email?.toLowerCase() === DEV_EMAIL);
  let userId = existing?.id;

  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({
      email: DEV_EMAIL,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw error ?? new Error('createUser');
    userId = data.user.id;
  } else {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password,
      email_confirm: true,
    });
    if (error) throw error;
  }

  const pgClient = new pg.Client({ connectionString: status.DB_URL });
  await pgClient.connect();

  await pgClient.query(
    `INSERT INTO public.profiles (id, full_name, email, is_active)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET full_name = EXCLUDED.full_name, email = EXCLUDED.email, is_active = true`,
    [userId, DEV_FULL_NAME, DEV_EMAIL],
  );

  const pos = await pgClient.query<{ id: string }>(
    `SELECT id::text FROM public.hr_positions WHERE name = 'GERENTE GENERAL' LIMIT 1`,
  );
  const roleId = pos.rows[0]?.id ?? null;

  if (roleId) {
    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role, role_id)
       VALUES ($1, 'admin'::public.app_role, $2::uuid)
       ON CONFLICT (user_id, role) DO UPDATE SET role_id = EXCLUDED.role_id`,
      [userId, roleId],
    );
    await grantAdminModulePerms(pgClient, roleId);
  } else {
    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin'::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId],
    );
  }

  await pgClient.end();

  const auth = createClient(status.API_URL, status.ANON_KEY, { auth: { persistSession: false } });
  const { data: session, error: signErr } = await auth.auth.signInWithPassword({
    email: DEV_EMAIL,
    password,
  });
  if (signErr || !session.session?.access_token) {
    throw signErr ?? new Error('signInWithPassword verification failed');
  }

  const credPath = join(cwd, '.local', 'dev-login.credentials');
  mkdirSync(join(cwd, '.local'), { recursive: true });
  writeFileSync(
    credPath,
    [
      '# TC-ERP dev local — NO COMMIT',
      `EMAIL=${DEV_EMAIL}`,
      `PASSWORD=${password}`,
      `SUPABASE_URL=${LOCAL_API_URL}`,
      `UPDATED_AT=${new Date().toISOString()}`,
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o600 },
  );

  console.log(
    JSON.stringify(
      {
        pass: true,
        email: DEV_EMAIL,
        userId,
        apiUrl: LOCAL_API_URL,
        credentialsFile: credPath,
        signInVerified: true,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  console.error(JSON.stringify({ pass: false, error: e instanceof Error ? e.message : String(e) }));
  process.exit(1);
});