const jwt = require('jsonwebtoken');
const cookie = require('cookie');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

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
    // Essayer de récupérer le token depuis le cookie d'abord
    const cookies = cookie.parse(event.headers.cookie || '');
    let token = cookies.auth_token;

    // Si pas de cookie, essayer depuis le body (pour compatibilité)
    if (!token) {
      const body = JSON.parse(event.body || '{}');
      token = body.token;
    }

    if (!token) {
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          valid: false, 
          message: 'Token manquant' 
        })
      };
    }

    // Vérifier le token JWT
    const decoded = jwt.verify(token, JWT_SECRET, {
      issuer: 'your-app-name',
      audience: 'your-app-users'
    });
    
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        valid: true,
        role: decoded.role,
        user: {
          id: decoded.sub,
          name: decoded.name,
          role: decoded.role
        }
      })
    };

  } catch (error) {
    console.error('Token verification error:', error);
    return {
      statusCode: 401,
      headers,
      body: JSON.stringify({
        valid: false,
        message: 'Token invalide ou expiré'
      })
    };
  }
};