/* ==========================================================================
   HISTORIQUE DE VISIONNAGE SUPABASE (partagé par les cartes et le tri)
   Chargé une seule fois par page, puis gardé en mémoire.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.watchHistory) return;

    let supabase = null;
    let datesPromise = null;

    /** Map mediaId -> Date de fin, ou null si Supabase est indisponible. */
    function getDates() {
        if (!supabase) return Promise.resolve(null);
        datesPromise ??= supabase.getCompletionDates().catch(err => {
            console.error('[AniList Tweaks] Historique Supabase indisponible :', err);
            datesPromise = null; // Nouvel essai au prochain appel
            return null;
        });
        return datesPromise;
    }

    AT.watchHistory = {
        configure(config) { supabase = AT.supabaseApi.createClient(config); },
        getDates
    };
})();
