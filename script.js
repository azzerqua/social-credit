const DEBUG_MODE = false; // Mettre à false en production

function debugLog(...messages) {
  if (DEBUG_MODE) {
    console.log('[DEBUG]', new Date().toISOString(), ...messages);
  }
}
function sanitizeHTML(str) {
    const div = document.createElement('div');
    div.textContent = str;
    return div.innerHTML;
}



async function refreshAuth() {
    try {
        const response = await fetch('/.netlify/functions/refresh-token', {
            method: 'POST',
            credentials: 'include', // Important pour envoyer les cookies
            headers: { 'Content-Type': 'application/json' }
        });

        const result = await response.json();
        
        if (result.success) {
            // Mettre à jour les données utilisateur si disponibles
            if (result.user) {
                localStorage.setItem('currentUser', JSON.stringify(result.user));
            }
            return true;
        }
    } catch (error) {
        console.error('Token refresh failed:', error);
    }
    
    return false;
}


// Configuration
const CONFIG = {
    minScore: 500,
    maxScore: 1500,
    defaultPassword: 'user123'
};

// State management
const state = {
    contacts: [],
    predefinedActions: [],
    bonusMalus: [],
    userBonusModes: {},
    currentContactId: null,
    currentBonusRuleId: null,
    currentBonusModeRuleId: null,
    currentActionId: null,
    currentActionType: null,
    currentSort: 'name',
    isAdmin: localStorage.getItem('isAdmin') === 'true'
};

function normalizeScopeUsers(value) {
    if (Array.isArray(value)) {
        return [...new Set(value.map(item => String(item)).filter(Boolean))];
    }
    if (typeof value === 'string' && value.trim()) {
        try {
            const parsed = JSON.parse(value);
            return normalizeScopeUsers(parsed);
        } catch (error) {
            return value
                .split(',')
                .map(item => item.trim())
                .filter(Boolean);
        }
    }
    return [];
}

function normalizeBonusRule(rule) {
    return {
        ...rule,
        scope_mode: rule?.scope_mode || 'all',
        scope_users: normalizeScopeUsers(rule?.scope_users)
    };
}

function getScopeLabel(rule) {
    if (rule.scope_mode === 'whitelist') return 'Whitelist';
    if (rule.scope_mode === 'blacklist') return 'Blacklist';
    return 'Tout le monde';
}

function isRuleInScope(rule, userId) {
    const normalizedUserId = String(userId);
    const scopeUsers = normalizeScopeUsers(rule.scope_users);

    if (rule.scope_mode === 'whitelist') {
        return scopeUsers.includes(normalizedUserId);
    }

    if (rule.scope_mode === 'blacklist') {
        return !scopeUsers.includes(normalizedUserId);
    }

    return true;
}

function getRuleModeForUser(ruleId, userModes = {}) {
    return userModes[String(ruleId)] || 'normal';
}

function computeBonusBuckets(score, userId, rules, userModes = {}) {
    const eligibleRules = (Array.isArray(rules) ? rules : [])
        .map(normalizeBonusRule)
        .filter(rule => isRuleInScope(rule, userId));

    const applied = [];
    const upcoming = [];

    eligibleRules.forEach(rule => {
        const mode = getRuleModeForUser(rule.id, userModes);
        const isAppliedByScore =
            (rule.type === 'bonus' && score >= Number(rule.threshold)) ||
            (rule.type === 'malus' && score <= Number(rule.threshold));

        const enrichedRule = {
            ...rule,
            user_mode: mode === 'a_atteindre' && isAppliedByScore ? 'atteint' : mode
        };

        if (mode === 'atteint') {
            applied.push(enrichedRule);
            return;
        }

        if (mode === 'a_atteindre') {
            if (isAppliedByScore) {
                applied.push(enrichedRule);
            } else {
                upcoming.push(enrichedRule);
            }
            return;
        }

        if (isAppliedByScore) {
            applied.push(enrichedRule);
        }
    });

    const appliedSort = score >= 1000
        ? (a, b) => Number(b.threshold) - Number(a.threshold)
        : (a, b) => Number(a.threshold) - Number(b.threshold);

    const upcomingSort = score >= 1000
        ? (a, b) => Number(a.threshold) - Number(b.threshold)
        : (a, b) => Number(b.threshold) - Number(a.threshold);

    applied.sort(appliedSort);
    upcoming.sort(upcomingSort);

    return { applied, upcoming };
}

async function callBonusMalusApi(action, payload = {}, retryCount = 0) {
    const response = await fetch('/.netlify/functions/bonus-malus', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ action, payload })
    });

    if (response.status === 401 && retryCount === 0) {
        const refreshSuccess = await refreshAuth();
        if (refreshSuccess) {
            return callBonusMalusApi(action, payload, 1);
        }
        localStorage.removeItem('currentUser');
        window.location.href = 'index.html';
        return null;
    }

    if (response.status === 401) {
        localStorage.removeItem('currentUser');
        window.location.href = 'index.html';
        return null;
    }

    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error || 'Erreur bonus/malus');
    }

    return result;
}

function populateBonusScopeUsers(selectedIds = []) {
    const select = document.getElementById('bonus-scope-users');
    if (!select) return;

    const selectedSet = new Set(selectedIds.map(item => String(item)));
    select.innerHTML = '';

    state.contacts.forEach(contact => {
        const option = document.createElement('option');
        option.value = String(contact.id);
        option.textContent = `${contact.name} (${contact.score})`;
        option.selected = selectedSet.has(String(contact.id));
        select.appendChild(option);
    });
}

function updateBonusScopeUsersVisibility() {
    const modeEl = document.getElementById('bonus-scope-mode');
    const groupEl = document.getElementById('bonus-scope-users-group');
    const selectEl = document.getElementById('bonus-scope-users');
    if (!modeEl || !groupEl || !selectEl) return;

    const shouldShow = modeEl.value !== 'all';
    groupEl.style.display = shouldShow ? 'block' : 'none';
    selectEl.disabled = !shouldShow;
}

// Initialisation
document.addEventListener('DOMContentLoaded', async () => {
    await initApp();
    setupEventListeners();
});

async function initApp() {
    try {
        await loadFromNeon();
    } catch (error) {
        console.error("Fallback to localStorage:", error);
        loadFromLocalStorage();
    }
    await renderAll();
}


// Data synchronization
async function saveData() {
    // Save to localStorage
    localStorage.setItem('socialCreditContacts', JSON.stringify(state.contacts));
    localStorage.setItem('socialCreditActions', JSON.stringify(state.predefinedActions));
    localStorage.setItem('socialCreditBonusMalus', JSON.stringify(state.bonusMalus));
    
    // Sync to Neon
    try {
        await syncToNeon();
    } catch (error) {
        console.error("Sync to Neon failed:", error);
    }
}

async function syncToNeon() {
  console.log('Starting Neon sync...');

  try {
    // Test de connexion à la base Neon
    await testNeonConnection();

    // Sync contacts par batch de 5
    for (let i = 0; i < state.contacts.length; i += 5) {
      const batch = state.contacts.slice(i, i + 5);
      await Promise.all(batch.map(contact =>
        queryNeon(
          `INSERT INTO contacts (id, name, initials, score, history)
           VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (id) DO UPDATE SET
             name = EXCLUDED.name,
             initials = EXCLUDED.initials,
             score = EXCLUDED.score,
             history = EXCLUDED.history`,
          [
            contact.id,
            contact.name,
            contact.initials,
            contact.score,
            JSON.stringify(contact.history || [])
          ]
        ).catch(e => console.error('Contact sync failed:', contact.id, e))
      ));
      console.log(`✅ Synced contacts ${i}–${i + batch.length - 1}`);
    }

    // Sync predefined actions
    for (let i = 0; i < state.predefinedActions.length; i++) {
      const action = state.predefinedActions[i];
      await queryNeon(
        `INSERT INTO predefined_actions (id, title, points, icon)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           points = EXCLUDED.points,
           icon = EXCLUDED.icon`,
        [action.id, action.title, action.points, action.icon]
      ).catch(e => console.error('Action sync failed:', action.id, e));
    }
    console.log('✅ Actions synced to Neon');

    // Sync bonus/malus
    for (let i = 0; i < state.bonusMalus.length; i++) {
      const item = state.bonusMalus[i];
      await queryNeon(
        `INSERT INTO bonus_malus (id, type, threshold, title, description, icon)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET
           type = EXCLUDED.type,
           threshold = EXCLUDED.threshold,
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           icon = EXCLUDED.icon`,
        [item.id, item.type, item.threshold, item.title, item.description, item.icon]
      ).catch(e => console.error('Bonus/malus sync failed:', item.id, e));
    }
    console.log('✅ Bonus/malus synced to Neon');

    console.log('🚀 Neon sync completed');
    return true;
  } catch (error) {
    console.error('❌ Sync failed:', error);
    return false;
  }
}


