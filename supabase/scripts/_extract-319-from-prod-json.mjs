import fs from 'node:fs';
import crypto from 'node:crypto';

const raw = fs.readFileSync(
  process.argv[2] ??
    'C:/Users/Usuario01/.cursor/projects/c-Users-Usuario01-TC-ERP/agent-tools/c4817626-8ca9-4eb8-a348-0eb484f63cf0.txt',
  'utf8',
);
let sql;
const outer = JSON.parse(raw);
const inner = typeof outer.result === 'string' ? outer.result : raw;
const arrayStart = inner.indexOf('[{"migration_sql"');
if (arrayStart >= 0) {
  const arrayEnd = inner.indexOf('}]', arrayStart) + 2;
  const rows = JSON.parse(inner.slice(arrayStart, arrayEnd));
  sql = rows[0]?.migration_sql;
}
if (!sql) throw new Error('migration_sql not found');
const out =
  'supabase/migrations/319_sap_job_finalize_etl_statement_timeout.sql';
// Paridad con artefacto recuperado: SHA-256 sin newline final.
fs.writeFileSync(out, sql, 'utf8');
const hash = crypto.createHash('sha256').update(fs.readFileSync(out)).digest('hex');
console.log('wrote', out, 'sha256', hash, 'bytes', fs.statSync(out).size);