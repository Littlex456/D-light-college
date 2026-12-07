import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema.ts';

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    const useSsl =
      process.env.SQL_SSL === 'true' ||
      (Boolean(process.env.VERCEL) &&
        Boolean(process.env.DATABASE_URL) &&
        process.env.SQL_SSL !== 'false');
    const maxConnections = process.env.VERCEL ? 5 : 10;

    global._postgresPool = process.env.DATABASE_URL
      ? new Pool({
          connectionString: process.env.DATABASE_URL,
          ssl: useSsl ? { rejectUnauthorized: false } : undefined,
          max: maxConnections,
          connectionTimeoutMillis: 15000,
        })
      : new Pool({
          host: process.env.SQL_HOST,
          port: process.env.SQL_PORT ? Number(process.env.SQL_PORT) : undefined,
          user: process.env.SQL_USER,
          password: process.env.SQL_PASSWORD,
          database: process.env.SQL_DB_NAME,
          ssl: useSsl ? { rejectUnauthorized: false } : undefined,
          max: maxConnections,
          connectionTimeoutMillis: 15000,
        });

    global._postgresPool.on('error', (err) => {
      console.error('Unexpected error on idle SQL pool client:', err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });

export type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function withRlsContext<T>(
  userId: number | null,
  role: string,
  fn: (tx: DbTx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_user_id', ${userId !== null ? String(userId) : ''}, true), set_config('app.current_role', ${role}, true)`
    );
    return fn(tx);
  });
}
