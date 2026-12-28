import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const PROD_EMAIL_ALLOWLIST = [
  'gurbano@techcommwireless.com',
  'gurbano24@gmail.com',
] as const;

const QA_EMAIL_SUFFIX = '@isolated.test';
const QA_CRED_FILES = ['qa-isolated-login.credentials', 'qa-isolated-workshop-roles.credentials'];

export type Auth02Credentials = {
  email: string;
  password: string;
  source: 'env' | 'env-alias' | 'credentials-file' | 'none';
};

function trimSecret(value: string | undefined): string {
  return value?.replace(/^\uFEFF/, '').trim() ?? '';
}

function parseCredentialFile(path: string): Partial<Auth02Credentials> {
  const text = readFileSync(path, 'utf8');
  const email = trimSecret(text.match(/^EMAIL=(.+)$/m)?.[1]);
  const password = trimSecret(text.match(/^PASSWORD=(.+)$/m)?.[1]);
  return { email, password };
}

export function resolveAuth02Credentials(root = process.cwd()): Auth02Credentials {
  const emailEnv =
    trimSecret(process.env.TC_ERP_AUTH02_EMAIL) ||
    trimSecret(process.env.TC_ERP_AUTH02_LOGIN_EMAIL);
  let password = trimSecret(process.env.TC_ERP_AUTH02_PASSWORD);
  let source: Auth02Credentials['source'] = password ? 'env' : 'none';
  if (!password) {
    password = trimSecret(process.env.TC_ERP_AUTH02_LOGIN_PASSWORD);
    if (password) source = 'env-alias';
  }

  const credFile =
    trimSecret(process.env.TC_ERP_AUTH02_PASSWORD_FILE) ||
    join(root, '.local', 'auth-02-prod.credentials');

  const credBase = join(root, '.local');
  for (const qaName of QA_CRED_FILES) {
    const qaPath = join(credBase, qaName);
    if (existsSync(qaPath) && credFile === qaPath) {
      throw new Error(`Refusing QA credential file for prod AUTH-02: ${qaName}`);
    }
  }

  if (!password && existsSync(credFile)) {
    if (QA_CRED_FILES.some((q) => credFile.replace(/\\/g, '/').endsWith(q))) {
      throw new Error('Refusing QA isolated credentials for production certify.');
    }
    const parsed = parseCredentialFile(credFile);
    if (parsed.password) {
      password = parsed.password;
      source = 'credentials-file';
    }
    if (!emailEnv && parsed.email) {
      return {
        email: assertProdEmail(parsed.email),
        password,
        source,
      };
    }
  }

  const email = assertProdEmail(emailEnv || 'gurbano@techcommwireless.com');
  return { email, password, source };
}

export function assertProdEmail(email: string): string {
  const e = email.trim().toLowerCase();
  if (e.endsWith(QA_EMAIL_SUFFIX)) {
    throw new Error(`Refusing QA email for AUTH-02 prod certify: ${email}`);
  }
  if (!PROD_EMAIL_ALLOWLIST.includes(e as (typeof PROD_EMAIL_ALLOWLIST)[number])) {
    throw new Error(
      `Email not on AUTH-02 prod allowlist. Use an authorized production account (${PROD_EMAIL_ALLOWLIST.join(', ')}).`,
    );
  }
  return e;
}

export function looksLikeQaIsolatedPassword(password: string): boolean {
  return /^Qa-/i.test(password) || password === 'Qa-Workshop-P1-9!' || password === 'LabGate-Visual-QA-2026!';
}

export function describeCredentialSources(): string {
  return [
    'TC_ERP_AUTH02_EMAIL (optional)',
    'TC_ERP_AUTH02_PASSWORD or TC_ERP_AUTH02_LOGIN_PASSWORD',
    '.local/auth-02-prod.credentials (EMAIL= / PASSWORD=, gitignored)',
    'PowerShell Read-Host -AsSecureString via auth-02-prod-local-certify.ps1',
  ].join('; ');
}
