import { execFileSync } from 'node:child_process';
import { Pool } from 'pg';

async function main() {
  const isVercel = process.env.VERCEL === '1' || process.env.VERCEL === 'true';
  const forceRun = process.argv.includes('--run');

  if (!isVercel && !forceRun) {
    console.log('Skipping Vercel database setup (not running in Vercel build environment).');
    return;
  }

  const migrationUrl =
    process.env.DATABASE_URL_UNPOOLED ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.DATABASE_URL ||
    '';

  if (!migrationUrl) {
    console.log(
      'Vercel database setup skipped: DATABASE_URL is not configured yet. Connect Neon/Postgres in Vercel Storage and redeploy.'
    );
    return;
  }

  const useSsl =
    process.env.SQL_SSL !== 'false' &&
    (process.env.SQL_SSL === 'true' ||
      migrationUrl.includes('sslmode=require') ||
      migrationUrl.includes('neon.tech') ||
      isVercel);

  const pool = new Pool({
    connectionString: migrationUrl,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
    max: 1,
    connectionTimeoutMillis: 15000,
  });

  let tablesExist = false;
  try {
    const res = await pool.query<{ tbl: string | null }>(
      "SELECT to_regclass('public.users') AS tbl"
    );
    tablesExist = Boolean(res.rows[0]?.tbl);
  } finally {
    await pool.end();
  }

  const drizzleDatabaseUrl =
    useSsl && !/sslmode=/i.test(migrationUrl)
      ? `${migrationUrl}${migrationUrl.includes('?') ? '&' : '?'}sslmode=require`
      : migrationUrl;

  const childEnv: NodeJS.ProcessEnv = {
    ...process.env,
    DATABASE_URL: drizzleDatabaseUrl,
    SQL_SSL: useSsl ? 'true' : 'false',
  };

  console.log(
    tablesExist
      ? 'Existing database detected; synchronizing schema and RLS policies...'
      : 'Fresh database detected; creating school schema and RLS policies...'
  );

  const drizzleArgs = ['--no-install', 'drizzle-kit', 'push', '--config=src/db/drizzle.config.ts'];
  if (!tablesExist) {
    drizzleArgs.push('--force');
  }

  execFileSync('npx', drizzleArgs, {
    env: childEnv,
    stdio: 'inherit',
  });

  execFileSync('npx', ['--no-install', 'tsx', 'src/db/setup-rls.ts'], {
    env: childEnv,
    stdio: 'inherit',
  });

  console.log('Vercel database schema and RLS setup completed.');
}

main().catch((err) => {
  console.error('Vercel database setup failed:', err);
  process.exit(1);
});
