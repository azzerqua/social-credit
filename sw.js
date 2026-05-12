const SW_VERSION = '2.8.4';
const CACHE_NAME = `social-credit-v${SW_VERSION}`;
const ASSETS = [
  '/',
  '/index.html',
  '/styles.css',
  '/script.js',
  '/release-notes.js',
  '/updtades.json',
  '/user.html',
  '/admin.html',
  '/notifications.js',
  '/icons/icon-192.png',
  '/icons/icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(ASSETS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;

  // Ne jamais mettre en cache les appels API
  if (req.url.includes('/.netlify/functions/')) {
    event.respondWith(fetch(req));
    return;
  }

  if (req.method !== 'GET') {
    event.respondWith(fetch(req));
    return;
  }

  const url = new URL(req.url);
  const isLocal = url.origin === self.location.origin;
  const isNavigation = req.mode === 'navigate';
  const isCoreAsset = isNavigation || /\.(?:html|js|css)$/.test(url.pathname);

  if (isLocal && isCoreAsset) {
    // Network-first pour éviter les versions obsolètes de l'UI
    event.respondWith(
      fetch(req)
        .then((networkResponse) => {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          return networkResponse;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Cache-first pour le reste (images, etc.)
  event.respondWith(
    caches.match(req).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((networkResponse) => {
        if (isLocal) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkResponse;
      });
    })
  );
});

// Gestion des notifications push
self.addEventListener('push', (event) => {
  console.log('Push reçu:', event);
  
  let data = {};
  if (event.data) {
    try {
      data = event.data.json();
    } catch (e) {
      data = { title: 'Nouvelle notification', body: event.data.text() };
    }
  } else {
    data = { title: 'Nouvelle notification', body: 'Vous avez reçu une nouvelle notification' };
  }

  const options = {
    body: data.body || 'Nouvelle notification',
    icon: data.icon || '/icons/icon-192.png',
    badge: data.badge || '/icons/icon-192.png',
    vibrate: [200, 100, 200],
    data: data.data || {},
    actions: data.actions || [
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
    tag: data.tag || 'social-credit-notification',
    renotify: true,
    requireInteraction: false
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'Social Credit', options)
  );
});

// Gestion des clics sur les notifications
self.addEventListener('notificationclick', (event) => {
  console.log('Notification cliquée:', event);
  
  event.notification.close();

  const action = event.action;
  const data = event.notification.data;

  if (action === 'dismiss') {
    // Ne rien faire, juste fermer
    return;
  }

  // Action par défaut ou 'view'
  const urlToOpen = data.url || '/';
  
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true })
      .then(clientList => {
        // Vérifier s'il y a déjà une fenêtre ouverte
        for (let i = 0; i < clientList.length; i++) {
          const client = clientList[i];
          if (client.url.includes(self.location.origin) && 'focus' in client) {
            client.navigate(urlToOpen);
            return client.focus();
          }
        }
        
        // Ouvrir une nouvelle fenêtre si aucune n'est disponible
        if (clients.openWindow) {
          return clients.openWindow(urlToOpen);
        }
      })
  );
});

// Gestion des erreurs de push
self.addEventListener('pushsubscriptionchange', (event) => {
  console.log('Push subscription changed:', event);
  
  event.waitUntil(
    self.registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(getPublicKey())
    }).then(newSubscription => {
      // Renvoyer la nouvelle subscription au serveur
      return fetch('/.netlify/functions/subscribe-push', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          subscription: newSubscription
        })
      });
    })
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

// Fonctions utilitaires
function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - base64String.length % 4) % 4);
  const base64 = (base64String + padding)
    .replace(/-/g, '+')
    .replace(/_/g, '/');

  const rawData = atob(base64);
  const outputArray = new Uint8Array(rawData.length);

  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function getPublicKey() {
  return 'BPuycJnFcXS8CVzZ6vwpUfxbI5EZ0O0HLtAqyza2UFAe0HxFrUBI5KRiIVz_eF8Mwt5sNE5vnmkx6sl4wjjHCJU';
}
