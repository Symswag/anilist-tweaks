/* ==========================================================================
   COULEUR DES SCORES SUR LES CARTES (dégradé rouge → jaune → vert)
   - cartes des listes (/user/<pseudo>/animelist) : note de l'utilisateur
   - cartes de recherche / d'accueil : score moyen AniList en %
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});

    // Bornes du dégradé (sur 100) : les scores se concentrent entre 50 et 90,
    // un dégradé étalé de 0 à 100 les rendrait presque tous verts
    const RED_MAX = 40;
    const GREEN_MIN = 85;
    const GREEN_HUE = 120;

    // Format à 3 smileys : équivalents sur 100
    const SMILEY_SCORES = { 1: 35, 2: 60, 3: 85 };

    // Utilisateurs notant sur 100, mémorisés pour que l'échelle ne change pas quand la liste est filtrée
    const usersOn100 = new Set();

    function scoreHue(score) {
        const ratio = (score - RED_MAX) / (GREEN_MIN - RED_MAX);
        return Math.round(Math.min(1, Math.max(0, ratio)) * GREEN_HUE);
    }

    /** Applique la couleur à un élément, ou la retire si `score` est nul (pas de note). */
    function applyColor(element, score) {
        element.classList.toggle('at-score-colored', score > 0);
        if (score > 0) element.style.setProperty('--at-score-hue', scoreHue(score));
        else element.style.removeProperty('--at-score-hue');
    }

    /** Ramène la note d'une carte de liste sur 100 (`pointMax` : 10 ou 100 pour les formats numériques). */
    function normalizeListScore(element, pointMax) {
        const score = Number(element.getAttribute('score')) || 0;
        const icon = element.querySelector('svg');
        if (!icon) return score * (100 / pointMax);
        return icon.dataset.icon === 'star' ? score * 20 : SMILEY_SCORES[score] || 0;
    }

    function colorListCards(route) {
        const elements = [...document.querySelectorAll('.entry-card .score[score]')];
        if (!elements.length) return;

        // Le format de notation n'est pas dans la page : une note supérieure à 10 révèle un barème sur 100
        const user = route.path.split('/')[2];
        if (elements.some(element => Number(element.getAttribute('score')) > 10)) usersOn100.add(user);
        const pointMax = usersOn100.has(user) ? 100 : 10;

        elements.forEach(element => applyColor(element, normalizeListScore(element, pointMax)));
    }

    function colorMediaCards() {
        document.querySelectorAll('.score span.percentage').forEach(element => {
            applyColor(element, parseInt(element.textContent, 10) || 0);
        });
    }

    (AT.features ??= []).push({
        name: 'score-colors',
        init() {
            AT.router.register(route => {
                colorListCards(route);
                colorMediaCards();
            }, { immediate: true });
        }
    });
})();
