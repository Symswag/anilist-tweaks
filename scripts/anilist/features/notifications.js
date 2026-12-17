/* ==========================================================================
   NOTIFICATIONS (TOASTS)
   1. Fin de diffusion, pour les anime de la liste "notifList" :
      - VERT   : l'anime est complètement sorti
      - JAUNE  : dernier épisode dans moins de 6 h
      - ORANGE : dernier épisode dans moins de 24 h
      - ROUGE  : dernier épisode dans moins de 72 h
      Une notification fermée ne réapparaît pas le jour même (pour un même type).
      Un badge « VF » s'ajoute si la série Crunchyroll liée a un doublage français.
   2. Sorties VF Crunchyroll, pour les anime de la liste "crVfList" :
      - BLEU   : nouvel épisode en VF, pas encore vu d'après la progression AniList
      Le lien se fait par l'ID de série Crunchyroll présent dans les liens
      externes AniList. Une notification fermée ne revient qu'au prochain épisode.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, formatDuration } = AT.utils;

    const STORAGE_KEY = 'anilist_notifs_dismissed';
    const MAX_TOASTS = 5;
    const REFRESH_INTERVAL_MS = 60 * 1000;
    // Délai avant de redemander la VF d'une série (évite de boucler si Crunchyroll échoue)
    const VF_REQUEST_INTERVAL_MS = 60 * 60 * 1000;

    // Seuils (en secondes avant la diffusion du dernier épisode)
    const COUNTDOWN_LEVELS = [[6 * 3600, 'yellow'], [24 * 3600, 'orange'], [72 * 3600, 'red']];

    // Ordre de préférence quand plusieurs saisons partagent la même série Crunchyroll
    const STATUS_PRIORITY = ['CURRENT', 'REPEATING', 'PAUSED', 'PLANNING', 'DROPPED', 'COMPLETED'];

    let queue = [];
    const vfRequestedAt = new Map(); // ID de série Crunchyroll -> date de la dernière demande

    /* ---------- Mémoire des notifications fermées (localStorage d'anilist.co) ---------- */

    function readDismissed() {
        try {
            const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
            return parsed && typeof parsed === 'object' ? parsed : {};
        } catch {
            return {};
        }
    }

    function writeDismissed(dismissed) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(dismissed));
    }

    /**
     * Vrai si la notification a été fermée : définitivement pour une notification
     * `persistent` (sortie VF), sinon seulement pour aujourd'hui.
     */
    function isDismissed(dismissed, key, type, persistent) {
        const past = dismissed[key];
        if (!past || typeof past !== 'object') return false;
        if (persistent) return true;
        if (new Date(past.timestamp).toDateString() !== new Date().toDateString()) return false;
        // Une fois l'anime terminé (vert) fermé, plus rien ne s'affiche pour la journée
        // (toLowerCase : compatibilité avec les anciennes valeurs "GREEN", "RED"...)
        const pastType = String(past.type || '').toLowerCase();
        return pastType === 'green' || pastType === type;
    }

    function isNotifDismissed(dismissed, notif) {
        return isDismissed(dismissed, notif.key, notif.type, notif.persistent);
    }

    /** Supprime les entrées qui ne correspondent plus à aucune notification possible. */
    function pruneDismissed(validKeys) {
        const dismissed = readDismissed();
        const staleKeys = Object.keys(dismissed).filter(key => !validKeys.has(key));
        if (staleKeys.length) {
            staleKeys.forEach(key => delete dismissed[key]);
            writeDismissed(dismissed);
        }
        return dismissed;
    }

    /* ---------- Calcul : fin de diffusion ---------- */

    function computeAiringNotification(media) {
        if (media.status === 'FINISHED') {
            return { type: 'green', msg: 'Est complètement sorti !' };
        }

        const next = media.nextAiringEpisode;
        if (media.status !== 'RELEASING' || !next?.airingAt || next.episode !== media.episodes) return null;

        const secondsLeft = Math.max(0, next.airingAt - Date.now() / 1000);
        const level = COUNTDOWN_LEVELS.find(([max]) => secondsLeft <= max);
        return level ? { type: level[1], msg: `Dernier épisode dans ${formatDuration(secondsLeft)} !` } : null;
    }

    /** IDs des séries Crunchyroll présentes dans les liens externes AniList. */
    function crunchyrollSeriesIds(media) {
        if (!AT.crunchyrollApi) return [];
        return [...new Set((media.externalLinks || [])
            .map(link => AT.crunchyrollApi.seriesIdFromUrl(link.url))
            .filter(Boolean))];
    }

    /**
     * `seriesVf` : cache { [seriesId]: { vf } } ; `missing` reçoit les séries
     * à vérifier auprès de Crunchyroll.
     */
    function airingNotifications(list, seriesVf, missing) {
        const notifs = [];
        list.entries.forEach(({ media }) => {
            const result = computeAiringNotification(media);
            if (!result) return;

            const seriesIds = crunchyrollSeriesIds(media);
            seriesIds.forEach(id => {
                if (AT.crunchyrollApi.isSeriesStale(seriesVf[id])) missing.add(id);
            });

            notifs.push({
                key: String(media.id),
                href: `/anime/${media.id}`,
                title: media.title?.userPreferred || '',
                cover: media.coverImage?.medium,
                persistent: false,
                hasVf: seriesIds.some(id => seriesVf[id]?.vf === true),
                ...result
            });
        });
        return notifs;
    }

    /* ---------- Calcul : sorties VF Crunchyroll ---------- */

    /**
     * Numéro de l'épisode dans sa saison, comparable à la progression AniList.
     * Crunchyroll numérote parfois en absolu (Black Clover : épisode 178 = 8e de la
     * saison) : on prend alors le rang dans la saison. Sinon le numéro affiché
     * est plus sûr (le rang compte parfois un épisode récapitulatif en plus).
     */
    function episodeRank(release, media) {
        const number = Number(release.episodeNumber) || 0;
        const sequence = Number(release.sequenceNumber) || 0;
        if (!sequence) return number;
        if (!number) return sequence;
        const isSeasonNumber = media.episodes ? number <= media.episodes : number <= sequence;
        return isSeasonNumber ? number : sequence;
    }

    /** Parmi plusieurs saisons AniList d'une même série Crunchyroll, garde la plus pertinente. */
    function pickEntry(entries) {
        const rank = entry => {
            const index = STATUS_PRIORITY.indexOf(entry.status);
            return index < 0 ? STATUS_PRIORITY.length : index;
        };
        return [...entries].sort((a, b) => rank(a) - rank(b) || b.media.id - a.media.id)[0];
    }

    function vfNotifications(list, releases) {

        // Série Crunchyroll -> épisodes VF (du plus récent au plus ancien)
        const releasesBySeries = new Map();
        releases.forEach(release => {
            if (!releasesBySeries.has(release.seriesId)) releasesBySeries.set(release.seriesId, []);
            releasesBySeries.get(release.seriesId).push(release);
        });
        releasesBySeries.forEach(items => items.sort((a, b) => b.releasedAt - a.releasedAt));

        // Série Crunchyroll -> entrées de la liste surveillée
        const entriesBySeries = new Map();
        list.entries.forEach(entry => {
            crunchyrollSeriesIds(entry.media).forEach(seriesId => {
                if (!releasesBySeries.has(seriesId)) return;
                if (!entriesBySeries.has(seriesId)) entriesBySeries.set(seriesId, []);
                entriesBySeries.get(seriesId).push(entry);
            });
        });

        const notifs = [];
        entriesBySeries.forEach((entries, seriesId) => {
            const entry = pickEntry(entries);
            // Toutes les saisons de la liste sont terminées : rien à signaler
            if (entry.status === 'COMPLETED') return;

            const unseen = releasesBySeries.get(seriesId).filter(release => episodeRank(release, entry.media) > (entry.progress || 0));
            if (!unseen.length) return;

            // Le plus récemment sorti n'est pas forcément le plus avancé (ex. ép. 13-14
            // publiés après 15-16) : le numéro affiché et le lien suivent l'épisode le plus haut
            const latest = unseen[0];
            const furthest = unseen.reduce((best, release) =>
                episodeRank(release, entry.media) > episodeRank(best, entry.media) ? release : best);
            const furthestRank = episodeRank(furthest, entry.media);
            const ago = formatDuration((Date.now() - latest.releasedAt) / 1000);
            const msg = unseen.length > 1
                ? `${unseen.length} épisodes en VF (jusqu'à l'ép. ${furthestRank}) · il y a ${ago}`
                : `Épisode ${furthestRank} en VF · il y a ${ago}`;

            notifs.push({
                // La clé change à chaque nouvel épisode : une fermeture ne vaut que pour celui-ci
                key: `vf:${entry.media.id}:${latest.id}`,
                href: furthest.url,
                external: true,
                title: entry.media.title?.userPreferred || latest.seriesTitle,
                cover: entry.media.coverImage?.medium,
                type: 'vf',
                persistent: true,
                msg
            });
        });
        return notifs;
    }

    /* ---------- Affichage ---------- */

    function getContainer() {
        let container = document.getElementById('custom-toast-container');
        if (!container) {
            container = el('div', { id: 'custom-toast-container' });
            document.body.appendChild(container);
        }
        return container;
    }

    function findToast(key) {
        return document.querySelector(`.custom-toast[data-key="${CSS.escape(key)}"]`);
    }

    function activeToastCount() {
        return document.querySelectorAll('.custom-toast:not([data-closing])').length;
    }

    function closeToast(toast) {
        if (toast.dataset.closing) return;
        toast.dataset.closing = 'true';
        toast.classList.add('is-closing');
        setTimeout(() => {
            toast.remove();
            displayQueued();
        }, 300);
    }

    function setToastContent(toast, notif) {
        toast.className = `custom-toast ${notif.type}`;
        toast.dataset.type = notif.type;
        toast.querySelector('.toast-msg').textContent = notif.msg;
        toast.querySelector('.toast-vf').hidden = !notif.hasVf;
    }

    function createToast(notif) {
        const closeBtn = el('div', { className: 'toast-close', text: '×', attrs: { title: 'Fermer' } });
        const attrs = { href: notif.href };
        if (notif.external) Object.assign(attrs, { target: '_blank', rel: 'noopener noreferrer' });

        const toast = el('a', { attrs, dataset: { key: notif.key, persistent: notif.persistent ? '1' : '' } },
            el('img', { className: 'toast-cover', attrs: { src: notif.cover || '', alt: '' } }),
            el('div', { className: 'toast-content' },
                el('div', { className: 'toast-title' },
                    el('span', { className: 'toast-vf', text: 'VF', attrs: { title: 'Disponible en VF sur Crunchyroll' } }),
                    notif.title
                ),
                el('div', { className: 'toast-msg' })
            ),
            closeBtn
        );
        setToastContent(toast, notif);

        closeBtn.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            const dismissed = readDismissed();
            dismissed[notif.key] = { type: toast.dataset.type, timestamp: Date.now() };
            writeDismissed(dismissed);
            closeToast(toast);
        });
        return toast;
    }

    function displayQueued() {
        const dismissed = readDismissed();
        const container = getContainer();

        while (activeToastCount() < MAX_TOASTS && queue.length) {
            const notif = queue.shift();
            if (isNotifDismissed(dismissed, notif)) continue;

            const toast = createToast(notif);
            container.appendChild(toast);
            toast.animate(
                [{ opacity: 0, transform: 'translateX(50px)' }, { opacity: 1, transform: 'translateX(0)' }],
                { duration: 400, easing: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)' }
            );
        }
    }

    /**
     * Met à jour les toasts affichés et la file d'attente.
     * `validKeys` : clés encore pertinentes (les fermetures des autres sont oubliées).
     */
    function processNotifications(notifs, validKeys) {
        const dismissed = pruneDismissed(validKeys);

        notifs.forEach(notif => {
            const toast = findToast(notif.key);
            if (toast) {
                if (!toast.dataset.closing) setToastContent(toast, notif);
                return;
            }
            if (isNotifDismissed(dismissed, notif)) return;

            const queued = queue.find(item => item.key === notif.key);
            if (queued) Object.assign(queued, notif);
            else queue.push(notif);
        });

        displayQueued();
    }

    /** Synchronise les fermetures faites dans un autre onglet. */
    function onStorageChange(event) {
        if (event.key !== STORAGE_KEY) return;
        const dismissed = readDismissed();

        document.querySelectorAll('.custom-toast').forEach(toast => {
            if (isDismissed(dismissed, toast.dataset.key, toast.dataset.type, Boolean(toast.dataset.persistent))) {
                closeToast(toast);
            }
        });
        queue = queue.filter(notif => !isNotifDismissed(dismissed, notif));
    }

    /* ---------- Calendrier Crunchyroll ---------- */

    /**
     * Demande au service worker de vérifier la VF des séries inconnues
     * (une fois par heure au plus). La réponse arrive via chrome.storage.onChanged.
     */
    function requestSeriesVf(seriesIds) {
        const now = Date.now();
        const ids = [...seriesIds].filter(id => now - (vfRequestedAt.get(id) || 0) > VF_REQUEST_INTERVAL_MS);
        if (!ids.length) return;
        ids.forEach(id => vfRequestedAt.set(id, now));
        try {
            chrome.runtime.sendMessage({ type: 'at:cr-series-vf', seriesIds: ids }).catch(() => {});
        } catch {
            // Extension rechargée : ce content script n'a plus accès au runtime
        }
    }

    /**
     * Épisodes VF en cache (null s'ils n'ont jamais été chargés) ;
     * demande au service worker de les recharger s'ils sont anciens.
     */
    async function getVfReleases() {
        const api = AT.crunchyrollApi;
        const cache = await api.readCache();
        if (api.isStale(cache)) {
            // La réponse arrive via chrome.storage.onChanged
            try {
                chrome.runtime.sendMessage({ type: 'at:cr-calendar-refresh' }).catch(() => {});
            } catch {
                // Extension rechargée : ce content script n'a plus accès au runtime
            }
        }
        return cache ? cache.releases : null;
    }

    (AT.features ??= []).push({
        name: 'notifications',
        init(config) {
            const watchVf = Boolean(config.crVfList && AT.crunchyrollApi);
            if (!config.notifList && !watchVf) return;

            let running = false;
            let timer = null;

            /**
             * Extension rechargée ou mise à jour : ce content script reste dans l'onglet
             * mais n'a plus accès aux API chrome.*. On arrête tout sans erreur.
             */
            function contextLost() {
                if (chrome.runtime?.id) return false;
                clearInterval(timer);
                document.removeEventListener('visibilitychange', refresh);
                return true;
            }

            async function refresh() {
                if (contextLost()) return;
                if (running || document.visibilityState !== 'visible' || !document.body) return;
                running = true;
                try {
                    const collection = await AT.collection.get();
                    if (!collection) return;

                    const notifs = [];
                    const validKeys = new Set();

                    const airingList = config.notifList && collection.lists.find(l => l.name === config.notifList);
                    if (airingList) {
                        airingList.entries.forEach(entry => validKeys.add(String(entry.media.id)));
                        const { series } = AT.crunchyrollApi ? await AT.crunchyrollApi.readSeriesVf() : { series: {} };
                        const missing = new Set();
                        notifs.push(...airingNotifications(airingList, series, missing));
                        requestSeriesVf(missing);
                    }

                    const vfList = watchVf && collection.lists.find(l => l.name === config.crVfList);
                    if (vfList) {
                        const releases = await getVfReleases();
                        if (releases) {
                            const vfNotifs = vfNotifications(vfList, releases);
                            vfNotifs.forEach(notif => validKeys.add(notif.key));
                            notifs.push(...vfNotifs);
                        } else {
                            // Calendrier pas encore chargé : on conserve les fermetures VF existantes
                            Object.keys(readDismissed()).filter(key => key.startsWith('vf:')).forEach(key => validKeys.add(key));
                        }
                    }

                    processNotifications(notifs, validKeys);
                } catch (err) {
                    if (!contextLost()) console.error('[AniList Tweaks] Notifications :', err);
                } finally {
                    running = false;
                }
            }

            window.addEventListener('storage', onStorageChange);
            document.addEventListener('visibilitychange', refresh);
            if (AT.crunchyrollApi) {
                const { STORAGE_KEY: calendarKey, SERIES_KEY } = AT.crunchyrollApi;
                chrome.storage.onChanged.addListener((changes, area) => {
                    if (area !== 'local') return;
                    if ((watchVf && changes[calendarKey]) || (config.notifList && changes[SERIES_KEY])) refresh();
                });
            }
            // Recalcule les comptes à rebours ; la collection n'est rechargée que toutes les 2 h
            timer = setInterval(refresh, REFRESH_INTERVAL_MS);
            refresh();
        }
    });
})();
