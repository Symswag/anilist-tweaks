/* ==========================================================================
   SERVICE WORKER
   Lance la connexion OAuth Supabase demandée par le popup.
   Rafraîchit le calendrier VF de Crunchyroll et la liste des séries doublées
   à la demande des notifications d'anilist.co (les content scripts ne peuvent pas appeler crunchyroll.com
   directement à cause du CORS).
   ========================================================================== */

importScripts('scripts/api/crunchyrollApi.js', 'scripts/api/supabaseManagement.js');

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Connexion Supabase lancée depuis le popup : faite ici, car le popup se ferme
    // dès que la fenêtre de connexion prend le focus
    if (message?.type === 'at:supabase-login') {
        globalThis.AT.supabaseManagement.login()
            .then(() => sendResponse({ ok: true }))
            .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;
    }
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
