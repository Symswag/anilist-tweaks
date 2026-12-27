/* ==========================================================================
   COLLECTION ANILIST DE L'UTILISATEUR (partagée par les cartes et les notifs)
   Gardée 2 h en mémoire, puis rechargée à la demande suivante. Une copie dans
   chrome.storage.local évite de la redemander à chaque page ou onglet ouvert.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.collection) return;

    const MAX_AGE_MS = 2 * 60 * 60 * 1000;
    // Plus court : une page rechargée doit refléter assez vite les changements faits sur AniList
    const SHARED_MAX_AGE_MS = 15 * 60 * 1000;
    // Pause après un échec : get() est appelé à chaque mutation du DOM
    const RETRY_DELAY_MS = 60 * 1000;

    let config = null;
    let userNamePromise = null;
    let current = null;     // { fetchedAt, result }
    let loading = null;     // Chargement en cours, partagé par tous les appelants
    let failedAt = 0;
    const movedEntries = new Map(); // mediaId -> entrée changée de liste, retrouvée si on annule

    /** Pseudo configuré, sinon celui du compte connecté (token). */
    function resolveUserName() {
        if (config.anilistUsername) return Promise.resolve(config.anilistUsername);
        if (!config.anilistToken) return Promise.resolve(null);
        userNamePromise ??= AT.anilistApi.getViewer()
            .then(viewer => viewer?.name || null)
            .catch(() => null);
        return userNamePromise;
    }

    /** Listes réellement utilisées par l'extension (les autres ne sont pas conservées). */
    function wantedListNames() {
        return new Set([
            config.notifList,
            config.crVfList,
            ...config.listsConfig.map(list => list.name),
            ...config.transferRules.flatMap(rule => rule.from)
        ].filter(Boolean));
    }

    /** Copie partagée, si elle est récente et correspond à la configuration actuelle. */
    async function readShared(signature) {
        const key = AT.anilistApi.COLLECTION_KEY;
        const { [key]: shared } = await chrome.storage.local.get(key);
        const valid = shared?.signature === signature && Date.now() - shared.fetchedAt < SHARED_MAX_AGE_MS;
        return valid ? shared : null;
    }

    function buildResult(lists) {
        const customListMap = new Map();
        config.listsConfig.forEach(listConfig => {
            const list = lists.find(l => l.name === listConfig.name);
            list?.entries.forEach(entry => {
                if (!customListMap.has(entry.mediaId)) customListMap.set(entry.mediaId, []);
                customListMap.get(entry.mediaId).push(listConfig);
            });
        });
        return { lists, customListMap };
    }

    async function load({ force = false } = {}) {
        const userName = await resolveUserName();
        if (!userName) return null;

        const wanted = wantedListNames();
        const signature = JSON.stringify([userName.toLowerCase(), ...wanted]);

        let shared = force ? null : await readShared(signature);
        if (!shared) {
            const collection = await AT.anilistApi.getUserCollection(userName);
            const lists = (collection?.lists || []).filter(list => wanted.has(list.name));
            shared = { signature, fetchedAt: Date.now(), lists };
            // Non bloquant : sans copie partagée, la prochaine page refera simplement la requête
            chrome.storage.local.set({ [AT.anilistApi.COLLECTION_KEY]: shared })
                .catch(() => {});
        }
        current = { fetchedAt: shared.fetchedAt, result: buildResult(shared.lists) };
        return current.result;
    }

    /**
     * Renvoie { lists, customListMap } où customListMap associe un mediaId
     * aux listes colorées (listsConfig) qui le contiennent. null si indisponible.
     * `lists` ne contient que les listes choisies dans la configuration.
     */
    function get() {
        if (!config) return Promise.resolve(null);
        if (current && Date.now() - current.fetchedAt < MAX_AGE_MS) return Promise.resolve(current.result);
        if (Date.now() - failedAt < RETRY_DELAY_MS) return Promise.resolve(null);

        loading ??= load()
            .catch(err => {
                failedAt = Date.now();
                AT.notify.error(err, { title: 'Impossible de charger tes listes' });
                return null;
            })
            .finally(() => { loading = null; });
        return loading;
    }

    /** Recharge les listes depuis AniList sans tenir compte des copies. Lève une erreur en cas d'échec. */
    async function reload() {
        return config ? load({ force: true }) : null;
    }

    /**
     * Reporte en mémoire un changement de listes personnalisées déjà enregistré sur AniList,
     * pour ne pas relire toute la collection à chaque transfert.
     */
    function setCustomLists(mediaId, names) {
        if (!current) return;
        const { lists } = current.result;
        const entry = lists.flatMap(list => list.entries).find(item => item.mediaId === mediaId) || movedEntries.get(mediaId);
        if (!entry) return;
        movedEntries.set(mediaId, entry);

        const wanted = wantedListNames();
        const updated = lists.map(list => {
            if (!list.isCustomList) return list;
            const entries = list.entries.filter(item => item.mediaId !== mediaId);
            return { ...list, entries: names.includes(list.name) ? [...entries, entry] : entries };
        });
        // AniList ne renvoie pas les listes vides : l'anime est peut-être le premier de la sienne
        names.filter(name => wanted.has(name) && !lists.some(list => list.isCustomList && list.name === name))
            .forEach(name => updated.push({ name, isCustomList: true, entries: [entry] }));
        current = { ...current, result: buildResult(updated) };
    }

    AT.collection = {
        configure(newConfig) { config = newConfig; },
        resolveUserName,
        get,
        reload,
        setCustomLists
    };
})();
