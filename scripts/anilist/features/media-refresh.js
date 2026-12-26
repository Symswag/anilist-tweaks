/* ==========================================================================
   ACTUALISATION DES BLOCS AJOUTÉS AUX FICHES ANIME
   Après plus d'une minute d'absence (autre onglet, autre fenêtre ou autre page
   d'AniList), les données affichées par l'extension sont relues. Les anciens
   blocs restent en place jusqu'à la réponse. Les données d'AniList lui-même ne
   sont pas concernées.
   Déclaré avant les autres features : au retour sur une fiche, son handler doit
   vider le cache avant que les blocs ne demandent leurs données.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});

    const MIN_AWAY_MS = 60 * 1000;

    let awaySince = null;       // Début de l'absence (onglet masqué ou fenêtre quittée)
    let currentAnime = null;    // Anime de la page affichée
    const leftAt = new Map();   // mediaId -> moment où l'on a quitté sa fiche

    function onLeave() {
        awaySince ??= Date.now();
    }

    function onReturn() {
        if (awaySince === null || document.visibilityState !== 'visible') return;
        const away = Date.now() - awaySince;
        awaySince = null;

        // Extension rechargée : cet ancien script n'a plus accès aux API chrome.*
        if (away < MIN_AWAY_MS || !chrome.runtime?.id) return;
        const { mediaType, mediaId } = AT.router.getRoute();
        if (mediaType !== 'anime') return;

        AT.anilistApi.forgetMedia(mediaId);
        AT.router.reloadMediaBlocks();
    }

    (AT.features ??= []).push({
        name: 'media-refresh',
        init() {
            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState === 'hidden') onLeave();
                else onReturn();
            });
            // Fenêtre restée visible à côté d'une autre : visibilitychange n'est pas émis
            window.addEventListener('blur', onLeave);
            window.addEventListener('focus', onReturn);

            // Navigation dans AniList : les blocs sont reconstruits, mais depuis le cache
            AT.router.register(({ mediaType, mediaId }) => {
                const anime = mediaType === 'anime' ? mediaId : null;
                if (anime === currentAnime) return; // Inclut les onglets d'une même fiche
                if (currentAnime) leftAt.set(currentAnime, Date.now());
                currentAnime = anime;
                if (leftAt.has(anime) && Date.now() - leftAt.get(anime) >= MIN_AWAY_MS) {
                    AT.anilistApi.forgetMedia(anime);
                }
            });
        }
    });
})();
