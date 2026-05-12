const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

// Fonction pour vérifier l'authentification
const verifyAuth = (event) => {
  const cookies = cookie.parse(event.headers.cookie || '');
  const token = cookies.auth_token;
  
  if (!token) {
    throw { status: 401, body: 'Non authentifié' };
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

exports.handler = async (event, context) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:8888'];
  
  const headers = {
    'Access-Control-Allow-Origin': allowedOrigins.includes(origin) ? origin : allowedOrigins[0],
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Allow-Methods': 'POST, DELETE, OPTIONS',
    'Access-Control-Allow-Credentials': 'true',
    'Content-Type': 'application/json',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-XSS-Protection': '1; mode=block'
  };

  if (event.httpMethod === 'OPTIONS') {
    return { statusCode: 200, headers, body: '' };
  }

  if (event.httpMethod !== 'POST' && event.httpMethod !== 'DELETE') {
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    // Vérifier l'authentification
    const user = verifyAuth(event);
    
    const body = JSON.parse(event.body || '{}');
    const { subscription } = body;

    if (!subscription || !subscription.endpoint) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Subscription requise' })
      };
    }

    const client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    if (event.httpMethod === 'POST') {
      // Enregistrer ou mettre à jour la subscription
      await client.query(`
        INSERT INTO push_subscriptions (user_id, endpoint, key_p256dh, key_auth, active)
        VALUES ($1, $2, $3, $4, true)
        ON CONFLICT (endpoint) 
        DO UPDATE SET 
          user_id = EXCLUDED.user_id,
          key_p256dh = EXCLUDED.key_p256dh,
          key_auth = EXCLUDED.key_auth,
          active = true,
          updated_at = NOW()
      `, [
        user.sub,
        subscription.endpoint,
        subscription.keys.p256dh,
        subscription.keys.auth
      ]);

      await client.end();

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          message: 'Subscription push enregistrée avec succès'
        })
      };
    }

    if (event.httpMethod === 'DELETE') {
      // Désactiver la subscription
      await client.query(
        'UPDATE push_subscriptions SET active = false WHERE user_id = $1 AND endpoint = $2',
        [user.sub, subscription.endpoint]
      );

      await client.end();

      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({
          success: true,
          message: 'Subscription push désactivée'
        })
      };
    }

  } catch (err) {
    console.error('Erreur subscribe-push:', err);
    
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
  }
};
