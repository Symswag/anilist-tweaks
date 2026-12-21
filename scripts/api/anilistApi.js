/* ==========================================================================
   MODULE API ANILIST (GraphQL)
   Toutes les requêtes et mutations AniList passent par ce fichier.
   Le nombre de requêtes par minute est limité par AniList : les opérations
   demandées presque en même temps sont regroupées dans une seule requête HTTP.
   Utilisé par les content scripts et par le popup.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.anilistApi) return;

    const ENDPOINT = 'https://graphql.anilist.co';

    /* ==========================================================================
       1. OPÉRATIONS GRAPHQL
       Chaque opération est un champ racine (field) avec le type de ses variables
       (types) : c'est ce qui permet d'en regrouper plusieurs dans une requête.
       ========================================================================== */

    // Média (public) + entrée de liste de l'utilisateur connecté (null si non connecté)
    const MEDIA = {
        types: { mediaId: 'Int' },
        field: `Media(id: $mediaId) {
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
    }`
    };

    // Utilisateur connecté (nécessite un token)
    const VIEWER = {
        types: {},
        field: `Viewer {
        id
        name
        mediaListOptions {
            animeList { customLists sectionOrder }
        }
    }`
    };

    const USER_ID = {
        types: { userName: 'String' },
        field: `User(name: $userName) { id }`
    };

    // mediaListEntry évite de redemander chaque média pour connaître ses listes personnalisées
    const LIST_ACTIVITIES = {
        types: { userId: 'Int' },
        field: `Page(page: 1, perPage: 15) {
        activities(userId: $userId, type: MEDIA_LIST, sort: ID_DESC) {
            ... on ListActivity {
                id
                status
                progress
                createdAt
                media { id title { userPreferred } mediaListEntry { customLists } }
            }
        }
    }`
    };

    const USER_COLLECTION = {
        types: { userName: 'String' },
        field: `MediaListCollection(userName: $userName, type: ANIME) {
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
    }`
    };

    const SAVE_ENTRY = {
        mutation: true,
        types: { mediaId: 'Int', status: 'MediaListStatus', progress: 'Int', scoreRaw: 'Int', repeat: 'Int', customLists: '[String]' },
        field: `SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress, scoreRaw: $scoreRaw, repeat: $repeat, customLists: $customLists) {
        id
        status
        progress
        score(format: POINT_100)
        repeat
        customLists
    }`
    };

    /* ==========================================================================
       2. TOKEN & CACHE
       ========================================================================== */

    // Cache mémoire des promesses (dédoublonnage des requêtes simultanées)
    const cache = new Map();

    // Caches partagés entre les onglets (chrome.storage.local)
    const COLLECTION_KEY = 'anilistCollection'; // Rempli par AT.collection
    const USER_ID_KEY = 'anilistUserId';
    let tokenPromise = null;

    function getToken() {
        tokenPromise ??= chrome.storage.sync.get({ anilistToken: '' }).then(items => items.anilistToken || '');
        return tokenPromise;
    }

    // Si le token change (connexion / déconnexion), on repart de zéro
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && changes.anilistToken) {
            clearCache();
            chrome.storage.local.remove(COLLECTION_KEY).catch(() => {});
        }
    });

    /** Vide le cache mémoire et le token mémorisé. */
    function clearCache() {
        cache.clear();
        tokenPromise = null;
    }

    /* ==========================================================================
       3. EXÉCUTION GROUPÉE
       ========================================================================== */

    // Attente avant l'envoi, pour laisser les autres modules ajouter leurs opérations
    const BATCH_DELAY_MS = 50;

    const queues = { query: [], mutation: [] };

    class AniListError extends Error {
        constructor(message, status, errors = []) {
            super(message);
            this.name = 'AniListError';
            this.status = status;
            this.errors = errors;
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
            throw new AniListError(message, response.status, json?.errors || []);
        }
        return json.data;
    }

    /**
     * Assemble les opérations en un seul document. Chacune reçoit un alias (r0, r1…)
     * et tient sur une ligne : la ligne d'une erreur désigne donc l'opération fautive.
     */
    function buildDocument(kind, jobs) {
        const declarations = [];
        const variables = {};
        const fields = jobs.map(({ operation, values }, i) => {
            Object.entries(operation.types).forEach(([name, type]) => {
                if (values[name] === undefined) return;
                declarations.push(`$${name}_${i}: ${type}`);
                variables[`${name}_${i}`] = values[name];
            });
            // Une variable non fournie n'est pas déclarée : on retire aussi son argument
            const field = operation.field
                .replace(/(\w+): \$(\w+)(, )?/g, (_, arg, name, comma = '') =>
                    values[name] === undefined ? '' : `${arg}: $${name}_${i}${comma}`)
                .replace(/, \)/, ')')
                .replace(/\s+/g, ' ');
            return `r${i}: ${field}`;
        });
        const signature = declarations.length ? `(${declarations.join(', ')})` : '';
        return { query: `${kind} ${signature} {\n${fields.join('\n')}\n}`, variables };
    }

    /** Opérations désignées par les erreurs d'AniList (la première est à la ligne 2). */
    function findFailedJobs(err, jobs) {
        const failed = new Map();
        (err.errors || []).forEach(error => {
            const job = jobs[(error.locations?.[0]?.line ?? 0) - 2];
            if (job) failed.set(job, new AniListError(error.message, error.status ?? err.status));
        });
        return failed;
    }

    /** Envoie des opérations en une requête et règle la promesse de chacune. */
    async function sendBatch(kind, jobs, token) {
        if (!jobs.length) return;
        try {
            const { query, variables } = buildDocument(kind, jobs);
            const data = await rawRequest(query, variables, token);
            jobs.forEach((job, i) => job.resolve(data?.[`r${i}`] ?? null));
        } catch (err) {
            const failed = findFailedJobs(err, jobs);

            // Token expiré/invalide : on retente sans authentification pour les données publiques
            if (token && !failed.size && /token/i.test(err.message)) {
                console.warn('[AniList API] Token refusé, nouvel essai anonyme.');
                tokenPromise = Promise.resolve(''); // Inutile de le renvoyer aux prochaines requêtes
                jobs.filter(job => job.authRequired).forEach(job => job.reject(err));
                return sendBatch(kind, jobs.filter(job => !job.authRequired), '');
            }

            // Une seule erreur annule tout le lot côté AniList : on relance les autres opérations ensemble
            // (sans risque pour les sauvegardes, qui réécrivent les mêmes valeurs)
            if (failed.size) {
                failed.forEach((error, job) => job.reject(error));
                return sendBatch(kind, jobs.filter(job => !failed.has(job)), token);
            }

            // Erreur interne sans coupable connu (souvent la collection, plus lourde) : chacune sa chance
            if (err.status >= 500 && jobs.length > 1) {
                await Promise.all(jobs.map(job => sendBatch(kind, [job], token)));
                return;
            }

            // Limite atteinte, réseau, panne persistante : inutile d'insister
            jobs.forEach(job => job.reject(err));
        }
    }

    function enqueue(job) {
        const kind = job.operation.mutation ? 'mutation' : 'query';
        const queue = queues[kind];
        queue.push(job);
        if (queue.length > 1) return; // Envoi déjà programmé
        setTimeout(async () => {
            const token = await getToken().catch(() => '');
            const jobs = queue.splice(0);
            const allowed = jobs.filter(item => token || !item.authRequired);
            jobs.filter(item => !allowed.includes(item))
                .forEach(item => item.reject(new AniListError('Aucun token AniList valide.', 401)));
            sendBatch(kind, allowed, token);
        }, BATCH_DELAY_MS);
    }

    /**
     * Demande une opération, envoyée avec celles demandées au même moment.
     * Renvoie le contenu du champ racine. Le token est envoyé s'il existe ;
     * authRequired : erreur s'il est absent ou refusé.
     */
    function execute(operation, values = {}, { cacheKey = null, authRequired = false } = {}) {
        if (cacheKey && cache.has(cacheKey)) return cache.get(cacheKey);

        const promise = new Promise((resolve, reject) => {
            enqueue({ operation, values, authRequired, resolve, reject });
        });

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
    async function getMedia(mediaId) {
        const id = Number(mediaId);
        if (!id) return null;
        return execute(MEDIA, { mediaId: id }, { cacheKey: `media_${id}` });
    }

    /** Profil de l'utilisateur connecté (nom + options de listes). */
    async function getViewer() {
        return execute(VIEWER, {}, { cacheKey: 'viewer', authRequired: true });
    }

    /** Identifiant d'un utilisateur : il ne change jamais, on le garde donc entre les pages. */
    async function getUserId(userName) {
        if (!userName) return null;
        const name = userName.toLowerCase();
        const { [USER_ID_KEY]: saved } = await chrome.storage.local.get(USER_ID_KEY);
        if (saved?.name === name) return saved.id;

        const user = await execute(USER_ID, { userName }, { cacheKey: `user_${name}` });
        if (!user?.id) return null;
        await chrome.storage.local.set({ [USER_ID_KEY]: { name, id: user.id } });
        return user.id;
    }

    /** Dernières activités de liste d'un utilisateur (jamais mises en cache). */
    async function getRecentListActivities(userId) {
        if (!userId) return [];
        const page = await execute(LIST_ACTIVITIES, { userId });
        return (page?.activities || []).filter(Boolean);
    }

    /** Collection complète (listes) d'un utilisateur. Requête lourde : passer par AT.collection, qui la met en cache. */
    async function getUserCollection(userName) {
        if (!userName) return null;
        return execute(USER_COLLECTION, { userName });
    }

    /** Crée / met à jour l'entrée de liste d'un média (nécessite un token). */
    async function saveMediaListEntry(mediaId, payload) {
        const id = Number(mediaId);
        const entry = await execute(SAVE_ENTRY, { mediaId: id, ...payload }, { authRequired: true });
        // Les données en cache de ce média et de la collection ne sont plus à jour
        cache.delete(`media_${id}`);
        await chrome.storage.local.remove(COLLECTION_KEY).catch(() => {});
        return entry;
    }

    AT.anilistApi = {
        COLLECTION_KEY,
        getMedia,
        getViewer,
        getUserId,
        getRecentListActivities,
        getUserCollection,
        saveMediaListEntry,
        clearCache
    };
})();
