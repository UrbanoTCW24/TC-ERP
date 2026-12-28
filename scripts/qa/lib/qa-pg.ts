import pg from 'pg';

export function qaPgConnectionString(): string {
  return (
    process.env.ISOLATED_DATABASE_URL?.trim() ||
    'postgresql://postgres:postgres@127.0.0.1:54332/postgres'
  );
}

export async function withQaPg<T>(fn: (client: pg.Client) => Promise<T>): Promise<T> {
  const client = new pg.Client({ connectionString: qaPgConnectionString() });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}