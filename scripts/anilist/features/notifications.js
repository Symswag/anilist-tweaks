/* ==========================================================================
   NOTIFICATIONS (TOASTS) pour les anime de la liste "notifList" :
   - VERT   : l'anime est complètement sorti
   - JAUNE  : dernier épisode dans moins de 6 h
   - ORANGE : dernier épisode dans moins de 24 h
   - ROUGE  : dernier épisode dans moins de 72 h
   Une notification fermée ne réapparaît pas le jour même (pour un même type).
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, formatDuration } = AT.utils;

    const STORAGE_KEY = 'anilist_notifs_dismissed';
    const MAX_TOASTS = 5;
    const REFRESH_INTERVAL_MS = 60 * 1000;

    // Seuils (en secondes avant la diffusion du dernier épisode)
    const COUNTDOWN_LEVELS = [[6 * 3600, 'yellow'], [24 * 3600, 'orange'], [72 * 3600, 'red']];

    let queue = [];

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

    /** Vrai si la notification de ce type a été fermée aujourd'hui. */
    function isDismissedToday(dismissed, id, type) {
        const past = dismissed[id];
        if (!past || typeof past !== 'object') return false;
        if (new Date(past.timestamp).toDateString() !== new Date().toDateString()) return false;
        // Une fois l'anime terminé (vert) fermé, plus rien ne s'affiche pour la journée
        // (toLowerCase : compatibilité avec les anciennes valeurs "GREEN", "RED"...)
        const pastType = String(past.type || '').toLowerCase();
        return pastType === 'green' || pastType === type;
    }

    /** Supprime les entrées qui ne sont plus dans la liste surveillée. */
    function pruneDismissed(validIds) {
        const dismissed = readDismissed();
        const staleKeys = Object.keys(dismissed).filter(key => !validIds.has(Number(key)));
        if (staleKeys.length) {
            staleKeys.forEach(key => delete dismissed[key]);
            writeDismissed(dismissed);
        }
        return dismissed;
    }

    /* ---------- Calcul des notifications ---------- */

    function computeNotification(media) {
        if (media.status === 'FINISHED') {
            return { type: 'green', msg: 'Est complètement sorti !' };
        }

        const next = media.nextAiringEpisode;
        if (media.status !== 'RELEASING' || !next?.airingAt || next.episode !== media.episodes) return null;

        const secondsLeft = Math.max(0, next.airingAt - Date.now() / 1000);
        const level = COUNTDOWN_LEVELS.find(([max]) => secondsLeft <= max);
        return level ? { type: level[1], msg: `Dernier épisode dans ${formatDuration(secondsLeft)} !` } : null;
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

    function findToast(id) {
        return document.querySelector(`.custom-toast[data-media-id="${id}"]`);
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
    }

    function createToast(notif) {
        const closeBtn = el('div', { className: 'toast-close', text: '×', attrs: { title: 'Fermer' } });
        const toast = el('a', { attrs: { href: `/anime/${notif.id}` }, dataset: { mediaId: String(notif.id) } },
            el('img', { className: 'toast-cover', attrs: { src: notif.cover || '', alt: '' } }),
            el('div', { className: 'toast-content' },
                el('div', { className: 'toast-title', text: notif.title }),
                el('div', { className: 'toast-msg' })
            ),
            closeBtn
        );
        setToastContent(toast, notif);

        closeBtn.addEventListener('click', event => {
            event.preventDefault();
            event.stopPropagation();
            const dismissed = readDismissed();
            dismissed[notif.id] = { type: toast.dataset.type, timestamp: Date.now() };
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
            if (isDismissedToday(dismissed, notif.id, notif.type)) continue;

            const toast = createToast(notif);
            container.appendChild(toast);
            toast.animate(
                [{ opacity: 0, transform: 'translateX(50px)' }, { opacity: 1, transform: 'translateX(0)' }],
                { duration: 400, easing: 'cubic-bezier(0.175, 0.885, 0.32, 1.275)' }
            );
        }
    }

    function processList(list) {
        const dismissed = pruneDismissed(new Set(list.entries.map(entry => entry.media.id)));

        list.entries.forEach(({ media }) => {
            const result = computeNotification(media);
            if (!result) return;

            const notif = {
                id: media.id,
                title: media.title?.userPreferred || '',
                cover: media.coverImage?.medium,
                ...result
            };

            const toast = findToast(notif.id);
            if (toast) {
                if (!toast.dataset.closing) setToastContent(toast, notif);
                return;
            }
            if (isDismissedToday(dismissed, notif.id, notif.type)) return;

            const queued = queue.find(item => item.id === notif.id);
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
            if (isDismissedToday(dismissed, toast.dataset.mediaId, toast.dataset.type)) closeToast(toast);
        });
        queue = queue.filter(notif => !isDismissedToday(dismissed, notif.id, notif.type));
    }

    (AT.features ??= []).push({
        name: 'notifications',
        init(config) {
            if (!config.notifList) return;

            let running = false;
            async function refresh() {
                if (running || document.visibilityState !== 'visible' || !document.body) return;
                running = true;
                try {
                    const collection = await AT.collection.get();
                    const list = collection?.lists.find(l => l.name === config.notifList);
                    if (list) processList(list);
                } catch (err) {
                    console.error('[AniList Tweaks] Notifications :', err);
                } finally {
                    running = false;
                }
            }

            window.addEventListener('storage', onStorageChange);
            document.addEventListener('visibilitychange', refresh);
            // Recalcule les comptes à rebours ; la collection n'est rechargée que toutes les 2 h
            setInterval(refresh, REFRESH_INTERVAL_MS);
            refresh();
        }
    });
})();
