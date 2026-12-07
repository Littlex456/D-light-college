import { defineConfig } from 'drizzle-kit';
import * as dotenv from 'dotenv';

dotenv.config();

const databaseUrl = process.env.DATABASE_URL;
const useSsl =
  process.env.SQL_SSL === 'true' ||
  (typeof databaseUrl === 'string' && databaseUrl.includes('sslmode=require'));

let dbCredentials:
  | { url: string }
  | {
      host: string;
      port?: number;
      user: string;
      password: string;
      database: string;
      ssl: boolean | { rejectUnauthorized: boolean };
    };

if (databaseUrl) {
  dbCredentials = { url: databaseUrl };
} else {
  const sqlHost = process.env.SQL_HOST;
  const sqlDbName = process.env.SQL_DB_NAME;
  const user = process.env.SQL_ADMIN_USER;
  const password = process.env.SQL_ADMIN_PASSWORD;

  if (!sqlHost) {
    throw new Error('SQL_HOST (or DATABASE_URL) must be set in environment variables.');
  }
  if (!sqlDbName) {
    throw new Error('SQL_DB_NAME (or DATABASE_URL) must be set in environment variables.');
  }
  if (!user) {
    throw new Error('SQL_ADMIN_USER (or DATABASE_URL) must be set in environment variables.');
  }
  if (!password) {
    throw new Error('SQL_ADMIN_PASSWORD (or DATABASE_URL) must be set in environment variables.');
  }
  console.log(`Using user: ${user} to connect to database.`);

  dbCredentials = {
    host: sqlHost,
    ...(process.env.SQL_PORT ? { port: Number(process.env.SQL_PORT) } : {}),
    user,
    password,
    database: sqlDbName,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
  };
}

export default defineConfig({
  schema: './src/db/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  schemaFilter: ['public'],
  dbCredentials,
  verbose: true,
});
