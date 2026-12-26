/* ==========================================================================
   ACTUALISATION DES LISTES (/animelist, /mangalist)
   Par un bouton à côté du titre de chaque catégorie, et automatiquement :
   - au retour sur l'onglet ou la fenêtre ;
   - après une modification faite sur la page (« Save » ou suppression dans le
     dialog, bouton « + » d'une carte) ;
   - en arrivant sur la liste depuis une autre page d'AniList.
   Met à jour les cartes sans recharger la page. Toutes les catégories sont
   actualisées à la fois : un anime qui change de liste quitte l'une pour l'autre.
   La relecture est faite par page/list-refresh.js, qui a accès à AniList.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, userError } = AT.utils;

    const BUTTON_CLASS = 'at-list-refresh';
    const LABEL = 'Actualiser les listes';
    const TIMEOUT_MS = 30 * 1000;
    // Retours rapprochés sur l'onglet : l'actualisation est retardée, jamais ignorée
    const RETURN_INTERVAL_MS = 10 * 1000;
    // Fenêtre quittée moins longtemps (clic dans la barre d'adresse…) : rien n'a pu changer
    const MIN_AWAY_MS = 5 * 1000;
    // Laisse le temps de cliquer plusieurs fois sur « + » avant de relire la liste
    const QUICK_CHANGE_DELAY_MS = 1000;
    const REFRESH_ICON = 'M17.65 6.35A7.958 7.958 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z';

    let refreshing = false;
    let queued = false;      // Demande automatique arrivée pendant une actualisation
    let autoTimer = null;
    let lastStart = 0;
    let blurredAt = null;

    const isListPage = path => /^\/user\/[^/]+\/(anime|manga)list(\/|$)/.test(path);

    /**
     * Demande à la page de relire la liste. Lève une erreur en cas d'échec ou sans réponse.
     * Renvoie null si la page reporte une demande automatique (dialog d'édition ouvert).
     */
    function refreshPageList(auto) {
        let accepted = true;
        const done = new Promise((resolve, reject) => {
            const finish = event => {
                clearTimeout(timer);
                document.removeEventListener('at:list-refresh-done', finish);
                if (event?.detail === 'ok') resolve();
                else reject(userError("AniList n'a pas renvoyé la liste : réessaie dans un instant."));
            };
            const timer = setTimeout(finish, TIMEOUT_MS);
            document.addEventListener('at:list-refresh-done', finish);
            // L'écouteur de la page répond pendant cet appel : preventDefault() = demande reportée
            accepted = document.dispatchEvent(new CustomEvent('at:list-refresh', {
                detail: auto ? 'auto' : 'manual',
                cancelable: true
            }));
            if (!accepted) {
                clearTimeout(timer);
                document.removeEventListener('at:list-refresh-done', finish);
            }
        });
        return accepted ? done : null;
    }

    /** Pastilles des listes personnalisées et dates de visionnage. */
    function reloadExtras() {
        return Promise.all([AT.collection.reload(), AT.watchHistory.reload()]);
    }

    /** `clicked` : bouton utilisé ; sans lui, l'actualisation est automatique et tous les boutons tournent. */
    async function refresh(clicked = null) {
        const pageList = refreshPageList(!clicked);
        if (!pageList) return;

        refreshing = true;
        lastStart = Date.now();
        document.querySelectorAll(`.${BUTTON_CLASS}`).forEach(button => {
            button.disabled = true;
            button.classList.toggle('is-loading', !clicked || button === clicked);
        });

        try {
            await Promise.all([pageList, reloadExtras()]);
        } catch (err) {
            AT.notify.error(err, { title: 'Actualisation impossible', userAction: Boolean(clicked) });
        } finally {
            refreshing = false;
            // Relus dans la page : AniList a pu recréer des sections entre-temps
            document.querySelectorAll(`.${BUTTON_CLASS}`).forEach(button => {
                button.disabled = false;
                button.classList.remove('is-loading');
            });
            AT.router.refresh(); // Une note modifiée ne change qu'un attribut, ignoré par le routeur
            if (queued) {
                queued = false;
                scheduleAuto();
            }
        }
    }

    /** Programme une actualisation automatique ; plusieurs demandes proches n'en font qu'une. */
    function scheduleAuto(delay = 0) {
        clearTimeout(autoTimer);
        autoTimer = setTimeout(() => {
            // Extension rechargée : cet ancien script n'a plus accès aux API chrome.*
            if (!chrome.runtime?.id || !isListPage(location.pathname)) return;
            // Onglet quitté entre-temps : le retour relancera la demande
            if (document.visibilityState !== 'visible') return;
            if (refreshing) queued = true; // La réponse en cours peut dater d'avant la modification
            else refresh();
        }, delay);
    }

    function onReturn() {
        blurredAt = null;
        scheduleAuto(Math.max(0, lastStart + RETURN_INTERVAL_MS - Date.now()));
    }

    function watchReturns() {
        document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') onReturn();
        });
        // Fenêtre restée visible à côté d'une autre : visibilitychange n'est pas émis
        window.addEventListener('blur', () => { blurredAt = Date.now(); });
        window.addEventListener('focus', () => {
            if (blurredAt !== null && Date.now() - blurredAt >= MIN_AWAY_MS) onReturn();
        });
    }

    function onClick(event) {
        if (refreshing) return;
        clearTimeout(autoTimer); // Une demande automatique en attente ferait double emploi
        refresh(event.currentTarget);
    }

    function createButton() {
        const button = el('button', {
            className: BUTTON_CLASS,
            html: svgIcon(REFRESH_ICON),
            attrs: { type: 'button', title: LABEL, 'aria-label': LABEL },
            on: { click: onClick }
        });
        button.disabled = refreshing;
        return button;
    }

    (AT.features ??= []).push({
        name: 'list-refresh',
        init() {
            watchReturns();
            // Émis par page/list-refresh.js après un enregistrement ou une suppression
            document.addEventListener('at:list-changed', event => {
                scheduleAuto(event.detail === 'quick' ? QUICK_CHANGE_DELAY_MS : 0);
            });

            let wasListPage = null; // null : première page, dont les données viennent d'être chargées
            AT.router.register(route => {
                const onListPage = isListPage(route.path);
                // AniList relit déjà ses cartes en arrivant sur la liste : reste à relire nos données
                if (onListPage && wasListPage === false) {
                    reloadExtras()
                        .then(() => AT.router.refresh())
                        .catch(err => AT.notify.error(err, { title: 'Actualisation impossible' }));
                }
                wasListPage = onListPage;

                document.querySelectorAll('.medialist .list-wrap > .section-name').forEach(title => {
                    if (!title.querySelector(`.${BUTTON_CLASS}`)) title.append(createButton());
                });
            }, { immediate: true });
        }
    });
})();
