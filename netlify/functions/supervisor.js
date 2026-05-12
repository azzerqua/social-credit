const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');
const {
  MIN_SCORE,
  MAX_SCORE,
  parseHistory
} = require('./supervisor-utils');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';
const MAX_SUPERVISOR_DELTA = 20;

const verifyAuth = (event) => {
  const cookies = cookie.parse(event.headers.cookie || '');
  const token = cookies.auth_token;

  if (!token) {
    throw { status: 401, body: 'Non authentifie' };
  }

  let payload;
  try {
    payload = jwt.verify(token, JWT_SECRET, {
      issuer: 'your-app-name',
      audience: 'your-app-users'
    });
  } catch (e) {
    throw { status: 401, body: 'Token invalide' };
  }

  return payload;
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

    const actorResult = await client.query(
      'SELECT id, name, role FROM contacts WHERE id = $1 LIMIT 1',
      [auth.sub]
    );

    if (actorResult.rows.length === 0) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non trouve' })
      };
    }

    const actor = actorResult.rows[0];
    if (actor.role !== 'superviseur') {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Acces refuse - role superviseur requis' })
      };
    }

    if (event.httpMethod === 'GET') {
      const [quotaResult, contactsResult] = await Promise.all([
        client.query(
          'SELECT quota_remaining FROM supervisor_profiles WHERE supervisor_id = $1',
          [actor.id]
        ),
        client.query(
          `
          SELECT c.id, c.name, c.initials, c.score, c.avatar_gradient
          FROM supervisor_assignments sa
          JOIN contacts c ON c.id = sa.contact_id
          WHERE sa.supervisor_id = $1
          ORDER BY c.name
          `,
          [actor.id]
        )
      ]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          quotaRemaining: quotaResult.rows[0]?.quota_remaining || 0,
          contacts: contactsResult.rows
        })
      };
    }

    const body = JSON.parse(event.body || '{}');
    const { action, payload } = body;

    if (action !== 'adjustScore') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Action inconnue' })
      };
    }

    const targetId = Number(payload?.targetId);
    const delta = Number(payload?.delta);
    const reason = typeof payload?.reason === 'string' ? payload.reason.trim() : '';

    if (!Number.isInteger(targetId) || !Number.isInteger(delta) || delta === 0) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Parametres invalides' })
      };
    }

    if (Math.abs(delta) > MAX_SUPERVISOR_DELTA) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          error: `Un superviseur peut modifier entre -${MAX_SUPERVISOR_DELTA} et ${MAX_SUPERVISOR_DELTA} points par action`
        })
      };
    }

    if (targetId === actor.id) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Impossible de modifier votre propre score' })
      };
    }

    await client.query('BEGIN');

    await client.query(
      `
      INSERT INTO supervisor_profiles (supervisor_id, quota_remaining)
      VALUES ($1, 0)
      ON CONFLICT (supervisor_id) DO NOTHING
      `,
      [actor.id]
    );

    const lockedProfile = await client.query(
      'SELECT quota_remaining FROM supervisor_profiles WHERE supervisor_id = $1 FOR UPDATE',
      [actor.id]
    );

    const quotaBefore = lockedProfile.rows[0]?.quota_remaining || 0;
    const cost = Math.abs(delta);
    if (quotaBefore < cost) {
      await client.query('ROLLBACK');
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Quota insuffisant' })
      };
    }

    const targetResult = await client.query(
      `
      SELECT c.id, c.name, c.initials, c.score, c.history
      FROM supervisor_assignments sa
      JOIN contacts c ON c.id = sa.contact_id
      WHERE sa.supervisor_id = $1 AND sa.contact_id = $2
      FOR UPDATE
      `,
      [actor.id, targetId]
    );

    if (targetResult.rows.length === 0) {
      await client.query('ROLLBACK');
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non assigne a ce superviseur' })
      };
    }

    const target = targetResult.rows[0];
    const requestedScore = target.score + delta;
    if (requestedScore < MIN_SCORE || requestedScore > MAX_SCORE) {
      await client.query('ROLLBACK');
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({
          error: `Score hors bornes (${MIN_SCORE}-${MAX_SCORE})`
        })
      };
    }

    const supervisorLabel = `Superviseur: ${actor.name}`;
    const historyReason = reason
      ? `${reason} (${supervisorLabel})`
      : `Ajustement superviseur (${supervisorLabel})`;

    const historyEntry = {
      date: new Date().toISOString(),
      change: delta,
      reason: historyReason,
      type: 'supervisor_action',
      supervisorId: actor.id,
      supervisorName: actor.name
    };
    const updatedHistory = [historyEntry, ...parseHistory(target.history)];
    const quotaAfter = quotaBefore - cost;

    await client.query(
      `
      UPDATE contacts
      SET score = $1,
          history = $2::jsonb
      WHERE id = $3
      `,
      [requestedScore, JSON.stringify(updatedHistory), target.id]
    );

    await client.query(
      `
      UPDATE supervisor_profiles
      SET quota_remaining = $1,
          updated_at = NOW()
      WHERE supervisor_id = $2
      `,
      [quotaAfter, actor.id]
    );

    await client.query(
      `
      INSERT INTO supervisor_actions (
        supervisor_id,
        target_id,
        delta,
        quota_before,
        quota_after,
        reason
      )
      VALUES ($1, $2, $3, $4, $5, $6)
      `,
      [actor.id, target.id, delta, quotaBefore, quotaAfter, reason || null]
    );

    await client.query('COMMIT');

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        quotaRemaining: quotaAfter,
        contact: {
          id: target.id,
          name: target.name,
          initials: target.initials,
          score: requestedScore
        }
      })
    };
  } catch (err) {
    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // noop
      }
    }

    console.error('Supervisor endpoint error:', err);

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
