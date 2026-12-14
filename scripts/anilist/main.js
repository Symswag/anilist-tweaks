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

    (AT.features || []).forEach(feature => {
        try {
            feature.init(config);
        } catch (err) {
            console.error(`[AniList Tweaks] Échec d'initialisation du module "${feature.name}" :`, err);
        }
    });

    AT.router.start();
})();
