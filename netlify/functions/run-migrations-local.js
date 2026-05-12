const { Client } = require('pg');
const { runMigrations } = require('./db-migrations');

async function main() {
  const connectionString = process.env.NETLIFY_DATABASE_URL;
  if (!connectionString) {
    console.log('[migrations] NETLIFY_DATABASE_URL absent, skip migrations.');
    return;
  }

  const client = new Client({
    connectionString,
    ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
  });

  try {
    await client.connect();
    await runMigrations(client);
    console.log('[migrations] done');
  } catch (error) {
    console.error('[migrations] failed:', error);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
}

main();
