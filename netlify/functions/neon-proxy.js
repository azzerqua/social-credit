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

function isOwnIdWhereClause(queryUpper, userIdStr) {
  return (
    queryUpper.includes(`WHERE ID = ${userIdStr}`) ||
    queryUpper.includes(`WHERE ID=${userIdStr}`) ||
    queryUpper.includes(`WHERE ID = '${userIdStr}'`) ||
    queryUpper.includes(`WHERE ID='${userIdStr}'`)
  );
}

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
    const user = verifyAuth(event);

    client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    const body = JSON.parse(event.body || '{}');
    const { query, params = [] } = body;

    if (!query || typeof query !== 'string') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Requete SQL requise' })
      };
    }

    let cleanQuery = query.trim();
    cleanQuery = cleanQuery.replace(/--.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();

    const sqlWords = cleanQuery.split(/\s+/).filter((word) => word.length > 0);
    const firstWord = sqlWords.length > 0 ? sqlWords[0].toUpperCase() : '';

    if (!['SELECT', 'INSERT', 'UPDATE'].includes(firstWord)) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Seules les requetes SELECT, INSERT, UPDATE sont autorisees' })
      };
    }

    const upperQuery = cleanQuery.toUpperCase();

    const userResult = await client.query('SELECT id, role FROM contacts WHERE id = $1', [user.sub]);
    if (userResult.rows.length === 0) {
      return {
        statusCode: 403,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non trouve' })
      };
    }

    const userRole = userResult.rows[0].role;
    const userIdStr = String(user.sub);

    if (upperQuery.includes('SUPERVISOR_PROFILES') || upperQuery.includes('SUPERVISOR_ASSIGNMENTS') || upperQuery.includes('SUPERVISOR_ACTIONS')) {
      if (userRole !== 'admin') {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: 'Acces refuse' })
        };
      }
    }

    if (upperQuery.includes('RECOMMENDATIONS')) {
      if (userRole !== 'admin') {
        let isAllowed = false;

        if (upperQuery.startsWith('INSERT')) {
          const insertMatch = cleanQuery.match(/VALUES\s*\(\s*(\d+)\s*,/i);
          if (insertMatch && insertMatch[1] === userIdStr) {
            isAllowed = true;
          }
        } else if (upperQuery.startsWith('SELECT') || upperQuery.startsWith('UPDATE')) {
          isAllowed = (
            upperQuery.includes(`WHERE SENDER_ID = ${userIdStr}`) ||
            upperQuery.includes(`WHERE SENDER_ID='${userIdStr}'`) ||
            upperQuery.includes(`WHERE SENDER_ID = '${userIdStr}'`) ||
            upperQuery.includes(`WHERE SENDER_ID=${userIdStr}`)
          );
        }

        if (!isAllowed) {
          return {
            statusCode: 403,
            headers,
            body: JSON.stringify({ error: 'Vous ne pouvez acceder qu a vos propres recommandations' })
          };
        }
      }
    }

    if (upperQuery.includes('CONTACTS')) {
      if (userRole !== 'admin') {
        if (upperQuery.startsWith('UPDATE') && upperQuery.includes('UPDATE CONTACTS')) {
          if (!isOwnIdWhereClause(upperQuery, userIdStr)) {
            return {
              statusCode: 403,
              headers,
              body: JSON.stringify({ error: 'Mise a jour de contacts interdite hors de votre compte' })
            };
          }
        }

        if (upperQuery.startsWith('SELECT')) {
          const ownRecordSelect = isOwnIdWhereClause(upperQuery, userIdStr);
          const shareCodeLookup = upperQuery.includes('WHERE SHARE_CODE');
          const followsSelect =
            upperQuery.includes('FROM FOLLOWS') &&
            (upperQuery.includes(`FOLLOWER_ID = ${userIdStr}`) || upperQuery.includes(`FOLLOWED_ID = ${userIdStr}`));

          if (!ownRecordSelect && !shareCodeLookup && !followsSelect) {
            return {
              statusCode: 403,
              headers,
              body: JSON.stringify({ error: 'Acces global aux contacts interdit' })
            };
          }
        }

        if (upperQuery.startsWith('INSERT') && upperQuery.includes('INTO CONTACTS')) {
          return {
            statusCode: 403,
            headers,
            body: JSON.stringify({ error: 'Creation de contacts reservee a l admin' })
          };
        }
      }
    }

    const dangerousKeywords = ['DROP', 'DELETE', 'TRUNCATE', 'ALTER', 'CREATE'];
    for (const keyword of dangerousKeywords) {
      const regex = new RegExp(`\\b${keyword}\\b`, 'i');
      if (regex.test(cleanQuery)) {
        return {
          statusCode: 403,
          headers,
          body: JSON.stringify({ error: `Requete non autorisee: mot-cle dangereux detecte (${keyword})` })
        };
      }
    }

    const result = await client.query(query, params);

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        data: result.rows,
        rowCount: result.rowCount
      })
    };
  } catch (err) {
    console.error('Neon proxy error:', err);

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
