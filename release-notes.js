(function () {
  const STATE_KEY_PREFIX = 'releaseNotesStateFallback';

  function compareVersions(a, b) {
    const aParts = String(a || '').split('.').map((part) => parseInt(part, 10) || 0);
    const bParts = String(b || '').split('.').map((part) => parseInt(part, 10) || 0);
    const maxLength = Math.max(aParts.length, bParts.length);

    for (let i = 0; i < maxLength; i += 1) {
      const left = aParts[i] || 0;
      const right = bParts[i] || 0;
      if (left > right) return 1;
      if (left < right) return -1;
    }

    return 0;
  }

  async function fetchJson(url, options) {
    const response = await fetch(url, options);
    if (!response.ok) {
      throw new Error(`Echec chargement ${url}`);
    }
    return response.json();
  }

  async function fetchSwVersion() {
    const response = await fetch(`/sw.js?ts=${Date.now()}`, {
      cache: 'no-store',
      credentials: 'same-origin'
    });

    if (!response.ok) {
      throw new Error('Impossible de lire sw.js');
    }

    const swText = await response.text();
    const match = swText.match(/const\s+SW_VERSION\s*=\s*['"]([^'"]+)['"]/);
    if (!match) {
      throw new Error('SW_VERSION introuvable');
    }

    return match[1];
  }

  function getStateKey(userId) {
    return `${STATE_KEY_PREFIX}:${userId || 'anonymous'}`;
  }

  function getFallbackState(userId) {
    try {
      return JSON.parse(localStorage.getItem(getStateKey(userId)) || 'null');
    } catch (_) {
      return null;
    }
  }

  function setFallbackState(userId, state) {
    try {
      localStorage.setItem(getStateKey(userId), JSON.stringify(state));
    } catch (_) {
      // noop
    }
  }

  async function getReleaseState(userId) {
    try {
      const result = await fetchJson('/.netlify/functions/release-state', {
        method: 'GET',
        credentials: 'include'
      });
      return result.state || null;
    } catch (error) {
      console.warn('Fallback release state localStorage:', error);
      return getFallbackState(userId);
    }
  }

  async function saveReleaseState(userId, releaseVersion, swVersion) {
    const state = {
      last_seen_release_version: releaseVersion,
      last_seen_sw_version: swVersion
    };

    setFallbackState(userId, state);

    try {
      await fetchJson('/.netlify/functions/release-state', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ releaseVersion, swVersion })
      });
    } catch (error) {
      console.warn('Sauvegarde release state en base indisponible:', error);
    }
  }

  function ensureModal() {
    if (document.getElementById('releaseNotesOverlay')) {
      return document.getElementById('releaseNotesOverlay');
    }

    const style = document.createElement('style');
    style.textContent = `
      #releaseNotesOverlay {
        position: fixed;
        inset: 0;
        background: rgba(0, 0, 0, 0.72);
        display: none;
        align-items: center;
        justify-content: center;
        z-index: 20000;
        padding: 20px;
      }

      #releaseNotesOverlay.show {
        display: flex;
      }

      .release-notes-modal {
        width: min(720px, 100%);
        max-height: 90vh;
        overflow: auto;
        background: #171717;
        color: #f2f2f2;
        border: 1px solid #333;
        border-radius: 18px;
        box-shadow: 0 24px 80px rgba(0, 0, 0, 0.45);
      }

      .release-notes-header {
        padding: 22px 24px 12px;
        border-bottom: 1px solid #2c2c2c;
      }

      .release-notes-title {
        font-size: 1.35rem;
        font-weight: 700;
        margin: 0 0 8px;
      }

      .release-notes-meta {
        color: #b8b8b8;
        font-size: 0.95rem;
      }

      .release-notes-body {
        padding: 20px 24px 12px;
      }

      .release-notes-range {
        color: #8fc7ff;
        font-size: 0.95rem;
        margin-bottom: 14px;
      }

      .release-notes-list {
        margin: 0;
        padding-left: 20px;
      }

      .release-notes-list li {
        margin-bottom: 10px;
        color: #e6e6e6;
      }

      .release-notes-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 18px 24px 24px;
        border-top: 1px solid #2c2c2c;
      }

      .release-notes-nav {
        display: flex;
        gap: 10px;
      }

      .release-notes-btn {
        border: 0;
        border-radius: 10px;
        padding: 10px 14px;
        cursor: pointer;
        font-weight: 600;
      }

      .release-notes-btn.primary {
        background: #2f9e44;
        color: #fff;
      }

      .release-notes-btn.secondary {
        background: #2a2a2a;
        color: #fff;
      }

      .release-notes-btn:disabled {
        opacity: 0.4;
        cursor: not-allowed;
      }

      .release-notes-counter {
        color: #b8b8b8;
        font-size: 0.92rem;
      }
    `;
    document.head.appendChild(style);

    const overlay = document.createElement('div');
    overlay.id = 'releaseNotesOverlay';
    overlay.innerHTML = `
      <div class="release-notes-modal" role="dialog" aria-modal="true" aria-labelledby="releaseNotesTitle">
        <div class="release-notes-header">
          <h2 class="release-notes-title" id="releaseNotesTitle">Nouveautes</h2>
          <div class="release-notes-meta" id="releaseNotesMeta"></div>
        </div>
        <div class="release-notes-body">
          <div class="release-notes-range" id="releaseNotesRange"></div>
          <ul class="release-notes-list" id="releaseNotesList"></ul>
        </div>
        <div class="release-notes-footer">
          <div class="release-notes-nav">
            <button class="release-notes-btn secondary" id="releaseNotesPrev"><</button>
            <button class="release-notes-btn secondary" id="releaseNotesNext">></button>
          </div>
          <div class="release-notes-counter" id="releaseNotesCounter"></div>
          <button class="release-notes-btn primary" id="releaseNotesClose">Fermer</button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    return overlay;
  }

  function buildMissedReleases(releases, lastSeenVersion, currentVersion) {
    const sorted = releases.slice().sort((a, b) => compareVersions(a.version, b.version));
    const currentIndex = sorted.findIndex((release) => release.version === currentVersion);

    if (currentIndex === -1) {
      return [];
    }

    if (!lastSeenVersion) {
      return [];
    }

    const lastSeenIndex = sorted.findIndex((release) => release.version === lastSeenVersion);
    if (lastSeenIndex === -1) {
      return [sorted[currentIndex]];
    }

    if (lastSeenIndex >= currentIndex) {
      return [];
    }

    return sorted.slice(lastSeenIndex + 1, currentIndex + 1);
  }

  function renderModal(releases, previousVersion, currentVersion, onClose) {
    const overlay = ensureModal();
    const title = overlay.querySelector('#releaseNotesTitle');
    const meta = overlay.querySelector('#releaseNotesMeta');
    const range = overlay.querySelector('#releaseNotesRange');
    const list = overlay.querySelector('#releaseNotesList');
    const counter = overlay.querySelector('#releaseNotesCounter');
    const prevBtn = overlay.querySelector('#releaseNotesPrev');
    const nextBtn = overlay.querySelector('#releaseNotesNext');
    const closeBtn = overlay.querySelector('#releaseNotesClose');

    let index = releases.length - 1;

    function updateView() {
      const release = releases[index];
      title.textContent = `Nouveautes ${release.version}`;
      meta.textContent = `${release.title || 'Mise a jour'}${release.date ? ` • ${release.date}` : ''}`;
      range.textContent = previousVersion
        ? `Maj ratees depuis ${previousVersion} jusqu'a ${currentVersion}`
        : `Maj jusqu'a ${currentVersion}`;
      list.innerHTML = (release.changes || [])
        .map((change) => `<li>${change}</li>`)
        .join('');
      counter.textContent = `${index + 1} / ${releases.length}`;
      prevBtn.disabled = index === 0;
      nextBtn.disabled = index === releases.length - 1;
    }

    prevBtn.onclick = () => {
      if (index > 0) {
        index -= 1;
        updateView();
      }
    };

    nextBtn.onclick = () => {
      if (index < releases.length - 1) {
        index += 1;
        updateView();
      }
    };

    closeBtn.onclick = async () => {
      overlay.classList.remove('show');
      await onClose();
    };

    overlay.onclick = async (event) => {
      if (event.target === overlay) {
        overlay.classList.remove('show');
        await onClose();
      }
    };

    updateView();
    overlay.classList.add('show');
  }

  async function checkForUpdates(userId) {
    if (window.__releaseNotesCheckRunning) {
      return;
    }

    window.__releaseNotesCheckRunning = true;

    try {
      const [updates, swVersion, savedState] = await Promise.all([
        fetchJson(`/updtades.json?ts=${Date.now()}`, { cache: 'no-store' }),
        fetchSwVersion(),
        getReleaseState(userId)
      ]);

      const releases = Array.isArray(updates.releases) ? updates.releases : [];
      if (releases.length === 0) {
        return;
      }

      const releaseVersions = releases.map((release) => release.version);
      const currentVersion = releaseVersions.includes(swVersion)
        ? swVersion
        : releases.slice().sort((a, b) => compareVersions(a.version, b.version)).at(-1).version;

      const lastSeenVersion = savedState?.last_seen_release_version || savedState?.last_seen_sw_version || null;

      if (!lastSeenVersion) {
        await saveReleaseState(userId, currentVersion, swVersion);
        return;
      }

      if (compareVersions(lastSeenVersion, currentVersion) >= 0) {
        if (savedState?.last_seen_sw_version !== swVersion) {
          await saveReleaseState(userId, currentVersion, swVersion);
        }
        return;
      }

      const missedReleases = buildMissedReleases(releases, lastSeenVersion, currentVersion);
      if (missedReleases.length === 0) {
        await saveReleaseState(userId, currentVersion, swVersion);
        return;
      }

      renderModal(missedReleases, lastSeenVersion, currentVersion, async () => {
        await saveReleaseState(userId, currentVersion, swVersion);
      });
    } catch (error) {
      console.error('Erreur affichage release notes:', error);
    } finally {
      window.__releaseNotesCheckRunning = false;
    }
  }

  window.releaseNotesManager = {
    checkForUpdates
  };
}());
