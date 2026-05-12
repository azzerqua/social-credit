# Configuration des Notifications Push VAPID

## Étapes pour configurer les notifications push

### 1. Générer les clés VAPID

```bash
# Installer web-push si pas déjà fait
npm install web-push

# Générer les clés VAPID
npx web-push generate-vapid-keys
```

Cela générera une paire de clés comme :
- Public Key: `BKf2wLp1QJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQJQ`
- Private Key: `[CLÉ_PRIVÉE_À_GARDER_SECRÈTE]`

### 2. Configurer les variables d'environnement Netlify

Dans votre dashboard Netlify, ajoutez ces variables d'environnement :

```
VAPID_PUBLIC_KEY=VOTRE_CLÉ_PUBLIQUE
VAPID_PRIVATE_KEY=VOTRE_CLÉ_PRIVÉE
VAPID_SUBJECT=mailto:admin@votredomaine.com
```

### 3. Mettre à jour le code

1. Remplacer la clé publique dans `notifications.js` (ligne 5)
2. Remplacer la clé publique dans `sw.js` (ligne 144)

### 4. Test

Une fois configuré, les utilisateurs pourront :
- Activer/désactiver les notifications via l'interface
- Recevoir des notifications lors des changements de crédits sociaux
- Recevoir des notifications lors des réponses aux recommandations

## Sécurité

- Ne jamais exposer la clé privée VAPID côté client
- La clé privée doit rester dans les variables d'environnement serveur uniquement
