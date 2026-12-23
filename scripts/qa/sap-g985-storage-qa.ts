import type { Client } from 'pg';

export async function storageObjectByteSize(
  pg: Client,
  bucket: string,
  objectPath: string
): Promise<number> {
  const r = await pg.query<{ size: string | null }>(
    `SELECT (o.metadata->>'size')::bigint::text AS size
     FROM storage.objects o
     WHERE o.bucket_id = $1 AND o.name = $2`,
    [bucket, objectPath]
  );
  const raw = r.rows[0]?.size;
  return raw ? Number.parseInt(raw, 10) : 0;
}

export async function storagePolicyExists(pg: Client, policyName: string): Promise<boolean> {
  const r = await pg.query<{ exists: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM pg_policies
       WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = $1
     ) AS exists`,
    [policyName]
  );
  return Boolean(r.rows[0]?.exists);
}

export function tusMetadata(bucket: string, objectName: string): string {
  const enc = (v: string) => Buffer.from(v, 'utf8').toString('base64');
  return `bucketName ${enc(bucket)},objectName ${enc(objectName)},contentType ${enc(
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  )},cacheControl ${enc('3600')}`;
}

export async function tusCreateAndUpload(params: {
  apiUrl: string;
  anonKey: string;
  token?: string;
  signedToken: string;
  bucket: string;
  path: string;
  bytes: Buffer;
  chunkBytes: number;
}): Promise<{ createStatus: number; patchOk: boolean; uploadUrl: string | null }> {
  const endpoint = `${params.apiUrl.replace(/\/+$/, '')}/storage/v1/upload/resumable`;
  const headers: Record<string, string> = {
    apikey: params.anonKey,
    'x-signature': params.signedToken,
    'x-upsert': 'false',
    'Tus-Resumable': '1.0.0',
  };
  if (params.token) {
    headers.authorization = `Bearer ${params.token}`;
  }
  const createRes = await fetch(endpoint, {
    method: 'POST',
    headers: {
      ...headers,
      'Upload-Length': String(params.bytes.length),
      'Upload-Metadata': tusMetadata(params.bucket, params.path),
    },
  });
  if (!createRes.ok) {
    return { createStatus: createRes.status, patchOk: false, uploadUrl: null };
  }
  const location = createRes.headers.get('Location') || createRes.headers.get('location');
  if (!location) {
    return { createStatus: createRes.status, patchOk: false, uploadUrl: null };
  }
  const uploadUrl = location.startsWith('http') ? location : new URL(location, endpoint).toString();
  let offset = 0;
  let patchOk = true;
  while (offset < params.bytes.length) {
    const end = Math.min(offset + params.chunkBytes, params.bytes.length);
    const patchRes = await fetch(uploadUrl, {
      method: 'PATCH',
      headers: {
        ...headers,
        'Upload-Offset': String(offset),
        'Content-Type': 'application/offset+octet-stream',
      },
      body: params.bytes.subarray(offset, end),
    });
    if (!patchRes.ok) {
      patchOk = false;
      break;
    }
    offset = Number.parseInt(patchRes.headers.get('Upload-Offset') || String(end), 10);
  }
  return { createStatus: createRes.status, patchOk, uploadUrl };
}