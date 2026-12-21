/* ==========================================================================
   MODULE API SUPABASE (historique des dates de visionnage)
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.supabaseApi) return;

    /** Message affichable pour une réponse en erreur. */
    async function errorMessage(response, tableName) {
        if (response.status === 401 || response.status === 403) return 'Supabase refuse l\'accès : vérifie la clé et les droits de la table.';
        if (response.status === 404) return `Table Supabase « ${tableName} » introuvable.`;
        const known = AT.network.statusMessage('Supabase', response.status);
        if (known) return known;
        const json = await response.json().catch(() => null);
        return `Supabase a renvoyé une erreur (HTTP ${response.status})${json?.message ? ` : ${json.message}` : '.'}`;
    }

    /**
     * Crée un client pour la table d'historique à partir de la configuration.
     * Renvoie null si Supabase n'est pas configuré.
     */
    function createClient({ supabaseUrl, supabaseKey, tableName }) {
        if (!supabaseUrl || !supabaseKey) return null;

        const baseUrl = `${supabaseUrl.replace(/\/+$/, '')}/rest/v1/${encodeURIComponent(tableName || 'anime_history')}`;
        // Les nouvelles clés « sb_publishable_… » ne sont pas des JWT : seul l'en-tête apikey est envoyé
        const headers = supabaseKey.startsWith('sb_')
            ? { apikey: supabaseKey }
            : { apikey: supabaseKey, Authorization: `Bearer ${supabaseKey}` };

        async function request(query = '', options = {}, attempt = 0) {
            let failure = null; // Cause d'un fetch rejeté : { status, message, retryAfter }
            const response = await fetch(`${baseUrl}${query}`, {
                ...options,
                headers: { ...headers, ...(options.headers || {}) }
            }).catch(async () => {
                failure = await AT.network.explainFailure('Supabase', { url: baseUrl });
                return null;
            });
            if (response?.ok) return response.status === 204 ? null : response.json().catch(() => null);

            // Limite atteinte : on patiente puis on renvoie. Les pannes, elles, sont signalées tout de suite
            // pour ne pas retarder les blocs qui peuvent s'afficher sans Supabase.
            if ((response ?? failure).status === 429) {
                const wait = AT.network.retryDelay(429, response ? AT.network.retryAfter(response) : failure.retryAfter, attempt);
                if (wait !== null) {
                    AT.network.announceWait(AT.network.statusMessage('Supabase', 429), wait);
                    await new Promise(resolve => setTimeout(resolve, wait * 1000));
                    return request(query, options, attempt + 1);
                }
            }
            throw AT.utils.userError(response ? await errorMessage(response, tableName || 'anime_history') : failure.message);
        }

        /** Map mediaId -> Date de fin pour un ensemble d'IDs (ou toute la table si ids est omis). */
        async function getCompletionDates(ids = null) {
            if (ids && ids.length === 0) return new Map();
            const filter = ids ? `media_id=in.(${ids.map(Number).join(',')})&` : '';

            // Pagination : Supabase limite par défaut le nombre de lignes renvoyées (1000)
            const PAGE_SIZE = 1000;
            const map = new Map();
            for (let offset = 0; ; offset += PAGE_SIZE) {
                const rows = await request(`?${filter}select=media_id,completed_at&order=media_id&limit=${PAGE_SIZE}&offset=${offset}`) || [];
                rows.forEach(row => map.set(row.media_id, new Date(row.completed_at)));
                if (rows.length < PAGE_SIZE) break;
            }
            return map;
        }

        async function getCompletionDate(mediaId) {
            const map = await getCompletionDates([mediaId]);
            return map.get(Number(mediaId)) || null;
        }

        /** Insère ou met à jour des lignes { media_id, completed_at }. */
        async function upsert(rows) {
            if (!rows.length) return;
            await request('', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates' },
                body: JSON.stringify(rows)
            });
        }

        return { getCompletionDates, getCompletionDate, upsert };
    }

    AT.supabaseApi = { createClient };
})();
