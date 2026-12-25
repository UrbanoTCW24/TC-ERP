import { createClient } from '@supabase/supabase-js';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const creds = JSON.parse(readFileSync(join(process.cwd(), 'artifacts/dsp-pallet-isolated-credentials.json'), 'utf8'));
const api = 'http://127.0.0.1:54331';
const anon =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0';
const base = 'http://localhost:3001';

const auth = createClient(api, anon, { auth: { persistSession: false } });
const { data, error } = await auth.auth.signInWithPassword({ email: creds.email, password: creds.password });
if (error || !data.session) throw error ?? new Error('signIn');

const token = data.session.access_token;
for (const path of ['/api/v1/despacho/pallets/dashboard', '/api/v1/despacho/pallets?limit=5']) {
  const res = await fetch(`${base}${path}`, { headers: { Authorization: `Bearer ${token}` } });
  console.log(path, res.status, (await res.text()).slice(0, 200));
}