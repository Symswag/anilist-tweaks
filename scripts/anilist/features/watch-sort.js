/* ==========================================================================
   TRI DE LA PAGE /animelist PAR DATE DE VISIONNAGE (Supabase)
   Ajoute un groupe "Date de visionnage" à gauche des icônes d'affichage d'AniList.
   Le DOM géré par Vue n'est jamais déplacé : l'ordre est appliqué via la
   propriété CSS `order` (les listes passent en flex/grid quand le tri est actif).
   L'état actif est porté par <html> : Vue réécrit la classe de `.medialist`.
   Le mode n'est pas mémorisé : chaque chargement repart sur "Désactivé".
   Un bouton charge toute la liste (AniList n'affiche les sections que par
   tranches de 30), pour que le tri porte sur tous les animes.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, animeIdFromHref } = AT.utils;

    const GROUP_ID = 'at-watch-sort';
    const SORTED_CLASS = 'at-watch-sorted';
    const LOADING_CLASS = 'at-loading-all';

    const MODES = [
        { value: '', label: 'Désactivé' },
        { value: 'desc', label: 'Plus récent' },
        { value: 'asc', label: 'Plus ancien' }
    ];

    // Chargement complet : délai entre deux comptages et nombre de comptages sans croissance avant l'arrêt
    const LOAD_PASS_DELAY_MS = 150;
    const STABLE_PASSES = 3;
    const LOAD_LABEL = 'Charger toute la liste';

    // Icône du bouton selon son état ('' = repos)
    const LOAD_ICONS = {
        '': 'M18 6.41 16.59 5 12 9.58 7.41 5 6 6.41l6 6zM18 13l-1.41-1.41L12 16.17l-4.59-4.58L6 13l6 6z',
        loading: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
        done: 'M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z'
    };

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

    function entryMediaId(entry) {
        const link = entry.querySelector('.title a[href*="/anime/"]') || entry.querySelector('a[href*="/anime/"]');
        return animeIdFromHref(link?.getAttribute('href'));
    }

    /**
     * Calcule le rang de chaque entrée d'une section. Les animes sans date
     * passent à la fin et gardent l'ordre natif d'AniList entre eux.
     */
    function sortSection(container, dates, mode) {
        const entries = [...container.children].map((node, index) => ({
            node,
            index,
            time: dates.get(entryMediaId(node))?.getTime() ?? null
        }));

        entries.sort((a, b) => {
            if (a.time === null || b.time === null) {
                if (a.time === b.time) return a.index - b.index;
                return a.time === null ? 1 : -1;
            }
            const diff = mode === 'asc' ? a.time - b.time : b.time - a.time;
            return diff || a.index - b.index;
        });

        entries.forEach(({ node }, rank) => {
            // N'écrit que si la valeur change (le routeur rappelle ce code à chaque mutation)
            if (node.style.getPropertyValue('--at-watch-order') !== String(rank)) {
                node.style.setProperty('--at-watch-order', rank);
            }
        });
    }

    function countEntries() {
        return document.querySelectorAll('.medialist .list-entries > *').length;
    }

    /**
     * AniList n'affiche que 30 entrées par section et en ajoute quand le repère
     * `.list-end` est proche de l'écran (IntersectionObserver, relancé après
     * chaque ajout). Plutôt que de défiler, on épingle tous les repères dans
     * l'écran via une classe sur <html> : les sections se remplissent seules,
     * en parallèle, sans bouger la page.
     * @returns {Promise<boolean>} false si le chargement a été interrompu
     */
    async function loadAllEntries(onProgress, isCancelled) {
        const root = document.documentElement;
        let lastCount = -1;
        let stablePasses = 0;

        root.classList.add(LOADING_CLASS);
        try {
            while (stablePasses < STABLE_PASSES) {
                // Onglet masqué : requestAnimationFrame attend, comme l'observateur d'AniList
                await nextFrame();
                await wait(LOAD_PASS_DELAY_MS);
                if (isCancelled()) return false;

                const count = countEntries();
                stablePasses = count === lastCount ? stablePasses + 1 : 0;
                lastCount = count;
                onProgress(count);
            }
            return true;
        } finally {
            root.classList.remove(LOADING_CLASS);
        }
    }

    function clearSort() {
        document.documentElement.classList.remove(SORTED_CLASS);
        document.querySelectorAll('.list-entries > *').forEach(node => node.style.removeProperty('--at-watch-order'));
    }

    (AT.features ??= []).push({
        name: 'watch-sort',
        init(config) {
            if (!config.hasSupabase) return;

            // Nettoie le mode mémorisé par les versions précédentes
            localStorage.removeItem('at-watch-sort');

            let mode = ''; // '' = tri natif d'AniList

            let loadingPath = null; // Page en cours de chargement complet (null = inactif)
            let dropdown = null; // Liste des choix, ouverte dans <body> comme celle d'AniList

            function modeLabel(value) {
                return MODES.find(m => m.value === value)?.label || '';
            }

            function closeDropdown() {
                if (!dropdown) return;
                dropdown.remove();
                dropdown = null;
                document.querySelector(`#${GROUP_ID} .el-input`)?.classList.remove('is-focus');
                document.querySelector(`#${GROUP_ID} .el-select__caret`)?.classList.remove('is-reverse');
                document.removeEventListener('mousedown', onOutsideClick, true);
                document.removeEventListener('keydown', onEscape, true);
            }

            function onOutsideClick(event) {
                if (dropdown?.contains(event.target)) return;
                if (event.target.closest?.(`#${GROUP_ID} .el-select`)) return; // Géré par le clic du sélecteur
                closeDropdown();
            }

            function onEscape(event) {
                if (event.key === 'Escape') closeDropdown();
            }

            /** Ouvre la liste sous le sélecteur (mêmes classes Element UI que le tri natif). */
            function openDropdown(select) {
                const items = MODES.map(({ value, label }) => el('li', {
                    className: `el-select-dropdown__item${value === mode ? ' selected' : ''}`,
                    on: {
                        mouseenter: event => event.currentTarget.classList.add('hover'),
                        mouseleave: event => event.currentTarget.classList.remove('hover'),
                        click: () => {
                            closeDropdown();
                            setMode(value);
                        }
                    }
                }, el('span', { text: label })));

                const rect = select.getBoundingClientRect();
                dropdown = el('div', {
                    className: 'el-select-dropdown el-popper at-watch-sort-dropdown',
                    attrs: { 'x-placement': 'bottom-start' },
                    style: {
                        '--at-dropdown-top': `${rect.bottom + window.scrollY}px`,
                        '--at-dropdown-left': `${rect.left + window.scrollX}px`,
                        '--at-dropdown-width': `${rect.width}px`
                    }
                }, el('ul', { className: 'el-select-dropdown__list' }, items));

                document.body.appendChild(dropdown);
                select.querySelector('.el-input').classList.add('is-focus');
                select.querySelector('.el-select__caret').classList.add('is-reverse');
                document.addEventListener('mousedown', onOutsideClick, true);
                document.addEventListener('keydown', onEscape, true);
            }

            /** Met à jour l'icône du bouton ; le texte n'apparaît qu'en infobulle. */
            function setLoadButton(text, state = '', button = document.querySelector(`#${GROUP_ID} .at-load-all`)) {
                if (!button) return;
                button.title = text;
                button.setAttribute('aria-label', text);
                // Icône remplacée seulement si l'état change, pour ne pas relancer l'animation
                if (button.dataset.state === state) return;
                button.dataset.state = state;
                button.innerHTML = svgIcon(LOAD_ICONS[state]);
                button.classList.toggle('is-loading', state === 'loading');
                button.classList.toggle('is-done', state === 'done');
            }

            async function onLoadAllClick() {
                // Second clic pendant le chargement : arrêt
                if (loadingPath) {
                    loadingPath = null;
                    return;
                }

                const path = location.pathname;
                loadingPath = path;
                setLoadButton('Chargement…', 'loading');

                const completed = await loadAllEntries(
                    count => setLoadButton(`Chargement… (${count})`, 'loading'),
                    () => loadingPath !== path || location.pathname !== path
                );
                if (loadingPath === path) loadingPath = null;

                setLoadButton(completed ? `${countEntries()} animes chargés` : LOAD_LABEL, completed ? 'done' : '');
                if (completed) setTimeout(() => !loadingPath && setLoadButton(LOAD_LABEL), 3000);
            }

            function buildGroup() {
                const select = el('div', {
                    className: 'el-select el-select--small',
                    on: {
                        click: () => (dropdown ? closeDropdown() : openDropdown(select))
                    }
                },
                    el('div', { className: 'el-input el-input--small el-input--suffix' },
                        el('input', {
                            className: 'el-input__inner',
                            attrs: { type: 'text', readonly: 'readonly', autocomplete: 'off', placeholder: 'Date de visionnage' }
                        }),
                        el('span', { className: 'el-input__suffix' },
                            el('span', { className: 'el-input__suffix-inner' },
                                el('i', { className: 'el-select__caret el-input__icon el-icon-arrow-up' })
                            )
                        )
                    )
                );
                select.querySelector('input').value = modeLabel(mode);

                const loadButton = el('button', {
                    className: 'at-load-all',
                    attrs: { type: 'button' },
                    on: { click: onLoadAllClick }
                });
                setLoadButton(loadingPath ? 'Chargement…' : LOAD_LABEL, loadingPath ? 'loading' : '', loadButton);

                return el('div', { id: GROUP_ID, className: 'at-watch-sort' },
                    el('div', { className: 'group-header', text: 'Date de visionnage' }),
                    select,
                    loadButton
                );
            }

            function setMode(value) {
                mode = value;

                const input = document.querySelector(`#${GROUP_ID} input`);
                if (input) input.value = modeLabel(value);
                if (!value) clearSort();
                apply();
            }

            async function apply() {
                if (!mode) return;
                const dates = await AT.watchHistory.getDates();
                if (!dates || !mode) return;

                document.documentElement.classList.add(SORTED_CLASS);
                document.querySelectorAll('.medialist .list-entries').forEach(container => {
                    sortSection(container, dates, mode);
                });
            }

            AT.router.register(route => {
                if (!route.path.includes('/animelist')) {
                    document.documentElement.classList.remove(SORTED_CLASS);
                    closeDropdown();
                    return;
                }

                // Groupe placé au-dessus des listes, à gauche du choix d'affichage (liste / compact / cartes)
                const actions = document.querySelector('.medialist .lists > .actions');
                if (actions && !document.getElementById(GROUP_ID)) actions.prepend(buildGroup());

                if (document.querySelector('.medialist .list-entries')) return apply();
            });
        }
    });
})();
