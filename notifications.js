// notifications.js - Gestion des notifications push
class NotificationManager {
    constructor() {
        // Clé VAPID publique - doit correspondre à celle configurée côté serveur
        this.vapidPublicKey = 'BPuycJnFcXS8CVzZ6vwpUfxbI5EZ0O0HLtAqyza2UFAe0HxFrUBI5KRiIVz_eF8Mwt5sNE5vnmkx6sl4wjjHCJU';
        
        // Vérification du support
        const hasNotification = typeof window !== 'undefined' && 'Notification' in window;
        const hasServiceWorker = 'serviceWorker' in navigator;
        const hasPushManager = 'PushManager' in window;
        
        this.isSupported = hasNotification && hasServiceWorker && hasPushManager;
        
        console.log('NotificationManager initialisé:', {
            hasNotification,
            hasServiceWorker, 
            hasPushManager,
            isSupported: this.isSupported
        });

        // Maintient le service worker à jour pour éviter les anciennes versions en cache
        if (hasServiceWorker) {
            this.ensureServiceWorkerFresh();
        }
    }

    async ensureServiceWorkerFresh() {
        try {
            const registration = await navigator.serviceWorker.register('/sw.js', {
                updateViaCache: 'none'
            });

            // Force une vérification de mise à jour à chaque chargement
            await registration.update();

            // Si une nouvelle version attend, l'activer immédiatement
            if (registration.waiting) {
                registration.waiting.postMessage({ type: 'SKIP_WAITING' });
            }

            // Auto-reload quand le nouveau SW prend le contrôle
            let refreshing = false;
            navigator.serviceWorker.addEventListener('controllerchange', () => {
                if (refreshing) return;
                refreshing = true;
                window.location.reload();
            });
        } catch (error) {
            console.error('Erreur mise à jour service worker:', error);
        }
    }

    /**
     * Convertit une clé publique VAPID en format Uint8Array
     */
    urlBase64ToUint8Array(base64String) {
        const padding = '='.repeat((4 - base64String.length % 4) % 4);
        const base64 = (base64String + padding)
            .replace(/-/g, '+')
            .replace(/_/g, '/');

        const rawData = window.atob(base64);
        const outputArray = new Uint8Array(rawData.length);

        for (let i = 0; i < rawData.length; ++i) {
            outputArray[i] = rawData.charCodeAt(i);
        }
        return outputArray;
    }

    /**
     * Demande la permission pour les notifications
     */
    async requestPermission() {
        console.log('requestPermission() appelée');
        
        if (!this.isSupported) {
            throw new Error('Les notifications push ne sont pas supportées par ce navigateur');
        }

        console.log('Demande de permission Notification.requestPermission()');
        const permission = await Notification.requestPermission();
        console.log('Permission reçue:', permission);
        
        if (permission !== 'granted') {
            throw new Error('Permission refusée pour les notifications');
        }

        return permission;
    }

    /**
     * Vérifie si l'utilisateur a déjà donné la permission
     */
    isPermissionGranted() {
        return Notification.permission === 'granted';
    }

    /**
     * Enregistre une subscription push
     */
    async subscribe() {
        if (!this.isSupported) {
            throw new Error('Les notifications push ne sont pas supportées');
        }

        // D'abord, s'assurer que le service worker est enregistré
        try {
            console.log('Enregistrement du service worker...');
            await navigator.serviceWorker.register('/sw.js');
            console.log('Service worker enregistré');
        } catch (swError) {
            console.log('Service worker déjà enregistré ou erreur:', swError);
        }

        // Attendre que le service worker soit prêt avec un timeout
        let registration;
        try {
            console.log('Attente que le service worker soit prêt...');
            const readyPromise = navigator.serviceWorker.ready;
            const timeoutPromise = new Promise((_, reject) => 
                setTimeout(() => reject(new Error('Timeout service worker')), 10000)
            );
            registration = await Promise.race([readyPromise, timeoutPromise]);
            console.log('Service worker prêt:', registration);
        } catch (error) {
            throw new Error('Service Worker non disponible: ' + error.message);
        }

        // Demander la permission si nécessaire
        if (Notification.permission === 'default') {
            console.log('Demande de permission dans subscribe...');
            await this.requestPermission();
        }

        if (Notification.permission !== 'granted') {
            throw new Error('Permission refusée pour les notifications');
        }

        try {
            // Créer la subscription
            const subscription = await registration.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: this.urlBase64ToUint8Array(this.vapidPublicKey)
            });

