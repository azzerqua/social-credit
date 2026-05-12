const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookie = require('cookie');

// Configuration sécurisée
const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';
const MAX_LOGIN_ATTEMPTS = 5;
const LOCKOUT_TIME = 15 * 60 * 1000; // 15 minutes

// Store pour les tentatives de connexion (en production, utiliser Redis)
const loginAttempts = new Map();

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

    // Vérification de la longueur des entrées
    if (username.length > 50 || password.length > 100) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Entrées trop longues' 
        })
      };
    }

    // Vérification du rate limiting
    const clientIP = event.headers['x-forwarded-for'] || event.headers['x-real-ip'] || 'unknown';
    const now = Date.now();
    const attempts = loginAttempts.get(clientIP) || { count: 0, lastAttempt: 0 };

    if (attempts.count >= MAX_LOGIN_ATTEMPTS && (now - attempts.lastAttempt) < LOCKOUT_TIME) {
      return {
        statusCode: 429,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Trop de tentatives. Veuillez réessayer plus tard.' 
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

    // Rechercher l'utilisateur avec son mot de passe hashé (requête paramétrée pour éviter l'injection SQL)
    const result = await client.query(
      'SELECT id, name, initials, hashed_password, score, history, role FROM contacts WHERE LOWER(name) = LOWER($1) LIMIT 1',
      [username.trim()]
    );

    if (result.rows.length === 0) {
      await client.end();
      // Incrémenter les tentatives échouées
      attempts.count++;
      attempts.lastAttempt = now;
      loginAttempts.set(clientIP, attempts);
      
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
    
    // Vérifier si l'utilisateur a un mot de passe hashé
    if (!user.hashed_password) {
      await client.end();
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Compte non configuré. Contactez l\'administrateur.' 
        })
      };
    }
    
    // Vérifier le mot de passe avec bcrypt
    const isValid = await bcrypt.compare(password, user.hashed_password);

    if (!isValid) {
      await client.end();
      // Incrémenter les tentatives échouées
      attempts.count++;
      attempts.lastAttempt = now;
      loginAttempts.set(clientIP, attempts);
      
      return {
        statusCode: 401,
        headers,
        body: JSON.stringify({ 
          success: false, 
          message: 'Identifiants incorrects' 
        })
      };
    }

    // Réinitialiser les tentatives en cas de succès
    loginAttempts.delete(clientIP);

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

    // Retourner la réponse sans le mot de passe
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
    console.error('Auth error:', error);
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