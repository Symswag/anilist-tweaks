/* ==========================================================================
   HUB "WHERE TO WATCH?" : liens vers les plateformes de streaming
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});

    /**
     * Configuration standard d'un site : lien direct si AniList le référence
     * dans ses liens externes (selon `keywords`), sinon lien de recherche.
     */
    function createStreamingSite({ name, color, domain, searchUrl, keywords = [] }) {
        return {
            name,
            color,
            domain,
            getUrl: ({ title, findDirectLink }) => {
                const directLink = findDirectLink(keywords);
                if (directLink) return { url: directLink, isDirect: true };
                if (!title || !searchUrl) return null;
                return { url: `${searchUrl}${encodeURIComponent(title)}`, isDirect: false };
            }
        };
    }

    const STREAMING_SITES = [
        {
            name: 'WatchHentai',
            color: '#fcb900',
            domain: 'https://watchhentai.net',
            shouldDisplay: ({ genres }) => genres.includes('Hentai'),
            getUrl: ({ nativeTitle, title }) => {
                const query = nativeTitle || title;
                return query ? { url: `https://watchhentai.net/?s=${encodeURIComponent(query)}`, isDirect: false } : null;
            }
        },
        createStreamingSite({
            name: 'Crunchyroll',
            color: '#ff6600',
            domain: 'https://www.crunchyroll.com',
            searchUrl: 'https://www.crunchyroll.com/fr/search?q=',
            keywords: ['crunchyroll']
        }),
        createStreamingSite({
            name: 'ADN',
            color: '#00aae4',
            domain: 'https://animationdigitalnetwork.com',
            searchUrl: 'https://animationdigitalnetwork.com/video?search=',
            keywords: ['animationdigitalnetwork', 'adn.']
        }),
        createStreamingSite({
            name: 'Netflix',
            color: '#e50914',
            domain: 'https://www.netflix.com',
            searchUrl: 'https://www.netflix.com/search?q=',
            keywords: ['netflix']
        }),
        createStreamingSite({
            name: 'Disney+',
            color: '#00FF00',
            domain: 'https://www.disneyplus.com',
            searchUrl: 'https://www.disneyplus.com/search?q=',
            keywords: ['disneyplus', 'disney']
        }),
        createStreamingSite({
            name: 'VoirAnime',
            color: '#ffffff',
            domain: 'https://voir-anime.to',
            searchUrl: 'https://voir-anime.to/?post_type=wp-manga&s='
        }),
        createStreamingSite({
            name: 'Anime-sama',
            color: '#000000',
            domain: 'https://anime-sama.to',
            searchUrl: 'https://anime-sama.to/catalogue/?search='
        }),
        createStreamingSite({
            name: 'FRAnime',
            color: '#ea1d2e',
            domain: 'https://franime.fr',
            searchUrl: 'https://franime.fr/recherche?search='
        })
    ];

    function buildHub(media) {
        const externalUrls = (media.externalLinks || []).map(link => (link.url || '').toLowerCase());

        const context = {
            title: media.title?.english || media.title?.romaji || '',
            nativeTitle: media.title?.native || '',
            genres: media.genres || [],
            findDirectLink: (keywords) => {
                if (!keywords.length) return null;
                const index = externalUrls.findIndex(url => keywords.some(kw => url.includes(kw)));
                return index >= 0 ? media.externalLinks[index].url : null;
            }
        };

        const buttons = STREAMING_SITES
            .filter(site => !site.shouldDisplay || site.shouldDisplay(context))
            .map(site => {
                const result = site.getUrl(context);
                if (!result?.url) return null;
                const label = `${result.isDirect ? 'Watch' : 'Search'} on ${site.name}`;
                return AT.sidebar.createLinkButton(site, result, label);
            })
            .filter(Boolean);

        return buttons.length ? AT.sidebar.createLinkHub('Where to watch?', buttons) : null;
    }

    (AT.features ??= []).push({
        name: 'streaming-hub',
        init() {
            AT.router.registerMediaBlock({
                id: 'fr-streaming-platforms',
                getTarget: AT.sidebar.getReadySidebar,
                build: async ({ mediaId }) => {
                    const media = await AT.anilistApi.getMedia(mediaId);
                    return media ? buildHub(media) : null;
                },
                insert: (element, sidebar) => AT.sidebar.insertOrdered(sidebar, element, AT.sidebar.ORDER.STREAMING)
            });
        }
    });
})();