            // Envoyer la subscription au serveur
            const response = await fetch('/.netlify/functions/subscribe-push', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    subscription: subscription
                })
            });

            if (!response.ok) {
                throw new Error('Erreur lors de l\'enregistrement de la subscription');
            }

            const result = await response.json();
            console.log('Subscription enregistrée:', result);
            
            return subscription;
        } catch (error) {
            console.error('Erreur lors de la souscription:', error);
            throw error;
        }
    }

    /**
     * Désactive les notifications push
     */
    async unsubscribe() {
        if (!this.isSupported) {
            return false;
        }

        try {
            const registration = await navigator.serviceWorker.ready;
            const subscription = await registration.pushManager.getSubscription();

            if (subscription) {
                // Notifier le serveur
                await fetch('/.netlify/functions/subscribe-push', {
                    method: 'DELETE',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    credentials: 'include',
                    body: JSON.stringify({
                        subscription: subscription
                    })
                });

                // Désactiver côté client
                await subscription.unsubscribe();
                console.log('Notifications désactivées');
                return true;
            }
        } catch (error) {
            console.error('Erreur lors de la désinscription:', error);
        }

        return false;
    }

    /**
     * Vérifie l'état actuel des notifications
     */
    async getStatus() {
        console.log('getStatus() appelée');
        
        if (!this.isSupported) {
            console.log('Notifications non supportées');
            return {
                supported: false,
                permission: 'denied',
                subscribed: false
            };
        }

        let subscribed = false;
        let permission = 'default';
        
        try {
            // Vérifier la permission
            if (typeof Notification !== 'undefined') {
                permission = Notification.permission;
                console.log('Permission detectée:', permission);
            } else {
                console.log('Notification non disponible');
            }
            
            // Vérifier la subscription avec un timeout pour éviter les blocages
            try {
                if ('serviceWorker' in navigator && 'PushManager' in window) {
                    console.log('Vérification service worker...');
                    
                    // Ajouter un timeout pour éviter les blocages
                    const readyPromise = navigator.serviceWorker.ready;
                    const timeoutPromise = new Promise((_, reject) => 
                        setTimeout(() => reject(new Error('Timeout service worker')), 5000)
                    );
                    
                    const registration = await Promise.race([readyPromise, timeoutPromise]);
                    console.log('Service worker ready:', registration);
                    
                    if (registration && registration.pushManager) {
                        console.log('PushManager disponible, vérification subscription...');
                        const subscription = await registration.pushManager.getSubscription();
                        subscribed = !!subscription;
                        console.log('Subscription active:', subscribed, subscription);
                    } else {
                        console.log('PushManager non disponible');
                    }
                } else {
                    console.log('ServiceWorker ou PushManager non disponible');
                }
            } catch (swError) {
                console.error('Erreur service worker ou timeout:', swError);
                // En cas d'erreur, on assume que pas de subscription
                subscribed = false;
            }
            
        } catch (error) {
            console.error('Erreur générale dans getStatus:', error);
        }

        const status = {
            supported: true,
            permission: permission,
            subscribed: subscribed
        };
        
        console.log('Status final retourné:', status);
        return status;
    }

    /**
     * Initialise les notifications pour l'utilisateur
     */
    async initialize() {
        if (!this.isSupported) {
            console.log('Notifications push non supportées');
            return false;
        }

        try {
            const status = await this.getStatus();
            
            if (status.permission === 'granted' && !status.subscribed) {
                await this.subscribe();
                return true;
            }
            
            return status.subscribed;
        } catch (error) {
            console.error('Erreur initialisation notifications:', error);
            return false;
        }
    }
}

// Fonction utilitaire pour envoyer une notification depuis le serveur
async function sendNotification(userId, title, message, type = 'info', url = '/') {
    try {
        const response = await fetch('/.netlify/functions/send-notification', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                userId,
                title,
                message,
                type,
                url
            })
        });

        if (!response.ok) {
            throw new Error('Erreur envoi notification');
        }

        const result = await response.json();
        console.log('Notification envoyée:', result);
        return result;
    } catch (error) {
        console.error('Erreur envoi notification:', error);
        throw error;
    }
}

// Instance globale du gestionnaire de notifications
console.log('Création de l\'instance globale NotificationManager...');
window.notificationManager = new NotificationManager();
console.log('window.notificationManager créé:', window.notificationManager);

// Export pour utilisation en module
if (typeof module !== 'undefined' && module.exports) {
    module.exports = { NotificationManager, sendNotification };
}