async function testNeonConnection() {
  try {
    const res = await queryNeon('SELECT NOW() as current_time');
    if (!res || res.length === 0) {
      throw new Error('Empty response from Neon');
    }
    console.log('Neon connection OK:', res[0].current_time);
    return true;
  } catch (error) {
    console.error('Neon connection test failed:', error);
    throw new Error('Cannot connect to Neon database');
  }
}

function safeParseHistory(h) {
    if (Array.isArray(h)) return h;
    if (typeof h === 'string' && h.trim() !== '') {
        try {
            return JSON.parse(h);
        } catch {
            return [];
        }
    }
    return [];
}

function parseIdArray(value) {
    if (Array.isArray(value)) {
        return normalizeAssignedIds(value);
    }
    if (typeof value === 'string' && value.startsWith('{') && value.endsWith('}')) {
        const items = value.slice(1, -1).split(',').filter(Boolean);
        return normalizeAssignedIds(items);
    }
    return [];
}


async function loadFromNeon() {
  console.log('Loading data from Neon...');
  
  try {
    // Charger les contacts via l'API contacts
    const contactsResponse = await fetch('/.netlify/functions/contacts', {
      method: 'GET',
      credentials: 'include'
    });
    
    console.log('Contacts response status:', contactsResponse.status);
    
    if (contactsResponse.ok) {
      const contactsData = await contactsResponse.json();
      console.log('Contacts data received:', contactsData);
      
      state.contacts = Array.isArray(contactsData.contacts) 
        ? contactsData.contacts.map(row => ({
            ...row,
            history: safeParseHistory(row.history),
            supervisor_assigned_contact_ids: parseIdArray(row.supervisor_assigned_contact_ids),
            supervisor_quota_remaining: Number(row.supervisor_quota_remaining || 0)
          }))
        : [];
        
      console.log('Contacts loaded:', state.contacts.length);
    } else {
      const errorText = await contactsResponse.text();
      console.error('Failed to load contacts:', contactsResponse.status, errorText);
      throw new Error('Failed to load contacts');
    }
  } catch (error) {
    console.error('Error loading contacts:', error);
    // Si les contacts ne peuvent pas être chargés, utiliser localStorage
    loadFromLocalStorage();
    return;
  }

  // Charger les actions et bonus séparément pour éviter que les erreurs bloquent le chargement des contacts
  try {
    const [actionsRows, bonusResult] = await Promise.all([
      queryNeon('SELECT * FROM predefined_actions'),
      callBonusMalusApi('listRules')
    ]);

    state.predefinedActions = Array.isArray(actionsRows) ? actionsRows : [];
    state.bonusMalus = Array.isArray(bonusResult?.rules) ? bonusResult.rules.map(normalizeBonusRule) : [];
    
    console.log('Actions and bonus/malus loaded successfully');
  } catch (error) {
    console.error('Error loading actions/bonus:', error);
    // Même si les actions/bonus échouent, on peut continuer avec les contacts
    state.predefinedActions = [];
    state.bonusMalus = [];
  }
  
  console.log('Data loading from Neon completed');
}






function loadFromLocalStorage() {
    state.contacts = JSON.parse(localStorage.getItem('socialCreditContacts')) || [];
    state.predefinedActions = JSON.parse(localStorage.getItem('socialCreditActions')) || [];
    state.bonusMalus = (JSON.parse(localStorage.getItem('socialCreditBonusMalus')) || []).map(normalizeBonusRule);
}

// Remplacer queryNeon existante
async function queryNeon(sql, params = [], retryCount = 0) {
    try {
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json'
            },
            credentials: 'include', // Important pour envoyer les cookies
            body: JSON.stringify({ 
                query: sql,
                params: params.map(p => p === undefined ? null : p)
            })
        });

        if (response.status === 401 && retryCount === 0) {
            // Token invalide ou expiré, essayer de rafraîchir la session une seule fois
            const refreshSuccess = await refreshAuth();
            if (!refreshSuccess) {
                localStorage.removeItem('currentUser');
                window.location.href = 'index.html';
                return;
            }
            // Si le refresh a réussi, relancer la requête avec un retry
            return queryNeon(sql, params, 1);
        }

        if (response.status === 401) {
            // Deuxième tentative échouée, rediriger vers la page de connexion
            localStorage.removeItem('currentUser');
            window.location.href = 'index.html';
            return;
        }

        if (!response.ok) {
            const errorData = await response.json();
            throw new Error(errorData.error || `HTTP error: ${response.status}`);
        }

        const data = await response.json();
        return data.data;

    } catch (error) {
        console.error('Query failed:', error);
        throw error;
    }
}



// Contact management
async function addContact(name, initials, score = 1000, password = null) {
    if (!name || !initials) return;

    const exists = state.contacts.some(c => 
        c.name.toLowerCase() === name.toLowerCase()
    );
    if (exists) {
        alert('Ce contact existe déjà !');
        return;
    }

    try {
        // Utiliser l'endpoint admin pour créer un utilisateur avec mot de passe
        const response = await fetch('/.netlify/functions/admin', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                action: 'addContact',
                name,
                initials: initials.toUpperCase(),
                password: password || CONFIG.defaultPassword,
                role: 'user',
                score: Math.max(CONFIG.minScore, Math.min(CONFIG.maxScore, score))
            })
        });

        const result = await response.json();
        
        if (response.ok) {
            // Le contact a été créé avec succès
            const newContact = {
                id: result.contact.id,
                name: result.contact.name,
                initials: result.contact.initials,
                score: result.contact.score,
                role: result.contact.role || 'user',
                history: [],
                supervisor_assigned_contact_ids: [],
                supervisor_quota_remaining: 0
            };

            state.contacts.push(newContact);
            await saveData();
            sortContacts();
            renderContacts();
        } else {
            alert(result.error || 'Erreur lors de la création');
        }
    } catch (error) {
        console.error('Add contact error:', error);
        alert('Erreur de connexion');
    }
}


function normalizeAssignedIds(value) {
    if (!Array.isArray(value)) return [];
    return [...new Set(value.map(v => Number(v)).filter(Number.isInteger))];
}

function populateSupervisorAssignments(contact, selectedIds = []) {
    const assignmentSelect = document.getElementById('edit-contact-supervisor-list');
    if (!assignmentSelect) return;

    const currentId = Number(contact?.id);
    const effectiveSelectedIds = normalizeAssignedIds(selectedIds);

    assignmentSelect.innerHTML = '';

    const assignableContacts = state.contacts
        .filter(candidate =>
            Number(candidate.id) !== currentId &&
            candidate.role !== 'admin'
        )
        .sort((a, b) => a.name.localeCompare(b.name));

    assignableContacts.forEach(candidate => {
        const option = document.createElement('option');
        option.value = String(candidate.id);
        option.textContent = `${candidate.name} (${candidate.initials || '--'})`;
        option.selected = effectiveSelectedIds.includes(Number(candidate.id));
        assignmentSelect.appendChild(option);
    });
}

function toggleSupervisorFields() {
    const checkbox = document.getElementById('edit-contact-is-supervisor');
    const fields = document.getElementById('edit-supervisor-fields');
    if (!checkbox || !fields) return;

    fields.style.display = checkbox.checked ? 'block' : 'none';
}

