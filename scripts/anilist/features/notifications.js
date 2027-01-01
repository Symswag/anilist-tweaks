/* ==========================================================================
   CENTRE DE NOTIFICATIONS
   Une cloche en bas à droite d'anilist.co, avec le nombre de notifications
   non lues, ouvre un panneau qui les regroupe :
   1. Nouveaux épisodes en VF, pour les anime de la liste "crVfList" :
      - Crunchyroll : calendrier des sorties VF (7 derniers jours)
      - ADN : dernier épisode doublé de la saison, vu depuis moins de 7 jours
      Un épisode déjà vu d'après la progression AniList n'est pas signalé.
   2. Fin de diffusion, pour les anime de la liste "notifList" :
      - JAUNE / ORANGE / ROUGE : dernier épisode dans moins de 6 h / 24 h / 72 h
      - VERT : l'anime est complètement sorti
      Chaque anime affiche l'état de sa VF par plateforme (Crunchyroll, ADN,
      Netflix) : complète, à jour, en cours (8/12) ou absente.
   Un bouton propose de changer l'anime de listes quand une règle de transfert
   (transferRules) est remplie : anime complètement sorti, ou VF complète.
   Les anime des listes à quitter sont donc aussi surveillés.
   Une notification lue ou masquée le reste tant qu'elle ne change pas d'état
   (nouveau palier du compte à rebours, VF devenue complète, nouvel épisode).
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, formatDuration } = AT.utils;

    // Lus / masqués : { read: { [key]: signature }, hidden: { [key]: signature } }
    const STATE_KEY = 'at_notif_state';
    const LEGACY_KEY = 'anilist_notifs_dismissed'; // Ancienne mémoire des toasts
    const REFRESH_INTERVAL_MS = 60 * 1000;
    const DAY_MS = 24 * 60 * 60 * 1000;
    // Fenêtre des sorties VF signalées (même durée que le calendrier Crunchyroll)
    const VF_RELEASE_WINDOW_MS = 7 * DAY_MS;

    // Seuils (en secondes avant la diffusion du dernier épisode)
    const COUNTDOWN_LEVELS = [[6 * 3600, 'yellow'], [24 * 3600, 'orange'], [72 * 3600, 'red']];

    // Ordre de préférence quand plusieurs saisons partagent la même série
    const STATUS_PRIORITY = ['CURRENT', 'REPEATING', 'PAUSED', 'PLANNING', 'DROPPED', 'COMPLETED'];
    // Statuts AniList pour lesquels on guette les sorties VF sur ADN
    const ADN_WATCH_STATUSES = new Set(['CURRENT', 'REPEATING', 'PAUSED', 'PLANNING']);

    const SECTIONS = [
        { id: 'vf', title: 'Nouveaux épisodes en VF' },
        { id: 'countdown', title: 'Dernier épisode bientôt' },
        { id: 'finished', title: 'Diffusion terminée' }
    ];

    const FILTERS = [
        { id: 'all', label: 'Tout', sections: ['vf', 'countdown', 'finished'] },
        { id: 'vf', label: 'Sorties VF', sections: ['vf'] },
        { id: 'airing', label: 'Diffusion', sections: ['countdown', 'finished'] }
    ];

    const ICONS = {
        transfer: 'M14 10H2v2h12v-2zm0-4H2v2h12V6zM2 16h8v-2H2v2zm19.5-4.5L23 13l-6.99 7-4.51-4.5L13 14l3.01 3 5.49-5.5z',
        bell: 'M12 22c1.1 0 2-.9 2-2h-4c0 1.1.89 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z',
        close: 'M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
        refresh: 'M17.65 6.35A7.958 7.958 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z',
        restore: 'M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18z'
    };

    /* ---------- Mémoire des notifications lues / masquées (localStorage d'anilist.co) ---------- */

    function readState() {
        try {
            const parsed = JSON.parse(localStorage.getItem(STATE_KEY) || '{}');
            return {
                read: parsed?.read && typeof parsed.read === 'object' ? parsed.read : {},
                hidden: parsed?.hidden && typeof parsed.hidden === 'object' ? parsed.hidden : {}
            };
        } catch {
            return { read: {}, hidden: {} };
        }
    }

    function writeState(state) {
        localStorage.setItem(STATE_KEY, JSON.stringify(state));
    }

    function isRead(state, notif) {
        return state.read[notif.key] === notif.sig;
    }

    function isHidden(state, notif) {
        return state.hidden[notif.key] === notif.sig;
    }

    /** Oublie les notifications qui n'existent plus. */
    function pruneState(validKeys) {
        const state = readState();
        let changed = false;
        ['read', 'hidden'].forEach(bucket => {
            Object.keys(state[bucket]).forEach(key => {
                if (validKeys.has(key)) return;
                delete state[bucket][key];
                changed = true;
            });
        });
        if (changed) writeState(state);
    }

    /* ---------- Formatage ---------- */

    function formatAgo(timestamp) {
        const seconds = Math.max(0, (Date.now() - timestamp) / 1000);
        if (seconds < 60) return "à l'instant";
        if (seconds < 3600) return `il y a ${Math.floor(seconds / 60)} min`;
        if (seconds < 86400) return `il y a ${Math.floor(seconds / 3600)} h`;
        return `il y a ${Math.floor(seconds / 86400)} j`;
    }

    /** Phrase décrivant la meilleure VF disponible (anime terminé). */
    function vfSummary(vf) {
        const best = vf?.best;
        if (!best || best.state === 'pending') return vf?.platforms.length ? 'Vérification de la VF…' : '';
        switch (best.state) {
            case 'complete': return `VF complète sur ${best.name}`;
            case 'uptodate': return `VF à jour sur ${best.name}`;
            case 'partial': return `VF en cours : ${best.vf}/${best.target} sur ${best.name}`;
            case 'available': return `VF disponible sur ${best.name}`;
            default: return 'Pas de VF pour le moment';
        }
    }

    /* ---------- Calcul : fin de diffusion ---------- */

    function computeAiringNotification(media) {
        if (media.status === 'FINISHED') {
            return { section: 'finished', type: 'green', msg: 'Diffusion terminée', order: 0 };
        }

        const next = media.nextAiringEpisode;
        if (media.status !== 'RELEASING' || !next?.airingAt || next.episode !== media.episodes) return null;

        const secondsLeft = Math.max(0, next.airingAt - Date.now() / 1000);
        const level = COUNTDOWN_LEVELS.find(([max]) => secondsLeft <= max);
        return level
            ? { section: 'countdown', type: level[1], msg: `Dernier épisode dans ${formatDuration(secondsLeft)}`, order: secondsLeft }
            : null;
    }

    function airingNotifications(medias, caches) {
        const notifs = [];
        medias.forEach(media => {
            const result = computeAiringNotification(media);
            if (!result) return;

            const vf = AT.vfStatus.forMedia(media, caches);
            notifs.push({
                key: String(media.id),
                mediaId: media.id,
                // Change à chaque palier du compte à rebours, et quand la VF devient complète
                sig: `${result.type}${vf.best?.state === 'complete' ? '|vf' : ''}`,
                href: `/anime/${media.id}`,
                title: media.title?.userPreferred || '',
                cover: media.coverImage?.medium,
                vfLine: result.section === 'finished' ? vfSummary(vf) : '',
                vfState: vf.best?.state || '',
                chips: vf.platforms.map(item => ({ platform: item.platform, text: `${item.name} · ${AT.vfStatus.label(item)}`, state: item.state })),
                ...result
            });
        });
        return notifs;
    }

    /* ---------- Calcul : sorties VF ---------- */

    /**
     * Numéro de l'épisode dans sa saison, comparable à la progression AniList.
     * Crunchyroll numérote parfois en absolu (Black Clover : épisode 178 = 8e de la
     * saison) : on prend alors le rang dans la saison. Sinon le numéro affiché
     * est plus sûr (le rang compte parfois un épisode récapitulatif en plus).
     */
    function episodeRank(release, media) {
        const number = Number(release.episodeNumber) || 0;
        const sequence = Number(release.sequenceNumber) || 0;
        if (!sequence) return number;
        if (!number) return sequence;
        const isSeasonNumber = media.episodes ? number <= media.episodes : number <= sequence;
        return isSeasonNumber ? number : sequence;
    }

    /** Parmi plusieurs saisons AniList d'une même série, garde la plus pertinente. */
    function pickEntry(entries) {
        const rank = entry => {
            const index = STATUS_PRIORITY.indexOf(entry.status);
            return index < 0 ? STATUS_PRIORITY.length : index;
        };
        return [...entries].sort((a, b) => rank(a) - rank(b) || b.media.id - a.media.id)[0];
    }

    /** Pastille VF d'une sortie : « VF 8/12 », ou « VF complète » si le dernier épisode est doublé. */
    function releaseChip(platform, rank, media) {
        const name = AT.vfStatus.PLATFORMS[platform];
        if (media.episodes && rank >= media.episodes && media.status === 'FINISHED') {
            return { platform, text: `${name} · VF complète`, state: 'complete' };
        }
        return { platform, text: `${name} · VF ${rank}/${media.episodes || '?'}`, state: 'partial' };
    }

    function releaseMessage(count, rank, since) {
        const what = count > 1 ? `${count} épisodes en VF (jusqu'à l'ép. ${rank})` : `Épisode ${rank} en VF`;
        return since ? `${what} · ${formatAgo(since)}` : what;
    }

    function crunchyrollReleaseNotifications(list, releases, caches) {
        // Série Crunchyroll -> épisodes VF (du plus récent au plus ancien)
        const releasesBySeries = new Map();
        releases.forEach(release => {
            if (!releasesBySeries.has(release.seriesId)) releasesBySeries.set(release.seriesId, []);
            releasesBySeries.get(release.seriesId).push(release);
        });
        releasesBySeries.forEach(items => items.sort((a, b) => b.releasedAt - a.releasedAt));

        // Série Crunchyroll -> entrées de la liste surveillée
        const entriesBySeries = new Map();
        list.entries.forEach(entry => {
            AT.vfStatus.crunchyrollIds(entry.media, caches).forEach(seriesId => {
                if (!releasesBySeries.has(seriesId)) return;
                if (!entriesBySeries.has(seriesId)) entriesBySeries.set(seriesId, []);
                entriesBySeries.get(seriesId).push(entry);
            });
        });

        const notifs = [];
        entriesBySeries.forEach((entries, seriesId) => {
            const entry = pickEntry(entries);
            // Toutes les saisons de la liste sont terminées : rien à signaler
            if (entry.status === 'COMPLETED') return;

            const unseen = releasesBySeries.get(seriesId).filter(release => episodeRank(release, entry.media) > (entry.progress || 0));
            if (!unseen.length) return;

            // Le plus récemment sorti n'est pas forcément le plus avancé (ex. ép. 13-14
            // publiés après 15-16) : le numéro affiché suit l'épisode le plus haut
            const latest = unseen[0];
            const furthest = unseen.reduce((best, release) =>
                episodeRank(release, entry.media) > episodeRank(best, entry.media) ? release : best);
            const furthestRank = episodeRank(furthest, entry.media);

            notifs.push({
                // La clé change à chaque nouvel épisode : lu / masqué ne vaut que pour celui-ci
                key: `vf:${entry.media.id}:${latest.id}`,
                mediaId: entry.media.id,
                sig: 'vf',
                section: 'vf',
                type: 'vf',
                order: -latest.releasedAt,
                href: `/anime/${entry.media.id}`,
                title: entry.media.title?.userPreferred || latest.seriesTitle,
                cover: entry.media.coverImage?.medium,
                msg: releaseMessage(unseen.length, furthestRank, latest.releasedAt),
                chips: [releaseChip('crunchyroll', furthestRank, entry.media)]
            });
        });
        return notifs;
    }

    function adnReleaseNotifications(list, caches) {
        const notifs = [];
        list.entries.forEach(entry => {
            if (!ADN_WATCH_STATUSES.has(entry.status)) return;
            const info = caches.adn[entry.media.id];
            if (!info?.show) return;

            const season = AT.vfStatus.matchSeason(info.seasons, entry.media);
            const latest = season?.latestVf;
            if (!latest?.vfSince || Date.now() - latest.vfSince > VF_RELEASE_WINDOW_MS) return;

            const rank = episodeRank({ episodeNumber: latest.number, sequenceNumber: latest.sequence }, entry.media);
            const unseenCount = rank - (entry.progress || 0);
            if (unseenCount <= 0) return;

            notifs.push({
                key: `vf:adn:${entry.media.id}:${latest.id}`,
                mediaId: entry.media.id,
                sig: 'vf',
                section: 'vf',
                type: 'vf',
                order: -latest.vfSince,
                href: `/anime/${entry.media.id}`,
                title: entry.media.title?.userPreferred || info.show.title,
                cover: entry.media.coverImage?.medium,
                msg: releaseMessage(Math.min(unseenCount, season.vf), rank, latest.vfSince),
                chips: [releaseChip('adn', rank, entry.media)]
            });
        });
        return notifs;
    }

    /* ---------- Calcul : transferts entre listes ---------- */

    /**
     * Anime concernés par les règles de transfert :
     * - ready : mediaId -> règle applicable maintenant
     * - medias : les anime correspondants
     * - awaitingVf : anime terminés dont une règle dépend de la VF (à vérifier)
     */
    function computeTransfers(lists, rules, caches) {
        const ready = new Map();
        const medias = [];
        const awaitingVf = [];
        const sources = new Set(rules.flatMap(rule => rule.from));
        AT.listTransfer.indexMedia(lists, sources).forEach(({ media, listNames }) => {
            if (media.status !== 'FINISHED') return;
            if (AT.listTransfer.candidateRules(rules, listNames).some(rule => rule.trigger === 'vf')) awaitingVf.push(media);

            const rule = AT.listTransfer.findRule(rules, listNames, media, AT.vfStatus.forMedia(media, caches));
            if (!rule) return;
            ready.set(media.id, rule);
            medias.push(media);
        });
        return { ready, medias, awaitingVf };
    }

    const uniqueMedias = medias => [...new Map(medias.map(media => [media.id, media])).values()];

    /* ---------- Données Crunchyroll / VF ---------- */

    /**
     * Épisodes VF du calendrier Crunchyroll en cache (null s'ils n'ont jamais été
     * chargés) ; demande au service worker de les recharger s'ils sont anciens.
     */
    async function getCrunchyrollReleases() {
        const api = AT.crunchyrollApi;
        const cache = await api.readCache();
        if (api.isStale(cache)) {
            // La réponse arrive via chrome.storage.onChanged
            try {
                chrome.runtime.sendMessage({ type: 'at:cr-calendar-refresh' }).catch(() => {});
            } catch {
                // Extension rechargée : ce content script n'a plus accès au runtime
            }
        }
        return cache ? cache.releases : null;
    }

    /* ---------- Centre de notifications (affichage) ---------- */

    const center = {
        notifs: [],
        filter: 'all',
        showHidden: false,
        root: null,
        bell: null,
        badge: null,
        panel: null,
        list: null,
        tabs: null,
        footerBtn: null,
        refreshBtn: null,
        refreshing: false,
        onRefresh: null, // Actualisation manuelle, définie à l'initialisation
        onTransfer: null, // (notif) => transfert entre listes, définie à l'initialisation
        transferring: new Set(), // mediaId des transferts en cours
        lastUnread: 0
    };

    function isOpen() {
        return Boolean(center.panel && !center.panel.hidden);
    }

    function visibleNotifs(state) {
        return center.notifs.filter(notif => isHidden(state, notif) === center.showHidden);
    }

    function buildCenter() {
        center.badge = el('span', { className: 'at-nc-badge', attrs: { 'aria-hidden': 'true' } });
        center.bell = el('button', {
            className: 'at-nc-bell',
            html: svgIcon(ICONS.bell, 'at-nc-bell-icon'),
            attrs: { type: 'button', title: 'Notifications', 'aria-label': 'Notifications', 'aria-expanded': 'false' },
            on: { click: () => (isOpen() ? closePanel() : openPanel()) }
        });
        center.bell.append(center.badge);

        center.tabs = el('div', { className: 'at-nc-tabs', attrs: { role: 'tablist' } },
            FILTERS.map(filter => el('button', {
                className: 'at-nc-tab',
                dataset: { filter: filter.id },
                attrs: { type: 'button', role: 'tab' },
                on: { click: () => { center.filter = filter.id; render(); } }
            }))
        );

        center.list = el('div', { className: 'at-nc-list' });
        center.footerBtn = el('button', {
            className: 'at-nc-link-btn',
            attrs: { type: 'button' },
            on: { click: () => { center.showHidden = !center.showHidden; render(); } }
        });

        center.refreshBtn = el('button', {
            className: 'at-nc-icon-btn',
            html: svgIcon(ICONS.refresh),
            attrs: { type: 'button', title: 'Actualiser', 'aria-label': 'Actualiser les notifications' },
            on: { click: () => center.onRefresh?.() }
        });
        setRefreshing(center.refreshing);

        center.panel = el('div', { className: 'at-nc-panel', attrs: { role: 'dialog', 'aria-label': 'Centre de notifications' } },
            el('div', { className: 'at-nc-header' },
                el('span', { className: 'at-nc-heading', text: 'Notifications' }),
                el('button', {
                    className: 'at-nc-link-btn',
                    text: 'Tout marquer comme lu',
                    attrs: { type: 'button' },
                    on: { click: () => { markAllRead(); render(); } }
                }),
                center.refreshBtn,
                el('button', {
                    className: 'at-nc-icon-btn',
                    html: svgIcon(ICONS.close),
                    attrs: { type: 'button', title: 'Fermer', 'aria-label': 'Fermer' },
                    on: { click: closePanel }
                })
            ),
            center.tabs,
            center.list,
            el('div', { className: 'at-nc-footer' }, center.footerBtn)
        );
        center.panel.hidden = true;

        center.root = el('div', { id: 'at-notif-center' }, center.panel, center.bell);
        document.body.appendChild(center.root);

        // Fermeture au clic / toucher en dehors ou avec Échap
        document.addEventListener('pointerdown', event => {
            // Le pop-up d'un transfert (« Annuler ») n'est pas « en dehors »
            if (event.target.closest?.('#at-toasts')) return;
            if (isOpen() && !center.root.contains(event.target)) closePanel();
        });
        document.addEventListener('keydown', event => {
            if (event.key === 'Escape' && isOpen()) closePanel();
        });
    }

    /** Fait tourner l'icône d'actualisation et bloque le bouton pendant le chargement. */
    function setRefreshing(refreshing) {
        center.refreshing = refreshing;
        if (!center.refreshBtn) return;
        center.refreshBtn.disabled = refreshing;
        center.refreshBtn.classList.toggle('is-loading', refreshing);
    }

    function ensureCenter() {
        if (!center.root || !center.root.isConnected) {
            if (center.root) center.root.remove();
            buildCenter();
        }
    }

    function openPanel() {
        center.panel.hidden = false;
        center.bell.setAttribute('aria-expanded', 'true');
        render();
    }

    /** À la fermeture, ce qui vient d'être vu passe en « lu ». */
    function closePanel() {
        if (!isOpen()) return;
        center.panel.hidden = true;
        center.bell.setAttribute('aria-expanded', 'false');
        markAllRead();
        center.showHidden = false;
        render();
    }

    function markAllRead() {
        const state = readState();
        center.notifs.forEach(notif => {
            if (!isHidden(state, notif)) state.read[notif.key] = notif.sig;
        });
        writeState(state);
    }

    function setHidden(notif, hidden) {
        const state = readState();
        if (hidden) {
            state.hidden[notif.key] = notif.sig;
            state.read[notif.key] = notif.sig;
        } else {
            delete state.hidden[notif.key];
        }
        writeState(state);
        render();
    }

    function buildChip(chip) {
        return el('span', { className: `at-nc-chip is-${chip.state}`, dataset: { platform: chip.platform }, text: chip.text });
    }

    /** Bouton de transfert : les listes concernées sont détaillées dans l'infobulle. */
    function buildTransferButton(notif) {
        const { from, to } = notif.transfer;
        const busy = center.transferring.has(notif.mediaId);
        const button = el('button', {
            className: `at-nc-transfer${busy ? ' is-busy' : ''}`,
            html: `${busy ? '<span class="at-nc-spinner"></span>' : svgIcon(ICONS.transfer)}<span>Ranger</span>`,
            attrs: { type: 'button', title: [`Quitte : ${from.join(', ')}`, to.length && `Rejoint : ${to.join(', ')}`].filter(Boolean).join('\n') },
            on: { click: () => center.onTransfer?.(notif) }
        });
        button.disabled = busy;
        return button;
    }

    /** Confirme un transfert (ou son annulation, sans `onUndo`). */
    function showTransferToast(notif, { removed, added }, onUndo) {
        const message = [
            removed.length && `Retiré de ${removed.join(', ')}`,
            added.length && `Ajouté à ${added.join(', ')}`
        ].filter(Boolean).join(' · ') || 'Aucun changement : ses listes étaient déjà à jour.';
        const toast = el('div', { className: 'at-toast at-transfer-toast' },
            el('div', { className: 'at-toast-body' },
                el('div', { className: 'at-toast-title', text: notif.title }),
                el('div', { className: 'at-toast-message', text: message }),
                onUndo && (removed.length || added.length) ? el('button', {
                    className: 'at-transfer-undo',
                    text: 'Annuler',
                    attrs: { type: 'button' },
                    on: { click: () => { toast.remove(); onUndo(); } }
                }) : null
            ),
            el('button', {
                className: 'at-toast-close',
                text: '×',
                attrs: { type: 'button', 'aria-label': 'Fermer' },
                on: { click: () => toast.remove() }
            })
        );
        AT.notify.show(toast);
    }

    function buildItem(notif, state) {
        const unread = !center.showHidden && !isRead(state, notif);
        const attrs = { href: notif.href };

        const body = el('div', { className: 'at-nc-body' },
            el('div', { className: 'at-nc-name', text: notif.title }),
            el('div', { className: 'at-nc-msg', text: notif.msg }),
            notif.vfLine ? el('div', { className: `at-nc-vfline is-${notif.vfState || 'pending'}`, text: notif.vfLine }) : null,
            notif.chips?.length ? el('div', { className: 'at-nc-chips' }, notif.chips.map(buildChip)) : null
        );

        const link = el('a', { className: 'at-nc-link', attrs },
            el('img', { className: 'at-nc-cover', attrs: { src: notif.cover || '', alt: '', loading: 'lazy' } }),
            body
        );
        // Ouvrir une notification la marque comme lue
        link.addEventListener('click', () => {
            const current = readState();
            current.read[notif.key] = notif.sig;
            writeState(current);
        });

        const action = el('button', {
            className: 'at-nc-icon-btn at-nc-hide',
            html: svgIcon(center.showHidden ? ICONS.restore : ICONS.close),
            attrs: {
                type: 'button',
                title: center.showHidden ? 'Réafficher' : 'Masquer',
                'aria-label': center.showHidden ? 'Réafficher' : 'Masquer'
            },
            on: { click: () => setHidden(notif, !center.showHidden) }
        });

        return el('div', {
            className: `at-nc-item type-${notif.type}${unread ? ' is-unread' : ''}`,
            dataset: { key: notif.key }
        }, link, notif.transfer ? buildTransferButton(notif) : null, action);
    }

    function sortSection(items, state) {
        return [...items].sort((a, b) =>
            Number(isRead(state, a)) - Number(isRead(state, b))
            || a.order - b.order
            || a.title.localeCompare(b.title));
    }

    function renderList(state) {
        const filter = FILTERS.find(item => item.id === center.filter) || FILTERS[0];
        const items = visibleNotifs(state);
        center.list.replaceChildren();

        SECTIONS.filter(section => filter.sections.includes(section.id)).forEach(section => {
            const sectionItems = items.filter(notif => notif.section === section.id);
            if (!sectionItems.length) return;
            center.list.append(
                el('div', { className: 'at-nc-section', text: `${section.title} (${sectionItems.length})` }),
                ...sortSection(sectionItems, state).map(notif => buildItem(notif, state))
            );
        });

        if (!center.list.childElementCount) {
            center.list.append(el('div', {
                className: 'at-nc-empty',
                text: center.showHidden ? 'Aucune notification masquée.' : 'Rien de nouveau pour le moment.'
            }));
        }
    }

    function render() {
        if (!center.root) return;
        const state = readState();
        const active = center.notifs.filter(notif => !isHidden(state, notif));
        const unread = active.filter(notif => !isRead(state, notif)).length;
        const hiddenCount = center.notifs.length - active.length;

        center.badge.textContent = unread > 99 ? '99+' : String(unread);
        center.badge.hidden = unread === 0;
        center.bell.classList.toggle('has-unread', unread > 0);
        center.bell.title = unread ? `Notifications (${unread} non lue${unread > 1 ? 's' : ''})` : 'Notifications';
        // Petite animation quand une nouvelle notification arrive
        if (unread > center.lastUnread) {
            center.bell.animate(
                [{ transform: 'rotate(0)' }, { transform: 'rotate(14deg)' }, { transform: 'rotate(-12deg)' }, { transform: 'rotate(6deg)' }, { transform: 'rotate(0)' }],
                { duration: 600, easing: 'ease-out' }
            );
        }
        center.lastUnread = unread;

        if (!isOpen()) return;

        const pool = center.showHidden ? center.notifs.filter(notif => isHidden(state, notif)) : active;
        center.tabs.querySelectorAll('.at-nc-tab').forEach(tab => {
            const filter = FILTERS.find(item => item.id === tab.dataset.filter);
            const count = pool.filter(notif => filter.sections.includes(notif.section)).length;
            tab.textContent = count ? `${filter.label} (${count})` : filter.label;
            tab.classList.toggle('is-active', filter.id === center.filter);
            tab.setAttribute('aria-selected', String(filter.id === center.filter));
        });

        center.footerBtn.hidden = !hiddenCount && !center.showHidden;
        center.footerBtn.textContent = center.showHidden ? '← Retour aux notifications' : `Afficher les masquées (${hiddenCount})`;

        renderList(state);
    }

    /* ---------- Initialisation ---------- */

    (AT.features ??= []).push({
        name: 'notifications',
        init(config) {
            const watchVf = Boolean(config.crVfList);
            // Changer une liste nécessite d'être connecté
            const rules = config.anilistToken ? config.transferRules : [];
            if (!config.notifList && !watchVf && !rules.length) return;

            localStorage.removeItem(LEGACY_KEY);

            let running = false;
            let pending = false;
            let timer = null;

            /**
             * Extension rechargée ou mise à jour : ce content script reste dans l'onglet
             * mais n'a plus accès aux API chrome.*. On arrête tout sans erreur.
             */
            function contextLost() {
                if (chrome.runtime?.id) return false;
                clearInterval(timer);
                document.removeEventListener('visibilitychange', refresh);
                return true;
            }

            async function refresh() {
                if (contextLost()) return;
                if (document.visibilityState !== 'visible' || !document.body) return;
                if (running) {
                    pending = true;
                    return;
                }
                running = true;
                try {
                    const collection = await AT.collection.get();
                    if (!collection) return;
                    ensureCenter();

                    const caches = await AT.vfStatus.readCaches();
                    const notifs = [];
                    const validKeys = new Set();

                    const airingList = config.notifList && collection.lists.find(l => l.name === config.notifList);
                    const transfers = computeTransfers(collection.lists, rules, caches);
                    const airingMedias = uniqueMedias([
                        ...(airingList ? airingList.entries.map(entry => entry.media) : []),
                        ...transfers.medias
                    ]);
                    if (airingMedias.length || transfers.awaitingVf.length) {
                        const airing = airingNotifications(airingMedias, caches);
                        notifs.push(...airing);
                        // État de la VF (toutes plateformes) des anime affichés, ou qui l'attendent pour changer de liste
                        const shown = new Set(airing.map(notif => notif.key));
                        AT.vfStatus.request(uniqueMedias([
                            ...airingMedias.filter(media => shown.has(String(media.id))),
                            ...transfers.awaitingVf
                        ]), caches);
                    }

                    const vfList = watchVf && collection.lists.find(l => l.name === config.crVfList);
                    if (vfList) {
                        const releases = AT.crunchyrollApi ? await getCrunchyrollReleases() : null;
                        if (releases) {
                            notifs.push(...crunchyrollReleaseNotifications(vfList, releases, caches));
                        } else {
                            // Calendrier pas encore chargé : on conserve l'état des sorties Crunchyroll existantes
                            const state = readState();
                            [...Object.keys(state.read), ...Object.keys(state.hidden)]
                                .filter(key => key.startsWith('vf:') && !key.startsWith('vf:adn:'))
                                .forEach(key => validKeys.add(key));
                        }
                        notifs.push(...adnReleaseNotifications(vfList, caches));
                        // ADN : sorties VF détectées en comparant l'état de chaque série
                        AT.vfStatus.request(
                            vfList.entries.filter(entry => ADN_WATCH_STATUSES.has(entry.status)).map(entry => entry.media),
                            caches,
                            { adnOnly: true }
                        );
                    }

                    notifs.forEach(notif => {
                        validKeys.add(notif.key);
                        notif.transfer = transfers.ready.get(notif.mediaId) || null;
                    });
                    pruneState(validKeys);
                    center.notifs = notifs;
                    render();
                } catch (err) {
                    if (!contextLost()) AT.notify.error(err, { title: 'Notifications indisponibles' });
                } finally {
                    running = false;
                    if (pending) {
                        pending = false;
                        refresh();
                    }
                }
            }

            /**
             * Bouton « Actualiser » : recharge les listes AniList et le calendrier
             * Crunchyroll, puis revérifie la VF. Le panneau se met à jour au fur et à mesure.
             */
            async function forceRefresh() {
                if (center.refreshing) return;
                setRefreshing(true);
                try {
                    await Promise.all([
                        AT.collection.reload(),
                        // Échec du calendrier : silencieux, on garde les sorties déjà connues
                        watchVf && chrome.runtime.sendMessage({ type: 'at:cr-calendar-refresh', force: true }).catch(() => {})
                    ]);
                    await refresh();

                    const collection = await AT.collection.get();
                    const caches = await AT.vfStatus.readCaches();
                    const mediasOf = (name, keep) => (name && collection?.lists.find(l => l.name === name)?.entries || [])
                        .filter(keep)
                        .map(entry => entry.media);
                    const shown = new Set(center.notifs.map(notif => notif.key));
                    const { medias, awaitingVf } = computeTransfers(collection?.lists || [], rules, caches);
                    // Les résultats arrivent via chrome.storage.onChanged
                    await Promise.all([
                        AT.vfStatus.request(uniqueMedias([
                            ...mediasOf(config.notifList, entry => shown.has(String(entry.media.id))),
                            ...medias,
                            ...awaitingVf
                        ]), caches, { force: true }),
                        AT.vfStatus.request(
                            mediasOf(config.crVfList, entry => ADN_WATCH_STATUSES.has(entry.status)),
                            caches,
                            { adnOnly: true, force: true }
                        )
                    ]);
                } catch (err) {
                    AT.notify.error(err, { title: 'Actualisation impossible', userAction: true });
                } finally {
                    setRefreshing(false);
                }
            }
            center.onRefresh = forceRefresh;

            /** Exécute un changement de listes, puis met à jour tout ce qui les affiche. */
            async function runTransfer(notif, action, title) {
                const { mediaId } = notif;
                if (center.transferring.has(mediaId)) return null;
                center.transferring.add(mediaId);
                render();
                let result = null;
                try {
                    result = await action();
                    // Page de liste ouverte : relue par list-refresh.js
                    document.dispatchEvent(new CustomEvent('at:list-changed', { detail: 'quick' }));
                    // Éditeur rapide : même avec une saisie en cours, il doit cocher les nouvelles listes
                    document.dispatchEvent(new CustomEvent('at:lists-moved', { detail: { mediaId, ...result } }));
                    const route = AT.router.getRoute();
                    if (route.mediaType === 'anime') {
                        AT.anilistApi.forgetMedia(route.mediaId);
                        AT.router.reloadMediaBlocks();
                    } else {
                        AT.router.refresh();
                    }
                } catch (err) {
                    AT.notify.error(err, { title, userAction: true });
                } finally {
                    center.transferring.delete(mediaId);
                    render();
                }
                if (result) await refresh();
                return result;
            }

            center.onTransfer = async notif => {
                const done = await runTransfer(notif, () => AT.listTransfer.apply(notif.mediaId, notif.transfer), 'Transfert impossible');
                if (!done) return;
                showTransferToast(notif, done, async () => {
                    const undone = await runTransfer(notif, () => AT.listTransfer.undo(notif.mediaId, done), 'Annulation impossible');
                    if (undone) showTransferToast(notif, undone);
                });
            };

            // Lu / masqué depuis un autre onglet
            window.addEventListener('storage', event => {
                if (event.key === STATE_KEY) render();
            });
            document.addEventListener('visibilitychange', refresh);
            chrome.storage.onChanged.addListener((changes, area) => {
                if (area !== 'local') return;
                const calendarKey = AT.crunchyrollApi?.STORAGE_KEY;
                if ((calendarKey && changes[calendarKey]) || AT.vfStatus.isVfChange(changes)) refresh();
            });
            // Recalcule les comptes à rebours ; la collection n'est rechargée que toutes les 2 h
            timer = setInterval(refresh, REFRESH_INTERVAL_MS);
            refresh();
        }
    });
})();
