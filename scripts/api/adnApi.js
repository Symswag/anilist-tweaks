/* ==========================================================================
   MODULE API ADN (Animation Digital Network)
   API publique du site (gw.api.animationdigitalnetwork.com), sans compte :
   chaque épisode indique ses langues ("vostf", "vf"), ce qui donne le nombre
   d'épisodes doublés par saison.
   AniList ne référence presque jamais ADN : la série est retrouvée par son titre.
   Le résultat est mis en cache par anime AniList dans chrome.storage.local.
   Utilisé par le service worker : aucune dépendance au DOM.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.adnApi) return;

    const API_URL = 'https://gw.api.animationdigitalnetwork.com';
    const SITE_URL = 'https://animationdigitalnetwork.com';
    const STORAGE_KEY = 'adnVf';
    const HOUR_MS = 60 * 60 * 1000;
    const DAY_MS = 24 * HOUR_MS;
    // Série en cours de diffusion ou de doublage : revérifiée toutes les heures
    const ACTIVE_MAX_AGE_MS = HOUR_MS;
    const MAX_AGE_MS = DAY_MS;
    // Série absente d'ADN : on ne recherche à nouveau qu'au bout d'une semaine
    const NOT_FOUND_MAX_AGE_MS = 7 * DAY_MS;
    const ACTIVE_WINDOW_MS = 14 * DAY_MS;
    // Actualisation manuelle : on ne revérifie pas ce qui vient de l'être (ni les séries absentes d'ADN)
    const FORCED_MAX_AGE_MS = 5 * 60 * 1000;

    async function getJson(path) {
        const response = await fetch(`${API_URL}${path}`, { credentials: 'omit' });
        if (!response.ok) throw new Error(`ADN indisponible (HTTP ${response.status})`);
        return response.json();
    }

    /** Titre comparable : minuscules, sans accents ni ponctuation. */
    function normalizeTitle(title) {
        return String(title || '')
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, '');
    }

    /** Série ADN dont le titre (ou titre original) correspond exactement à l'un des titres AniList. */
    async function findShow(titles) {
        const wanted = new Set(titles.map(normalizeTitle).filter(Boolean));
        if (!wanted.size) return null;

        for (const title of titles) {
            if (!title) continue;
            const params = new URLSearchParams({ search: title, limit: '10' });
            const { shows = [] } = await getJson(`/show/catalog?${params}`);
            const show = shows.find(item => wanted.has(normalizeTitle(item.title)) || wanted.has(normalizeTitle(item.originalTitle)));
            if (show) {
                return { id: show.id, title: show.title, url: show.url || `${SITE_URL}/video/${show.id}` };
            }
        }
        return null;
    }

    /**
     * Saisons de la série : épisodes disponibles, épisodes en VF, date du premier
     * épisode et dernier épisode doublé (pour les notifications de sortie VF).
     */
    async function fetchSeasons(showId) {
        const { videos = [] } = await getJson(`/video/show/${showId}?limit=-1&order=asc`);
        const bySeason = new Map();
        videos.forEach(video => {
            // Épisodes numérotés uniquement (pas les spéciaux, bandes-annonces…)
            const number = Number(video.shortNumber);
            if (!Number.isFinite(number) || video.type !== 'EPS') return;
            const key = String(video.season || '1');
            if (!bySeason.has(key)) bySeason.set(key, []);
            bySeason.get(key).push({ ...video, number });
        });

        let lastReleaseAt = 0;
        const seasons = [...bySeason.entries()].map(([season, items]) => {
            const dates = items.map(item => Date.parse(item.releaseDate)).filter(Number.isFinite);
            lastReleaseAt = Math.max(lastReleaseAt, ...dates);
            let latestVf = null;
            items.forEach((item, index) => {
                if (!(item.languages || []).includes('vf')) return;
                if (!latestVf || item.number >= latestVf.number) {
                    latestVf = {
                        id: item.id,
                        number: item.number,
                        // Rang dans la saison (certaines séries sont numérotées en absolu)
                        sequence: index + 1,
                        url: item.url || `${SITE_URL}${item.urlPath || ''}`,
                        releasedAt: Date.parse(item.releaseDate) || null
                    };
                }
            });
            return {
                number: Number(season) || null,
                total: items.length,
                vf: items.filter(item => (item.languages || []).includes('vf')).length,
                startsAt: dates.length ? Math.min(...dates) : null,
                latestVf
            };
        });
        return { seasons, lastReleaseAt };
    }

    /* ---------- Cache partagé (chrome.storage.local) ---------- */

    /** { media: { [mediaId]: { checkedAt, titlesKey, show, seasons, active } } } */
    async function readCache() {
        const { [STORAGE_KEY]: cache } = await chrome.storage.local.get(STORAGE_KEY);
        return { media: cache?.media && typeof cache.media === 'object' ? cache.media : {} };
    }

    function titlesKey(titles) {
        return titles.map(normalizeTitle).filter(Boolean).join('|');
    }

    function isStale(info, titles, force = false) {
        if (!info) return true;
        // Titres AniList modifiés : nouvelle recherche
        if (titles && info.titlesKey !== titlesKey(titles)) return true;
        const maxAge = !info.show ? NOT_FOUND_MAX_AGE_MS : force ? FORCED_MAX_AGE_MS : info.active ? ACTIVE_MAX_AGE_MS : MAX_AGE_MS;
        return Date.now() - (info.checkedAt || 0) > maxAge;
    }

    /**
     * Met à jour les anime demandés ([{ id, titles }]) dont les données sont trop anciennes.
     * Ne lève jamais d'exception : un anime en échec sera retenté au prochain appel.
     */
    async function refresh(medias, { force = false } = {}) {
        const cache = await readCache();
        // Oubli des anime qui ne sont plus demandés depuis un mois
        Object.keys(cache.media).forEach(id => {
            if (Date.now() - (cache.media[id]?.checkedAt || 0) > 30 * DAY_MS) delete cache.media[id];
        });
        const todo = (medias || []).filter(media => media?.id && isStale(cache.media[media.id], media.titles || [], force));
        if (!todo.length) return cache;

        for (const media of todo) {
            const previous = cache.media[media.id];
            try {
                const show = previous?.show && previous.titlesKey === titlesKey(media.titles)
                    ? previous.show
                    : await findShow(media.titles || []);
                const entry = { checkedAt: Date.now(), titlesKey: titlesKey(media.titles || []), show, seasons: [], active: false };

                if (show) {
                    const { seasons, lastReleaseAt } = await fetchSeasons(show.id);
                    entry.seasons = seasons;
                    entry.active = Date.now() - lastReleaseAt < ACTIVE_WINDOW_MS
                        || seasons.some(season => season.vf > 0 && season.vf < season.total);

                    // Date à laquelle la VF du dernier épisode doublé a été vue pour la première fois
                    // (ADN ne donne que la date de sortie de la VOSTF)
                    seasons.forEach(season => {
                        if (!season.latestVf) return;
                        const before = previous?.seasons?.find(item => item.number === season.number)?.latestVf;
                        season.latestVf.vfSince = before?.id === season.latestVf.id
                            ? before.vfSince
                            : previous?.show ? Date.now() : season.latestVf.releasedAt;
                    });
                }
                cache.media[media.id] = entry;
            } catch {
                break; // API indisponible : inutile d'insister pour les autres
            }
        }

        await chrome.storage.local.set({ [STORAGE_KEY]: cache });
        return cache;
    }

    AT.adnApi = { STORAGE_KEY, readCache, isStale, refresh, normalizeTitle };
})();
