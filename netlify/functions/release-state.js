const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

const verifyAuth = (event) => {
  const cookies = cookie.parse(event.headers.cookie || '');
  const token = cookies.auth_token;

  if (!token) {
    throw { status: 401, body: 'Non authentifie' };
  }

  try {
    return jwt.verify(token, JWT_SECRET, {
      issuer: 'your-app-name',
      audience: 'your-app-users'
    });
  } catch (e) {
    throw { status: 401, body: 'Token invalide' };
  }
};

exports.handler = async (event) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
    : ['http://localhost:8888'];

  const headers = {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (!['GET', 'POST'].includes(event.httpMethod)) {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  }

  let client;

  try {
    const auth = verifyAuth(event);

    client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    if (event.httpMethod === 'GET') {
      const result = await client.query(
        `
        SELECT last_seen_release_version, last_seen_sw_version, updated_at
        FROM user_release_state
        WHERE user_id = $1
        LIMIT 1
        `,
        [auth.sub]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          state: result.rows[0] || null
        })
      };
    }

    const body = JSON.parse(event.body || '{}');
    const releaseVersion = typeof body.releaseVersion === 'string' ? body.releaseVersion.trim() : '';
    const swVersion = typeof body.swVersion === 'string' ? body.swVersion.trim() : '';

    if (!releaseVersion || !swVersion) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'releaseVersion et swVersion requis' })
      };
    }

    await client.query(
      `
      INSERT INTO user_release_state (user_id, last_seen_release_version, last_seen_sw_version, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id)
      DO UPDATE SET
        last_seen_release_version = EXCLUDED.last_seen_release_version,
        last_seen_sw_version = EXCLUDED.last_seen_sw_version,
        updated_at = NOW()
      `,
      [auth.sub, releaseVersion, swVersion]
    );

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        state: {
          last_seen_release_version: releaseVersion,
          last_seen_sw_version: swVersion
        }
      })
    };
  } catch (err) {
    console.error('Release state error:', err);

    if (err.status) {
      return {
        statusCode: err.status,
        headers,
        body: JSON.stringify({ error: err.body })
      };
    }

    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Erreur serveur' })
    };
  } finally {
    if (client) {
      await client.end();
    }
  }
};
