/* ==========================================================================
   MODULE API ANILIST (GraphQL)
   Toutes les requêtes et mutations AniList passent par ce fichier.
   Utilisé par les content scripts et par le popup.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.anilistApi) return;

    const ENDPOINT = 'https://graphql.anilist.co';

    /* ==========================================================================
       1. REQUÊTES GRAPHQL
       ========================================================================== */

    // Média (public) + entrée de liste de l'utilisateur connecté (null si non connecté)
    const MEDIA_QUERY = `
    query ($mediaId: Int) {
        Media(id: $mediaId) {
            id
            idMal
            type
            episodes
            status
            averageScore
            season
            seasonYear
            genres
            title { userPreferred romaji english native }
            coverImage { large medium }
            externalLinks { url site }
            nextAiringEpisode { episode timeUntilAiring airingAt }
            mediaListEntry {
                id
                status
                progress
                repeat
                score(format: POINT_100)
                customLists
            }
        }
    }`;

    // Utilisateur connecté (nécessite un token)
    const VIEWER_QUERY = `
    query {
        Viewer {
            id
            name
            mediaListOptions {
                animeList { customLists sectionOrder }
            }
        }
    }`;

    const USER_ID_QUERY = `
    query ($userName: String) {
        User(name: $userName) { id }
    }`;

    const LIST_ACTIVITIES_QUERY = `
    query ($userId: Int) {
        Page(page: 1, perPage: 15) {
            activities(userId: $userId, type: MEDIA_LIST, sort: ID_DESC) {
                ... on ListActivity {
                    id
                    status
                    progress
                    createdAt
                    media { id title { userPreferred } }
                }
            }
        }
    }`;

    const USER_COLLECTION_QUERY = `
    query ($userName: String) {
        MediaListCollection(userName: $userName, type: ANIME) {
            lists {
                name
                isCustomList
                entries {
                    mediaId
                    status
                    progress
                    score(format: POINT_100)
                    media {
                        id
                        idMal
                        status
                        episodes
                        title { userPreferred romaji english native }
                        startDate { year month day }
                        coverImage { medium }
                        nextAiringEpisode { episode timeUntilAiring airingAt }
                        externalLinks { url }
                    }
                }
            }
        }
    }`;

    const SAVE_ENTRY_MUTATION = `
    mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int, $scoreRaw: Int, $repeat: Int, $customLists: [String]) {
        SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, scoreRaw: $scoreRaw, repeat: $repeat, customLists: $customLists) {
            id
            status
            progress
            score(format: POINT_100)
            repeat
            customLists
        }
    }`;

    /* ==========================================================================
       2. TOKEN & CACHE
       ========================================================================== */

    // Cache mémoire des promesses (dédoublonnage des requêtes simultanées)
    const cache = new Map();
    let tokenPromise = null;

    function getToken() {
        tokenPromise ??= chrome.storage.sync.get({ anilistToken: '' }).then(items => items.anilistToken || '');
        return tokenPromise;
    }

    // Si le token change (connexion / déconnexion), on repart de zéro
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.anilistToken) {
            tokenPromise = null;
            cache.clear();
        }
    });

    /** Vide le cache (une clé, ou tout le cache et le token mémorisé). */
    function clearCache(key = null) {
        if (key) {
            cache.delete(key);
            return;
        }
        cache.clear();
        tokenPromise = null;
    }

    /* ==========================================================================
       3. EXÉCUTION GRAPHQL
       ========================================================================== */

    class AniListError extends Error {
        constructor(message, status) {
            super(message);
            this.name = 'AniListError';
            this.status = status;
        }
    }

    async function rawRequest(query, variables, token) {
        const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;

        const response = await fetch(ENDPOINT, {
            method: 'POST',
            headers,
            body: JSON.stringify({ query, variables })
        });

        let json = null;
        try { json = await response.json(); } catch { /* corps non JSON */ }

        if (!response.ok || json?.errors) {
            const message = json?.errors?.[0]?.message || `Erreur HTTP ${response.status}`;
            throw new AniListError(message, response.status);
        }
        return json.data;
    }

    /**
     * Exécute une requête GraphQL.
     * auth : 'optional' (token envoyé s'il existe, nouvel essai anonyme s'il est refusé),
     *        'required' (erreur si pas de token) ou 'none'.
     */
    function execute(query, variables = {}, { cacheKey = null, auth = 'optional' } = {}) {
        if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey);

        const promise = (async () => {
            const token = auth === 'none' ? '' : await getToken();
            if (auth === 'required' && !token) throw new AniListError('Aucun token AniList configuré.', 401);

            try {
                return await rawRequest(query, variables, token);
            } catch (err) {
                // Token expiré/invalide : on retente sans authentification pour les données publiques
                const tokenRejected = err.status === 401 || /token/i.test(err.message);
                if (auth === 'optional' && token && tokenRejected) {
                    console.warn('[AniList API] Token refusé, nouvel essai anonyme.');
                    return rawRequest(query, variables, '');
                }
                throw err;
            }
        })();

        if (cacheKey) {
            cache.set(cacheKey, promise);
            // En cas d'échec, on libère le cache pour permettre une nouvelle tentative
            promise.catch(() => cache.delete(cacheKey));
        }
        return promise;
    }

    /* ==========================================================================
       4. MÉTHODES PUBLIQUES
       ========================================================================== */

    /** Données d'un média (+ entrée de liste du viewer si connecté). */
    async function getMedia(mediaId, { fresh = false } = {}) {
        const id = Number(mediaId);
        if (!id) return null;
        const cacheKey = `media_${id}`;
        if (fresh) clearCache(cacheKey);
        const data = await execute(MEDIA_QUERY, { mediaId: id }, { cacheKey });
        return data?.Media || null;
    }

    /** Profil de l'utilisateur connecté (nom + options de listes). */
    async function getViewer() {
        const data = await execute(VIEWER_QUERY, {}, { cacheKey: 'viewer', auth: 'required' });
        return data?.Viewer || null;
    }

    async function getUserId(userName) {
        if (!userName) return null;
        const data = await execute(USER_ID_QUERY, { userName }, { cacheKey: `user_${userName.toLowerCase()}`, auth: 'none' });
        return data?.User?.id ?? null;
    }

    /** Dernières activités de liste d'un utilisateur (jamais mises en cache). */
    async function getRecentListActivities(userId) {
        if (!userId) return [];
        const data = await execute(LIST_ACTIVITIES_QUERY, { userId }, { auth: 'none' });
        return (data?.Page?.activities || []).filter(Boolean);
    }

    /** Collection complète (listes) d'un utilisateur. */
    async function getUserCollection(userName, { fresh = false } = {}) {
        if (!userName) return null;
        const cacheKey = `collection_${userName.toLowerCase()}`;
        if (fresh) clearCache(cacheKey);
        const data = await execute(USER_COLLECTION_QUERY, { userName }, { cacheKey });
        return data?.MediaListCollection || null;
    }

    /** Crée / met à jour l'entrée de liste d'un média (nécessite un token). */
    async function saveMediaListEntry(mediaId, payload) {
        const data = await execute(
            SAVE_ENTRY_MUTATION,
            { mediaId: Number(mediaId), ...payload },
            { auth: 'required' }
        );
        // Les données en cache de ce média ne sont plus à jour
        clearCache(`media_${Number(mediaId)}`);
        return data?.SaveMediaListEntry || null;
    }

    AT.anilistApi = {
        getMedia,
        getViewer,
        getUserId,
        getRecentListActivities,
        getUserCollection,
        saveMediaListEntry,
        clearCache
    };
})();
