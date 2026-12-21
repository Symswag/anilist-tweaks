/* ==========================================================================
   SYNCHRO VIDÉO (Crunchyroll, ADN, lecteurs en iframe de voir-anime / anime-sama)
   À 91 % de l'épisode : compte à rebours sur le lecteur, puis synchronisation
   AniList -> Supabase (cf. AT.historySync).
   ========================================================================== */

(function () {
    'use strict';

    const AT = globalThis.AT;
    if (!AT || AT.videoSyncStarted) return;

    const TRIGGER_PERCENTAGE = 91;
    const PROGRESS_COLOR = '#00ffff';
    const FINISH_COLOR = '#3ecf8e';
    const ERROR_COLOR = '#e55252';
    const CIRCLE_LENGTH = 2 * Math.PI * 20;

    const SUPPORTED_SITES = [
        { name: 'Crunchyroll', domain: 'crunchyroll.com' },
        { name: 'ADN', domain: 'animationdigitalnetwork.com' },
        { name: 'Voir-anime', domain: 'voir-anime.to', isIframe: true },
        { name: 'Anime-Sama', domain: 'anime-sama.tv', isIframe: true }
    ];

    const OVERLAY_CSS = `
        #ad-countdown-overlay { position: absolute; top: 20px; right: 20px; width: 40px; height: 40px; border-radius: 50%; background: rgba(14, 15, 18, 0.95); display: flex; align-items: center; justify-content: center; z-index: 2147483647; box-shadow: 0 5px 15px rgba(0, 0, 0, 0.6); opacity: 0; visibility: hidden; transition: opacity 0.2s ease, transform 0.2s ease, visibility 0.2s; transform: scale(0.8); pointer-events: none; }
        #ad-countdown-overlay.ad-show { opacity: 1; visibility: visible; transform: scale(1); }
        .ad-spinner { position: absolute; width: 100%; height: 100%; transform: rotate(-90deg); }
        .ad-spinner-bg { fill: none; stroke: rgba(255, 255, 255, 0.1); stroke-width: 4; }
        .ad-spinner-progress { fill: none; stroke-width: 4; stroke-linecap: round; stroke-dasharray: ${CIRCLE_LENGTH}; }
        #ad-countdown-number { font-size: 18px; font-weight: bold; font-family: "Segoe UI", Roboto, sans-serif; z-index: 2; background: transparent !important; box-shadow: none !important; border: none !important; }
        #ad-countdown-message { position: absolute; top: 50px; right: 0; width: max-content; max-width: 260px; padding: 8px 12px; border-radius: 6px; background: rgba(14, 15, 18, 0.95); color: #fff; font: 14px/1.4 "Segoe UI", Roboto, sans-serif; }
        #ad-countdown-message:empty { display: none; }
    `;

    /** Site pris en charge pour la page (ou l'iframe) courante. */
    function detectSite() {
        const host = location.hostname;
        const direct = SUPPORTED_SITES.find(site => host === site.domain || host.endsWith(`.${site.domain}`));
        if (direct) return direct;

        // Lecteur embarqué : on se fie au site parent (referrer)
        if (window !== window.top && document.referrer) {
            try {
                const parentHost = new URL(document.referrer).hostname;
                return SUPPORTED_SITES.find(site => site.isIframe && (parentHost === site.domain || parentHost.endsWith(`.${site.domain}`))) || null;
            } catch {
                return null;
            }
        }
        return null;
    }

    function getOverlay(video) {
        let overlay = document.getElementById('ad-countdown-overlay');
        if (overlay) return overlay;

        overlay = AT.utils.el('div', {
            id: 'ad-countdown-overlay',
            html: `
                <svg class="ad-spinner" viewBox="0 0 50 50">
                    <circle class="ad-spinner-bg" cx="25" cy="25" r="20"></circle>
                    <circle class="ad-spinner-progress" cx="25" cy="25" r="20"></circle>
                </svg>
                <span id="ad-countdown-number"></span>
                <div id="ad-countdown-message" role="alert"></div>`
        });

        let wrapper = video.closest('[data-testid="vilos-player"]') || video.parentElement;
        if (!wrapper || wrapper === document.documentElement) wrapper = document.body;
        wrapper.appendChild(overlay);
        return overlay;
    }

    let hideTimer = null;

    /** Lance la synchronisation et affiche son résultat sur le lecteur (visible aussi en plein écran). */
    async function finishSync(overlay, config) {
        let message = '';
        let failed = false;
        AT.network.onWait((reason, seconds) => {
            overlay.querySelector('#ad-countdown-message').textContent = `${reason} Nouvel essai automatique dans ${seconds} s.`;
        });
        try {
            const { listError } = await AT.historySync.run(config);
            if (listError) message = `Date enregistrée, mais retrait des listes impossible : ${listError.message}`;
        } catch (err) {
            failed = true;
            if (!chrome.runtime?.id) {
                message = "L'extension a été mise à jour : recharge la page.";
            } else {
                message = `Synchro impossible : ${err.message}`;
                if (!err.isUserFacing) console.error('[AniList Tweaks] Synchro vidéo :', err); // Bug imprévu
            }
        }

        const color = failed ? ERROR_COLOR : FINISH_COLOR;
        const circle = overlay.querySelector('.ad-spinner-progress');
        const counter = overlay.querySelector('#ad-countdown-number');
        counter.textContent = failed ? '!' : '✓';
        counter.style.color = color;
        circle.style.transition = 'stroke-dashoffset 0.5s linear, stroke 0.5s linear';
        circle.style.strokeDashoffset = 0;
        circle.style.stroke = color;
        overlay.querySelector('#ad-countdown-message').textContent = message;
        hideTimer = setTimeout(() => overlay.classList.remove('ad-show'), message ? 8000 : 2000);
    }

    /** Affiche le compte à rebours puis lance la synchronisation. */
    function showSpinnerAndSync(video, config) {
        const duration = config.spinnerDuration;
        const overlay = getOverlay(video);
        const circle = overlay.querySelector('.ad-spinner-progress');
        const counter = overlay.querySelector('#ad-countdown-number');
        let timeLeft = duration;

        clearTimeout(hideTimer);
        overlay.querySelector('#ad-countdown-message').textContent = '';
        counter.textContent = timeLeft;
        counter.style.color = PROGRESS_COLOR;
        circle.style.stroke = PROGRESS_COLOR;

        // Réinitialise le cercle sans transition, puis l'anime sur toute la durée
        circle.style.transition = 'none';
        circle.style.strokeDashoffset = 0;
        void circle.getBoundingClientRect();
        circle.style.transition = `stroke-dashoffset ${duration}s linear`;
        circle.style.strokeDashoffset = CIRCLE_LENGTH;

        overlay.classList.add('ad-show');

        const interval = setInterval(() => {
            timeLeft--;
            if (timeLeft > 0) {
                counter.textContent = timeLeft;
                return;
            }

            clearInterval(interval);
            counter.textContent = '…';
            finishSync(overlay, config);
        }, 1000);
    }

    function attachToVideo(video, config) {
        if (video.dataset.syncAttached) return;
        video.dataset.syncAttached = 'true';

        let triggered = false;
        // Nouvel épisode chargé dans le même lecteur
        video.addEventListener('loadeddata', () => { triggered = false; });
        video.addEventListener('timeupdate', () => {
            if (triggered || !video.duration) return;
            if ((video.currentTime / video.duration) * 100 >= TRIGGER_PERCENTAGE) {
                triggered = true;
                showSpinnerAndSync(video, config);
            }
        });
    }

    async function start() {
        const site = detectSite();
        if (!site) return; // Rien à faire sur les autres sites

        const config = await AT.config.load();
        if (!config.hasSupabase || !config.anilistUsername) return;

        AT.videoSyncStarted = true;
        AT.utils.injectStyle('at-video-sync-style', OVERLAY_CSS);

        const scan = () => document.querySelectorAll('video').forEach(video => attachToVideo(video, config));
        new MutationObserver(AT.utils.debounce(scan, 200, 1000)).observe(document.documentElement, { childList: true, subtree: true });
        scan();
    }

    start().catch(err => console.error('[AniList Tweaks] Synchro vidéo :', err));
})();
