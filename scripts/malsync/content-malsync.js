/* ==========================================================================
   MALSYNC AUTO (exécuté sur <all_urls>)
   Valide automatiquement les pop-ups "flash" de MAL-Sync après un délai.
   ========================================================================== */

(function () {
    'use strict';

    const AT = globalThis.AT;
    if (!AT || AT.malsyncStarted) return;
    AT.malsyncStarted = true;

    // Une entrée par type de pop-up : clé de config, classe du flash, texte reconnu
    const ACTIONS = [
        { key: 'start', flashClass: 'type-add', text: 'Commencer le visionnage' },
        { key: 'finish', flashClass: 'type-complete', text: 'Marquer comme terminé', setScore: true },
        { key: 'rewatch_start', flashClass: 'type-add', text: 'Revoir cet anime' },
        { key: 'rewatch_finish', flashClass: 'type-complete', text: 'Terminer le re-visionnage', setScore: true }
    ];

    const config = Object.fromEntries(AT.config.MALSYNC_KEYS.map(key => [key, AT.config.DEFAULTS[key]]));
    let currentUrl = null;
    let acted = new Set();          // Actions déjà effectuées pour l'épisode courant
    let pending = new Map();        // Action -> timeout en attente

    function loadConfig() {
        chrome.storage.sync.get(AT.config.MALSYNC_KEYS).then(items => Object.assign(config, items));
    }
    loadConfig();
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && AT.config.MALSYNC_KEYS.some(key => key in changes)) loadConfig();
    });

    function findFlash(action) {
        return Array.from(document.querySelectorAll(`.flash.${action.flashClass}`))
            .find(flash => (flash.textContent || '').includes(action.text)) || null;
    }

    /** Sélectionne la note configurée (sur 100 dans MAL-Sync, sur 10 dans le popup). */
    function applyScore(flash) {
        const select = flash.querySelector('select#finish_score');
        if (!select) return;

        let target = parseInt(config.score, 10);
        if (Number.isNaN(target)) return;
        if (target <= 10) target *= 10;

        if (Array.from(select.options).some(opt => parseInt(opt.value, 10) === target)) {
            select.value = String(target);
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }
    }

    function schedule(action) {
        if (pending.has(action.key)) return;

        pending.set(action.key, setTimeout(() => {
            pending.delete(action.key);
            // Le pop-up a pu disparaître pendant le délai : on le recherche à nouveau
            const flash = findFlash(action);
            const yesButton = flash?.querySelector('button.Yes');
            if (!yesButton) return;

            if (action.setScore) applyScore(flash);
            yesButton.click();
            acted.add(action.key);
        }, (Number(config.delay) || 0) * 1000));
    }

    function resetForNewPage() {
        currentUrl = location.href;
        acted = new Set();
        pending.forEach(clearTimeout);
        pending = new Map();
    }

    setInterval(() => {
        if (location.href !== currentUrl) resetForNewPage();
        if (!document.querySelector('.flash')) return;

        // Une seule action par passage, comme les pop-ups MAL-Sync s'enchaînent
        const action = ACTIONS.find(a => config[a.key] && !acted.has(a.key) && findFlash(a));
        if (action) schedule(action);
    }, 1000);
})();
