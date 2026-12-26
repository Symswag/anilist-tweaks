/* ==========================================================================
   HISTORIQUE DE VISIONNAGE SUPABASE (partagé par les cartes et le tri)
   Demandé une seule fois par page, puis gardé en mémoire. La copie de la visite
   précédente (chrome.storage.local) s'affiche en attendant la réponse.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.watchHistory) return;

    // Pause après un échec : getDates() est appelé à chaque mutation du DOM
    const RETRY_DELAY_MS = 60 * 1000;

    const STORAGE_KEY = 'watchDates'; // { source, entries: [[mediaId, timestamp]] }

    let supabase = null;
    let source = '';            // Projet + table : une copie venant d'ailleurs est ignorée
    let dates = null;           // Dernières dates connues
    let storedPromise = null;
    let freshPromise = null;
    let failedAt = 0;

    function configure(config) {
        supabase = AT.supabaseApi.createClient(config);
        source = JSON.stringify([config.supabaseUrl, config.tableName]);
    }

    /** Copie de la visite précédente (sans effet si les dates à jour sont déjà arrivées). */
    async function loadStored() {
        try {
            const { [STORAGE_KEY]: stored } = await chrome.storage.local.get(STORAGE_KEY);
            if (stored?.source !== source) return;
            dates ??= new Map(stored.entries.map(([mediaId, time]) => [mediaId, new Date(time)]));
        } catch { /* Copie illisible : on attend simplement Supabase */ }
    }

    function sameDates(a, b) {
        return a?.size === b.size && [...b].every(([mediaId, date]) => a.get(mediaId)?.getTime() === date.getTime());
    }

    async function loadFresh() {
        try {
            const fresh = await supabase.getCompletionDates();
            if (!sameDates(dates, fresh)) {
                dates = fresh;
                const entries = [...fresh].map(([mediaId, date]) => [mediaId, date.getTime()]);
                chrome.storage.local.set({ [STORAGE_KEY]: { source, entries } }).catch(() => {});
                AT.router.refresh(); // Remplace l'ancienne copie déjà affichée
            }
        } catch (err) {
            AT.notify.error(err, { title: 'Dates de visionnage indisponibles' });
            failedAt = Date.now();
            freshPromise = null; // Nouvel essai après la pause
        }
    }

    /** Map mediaId -> Date de fin, ou null si Supabase est indisponible. */
    async function getDates() {
        if (!supabase) return null;
        if (!freshPromise && Date.now() - failedAt >= RETRY_DELAY_MS) freshPromise = loadFresh();
        if (dates) return dates;

        await (storedPromise ??= loadStored());
        if (!dates) await freshPromise;
        return dates;
    }

    /** Relit les dates dans Supabase ; un échec est signalé et garde les dates déjà connues. */
    async function reload() {
        if (!supabase) return;
        freshPromise = loadFresh();
        await freshPromise;
    }

    AT.watchHistory = { configure, getDates, reload };
})();
