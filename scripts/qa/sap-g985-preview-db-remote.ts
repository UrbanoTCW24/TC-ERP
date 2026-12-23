import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

export type RemoteRow = Record<string, unknown>;

/** Ejecuta SQL en el proyecto linked (tc-erp-qa) sin password local, vía Supabase CLI. */
export function runRemoteSql(sql: string): RemoteRow[] {
  const dir = join(tmpdir(), 'sap-preview-sql');
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `q-${randomUUID()}.sql`);
  writeFileSync(file, sql, 'utf8');
  const cmd = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  const proc = spawnSync(
    cmd,
    ['--yes', 'supabase@latest', 'db', 'query', '--remote', '--yes', '-f', file],
    { cwd: process.cwd(), encoding: 'utf8', shell: process.platform === 'win32' }
  );
  try {
    unlinkSync(file);
  } catch {
    /* ignore */
  }
  if (proc.status !== 0) {
    throw new Error(`remote sql failed: ${proc.stderr || proc.stdout || proc.status}`);
  }
  const raw = proc.stdout ?? '';
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error(`remote sql parse failed: ${raw.slice(0, 500)}`);
  }
  const parsed = JSON.parse(raw.slice(start, end + 1)) as {
    rows?: RemoteRow[];
    _tag?: string;
    error?: { message?: string };
  };
  if (parsed._tag === 'Error') {
    throw new Error(parsed.error?.message ?? 'remote sql error');
  }
  return parsed.rows ?? [];
}

/** Cliente mínimo compatible con `pg.Client` para scripts QA Preview. */
export class RemotePgClient {
  async connect(): Promise<void> {}

  async query<T extends RemoteRow = RemoteRow>(
    text: string,
    values?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number }> {
    let sql = text;
    if (values?.length) {
      values.forEach((v, i) => {
        const placeholder = `$${i + 1}`;
        const lit =
          v === null || v === undefined
            ? 'NULL'
            : Array.isArray(v)
              ? `ARRAY[${v.map((x) => (typeof x === 'string' ? `'${x.replace(/'/g, "''")}'` : String(x))).join(',')}]::text[]`
              : typeof v === 'string'
                ? `'${v.replace(/'/g, "''")}'`
                : typeof v === 'boolean'
                  ? v
                    ? 'TRUE'
                    : 'FALSE'
                  : String(v);
        sql = sql.split(placeholder).join(lit);
      });
    }
    const rows = runRemoteSql(sql) as T[];
    return { rows, rowCount: rows.length };
  }

  async end(): Promise<void> {}
}