/* ==========================================================================
   SYNCHRONISATION ANILIST -> SUPABASE
   Récupère les dernières activités "completed"/"rewatched" de l'utilisateur,
   enregistre les dates de fin dans Supabase, puis retire l'anime de la liste
   personnalisée configurée (ex: "Close At Hand").
   Utilisé par le bouton de synchro (anilist.co) et par la sync vidéo.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.historySync) return;

    const COMPLETION_STATUSES = new Set(['completed', 'rewatched']);

    /** Retire un média d'une liste personnalisée s'il y figure. */
    async function removeFromCustomList(mediaId, listName) {
        const media = await AT.anilistApi.getMedia(mediaId, { fresh: true });
        const customLists = media?.mediaListEntry?.customLists;
        if (!customLists || customLists[listName] !== true) return false;

        const remainingLists = Object.keys(customLists)
            .filter(name => customLists[name] === true && name !== listName);

        await AT.anilistApi.saveMediaListEntry(mediaId, { customLists: remainingLists });
        console.log(`[AniList Tweaks] Retiré de la liste "${listName}" : ${media.title?.userPreferred || mediaId}`);
        return true;
    }

    /**
     * Lance la synchronisation. Lève une erreur en cas d'échec
     * (le bouton de synchro peut ainsi afficher un état d'erreur).
     * @returns {Promise<number>} nombre de dates enregistrées
     */
    async function run(config) {
        const supabase = AT.supabaseApi.createClient(config);
        if (!supabase) throw new Error('Supabase non configuré.');
        if (!config.anilistUsername) throw new Error('Pseudo AniList non configuré.');

        const userId = await AT.anilistApi.getUserId(config.anilistUsername);
        if (!userId) throw new Error(`Utilisateur AniList introuvable : ${config.anilistUsername}`);

        const activities = await AT.anilistApi.getRecentListActivities(userId);

        // Activités triées de la plus récente à la plus ancienne : on garde la première par média
        // (sinon l'upsert Supabase échoue si un même media_id apparaît deux fois)
        const latestByMedia = new Map();
        activities
            .filter(act => act.media && COMPLETION_STATUSES.has(act.status))
            .forEach(act => {
                if (!latestByMedia.has(act.media.id)) latestByMedia.set(act.media.id, act.createdAt * 1000);
            });

        if (latestByMedia.size === 0) return 0;

        const existingDates = await supabase.getCompletionDates([...latestByMedia.keys()]);

        const rows = [];
        latestByMedia.forEach((completedAt, mediaId) => {
            const existing = existingDates.get(mediaId);
            if (!existing || completedAt > existing.getTime()) {
                rows.push({ media_id: mediaId, completed_at: new Date(completedAt).toISOString() });
            }
        });

        if (rows.length === 0) return 0;

        await supabase.upsert(rows);

        // Retrait de la liste configurée (non bloquant : une erreur ici n'annule pas la synchro)
        if (config.removeList && config.anilistToken) {
            for (const row of rows) {
                try {
                    await removeFromCustomList(row.media_id, config.removeList);
                } catch (err) {
                    console.error(`[AniList Tweaks] Retrait de la liste "${config.removeList}" impossible :`, err);
                }
            }
        }

        return rows.length;
    }

    AT.historySync = { run, removeFromCustomList };
})();
