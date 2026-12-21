/* ==========================================================================
   HISTORIQUE DE VISIONNAGE SUPABASE (partagé par les cartes et le tri)
   Chargé une seule fois par page, puis gardé en mémoire.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.watchHistory) return;

    // Pause après un échec : getDates() est appelé à chaque mutation du DOM
    const RETRY_DELAY_MS = 60 * 1000;

    let supabase = null;
    let datesPromise = null;
    let failedAt = 0;

    /** Map mediaId -> Date de fin, ou null si Supabase est indisponible. */
    function getDates() {
        if (!supabase) return Promise.resolve(null);
        if (Date.now() - failedAt < RETRY_DELAY_MS) return Promise.resolve(null);
        datesPromise ??= supabase.getCompletionDates().catch(err => {
            AT.notify.error(err, { title: 'Dates de visionnage indisponibles' });
            failedAt = Date.now();
            datesPromise = null; // Nouvel essai après la pause
            return null;
        });
        return datesPromise;
    }

    AT.watchHistory = {
        configure(config) { supabase = AT.supabaseApi.createClient(config); },
        getDates
    };
})();
