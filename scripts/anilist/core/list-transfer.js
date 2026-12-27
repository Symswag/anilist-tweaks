/* ==========================================================================
   TRANSFERTS ENTRE LISTES PERSONNALISÉES
   Applique les règles configurées (transferRules) : quand un anime est
   complètement sorti (ou que sa VF l'est), il peut quitter certaines listes
   personnalisées pour en rejoindre d'autres. Une règle concerne les anime
   présents dans TOUTES ses listes à quitter (from).
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.listTransfer) return;

    // Conditions des déclencheurs (libellés dans AT.config.TRANSFER_TRIGGERS)
    const CONDITIONS = {
        finished: media => media.status === 'FINISHED',
        vf: (media, vf) => media.status === 'FINISHED' && vf.platforms.some(item => item.state === 'complete')
    };

    /** Vrai si `rule` exige toutes les listes de `other`, et au moins une de plus. */
    function isMoreSpecific(rule, other) {
        return rule.from.length > other.from.length && other.from.every(name => rule.from.includes(name));
    }

    /**
     * Règles concernant un anime d'après ses listes, que leur déclencheur soit rempli ou non.
     * Une règle plus précise écarte les plus générales, même si elle n'est pas encore remplie :
     * un anime de « Not Yet » + « Waiting VF » attend sa VF au lieu de suivre la règle de « Not Yet ».
     */
    function candidateRules(rules, listNames) {
        const matching = rules.filter(rule => rule.from.every(name => listNames.has(name)));
        return matching.filter(rule => !matching.some(other => isMoreSpecific(other, rule)));
    }

    /** Première règle applicable maintenant (null si aucune). `vf` : résultat de AT.vfStatus.forMedia. */
    function findRule(rules, listNames, media, vf) {
        return candidateRules(rules, listNames).find(rule => CONDITIONS[rule.trigger](media, vf)) || null;
    }

    /** mediaId -> { media, listNames } pour les anime présents dans les listes personnalisées données. */
    function indexMedia(lists, wantedNames) {
        const index = new Map();
        lists.filter(list => list.isCustomList && wantedNames.has(list.name)).forEach(list => {
            list.entries.forEach(({ media }) => {
                if (!index.has(media.id)) index.set(media.id, { media, listNames: new Set() });
                index.get(media.id).listNames.add(list.name);
            });
        });
        return index;
    }

    /**
     * Retire et ajoute un anime à des listes personnalisées, sans toucher aux autres.
     * Ses listes sont relues sur AniList juste avant : l'enregistrement les remplace toutes.
     * `required` : listes où il doit encore figurer.
     * Renvoie { removed, added } : ce qui a réellement changé (de quoi annuler).
     */
    async function change(mediaId, { remove, add, required = [] }) {
        const { userError } = AT.utils;
        AT.anilistApi.forgetMedia(mediaId);
        const [media, viewer] = await Promise.all([AT.anilistApi.getMedia(mediaId), AT.anilistApi.getViewer()]);

        const saved = media?.mediaListEntry?.customLists;
        if (!saved) throw userError("Cet anime n'est plus dans tes listes AniList.");
        const before = Object.keys(saved).filter(name => saved[name] === true);

        const left = required.find(name => !before.includes(name));
        if (left) throw userError(`Cet anime n'est plus dans « ${left} » : actualise les notifications.`);

        // AniList ignorerait une liste inconnue : l'anime quitterait ses listes sans en rejoindre
        const known = viewer?.mediaListOptions?.animeList?.customLists || [];
        const missing = add.find(name => !known.includes(name));
        if (missing) throw userError(`La liste personnalisée « ${missing} » n'existe pas (ou plus) sur AniList.`);

        const after = [...new Set([...before.filter(name => !remove.includes(name)), ...add])];
        const entry = await AT.anilistApi.saveMediaListEntry(mediaId, { customLists: after });
        if (!entry) throw userError('AniList a renvoyé une réponse vide.');

        AT.collection.setCustomLists(mediaId, after);
        return {
            removed: before.filter(name => !after.includes(name)),
            added: after.filter(name => !before.includes(name))
        };
    }

    /** Applique une règle à un anime. Lève une erreur affichable en cas d'échec. */
    function apply(mediaId, rule) {
        return change(mediaId, { remove: rule.from, add: rule.to, required: rule.from });
    }

    /** Annule un transfert à partir de ce que `apply` a renvoyé. */
    function undo(mediaId, { removed, added }) {
        return change(mediaId, { remove: added, add: removed });
    }

    AT.listTransfer = { candidateRules, findRule, indexMedia, apply, undo };
})();
