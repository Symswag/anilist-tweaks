/* ==========================================================================
   CALENDRIER VF DEPUIS CRUNCHYROLL.COM
   Solution de secours au service worker : depuis crunchyroll.com, les appels
   à l'API sont faits par la page elle-même et passent la protection Cloudflare.
   Rafraîchit le cache partagé si les données ont plus d'une heure.
   ========================================================================== */

(function () {
    'use strict';

    const AT = globalThis.AT;
    if (window !== window.top || !AT?.crunchyrollApi) return;

    AT.config.load().then(config => {
        if (config.crVfList) AT.crunchyrollApi.refresh();
    });
})();
