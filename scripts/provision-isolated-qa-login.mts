/**
 * Provisiona (idempotente) un usuario de login para QA en Supabase **aislado** únicamente.
 * - No escribe la contraseña en stdout.
 * - Guarda credenciales en `.local/qa-isolated-login.credentials` (gitignored).
 * - Verifica signInWithPassword contra 127.0.0.1:54331.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const ISOLATED_API = 'http://127.0.0.1:54331';
const QA_EMAIL = 'qa-erp-login@isolated.test';
const QA_FULL_NAME = 'QA ERP Login (isolated)';

function assertIsolatedOnly(apiUrl: string) {
  const u = apiUrl.trim().replace(/\/$/, '');
  if (u !== ISOLATED_API) {
    throw new Error(`Refusing provision: ISOLATED_SUPABASE_URL must be ${ISOLATED_API} (got ${u}).`);
  }
  if (u.includes('.supabase.co')) {
    throw new Error('Refusing provision: cloud Supabase URL detected.');
  }
}

function resolvePassword(): string {
  const fromEnv = process.env.QA_ISOLATED_LOGIN_PASSWORD?.trim();
  if (fromEnv && fromEnv.length >= 12) return fromEnv;
  return `Qa-${randomBytes(18).toString('base64url')}!`;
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
  const apiUrl = (process.env.ISOLATED_SUPABASE_URL ?? '').trim().replace(/\/$/, '');
  const serviceKey = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim() ?? '';
  const anonKey = process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ?? '';
  const dbUrl =
    process.env.ISOLATED_DATABASE_URL ??
    process.env.CLASSIFY_FULL_DATABASE_URL ??
    'postgresql://postgres:postgres@127.0.0.1:54332/postgres';

  assertIsolatedOnly(apiUrl);
  if (!serviceKey || !anonKey) {
    throw new Error('ISOLATED_SUPABASE_SERVICE_ROLE_KEY and ISOLATED_SUPABASE_ANON_KEY required.');
  }

  const password = resolvePassword();
  const admin = createClient(apiUrl, serviceKey, { auth: { persistSession: false } });

  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
  const existing = list?.users?.find((u) => u.email?.toLowerCase() === QA_EMAIL);
  let userId = existing?.id;

  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({
      email: QA_EMAIL,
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

  const pgClient = new pg.Client({ connectionString: dbUrl });
  await pgClient.connect();

  await pgClient.query(
    `INSERT INTO public.profiles (id, full_name, email, is_active)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET
       full_name = EXCLUDED.full_name,
       email = EXCLUDED.email,
       is_active = true`,
    [userId, QA_FULL_NAME, QA_EMAIL],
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
      `INSERT INTO public.user_roles (user_id, role)
       VALUES ($1, 'admin'::public.app_role)
       ON CONFLICT (user_id, role) DO NOTHING`,
      [userId],
    );
  }

  await pgClient.end();

  const auth = createClient(apiUrl, anonKey, { auth: { persistSession: false } });
  const { data: session, error: signErr } = await auth.auth.signInWithPassword({
    email: QA_EMAIL,
    password,
  });
  if (signErr || !session.session?.access_token) {
    throw signErr ?? new Error('signInWithPassword verification failed');
  }

  const localDir = join(process.cwd(), '.local');
  mkdirSync(localDir, { recursive: true });
  const credPath = join(localDir, 'qa-isolated-login.credentials');
  writeFileSync(
    credPath,
    [
      '# TC-ERP QA isolated login — NO COMMIT · local only',
      `EMAIL=${QA_EMAIL}`,
      `PASSWORD=${password}`,
      `SUPABASE_URL=${ISOLATED_API}`,
      `UPDATED_AT=${new Date().toISOString()}`,
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o600 },
  );

  console.log(
    JSON.stringify(
      {
        pass: true,
        email: QA_EMAIL,
        userId,
        apiUrl: ISOLATED_API,
        credentialsFile: credPath,
        signInVerified: true,
      },
      null,
      2,
    ),
  );
}

main().catch((e) => {
  const message = e instanceof Error ? e.message : String(e);
  console.error(JSON.stringify({ pass: false, error: message }, null, 2));
  process.exit(1);
});