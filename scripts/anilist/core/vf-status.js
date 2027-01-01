/* ==========================================================================
   ÉTAT DE LA VF D'UN ANIME (Crunchyroll, ADN, Netflix)
   Lit les caches remplis par le service worker et, pour chaque plateforme,
   retrouve la saison qui correspond à l'anime AniList (par sa date de début)
   afin de dire si la VF est complète, en cours (8/12) ou absente.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.vfStatus) return;

    // Délai avant de redemander les données d'un anime (évite de boucler en cas d'échec)
    const REQUEST_INTERVAL_MS = 30 * 60 * 1000;
    // Écart toléré entre le début AniList et le premier épisode de la saison
    const SEASON_MATCH_TOLERANCE_MS = 120 * 24 * 60 * 60 * 1000;

    const PLATFORMS = {
        crunchyroll: 'Crunchyroll',
        adn: 'ADN',
        netflix: 'Netflix'
    };

    const requestedAt = new Map(); // "plateforme:id" -> date de la dernière demande

    /* ---------- Identifiants par plateforme ---------- */

    /** `caches` : résultat de readCaches(), nécessaire pour les anciens liens sans identifiant. */
    function crunchyrollIds(media, caches) {
        if (!AT.crunchyrollApi) return [];
        return [...new Set((media.externalLinks || [])
            .map(link => AT.crunchyrollApi.seriesIdFromUrl(link.url, caches.crunchyrollSlugs))
            .filter(Boolean))];
    }

    function netflixIds(media) {
        return [...new Set((media.externalLinks || [])
            .map(link => String(link.url || '').match(/netflix\.com\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?title\/(\d+)/i)?.[1])
            .filter(Boolean))];
    }

    function titles(media) {
        const { english, romaji, native } = media.title || {};
        return [...new Set([english, romaji, native].filter(Boolean))];
    }

    function startTime(media) {
        const { year, month, day } = media.startDate || {};
        return year ? Date.UTC(year, (month || 1) - 1, day || 1) : null;
    }

    /* ---------- Caches ---------- */

    async function readCaches() {
        const keys = ['crSeriesVf', 'crCalendar', 'adnVf', 'netflixVf'];
        const data = await chrome.storage.local.get(keys);
        return {
            crunchyroll: data.crSeriesVf?.series || {},
            crunchyrollSlugs: data.crCalendar?.slugs || {},
            adn: data.adnVf?.media || {},
            netflix: data.netflixVf?.titles || {}
        };
    }

    /** Vrai si un changement de chrome.storage concerne l'état de la VF. */
    function isVfChange(changes) {
        return Boolean(changes.crSeriesVf || changes.adnVf || changes.netflixVf);
    }

    /**
     * Demande au service worker les données manquantes ou anciennes.
     * `options.adnOnly` : seule ADN est utile (détection des sorties VF).
     * `options.force` : revérifie aussi les données récentes (actualisation manuelle).
     * La promesse se termine quand le service worker a fini.
     */
    async function request(medias, caches, options = {}) {
        const now = Date.now();
        const force = Boolean(options.force);
        const due = key => {
            if (!force && now - (requestedAt.get(key) || 0) < REQUEST_INTERVAL_MS) return false;
            requestedAt.set(key, now);
            return true;
        };
        const message = { type: 'at:vf-refresh', force, crunchyroll: [], netflix: [], adn: [] };

        medias.forEach(media => {
            if (!options.adnOnly) {
                crunchyrollIds(media, caches).forEach(id => {
                    if ((force || AT.crunchyrollApi.isSeriesStale(caches.crunchyroll[id])) && due(`cr:${id}`)) message.crunchyroll.push(id);
                });
                netflixIds(media).forEach(id => {
                    const info = caches.netflix[id];
                    const stale = force || !info || now - (info.checkedAt || 0) > 24 * 60 * 60 * 1000;
                    if (stale && due(`nf:${id}`)) message.netflix.push(id);
                });
            }
            // ADN : toujours recherché par le titre (AniList ne référence presque jamais ADN)
            const info = caches.adn[media.id];
            if ((force || isAdnStale(info)) && due(`adn:${media.id}`)) {
                message.adn.push({ id: media.id, titles: titles(media) });
            }
        });

        if (!message.crunchyroll.length && !message.netflix.length && !message.adn.length) return;
        try {
            await chrome.runtime.sendMessage(message);
        } catch {
            // Service worker indisponible, ou extension rechargée (plus d'accès au runtime)
        }
    }

    /** Mêmes durées que AT.adnApi (qui n'est pas chargé sur anilist.co). */
    function isAdnStale(info) {
        if (!info) return true;
        const hour = 60 * 60 * 1000;
        const maxAge = !info.show ? 7 * 24 * hour : info.active ? hour : 24 * hour;
        return Date.now() - (info.checkedAt || 0) > maxAge;
    }

    /* ---------- Saison correspondant à l'anime ---------- */

    /**
     * Parmi les saisons d'une série, celle qui correspond à l'anime AniList :
     * la plus proche de sa date de début, sinon la seule, sinon celle qui a
     * le même nombre d'épisodes.
     */
    function matchSeason(seasons, media) {
        const candidates = (seasons || []).filter(season => season.total > 0);
        if (!candidates.length) return null;

        const start = startTime(media);
        if (start) {
            const dated = candidates.filter(season => season.startsAt);
            const closest = dated.reduce((best, season) =>
                !best || Math.abs(season.startsAt - start) < Math.abs(best.startsAt - start) ? season : best, null);
            if (closest && Math.abs(closest.startsAt - start) <= SEASON_MATCH_TOLERANCE_MS) return closest;
        }
        if (candidates.length === 1) return candidates[0];
        if (media.episodes) {
            const same = candidates.filter(season => season.total === media.episodes);
            if (same.length === 1) return same[0];
        }
        return null;
    }

    /**
     * État de la VF pour une saison :
     * - complete : anime terminé et tous ses épisodes sont doublés
     * - uptodate : anime en cours, tous les épisodes déjà sortis sont doublés
     * - partial  : une partie seulement (vf / target)
     * - none     : aucun épisode doublé
     */
    function seasonState(season, media) {
        const finished = media.status === 'FINISHED';
        // Anime terminé : on vise tous ses épisodes ; en cours : ceux déjà sortis sur la plateforme
        const target = finished ? Math.max(media.episodes || 0, season.total) : season.total;
        if (!season.vf) return { state: 'none', vf: 0, target };
        if (season.vf >= target) return { state: finished ? 'complete' : 'uptodate', vf: season.vf, target };
        return { state: 'partial', vf: season.vf, target };
    }

    /* ---------- État par plateforme ---------- */

    function crunchyrollStatus(media, caches) {
        return crunchyrollIds(media, caches).map(id => {
            const info = caches.crunchyroll[id];
            const url = `https://www.crunchyroll.com/fr/series/${id}`;
            if (!info || !Array.isArray(info.seasons)) return { platform: 'crunchyroll', url, state: 'pending' };
            const season = matchSeason(info.seasons, media);
            if (season) return { platform: 'crunchyroll', url, ...seasonState(season, media) };
            return { platform: 'crunchyroll', url, state: info.vf ? 'available' : 'none' };
        });
    }

    function adnStatus(media, caches) {
        const info = caches.adn[media.id];
        if (!info) return [];
        if (!info.show) return []; // Pas sur ADN
        const url = info.show.url;
        const season = matchSeason(info.seasons, media);
        if (season) return [{ platform: 'adn', url, ...seasonState(season, media) }];
        const anyVf = info.seasons.some(item => item.vf > 0);
        return [{ platform: 'adn', url, state: anyVf ? 'available' : 'none' }];
    }

    function netflixStatus(media, caches) {
        return netflixIds(media).map(id => {
            const info = caches.netflix[id];
            const url = `https://www.netflix.com/fr/title/${id}`;
            if (!info) return { platform: 'netflix', url, state: 'pending' };
            // Titre indisponible dans le pays de l'utilisateur
            if (info.vf === null) return null;
            return { platform: 'netflix', url, state: info.vf ? 'available' : 'none' };
        }).filter(Boolean);
    }

    const STATE_RANK = { complete: 0, uptodate: 1, partial: 2, available: 3, none: 4, pending: 5 };

    /**
     * État de la VF d'un anime sur toutes les plateformes connues :
     * { platforms: [{ platform, name, url, state, vf, target }], best }
     * `best` : la plateforme la plus avancée (VF complète > à jour > en cours > disponible > absente).
     */
    function forMedia(media, caches) {
        const platforms = [
            ...crunchyrollStatus(media, caches),
            ...adnStatus(media, caches),
            ...netflixStatus(media, caches)
        ].map(item => ({ ...item, name: PLATFORMS[item.platform] }));

        const best = [...platforms].sort((a, b) =>
            STATE_RANK[a.state] - STATE_RANK[b.state] || (b.vf || 0) - (a.vf || 0))[0] || null;
        return { platforms, best };
    }

    /** Texte court d'un état : « VF complète », « VF à jour (8) », « VF 8/12 », « VF », « Pas de VF ». */
    function label(item) {
        switch (item.state) {
            case 'complete': return 'VF complète';
            case 'uptodate': return `VF à jour (${item.vf})`;
            case 'partial': return `VF ${item.vf}/${item.target}`;
            case 'available': return 'VF';
            case 'none': return 'Pas de VF';
            default: return 'VF…';
        }
    }

    AT.vfStatus = { PLATFORMS, readCaches, isVfChange, request, forMedia, matchSeason, label, crunchyrollIds, netflixIds };
})();
