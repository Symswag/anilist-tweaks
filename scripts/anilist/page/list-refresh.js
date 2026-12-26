/* ==========================================================================
   RECHARGEMENT DES LISTES, CÔTÉ PAGE (« world: MAIN »)
   Un content script classique n'a pas accès à l'application Vue d'AniList.
   Celui-ci demande à AniList de relire la liste : elle met à jour ses cartes
   sur place, en gardant les filtres et le tri. Il tourne avec les droits de la
   page : ni AT, ni chrome.*, ni configuration. Il dialogue par événements avec
   features/list-refresh.js, et lui signale aussi les modifications enregistrées
   depuis AniList (dialog d'édition, bouton « + » des cartes, suppression).
   ========================================================================== */

(function () {
    'use strict';

    const SECTIONS_TIMEOUT_MS = 3000;
    const STORE_POLL_MS = 250;
    const STORE_TIMEOUT_MS = 60 * 1000;

    // Modification enregistrée (ou actualisation refusée) pendant que le dialog était ouvert
    let changedWhileEditing = false;

    // setTimeout plutôt que requestAnimationFrame, suspendu quand l'onglet est masqué
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    /** Composant Vue de la page de liste (reconnu à la méthode qui décrit la requête). */
    function findListComponent() {
        let component = document.querySelector('.medialist')?.__vue__;
        while (component && typeof component.listVariables !== 'function') component = component.$parent;
        return component || null;
    }

    /**
     * Quand une section apparaît ou disparaît, AniList réaffiche les sections une
     * par une : la page raccourcit un instant et le défilement est perdu.
     */
    async function restoreScroll(component, scrollY) {
        const deadline = Date.now() + SECTIONS_TIMEOUT_MS;
        await component.$nextTick();
        while (component.renderedSections < component.filteredLists.length && Date.now() < deadline) await wait(16);
        await component.$nextTick();
        window.scrollTo(window.scrollX, scrollY);
    }

    async function refreshList() {
        const component = findListComponent();
        if (!component) throw new Error('Liste introuvable');

        const store = component.$store;
        const variables = component.listVariables();
        const listKey = `${variables.userId}-${variables.type}`;
        const entityKey = listKey.toLowerCase();

        // Données des filtres et tris avancés déjà chargées : AniList les oublie en relisant la liste
        const { lazyLoaded } = store.state.medialist;
        const lazyKinds = Object.keys(lazyLoaded).filter(kind => lazyLoaded[kind][listKey]);
        const previousList = store.state.entities.mediaList[entityKey];
        const previousSections = component.filteredListsKey;
        // Position lue juste avant le réaffichage : on a pu défiler pendant la requête
        let scrollY = null;
        const unwatch = component.$watch('filteredListsKey', () => { scrollY ??= window.scrollY; }, { sync: true });

        try {
            await store.dispatch('medialist/fetchMedialist', variables);
        } finally {
            unwatch();
        }
        // AniList traite lui-même certaines erreurs : sans nouvelles données, c'est un échec
        if (store.state.entities.mediaList[entityKey] === previousList) throw new Error('Aucune donnée reçue');

        lazyKinds.forEach(kind => store.dispatch('medialist/fetchLazyFields', { kind, variables }));
        if (scrollY !== null && component.filteredListsKey !== previousSections) await restoreScroll(component, scrollY);
    }

    function isEditing(store) {
        return Boolean(store?.state.medialistEditor?.listEditor.active);
    }

    function announceChange(detail) {
        document.dispatchEvent(new CustomEvent('at:list-changed', { detail }));
    }

    /** Signale les modifications : à la fermeture du dialog, ou tout de suite s'il n'est pas ouvert. */
    function watchChanges(store) {
        store.subscribeAction({
            after({ type }) {
                if (type === 'medialistEditor/save' || type === 'medialistEditor/delete') {
                    if (isEditing(store)) changedWhileEditing = true;
                    else announceChange('quick');
                } else if (type === 'medialistEditor/close' && changedWhileEditing) {
                    changedWhileEditing = false;
                    announceChange('editor');
                }
            }
        });
    }

    /** L'application Vue démarre parfois après ce script. */
    async function start() {
        const deadline = Date.now() + STORE_TIMEOUT_MS;
        while (Date.now() < deadline) {
            const store = document.getElementById('app')?.__vue__?.$store;
            if (store) {
                watchChanges(store);
                return;
            }
            await wait(STORE_POLL_MS);
        }
    }

    document.addEventListener('at:list-refresh', async event => {
        // Dialog ouvert : relire la liste pourrait gêner la saisie, on attend sa fermeture
        if (event.detail === 'auto' && isEditing(findListComponent()?.$store)) {
            changedWhileEditing = true;
            event.preventDefault();
            return;
        }

        let detail = 'ok';
        try {
            await refreshList();
        } catch {
            detail = 'error'; // Signalé à l'utilisateur par features/list-refresh.js
        }
        document.dispatchEvent(new CustomEvent('at:list-refresh-done', { detail }));
    });

    start();
})();
