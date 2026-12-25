/* ==========================================================================
   CARTES DE LA PAGE /animelist :
   - icône de date de visionnage (Supabase)
   - pastilles + contour pour les listes personnalisées colorées
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, daysSince, animeIdFromHref } = AT.utils;

    const CALENDAR_ICON = '<svg xmlns="http://www.w3.org/2000/svg" width="18" height="18" fill="currentColor" viewBox="0 0 16 16" aria-hidden="true"><path d="M4 .5a.5.5 0 0 0-1 0V1H2a2 2 0 0 0-2 2v1h16V3a2 2 0 0 0-2-2h-1V.5a.5.5 0 0 0-1 0V1H4zM16 14V5H0v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2m-5.146-5.146-3 3a.5.5 0 0 1-.708 0l-1.5-1.5a.5.5 0 0 1 .708-.708L7.5 10.793l2.646-2.647a.5.5 0 0 1 .708.708"/></svg>';

    // Couleur de l'icône selon l'ancienneté du visionnage (en jours)
    const AGE_COLORS = [[30, 'cyan'], [90, 'green'], [180, 'yellow'], [270, 'orange'], [365, 'red']];

    function ageColor(days) {
        return (AGE_COLORS.find(([max]) => days <= max) || [0, 'black'])[1];
    }

    function createDateIcon(date) {
        const days = daysSince(date);
        const dateStr = date.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
        return el('div', {
            className: `custom-watch-date-icon ${ageColor(days)}`,
            dataset: { label: `Terminé le ${dateStr} (${days}j)` },
            html: CALENDAR_ICON
        });
    }

    // Ce qui est affiché sur chaque carte : { mediaId, dates, customListMap }
    const decorated = new WeakMap();

    /** Retire ce qui a été ajouté à une carte (AniList réutilise les cartes lors d'un filtrage). */
    function resetCard(card) {
        card.querySelectorAll('.custom-watch-date-icon, .custom-list-dot').forEach(node => node.remove());
        card.classList.remove('at-has-custom-list');
        card.style.removeProperty('--at-list-shadow');
    }

    function decorateCard(card, mediaId, dates, customListMap) {
        const date = dates?.get(mediaId);
        const titleDiv = card.querySelector('.title');
        if (date && titleDiv) titleDiv.appendChild(createDateIcon(date));

        const lists = customListMap?.get(mediaId);
        if (!lists?.length) return;

        const shadows = [];
        lists.forEach((list, index) => {
            card.appendChild(el('span', {
                className: 'release-status custom-list-dot',
                attrs: { title: list.name },
                style: { '--at-dot-color': list.color, '--at-dot-right': `${-4 + index * 16}px` }
            }));
            shadows.push(`0 0 0 ${index + 1}px ${list.color}`, `0 0 5px ${index}px ${list.color}`);
        });
        card.classList.add('at-has-custom-list');
        card.style.setProperty('--at-list-shadow', shadows.join(', '));
    }

    /** Décore les cartes nouvelles, réutilisées par AniList ou dont les données ont changé. */
    function decorateCards(dates, customListMap) {
        if (!dates && !customListMap) return;
        document.querySelectorAll('.entry-card').forEach(card => {
            const link = card.querySelector('.title a[href*="/anime/"]') || card.querySelector('a[href*="/anime/"]');
            const mediaId = animeIdFromHref(link?.getAttribute('href'));
            if (!mediaId) return;

            const previous = decorated.get(card);
            if (previous?.mediaId === mediaId && previous.dates === dates && previous.customListMap === customListMap) return;

            resetCard(card);
            decorated.set(card, { mediaId, dates, customListMap });
            decorateCard(card, mediaId, dates, customListMap);
        });
    }

    (AT.features ??= []).push({
        name: 'list-cards',
        init(config) {
            let dates = null;
            let customListMap = null;

            AT.router.register(async route => {
                if (!route.path.includes('/animelist')) return;

                // Données déjà connues : affichées tout de suite
                decorateCards(dates, customListMap);

                // Chargement lancé sans attendre les cartes ; chaque source s'affiche dès qu'elle est prête
                await Promise.all([
                    AT.watchHistory.getDates().then(result => {
                        if (!result || result === dates) return;
                        dates = result;
                        decorateCards(dates, customListMap);
                    }),
                    config.listsConfig.length && AT.collection.get().then(result => {
                        if (!result || result.customListMap === customListMap) return;
                        customListMap = result.customListMap;
                        decorateCards(dates, customListMap);
                    })
                ]);
            }, { immediate: true });
        }
    });
})();
