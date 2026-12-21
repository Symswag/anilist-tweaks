/* ==========================================================================
   DIAGNOSTIC DES ÉCHECS RÉSEAU
   Depuis une page, le navigateur masque la cause d'un échec (« Failed to fetch »),
   y compris quand le serveur a répondu « trop de requêtes » sans en-têtes CORS.
   Le service worker n'a pas cette limite : il refait un essai et lit le code HTTP.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.network) return;

    const PROBE_TIMEOUT_MS = 8000;
    const DEFAULT_RATE_LIMIT_S = 60; // Limite par minute, si le serveur ne précise pas l'attente
    const MAX_WAIT_S = 300;          // Au-delà, on abandonne plutôt que de faire patienter
    const MAX_RATE_LIMIT_RETRIES = 5;
    const RETRY_DELAYS_S = [10, 30, 60]; // Panne ou coupure : attentes successives

    // Requêtes d'essai minimales, sans aucune donnée de l'utilisateur
    const ANILIST_PROBE = {
        url: 'https://graphql.anilist.co',
        options: {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: '{"query":"{__typename}"}'
        }
    };

    /** Attente demandée par le serveur en secondes, ou null (l'en-tête n'est pas toujours lisible). */
    function retryAfter(response) {
        return parseInt(response.headers.get('Retry-After'), 10) || null;
    }

    /** Service worker uniquement. { status, retryAfter }, status 0 si le serveur ne répond pas. */
    async function probe({ url, options = {} }) {
        try {
            const response = await fetch(url, { ...options, credentials: 'omit', signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
            return { status: response.status, retryAfter: retryAfter(response) };
        } catch {
            return { status: 0, retryAfter: null };
        }
    }

    /** Message commun aux services pour un code HTTP, ou null si le code n'a rien de particulier. */
    function statusMessage(service, status) {
        if (status === 429) return `Trop de requêtes envoyées à ${service} : la limite est atteinte.`;
        if (status === 540) return `Le projet ${service} est en pause : réactive-le sur supabase.com.`;
        if (status >= 500) return `${service} est en panne ou en maintenance (HTTP ${status}).`;
        return null;
    }

    /** Cherche pourquoi un fetch a échoué sans réponse. Renvoie { status, message, retryAfter }. */
    async function explainFailure(service, request) {
        if (!navigator.onLine) return { status: 0, message: 'Tu es hors ligne : vérifie ta connexion internet.' };

        const result = await chrome.runtime.sendMessage({ type: 'at:probe', request }).catch(() => null);
        const status = result?.status || 0;
        const known = statusMessage(service, status);
        if (known) return { status, message: known, retryAfter: result.retryAfter };
        if (status) return { status: 0, message: `La requête vers ${service} a été interrompue ou bloquée (bloqueur de pub, VPN ?).` };
        return { status: 0, message: `${service} ne répond pas : le service est inaccessible ou bloqué par ton réseau.` };
    }

    /**
     * Secondes à attendre avant de renvoyer une requête, ou null s'il faut abandonner.
     * `attempt` : nombre de renvois déjà faits. Status 0 = aucune réponse.
     */
    function retryDelay(status, wait, attempt) {
        if (status === 429) {
            const delay = (wait || DEFAULT_RATE_LIMIT_S) + 1; // Marge : la limite est comptée à la seconde
            return attempt < MAX_RATE_LIMIT_RETRIES && delay <= MAX_WAIT_S ? delay : null;
        }
        if (status === 0 || (status >= 500 && status !== 540)) return RETRY_DELAYS_S[attempt] ?? null;
        return null;
    }

    let waitListener = null;

    /** Définit comment la page annonce une attente : (message, secondes) => void. */
    function onWait(listener) {
        waitListener = listener;
    }

    function announceWait(message, seconds) {
        waitListener?.(message, seconds);
    }

    AT.network = { ANILIST_PROBE, retryAfter, probe, statusMessage, explainFailure, retryDelay, onWait, announceWait };
})();