async function updateContact(id, name, initials, password = null, supervisorSettings = null) {
    const contact = state.contacts.find(c => c.id === id);
    if (!contact) return;
    
    try {
        const isSupervisor = Boolean(supervisorSettings?.isSupervisor) && contact.role !== 'admin';
        const requestedRole = contact.role === 'admin' ? 'admin' : (isSupervisor ? 'superviseur' : 'user');

        // Mettre à jour les informations de base
        const response = await fetch('/.netlify/functions/contacts', {
            method: 'PUT',
            headers: { 
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                id,
                name,
                initials: initials.toUpperCase(),
                role: requestedRole,
                score: contact.score || 1000
            })
        });

        if (!response.ok) {
            throw new Error('Erreur lors de la mise à jour');
        }

        if (contact.role !== 'admin') {
            const assignedContactIds = normalizeAssignedIds(supervisorSettings?.assignedContactIds || []);
            const quota = Math.max(0, parseInt(supervisorSettings?.quota, 10) || 0);

            const supervisorResponse = await fetch('/.netlify/functions/admin', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    action: 'updateSupervisorSettings',
                    payload: {
                        id,
                        isSupervisor,
                        quota,
                        assignedContactIds
                    }
                })
            });

            if (!supervisorResponse.ok) {
                const supervisorError = await supervisorResponse.json().catch(() => ({}));
                throw new Error(supervisorError.error || 'Erreur de configuration superviseur');
            }
        }

        // Mettre à jour le mot de passe si fourni
        if (password && password.trim() !== '') {
            const passwordResponse = await fetch('/.netlify/functions/admin', {
                method: 'POST',
                headers: { 
                    'Content-Type': 'application/json'
                },
                credentials: 'include',
                body: JSON.stringify({
                    action: 'updatePassword',
                    id: id,
                    password: password
                })
            });

            if (!passwordResponse.ok) {
                console.error('Erreur lors de la mise à jour du mot de passe');
            }
        }

        // Mettre à jour les données locales
        contact.name = name;
        contact.initials = initials.toUpperCase();
        contact.role = requestedRole;
        
        await loadFromNeon();
        sortContacts();
        renderContacts();
        
        if (document.getElementById('contact-detail-page').classList.contains('active')) {
            showContactDetail(id);
        }
    } catch (error) {
        console.error('Update contact error:', error);
        alert(error.message || 'Erreur lors de la mise à jour du contact');
    }
}
async function deleteContact(id) {
    // Vérifier que l'ID est valide
    if (!id || id === null || id === undefined) {
        console.error('ID invalide pour la suppression:', id);
        alert('ID de contact invalide');
        return;
    }

    try {
        console.log('Suppression du contact avec ID:', id, 'type:', typeof id);
        
        const response = await fetch('/.netlify/functions/admin', {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json'
            },
            credentials: 'include',
            body: JSON.stringify({
                action: 'deleteContact',
                id: String(id) // S'assurer que l'ID est une string
            })
        });

        const result = await response.json();

        if (response.ok) {
            state.contacts = state.contacts.filter(c => c.id !== id);
            await saveData();
            sortContacts();
            renderContacts();
        } else {
            alert(result.error || 'Erreur lors de la suppression');
        }
    } catch (error) {
        console.error('Delete contact error:', error);
        alert('Erreur de connexion');
    }
}

function sortContacts() {
    switch(state.currentSort) {
        case 'name':
            state.contacts.sort((a, b) => a.name.localeCompare(b.name));
            break;
        case 'score':
            state.contacts.sort((a, b) => b.score - a.score);
            break;
        case 'date':
            state.contacts.sort((a, b) => a.id - b.id);
            break;
    }
}

// Actions and Bonus management
async function addPredefinedAction(title, points, icon) {
    if (!title) return;

    const id = state.currentActionId;
    const pts = Number(points);
    const query = id
        ? `
            UPDATE predefined_actions
            SET title = $1, points = $2, icon = $3
            WHERE id = $4
            RETURNING *
        `
        : `
            INSERT INTO predefined_actions (title, points, icon)
            VALUES ($1, $2, $3)
            RETURNING *
        `;
    const params = id ? [title, pts, icon, id] : [title, pts, icon];

    try {
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query, params })
        });

        if (response.ok) {
            await loadFromNeon();
            renderActions();
        } else {
            alert('Erreur lors de l\'enregistrement de l\'action');
        }
    } catch (error) {
        console.error('Erreur lors de l\'enregistrement de l\'action:', error);
        alert('Erreur de connexion');
    }
}

function openActionEditor(action) {
    const modal = document.getElementById('add-action-modal');
    const titleInput = document.getElementById('action-title');
    if (!modal || !titleInput) return;

    state.currentActionId = action ? Number(action.id) : null;
    const titleEl = document.getElementById('action-modal-title');
    if (titleEl) {
        titleEl.textContent = action ? 'Modifier une action' : 'Ajouter une action';
    }
    titleInput.value = action?.title || '';
    document.getElementById('action-points').value =
        action != null && action.points !== undefined && action.points !== null
            ? String(action.points)
            : '50';
    document.getElementById('action-icon').value = action?.icon || 'fas fa-heart';
    modal.classList.add('active');
}

async function addBonusMalus(type, threshold, title, description, icon) {
    if (!title || !description) return;

    try {
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: `
                    INSERT INTO bonus_malus (type, threshold, title, description, icon)
                    VALUES ($1, $2, $3, $4, $5)
                    RETURNING *
                `,
                params: [type, Math.max(CONFIG.minScore, Math.min(CONFIG.maxScore, threshold)), title, description, icon]
            })
        });

        if (response.ok) {
            // Recharger les données
            await loadFromNeon();
            renderBonusMalus();
        } else {
            alert('Erreur lors de l\'ajout du bonus/malus');
        }
    } catch (error) {
        console.error('Erreur lors de l\'ajout du bonus/malus:', error);
        alert('Erreur de connexion');
    }
}

async function updateScore(id, change, reason) {

    try {
        // Récupérer les données actuelles du contact
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({
                query: 'SELECT * FROM contacts WHERE id = $1',
                params: [String(id)]
            })
        });

        if (!response.ok) {
            alert('Erreur de connexion');
            return;
        }

        const result = await response.json();
        
        // Vérifier plusieurs formats de réponse possibles
        let contactData = null;
        if (result.data && Array.isArray(result.data) && result.data.length > 0) {
            contactData = result.data[0];
        } else if (result.rows && Array.isArray(result.rows) && result.rows.length > 0) {
            contactData = result.rows[0];
        } else {
            alert('Contact non trouvé');
            return;
        }

        const contact = contactData;
        const currentScore = contact.score;
        const newScore = Math.max(CONFIG.minScore, Math.min(CONFIG.maxScore, currentScore + Number(change)));
        
        // Créer l'entrée d'historique
        const historyEntry = {
            date: new Date().toISOString(),
            change: Number(change),
            reason: reason,
            type: 'admin_action'
        };
        
        const currentHistory = safeParseHistory(contact.history);
        const updatedHistory = [historyEntry, ...currentHistory];
        
        // Mettre à jour le contact dans la base de données
        const updateResponse = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: `
                    UPDATE contacts 
                    SET score = $1, 
                        history = $2::jsonb
                    WHERE id = $3
                `,
                params: [newScore, JSON.stringify(updatedHistory), id]
            })
        });

        if (updateResponse.ok) {
            // Mettre à jour l'état local
            const localContact = state.contacts.find(c => c.id === id);
            if (localContact) {
                localContact.score = newScore;
                localContact.history = updatedHistory;
            }
            
            // Envoyer une notification push à l'utilisateur concerné
            try {
                if (typeof sendNotification === 'function') {
                    const notificationTitle = change > 0 ? 'Crédits ajoutés' : 'Crédits retirés';
                    const notificationMessage = change > 0 
                        ? `+${change} points pour: ${reason}` 
                        : `${change} points pour: ${reason}`;
                    
                    await sendNotification(
                        id, 
                        notificationTitle, 
                        notificationMessage, 
                        change > 0 ? 'success' : 'warning',
                        '/user.html'
                    );
                }
            } catch (notifError) {
                console.error('Erreur envoi notification:', notifError);
            }
            
            // Rafraîchir l'affichage
            sortContacts();
            renderContacts();
            
            // Recharger seulement le contact détaillé depuis la base de données pour être sûr
            await showContactDetail(id);
            
            // Visual feedback
            const scoreChange = document.getElementById('score-change');
            if (scoreChange) {
                scoreChange.textContent = (change > 0 ? '+' : '') + change;
                scoreChange.className = `score-change ${change > 0 ? 'positive' : 'negative'}`;
                
                setTimeout(() => {
                    scoreChange.className = 'score-change';
                }, 2000);
            }
        } else {
            alert('Erreur lors de la mise à jour du score');
        }
    } catch (error) {
        console.error('Erreur lors de la mise à jour du score:', error);
        alert('Erreur de connexion');
    }
}

// Rendering functions
async function renderAll() {
  if (document.getElementById('contact-list')) {
    renderContacts();
    await renderBonusMalus();
    await renderActions();
  }
}


