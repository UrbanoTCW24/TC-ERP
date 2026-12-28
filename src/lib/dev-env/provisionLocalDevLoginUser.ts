/**
 * Aprovisionamiento idempotente de usuarios de login DEV local (Auth + perfiles + RBAC).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type pg from 'pg';

export const DEV_ADMIN_EMAIL = 'dev-admin@tc-erp.local';
export const DEV_ADMIN_FULL_NAME = 'Dev Admin (local)';
export const DEV_EXTRA_EMAIL_DEFAULT = 'gurbano@techcommwireless.com';
export const DEV_EXTRA_FULL_NAME_DEFAULT = 'Geiry Antonio Urbano Rincón';

const ADMIN_MODULE_SLUGS = [
  'produccion',
  'taller',
  'recepcion',
  'bodega',
  'dashboard',
  'configuracion',
  'reportes',
  'despacho',
  'sap',
  'consulta',
  'backoffice',
  'logistica',
  'rrhh',
  'seguridad',
] as const;

const DEV_OPERATIONAL_ROLES = [
  'admin',
  'supervisor',
  'bodega',
  'tecnico',
  'qc',
  'gerencia',
  'receptor_px',
] as const;

export type ProvisionUserSpec = {
  email: string;
  fullName: string;
  credentialsPath: string;
  passwordEnvVar: string;
};

export type PasswordResolution = {
  password: string;
  setPasswordOnAuth: boolean;
  writeCredentials: boolean;
};

export function readPasswordFromCredFile(credPath: string): string | null {
  if (!existsSync(credPath)) return null;
  const cur = readFileSync(credPath, 'utf8');
  const m = /^PASSWORD=(.+)$/m.exec(cur);
  const p = m?.[1]?.trim();
  return p && p.length >= 12 ? p : null;
}

/** Env explícita > archivo local > generar solo si el usuario no existe en Auth. */
export function resolveProvisionPassword(
  credPath: string,
  passwordEnvVar: string,
  userExistsInAuth: boolean,
): PasswordResolution {
  const fromEnv = process.env[passwordEnvVar]?.trim();
  if (fromEnv && fromEnv.length >= 12) {
    return { password: fromEnv, setPasswordOnAuth: true, writeCredentials: true };
  }

  const fromFile = readPasswordFromCredFile(credPath);
  if (fromFile) {
    return {
      password: fromFile,
      setPasswordOnAuth: false,
      writeCredentials: false,
    };
  }

  if (userExistsInAuth) {
    throw new Error(
      `Usuario Auth ya existe pero faltan credenciales en ${credPath}. Defina ${passwordEnvVar} (≥12 caracteres) una vez o restaure el archivo.`,
    );
  }

  const generated = `Dev-${randomBytes(16).toString('base64url')}!9`;
  return { password: generated, setPasswordOnAuth: true, writeCredentials: true };
}

/** PostgREST service_role debe leer metadatos RBAC en dev local (loadUserAuthz). */
export async function ensureServiceRoleAuthzGrants(client: pg.Client) {
  await client.query(`GRANT SELECT ON public.erp_role_permissions TO service_role`);
  await client.query(`GRANT SELECT ON public.hr_positions TO service_role`);
}

