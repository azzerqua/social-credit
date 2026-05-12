const jwt = require('jsonwebtoken');
const cookie = require('cookie');
const { Client } = require('pg');
const webpush = require('web-push');

const JWT_SECRET = process.env.JWT_SECRET || 'MXuCEoUC9vkIW827c8PHBpSHpYYuU0dk';

// Configuration Web Push
webpush.setVapidDetails(
  process.env.VAPID_SUBJECT || 'mailto:admin@yourdomain.com',
  process.env.VAPID_PUBLIC_KEY,
  process.env.VAPID_PRIVATE_KEY
);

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
    // Vérifier l'authentification (optionnel pour certaines notifications système)
    let authPayload = null;
    try {
      authPayload = verifyAuth(event);
    } catch (e) {
      // Permettre certaines notifications sans auth (ex: notifications système)
    }

    const body = JSON.parse(event.body || '{}');
    const { userId, title, message, type = 'info', url = '/' } = body;

    if (!userId || !title || !message) {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'userId, title et message requis' })
      };
    }

    const client = new Client({
      connectionString: process.env.NETLIFY_DATABASE_URL,
      ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false
    });

    await client.connect();

    // Récupérer les subscriptions push de l'utilisateur
    const subscriptionsResult = await client.query(
      'SELECT endpoint, key_p256dh, key_auth FROM push_subscriptions WHERE user_id = $1 AND active = true',
      [userId]
    );

    if (subscriptionsResult.rows.length === 0) {
      await client.end();
      return {
        statusCode: 404,
        headers,
        body: JSON.stringify({ success: false, message: 'Aucune subscription push trouvée' })
      };
    }

    // Préparer le payload de la notification
    const notificationPayload = JSON.stringify({
      title,
      body: message,
      icon: '/icons/icon-192.png',
      badge: '/icons/icon-192.png',
      data: {
        url,
        type,
        timestamp: Date.now()
      },
      actions: [
        {
          action: 'view',
          title: 'Voir',
          icon: '/icons/icon-192.png'
        },
        {
          action: 'dismiss',
          title: 'Ignorer'
        }
      ],
      tag: `social-credit-${type}-${Date.now()}`, // Empêche les doublons
      renotify: true
    });

    // Envoyer les notifications à toutes les subscriptions actives
    const sendPromises = subscriptionsResult.rows.map(async (subscription) => {
      try {
        const pushSubscription = {
          endpoint: subscription.endpoint,
          keys: {
            p256dh: subscription.key_p256dh,
            auth: subscription.key_auth
          }
        };

        await webpush.sendNotification(pushSubscription, notificationPayload);
        return { success: true, endpoint: subscription.endpoint };
      } catch (error) {
        console.error('Erreur envoi notification:', error);
        
        // Si la subscription n'est plus valide, la désactiver
        if (error.statusCode === 410 || error.statusCode === 404) {
          await client.query(
            'UPDATE push_subscriptions SET active = false WHERE endpoint = $1',
            [subscription.endpoint]
          );
        }
        
        return { success: false, endpoint: subscription.endpoint, error: error.message };
      }
    });

    const results = await Promise.all(sendPromises);
    
    // Enregistrer la notification dans l'historique (optionnel)
    await client.query(
      'INSERT INTO notifications_history (user_id, title, message, type, sent_at) VALUES ($1, $2, $3, $4, NOW())',
      [userId, title, message, type]
    );

    await client.end();

    const successful = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    return {
      statusCode: 200,
      headers,
      body: JSON.stringify({
        success: true,
        message: `${successful} notifications envoyées avec succès, ${failed} échouées`,
        results: {
          successful,
          failed,
          details: results
        }
      })
    };

  } catch (err) {
    console.error('Erreur send-notification:', err);
    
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
