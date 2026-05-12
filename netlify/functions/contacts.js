const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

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
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  let client;

  try {
    const auth = verifyAuth(event);

    client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    const currentUserResult = await client.query(
      'SELECT id, role FROM contacts WHERE id = $1 LIMIT 1',
      [auth.sub]
    );

    if (currentUserResult.rows.length === 0) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non trouve' })
      };
    }

    const currentUser = currentUserResult.rows[0];
    const currentRole = currentUser.role || 'user';

    if (event.httpMethod === 'GET') {
      if (currentRole === 'admin') {
        const result = await client.query(`
          SELECT
            c.id,
            c.name,
            c.initials,
            c.role,
            c.score,
            c.history,
            c.avatar_gradient,
            COALESCE(sp.quota_remaining, 0) AS supervisor_quota_remaining,
            COALESCE(sa.assigned_contact_ids, '{}'::bigint[]) AS supervisor_assigned_contact_ids
          FROM contacts c
          LEFT JOIN supervisor_profiles sp ON sp.supervisor_id = c.id
          LEFT JOIN (
            SELECT supervisor_id, array_agg(contact_id ORDER BY contact_id) AS assigned_contact_ids
            FROM supervisor_assignments
            GROUP BY supervisor_id
          ) sa ON sa.supervisor_id = c.id
          ORDER BY c.name
        `);

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            contacts: result.rows
          })
        };
      }

      if (currentRole === 'superviseur') {
        const result = await client.query(
          `
          SELECT c.id, c.name, c.initials, c.role, c.score, c.history, c.avatar_gradient
          FROM supervisor_assignments sa
          JOIN contacts c ON c.id = sa.contact_id
          WHERE sa.supervisor_id = $1
          ORDER BY c.name
          `,
          [currentUser.id]
        );

        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            contacts: result.rows
          })
        };
      }

      const result = await client.query(
        'SELECT id, name, initials, role, score, history, avatar_gradient FROM contacts WHERE id = $1',
        [currentUser.id]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          contacts: result.rows
        })
      };
    }

    if (event.httpMethod === 'POST') {
      if (currentRole !== 'admin') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse - Droits administrateur requis' })
        };
      }

      const body = JSON.parse(event.body || '{}');
      const { name, initials, role } = body;

      if (!name || typeof name !== 'string') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Nom requis' })
        };
      }

      const existingUser = await client.query('SELECT id FROM contacts WHERE LOWER(name) = LOWER($1)', [name]);
      if (existingUser.rows.length > 0) {
        return {
          statusCode: 409,
          headers,
          body: JSON.stringify({ error: 'Un utilisateur avec ce nom existe deja' })
        };
      }

      const defaultPassword = await bcrypt.hash('user123', 12);
      const finalRole = ['admin', 'superviseur', 'user'].includes(role) ? role : 'user';

      const result = await client.query(
        'INSERT INTO contacts (name, initials, role, score, hashed_password) VALUES ($1, $2, $3, 1000, $4) RETURNING id, name, initials, role, score',
        [name.trim(), (initials || '').trim(), finalRole, defaultPassword]
      );

      return {
        statusCode: 201,
        headers,
        body: JSON.stringify({
          success: true,
          contact: result.rows[0],
          message: 'Contact cree'
        })
      };
    }

    if (event.httpMethod === 'PUT') {
      if (currentRole !== 'admin') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse - Droits administrateur requis' })
        };
      }

      const body = JSON.parse(event.body || '{}');
      const { id, name, initials, role, score } = body;

      if (!id || !name || typeof name !== 'string') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID et nom requis' })
        };
      }

      const nextRole = ['admin', 'superviseur', 'user'].includes(role) ? role : 'user';

      const existingContact = await client.query('SELECT id, role FROM contacts WHERE id = $1', [id]);
      if (existingContact.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Contact non trouve' })
        };
      }

      const currentTargetRole = existingContact.rows[0].role;
      if (currentTargetRole === 'admin' && nextRole !== 'admin') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Impossible de modifier le role d\'un admin' })
        };
      }

      const result = await client.query(
        'UPDATE contacts SET name = $1, initials = $2, role = $3, score = $4 WHERE id = $5 RETURNING id, name, initials, role, score',
        [name.trim(), (initials || '').trim(), nextRole, score || 0, id]
      );

      if (nextRole !== 'superviseur') {
        await client.query('DELETE FROM supervisor_assignments WHERE supervisor_id = $1', [id]);
        await client.query('DELETE FROM supervisor_profiles WHERE supervisor_id = $1', [id]);
      } else {
        await client.query(
          `
          INSERT INTO supervisor_profiles (supervisor_id, quota_remaining)
          VALUES ($1, 0)
          ON CONFLICT (supervisor_id) DO NOTHING
          `,
          [id]
        );
      }

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          contact: result.rows[0],
          message: 'Contact mis a jour'
        })
      };
    }

    if (event.httpMethod === 'DELETE') {
      if (currentRole !== 'admin') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse - Droits administrateur requis' })
        };
      }

      const { id } = JSON.parse(event.body || '{}');
      if (!id && id !== 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID requis' })
        };
      }

      const existingContact = await client.query('SELECT id FROM contacts WHERE id = $1', [id]);
      if (existingContact.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Contact non trouve' })
        };
      }

      await client.query('DELETE FROM contacts WHERE id = $1', [id]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, message: 'Contact supprime' })
      };
    }

    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  } catch (err) {
    console.error('Contacts endpoint error:', err);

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
