/* ==========================================================================
   BADGE DE SCORE (étoiles / cœurs) dans la sidebar d'un anime
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, escapeHtml } = AT.utils;

    // 'heart' ou 'star'
    const DISPLAY_MODE = 'heart';
    const ICON_COUNT = 5;

    const ICON_PATHS = {
        heart: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z',
        star: 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'
    };

    function getScoreColor(score) {
        if (score >= 80) return '#00ffff';
        if (score >= 60) return '#3ecf8e';
        if (score >= 40) return '#fea043';
        if (score >= 20) return '#ffeb3b';
        return '#f44336';
    }

    let gradientCounter = 0;

    /** SVG d'une icône remplie à `fillPercent` % (dégradé à arrêt net). */
    function createPartialIcon(fillPercent, color) {
        const gradId = `at-score-grad-${++gradientCounter}`;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '18');
        svg.setAttribute('height', '18');
        svg.innerHTML = `
            <defs>
                <linearGradient id="${gradId}">
                    <stop offset="${fillPercent}%" stop-color="${color}" />
                    <stop offset="${fillPercent}%" stop-color="rgba(255, 255, 255, 0.15)" />
                </linearGradient>
            </defs>
            <path d="${ICON_PATHS[DISPLAY_MODE]}" fill="url(#${gradId})" />`;
        return svg;
    }

    function buildBadge(score) {
        const color = getScoreColor(score);
        const ratingOutOf5 = (score / 100) * ICON_COUNT;

        const icons = Array.from({ length: ICON_COUNT }, (_, i) => {
            const fill = Math.round(Math.min(1, Math.max(0, ratingOutOf5 - i)) * 100);
            return createPartialIcon(fill, color);
        });

        return el('div', { className: 'at-score-badge', style: { '--at-score-color': color } },
            el('div', {
                className: 'at-score-badge-label',
                html: `<span class="at-score-badge-title">Score AniList</span>
                       <span class="at-score-badge-value">${escapeHtml(score)}% (${ratingOutOf5.toFixed(1)}/5)</span>`
            }),
            el('div', { className: 'at-score-badge-icons' }, icons)
        );
    }

    (AT.features ??= []).push({
        name: 'score-badge',
        init() {
            AT.router.registerMediaBlock({
                id: 'custom-anime-score-badge',
                getTarget: AT.sidebar.getReadySidebar,
                build: async ({ mediaId }) => {
                    const media = await AT.anilistApi.getMedia(mediaId);
                    return media?.weightedScore ? buildBadge(media.weightedScore) : null;
                },
                insert: (element, sidebar) => AT.sidebar.insertOrdered(sidebar, element, AT.sidebar.ORDER.SCORE)
            });
        }
    });
})();
