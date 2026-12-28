import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

config({ path: join(process.cwd(), '.env.local'), override: true });
if (process.env.REPORTING_CERT_PROD?.trim() !== '1') {
  config({ path: join(process.cwd(), '.env.isolated.qa'), override: true });
}

export function isolatedQaActive(): boolean {
  return Boolean(process.env.ISOLATED_SUPABASE_URL?.trim());
}

export function reportingCertSupabaseUrl(): string {
  return (
    process.env.ISOLATED_SUPABASE_URL?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    ''
  );
}

export function reportingCertServiceRoleKey(): string {
  if (isolatedQaActive()) {
    const isolated =
      process.env.ISOLATED_SUPABASE_SERVICE_ROLE_KEY?.trim() ||
      process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
    if (!isolated) throw new Error('Falta ISOLATED_SUPABASE_SERVICE_ROLE_KEY en QA aislado');
    return isolated;
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!key) throw new Error('Falta SUPABASE_SERVICE_ROLE_KEY');
  return key;
}

export function reportingCertAnonKey(): string {
  if (isolatedQaActive()) {
    return (
      process.env.ISOLATED_SUPABASE_ANON_KEY?.trim() ||
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() ||
      ''
    );
  }
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() || '';
}

function parseIsolatedLoginCredentialFile(path: string): { email?: string; password?: string } {
  const text = readFileSync(path, 'utf8');
  const trim = (s: string | undefined) => s?.replace(/^\uFEFF/, '').trim();
  return {
    email: trim(text.match(/^EMAIL=(.+)$/m)?.[1]),
    password: trim(text.match(/^PASSWORD=(.+)$/m)?.[1]),
  };
}

export function qaLoginCredentials(): { email: string; password: string } {
  const emailEnv = process.env.TC_ERP_QA_LOGIN_EMAIL?.trim();
  const passwordEnv = process.env.TC_ERP_QA_LOGIN_PASSWORD?.trim();
  if (emailEnv && passwordEnv) return { email: emailEnv, password: passwordEnv };

  const credPath = join(process.cwd(), '.local', 'qa-isolated-login.credentials');
  if (existsSync(credPath)) {
    const parsed = parseIsolatedLoginCredentialFile(credPath);
    if (parsed.email && parsed.password) {
      return { email: parsed.email, password: parsed.password };
    }
  }

  const email = emailEnv || 'lab-gate-visual-admin@isolated.test';
  const password = passwordEnv || 'LabGate-Visual-QA-2026!';
  return { email, password };
}

export async function createReportingQaUserClient(): Promise<SupabaseClient> {
  const url = reportingCertSupabaseUrl();
  const anon = reportingCertAnonKey();
  if (!url || !anon) {
    throw new Error('Falta URL/ANON_KEY para cliente authenticated QA');
  }
  const { email, password } = qaLoginCredentials();
  const sb = createClient(url, anon, { auth: { persistSession: false } });
  const { error } = await sb.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Login QA: ${error.message}`);
  return sb;
}

export function createReportingCertServiceClient(): SupabaseClient {
  const url = reportingCertSupabaseUrl();
  const key = reportingCertServiceRoleKey();
  if (!url) throw new Error('Falta supabase URL para certificación');
  return createClient(url, key, { auth: { persistSession: false } });
}