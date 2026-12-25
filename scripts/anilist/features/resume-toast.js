/* ==========================================================================
   RAPPEL DU DERNIER ANIME REGARDÉ (page de profil de l'utilisateur)
   En arrivant sur son profil, un petit pop-up rappelle le dernier anime
   regardé, uniquement s'il n'est pas terminé (ni abandonné).
   Indépendant du centre de notifications : rien n'y est enregistré.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, daysSince, formatDuration, plural } = AT.utils;

    const TOAST_ID = 'at-resume-toast';
    const DISPLAY_MS = 10000;
    const PLAY_ICON = 'M8 5v14l11-7z';

    // Statuts des activités AniList
    const WATCH_ACTIVITIES = new Set(['watched episode', 'rewatched episode', 'completed', 'rewatched']);
    const ENDED_ACTIVITIES = new Set(['completed', 'rewatched', 'dropped']);
    // Statuts des entrées de liste
    const ENDED_ENTRIES = new Set(['COMPLETED', 'DROPPED']);

    /** Pseudo du profil affiché (page d'aperçu seulement, pas ses onglets), sinon null. */
    function profileName(path) {
        const match = path.match(/^\/user\/([^/]+)\/?$/);
        return match ? decodeURIComponent(match[1]).toLowerCase() : null;
    }

    /** Dernier anime regardé { media, progress, watchedAt }, ou null s'il est terminé ou abandonné. */
    function findUnfinished(activities) {
        const last = activities.find(activity => activity.media && WATCH_ACTIVITIES.has(activity.status));
        if (!last) return null;

        const { media } = last;
        // Il a pu être abandonné depuis le dernier épisode vu : on regarde aussi son activité la plus récente
        const latest = activities.find(activity => activity.media?.id === media.id);
        const entry = media.mediaListEntry; // null sans token
        if (ENDED_ACTIVITIES.has(last.status) || ENDED_ACTIVITIES.has(latest.status)) return null;
        if (ENDED_ENTRIES.has(entry?.status)) return null;

        // Plusieurs épisodes d'affilée sont regroupés par AniList : « 21 - 22 »
        const progress = entry?.progress || Number(String(last.progress ?? '').split('-').pop()) || 0;
        if (media.episodes && progress >= media.episodes) return null;
        return { media, progress, watchedAt: last.createdAt * 1000 };
    }

    function watchedLabel(watchedAt) {
        const days = daysSince(watchedAt);
        if (days <= 0) return "aujourd'hui";
        return days === 1 ? 'hier' : `il y a ${plural(days, 'jour')}`;
    }

    /** Épisode à regarder ensuite, ou temps restant avant sa sortie. */
    function nextLabel(media, progress) {
        const next = progress + 1;
        const airing = media.nextAiringEpisode;
        if (!airing || next < airing.episode) return `À suivre : épisode ${next}`;
        return `À jour, épisode ${airing.episode} dans ${formatDuration(airing.airingAt - Date.now() / 1000)}`;
    }

    function buildToast({ media, progress, watchedAt }) {
        const total = media.episodes ? ` / ${media.episodes}` : '';
        const toast = el('div', { className: 'at-toast at-resume-toast', id: TOAST_ID },
            el('a', { className: 'at-resume-link', attrs: { href: `/anime/${media.id}` } },
                el('div', { className: 'at-resume-cover' },
                    el('img', { attrs: { src: media.coverImage?.large || '', alt: '' } })
                ),
                el('div', { className: 'at-toast-body' },
                    el('div', { className: 'at-resume-label', text: 'Dernier anime regardé' }),
                    el('div', { className: 'at-toast-title', text: media.title.userPreferred }),
                    el('div', { className: 'at-toast-message', text: `Épisode ${progress}${total}, vu ${watchedLabel(watchedAt)}` }),
                    el('div', { className: 'at-resume-next' },
                        el('span', { className: 'at-resume-play', html: svgIcon(PLAY_ICON) }),
                        nextLabel(media, progress)
                    )
                ),
                // Nombre d'épisodes inconnu : pas de barre de progression
                media.episodes && el('div', {
                    className: 'at-resume-progress',
                    style: { '--at-resume-ratio': progress / media.episodes }
                })
            ),
            el('button', {
                className: 'at-toast-close',
                text: '×',
                attrs: { type: 'button', 'aria-label': 'Fermer' },
                on: { click: () => toast.remove() }
            })
        );
        return toast;
    }

    async function showIfUnfinished(name) {
        const isStillHere = () => profileName(location.pathname) === name;

        const userName = await AT.collection.resolveUserName();
        if (!userName || userName.toLowerCase() !== name || !isStillHere()) return;

        const userId = await AT.anilistApi.getUserId(userName);
        const activities = await AT.anilistApi.getRecentAnimeActivities(userId);
        const unfinished = findUnfinished(activities);

        // La page a pu changer pendant le chargement
        if (!unfinished || !isStillHere() || document.getElementById(TOAST_ID)) return;
        AT.notify.show(buildToast(unfinished), DISPLAY_MS);
    }

    (AT.features ??= []).push({
        name: 'resume-toast',
        init() {
            let currentProfile = null;
            AT.router.register(async route => {
                const name = profileName(route.path);
                if (name === currentProfile) return;
                currentProfile = name;
                document.getElementById(TOAST_ID)?.remove();
                if (!name) return;

                await showIfUnfinished(name).catch(err => {
                    AT.notify.error(err, { title: 'Impossible de charger ton dernier anime' });
                });
            });
        }
    });
})();
