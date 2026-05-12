// Endpoint pour hasher les mots de passe des utilisateurs existants
const { Client } = require('pg');
const bcrypt = require('bcryptjs');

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
    const client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();
    
    // Récupérer tous les utilisateurs sans mot de passe hashé
    const res = await client.query('SELECT id, name FROM contacts WHERE hashed_password IS NULL');
    
    if (res.rows.length === 0) {
      await client.end();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ 
          success: true, 
          message: 'Tous les utilisateurs ont déjà un mot de passe hashé',
          processed: 0
        })
      };
    }
    
    let processed = 0;
    const results = [];
    
    for (const row of res.rows) {
      // Créer un mot de passe par défaut basé sur le nom d'utilisateur
      const defaultPassword = row.name.toLowerCase() + '123';
      
      // Hasher avec bcrypt (coût 12)
      const hash = await bcrypt.hash(defaultPassword, 12);
      
      // Mettre à jour la base de données
      await client.query('UPDATE contacts SET hashed_password = $1 WHERE id = $2', [hash, row.id]);
      
      results.push({
        id: row.id,
        name: row.name,
        defaultPassword: defaultPassword,
        hashed: true
      });
      
      processed++;
    }
    
    await client.end();
    
    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        message: `Mots de passe hashés pour ${processed} utilisateurs`,
        processed: processed,
        results: results
      })
    };
    
  } catch (error) {
    console.error('Hash passwords error:', error);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ 
        success: false, 
        message: 'Erreur lors du hachage des mots de passe',
        error: error.message
      })
    };
  }
};