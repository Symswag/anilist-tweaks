/* ==========================================================================
   BOUTON "SYNC TO SUPABASE" dans le menu des paramètres d'AniList (/settings)
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, escapeHtml } = AT.utils;

    const BUTTON_ID = 'custom-supabase-sync-btn';
    const GROUP_ID = 'at-settings-group';

    const ICONS = {
        sync: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z',
        check: 'M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z',
        error: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z'
    };

    // Apparence de chaque état (classe CSS + icône + texte)
    const STATES = {
        idle: { icon: ICONS.sync, text: 'Sync to Supabase' },
        loading: { icon: ICONS.sync, text: 'Synchronisation...' },
        success: { icon: ICONS.check, text: 'Synchro réussie !' },
        error: { icon: ICONS.error, text: 'Erreur de synchro' }
    };

    function setState(button, stateName, text = null) {
        const state = STATES[stateName];
        button.dataset.state = stateName;
        button.disabled = stateName !== 'idle';
        button.innerHTML = `${svgIcon(state.icon, 'at-sync-icon')}<span>${escapeHtml(text || state.text)}</span>`;
    }

    function createButton(config) {
        const button = el('button', { id: BUTTON_ID, className: 'at-sync-btn', attrs: { type: 'button' } });
        setState(button, 'idle');

        button.addEventListener('click', async () => {
            if (button.disabled) return;
            setState(button, 'loading');
            try {
                const { count, listError } = await AT.historySync.run(config);
                setState(button, 'success', count ? `Synchro réussie ! (${count})` : null);
                setTimeout(() => setState(button, 'idle'), 2500);
                if (listError) AT.notify.error(listError, { title: 'Synchro réussie, mais retrait des listes impossible', userAction: true });
            } catch (err) {
                AT.notify.error(err, { title: 'Synchronisation impossible', userAction: true });
                setState(button, 'error');
                setTimeout(() => setState(button, 'idle'), 3000);
            }
        });
        return button;
    }

    /**
     * Le menu des paramètres est replié sur mobile : AniList ajoute la classe
     * mobile-nav-hidden à ses groupes. Notre groupe suit le même état.
     */
    function syncMobileVisibility(nav, group) {
        const reference = nav.querySelector(`.nav-group:not(#${GROUP_ID})`);
        group.classList.toggle('mobile-nav-hidden', Boolean(reference?.classList.contains('mobile-nav-hidden')));
    }

    /** Recopie les attributs data-v-* (CSS scopé de Vue) pour hériter du style d'AniList. */
    function copyScopeAttributes(source, target) {
        if (!source) return;
        for (const { name } of source.attributes) {
            if (name.startsWith('data-v-')) target.setAttribute(name, '');
        }
    }

    function createGroup(config, nav) {
        const header = el('div', { className: 'group-header', text: 'AniList Tweaks' });
        const group = el('div', { id: GROUP_ID, className: 'nav-group' }, header, createButton(config));

        const reference = nav.querySelector(`.nav-group:not(#${GROUP_ID})`);
        copyScopeAttributes(reference, group);
        copyScopeAttributes(reference?.querySelector('.group-header'), header);
        syncMobileVisibility(nav, group);
        // Vue met à jour les classes après le clic : on relit l'état juste après
        nav.querySelector('.mobile-nav')?.addEventListener('click', () => {
            setTimeout(() => syncMobileVisibility(nav, group), 0);
        });
        return group;
    }

    (AT.features ??= []).push({
        name: 'sync-button',
        init(config) {
            if (!config.hasSupabase || !config.anilistUsername) return;

            AT.router.register(route => {
                const existing = document.getElementById(GROUP_ID);
                const nav = /^\/settings(\/|$)/.test(route.path) ? document.querySelector('.settings .nav') : null;

                if (!nav) {
                    existing?.remove();
                } else if (!existing || existing.parentElement !== nav) {
                    existing?.remove();
                    nav.appendChild(createGroup(config, nav));
                }
            });
        }
    });
})();
