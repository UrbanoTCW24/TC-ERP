export type AuthTabMessage =
  | { type: 'RECOVERY_HALT'; at: number }
  | { type: 'REFRESH_IN_FLIGHT'; at: number }
  | { type: 'REFRESH_SETTLED'; at: number; ok: boolean };

const CHANNEL_NAME = 'tcerp-auth-tab-sync';

function channel(): BroadcastChannel | null {
  if (typeof globalThis.BroadcastChannel === 'undefined') return null;
  try {
    return new BroadcastChannel(CHANNEL_NAME);
  } catch {
    return null;
  }
}

export function broadcastAuthTabMessage(message: AuthTabMessage): void {
  const ch = channel();
  if (!ch) return;
  try {
    ch.postMessage(message);
  } finally {
    ch.close();
  }
}

export function subscribeAuthTabMessages(
  handler: (message: AuthTabMessage) => void,
): () => void {
  const ch = channel();
  if (!ch) return () => undefined;

  const onMessage = (event: MessageEvent<AuthTabMessage>) => {
    if (!event.data?.type) return;
    handler(event.data);
  };
  ch.addEventListener('message', onMessage);
  return () => {
    ch.removeEventListener('message', onMessage);
    ch.close();
  };
}

const REFRESH_PEER_WINDOW_MS = 4_000;

export function isPeerRefreshInFlight(lastPeerRefreshAt: number | null): boolean {
  if (!lastPeerRefreshAt) return false;
  return Date.now() - lastPeerRefreshAt < REFRESH_PEER_WINDOW_MS;
}