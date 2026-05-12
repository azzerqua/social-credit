// Ce fichier est maintenant obsolète - utilisez /auth à la place
// Conservé pour compatibilité avec l'ancien code

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookie = require('cookie');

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
    return { statusCode: 405, headers, body: JSON.stringify({ error: 'Method not allowed' }) };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { username, password } = body;

    // Validation des entrées
    if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Nom d\'utilisateur et mot de passe requis' 
        })
      };
    }

    // Connexion à la base de données
    const { Client } = require('pg');
    const client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    // Rechercher l'utilisateur
    const result = await client.query(
      'SELECT id, name, initials, hashed_password, score, role FROM contacts WHERE LOWER(name) = LOWER($1) LIMIT 1',
      [username.trim()]
    );

    if (result.rows.length === 0) {
      await client.end();
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Identifiants incorrects' 
        })
      };
    }

    const user = result.rows[0];
    
    // Vérifier le mot de passe
    if (!user.hashed_password) {
      await client.end();
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Compte non configuré' 
        })
      };
    }
    
    const isValid = await bcrypt.compare(password, user.hashed_password);

    if (!isValid) {
      await client.end();
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Identifiants incorrects' 
        })
      };
    }

    await client.end();

    // Générer un JWT sécurisé
    const tokenPayload = {
      sub: user.id,
      name: user.name,
      role: user.role || 'user',
      iat: Math.floor(Date.now() / 1000)
    };

    const token = jwt.sign(tokenPayload, JWT_SECRET, { 
      expiresIn: JWT_EXPIRES_IN,
      issuer: 'your-app-name',
      audience: 'your-app-users'
    });

    // Créer un cookie HttpOnly sécurisé avec persistance de session
    const cookieHeader = cookie.serialize('auth_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 30 * 24 * 60 * 60 // 30 jours pour permettre la persistance
    });

    // Retourner la réponse
    const { hashed_password, ...userWithoutPassword } = user;

    return {
      statusCode: 200,
      headers: {
        ...headers,
        'Set-Cookie': cookieHeader
      },
      body: JSON.stringify({
        success: true,
        role: user.role || 'user',
        user: userWithoutPassword
      })
    };

  } catch (error) {
    console.error('Login error:', error);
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