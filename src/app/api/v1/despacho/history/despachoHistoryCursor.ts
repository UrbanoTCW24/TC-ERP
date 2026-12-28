import { z } from 'zod';

const cursorSchema = z.object({
  at: z.string().min(1),
  id: z.string().uuid(),
});

export type DespachoHistoryKeysetCursor = z.infer<typeof cursorSchema>;

export function encodeDespachoHistoryCursor(cursor: DespachoHistoryKeysetCursor): string {
  return Buffer.from(JSON.stringify({ at: cursor.at, id: cursor.id }), 'utf8').toString('base64url');
}

export function parseDespachoHistoryCursor(raw: string | null): DespachoHistoryKeysetCursor | null {
  if (!raw?.trim()) return null;
  try {
    const json = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as unknown;
    const parsed = cursorSchema.safeParse(json);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function rpcCursorToEncoded(
  rpc: { at?: string; id?: string } | null | undefined,
): string | null {
  if (!rpc?.at || !rpc?.id) return null;
  const parsed = cursorSchema.safeParse({ at: rpc.at, id: rpc.id });
  if (!parsed.success) return null;
  return encodeDespachoHistoryCursor(parsed.data);
}