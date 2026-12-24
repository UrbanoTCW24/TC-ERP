/**
 * Usuarios admin DEV local — Supabase 54321 únicamente (idempotente).
 */
import { join } from 'node:path';
import { createClient } from '@supabase/supabase-js';
import pg from 'pg';
import { LOCAL_API_URL, readLocalSupabaseStatus } from '../src/lib/dev-env/localDevStack.ts';
import {
  applyDevLocalLoginEnvFromFile,
  DEV_ADMIN_EMAIL,
  DEV_ADMIN_FULL_NAME,
  DEV_EXTRA_EMAIL_DEFAULT,
  DEV_EXTRA_FULL_NAME_DEFAULT,
  provisionLocalDevLoginUser,
  ensureServiceRoleAuthzGrants,
} from '../src/lib/dev-env/provisionLocalDevLoginUser.ts';

function assertLocalOnly(apiUrl: string) {
  const u = apiUrl.trim().replace(/\/$/, '');
  if (u !== LOCAL_API_URL) throw new Error(`Refusing: API must be ${LOCAL_API_URL}`);
  if (u.includes('.supabase.co') || u.includes('gpvocfpt')) throw new Error('Refusing: cloud URL');
}

async function main() {
  const cwd = process.cwd();
  applyDevLocalLoginEnvFromFile(cwd);

  const status = readLocalSupabaseStatus(cwd);
  assertLocalOnly(status.API_URL);
  process.env.DEV_PROVISION_ANON_KEY = status.ANON_KEY;

  const admin = createClient(status.API_URL, status.SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });

  const pgClient = new pg.Client({ connectionString: status.DB_URL });
  await pgClient.connect();
  await ensureServiceRoleAuthzGrants(pgClient);

  const results = [];

  results.push(
    await provisionLocalDevLoginUser(
      admin,
      pgClient,
      {
        email: DEV_ADMIN_EMAIL,
        fullName: DEV_ADMIN_FULL_NAME,
        credentialsPath: join(cwd, '.local', 'dev-login.credentials'),
        passwordEnvVar: 'DEV_LOCAL_LOGIN_PASSWORD',
      },
      LOCAL_API_URL,
    ),
  );

  const extraDisabled = process.env.DEV_LOCAL_EXTRA_LOGIN_DISABLED === '1';
  const extraEmail =
    process.env.DEV_LOCAL_EXTRA_LOGIN_EMAIL?.trim().toLowerCase() || DEV_EXTRA_EMAIL_DEFAULT;

  if (!extraDisabled && extraEmail) {
    const extraName =
      process.env.DEV_LOCAL_EXTRA_LOGIN_FULL_NAME?.trim() || DEV_EXTRA_FULL_NAME_DEFAULT;
    results.push(
      await provisionLocalDevLoginUser(
        admin,
        pgClient,
        {
          email: extraEmail,
          fullName: extraName,
          credentialsPath: join(cwd, '.local', 'dev-login-extra.credentials'),
          passwordEnvVar: 'DEV_LOCAL_EXTRA_LOGIN_PASSWORD',
        },
        LOCAL_API_URL,
      ),
    );
  }

  await pgClient.end();

  console.log(
    JSON.stringify(
      {
        pass: true,
        apiUrl: LOCAL_API_URL,
        users: results.map((r) => ({
          email: r.email,
          userId: r.userId,
          credentialsFile: r.credentialsFile,
          signInVerified: r.signInVerified,
        })),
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