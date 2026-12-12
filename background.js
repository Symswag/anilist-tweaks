/* ==========================================================================
   SERVICE WORKER
   Rafraîchit le calendrier VF de Crunchyroll et la liste des séries doublées
   à la demande des notifications d'anilist.co (les content scripts ne peuvent pas appeler crunchyroll.com
   directement à cause du CORS).
   ========================================================================== */

importScripts('scripts/api/crunchyrollApi.js');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // VF disponible pour des séries Crunchyroll (notifications de fin de diffusion)
    if (message?.type === 'at:cr-series-vf') {
        globalThis.AT.crunchyrollApi.refreshSeriesVf(message.seriesIds)
            .then(() => sendResponse({ ok: true }));
        return true;
    }
    if (message?.type !== 'at:cr-calendar-refresh') return false;
    globalThis.AT.crunchyrollApi.refresh({ force: Boolean(message.force) })
        .then(cache => sendResponse({ ok: !cache?.error, error: cache?.error || null }));
    return true; // Réponse asynchrone
});