function renderContacts() {
    const contactList = document.getElementById('contact-list');
    if (!contactList) return;
    
    if (state.contacts.length === 0) {
        contactList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-user-friends"></i>
                <h3>Aucun contact</h3>
                <p>Ajoutez des contacts pour commencer</p>
            </div>
        `;
        return;
    }
    
    contactList.innerHTML = '';
    
    state.contacts.forEach(contact => {
    const scoreClass = 
        contact.score > 1000 ? 'score-positive' :
        contact.score < 900 ? 'score-negative' : 'score-neutral';
    
    const contactCard = document.createElement('div');
    contactCard.className = 'contact-card';
    const roleLabel = contact.role === 'admin'
        ? '<span class="role-badge">admin</span>'
        : (contact.role === 'superviseur' ? '<span class="role-badge">superviseur</span>' : '');
    contactCard.innerHTML = `
        <div class="contact-avatar" id="avatar-${contact.id}">${contact.initials}</div>
        <div class="contact-info">
            <div class="contact-name">${contact.name} ${roleLabel}</div>
            <div class="contact-score">
                <span class="score-value ${scoreClass}">${contact.score}</span>
                <span>points</span>
            </div>
        </div>
        <i class="fas fa-chevron-right"></i>
    `;
    
    // Appliquer le gradient
    const avatarEl = contactCard.querySelector(`#avatar-${contact.id}`);
    if (contact.avatar_gradient) {
        const [color1, color2] = contact.avatar_gradient.split(',');
        avatarEl.style.background = `linear-gradient(135deg, ${color1} 0%, ${color2} 100%)`;
    } else {
        avatarEl.style.background = `linear-gradient(135deg, #6a11cb 0%, #2575fc 100%)`; // dégradé par défaut
    }

    contactCard.addEventListener('click', () => showContactDetail(contact.id));
    contactList.appendChild(contactCard);
});

}

async function renderBonusMalus() {
    const bonusList = document.getElementById('bonus-list');
    if (!bonusList) return;
    
    bonusList.innerHTML = '';
    
    try {
        // Charger les bonus/malus depuis la base de données
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: 'SELECT * FROM bonus_malus ORDER BY threshold DESC'
            })
        });

        const result = await response.json();
        const bonusMalus = result.data || [];
        
        if (bonusMalus.length === 0) {
            bonusList.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-star"></i>
                    <h3>Aucun bonus/malus</h3>
                    <p>Ajoutez des règles pour commencer</p>
                </div>
            `;
            return;
        }
        
        bonusMalus.forEach(item => {
            const element = document.createElement('div');
            element.className = `bonus-item ${item.type}`;
            element.innerHTML = `
                <div class="bonus-icon ${item.type}">
                    <i class="${item.icon}"></i>
                </div>
                <div class="bonus-content">
                    <div class="bonus-title">${item.title}</div>
                    <div class="bonus-threshold">Score ${item.type === 'bonus' ? '≥' : '≤'} ${item.threshold}</div>
                    <div class="bonus-description">${item.description}</div>
                </div>
                <button class="btn btn-sm btn-danger delete-bonus" data-id="${item.id}">
                    <i class="fas fa-trash"></i>
                </button>
            `;
            
            element.querySelector('.delete-bonus').addEventListener('click', (e) => {
                e.stopPropagation();
                if (confirm('Supprimer ce bonus/malus ?')) {
                    deleteBonusMalus(item.id);
                }
            });
            
            bonusList.appendChild(element);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des bonus/malus:', error);
        bonusList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-circle"></i>
                <h3>Erreur</h3>
                <p>Impossible de charger les bonus/malus</p>
            </div>
        `;
    }
}

async function renderActions() {
    const actionsContainer = document.getElementById('actions-container');
    if (!actionsContainer) return;
    
    actionsContainer.innerHTML = '';
    
    try {
        // Charger les actions depuis la base de données
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: 'SELECT * FROM predefined_actions ORDER BY title'
            })
        });

        const result = await response.json();
        const actions = result.data || [];
        
        if (actions.length === 0) {
            actionsContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-bolt"></i>
                    <h3>Aucune action</h3>
                    <p>Ajoutez des actions prédéfinies</p>
                </div>
            `;
            return;
        }
        
        actions.forEach(action => {
            const actionCard = document.createElement('div');
            actionCard.className = 'action-card clickable';
            actionCard.innerHTML = `
                <div class="delete-action" data-id="${action.id}">
                    <i class="fas fa-times"></i>
                </div>
                <div class="action-icon ${action.points > 0 ? 'positive' : 'negative'}">
                    <i class="${action.icon}"></i>
                </div>
                <div class="action-title">${action.title}</div>
                <div class="action-points ${action.points > 0 ? 'positive' : 'negative'}">
                    ${action.points > 0 ? '+' : ''}${action.points} pts
                </div>
            `;

            actionCard.addEventListener('click', () => openActionEditor(action));

            actionCard.querySelector('.delete-action').addEventListener('click', (e) => {
                e.stopPropagation();
                if (confirm('Supprimer cette action ?')) {
                    deletePredefinedAction(action.id);
                }
            });
            
            actionsContainer.appendChild(actionCard);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des actions:', error);
        actionsContainer.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-circle"></i>
                <h3>Erreur</h3>
                <p>Impossible de charger les actions</p>
            </div>
        `;
    }
}

async function deletePredefinedAction(id) {

    try {
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: 'DELETE FROM predefined_actions WHERE id = $1',
                params: [id]
            })
        });

        if (response.ok) {
            // Recharger les données
            await loadFromNeon();
            renderActions();
        } else {
            alert('Erreur lors de la suppression de l\'action');
        }
    } catch (error) {
        console.error('Erreur lors de la suppression de l\'action:', error);
        alert('Erreur de connexion');
    }
}


async function deleteBonusMalus(id) {

    try {
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: 'DELETE FROM bonus_malus WHERE id = $1',
                params: [id]
            })
        });

        if (response.ok) {
            // Recharger les données
            await loadFromNeon();
            renderBonusMalus();
        } else {
            alert('Erreur lors de la suppression du bonus/malus');
        }
    } catch (error) {
        console.error('Erreur lors de la suppression du bonus/malus:', error);
        alert('Erreur de connexion');
    }
}


async function showContactDetail(id) {
    state.currentContactId = id;
    const detailView = document.getElementById('contact-detail-view');
    if (detailView) {
        detailView.classList.add('loading');
    }
    
    try {
        console.log('Loading contact detail for ID:', id, 'type:', typeof id);
        // Charger les données du contact depuis la base de données
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include', // Important pour l'authentification
            body: JSON.stringify({
                query: 'SELECT * FROM contacts WHERE id = $1',
                params: [String(id)] // S'assurer que l'ID est un string
            })
        });

        console.log('Response status:', response.status);
        
        if (!response.ok) {
            console.error('HTTP error:', response.status, response.statusText);
            alert('Erreur de connexion');
            return;
        }
        
        const result = await response.json();
        console.log('Contact detail response:', result);
        
        // Vérifier plusieurs formats de réponse possibles
        let contactData = null;
        if (result.data && Array.isArray(result.data) && result.data.length > 0) {
            contactData = result.data[0];
        } else if (result.rows && Array.isArray(result.rows) && result.rows.length > 0) {
            contactData = result.rows[0];
        } else {
            console.error('No contact data found in response:', result);
            alert('Contact non trouvé');
            return;
        }

        const contact = contactData;
        
        const avatarEl = document.getElementById('detail-avatar');
        if (avatarEl) {
            avatarEl.textContent = contact.initials;

            if (contact.avatar_gradient) {
                const [color1, color2] = contact.avatar_gradient.split(',');
                avatarEl.style.background = `linear-gradient(135deg, ${color1} 0%, ${color2} 100%)`;
            } else {
                avatarEl.style.background = `linear-gradient(135deg, #6a11cb 0%, #2575fc 100%)`;
            }
        }

        const nameEl = document.getElementById('detail-name-text');
        if (nameEl) {
            nameEl.textContent = contact.name;
        }
        
        const scoreEl = document.getElementById('detail-score-large');
        if (scoreEl) {
            scoreEl.textContent = contact.score;
        }
        
        document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
        document.getElementById('contact-detail-page').classList.add('active');

        updateDialPosition(contact.score);
        renderContactHistory(contact);
        showCurrentBonuses(contact);
    } catch (error) {
        console.error('Erreur lors du chargement du contact:', error);
        alert('Erreur lors du chargement du contact');
    } finally {
        if (detailView) {
            detailView.classList.remove('loading');
        }
    }
}

