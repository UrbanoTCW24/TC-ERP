import { describe, expect, it } from 'vitest';
import {
  isKnownProdSupabaseUrl,
  isRemoteCloudSupabaseUrl,
  resolveErpSessionStorageKey,
  resolveSupabaseAuthCookieBaseName,
} from './authCookieNamespace';

describe('authCookieNamespace', () => {
  it('separates isolated local ports and profiles', () => {
    const a = resolveSupabaseAuthCookieBaseName('http://127.0.0.1:54331');
    const b = resolveSupabaseAuthCookieBaseName('http://127.0.0.1:54431');
    expect(a).not.toBe(b);
    expect(a).toContain('54331');
    expect(b).toContain('54431');
  });

  it('scopes erp session storage to auth namespace', () => {
    const url = 'http://127.0.0.1:54331';
    expect(resolveErpSessionStorageKey(url)).toContain(
      resolveSupabaseAuthCookieBaseName(url),
    );
  });

  it('detects prod cloud url', () => {
    expect(isRemoteCloudSupabaseUrl('https://gpvocfptmsskgfpacadl.supabase.co')).toBe(true);
    expect(isKnownProdSupabaseUrl('https://gpvocfptmsskgfpacadl.supabase.co')).toBe(true);
    expect(isRemoteCloudSupabaseUrl('http://127.0.0.1:54331')).toBe(false);
  });
});