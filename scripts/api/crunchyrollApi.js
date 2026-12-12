/* ==========================================================================
   MODULE API CRUNCHYROLL (calendrier des sorties VF)
   Mêmes requêtes que la page https://www.crunchyroll.com/fr/releasecalendar :
   un jeton anonyme (client "cr_web") puis /content/v2/discover/browse.
   Le résultat, réduit aux épisodes en audio français, est mis en cache dans
   chrome.storage.local pour être lu par les notifications sur anilist.co.
   Utilisé par le service worker (background.js) et par le content script
   de crunchyroll.com : aucune dépendance au DOM.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.crunchyrollApi) return;

    const BASE_URL = 'https://www.crunchyroll.com';
    // Identifiant client anonyme du site web (cxApiParams.anonClientId)
    const ANON_CLIENT_ID = 'cr_web';
    const STORAGE_KEY = 'crCalendar';
    const PAGE_SIZE = 100;
    const MAX_PAGES = 10;
    const WINDOW_DAYS = 7;
    const DAY_MS = 24 * 60 * 60 * 1000;
    const MAX_AGE_MS = 60 * 60 * 1000;
    const AUDIO_LOCALE = 'fr-FR';
    // Langues audio des séries (VF disponible ou non), revérifiées chaque jour
    const SERIES_KEY = 'crSeriesVf';
    const SERIES_MAX_AGE_MS = 24 * 60 * 60 * 1000;
    const SERIES_BATCH = 50;

    let token = null;      // { value, expiresAt }
    let refreshing = null; // Promesse du rafraîchissement en cours

    /* ---------- Jeton anonyme ---------- */

    async function getToken() {
        if (token && token.expiresAt > Date.now()) return token.value;

        const response = await fetch(`${BASE_URL}/auth/v1/token`, {
            method: 'POST',
            credentials: 'include',
            headers: {
                Authorization: `Basic ${btoa(`${ANON_CLIENT_ID}:`)}`,
                'Content-Type': 'application/x-www-form-urlencoded'
            },
            body: 'grant_type=client_id'
        });
        if (!response.ok) throw new Error(`Jeton Crunchyroll refusé (HTTP ${response.status})`);

        const data = await response.json();
        if (!data.access_token) throw new Error('Jeton Crunchyroll absent de la réponse');
        // Marge d'une minute avant l'expiration annoncée
        token = { value: data.access_token, expiresAt: Date.now() + ((data.expires_in || 300) - 60) * 1000 };
        return token.value;
    }

    /* ---------- Calendrier ---------- */

    /** Date de sortie réelle : les dates en 9998 signifient "jamais" (ex. sortie gratuite). */
    function releaseDate(meta) {
        for (const value of [meta.premium_available_date, meta.availability_starts, meta.episode_air_date]) {
            const time = value ? Date.parse(value) : NaN;
            if (Number.isFinite(time) && new Date(time).getUTCFullYear() < 9000) return time;
        }
        return null;
    }

    /** Version compacte d'un épisode, ou null s'il n'est pas en VF. */
    function toRelease(item) {
        const meta = item.episode_metadata;
        if (!meta || meta.audio_locale !== AUDIO_LOCALE || !meta.series_id) return null;
        const releasedAt = releaseDate(meta);
        if (!releasedAt) return null;

        return {
            id: item.id,
            seriesId: meta.series_id,
            seriesTitle: meta.series_title || '',
            seasonTitle: meta.season_title || '',
            seasonNumber: meta.season_number ?? null,
            episode: meta.episode || String(meta.episode_number ?? ''),
            episodeNumber: meta.episode_number ?? null,
            // Rang de l'épisode dans sa saison (ex. Black Clover : épisode 178 = 8e de la saison)
            sequenceNumber: meta.sequence_number ?? null,
            releasedAt,
            url: `${BASE_URL}/fr/watch/${item.id}/${item.slug_title || ''}`
        };
    }

    /** Épisodes VF sortis pendant les `days` derniers jours. */
    async function fetchFrenchReleases(days = WINDOW_DAYS) {
        const accessToken = await getToken();
        const toDate = Date.now();
        const fromDate = toDate - days * DAY_MS;
        const releases = [];
        let fetched = 0;

        for (let page = 0; page < MAX_PAGES; page++) {
            const params = new URLSearchParams({
                type: 'episode',
                sort_by: 'newly_added',
                n: String(PAGE_SIZE),
                start: String(page * PAGE_SIZE),
                from_date: String(fromDate),
                to_date: String(toDate),
                locale: 'fr-FR'
            });
            const response = await fetch(`${BASE_URL}/content/v2/discover/browse?${params}`, {
                credentials: 'include',
                headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (response.status === 401) token = null; // Jeton expiré : redemandé au prochain essai
            if (!response.ok) throw new Error(`Calendrier Crunchyroll indisponible (HTTP ${response.status})`);

            const data = await response.json();
            const items = data.data || [];
            fetched += items.length;
            items.forEach(item => {
                const release = toRelease(item);
                if (release) releases.push(release);
            });
            if (items.length < PAGE_SIZE || fetched >= (data.total || 0)) break;
        }

        // Dédoublonnage (un même épisode peut apparaître sur deux pages)
        return [...new Map(releases.map(release => [release.id, release])).values()];
    }

    /* ---------- Cache partagé (chrome.storage.local) ---------- */

    async function readCache() {
        const { [STORAGE_KEY]: cache } = await chrome.storage.local.get(STORAGE_KEY);
        return cache && Array.isArray(cache.releases) ? cache : null;
    }

    function isStale(cache) {
        return !cache || Date.now() - (cache.fetchedAt || 0) > MAX_AGE_MS;
    }

    /**
     * Recharge le calendrier si le cache a plus d'une heure (ou si `force`).
     * Ne lève jamais d'exception : l'erreur est enregistrée dans le cache.
     */
    function refresh({ force = false } = {}) {
        refreshing ??= (async () => {
            const cache = await readCache();
            if (!force && !isStale(cache)) return cache;
            try {
                const releases = await fetchFrenchReleases();
                const fresh = { fetchedAt: Date.now(), releases, error: null };
                await chrome.storage.local.set({ [STORAGE_KEY]: fresh });
                return fresh;
            } catch (err) {
                console.warn('[AniList Tweaks] Calendrier Crunchyroll :', err);
                // Garde les anciennes données, mais retente seulement dans 15 min
                const failed = {
                    fetchedAt: Date.now() - MAX_AGE_MS + 15 * 60 * 1000,
                    releases: cache?.releases || [],
                    error: String(err.message || err)
                };
                await chrome.storage.local.set({ [STORAGE_KEY]: failed });
                return failed;
            }
        })().finally(() => { refreshing = null; });
        return refreshing;
    }

    /* ---------- VF disponible par série ---------- */

    /** Séries dont la VF est connue : { series: { [id]: { vf, checkedAt } }, wanted: [ids] }. */
    async function readSeriesVf() {
        const { [SERIES_KEY]: cache } = await chrome.storage.local.get(SERIES_KEY);
        return {
            series: cache?.series && typeof cache.series === 'object' ? cache.series : {},
            wanted: Array.isArray(cache?.wanted) ? cache.wanted : []
        };
    }

    function isSeriesStale(info) {
        return !info || Date.now() - (info.checkedAt || 0) > SERIES_MAX_AGE_MS;
    }

    /** Langues audio des séries demandées : { [id]: true/false } (VF présente ou non). */
    async function fetchSeriesVf(seriesIds) {
        const accessToken = await getToken();
        const result = {};
        for (let i = 0; i < seriesIds.length; i += SERIES_BATCH) {
            const ids = seriesIds.slice(i, i + SERIES_BATCH);
            const response = await fetch(`${BASE_URL}/content/v2/cms/objects/${ids.join(',')}?locale=fr-FR`, {
                credentials: 'include',
                headers: { Authorization: `Bearer ${accessToken}` }
            });
            if (response.status === 401) token = null;
            if (!response.ok) throw new Error(`Séries Crunchyroll indisponibles (HTTP ${response.status})`);

            const data = await response.json();
            (data.data || []).forEach(item => {
                const locales = item.series_metadata?.audio_locales || item.audio_locales || [];
                result[String(item.id).toUpperCase()] = locales.includes(AUDIO_LOCALE);
            });
            // Série introuvable (retirée du catalogue) : pas de VF
            ids.forEach(id => { result[id] ??= false; });
        }
        return result;
    }

    /**
     * Vérifie les séries inconnues ou vérifiées il y a plus de 24 h.
     * En cas d'échec, les IDs restent dans `wanted` pour que la page
     * crunchyroll.com (qui passe Cloudflare) fasse la vérification.
     */
    async function refreshSeriesVf(seriesIds) {
        const cache = await readSeriesVf();
        const ids = [...new Set((seriesIds || []).map(id => String(id).toUpperCase()))]
            .filter(id => isSeriesStale(cache.series[id]));
        if (!ids.length) return cache;

        try {
            const found = await fetchSeriesVf(ids);
            const checkedAt = Date.now();
            Object.entries(found).forEach(([id, vf]) => { cache.series[id] = { vf, checkedAt }; });
            cache.wanted = cache.wanted.filter(id => !(id in found));
        } catch (err) {
            console.warn('[AniList Tweaks] VF des séries Crunchyroll :', err);
            cache.wanted = [...new Set([...cache.wanted, ...ids])];
        }
        await chrome.storage.local.set({ [SERIES_KEY]: cache });
        return cache;
    }

    /** Extrait l'ID de série d'une URL Crunchyroll ("/series/GRE50KV36/..."). */
    function seriesIdFromUrl(url) {
        const match = String(url || '').match(/crunchyroll\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?series\/(G[A-Z0-9]+)/i);
        return match ? match[1].toUpperCase() : null;
    }

    AT.crunchyrollApi = {
        STORAGE_KEY,
        WINDOW_DAYS,
        fetchFrenchReleases,
        readCache,
        isStale,
        refresh,
        seriesIdFromUrl,
        SERIES_KEY,
        readSeriesVf,
        isSeriesStale,
        refreshSeriesVf
    };
})();