// Fonction pour afficher les bonus/malus actuels
async function showCurrentBonuses(score) {
    const container = document.getElementById('current-bonuses');
    if (!container) return;
    
    try {
        // Charger les bonus/malus depuis la base de données
        const bonusMalus = await queryNeon('SELECT * FROM bonus_malus ORDER BY threshold DESC');
        
        if (!Array.isArray(bonusMalus)) {
            container.innerHTML = '<p>Aucun bonus/malus disponible</p>';
            return;
        }
        
        const applicableBonuses = bonusMalus.filter(item => 
            (item.type === 'bonus' && score >= item.threshold) || 
            (item.type === 'malus' && score <= item.threshold)
        );
        
        if (applicableBonuses.length === 0) {
            container.innerHTML = '<p>Aucun bonus/malus applicable</p>';
            return;
        }
        
        container.innerHTML = applicableBonuses.map(item => `
            <div class="bonus-item ${item.type}">
                <div class="bonus-icon ${item.type}">
                    <i class="${item.icon}"></i>
                </div>
                <div class="bonus-content">
                    <div class="bonus-title">${item.title}</div>
                    <div class="bonus-threshold">Score ${item.type === 'bonus' ? '≥' : '≤'} ${item.threshold}</div>
                    <div class="bonus-description">${item.description}</div>
                </div>
            </div>
        `).join('');
        
    } catch (error) {
        console.error('Erreur lors du chargement des bonus/malus:', error);
        container.innerHTML = '<p class="error">Erreur lors du chargement des bonus/malus</p>';
    }
}

function updateDialPosition(score) {
    const normalized = (score - CONFIG.minScore) / (CONFIG.maxScore - CONFIG.minScore);
    const angle = normalized * 180;
    const rad = (180 - angle) * (Math.PI / 180);
    
    const marker = document.getElementById('dial-marker');
    const radius = 140;
    const centerX = 150;
    const centerY = 145;
    
    const x = centerX + (radius * Math.cos(rad));
    const y = centerY + (radius * Math.sin(rad));
    
    marker.style.left = `${x}px`;
    marker.style.bottom = `${y - 150}px`;
}

function updateBackground(score) {
            const background = document.getElementById('scoreBackground');
            
            // Calculate gradient based on score (500-1500)
            const percentage = (score - 500) / (1500 - 500);
            
            // Red to green gradient
            const red = Math.round(255 * (1 - percentage));
            const green = Math.round(255 * percentage);
            
            background.style.background = `rgb(${red}, ${green}, 0)`;
        }

