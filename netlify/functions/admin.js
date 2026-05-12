const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

const verifyAdmin = (event) => {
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

  if (payload.role !== 'admin') {
    throw { status: 403, body: 'Acces refuse - Droits administrateur requis' };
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
    const admin = verifyAdmin(event);
    const body = JSON.parse(event.body || '{}');
    const { action } = body;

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

    if (action === 'updateScore') {
      const source = body.payload || body || {};
      const { id, newScore, reason } = source;

      if (!id || typeof newScore !== 'number' || newScore < 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Parametres invalides' })
        };
      }

      const userCheck = await client.query('SELECT id FROM contacts WHERE id = $1', [id]);
      if (userCheck.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Utilisateur non trouve' })
        };
      }

      await client.query('UPDATE contacts SET score = $1 WHERE id = $2', [newScore, id]);

      await client.query(
        'INSERT INTO history (contact_id, change_by, reason, change, created_at) VALUES ($1, $2, $3, $4, NOW())',
        [id, admin.sub, reason || 'Modification par administrateur', newScore]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, message: 'Score mis a jour' })
      };
    }

    if (action === 'addContact') {
      const source = body.payload || body || {};
      const { name, initials, password, hashed_password, role, score } = source;

      if (!name || (!password && !hashed_password) || typeof name !== 'string') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Nom et mot de passe requis' })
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

      const finalHashedPassword = password
        ? await bcrypt.hash(password, 12)
        : hashed_password;

      const initialScore = Number.isFinite(Number(score)) ? Number(score) : 1000;
      const finalRole = ['admin', 'superviseur', 'user'].includes(role) ? role : 'user';

      const result = await client.query(
        'INSERT INTO contacts (name, initials, hashed_password, role, score) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, initials, role, score',
        [name.trim(), (initials || '').trim(), finalHashedPassword, finalRole, initialScore]
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          message: 'Utilisateur cree',
          contact: result.rows[0]
        })
      };
    }

    if (action === 'updatePassword') {
      const source = body.payload || body || {};
      const { id, password } = source;

      if (!id || !password || typeof password !== 'string') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID et mot de passe requis' })
        };
      }

      const existingUser = await client.query('SELECT id FROM contacts WHERE id = $1', [id]);
      if (existingUser.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Utilisateur non trouve' })
        };
      }

      const hashedPassword = await bcrypt.hash(password, 12);
      await client.query('UPDATE contacts SET hashed_password = $1 WHERE id = $2', [hashedPassword, id]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, message: 'Mot de passe mis a jour' })
      };
    }

    if (action === 'updateUserRole') {
      const source = body.payload || body || {};
      const { id, role } = source;

      if (!id || !role || typeof role !== 'string') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID et role requis' })
        };
      }

      if (!['admin', 'superviseur', 'user'].includes(role)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Role invalide (admin, superviseur ou user)' })
        };
      }

      const existingUser = await client.query('SELECT id, role FROM contacts WHERE id = $1', [id]);
      if (existingUser.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Utilisateur non trouve' })
        };
      }

      if (existingUser.rows[0].role === 'admin' && role !== 'admin') {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Impossible de modifier le role d\'un admin' })
        };
      }

      await client.query('UPDATE contacts SET role = $1 WHERE id = $2', [role, id]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ success: true, message: 'Role mis a jour' })
      };
    }

    if (action === 'updateSupervisorSettings') {
      const source = body.payload || body || {};
      const id = Number(source.id);
      const isSupervisor = Boolean(source.isSupervisor);
      const quota = Number(source.quota);
      const rawAssignedIds = Array.isArray(source.assignedContactIds) ? source.assignedContactIds : [];
      const assignedContactIds = [...new Set(rawAssignedIds.map(Number).filter(Number.isInteger))];

      if (!Number.isInteger(id)) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID invalide' })
        };
      }

      if (!Number.isInteger(quota) || quota < 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Le quota doit etre un entier positif ou nul' })
        };
      }

      await client.query('BEGIN');

      const targetUserResult = await client.query(
        'SELECT id, role FROM contacts WHERE id = $1 LIMIT 1',
        [id]
      );

      if (targetUserResult.rows.length === 0) {
        await client.query('ROLLBACK');
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Utilisateur non trouve' })
        };
      }

      const targetUser = targetUserResult.rows[0];
      if (targetUser.role === 'admin') {
        await client.query('ROLLBACK');
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'Un admin ne peut pas devenir superviseur' })
        };
      }

      if (!isSupervisor) {
        await client.query('DELETE FROM supervisor_assignments WHERE supervisor_id = $1', [id]);
        await client.query('DELETE FROM supervisor_profiles WHERE supervisor_id = $1', [id]);
        await client.query("UPDATE contacts SET role = 'user' WHERE id = $1 AND role = 'superviseur'", [id]);

        await client.query('COMMIT');
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({
            success: true,
            message: 'Configuration superviseur supprimee',
            assignedContactIds: [],
            quotaRemaining: 0
          })
        };
      }

      await client.query("UPDATE contacts SET role = 'superviseur' WHERE id = $1", [id]);

      await client.query(
        `
        INSERT INTO supervisor_profiles (supervisor_id, quota_remaining)
        VALUES ($1, $2)
        ON CONFLICT (supervisor_id)
        DO UPDATE SET quota_remaining = EXCLUDED.quota_remaining, updated_at = NOW()
        `,
        [id, quota]
      );

      const validAssignedResult = assignedContactIds.length > 0
        ? await client.query(
            `
            SELECT id
            FROM contacts
            WHERE id = ANY($1::bigint[])
              AND id <> $2
              AND role <> 'admin'
            `,
            [assignedContactIds, id]
          )
        : { rows: [] };

      const validAssignedIds = validAssignedResult.rows.map((row) => Number(row.id));

      await client.query('DELETE FROM supervisor_assignments WHERE supervisor_id = $1', [id]);

      if (validAssignedIds.length > 0) {
        await client.query(
          `
          INSERT INTO supervisor_assignments (supervisor_id, contact_id)
          SELECT $1, UNNEST($2::bigint[])
          ON CONFLICT DO NOTHING
          `,
          [id, validAssignedIds]
        );
      }

      await client.query('COMMIT');

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          message: 'Configuration superviseur mise a jour',
          assignedContactIds: validAssignedIds,
          quotaRemaining: quota
        })
      };
    }

    if (action === 'deleteContact') {
      const source = body.payload || body || {};
      const { id } = source;

      if (!id && id !== 0) {
        return {
          statusCode: 400,
          headers,
          body: JSON.stringify({ error: 'ID requis' })
        };
      }

      const existingUser = await client.query('SELECT id, name FROM contacts WHERE id = $1', [id]);
      if (existingUser.rows.length === 0) {
        return {
          statusCode: 404,
          headers,
          body: JSON.stringify({ error: 'Utilisateur non trouve' })
        };
      }

      await client.query('DELETE FROM contacts WHERE id = $1', [id]);

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          message: 'Utilisateur supprime',
          deletedUser: existingUser.rows[0]
        })
      };
    }

    if (action === 'getAllUsers') {
      const result = await client.query(
        'SELECT id, name, initials, role, score FROM contacts ORDER BY name'
      );

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          users: result.rows
        })
      };
    }

    return {
      statusCode: 400,
      headers,
      body: JSON.stringify({ error: 'Action inconnue' })
    };
  } catch (err) {
    console.error('Admin endpoint error:', err);

    if (client) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        // noop
      }
    }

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
