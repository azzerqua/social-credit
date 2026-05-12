# Guide de Sécurité - Authentification

## 🔒 Améliorations de Sécurité Implémentées

### 1. **Authentification JWT Sécurisée**
- ✅ Remplacement du token simple par JWT signé
- ✅ Expiration automatique des tokens (1h par défaut)
- ✅ Signature avec clé secrète
- ✅ Validation d'issuer et audience

### 2. **Cookies HttpOnly**
- ✅ Stockage sécurisé des tokens dans des cookies HttpOnly
- ✅ Protection contre XSS (JavaScript ne peut pas accéder au token)
- ✅ Flags Secure et SameSite en production
- ✅ Expiration automatique

### 3. **Rate Limiting**
- ✅ Limitation à 5 tentatives de connexion par IP
- ✅ Blocage de 15 minutes après échecs répétés
- ✅ Réinitialisation automatique après succès

### 4. **Validation des Entrées**
- ✅ Validation stricte des types de données
- ✅ Limitation de longueur des entrées
- ✅ Protection contre l'injection SQL avec requêtes paramétrées
- ✅ Nettoyage des entrées (trim, lowercase)

### 5. **En-têtes de Sécurité**
- ✅ CORS configuré avec origines autorisées
- ✅ X-Content-Type-Options: nosniff
- ✅ X-Frame-Options: DENY
- ✅ X-XSS-Protection: 1; mode=block

### 6. **Gestion des Erreurs**
- ✅ Messages d'erreur génériques (pas de fuite d'informations)
- ✅ Logging sécurisé des erreurs
- ✅ Codes de statut HTTP appropriés

## 🚀 Configuration Requise

### Variables d'Environnement Netlify
```bash
# Obligatoire en production
JWT_SECRET=your-super-secret-jwt-key-minimum-32-characters
NETLIFY_DATABASE_URL=postgresql://user:password@host:port/database

# Optionnel
JWT_EXPIRES_IN=1h
ALLOWED_ORIGINS=https://yourdomain.com,https://www.yourdomain.com
NODE_ENV=production

# Pour les notifications push (si utilisé)
VAPID_PRIVATE_KEY=your-vapid-private-key
VAPID_PUBLIC_KEY=your-vapid-public-key
```

### Génération d'une Clé JWT Sécurisée
```bash
# Générer une clé de 64 caractères
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

## 📋 Endpoints Sécurisés

### `/auth` - Connexion
- **Method**: POST
- **Rate Limited**: ✅ (5 tentatives/15min)
- **Validation**: ✅ (username/password requis)
- **Response**: Cookie HttpOnly + données utilisateur

### `/verify-token` - Vérification
- **Method**: POST
- **Auth**: Cookie HttpOnly
- **Validation**: ✅ (JWT signature + expiration)

### `/me` - Profil Utilisateur
- **Method**: GET
- **Auth**: Cookie HttpOnly
- **Response**: Données utilisateur depuis DB

### `/logout` - Déconnexion
- **Method**: POST
- **Action**: Supprime le cookie d'authentification

### `/admin` - Actions Administrateur
- **Method**: POST
- **Auth**: Cookie HttpOnly + rôle admin
- **Actions**: updateScore, addContact, getAllUsers

### `/contacts` - Gestion des Contacts
- **Method**: GET, POST, PUT, DELETE
- **Auth**: Cookie HttpOnly
- **Validation**: ✅ (tous les paramètres)

## 🔧 Migration depuis l'Ancien Système

### Côté Frontend
```javascript
// Ancien code
const response = await fetch('/auth', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ username, password })
});
const { token } = await response.json();
localStorage.setItem('token', token);

// Nouveau code
const response = await fetch('/auth', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  credentials: 'include', // Important pour les cookies
  body: JSON.stringify({ username, password })
});
// Le token est automatiquement stocké dans un cookie HttpOnly
```

### Vérification d'Authentification
```javascript
// Ancien code
const token = localStorage.getItem('token');
const response = await fetch('/verify-token', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ token })
});

// Nouveau code
const response = await fetch('/verify-token', {
  method: 'POST',
  credentials: 'include' // Le cookie est envoyé automatiquement
});
```

## ⚠️ Points d'Attention

### 1. **Clé JWT Secrète**
- **CRITIQUE**: Changez la clé par défaut en production
- Utilisez une clé d'au moins 32 caractères
- Stockez-la dans les variables d'environnement

### 2. **Origines CORS**
- Configurez `ALLOWED_ORIGINS` avec vos domaines de production
- Évitez `*` en production

### 3. **Rate Limiting**
- Le rate limiting actuel utilise la mémoire (Map)
- En production, utilisez Redis pour la persistance

### 4. **HTTPS**
- Activez HTTPS en production
- Les cookies Secure ne fonctionnent qu'en HTTPS

### 5. **Monitoring**
- Surveillez les tentatives de connexion échouées
- Loggez les erreurs d'authentification
- Surveillez les patterns suspects

## 🧪 Tests de Sécurité

### Test de Rate Limiting
```bash
# Tester la limitation de taux
for i in {1..6}; do
  curl -X POST https://yourdomain.com/auth \
    -H "Content-Type: application/json" \
    -d '{"username":"test","password":"wrong"}'
done
```

### Test de Validation
```bash
# Tester la validation des entrées
curl -X POST https://yourdomain.com/auth \
  -H "Content-Type: application/json" \
  -d '{"username":"","password":""}'
```

### Test de CORS
```bash
# Tester CORS depuis un domaine non autorisé
curl -X POST https://yourdomain.com/auth \
  -H "Content-Type: application/json" \
  -H "Origin: https://malicious-site.com" \
  -d '{"username":"test","password":"test"}'
```

## 📚 Ressources Supplémentaires

- [OWASP Authentication Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [JWT Best Practices](https://tools.ietf.org/html/rfc8725)
- [Cookie Security](https://owasp.org/www-community/controls/SecureCookieAttribute)
- [Rate Limiting Strategies](https://cloud.google.com/architecture/rate-limiting-strategies-techniques)