function renderContactHistory(contact) {
    const historyList = document.getElementById('history-list');
    if (!historyList) return;
    
    historyList.innerHTML = '';
    
    if (!contact.history || contact.history.length === 0) {
        historyList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-history"></i>
                <p>Aucun historique</p>
            </div>
        `;
        return;
    }
    
    contact.history.forEach(entry => {
        const isPositive = entry.change > 0;
        let iconClass = isPositive ? 'positive' : 'negative';
        let iconElement = `<i class="fas ${isPositive ? 'fa-plus' : 'fa-minus'}"></i>`;
        
        // Gestion des icônes spécifiques pour les recommandations
        if (entry.type === 'recommendation_sent') {
            iconClass = 'negative';
            iconElement = '<i class="fas fa-paper-plane"></i>';
        } else if (entry.type === 'recommendation_rejected') {
            iconClass = 'positive';
            iconElement = '<i class="fas fa-undo"></i>';
        } else if (entry.type === 'recommendation_accepted') {
            iconClass = 'positive';
            iconElement = '<i class="fas fa-check-circle"></i>';
        }
        
        const historyItem = document.createElement('div');
        historyItem.className = 'history-item';
        historyItem.innerHTML = `
            <div class="history-icon ${iconClass}">
                ${iconElement}
            </div>
            <div class="history-content">
                <div class="history-reason">${entry.reason || "Modification"}</div>
                <div class="history-details">
                    <span>${new Date(entry.date).toLocaleDateString()}</span>
                    ${entry.change !== 0 ? `<span class="${isPositive ? 'score-positive' : 'score-negative'}">
                        ${isPositive ? '+' : ''}${entry.change} pts
                    </span>` : ''}
                </div>
            </div>
        `;
        
        historyList.appendChild(historyItem);
    });
}

// UI Functions
function closeAllModals() {
    document.querySelectorAll('.modal').forEach(modal => {
        modal.classList.remove('active');
    });
}

async function showActionsPanel(isPositive) {
    const panelContainer = document.getElementById('actions-panel-container');
    if (!panelContainer) return;
    
    panelContainer.innerHTML = '';
    
    try {
        // Charger les actions depuis la base de données
        const response = await fetch('/.netlify/functions/neon-proxy', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                query: 'SELECT * FROM predefined_actions ORDER BY title'
            })
        });

        const result = await response.json();
        const actions = result.data || [];
        
        const filteredActions = actions.filter(action => 
            (isPositive && action.points > 0) || (!isPositive && action.points < 0)
        );
        
        if (filteredActions.length === 0) {
            panelContainer.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-exclamation-circle"></i>
                    <p>Aucune action ${isPositive ? 'positive' : 'négative'} prédéfinie</p>
                </div>
            `;
        } else {
            filteredActions.forEach(action => {
                const actionCard = document.createElement('div');
                actionCard.className = 'action-card';
                actionCard.innerHTML = `
                    <div class="action-icon ${action.points > 0 ? 'positive' : 'negative'}">
                        <i class="${action.icon}"></i>
                    </div>
                    <div class="action-title">${action.title}</div>
                    <div class="action-points ${action.points > 0 ? 'positive' : 'negative'}">
                        ${action.points > 0 ? '+' : ''}${action.points} pts
                    </div>
                `;
                
                actionCard.addEventListener('click', () => {
                    if (state.currentContactId) {
                        updateScore(state.currentContactId, action.points, action.title);
                        document.getElementById('actions-panel').classList.remove('active');
                    }
                });
                
                panelContainer.appendChild(actionCard);
            });
        }
    } catch (error) {
        console.error('Erreur lors du chargement des actions:', error);
        panelContainer.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-circle"></i>
                <p>Erreur lors du chargement des actions</p>
            </div>
        `;
    }
    
    document.getElementById('actions-panel').classList.add('active');
}

// Event Listeners
function setupEventListeners() {
    // Vérifier qu'on est sur la page admin avant d'ajouter les event listeners spécifiques
    const isAdminPage = document.getElementById('contacts-page') !== null;
    
    // Navigation
    document.querySelectorAll('.nav-tab').forEach(tab => {
        tab.addEventListener('click', function() {
            document.querySelectorAll('.nav-tab').forEach(t => t.classList.remove('active'));
            document.querySelectorAll('.page').forEach(p => p.classList.remove('active'));
            
            this.classList.add('active');
            document.getElementById(`${this.dataset.page}-page`).classList.add('active');
        });
    });
    
    // Sort functionality - vérifier que l'élément existe
    const sortBtn = document.getElementById('sort-btn');
    if (sortBtn) {
        sortBtn.addEventListener('click', function(e) {
            e.stopPropagation();
            const sortOptions = document.getElementById('sort-options');
            if (sortOptions) {
                sortOptions.classList.toggle('active');
            }
        });
    }
    
    document.querySelectorAll('.sort-option').forEach(option => {
        option.addEventListener('click', function() {
            state.currentSort = this.dataset.sort;
            sortContacts();
            renderContacts();
            document.getElementById('sort-options').classList.remove('active');
        });
    });
    
    document.addEventListener('click', () => {
        const sortOptions = document.getElementById('sort-options');
        if (sortOptions) {
            sortOptions.classList.remove('active');
        }
    });
    
    // Modals
    const addContactBtn = document.getElementById('add-contact-btn');
    if (addContactBtn) {
        addContactBtn.addEventListener('click', () => {
            document.getElementById('contact-name').value = '';
            document.getElementById('contact-initials').value = '';
            document.getElementById('initial-score').value = '1000';
            document.getElementById('add-contact-modal').classList.add('active');
        });
    }
    
    const resetBtn = document.getElementById('reset-btn');
    if (resetBtn) {
        resetBtn.addEventListener('click', () => {
            if (confirm('Voulez-vous vraiment réinitialiser tous les contacts ?')) {
                state.contacts = [];
                saveData();
                renderContacts();
            }
        });
    }
    
    document.getElementById('add-bonus-btn').addEventListener('click', () => {
        state.currentBonusRuleId = null;
        document.getElementById('bonus-title').value = '';
        document.getElementById('bonus-description').value = '';
        document.getElementById('bonus-threshold').value = '1000';
        document.getElementById('bonus-type').value = 'bonus';
        document.getElementById('bonus-icon').value = 'fas fa-crown';
        document.getElementById('bonus-scope-mode').value = 'all';
        populateBonusScopeUsers([]);
        updateBonusScopeUsersVisibility();
        document.getElementById('add-bonus-modal').classList.add('active');
    });
    
    document.getElementById('add-action-btn').addEventListener('click', () => {
        openActionEditor(null);
    });
    
    // Close modals
    const closeModalActions = [
        'close-add-contact-modal', 'cancel-add-contact',
        'close-edit-contact-modal', 'cancel-edit-contact',
        'close-add-bonus-modal', 'cancel-add-bonus',
        'close-bonus-mode-modal', 'cancel-bonus-mode',
        'close-add-action-modal', 'cancel-add-action',
        'close-change-score-modal', 'cancel-score-change'
    ];
    
    closeModalActions.forEach(id => {
        document.getElementById(id).addEventListener('click', closeAllModals);
    });
    
    // Back button
    document.getElementById('back-btn').addEventListener('click', () => {
        document.getElementById('contact-detail-page').classList.remove('active');
        document.getElementById('contacts-page').classList.add('active');
    });
    
    // Save handlers
    document.getElementById('save-contact').addEventListener('click', () => {
        const name = document.getElementById('contact-name').value.trim();
        const initials = document.getElementById('contact-initials').value.trim().toUpperCase();
        const score = parseInt(document.getElementById('initial-score').value);
        
        if (name && initials) {
            addContact(name, initials, score);
            closeAllModals();
        }
    });
    
    document.getElementById('update-contact').addEventListener('click', () => {
        const name = document.getElementById('edit-contact-name').value.trim();
        const initials = document.getElementById('edit-contact-initials').value.trim().toUpperCase();
        const password = document.getElementById('edit-contact-password').value;
        const isSupervisorCheckbox = document.getElementById('edit-contact-is-supervisor');
        const supervisorQuotaInput = document.getElementById('edit-contact-supervisor-quota');
        const assignmentSelect = document.getElementById('edit-contact-supervisor-list');
        const assignedContactIds = assignmentSelect
            ? Array.from(assignmentSelect.selectedOptions).map(option => Number(option.value))
            : [];
        const supervisorSettings = {
            isSupervisor: isSupervisorCheckbox ? isSupervisorCheckbox.checked : false,
            quota: supervisorQuotaInput ? parseInt(supervisorQuotaInput.value, 10) || 0 : 0,
            assignedContactIds
        };
        
        if (name && initials && state.currentContactId) {
            updateContact(state.currentContactId, name, initials, password, supervisorSettings);
            closeAllModals();
        }
    });
    
    document.getElementById('save-bonus').addEventListener('click', () => {
        const type = document.getElementById('bonus-type').value;
        const threshold = parseInt(document.getElementById('bonus-threshold').value);
        const scopeMode = document.getElementById('bonus-scope-mode').value;
        const scopeUsers = Array.from(document.getElementById('bonus-scope-users').selectedOptions).map(option => option.value);
        const title = document.getElementById('bonus-title').value.trim();
        const description = document.getElementById('bonus-description').value.trim();
        const icon = document.getElementById('bonus-icon').value;
        
        if (title && description) {
            addBonusMalus(type, threshold, title, description, icon, scopeMode, scopeUsers);
            closeAllModals();
        }
    });

    document.getElementById('bonus-scope-mode').addEventListener('change', updateBonusScopeUsersVisibility);

    document.getElementById('save-bonus-mode').addEventListener('click', async () => {
        if (!state.currentContactId || !state.currentBonusModeRuleId) return;

        try {
            await callBonusMalusApi('setUserMode', {
                userId: state.currentContactId,
                bonusMalusId: state.currentBonusModeRuleId,
                mode: document.getElementById('bonus-user-mode').value
            });

            closeAllModals();
            const contact = state.contacts.find(item => String(item.id) === String(state.currentContactId));
            if (contact) {
                await showCurrentBonuses(contact);
            }
        } catch (error) {
            console.error('Erreur lors de la sauvegarde du mode bonus/malus:', error);
            alert('Erreur lors de la sauvegarde du mode');
        }
    });
    
    document.getElementById('save-action').addEventListener('click', () => {
        const title = document.getElementById('action-title').value.trim();
        const points = parseInt(document.getElementById('action-points').value);
        const icon = document.getElementById('action-icon').value;
        
        if (title) {
            addPredefinedAction(title, points, icon);
            closeAllModals();
        }
    });
    
    document.getElementById('save-score-change').addEventListener('click', () => {
        const change = parseInt(document.getElementById('score-change-value').value);
        const reason = document.getElementById('change-reason').value.trim();
        
        if (reason && state.currentContactId) {
            updateScore(state.currentContactId, change, reason);
            closeAllModals();
        }
    });
    
    // Contact actions
    document.getElementById('edit-contact-btn').addEventListener('click', () => {
        if (state.currentContactId) {
            const contact = state.contacts.find(c => c.id === state.currentContactId);
            if (contact) {
                const isAdminContact = contact.role === 'admin';
                const supervisorCheckbox = document.getElementById('edit-contact-is-supervisor');
                const supervisorRoleGroup = document.getElementById('edit-supervisor-role-group');
                const supervisorFields = document.getElementById('edit-supervisor-fields');
                const quotaInput = document.getElementById('edit-contact-supervisor-quota');

                document.getElementById('edit-contact-name').value = contact.name;
                document.getElementById('edit-contact-initials').value = contact.initials;
                document.getElementById('edit-contact-password').value = '';

                if (supervisorRoleGroup) {
                    supervisorRoleGroup.style.display = isAdminContact ? 'none' : 'block';
                }
                if (supervisorCheckbox) {
                    supervisorCheckbox.disabled = isAdminContact;
                    supervisorCheckbox.checked = !isAdminContact && contact.role === 'superviseur';
                }
                if (quotaInput) {
                    quotaInput.value = Number(contact.supervisor_quota_remaining || 0);
                }

                populateSupervisorAssignments(
                    contact,
                    contact.supervisor_assigned_contact_ids || []
                );

                if (supervisorFields) {
                    supervisorFields.style.display = (!isAdminContact && contact.role === 'superviseur') ? 'block' : 'none';
                }

                document.getElementById('edit-contact-modal').classList.add('active');
            }
        }
    });

    const supervisorToggle = document.getElementById('edit-contact-is-supervisor');
    if (supervisorToggle) {
        supervisorToggle.addEventListener('change', toggleSupervisorFields);
    }
    
document.getElementById('delete-contact-btn').addEventListener('click', async () => {
    if (!state.currentContactId) {
        alert('Aucun contact sélectionné pour la suppression');
        return;
    }
    
    if (confirm('Voulez-vous vraiment supprimer ce contact ?')) {
        try {
            await deleteContact(state.currentContactId);
            
            // Retourner à la liste des contacts
            document.getElementById('contact-detail-page').classList.remove('active');
            document.getElementById('contacts-page').classList.add('active');
            
        } catch (error) {
            console.error('Erreur lors de la suppression du contact :', error);
            alert("Échec de la suppression côté serveur: " + error.message);
        }
    }
});

    // Score actions
    document.getElementById('increase-btn').addEventListener('click', () => {
        state.currentActionType = 'increase';
        document.getElementById('panel-title').textContent = "Actions positives";
        showActionsPanel(true);
    });
    
    document.getElementById('decrease-btn').addEventListener('click', () => {
        state.currentActionType = 'decrease';
        document.getElementById('panel-title').textContent = "Actions négatives";
        showActionsPanel(false);
    });
    
    document.getElementById('close-actions-panel').addEventListener('click', () => {
        document.getElementById('actions-panel').classList.remove('active');
    });
    
    document.getElementById('manual-change-btn').addEventListener('click', () => {
        document.getElementById('score-change-value').value = state.currentActionType === 'increase' ? 50 : -50;
        document.getElementById('change-reason').value = '';
        document.getElementById('actions-panel').classList.remove('active');
        document.getElementById('change-score-modal').classList.add('active');
    });
}

// Login system
// Remplacer la fonction handleLogin existante
window.handleLogin = async function(event) {
    event.preventDefault();
    
    const username = document.getElementById('username').value;
    const password = document.getElementById('password').value;

    try {
        const response = await fetch('/.netlify/functions/auth', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ username, password })
        });

        const result = await response.json();

        if (response.ok && result.success) {
            // Nettoyer l'ancien système de token
            localStorage.removeItem('authToken');
            localStorage.removeItem('isAdmin');
            localStorage.setItem('currentUser', JSON.stringify(result.user));
            
            if (result.role === 'admin') {
                window.location.href = 'admin.html';
            } else {
                window.location.href = `user.html?name=${encodeURIComponent(result.user.name)}`;
            }
        } else {
            document.getElementById('loginError').textContent = result.message || 'Identifiants incorrects';
        }
    } catch (error) {
        console.error('Login error:', error);
        document.getElementById('loginError').textContent = 'Erreur de connexion';
    }
};



// Historique limité à 5 pour l'aperçu
function renderContactHistor(user) {
    const container = document.getElementById("history-list");
        if (!user.history || user.history.length === 0) {
        container.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-history"></i>
                <p>Aucun historique</p>
            </div>
        `;
        return;
    }
    // Trier par date décroissante (plus récents en premier)
    const sortedHistory = (user.history || []).slice().sort((a, b) => {
        const dateA = new Date(a.date);
        const dateB = new Date(b.date);
        return dateB - dateA; // Décroissant
    });
    const preview = sortedHistory.slice(0, 5);
    container.innerHTML = preview.map(renderHistoryItem).join('');

    
}


