/* ==========================================================================
   SYNCHRONISATION ANILIST -> SUPABASE
   Récupère les dernières activités "completed"/"rewatched" de l'utilisateur,
   enregistre les dates de fin dans Supabase, puis retire l'anime de la liste
   personnalisées configurées (ex: "Close At Hand").
   Utilisé par le bouton de synchro (anilist.co) et par la sync vidéo.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.historySync) return;

    const COMPLETION_STATUSES = new Set(['completed', 'rewatched']);

    /**
     * Retire un média (issu des activités, avec son entrée de liste) des listes
     * personnalisées données où il figure.
     */
    async function removeFromCustomLists(media, listNames) {
        const customLists = media.mediaListEntry?.customLists;
        if (!customLists) return false;

        const toRemove = listNames.filter(name => customLists[name] === true);
        if (!toRemove.length) return false;

        const remainingLists = Object.keys(customLists)
            .filter(name => customLists[name] === true && !toRemove.includes(name));

        await AT.anilistApi.saveMediaListEntry(media.id, { customLists: remainingLists });
        console.log(`[AniList Tweaks] Retiré de ${toRemove.map(name => `"${name}"`).join(', ')} : ${media.title?.userPreferred || media.id}`);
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
        const mediaById = new Map();
        activities
            .filter(act => act.media && COMPLETION_STATUSES.has(act.status))
            .forEach(act => {
                if (latestByMedia.has(act.media.id)) return;
                latestByMedia.set(act.media.id, act.createdAt * 1000);
                mediaById.set(act.media.id, act.media);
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

        // Retrait des listes configurées (non bloquant : une erreur ici n'annule pas la synchro)
        const removeLists = AT.config.parseRemoveLists(config.removeList);
        if (removeLists.length && config.anilistToken) {
            // Lancés ensemble : anilistApi regroupe les sauvegardes dans une seule requête
            await Promise.all(rows.map(row =>
                removeFromCustomLists(mediaById.get(row.media_id), removeLists).catch(err => {
                    console.error(`[AniList Tweaks] Retrait des listes (${removeLists.join(', ')}) impossible :`, err);
                })
            ));
        }

        return rows.length;
    }

    AT.historySync = { run };
})();
