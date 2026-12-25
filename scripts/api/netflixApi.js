/* ==========================================================================
   MODULE NETFLIX (VF disponible ou non)
   Netflix n'a pas d'API publique : la page publique d'un titre
   (www.netflix.com/fr/title/<id>, sans être connecté) liste ses langues audio
   dans la section « Audio ». On n'obtient donc qu'un oui / non, pas le nombre
   d'épisodes doublés. Le catalogue est celui du pays de l'utilisateur.
   Utilisé par le service worker : aucune dépendance au DOM.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.netflixApi) return;

    const STORAGE_KEY = 'netflixVf';
    const DAY_MS = 24 * 60 * 60 * 1000;
    const MAX_AGE_MS = DAY_MS;
    // Échec (page modifiée, réseau…) : nouvel essai dans 6 h
    const ERROR_MAX_AGE_MS = 6 * 60 * 60 * 1000;
    // Actualisation manuelle : on ne revérifie pas ce qui vient de l'être
    const FORCED_MAX_AGE_MS = 5 * 60 * 1000;

    /** Extrait l'ID de titre d'une URL Netflix ("/title/81736884"). */
    function titleIdFromUrl(url) {
        const match = String(url || '').match(/netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(\d+)/i);
        return match ? match[1] : null;
    }

    /**
     * true / false selon la présence du français dans les langues audio,
     * null si le titre n'est pas disponible dans le pays de l'utilisateur.
     */
    async function fetchHasVf(titleId) {
        // Sans cookies : un utilisateur connecté serait redirigé vers l'application
        const response = await fetch(`https://www.netflix.com/fr/title/${titleId}`, { credentials: 'omit' });
        if (response.status === 404) return null;
        if (!response.ok) throw new Error(`Netflix indisponible (HTTP ${response.status})`);

        const html = await response.text();
        const match = html.match(/>\s*Audio\s*<\/h4>\s*<span[^>]*>([^<]+)</i);
        if (!match) {
            // Page de titre sans section Audio : titre absent du catalogue local
            if (!/\/title\//.test(response.url)) return null;
            throw new Error('Section « Audio » introuvable sur la page Netflix');
        }
        return match[1].split(',').some(language => /fran[çc]ais(?!\s*\(canada)|french(?!\s*\(canad)/i.test(language));
    }

    /* ---------- Cache partagé (chrome.storage.local) ---------- */

    /** { titles: { [titleId]: { vf: true|false|null, checkedAt, error } } } */
    async function readCache() {
        const { [STORAGE_KEY]: cache } = await chrome.storage.local.get(STORAGE_KEY);
        return { titles: cache?.titles && typeof cache.titles === 'object' ? cache.titles : {} };
    }

    function isStale(info, force = false) {
        if (!info) return true;
        const maxAge = force ? FORCED_MAX_AGE_MS : info.error ? ERROR_MAX_AGE_MS : MAX_AGE_MS;
        return Date.now() - (info.checkedAt || 0) > maxAge;
    }

    /** Met à jour les titres demandés dont les données sont trop anciennes. Ne lève jamais d'exception. */
    async function refresh(titleIds, { force = false } = {}) {
        const cache = await readCache();
        Object.keys(cache.titles).forEach(id => {
            if (Date.now() - (cache.titles[id]?.checkedAt || 0) > 30 * DAY_MS) delete cache.titles[id];
        });
        const ids = [...new Set((titleIds || []).map(String))].filter(id => isStale(cache.titles[id], force));
        if (!ids.length) return cache;

        for (const id of ids) {
            try {
                cache.titles[id] = { vf: await fetchHasVf(id), checkedAt: Date.now(), error: null };
            } catch (err) {
                cache.titles[id] = { vf: cache.titles[id]?.vf ?? null, checkedAt: Date.now(), error: String(err.message || err) };
            }
        }
        await chrome.storage.local.set({ [STORAGE_KEY]: cache });
        return cache;
    }

    AT.netflixApi = { STORAGE_KEY, titleIdFromUrl, readCache, isStale, refresh };
})();