// Générateur d'item historique (même CSS pour petit et grand)
function renderHistoryItem(entry) {
    const isPositive = entry.change > 0;
    let iconClass = isPositive ? 'positive' : 'negative';
    let iconElement = `<i class="fas ${isPositive ? 'fa-plus' : 'fa-minus'}"></i>`;
    
    // Gestion des icônes spécifiques pour les recommandations
    if (entry.type === 'recommendation_sent') {
        iconClass = 'negative';  // Car l'utilisateur a perdu des crédits
        iconElement = '<i class="fas fa-paper-plane"></i>';
    } else if (entry.type === 'recommendation_rejected') {
        iconClass = 'positive';  // C'est positif car l'utilisateur récupère ses crédits
        iconElement = '<i class="fas fa-undo"></i>';
    } else if (entry.type === 'recommendation_accepted') {
        iconClass = 'positive';  // C'est positif car l'utilisateur reçoit des crédits avec multiplicateur
        iconElement = '<i class="fas fa-check-circle"></i>';
    }
    
    return `
        <div class="history-item">
            <div class="history-icon ${iconClass}">
                ${iconElement}
            </div>
            <div class="history-content">
                <div class="history-reason">${entry.reason || "Modification"}</div>
                <div class="history-details">
                    <span>${new Date(entry.date).toLocaleDateString()}</span>
                    ${entry.change !== 0 ? `<span class="${isPositive ? 'score-positive' : 'score-negative'}">
                        ${isPositive ? '+' : ''}${entry.change} pts
                    </span>` : ''}
                </div>
            </div>
        </div>
    `;
}

// Graphique du social credit (score réel entre 500 et 1500)
let historyChartInstance = null; // Variable globale pour stocker l'instance du graphique

function renderHistoryChart(history, initialScore) {
    const canvas = document.getElementById('historyChart');
    if (!canvas) return;
    
    const ctx = canvas.getContext('2d');
    
    // Détruire l'ancien graphique s'il existe
    if (historyChartInstance) {
        historyChartInstance.destroy();
        historyChartInstance = null;
    }
    
    // Trier par date croissante pour le graphique chronologique
    const sorted = (history || []).slice().sort((a, b) => {
        const dateA = new Date(a.date);
        const dateB = new Date(b.date);
        return dateA - dateB; // Croissant pour le graphique
    });

    if (sorted.length === 0) {
        // Afficher un message si pas d'historique
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = '#fff';
        ctx.font = '16px Arial';
        ctx.textAlign = 'center';
        ctx.fillText('Aucun historique disponible', canvas.width / 2, canvas.height / 2);
        return;
    }

    let score = initialScore || 1000;
    const labels = [];
    const data = [];

    // Ajouter le point initial si on a un score initial
    if (sorted.length > 0) {
        const firstDate = new Date(sorted[0].date);
        // Ajouter un point avant le premier événement pour montrer le score initial
        labels.push(new Date(firstDate.getTime() - 86400000).toLocaleDateString()); // Jour précédent
        data.push(score);
    }

    sorted.forEach(entry => {
        score += entry.change;
        if (score < 500) score = 500;
        if (score > 1500) score = 1500;
        labels.push(new Date(entry.date).toLocaleDateString());
        data.push(score);
    });

    historyChartInstance = new Chart(ctx, {
        type: 'line',
        data: {
            labels,
            datasets: [{
                label: 'Évolution du score',
                data,
                borderColor: '#4caf50',
                backgroundColor: 'rgba(76, 175, 80, 0.1)',
                fill: true,
                tension: 0.2,
                pointRadius: 3,
                pointHoverRadius: 5
            }]
        },
        options: {
            responsive: true,
            maintainAspectRatio: true,
            scales: {
                y: {
                    min: 500,
                    max: 1500,
                    ticks: {
                        stepSize: 100
                    }
                },
                x: {
                    ticks: {
                        maxRotation: 45,
                        minRotation: 45
                    }
                }
            },
            plugins: { 
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: function(context) {
                            return 'Score: ' + context.parsed.y;
                        }
                    }
                }
            }
        }
    });
}

function createBonusItemMarkup(item, options = {}) {
    const thresholdSign = item.type === 'bonus' ? '>= ' : '<= ';
    const badges = [];
    if (item.user_mode && item.user_mode !== 'normal') {
        badges.push(`<span class="bonus-mode-badge">${sanitizeHTML(item.user_mode.replace('_', ' '))}</span>`);
    }
    if (options.showInactiveStatus && item.admin_inactive) {
        badges.push('<span class="bonus-mode-badge">non actif</span>');
    }
    const extraClass = options.future ? 'future' : '';
    const clickableClass = options.clickable ? 'clickable' : '';
    const scopeLabel = sanitizeHTML(getScopeLabel(item));

    return `
        <div class="bonus-item ${item.type} ${extraClass} ${clickableClass}" data-bonus-rule-id="${item.id}">
            <div class="bonus-icon ${item.type}">
                <i class="${sanitizeHTML(item.icon)}"></i>
            </div>
            <div class="bonus-content">
                <div class="bonus-title">${sanitizeHTML(item.title)} ${badges.join(' ')}</div>
                <div class="bonus-threshold">Score ${thresholdSign}${sanitizeHTML(String(item.threshold))}</div>
                <div class="bonus-description">${sanitizeHTML(item.description)}</div>
                <div class="bonus-meta">${scopeLabel}</div>
            </div>
        </div>
    `;
}

function renderBonusSection(containerId, buttonId, items, options = {}) {
    const container = document.getElementById(containerId);
    const button = document.getElementById(buttonId);
    if (!container) return;

    const limit = 5;
    const expandedKey = options.expandedStateKey || `${containerId}Expanded`;
    const isExpanded = Boolean(state[expandedKey]);
    const visibleItems = isExpanded ? items : items.slice(0, limit);

    if (items.length === 0) {
        container.innerHTML = `<p class="bonus-empty">${options.emptyText || 'Aucun élément'}</p>`;
        if (button) {
            button.style.display = 'none';
        }
        return;
    }

    container.innerHTML = visibleItems.map(item => createBonusItemMarkup(item, options)).join('');

    if (button) {
        if (items.length > limit) {
            button.style.display = 'inline-flex';
            button.textContent = isExpanded ? 'Voir moins' : 'Voir plus';
            button.onclick = () => {
                state[expandedKey] = !state[expandedKey];
                renderBonusSection(containerId, buttonId, items, options);
                if (typeof options.afterRender === 'function') {
                    options.afterRender();
                }
            };
        } else {
            button.style.display = 'none';
        }
    }

    if (typeof options.afterRender === 'function') {
        options.afterRender();
    }
}

function attachBonusModeCardEvents(containerId, userId, userModes = {}) {
    const container = document.getElementById(containerId);
    if (!container) return;

    container.querySelectorAll('[data-bonus-rule-id]').forEach(card => {
        card.addEventListener('click', () => {
            const ruleId = Number(card.dataset.bonusRuleId);
            const rule = state.bonusMalus.find(item => Number(item.id) === ruleId);
            if (rule) {
                openBonusModeModal(userId, rule, userModes);
            }
        });
    });
}

