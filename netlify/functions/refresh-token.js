const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

exports.handler = async (event, context) => {
  const origin = event.headers.origin || event.headers.Origin;
  const allowedOrigins = process.env.ALLOWED_ORIGINS ? process.env.ALLOWED_ORIGINS.split(',') : ['http://localhost:8888'];
  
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

  try {
    let token;
    
    // Essayer de récupérer le token depuis les cookies d'abord
    const cookies = cookie.parse(event.headers.cookie || '');
    token = cookies.auth_token;
    
    // Si pas dans les cookies, essayer depuis le body
    if (!token) {
      const body = JSON.parse(event.body || '{}');
      token = body.token;
    }

    if (!token) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Token manquant' 
        })
      };
    }

    // Vérifier le token actuel
    let payload;
    try {
      payload = jwt.verify(token, JWT_SECRET, {
        issuer: 'your-app-name',
        audience: 'your-app-users'
      });
    } catch (e) {
      // Token expiré ou invalide, on vérifie s'il peut encore être rafraîchi
      try {
        // Décoder le token sans vérifier l'expiration
        const decoded = jwt.decode(token);
        if (!decoded || !decoded.sub) {
          throw new Error('Token invalide');
        }
        payload = decoded;
      } catch (decodeError) {
        return {
          statusCode: 401,
          headers,
          body: JSON.stringify({ 
            success: false, 
            message: 'Token invalide' 
          })
        };
      }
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
        body: JSON.stringify({ 
          success: false, 
          message: 'Utilisateur non trouvé' 
        })
      };
    }

    const user = result.rows[0];

    // Générer un nouveau token
    const newTokenPayload = {
      sub: user.id,
      name: user.name,
      role: user.role || 'user',
      iat: Math.floor(Date.now() / 1000)
    };

    const newToken = jwt.sign(newTokenPayload, JWT_SECRET, { 
      expiresIn: JWT_EXPIRES_IN,
      issuer: 'your-app-name',
      audience: 'your-app-users'
    });

    // Créer un nouveau cookie HttpOnly sécurisé
    const cookieHeader = cookie.serialize('auth_token', newToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 // 30 jours
    });

    return {
      statusCode: 200,
      headers: {
        ...headers,
        'Set-Cookie': cookieHeader
      },
      body: JSON.stringify({
        success: true,
        token: newToken,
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
    console.error('Refresh token error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ 
        success: false, 
        message: 'Erreur serveur' 
      })
    };
  }
};
