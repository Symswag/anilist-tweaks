/* ==========================================================================
   MODULE API CRUNCHYROLL (calendrier des sorties VF + VF par saison)
   Mêmes requêtes que la page https://www.crunchyroll.com/fr/releasecalendar :
   un jeton anonyme (client "cr_web") puis /content/v2/discover/browse.
   Le résultat, réduit aux épisodes en audio français, est mis en cache dans
   chrome.storage.local pour être lu par les notifications sur anilist.co.
   Le nombre d'épisodes doublés de chaque saison permet de dire si la VF
   d'un anime est complète ou encore en cours.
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
    // VF en cours de sortie : revérifiée toutes les 3 h
    const SERIES_DUBBING_MAX_AGE_MS = 3 * 60 * 60 * 1000;
    // Actualisation manuelle : on ne revérifie pas ce qui vient de l'être
    const FORCED_MAX_AGE_MS = 5 * 60 * 1000;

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

    /**
     * Calendrier des `days` derniers jours :
     * - releases : épisodes sortis en VF
     * - slugs : { [nom dans l'URL]: seriesId } de toutes les séries du calendrier,
     *   pour reconnaître les anciens liens sans identifiant (cf. seriesIdFromUrl)
     */
    async function fetchCalendar(days = WINDOW_DAYS) {
        const accessToken = await getToken();
        const toDate = Date.now();
        const fromDate = toDate - days * DAY_MS;
        const releases = [];
        const slugs = {};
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
                const { series_slug_title: slug, series_id: seriesId } = item.episode_metadata || {};
                if (slug && seriesId) slugs[slug.toLowerCase()] = seriesId;
                const release = toRelease(item);
                if (release) releases.push(release);
            });
            if (items.length < PAGE_SIZE || fetched >= (data.total || 0)) break;
        }

        // Dédoublonnage (un même épisode peut apparaître sur deux pages)
        return { releases: [...new Map(releases.map(release => [release.id, release])).values()], slugs };
    }

    /* ---------- Cache partagé (chrome.storage.local) ---------- */

    async function readCache() {
        const { [STORAGE_KEY]: cache } = await chrome.storage.local.get(STORAGE_KEY);
        return cache && Array.isArray(cache.releases) ? cache : null;
    }

    function isStale(cache) {
        // Ancien format (sans les noms d'URL des séries) : à recharger
        return !cache || !cache.slugs || Date.now() - (cache.fetchedAt || 0) > MAX_AGE_MS;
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
                const { releases, slugs } = await fetchCalendar();
                // Les noms déjà connus sont gardés : une série quitte le calendrier, pas son lien AniList
                const fresh = { fetchedAt: Date.now(), releases, slugs: { ...cache?.slugs, ...slugs }, error: null };
                await chrome.storage.local.set({ [STORAGE_KEY]: fresh });
                return fresh;
            } catch (err) {
                // Garde les anciennes données, mais retente seulement dans 15 min
                const failed = {
                    fetchedAt: Date.now() - MAX_AGE_MS + 15 * 60 * 1000,
                    releases: cache?.releases || [],
                    slugs: cache?.slugs || {},
                    error: String(err.message || err)
                };
                await chrome.storage.local.set({ [STORAGE_KEY]: failed });
                return failed;
            }
        })().finally(() => { refreshing = null; });
        return refreshing;
    }

    /* ---------- VF par série et par saison ---------- */

    /**
     * Séries dont la VF est connue :
     * { series: { [id]: { vf, seasons: [{ id, title, number, total, vf, startsAt }], checkedAt } }, wanted: [ids] }.
     * `total` : épisodes disponibles dans la saison, `vf` : ceux qui ont un doublage français.
     */
    async function readSeriesVf() {
        const { [SERIES_KEY]: cache } = await chrome.storage.local.get(SERIES_KEY);
        return {
            series: cache?.series && typeof cache.series === 'object' ? cache.series : {},
            wanted: Array.isArray(cache?.wanted) ? cache.wanted : []
        };
    }

    /** Une VF en cours de sortie est revérifiée plus souvent qu'une VF terminée (ou absente). */
    function isSeriesStale(info, force = false) {
        // Ancien format (sans le détail des saisons) : à recharger
        if (!info || !Array.isArray(info.seasons)) return true;
        const dubbing = info.seasons.some(season => season.vf > 0 && season.vf < season.total);
        const maxAge = force ? FORCED_MAX_AGE_MS : dubbing ? SERIES_DUBBING_MAX_AGE_MS : SERIES_MAX_AGE_MS;
        return Date.now() - (info.checkedAt || 0) > maxAge;
    }

    async function getJson(path, accessToken) {
        const response = await fetch(`${BASE_URL}${path}`, {
            credentials: 'include',
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        if (response.status === 401) token = null;
        // Série retirée du catalogue
        if (response.status === 404) return { data: [] };
        if (!response.ok) throw new Error(`Séries Crunchyroll indisponibles (HTTP ${response.status})`);
        return response.json();
    }

    function hasFrenchAudio(episode) {
        return episode.audio_locale === AUDIO_LOCALE
            || (episode.versions || []).some(version => version.audio_locale === AUDIO_LOCALE);
    }

    /**
     * Saisons d'une série avec leur nombre d'épisodes en VF.
     * Crunchyroll renvoie les saisons en version originale ; chaque épisode liste
     * ses versions audio, ce qui permet de compter les épisodes doublés.
     */
    async function fetchSeriesSeasons(seriesId, accessToken) {
        const { data: seasons = [] } = await getJson(`/content/v2/cms/series/${seriesId}/seasons?locale=fr-FR`, accessToken);
        const result = [];
        for (const season of seasons) {
            // Ancien format : les doublages sont des saisons à part, liées à la VO par `versions`
            const original = (season.versions || []).find(version => version.original);
            if (original && original.guid !== season.id) continue;
            // Saison doublée sans lien vers sa VO : ses épisodes sont déjà comptés dans la VO
            if (!original && season.audio_locale === AUDIO_LOCALE && seasons.length > 1) continue;

            const { data: episodes = [] } = await getJson(`/content/v2/cms/seasons/${season.id}/episodes?locale=fr-FR`, accessToken);
            const dates = episodes
                .map(episode => Date.parse(episode.episode_air_date || episode.premium_available_date || ''))
                .filter(Number.isFinite);
            result.push({
                id: season.id,
                title: season.title || '',
                number: season.season_number ?? null,
                total: episodes.length,
                vf: episodes.filter(hasFrenchAudio).length,
                startsAt: dates.length ? Math.min(...dates) : null
            });
        }
        return result;
    }

    /**
     * Vérifie les séries inconnues ou dont les données sont trop anciennes.
     * En cas d'échec, les IDs restent dans `wanted` pour que la page
     * crunchyroll.com (qui passe Cloudflare) fasse la vérification.
     */
    async function refreshSeriesVf(seriesIds, { force = false } = {}) {
        const cache = await readSeriesVf();
        const ids = [...new Set((seriesIds || []).map(id => String(id).toUpperCase()))]
            .filter(id => isSeriesStale(cache.series[id], force));
        if (!ids.length) return cache;

        try {
            const accessToken = await getToken();
            for (const id of ids) {
                const seasons = await fetchSeriesSeasons(id, accessToken);
                cache.series[id] = { vf: seasons.some(season => season.vf > 0), seasons, checkedAt: Date.now() };
                cache.wanted = cache.wanted.filter(wantedId => wantedId !== id);
            }
        } catch {
            cache.wanted = [...new Set([...cache.wanted, ...ids.filter(id => isSeriesStale(cache.series[id]))])];
        }
        await chrome.storage.local.set({ [SERIES_KEY]: cache });
        return cache;
    }

    /**
     * ID de série d'une URL Crunchyroll ("/series/GRE50KV36/...").
     * AniList garde aussi d'anciens liens sans identifiant ("/aoashi"), retrouvés grâce
     * aux `slugs` du calendrier. Un lien plus long ("/aoashi/episode-1-...") désigne un
     * épisode, pas la série : il est ignoré.
     */
    function seriesIdFromUrl(url, slugs = {}) {
        const match = String(url || '').match(/crunchyroll\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?series\/(G[A-Z0-9]+)/i);
        if (match) return match[1].toUpperCase();
        const legacy = String(url || '').match(/crunchyroll\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?([a-z0-9-]+)\/?(?:[?#].*)?$/i);
        const slug = legacy?.[1].toLowerCase();
        return slug && Object.hasOwn(slugs, slug) ? slugs[slug] : null;
    }

    AT.crunchyrollApi = {
        STORAGE_KEY,
        WINDOW_DAYS,
        fetchCalendar,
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
