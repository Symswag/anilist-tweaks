/* ==========================================================================
   BLOC "INFORMATIONS & VISIONNAGE" + STUDIOS, GENRES ET TAGS (au-dessus des relations)
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, escapeHtml, daysSince, formatSeason, plural, DAY_MS } = AT.utils;

    const ICONS = {
        finished: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 15l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z',
        releasing: 'M8 5v14l11-7z',
        info: 'M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10 10-4.5 10-10S17.5 2 12 2zm1 15h-2v-6h2v6zm0-8h-2V7h2v2z',
        calendar: 'M19 4h-1V2h-2v2H8V2H6v2H5c-1.11 0-1.99.9-1.99 2L3 20c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 16H5V10h14v10zm0-12H5V6h14v2z',
        episodes: 'M21 3H3c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h5v2h8v-2h5c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H3V5h18v12z',
        duration: 'M11.99 2C6.47 2 2 6.48 2 12s4.47 10 9.99 10C17.52 22 22 17.52 22 12S17.52 2 11.99 2zM12 20c-4.42 0-8-3.58-8-8s3.58-8 8-8 8 3.58 8 8-3.58 8-8 8zm.5-13H11v6l5.25 3.15.75-1.23-4.5-2.67V7z',
        studio: 'M18 4l2 4h-3l-2-4h-2l2 4h-3l-2-4H8l2 4H7L5 4H4c-1.1 0-1.99.9-1.99 2L2 18c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V4h-4z',
        tag: 'M21.41 11.58l-9-9C12.05 2.22 11.55 2 11 2H4c-1.1 0-2 .9-2 2v7c0 .55.22 1.05.59 1.42l9 9c.36.36.86.58 1.41.58.55 0 1.05-.22 1.41-.59l7-7c.37-.36.59-.86.59-1.41 0-.55-.23-1.06-.59-1.42zM5.5 7C4.67 7 4 6.33 4 5.5S4.67 4 5.5 4 7 4.67 7 5.5 6.33 7 5.5 7z',
        check: 'M9 16.2L4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2z',
        cross: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
        rewatch: 'M12 4V1L8 5l4 4V6c3.31 0 6 2.69 6 6 0 1.01-.25 1.97-.7 2.8l1.46 1.46C19.54 15.03 20 13.57 20 12c0-4.42-3.58-8-8-8zm0 14c-3.31 0-6-2.69-6-6 0-1.01.25-1.97.7-2.8L5.24 7.74C4.46 8.97 4 10.43 4 12c0 4.42 3.58 8 8 8v3l4-4-4-4v3z'
    };

    const STATUS_THEMES = {
        FINISHED: { color: '#3db4f2', icon: ICONS.finished, label: 'Terminé (Finished)' },
        RELEASING: { color: '#3ecf8e', icon: ICONS.releasing, label: 'En cours (Releasing)' },
        NOT_YET_RELEASED: { color: '#ff9800', icon: ICONS.info, label: 'Pas encore sorti (Not Yet Released)' },
        CANCELLED: { color: '#ff9800', icon: ICONS.info, label: 'Annulé (Cancelled)' },
        HIATUS: { color: '#ff9800', icon: ICONS.info, label: 'En pause (Hiatus)' }
    };

    const SEASON_COLORS = {
        WINTER: '#3abfd8', // Bleu glacé
        SPRING: '#f06292', // Rose sakura
        SUMMER: '#ffb74d', // Jaune soleil
        FALL: '#ff7043'    // Orange automne
    };

    const GENRE_STYLES = {
        'Action': { color: '#f44336', icon: 'M12 2L4 5v6.09c0 5.05 3.41 9.76 8 10.91 4.59-1.15 8-5.86 8-10.91V5l-8-3z' },
        'Adventure': { color: '#ff9800', icon: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z' },
        'Comedy': { color: '#ffeb3b', icon: 'M12 2C6.47 2 2 6.47 2 12s4.47 10 10 10 10-4.47 10-10S17.53 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-5-9c.83 0 1.5-.67 1.5-1.5S7.83 8 7 8s-1.5.67-1.5 1.5S6.17 11 7 11zm10 0c.83 0 1.5-.67 1.5-1.5S17.83 8 17 8s-1.5.67-1.5 1.5.67 1.5 1.5 1.5zm-5 6c2.33 0 4.31-1.46 5.11-3.5H6.89c.8 2.04 2.78 3.5 5.11 3.5z' },
        'Drama': { color: '#9c27b0', icon: 'M12 3c-4.97 0-9 4.03-9 9 0 2.12.74 4.07 1.97 5.61L4.35 19.4c-.39.39-.39 1.02 0 1.41.39.39 1.02.39 1.41 0l1.9-1.9C9.2 19.55 10.55 20 12 20c4.97 0 9-4.03 9-9s-4.03-9-9-9zm-3 6c.83 0 1.5.67 1.5 1.5S9.83 12 9 12s-1.5-.67-1.5-1.5S8.17 9 9 9zm6 0c.83 0 1.5.67 1.5 1.5s-.67 1.5-1.5 1.5-1.5-.67-1.5-1.5.67-1.5 1.5-1.5zm-3 8c-2.03 0-3.8-1.11-4.75-2.75-.19-.33.05-.75.44-.75h8.62c.39 0 .63.42.44.75C15.8 15.89 14.03 17 12 17z' },
        'Ecchi': { color: '#e91e63', icon: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z' },
        'Fantasy': { color: '#673ab7', icon: 'M7.5 5.6L5 7l1.4-2.5L5 2l2.5 1.4L10 2 8.6 4.5 10 7 7.5 5.6zm12 9.8L17 14l1.4 2.5L17 19l2.5-1.4L22 19l-1.4-2.5L22 14l-2.5 1.4zM22 2l-2.5 1.4L17 2l1.4 2.5L17 7l2.5-1.4L22 7l-1.4-2.5L22 2zM14.37 7.29l-1.66-1.66c-.39-.39-1.02-.39-1.41 0L1.42 15.51c-.39.39-.39 1.02 0 1.41l1.66 1.66c.39.39 1.02.39 1.41 0l9.88-9.88c.39-.39.39-1.03 0-1.41z' },
        'Horror': { color: '#607d8b', icon: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 15c-.55 0-1-.45-1-1v-4c0-.55.45-1 1-1s1 .45 1 1v4c0 .55-.45 1-1 1zm1-8h-2V7h2v2z' },
        'Mahou Shoujo': { color: '#ff4081', icon: 'M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z' },
        'Mecha': { color: '#00bcd4', icon: 'M22 9V7h-2V5c0-1.1-.9-2-2-2H6c-1.1 0-2 .9-2 2v2H2v2h2v8c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V9h2zm-4 8H6V5h12v12z M7.5 9c.83 0 1.5-.67 1.5-1.5S8.33 6 7.5 6 6 6.67 6 7.5 6.67 9 7.5 9zm9 0c.83 0 1.5-.67 1.5-1.5S17.33 6 16.5 6s-1.5.67-1.5 1.5.67 1.5 1.5 1.5z' },
        'Music': { color: '#1de9b6', icon: 'M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z' },
        'Mystery': { color: '#3f51b5', icon: 'M15.5 14h-.79l-.28-.27C15.41 12.59 16 11.11 16 9.5 16 5.91 13.09 3 9.5 3S3 5.91 3 9.5 5.91 16 9.5 16c1.61 0 3.09-.59 4.23-1.57l.27.28v.79l5 4.99L20.49 19l-4.99-5zm-6 0C7.01 14 5 11.99 5 9.5S7.01 5 9.5 5 14 7.01 14 9.5 11.99 14 9.5 14z' },
        'Psychological': { color: '#009688', icon: 'M12 3c-4.97 0-9 4.03-9 9 0 2.12.74 4.07 1.97 5.61L4.35 19.4c-.39.39-.39 1.02 0 1.41.39.39 1.02.39 1.41 0l1.9-1.9C9.2 19.55 10.55 20 12 20c4.97 0 9-4.03 9-9s-4.03-9-9-9zm0 15c-3.31 0-6-2.69-6-6s2.69-6 6-6 6 2.69 6 6-2.69 6-6 6z' },
        'Romance': { color: '#ff2a6d', icon: 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z' },
        'Sci-Fi': { color: '#00e5ff', icon: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z' },
        'Slice of Life': { color: '#8bc34a', icon: 'M20 3H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h4v2h8v-2h4c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 14H4V5h16v12z' },
        'Sports': { color: '#ff6f00', icon: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 17.93c-3.95-.49-7-3.85-7-7.93 0-.62.08-1.21.21-1.79L9 15v1c0 1.1.9 2 2 2v1.93zm6.9-2.54c-.26-.81-1-1.39-1.9-1.39h-1v-3c0-.55-.45-1-1-1H8v-2h2c.55 0 1-.45 1-1V7h2c1.1 0 2-.9 2-2v-.41c2.93 1.19 5 4.06 5 7.41 0 2.08-.8 3.97-2.1 5.39z' },
        'Supernatural': { color: '#7c4dff', icon: 'M12 2L4.5 20.29l.71.71L12 18l6.79 3 .71-.71z' },
        'Thriller': { color: '#d50000', icon: 'M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z' }
    };

    const DEFAULT_GENRE_STYLE = { color: '#9e9e9e', icon: 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1 15h-2v-2h2v2zm0-4h-2V7h2v6z' };

    const STUDIO_COLOR = '#ffa726';
    const TAG_COLOR = '#7e8ce0';
    const SPOILER_TAG_COLOR = '#e57373';
    const MAX_TAGS = 5; // Tags affichés avant de déplier la liste

    /** Badge coloré : la couleur de fond est dérivée de --c via color-mix (cf. anilist.css). */
    function badge(color, iconPath, text, tag = 'div', attrs = {}) {
        return el(tag, {
            className: 'at-badge',
            style: { '--c': color },
            attrs,
            html: `${svgIcon(iconPath, 'at-badge-icon')}<span>${escapeHtml(text)}</span>`
        });
    }

    /** Badge cliquable. */
    function linkBadge(color, iconPath, text, href, attrs = {}) {
        const link = badge(color, iconPath, text, 'a', { href, ...attrs });
        link.classList.add('is-link');
        return link;
    }

    /** URL de la recherche AniList filtrée sur un genre ou un tag (même paramètre pour les deux). */
    function searchUrl(name) {
        return `/search/anime?genres=${encodeURIComponent(name)}`;
    }

    /** Durée d'un épisode : "24 min / épisode", ou "1h 55min" pour un film ou un épisode unique. */
    function formatEpisodeDuration({ duration, episodes }) {
        const hours = Math.floor(duration / 60);
        const minutes = duration % 60;
        const text = hours ? `${hours}h${minutes ? ` ${minutes}min` : ''}` : `${minutes} min`;
        return episodes === 1 ? text : `${text} / épisode`;
    }

    /** Nombre de jours avant la diffusion du dernier épisode (null si inconnu). */
    function daysUntilLastEpisode(media) {
        const next = media.nextAiringEpisode;
        if (media.status !== 'RELEASING' || !next?.airingAt || !media.episodes) return null;
        const lastEpisodeAt = next.airingAt * 1000 + (media.episodes - next.episode) * 7 * DAY_MS;
        return -daysSince(lastEpisodeAt);
    }

    function buildInfoBadges(media, completionDate, hasSupabase) {
        const badges = [];

        const statusTheme = STATUS_THEMES[media.status];
        if (statusTheme) badges.push(badge(statusTheme.color, statusTheme.icon, statusTheme.label));

        // La date de visionnage n'a de sens que si l'historique Supabase est configuré
        if (hasSupabase) {
            if (completionDate) {
                const dateStr = completionDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
                badges.push(badge('#3ecf8e', ICONS.check, `Vu le ${dateStr} (${daysSince(completionDate)}j)`));
            } else {
                badges.push(badge('#e13333', ICONS.cross, 'Pas de date enregistrée'));
            }
        }

        const remainingDays = daysUntilLastEpisode(media);
        if (remainingDays !== null) {
            badges.push(badge('#ff9800', ICONS.info, `${plural(remainingDays, 'jour')} avant la fin`));
        }

        const season = formatSeason(media.season, media.seasonYear);
        if (season) badges.push(badge(SEASON_COLORS[media.season] || '#4caf50', ICONS.calendar, season));

        if (media.episodes) badges.push(badge('#9c27b0', ICONS.episodes, plural(media.episodes, 'Episode')));
        if (media.duration) badges.push(badge('#26a69a', ICONS.duration, formatEpisodeDuration(media)));

        const rewatchCount = media.mediaListEntry?.repeat || 0;
        if (rewatchCount > 0) badges.push(badge('#c253d6', ICONS.rewatch, plural(rewatchCount, 'Rewatch')));

        return badges;
    }

    function buildGenreBadges(genres) {
        return genres.map(genre => {
            const { color, icon } = GENRE_STYLES[genre] || DEFAULT_GENRE_STYLE;
            return linkBadge(color, icon, genre, searchUrl(genre));
        });
    }

    function buildStudioBadges(studios) {
        return studios.map(({ id, name }) => linkBadge(STUDIO_COLOR, ICONS.studio, name, `/studio/${id}`));
    }

    // Affichage des tags choisi pour la dernière fiche, conservé quand le bloc est reconstruit
    let tagsView = { mediaId: null, expanded: false, spoilers: false };

    /**
     * Liste des tags : les plus pertinents d'abord, puis tous les autres à la demande.
     * Ceux qu'AniList signale comme spoilers demandent un clic de plus.
     */
    function buildTagList(tags, mediaId) {
        if (tagsView.mediaId !== mediaId) tagsView = { mediaId, expanded: false, spoilers: false };

        const isSpoiler = tag => tag.isMediaSpoiler || tag.isGeneralSpoiler;
        const sorted = [...tags].sort((a, b) => b.rank - a.rank);
        const regular = sorted.filter(tag => !isSpoiler(tag));
        const spoilers = sorted.filter(isSpoiler);
        const list = el('div', { className: 'at-badge-list' });

        const tagBadge = color => ({ name, rank }) =>
            linkBadge(color, ICONS.tag, name, searchUrl(name), { title: `Pertinence : ${rank} %` });

        const toggle = (text, changes) => el('button', {
            className: 'at-badge-toggle',
            text,
            attrs: { type: 'button' },
            on: {
                click: () => {
                    Object.assign(tagsView, changes);
                    render();
                    // Le bouton cliqué a été remplacé : le focus clavier passe au suivant
                    list.querySelector('.at-badge-toggle')?.focus({ preventScroll: true });
                }
            }
        });

        function render() {
            const { expanded, spoilers: showSpoilers } = tagsView;
            const hiddenCount = expanded ? 0 : Math.max(0, regular.length - MAX_TAGS);
            const items = regular.slice(0, expanded ? undefined : MAX_TAGS).map(tagBadge(TAG_COLOR));

            if (showSpoilers) items.push(...spoilers.map(tagBadge(SPOILER_TAG_COLOR)));
            if (hiddenCount) {
                items.push(toggle(`+ ${plural(hiddenCount, 'tag')}`, { expanded: true }));
            } else if (spoilers.length && !showSpoilers) {
                items.push(toggle(`+ ${plural(spoilers.length, 'spoiler')}`, { expanded: true, spoilers: true }));
            }
            if (expanded) items.push(toggle('Réduire', { expanded: false, spoilers: false }));

            list.replaceChildren(...items);
        }

        render();
        return list;
    }

    /** content : tableau de badges, ou liste déjà construite. */
    function section(title, content) {
        return el('div', { className: 'at-details-section' },
            el('h2', { className: 'at-details-title', text: title }),
            Array.isArray(content) ? el('div', { className: 'at-badge-list' }, content) : content
        );
    }

    function getRelationsBlock() {
        return document.querySelector('.relations.small') || document.querySelector('.relations');
    }

    const DETAILS_ID = 'custom-details-wrapper';

    // Mise en page mobile d'AniList (la sidebar passe au-dessus du contenu)
    const MOBILE_QUERY = window.matchMedia('(max-width: 760px)');

    /**
     * Place le bloc : sous l'éditeur rapide en mobile (s'il est affiché),
     * sinon juste au-dessus des relations. Idempotent.
     */
    function placeDetails(element, relations = getRelationsBlock()) {
        const quickEditor = document.getElementById('custom-quick-editor');
        if (MOBILE_QUERY.matches && quickEditor) {
            if (quickEditor.nextElementSibling !== element) quickEditor.after(element);
        } else if (relations && relations.previousElementSibling !== element) {
            relations.before(element);
        }
    }

    function replaceDetails() {
        const element = document.getElementById(DETAILS_ID);
        if (element) placeDetails(element);
    }

    (AT.features ??= []).push({
        name: 'media-details',
        init(config) {
            // L'éditeur rapide peut finir de charger après ce bloc, et l'écran peut changer de taille
            AT.router.register(replaceDetails);
            MOBILE_QUERY.addEventListener('change', replaceDetails);

            const supabase = AT.supabaseApi.createClient(config);

            AT.router.registerMediaBlock({
                id: DETAILS_ID,
                getTarget: getRelationsBlock,
                build: async ({ mediaId }, previous) => {
                    const [media, completionDate] = await Promise.all([
                        AT.anilistApi.getMedia(mediaId),
                        supabase
                            ? supabase.getCompletionDate(mediaId).catch(err => {
                                if (previous) throw err; // Actualisation : l'ancien bloc, avec sa date, reste affiché
                                AT.notify.error(err, { title: 'Dates de visionnage indisponibles' });
                                return null;
                            })
                            : null
                    ]);
                    if (!media) return null;

                    const wrapper = el('div', { className: 'at-details' },
                        section('Informations & Visionnage', buildInfoBadges(media, completionDate, Boolean(supabase)))
                    );
                    const sections = [
                        ['Studios', buildStudioBadges(media.studios?.nodes || [])],
                        ['Genres', buildGenreBadges(media.genres || [])]
                    ];
                    sections.forEach(([title, badges]) => {
                        if (badges.length) wrapper.append(section(title, badges));
                    });
                    if (media.tags?.length) wrapper.append(section('Tags', buildTagList(media.tags, mediaId)));
                    return wrapper;
                },
                insert: placeDetails
            });
        }
    });
})();
