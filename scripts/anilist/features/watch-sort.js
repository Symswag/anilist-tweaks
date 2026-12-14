/* ==========================================================================
   TRI DE LA PAGE /animelist PAR DATE DE VISIONNAGE (Supabase)
   Ajoute un groupe "Date de visionnage" sous le tri natif d'AniList.
   Le DOM géré par Vue n'est jamais déplacé : l'ordre est appliqué via la
   propriété CSS `order` (les listes passent en flex/grid quand le tri est actif).
   L'état actif est porté par <html> : Vue réécrit la classe de `.medialist`.
   Un bouton charge toute la liste (AniList n'affiche les sections que par
   tranches de 30), pour que le tri porte sur tous les animes.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, animeIdFromHref } = AT.utils;

    const GROUP_ID = 'at-watch-sort';
    const STORAGE_KEY = 'at-watch-sort';
    const SORTED_CLASS = 'at-watch-sorted';

    const MODES = [
        { value: '', label: 'Désactivé' },
        { value: 'desc', label: 'Plus récent' },
        { value: 'asc', label: 'Plus ancien' }
    ];

    // Chargement complet : délai entre deux défilements et nombre de passes sans croissance
    const LOAD_PASS_DELAY_MS = 150;
    const STABLE_PASSES = 2;
    const MAX_PASSES_PER_SECTION = 300;
    const LOAD_LABEL = 'Charger toute la liste';

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => resolve()));

    /** Mode mémorisé sur anilist.co ('' = tri natif d'AniList). */
    function loadMode() {
        const mode = localStorage.getItem(STORAGE_KEY) || '';
        return MODES.some(m => m.value === mode) ? mode : '';
    }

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
     * `.list-end` approche de l'écran (IntersectionObserver). Le content script
     * n'a pas accès à Vue : on fait défiler chaque repère jusqu'à ce que la
     * section ne grandisse plus, puis on revient à la position de départ.
     * @returns {Promise<boolean>} false si le chargement a été interrompu
     */
    async function loadAllEntries(onProgress, isCancelled) {
        const startY = window.scrollY;
        try {
            for (const section of document.querySelectorAll('.medialist .list-section')) {
                let lastCount = -1;
                let stablePasses = 0;
                for (let pass = 0; stablePasses < STABLE_PASSES && pass < MAX_PASSES_PER_SECTION; pass++) {
                    if (isCancelled()) return false;
                    const end = section.querySelector(':scope > .list-end');
                    if (!section.isConnected || !end) break;

                    end.scrollIntoView({ block: 'end', behavior: 'instant' });
                    await nextFrame();
                    await wait(LOAD_PASS_DELAY_MS);

                    const count = section.querySelectorAll('.list-entries > *').length;
                    if (count === lastCount) stablePasses++;
                    else {
                        stablePasses = 0;
                        lastCount = count;
                    }
                    onProgress(countEntries());
                }
            }
            return true;
        } finally {
            window.scrollTo({ top: startY, behavior: 'instant' });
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

            let mode = loadMode();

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

            function setLoadButton(text, state = '') {
                const button = document.querySelector(`#${GROUP_ID} .at-load-all`);
                if (!button) return;
                button.textContent = text;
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

                return el('div', { id: GROUP_ID, className: 'filter-group at-watch-sort' },
                    el('div', { className: 'group-header', text: 'Date de visionnage' }),
                    select,
                    el('button', {
                        className: `at-load-all${loadingPath ? ' is-loading' : ''}`,
                        text: loadingPath ? 'Chargement…' : LOAD_LABEL,
                        attrs: { type: 'button', title: 'Affiche tous les animes de la page pour que le tri porte sur toute la liste' },
                        on: { click: onLoadAllClick }
                    })
                );
            }

            function setMode(value) {
                mode = value;
                if (value) localStorage.setItem(STORAGE_KEY, value);
                else localStorage.removeItem(STORAGE_KEY);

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

                // Groupe placé à la fin de la barre de filtres (après le tri natif)
                const filters = document.querySelector('.filters');
                if (filters && !document.getElementById(GROUP_ID)) filters.appendChild(buildGroup());

                if (document.querySelector('.medialist .list-entries')) return apply();
            });
        }
    });
})();
