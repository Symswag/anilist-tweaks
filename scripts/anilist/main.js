/* ==========================================================================
   POINT D'ENTRÉE ANILIST.CO
   Chargé en dernier : lit la configuration, initialise chaque module
   enregistré dans AT.features, puis démarre le routeur.
   ========================================================================== */

(async function () {
    'use strict';

    const AT = globalThis.AT;
    if (!AT || AT.started) return;
    AT.started = true;

    const config = await AT.config.load();
    AT.collection.configure(config);
    AT.watchHistory.configure(config);

    // Fiche ouverte directement : ses données partent dans la même requête que la collection
    const { mediaId, mediaType } = AT.router.getRoute();
    if (mediaId) {
        AT.anilistApi.getMedia(mediaId).catch(() => {}); // L'erreur est signalée par les blocs concernés
        if (mediaType === 'anime' && config.anilistToken) AT.anilistApi.getViewer().catch(() => {});
    }

    (AT.features || []).forEach(feature => {
        try {
            feature.init(config);
        } catch (err) {
            console.error(`[AniList Tweaks] Échec d'initialisation du module "${feature.name}" :`, err);
        }
    });

    AT.router.start();
})();
