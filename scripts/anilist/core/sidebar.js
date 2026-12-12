/* ==========================================================================
   OUTILS SIDEBAR ANILIST
   Placement ordonné des blocs injectés + composants de liens externes
   partagés par les hubs "Streaming" et "Recherche".
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.sidebar) return;

    const { el, escapeHtml } = AT.utils;

    // Ordre d'affichage des blocs dans la sidebar (du haut vers le bas)
    const ORDER = Object.freeze({
        SCORE: 10,
        STREAMING: 20,
        SEARCH: 30
    });

    function getSidebar() {
        return document.querySelector('.page-content .sidebar');
    }

    /** Sidebar uniquement lorsque ses données sont rendues (évite un placement prématuré). */
    function getReadySidebar() {
        const sidebar = getSidebar();
        return sidebar && sidebar.querySelector('.data-set') ? sidebar : null;
    }

    /** Enfant direct de la sidebar contenant les données (".data"). */
    function getDataBlock(sidebar) {
        let node = sidebar.querySelector('.data-set');
        while (node && node.parentElement !== sidebar) node = node.parentElement;
        return node;
    }

    /**
     * Insère un bloc dans la sidebar en respectant l'ordre défini par ORDER,
     * quel que soit l'ordre dans lequel les blocs finissent de charger.
     */
    function insertOrdered(sidebar, element, order) {
        element.dataset.atOrder = String(order);
        const blocks = Array.from(sidebar.querySelectorAll(':scope > [data-at-order]'));

        const next = blocks.find(block => Number(block.dataset.atOrder) > order);
        if (next) return next.before(element);

        const previous = blocks.filter(block => Number(block.dataset.atOrder) < order).pop();
        if (previous) return previous.after(element);

        const anchor = sidebar.querySelector(':scope > .rankings') || getDataBlock(sidebar);
        if (anchor) return anchor.before(element);

        const quickEditor = document.getElementById('custom-quick-editor');
        if (quickEditor && quickEditor.parentElement === sidebar) return quickEditor.after(element);

        sidebar.prepend(element);
    }

    /** URL de favicon d'un domaine (service Google). */
    function faviconUrl(domain) {
        return `https://t0.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=${encodeURIComponent(domain)}&size=16`;
    }

    /** Bouton de lien externe (lien direct 🔗 ou recherche 🔍). */
    function createLinkButton(site, { url, isDirect }, label) {
        return el('a', {
            className: `at-link-btn${isDirect ? ' is-direct' : ''}`,
            attrs: { href: url, target: '_blank', rel: 'noopener noreferrer' },
            style: { '--at-site-color': site.color },
            html: `
                <span class="at-link-btn-main">
                    <img src="${faviconUrl(site.domain)}" width="16" height="16" alt="" />
                    <span>${escapeHtml(label)}</span>
                </span>
                <span class="at-link-btn-icon">${isDirect ? '🔗' : '🔍'}</span>`
        });
    }

    /** Conteneur titré regroupant des boutons de liens. */
    function createLinkHub(title, buttons) {
        return el('div', { className: 'at-link-hub' },
            el('h3', { className: 'at-link-hub-title', text: title }),
            el('div', { className: 'at-link-hub-list' }, buttons)
        );
    }

    AT.sidebar = { ORDER, getSidebar, getReadySidebar, insertOrdered, createLinkButton, createLinkHub };
})();
