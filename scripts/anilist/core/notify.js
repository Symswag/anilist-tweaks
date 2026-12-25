/* ==========================================================================
   POP-UPS AFFICHÉS À L'UTILISATEUR (anilist.co), SURTOUT DES ERREURS
   Point de passage unique des erreurs : un problème compréhensible (réseau,
   connexion expirée…) s'affiche dans un pop-up, un bug imprévu va en console.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.notify) return;

    const { el } = AT.utils;

    const CONTAINER_ID = 'at-toasts';
    const DISPLAY_MS = 8000;
    // Plusieurs blocs échouent souvent pour la même raison : un seul pop-up par message
    const REPEAT_DELAY_MS = 5 * 60 * 1000;

    const lastShown = new Map(); // Message -> date du dernier affichage

    /** « Réessaie dans 42 s » et « dans 41 s » sont le même message. */
    function messageKey(message) {
        return message.replace(/\d+/g, '#');
    }

    function getContainer() {
        return document.getElementById(CONTAINER_ID)
            || document.body.appendChild(el('div', { id: CONTAINER_ID, attrs: { role: 'alert' } }));
    }

    /** Affiche un pop-up déjà construit, retiré après `duration` ms (jamais pendant qu'il est survolé). */
    function show(toast, duration = DISPLAY_MS) {
        getContainer().append(toast);
        const close = () => {
            if (toast.matches(':hover')) setTimeout(close, 1000);
            else toast.remove();
        };
        setTimeout(close, duration);
    }

    /** `seconds` : attente en cours, affichée en compte à rebours jusqu'au nouvel essai. */
    function showToast(title, message, seconds = 0) {
        const container = getContainer();
        // Même message déjà à l'écran : on le remplace au lieu de l'empiler
        [...container.children].find(toast => toast.dataset.key === messageKey(message))?.remove();

        const toast = el('div', { className: 'at-toast', dataset: { key: messageKey(message) } },
            el('div', { className: 'at-toast-body' },
                el('div', { className: 'at-toast-title', text: title }),
                el('div', { className: 'at-toast-message', text: message })
            ),
            el('button', {
                className: 'at-toast-close',
                text: '×',
                attrs: { type: 'button', 'aria-label': 'Fermer' },
                on: { click: () => toast.remove() }
            })
        );
        container.append(toast);
        if (!seconds) {
            setTimeout(() => toast.remove(), DISPLAY_MS);
            return;
        }

        // On modifie le nœud texte lui-même : le routeur, qui observe les ajouts d'éléments, n'est pas réveillé
        const text = document.createTextNode('');
        toast.classList.add('is-waiting');
        toast.querySelector('.at-toast-body').append(
            el('div', { className: 'at-toast-countdown', attrs: { 'aria-hidden': 'true' } }, text)
        );
        const endsAt = Date.now() + seconds * 1000;
        const timer = setInterval(update, 1000);
        function update() {
            const left = Math.ceil((endsAt - Date.now()) / 1000);
            text.nodeValue = `Nouvel essai automatique dans ${left} s`;
            if (left > 0 && toast.isConnected) return;
            clearInterval(timer);
            toast.remove();
        }
        update();
    }

    /**
     * Signale une erreur.
     * @param {Error}   err
     * @param {object}  [options]
     * @param {string}  [options.title]      titre du pop-up (et contexte en console)
     * @param {boolean} [options.userAction] l'erreur répond à un clic : toujours affichée
     */
    function error(err, { title = 'AniList Tweaks', userAction = false } = {}) {
        // Extension rechargée ou mise à jour : cet ancien script n'a plus accès aux API chrome.*
        if (!chrome.runtime?.id) {
            if (userAction) showToast(title, "L'extension a été mise à jour : recharge la page.");
            return;
        }

        // Erreur imprévue = bug : la console est le seul endroit où la trace est exploitable
        if (!err?.isUserFacing) console.error(`[AniList Tweaks] ${title} :`, err);
        if (!err?.isUserFacing && !userAction) return;

        const message = err?.message || 'Erreur inconnue.';
        const key = messageKey(message);
        if (!userAction && Date.now() - (lastShown.get(key) ?? -Infinity) < REPEAT_DELAY_MS) return;
        lastShown.set(key, Date.now());
        showToast(title, message);
    }

    AT.network.onWait((message, seconds) => showToast('Chargement en attente', message, seconds));

    AT.notify = { error, show };
})();
