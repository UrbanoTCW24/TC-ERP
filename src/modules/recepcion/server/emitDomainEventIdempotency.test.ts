import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const migration = readFileSync(
  join(process.cwd(), 'supabase', 'migrations', '302_emit_domain_event_idempotency.sql'),
  'utf8',
);

describe('302 emit_domain_event idempotency', () => {
  it('índice único lógico y ON CONFLICT en domain_events', () => {
    expect(migration).toContain('domain_events_emit_idempotency_uidx');
    expect(migration).toContain('ON CONFLICT');
    expect(migration).toContain('outbox_event_domain_event_id_uidx');
  });
});