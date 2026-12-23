import { appConfig } from '@/lib/app-config';
import { resolveErpSessionStorageKey } from '@/lib/supabase/authCookieNamespace';

export function erpSessionStorageKey(): string {
  return resolveErpSessionStorageKey(appConfig.supabase.url);
}

export function getErpSessionId(): string | null {
  try {
    return globalThis.localStorage?.getItem(erpSessionStorageKey()) ?? null;
  } catch {
    return null;
  }
}

export function setErpSessionId(sessionId: string): void {
  try {
    globalThis.localStorage?.setItem(erpSessionStorageKey(), sessionId);
  } catch {
    /* ignore */
  }
}

export function clearErpSessionId(): void {
  try {
    globalThis.localStorage?.removeItem(erpSessionStorageKey());
  } catch {
    /* ignore */
  }
}