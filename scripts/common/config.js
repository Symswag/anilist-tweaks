/* ==========================================================================
   CONFIGURATION PARTAGÉE (content scripts + popup)
   Source unique des valeurs par défaut stockées dans chrome.storage.sync.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.config) return; // Déjà chargé dans ce contexte

    const DEFAULTS = Object.freeze({
        // --- AniList ---
        anilistToken: '',
        anilistUsername: '',
        notifList: 'Not Yet',
        crVfList: '', // Liste surveillée pour les sorties VF Crunchyroll ('' = désactivé)
        removeList: 'Close At Hand',
        listsConfig: '[{"name": "VF Supremacy", "color": "#00ffff"}]', // JSON sérialisé (compatibilité)
        isExpandedByDefault: false,

        // --- Supabase / Sync vidéo ---
        supabaseUrl: '',
        supabaseKey: '',
        tableName: 'anime_history',
        spinnerDuration: 3,

        // --- MalSync Auto ---
        start: true,
        finish: true,
        rewatch_start: false,
        rewatch_finish: false,
        delay: 3,
        score: 10
    });

    const MALSYNC_KEYS = Object.freeze(['start', 'finish', 'rewatch_start', 'rewatch_finish', 'delay', 'score']);

    /** Parse la configuration des listes colorées sans jamais lever d'exception. */
    function parseListsConfig(raw) {
        try {
            const parsed = typeof raw === 'string' ? JSON.parse(raw || '[]') : raw;
            return Array.isArray(parsed) ? parsed.filter(item => item && item.name) : [];
        } catch (err) {
            console.error('[AniList Tweaks] listsConfig invalide :', err);
            return [];
        }
    }

    /**
     * Charge la configuration complète, normalisée.
     * `listsConfig` est renvoyé sous forme de tableau et `hasSupabase` indique
     * si les fonctionnalités dépendant de Supabase peuvent être activées.
     */
    async function load() {
        const items = await chrome.storage.sync.get(DEFAULTS);
        return {
            ...items,
            listsConfig: parseListsConfig(items.listsConfig),
            spinnerDuration: Number(items.spinnerDuration) || DEFAULTS.spinnerDuration,
            hasSupabase: Boolean(items.supabaseUrl && items.supabaseKey)
        };
    }

    AT.config = { DEFAULTS, MALSYNC_KEYS, load, parseListsConfig };
})();