async function addBonusMalus(type, threshold, title, description, icon, scopeMode = 'all', scopeUsers = []) {
    if (!title || !description) return;

    try {
        await callBonusMalusApi('saveRule', {
            id: state.currentBonusRuleId,
            type,
            threshold,
            title,
            description,
            icon,
            scopeMode,
            scopeUsers
        });

        await loadFromNeon();
        renderBonusMalus();
    } catch (error) {
        console.error('Erreur lors de la sauvegarde du bonus/malus:', error);
        alert('Erreur lors de la sauvegarde du bonus/malus');
    }
}

async function renderBonusMalus() {
    const bonusList = document.getElementById('bonus-list');
    if (!bonusList) return;

    bonusList.innerHTML = '';

    try {
        const result = await callBonusMalusApi('listRules');
        state.bonusMalus = Array.isArray(result.rules) ? result.rules.map(normalizeBonusRule) : [];

        if (state.bonusMalus.length === 0) {
            bonusList.innerHTML = `
                <div class="empty-state">
                    <i class="fas fa-star"></i>
                    <h3>Aucun bonus/malus</h3>
                    <p>Ajoutez des règles pour commencer</p>
                </div>
            `;
            return;
        }

        state.bonusMalus.forEach(item => {
            const element = document.createElement('div');
            element.className = `bonus-item ${item.type} clickable`;
            element.innerHTML = `
                <div class="bonus-icon ${item.type}">
                    <i class="${sanitizeHTML(item.icon)}"></i>
                </div>
                <div class="bonus-content">
                    <div class="bonus-title">${sanitizeHTML(item.title)}</div>
                    <div class="bonus-threshold">Score ${item.type === 'bonus' ? '>=' : '<='} ${sanitizeHTML(String(item.threshold))}</div>
                    <div class="bonus-description">${sanitizeHTML(item.description)}</div>
                    <div class="bonus-meta">${sanitizeHTML(getScopeLabel(item))}</div>
                </div>
                <button class="btn btn-sm btn-danger delete-bonus" data-id="${item.id}">
                    <i class="fas fa-trash"></i>
                </button>
            `;

            element.addEventListener('click', () => openBonusRuleEditor(item));
            element.querySelector('.delete-bonus').addEventListener('click', async (e) => {
                e.stopPropagation();
                if (confirm('Supprimer ce bonus/malus ?')) {
                    await deleteBonusMalus(item.id);
                }
            });

            bonusList.appendChild(element);
        });
    } catch (error) {
        console.error('Erreur lors du chargement des bonus/malus:', error);
        bonusList.innerHTML = `
            <div class="empty-state">
                <i class="fas fa-exclamation-circle"></i>
                <h3>Erreur</h3>
                <p>Impossible de charger les bonus/malus</p>
            </div>
        `;
    }
}

async function deleteBonusMalus(id) {
    try {
        await callBonusMalusApi('deleteRule', { id });
        await loadFromNeon();
        renderBonusMalus();
    } catch (error) {
        console.error('Erreur lors de la suppression du bonus/malus:', error);
        alert('Erreur lors de la suppression du bonus/malus');
    }
}

function openBonusRuleEditor(rule) {
    state.currentBonusRuleId = rule ? Number(rule.id) : null;
    document.getElementById('bonus-type').value = rule?.type || 'bonus';
    document.getElementById('bonus-threshold').value = rule?.threshold || 1000;
    document.getElementById('bonus-title').value = rule?.title || '';
    document.getElementById('bonus-description').value = rule?.description || '';
    document.getElementById('bonus-icon').value = rule?.icon || 'fas fa-crown';
    document.getElementById('bonus-scope-mode').value = rule?.scope_mode || 'all';
    populateBonusScopeUsers(normalizeScopeUsers(rule?.scope_users || []));
    updateBonusScopeUsersVisibility();
    document.getElementById('add-bonus-modal').classList.add('active');
}

function openBonusModeModal(userId, rule, userModes = {}) {
    state.currentBonusModeRuleId = Number(rule.id);
    document.getElementById('bonus-mode-rule-name').value = rule.title;
    document.getElementById('bonus-user-mode').value = getRuleModeForUser(rule.id, userModes);
    document.getElementById('bonus-mode-modal').classList.add('active');
}

async function showCurrentBonuses(contactOrScore) {
    const currentContainer = document.getElementById('current-bonuses');
    if (!currentContainer) return;

    const contact = typeof contactOrScore === 'object'
        ? contactOrScore
        : state.contacts.find(item => String(item.id) === String(state.currentContactId));
    const score = typeof contactOrScore === 'object' ? Number(contactOrScore.score) : Number(contactOrScore);

    if (!contact || !Number.isFinite(score)) {
        currentContainer.innerHTML = '<p class="bonus-empty">Aucun bonus/malus disponible</p>';
        return;
    }

    try {
        if (!Array.isArray(state.bonusMalus) || state.bonusMalus.length === 0) {
            const rulesResult = await callBonusMalusApi('listRules');
            state.bonusMalus = Array.isArray(rulesResult.rules) ? rulesResult.rules.map(normalizeBonusRule) : [];
        }

        const modesResult = await callBonusMalusApi('listUserModes', { userId: contact.id });
        const userModes = {};
        (modesResult.modes || []).forEach(item => {
            userModes[String(item.bonus_malus_id)] = item.mode;
        });
        state.userBonusModes[String(contact.id)] = userModes;

        const { applied, upcoming } = computeBonusBuckets(score, contact.id, state.bonusMalus, userModes);
        const eligibleRules = state.bonusMalus
            .map(normalizeBonusRule)
            .filter(rule => isRuleInScope(rule, contact.id))
            .map(rule => {
                const mode = getRuleModeForUser(rule.id, userModes);
                const isAppliedByScore =
                    (rule.type === 'bonus' && score >= Number(rule.threshold)) ||
                    (rule.type === 'malus' && score <= Number(rule.threshold));
                return {
                    ...rule,
                    user_mode: mode === 'a_atteindre' && isAppliedByScore ? 'atteint' : mode,
                    admin_inactive: !isAppliedByScore && mode !== 'atteint'
                };
            });
        eligibleRules.sort(score >= 1000
            ? (a, b) => Number(b.threshold) - Number(a.threshold)
            : (a, b) => Number(a.threshold) - Number(b.threshold));

        const upcomingSection = document.getElementById('upcoming-bonuses-section');
        if (upcomingSection) {
            upcomingSection.style.display = upcoming.length > 0 ? 'block' : 'none';
        }

        const allButton = document.getElementById('current-bonuses-all');
        if (allButton) {
            allButton.textContent = state.showAllEligibleBonusRules ? 'Moins' : 'Plus';
            allButton.onclick = () => {
                state.showAllEligibleBonusRules = !state.showAllEligibleBonusRules;
                showCurrentBonuses(contact);
            };
        }

        const currentItems = state.showAllEligibleBonusRules ? eligibleRules : applied;

        renderBonusSection('current-bonuses', 'current-bonuses-more', currentItems, {
            clickable: true,
            emptyText: 'Aucun bonus/malus appliqué',
            expandedStateKey: 'detailAppliedExpanded',
            showInactiveStatus: state.showAllEligibleBonusRules,
            afterRender: () => attachBonusModeCardEvents('current-bonuses', contact.id, userModes)
        });

        const upcomingContainer = document.getElementById('upcoming-bonuses');
        if (upcomingContainer) {
            renderBonusSection('upcoming-bonuses', 'upcoming-bonuses-more', upcoming, {
                clickable: true,
                future: true,
                emptyText: 'Aucun bonus/malus à atteindre',
                expandedStateKey: 'detailUpcomingExpanded',
                afterRender: () => attachBonusModeCardEvents('upcoming-bonuses', contact.id, userModes)
            });
        }
    } catch (error) {
        console.error('Erreur lors du chargement des bonus/malus:', error);
        currentContainer.innerHTML = '<p class="bonus-empty">Erreur lors du chargement des bonus/malus</p>';
        const upcomingContainer = document.getElementById('upcoming-bonuses');
        if (upcomingContainer) {
            upcomingContainer.innerHTML = '';
        }
    }
}

window.renderAdminCurrentBonuses = showCurrentBonuses;
