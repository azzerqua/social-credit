const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

function verifyAuth(event) {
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
  } catch (error) {
    throw { status: 401, body: 'Token invalide' };
  }
}

function normalizeScopeUsers(value) {
  if (!Array.isArray(value)) {
    return [];
  }

  return [...new Set(
    value
      .map((item) => String(item).trim())
      .filter(Boolean)
  )];
}

function serializeRule(row) {
  return {
    ...row,
    scope_mode: row.scope_mode || 'all',
    scope_users: Array.isArray(row.scope_users) ? row.scope_users.map(String) : []
  };
}

exports.handler = async (event) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS
    ? process.env.ALLOWED_ORIGINS.split(',')
    : ['http://localhost:8888'];

  const headers = {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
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

  let client;

  try {
    const auth = verifyAuth(event);
    const body = JSON.parse(event.body || '{}');
    const { action, payload = {} } = body;

    if (!action) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Action requise' })
      };
    }

    client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    const userResult = await client.query('SELECT id, role FROM contacts WHERE id = $1', [auth.sub]);
    if (userResult.rows.length === 0) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non trouve' })
      };
    }

    const currentUser = userResult.rows[0];
    const isAdmin = currentUser.role === 'admin';

    if (action === 'listRules') {
      const rules = await client.query('SELECT * FROM bonus_malus ORDER BY threshold DESC, id DESC');
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          rules: rules.rows.map(serializeRule)
        })
      };
    }

    if (action === 'saveRule') {
      if (!isAdmin) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse' })
        };
      }

      const id = payload.id ? Number(payload.id) : null;
      const type = payload.type === 'malus' ? 'malus' : 'bonus';
      const threshold = Number(payload.threshold);
      const title = String(payload.title || '').trim();
      const description = String(payload.description || '').trim();
      const icon = String(payload.icon || '').trim() || 'fas fa-star';
      const scopeMode = ['all', 'whitelist', 'blacklist'].includes(payload.scopeMode) ? payload.scopeMode : 'all';
      const scopeUsers = normalizeScopeUsers(payload.scopeUsers);

      if (!Number.isFinite(threshold) || !title || !description) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Parametres invalides' })
        };
      }

      let result;
      if (id) {
        result = await client.query(
          `UPDATE bonus_malus
           SET type = $1,
               threshold = $2,
               title = $3,
               description = $4,
               icon = $5,
               scope_mode = $6,
               scope_users = $7::jsonb
           WHERE id = $8
           RETURNING *`,
          [type, threshold, title, description, icon, scopeMode, JSON.stringify(scopeUsers), id]
        );
      } else {
        result = await client.query(
          `INSERT INTO bonus_malus (type, threshold, title, description, icon, scope_mode, scope_users)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           RETURNING *`,
          [type, threshold, title, description, icon, scopeMode, JSON.stringify(scopeUsers)]
        );
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          rule: serializeRule(result.rows[0])
        })
      };
    }

    if (action === 'deleteRule') {
      if (!isAdmin) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse' })
        };
      }

      const id = Number(payload.id);
      if (!Number.isInteger(id)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID invalide' })
        };
      }

      await client.query('DELETE FROM user_bonus_modes_state WHERE bonus_malus_id = $1', [String(id)]);
      await client.query('DELETE FROM bonus_malus WHERE id = $1', [id]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true })
      };
    }

    if (action === 'listUserModes') {
      const requestedUserId = payload.userId ? String(payload.userId) : String(auth.sub);
      if (!isAdmin && requestedUserId !== String(auth.sub)) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse' })
        };
      }

      const modes = await client.query(
        `SELECT bonus_malus_id, mode
         FROM user_bonus_modes_state
         WHERE user_id = $1`,
        [requestedUserId]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          modes: modes.rows
        })
      };
    }

    if (action === 'setUserMode') {
      if (!isAdmin) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse' })
        };
      }

      const userId = String(payload.userId || '').trim();
      const bonusMalusId = Number(payload.bonusMalusId);
      const mode = ['a_atteindre', 'normal', 'atteint'].includes(payload.mode) ? payload.mode : null;

      if (!userId || !Number.isInteger(bonusMalusId) || !mode) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Parametres invalides' })
        };
      }

      await client.query(
        `INSERT INTO user_bonus_modes_state (user_id, bonus_malus_id, mode, updated_at)
         VALUES ($1, $2, $3, NOW())
         ON CONFLICT (user_id, bonus_malus_id)
         DO UPDATE SET mode = EXCLUDED.mode, updated_at = NOW()`,
        [userId, String(bonusMalusId), mode]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true })
      };
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Action inconnue' })
    };
  } catch (error) {
    console.error('bonus-malus error:', error);

    if (error.status) {
      return {
        statusCode: error.status,
        headers,
        body: JSON.stringify({ error: error.body })
      };
    }

    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Erreur serveur' })
    };
  } finally {
    if (client) {
      await client.end().catch(() => {});
    }
  }
};
