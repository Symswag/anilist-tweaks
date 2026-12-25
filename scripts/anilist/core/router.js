/* ==========================================================================
   ROUTEUR SPA ANILIST
   Un seul MutationObserver (avec debounce) pour toute l'extension : chaque
   module s'enregistre et est notifié à chaque mise à jour du DOM / de l'URL.
   Les handlers « immediate » sont aussi appelés avant l'affichage de l'image
   suivante, pour que leurs ajouts apparaissent en même temps que la page.
   Les handlers doivent être idempotents.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.router) return;

    const handlers = [];
    const immediateHandlers = [];
    let frameRequested = false;
    let lastPath = null;
    let started = false;

    /** Décrit la page courante. */
    function getRoute() {
        const path = location.pathname;
        const match = path.match(/^\/(anime|manga)\/(\d+)/);
        return {
            path,
            mediaType: match ? match[1] : null,
            mediaId: match ? parseInt(match[2], 10) : null
        };
    }

    function runHandler(handler, route, changed) {
        try {
            const result = handler(route, changed);
            if (result instanceof Promise) {
                result.catch(err => AT.notify.error(err));
            }
        } catch (err) {
            AT.notify.error(err);
        }
    }

    function dispatch() {
        const route = getRoute();
        const changed = route.path !== lastPath;
        lastPath = route.path;
        handlers.forEach(handler => runHandler(handler, route, changed));
    }

    /** Appelle les handlers immédiats avant le prochain affichage (une seule fois par image). */
    function scheduleImmediate() {
        if (frameRequested || !immediateHandlers.length) return;
        frameRequested = true;
        requestAnimationFrame(() => {
            frameRequested = false;
            const route = getRoute();
            immediateHandlers.forEach(handler => runHandler(handler, route, false));
        });
    }

    /**
     * Enregistre un handler (route, pathChanged) => void.
     * Si le routeur est déjà démarré, le handler est appelé immédiatement.
     * immediate : appelé aussi sans debounce, à chaque image où le DOM change
     * (à réserver aux handlers légers ; `pathChanged` y vaut toujours false).
     */
    function register(handler, { immediate = false } = {}) {
        handlers.push(handler);
        if (immediate) immediateHandlers.push(handler);
        if (started) runHandler(handler, getRoute(), true);
    }

    function start() {
        if (started) return;
        started = true;

        const scheduleDispatch = AT.utils.debounce(dispatch, 150, 500);
        new MutationObserver(() => {
            scheduleImmediate();
            scheduleDispatch();
        }).observe(document.body, { childList: true, subtree: true });
        window.addEventListener('popstate', scheduleDispatch);
        dispatch();
    }

    /** Rappelle tous les handlers, quand des données ont changé sans mutation du DOM. */
    function refresh() {
        if (started) dispatch();
    }

    /**
     * Enregistre un bloc injecté sur les pages média (anime/manga) :
     * gère la suppression lors d'un changement de page, l'anti-doublon
     * pendant le chargement et l'abandon des résultats périmés.
     *
     * @param {object}   options
     * @param {string}   options.id          id DOM du bloc
     * @param {string[]} [options.mediaTypes] types de média acceptés
     * @param {Function} options.getTarget   () => élément d'ancrage (ou null si pas encore prêt)
     * @param {Function} options.build       async (route) => élément (ou null pour ne rien afficher)
     * @param {Function} options.insert      (element, target) => void
     */
    function registerMediaBlock({ id, mediaTypes = ['anime'], getTarget, build, insert }) {
        let pendingPath = null;
        let skippedPath = null; // Page pour laquelle build a renvoyé null ou échoué

        register(async (route, changed) => {
            if (changed) {
                document.getElementById(id)?.remove();
                skippedPath = null;
            }

            if (!route.mediaId || !mediaTypes.includes(route.mediaType)) return;
            if (document.getElementById(id)) return;
            if (pendingPath === route.path || skippedPath === route.path) return;
            if (!getTarget()) return;

            pendingPath = route.path;
            try {
                const element = await build(route);

                // La page a changé pendant le chargement : résultat périmé
                if (getRoute().path !== route.path) return;
                if (!element) {
                    skippedPath = route.path;
                    return;
                }
                if (document.getElementById(id)) return;

                const target = getTarget();
                if (!target) return;
                element.id = id;
                insert(element, target);
            } catch (err) {
                skippedPath = route.path;
                AT.notify.error(err, { title: 'Impossible de charger la fiche' });
            } finally {
                if (pendingPath === route.path) pendingPath = null;
            }
        });
    }

    AT.router = { getRoute, register, registerMediaBlock, refresh, start };
})();
