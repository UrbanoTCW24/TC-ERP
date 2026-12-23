import { describe, expect, it } from 'vitest';
import {
  newWorkshopAttemptIdempotencyKey,
  newWorkshopAttemptIdempotencyKeys,
} from './workshopIdempotency';

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

describe('workshopIdempotency', () => {
  it('genera UUID v4', () => {
    expect(newWorkshopAttemptIdempotencyKey()).toMatch(UUID_RE);
  });

  it('keys distintas por llamada', () => {
    const a = newWorkshopAttemptIdempotencyKey();
    const b = newWorkshopAttemptIdempotencyKey();
    expect(a).not.toBe(b);
  });

  it('newWorkshopAttemptIdempotencyKeys respeta conteo', () => {
    const keys = newWorkshopAttemptIdempotencyKeys(3);
    expect(keys).toHaveLength(3);
    expect(new Set(keys).size).toBe(3);
    keys.forEach((k) => expect(k).toMatch(UUID_RE));
  });
});