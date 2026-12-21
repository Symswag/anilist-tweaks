/* ==========================================================================
   UTILITAIRES PARTAGÉS (DOM, dates, timing)
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.utils) return;

    const DAY_MS = 24 * 60 * 60 * 1000;

    /** Échappe une chaîne avant insertion dans du HTML. */
    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    /**
     * Petit constructeur d'éléments DOM.
     * options : { className, id, text, html, style, attrs, dataset, on }
     */
    function el(tag, options = {}, ...children) {
        const node = document.createElement(tag);
        const { className, id, text, html, style, attrs, dataset, on } = options;

        if (className) node.className = className;
        if (id) node.id = id;
        if (text !== undefined) node.textContent = text;
        if (html !== undefined) node.innerHTML = html;
        if (style) {
            Object.entries(style).forEach(([key, value]) => {
                if (key.startsWith('--')) node.style.setProperty(key, value);
                else node.style[key] = value;
            });
        }
        if (attrs) Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
        if (dataset) Object.assign(node.dataset, dataset);
        if (on) Object.entries(on).forEach(([event, handler]) => node.addEventListener(event, handler));

        children.flat().filter(Boolean).forEach(child => {
            node.append(child instanceof Node ? child : document.createTextNode(String(child)));
        });
        return node;
    }

    /** Génère le markup d'une icône SVG 24x24 à partir de son tracé. */
    function svgIcon(pathData, className = '') {
        return `<svg class="${className}" viewBox="0 0 24 24" aria-hidden="true"><path d="${pathData}"/></svg>`;
    }

    /** Injecte une feuille de style une seule fois (identifiée par son id). */
    function injectStyle(id, css) {
        if (document.getElementById(id)) return;
        const target = document.head || document.documentElement;
        if (!target) return;
        target.appendChild(el('style', { id, text: css }));
    }

    /**
     * Debounce avec délai maximal : la fonction est appelée au plus tard
     * `maxWait` ms après le premier appel, même si les appels continuent.
     */
    function debounce(fn, wait, maxWait = Infinity) {
        let timer = null;
        let firstCallAt = null;

        return function debounced(...args) {
            const now = Date.now();
            if (firstCallAt === null) firstCallAt = now;
            clearTimeout(timer);

            const remaining = Math.min(wait, maxWait - (now - firstCallAt));
            timer = setTimeout(() => {
                firstCallAt = null;
                fn.apply(this, args);
            }, Math.max(0, remaining));
        };
    }

    /** Nombre de jours calendaires entre `date` et aujourd'hui (positif si passé). */
    function daysSince(date) {
        if (!date) return null;
        const target = new Date(date);
        target.setHours(0, 0, 0, 0);
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        return Math.round((today - target) / DAY_MS);
    }

    /** Formate "WINTER" + 2024 en "Winter 2024" (gère les valeurs manquantes). */
    function formatSeason(season, year) {
        const seasonLabel = season ? season.charAt(0) + season.slice(1).toLowerCase() : '';
        return [seasonLabel, year].filter(Boolean).join(' ');
    }

    /** Pluriel simple : plural(2, 'jour') -> "2 jours". */
    function plural(count, word) {
        return `${count} ${word}${Math.abs(count) > 1 ? 's' : ''}`;
    }

    /** Durée en secondes -> "2j 3h 15min". */
    function formatDuration(seconds) {
        const t = Math.max(0, Math.floor(seconds));
        const d = Math.floor(t / 86400);
        const h = Math.floor((t % 86400) / 3600);
        const m = Math.floor((t % 3600) / 60);
        return `${d > 0 ? d + 'j ' : ''}${h}h ${m}min`;
    }

    /** Erreur prévue, dont le message peut être affiché tel quel à l'utilisateur (cf. AT.notify). */
    function userError(message) {
        return Object.assign(new Error(message), { isUserFacing: true });
    }

    /** Extrait l'ID d'anime d'un lien AniList ("/anime/123/..."). */
    function animeIdFromHref(href) {
        const match = (href || '').match(/\/anime\/(\d+)/);
        return match ? parseInt(match[1], 10) : null;
    }

    AT.utils = {
        DAY_MS,
        escapeHtml,
        el,
        svgIcon,
        injectStyle,
        debounce,
        daysSince,
        formatSeason,
        plural,
        formatDuration,
        userError,
        animeIdFromHref
    };
})();
