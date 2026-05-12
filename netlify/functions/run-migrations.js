const { Client } = require('pg');
const { runMigrations } = require('./db-migrations');

exports.handler = async (event) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
    : ['http://localhost:8888'];

  const headers = {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, x-migration-key',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  }

  const expectedKey = process.env.MIGRATION_KEY;
  const providedKey = event.headers['x-migration-key'] || event.headers['X-Migration-Key'];
  if (!expectedKey || providedKey !== expectedKey) {
    return {
      statusCode: 403,
      headers,
      body: JSON.stringify({ error: 'Acces refuse' })
    };
  }

  let client;
  try {
    client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });
    await client.connect();
    await runMigrations(client);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({ success: true, message: 'Migrations executees' })
    };
  } catch (error) {
    console.error('Migration error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Erreur migration' })
    };
  } finally {
    if (client) {
      await client.end().catch(() => {});
    }
  }
};
