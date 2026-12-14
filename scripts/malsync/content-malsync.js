/* ==========================================================================
   MALSYNC AUTO (exécuté sur <all_urls>)
   Valide automatiquement les pop-ups "flash" de MAL-Sync après un délai.
   ========================================================================== */

(function () {
    'use strict';

    const AT = globalThis.AT;
    if (!AT || AT.malsyncStarted) return;
    AT.malsyncStarted = true;

    // Textes des pop-ups "add" de MAL-Sync dans toutes ses langues (assets/_locales/*/messages.json),
    // sans le point d'interrogation final : la détection ne dépend ainsi plus de la langue de MAL-Sync.
    const START_TEXTS = [
        'Commencer le visionnage', 'Start watching', 'Anfangen zu schauen', 'Börja titta', 'Começar a assistir',
        'Iniziare a guardare', 'Mula menonton', 'Mulai menonton', 'Starten met kijken', 'Zacząć oglądanie',
        'Začít sledovat', '¿Empezar a ver el anime', 'İzlemeye başladın mı', 'Начать просмотр', 'Почати перегляд',
        'Почети са гледањем', 'بدء المشاهدة', 'हेर्न सुरु गर्ने हो', 'চাবলৈ আৰম্ভ কৰিবনে', 'เริ่มดูอนิเมะ', '开始观看',
        '시청 시작할까요'
    ].map(text => text.toLowerCase());
    const REWATCH_START_TEXTS = [
        'Revoir cet anime', 'Rewatch Anime', 'Anime erneut ansehen', 'Anime herzien', 'Menonton semula anime',
        'Reassistir o Anime', 'Riguardare Anime', 'Tonton ulang anime', 'Yeniden mi İzliyorsun',
        'Zacząć ponowne oglądanie anime', '¿Volver a ver el anime', 'Передивитись аніме', 'Пересмотреть аниме',
        'Поново гледати аниме', 'إعادة مشاهدة الأنمي', 'एनिमे पुन: हेर्ने हो', 'এনিমে পুনৰ চাবনে', 'เริ่มดูอะนิเมะซ้ำ',
        '重看动画', '애니메이션을 다시 시청할까요'
    ].map(text => text.toLowerCase());

    const config = Object.fromEntries(AT.config.MALSYNC_KEYS.map(key => [key, AT.config.DEFAULTS[key]]));
    let currentUrl = null;
    let acted = new Set();          // Actions déjà effectuées pour l'épisode courant
    const pending = new Map();      // Action -> timeout en attente
    const clicked = new WeakSet();  // Pop-ups déjà validés (jamais recliqués, même après un changement d'URL)

    function loadConfig() {
        chrome.storage.sync.get(AT.config.MALSYNC_KEYS).then(items => Object.assign(config, items));
    }
    loadConfig();
    chrome.storage.onChanged.addListener((changes, area) => {
        if (area === 'sync' && AT.config.MALSYNC_KEYS.some(key => key in changes)) loadConfig();
    });

    /**
     * Action correspondant à un pop-up de confirmation MAL-Sync, ou null.
     * - "complete" : le pop-up de fin contient le choix de note (#finish_score), pas celui de fin de re-visionnage.
     * - "add" : seul le texte distingue "commencer" de "revoir". Texte inconnu (nouvelle langue / traduction
     *   modifiée) : on ne valide que si les deux options sont activées, puisqu'on ne peut pas trancher.
     */
    function actionFor(flash) {
        if (flash.classList.contains('type-complete')) {
            return flash.querySelector('select#finish_score') ? 'finish' : 'rewatch_finish';
        }
        if (!flash.classList.contains('type-add')) return null;

        const text = (flash.textContent || '').toLowerCase();
        if (REWATCH_START_TEXTS.some(t => text.includes(t))) return 'rewatch_start';
        if (START_TEXTS.some(t => text.includes(t))) return 'start';
        return config.start && config.rewatch_start ? 'start' : null;
    }

    /** Pop-ups de confirmation MAL-Sync encore ouverts (bouton "Yes" présent). */
    function confirmFlashes() {
        return Array.from(document.querySelectorAll('.flash.type-add, .flash.type-complete'))
            .filter(flash => !clicked.has(flash) && flash.querySelector('button.Yes'));
    }

    function findFlash(key) {
        return confirmFlashes().find(flash => actionFor(flash) === key) || null;
    }

    /**
     * Sélectionne l'option la plus proche de la note configurée (sur 10 dans le popup).
     * Les valeurs des options dépendent du mode de notation du compte : sur 100 (10, 20… ou 1 à 100,
     * étoiles, smileys) sauf en "10.0 décimal" où elles vont de 0.1 à 10. On compare donc tout sur 100.
     */
    function applyScore(flash) {
        const select = flash.querySelector('select#finish_score');
        if (!select) return;

        const score = parseFloat(config.score);
        if (!(score > 0)) return;
        const target = score <= 10 ? score * 10 : score;

        const options = Array.from(select.options)
            .map(opt => ({ opt, value: parseFloat(opt.value) }))
            .filter(({ value }) => value > 0);
        if (!options.length) return;
        const scale = Math.max(...options.map(({ value }) => value)) <= 10 ? 10 : 1;

        // Option la plus proche ; à égalité, la plus haute
        let best = null;
        for (const { opt, value } of options) {
            const diff = Math.abs(value * scale - target);
            if (!best || diff < best.diff || (diff === best.diff && value > best.value)) best = { opt, value, diff };
        }

        select.value = best.opt.value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    }

    function schedule(key) {
        if (pending.has(key)) return;

        pending.set(key, setTimeout(() => {
            pending.delete(key);
            // Le pop-up a pu disparaître pendant le délai : on le recherche à nouveau
            const flash = findFlash(key);
            const yesButton = flash?.querySelector('button.Yes');
            if (!yesButton) return;

            if (key === 'finish') applyScore(flash);
            clicked.add(flash);
            yesButton.click();
            acted.add(key);
        }, (Number(config.delay) || 0) * 1000));
    }

    setInterval(() => {
        // Nouvel épisode : les actions peuvent de nouveau être effectuées. Les clics en attente ne sont
        // pas annulés (certains lecteurs modifient l'URL en cours de lecture) : ils revérifient le pop-up.
        if (location.href !== currentUrl) {
            currentUrl = location.href;
            acted = new Set();
        }

        confirmFlashes().forEach(flash => {
            const key = actionFor(flash);
            if (key && config[key] && !acted.has(key)) schedule(key);
        });
    }, 1000);
})();
