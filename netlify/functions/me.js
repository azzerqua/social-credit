const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

exports.handler = async (event, context) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:8888'];
  
  const headers = {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'GET') {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed' })
    };
  }

  try {
    // Récupérer le token depuis le cookie
    const cookies = cookie.parse(event.headers.cookie || '');
    const token = cookies.auth_token;

    if (!token) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ error: 'Non authentifié' })
      };
    }

    // Vérifier le token JWT
    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET, {
        issuer: 'your-app-name',
        audience: 'your-app-users'
      });
    } catch (e) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ error: 'Token invalide' })
      };
    }

    // Récupérer les informations utilisateur depuis la base de données
    const client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();
    const result = await client.query(
      'SELECT id, name, initials, role, score FROM contacts WHERE id = $1 LIMIT 1',
      [payload.sub]
    );
    await client.end();

    if (result.rows.length === 0) {
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ error: 'Utilisateur non trouvé' })
      };
    }

    const user = result.rows[0];

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        user: {
          id: user.id,
          name: user.name,
          initials: user.initials,
          role: user.role,
          score: user.score
        }
      })
    };

  } catch (error) {
    console.error('Me endpoint error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ error: 'Erreur serveur' })
    };
  }
};