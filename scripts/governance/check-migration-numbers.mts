/**
 * Falla si hay prefijos numéricos duplicados en supabase/migrations/*.sql
 */
import { readdirSync } from 'node:fs';
import { join } from 'node:path';

const dir = join(process.cwd(), 'supabase', 'migrations');
const files = readdirSync(dir).filter((f) => f.endsWith('.sql'));
const byPrefix = new Map<string, string[]>();
for (const f of files) {
  const m = /^(\d+)_/.exec(f);
  if (!m) continue;
  const key = m[1];
  const list = byPrefix.get(key) ?? [];
  list.push(f);
  byPrefix.set(key, list);
}
const dups = [...byPrefix.entries()].filter(([, v]) => v.length > 1);
if (dups.length) {
  console.error('Migraciones con número duplicado:');
  for (const [n, fs] of dups) console.error(`  ${n}: ${fs.join(', ')}`);
  process.exit(1);
}
console.log(`OK ${files.length} migraciones, sin prefijos duplicados`);