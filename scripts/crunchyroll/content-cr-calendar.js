/* ==========================================================================
   CALENDRIER VF DEPUIS CRUNCHYROLL.COM
   Solution de secours au service worker : depuis crunchyroll.com, les appels
   à l'API sont faits par la page elle-même et passent la protection Cloudflare.
   Rafraîchit le cache partagé si les données ont plus d'une heure, et vérifie
   la VF des séries que le service worker n'a pas pu consulter.
   ========================================================================== */

(function () {
    'use strict';

    const AT = globalThis.AT;
    if (window !== window.top || !AT?.crunchyrollApi) return;

    AT.config.load().then(async config => {
        if (config.crVfList) AT.crunchyrollApi.refresh();
        const { wanted } = await AT.crunchyrollApi.readSeriesVf();
        if (wanted.length) AT.crunchyrollApi.refreshSeriesVf(wanted);
    });
})();
