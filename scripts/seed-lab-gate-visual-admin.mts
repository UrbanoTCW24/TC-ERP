import { createClient } from '@supabase/supabase-js';
import pg from 'pg';

const email = 'lab-gate-visual-admin@isolated.test';
const password = 'LabGate-Visual-QA-2026!';
const url = process.env.ISOLATED_SUPABASE_URL?.trim() || '';
const key = process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
const admin = createClient(url, key, { auth: { persistSession: false } });

const list = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
let userId = list.data?.users?.find((u) => u.email === email)?.id;
if (!userId) {
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error) throw error;
  userId = data.user!.id;
}

const client = new pg.Client({
  connectionString:
    process.env.ISOLATED_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54332/postgres',
});
await client.connect();
await client.query(
  `INSERT INTO public.profiles (id, full_name, is_active) VALUES ($1, 'Visual QA Admin', true)
   ON CONFLICT (id) DO NOTHING`,
  [userId],
);
await client.query(
  `INSERT INTO public.user_roles (user_id, role) VALUES ($1, 'admin'::public.app_role)
   ON CONFLICT DO NOTHING`,
  [userId],
);
await client.end();
console.log('OK', userId);