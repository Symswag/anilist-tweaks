/* ==========================================================================
   HUB "SEARCH EXTERNAL LINKS" : MAL, Nautiljon, Fandom, ANN
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});

    /** Nettoie un titre pour la recherche Nautiljon (saisons, formats, sous-titres...). */
    function cleanTitleForNautiljon(title) {
        return title
            // 1. Parenthèses/crochets : (TV), [OVA], etc.
            .replace(/\s*[([][^)\]]*[)\]]/g, '')
            // 2. Sous-titres après deux-points (ex: "Titre: Sous-titre")
            .replace(/:\s+.*/, '')
            // 3. Tirets séparateurs (ex: "Titre - Arc 2")
            .replace(/\s+[-–—]\s+.*/, '')
            // 4. Saisons/Parties (ex: "2nd Season", "Season Two", "Part 2")
            .replace(/\b((first|second|third|fourth|fifth|final|\d+(st|nd|rd|th)?)\s+season|(the\s+)?final\s+season|season\s+(\d+|one|two|three|four|five)|part\s+(\d+|one|two|three|four|five)|cour\s+(\d+|one|two|three|four|five))\b/gi, '')
            // 5. Formats/Type de média (ex: OVA, OAV, ONA, Movie, Special)
            .replace(/\b(OVA|OAV|ONA|Movie|Film|Specials?)\b/gi, '')
            // 6. Espaces doubles et nettoyage des bordures
            .replace(/\s+/g, ' ')
            .trim();
    }

    // Triés dans l'ordre d'affichage
    const SEARCH_SITES = [
        {
            name: 'MyAnimeList',
            color: '#2e51a2',
            domain: 'https://myanimelist.net',
            getUrl: ({ idMal, type }) => idMal
                ? { url: `https://myanimelist.net/${type === 'manga' ? 'manga' : 'anime'}/${idMal}`, isDirect: true }
                : null
        },
        {
            name: 'Fandom Wiki',
            color: '#fa005a',
            domain: 'https://www.fandom.com',
            getUrl: ({ title }) => title
                ? { url: `https://www.google.com/search?q=${encodeURIComponent(`${title} wiki`)}`, isDirect: false }
                : null
        },
        {
            name: 'Nautiljon',
            color: '#ecb044',
            domain: 'https://www.nautiljon.com',
            getUrl: ({ title }) => title
                ? { url: `https://www.nautiljon.com/search.php?q=${encodeURIComponent(cleanTitleForNautiljon(title))}&st=2e6b850a4332ca60033eba1754aa0b1f`, isDirect: false }
                : null
        },
        {
            name: 'Anime News Network',
            color: '#0055a5',
            domain: 'https://www.animenewsnetwork.com',
            getUrl: ({ title }) => title
                ? { url: `https://www.animenewsnetwork.com/encyclopedia/search/name?q=${encodeURIComponent(title)}`, isDirect: false }
                : null
        }
    ];

    function buildHub(media, type) {
        const context = {
            idMal: media.idMal,
            type,
            title: media.title?.english || media.title?.userPreferred || ''
        };

        const buttons = SEARCH_SITES
            .map(site => {
                const result = site.getUrl(context);
                return result?.url ? AT.sidebar.createLinkButton(site, result, `Search on ${site.name}`) : null;
            })
            .filter(Boolean);

        return buttons.length ? AT.sidebar.createLinkHub('Search External Links', buttons) : null;
    }

    (AT.features ??= []).push({
        name: 'search-hub',
        init() {
            AT.router.registerMediaBlock({
                id: 'fr-search-links-hub',
                mediaTypes: ['anime', 'manga'],
                getTarget: AT.sidebar.getReadySidebar,
                build: async ({ mediaId, mediaType }) => {
                    const media = await AT.anilistApi.getMedia(mediaId);
                    return media ? buildHub(media, mediaType) : null;
                },
                insert: (element, sidebar) => AT.sidebar.insertOrdered(sidebar, element, AT.sidebar.ORDER.SEARCH)
            });
        }
    });
})();
