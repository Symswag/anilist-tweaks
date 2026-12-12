/* ==========================================================================
   COLLECTION ANILIST DE L'UTILISATEUR (partagée par les cartes et les notifs)
   Mise en cache 2 h, puis rechargée à la demande suivante.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.collection) return;

    const MAX_AGE_MS = 2 * 60 * 60 * 1000;

    let config = null;
    let fetchedAt = 0;
    let userNamePromise = null;
    let lastCollection = null;
    let lastResult = null;

    /** Pseudo configuré, sinon celui du compte connecté (token). */
    function resolveUserName() {
        if (config.anilistUsername) return Promise.resolve(config.anilistUsername);
        if (!config.anilistToken) return Promise.resolve(null);
        userNamePromise ??= AT.anilistApi.getViewer()
            .then(viewer => viewer?.name || null)
            .catch(() => null);
        return userNamePromise;
    }

    /**
     * Renvoie { lists, customListMap } où customListMap associe un mediaId
     * aux listes colorées (listsConfig) qui le contiennent. null si indisponible.
     */
    async function get() {
        if (!config) return null;
        const userName = await resolveUserName();
        if (!userName) return null;

        const fresh = Date.now() - fetchedAt > MAX_AGE_MS;
        if (fresh) fetchedAt = Date.now();

        let collection;
        try {
            collection = await AT.anilistApi.getUserCollection(userName, { fresh });
        } catch (err) {
            fetchedAt = 0; // Nouvel essai au prochain appel
            console.error('[AniList Tweaks] Collection indisponible :', err);
            return null;
        }

        // Même collection qu'au dernier appel : résultat déjà calculé
        if (collection && collection === lastCollection) return lastResult;

        const lists = collection?.lists || [];
        const customListMap = new Map();
        config.listsConfig.forEach(listConfig => {
            const list = lists.find(l => l.name === listConfig.name);
            list?.entries.forEach(entry => {
                if (!customListMap.has(entry.mediaId)) customListMap.set(entry.mediaId, []);
                customListMap.get(entry.mediaId).push(listConfig);
            });
        });

        lastCollection = collection;
        lastResult = { lists, customListMap };
        return lastResult;
    }

    AT.collection = {
        configure(newConfig) { config = newConfig; },
        get
    };
})();
