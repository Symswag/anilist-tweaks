/* ==========================================================================
   SERVICE WORKER
   Lance la connexion OAuth Supabase demandée par le popup.
   Rafraîchit le calendrier VF de Crunchyroll et l'état de la VF des anime
   (Crunchyroll, ADN, Netflix) à la demande des notifications d'anilist.co
   (les content scripts ne peuvent pas appeler ces sites directement à cause du CORS).
   ========================================================================== */

importScripts(
    'scripts/common/network.js',
    'scripts/api/crunchyrollApi.js',
    'scripts/api/adnApi.js',
    'scripts/api/netflixApi.js',
    'scripts/api/supabaseManagement.js'
);

/**
 * État de la VF d'une liste d'anime :
 * { crunchyroll: [seriesIds], netflix: [titleIds], adn: [{ id, titles }] }.
 * `force` : revérifie aussi les données récentes (actualisation manuelle).
 * Chaque plateforme est indépendante : l'échec de l'une ne bloque pas les autres.
 * Les résultats arrivent aux pages via chrome.storage.onChanged.
 */
let vfQueue = Promise.resolve();

function refreshVf(request) {
    // Une mise à jour à la fois : deux onglets ne doivent pas écraser le cache l'un de l'autre
    vfQueue = vfQueue.then(() => runVfRefresh(request));
    return vfQueue;
}

async function runVfRefresh(request) {
    const { crunchyrollApi, adnApi, netflixApi } = globalThis.AT;
    const options = { force: Boolean(request.force) };
    await Promise.allSettled([
        request.crunchyroll?.length ? crunchyrollApi.refreshSeriesVf(request.crunchyroll, options) : null,
        request.netflix?.length ? netflixApi.refresh(request.netflix, options) : null,
        request.adn?.length ? adnApi.refresh(request.adn, options) : null
    ]);
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    // Connexion Supabase lancée depuis le popup : faite ici, car le popup se ferme
    // dès que la fenêtre de connexion prend le focus
    if (message?.type === 'at:supabase-login') {
        globalThis.AT.supabaseManagement.login()
            .then(() => sendResponse({ ok: true }))
            .catch(err => sendResponse({ ok: false, error: err.message }));
        return true;
    }
    // État de la VF des anime affichés dans le centre de notifications
    if (message?.type === 'at:vf-refresh') {
        refreshVf(message).then(() => sendResponse({ ok: true }));
        return true;
    }
    // Cause d'un échec réseau, illisible depuis une page (cf. AT.network)
    if (message?.type === 'at:probe') {
        globalThis.AT.network.probe(message.request).then(sendResponse);
        return true;
    }
    if (message?.type !== 'at:cr-calendar-refresh') return false;
    globalThis.AT.crunchyrollApi.refresh({ force: Boolean(message.force) })
        .then(cache => sendResponse({ ok: !cache?.error, error: cache?.error || null }));
    return true; // Réponse asynchrone
});