export async function grantAdminModulePerms(client: pg.Client, roleId: string) {
  for (const moduleName of ADMIN_MODULE_SLUGS) {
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

export async function grantDevOperationalRoles(
  client: pg.Client,
  userId: string,
  hrRoleId: string | null,
) {
  for (const role of DEV_OPERATIONAL_ROLES) {
    await client.query(
      `INSERT INTO public.user_roles (user_id, role, role_id)
       VALUES ($1, $2::public.app_role, $3::uuid)
       ON CONFLICT (user_id, role) DO UPDATE SET
         role_id = COALESCE(EXCLUDED.role_id, public.user_roles.role_id)`,
      [userId, role, hrRoleId],
    );
  }
}

export async function upsertErpUserSecurity(client: pg.Client, userId: string) {
  await client.query(
    `INSERT INTO public.erp_user_security (user_id, force_pwd_change, failed_attempts)
     VALUES ($1, false, 0)
     ON CONFLICT (user_id) DO UPDATE SET
       force_pwd_change = false,
       locked_until = NULL`,
    [userId],
  );
}

export async function upsertEmployeeMirror(
  client: pg.Client,
  _userId: string,
  email: string,
  fullName: string,
) {
  try {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id::text FROM public.employees WHERE lower(email) = lower($1) LIMIT 1`,
      [email],
    );
    if (rows[0]?.id) {
      await client.query(
        `UPDATE public.employees
         SET nombre_completo = $2, status = 'Activo', estado_rrhh = 'Activo'
         WHERE id = $3::uuid`,
        [fullName, fullName, rows[0].id],
      );
      return;
    }
    await client.query(
      `INSERT INTO public.employees (nombre_completo, email, status, estado_rrhh)
       VALUES ($1, $2, 'Activo', 'Activo')`,
      [fullName, email],
    );
  } catch {
    // Opcional: perfil + user_roles cubren login y authz.
  }
}

export function writeCredentialsFile(
  credPath: string,
  email: string,
  password: string,
  supabaseUrl: string,
) {
  mkdirSync(dirname(credPath), { recursive: true });
  writeFileSync(
    credPath,
    [
      '# TC-ERP dev local — NO COMMIT',
      `EMAIL=${email}`,
      `PASSWORD=${password}`,
      `SUPABASE_URL=${supabaseUrl}`,
      `UPDATED_AT=${new Date().toISOString()}`,
      '',
    ].join('\n'),
    { encoding: 'utf8', mode: 0o600 },
  );
}

export async function provisionLocalDevLoginUser(
  admin: SupabaseClient,
  pgClient: pg.Client,
  spec: ProvisionUserSpec,
  apiUrl: string,
): Promise<{ userId: string; email: string; credentialsFile: string; signInVerified: boolean }> {
  const email = spec.email.trim().toLowerCase();
  const { data: list } = await admin.auth.admin.listUsers({ page: 1, perPage: 500 });
  const existing = list?.users?.find((u) => u.email?.toLowerCase() === email);
  const userExists = Boolean(existing?.id);

  const pw = resolveProvisionPassword(spec.credentialsPath, spec.passwordEnvVar, userExists);
  let userId = existing?.id;

  if (!userId) {
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: pw.password,
      email_confirm: true,
      user_metadata: { full_name: spec.fullName },
    });
    if (error || !data.user) throw error ?? new Error('createUser');
    userId = data.user.id;
  } else if (pw.setPasswordOnAuth) {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      password: pw.password,
      email_confirm: true,
      user_metadata: { full_name: spec.fullName },
    });
    if (error) throw error;
  } else {
    const { error } = await admin.auth.admin.updateUserById(userId, {
      email_confirm: true,
      user_metadata: { full_name: spec.fullName },
    });
    if (error) throw error;
  }

  await pgClient.query(
    `INSERT INTO public.profiles (id, full_name, email, is_active)
     VALUES ($1, $2, $3, true)
     ON CONFLICT (id) DO UPDATE SET
       full_name = EXCLUDED.full_name,
       email = EXCLUDED.email,
       is_active = true`,
    [userId, spec.fullName, email],
  );

  const pos = await pgClient.query<{ id: string }>(
    `SELECT id::text FROM public.hr_positions WHERE name = 'GERENTE GENERAL' LIMIT 1`,
  );
  const hrRoleId = pos.rows[0]?.id ?? null;

  await grantDevOperationalRoles(pgClient, userId, hrRoleId);

  if (hrRoleId) {
    await pgClient.query(
      `INSERT INTO public.user_roles (user_id, role, role_id)
       VALUES ($1, 'admin'::public.app_role, $2::uuid)
       ON CONFLICT (user_id, role) DO UPDATE SET role_id = EXCLUDED.role_id`,
      [userId, hrRoleId],
    );
    await grantAdminModulePerms(pgClient, hrRoleId);
  }

  await upsertErpUserSecurity(pgClient, userId);
  await upsertEmployeeMirror(pgClient, userId, email, spec.fullName);

  try {
    await pgClient.query(`SELECT public.app_sync_operational_role_from_erp_modules($1::uuid)`, [userId]);
  } catch {
    // RPC opcional según migraciones aplicadas.
  }

  if (pw.writeCredentials) {
    writeCredentialsFile(spec.credentialsPath, email, pw.password, apiUrl);
  }

  const { createClient } = await import('@supabase/supabase-js');
  const anon = process.env.DEV_PROVISION_ANON_KEY;
  if (!anon) throw new Error('DEV_PROVISION_ANON_KEY required for sign-in verify');
  const auth = createClient(apiUrl, anon, { auth: { persistSession: false } });
  const { data: session, error: signErr } = await auth.auth.signInWithPassword({
    email,
    password: pw.password,
  });
  if (signErr || !session.session?.access_token) {
    throw signErr ?? new Error('signInWithPassword verification failed');
  }

  return {
    userId,
    email,
    credentialsFile: spec.credentialsPath,
    signInVerified: true,
  };
}

export function applyDevLocalLoginEnvFromFile(cwd: string) {
  const preferred = join(cwd, '.env.supabase-local');
  const path = existsSync(preferred) ? preferred : join(cwd, '.env.development.local');
  if (!existsSync(path)) return;
  const data = readFileSync(path, 'utf8');
  for (const line of data.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const key = t.slice(0, eq).trim();
    if (!key.startsWith('DEV_LOCAL_')) continue;
    if (process.env[key]?.trim()) continue;
    let val = t.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}
