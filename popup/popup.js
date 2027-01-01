/* ==========================================================================
   POPUP DE CONFIGURATION
   Chaque réglage est enregistré dès qu'il change, seul (jamais toute la page).
   Dépend de scripts/common/ (config, utils, network), scripts/api/anilistApi.js
   et scripts/api/supabaseManagement.js.
   ========================================================================== */

(function () {
    'use strict';

    const { DEFAULTS, MALSYNC_KEYS, TRANSFER_TRIGGERS, parseListsConfig, parseRemoveLists, parseTransferRules } = AT.config;
    const { el, svgIcon } = AT.utils;
    const ANILIST_CLIENT_ID = '53105';
    const DEFAULT_LIST_COLOR = '#00ffff';
    const HEX_COLOR = /^#[0-9a-f]{6}$/i;
    const TAB_KEY = 'at_popup_tab'; // localStorage du popup : dernier onglet ouvert
    const TRASH_ICON = 'M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z';

    const $ = id => document.getElementById(id);

    // Réglages affichés, listes décodées : colorLists [{ name, color }], removeList [noms],
    // transferRules [{ trigger, from, to, saved }] où `saved` est la dernière version complète
    const state = { colorLists: [], removeList: [], transferRules: [] };

    // Noms de listes AniList connus (vides tant que le compte n'est pas chargé)
    let availableLists = [];
    // Parmi elles, les listes personnalisées : les seules où l'on peut ajouter ou retirer un anime
    let availableCustomLists = [];

    /* ---------------------------------------------------------------------
       Messages et enregistrement
       --------------------------------------------------------------------- */

    let toastTimer = null;
    function showToast(message, { isError = false, undo = null, duration = isError || undo ? 5000 : 2200 } = {}) {
        $('toastText').textContent = message;
        $('toastUndo').hidden = !undo;
        $('toastUndo').onclick = undo;
        $('toast').classList.toggle('is-error', isError);
        $('toast').classList.add('is-visible');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => $('toast').classList.remove('is-visible'), duration);
    }

    AT.network.onWait((message, seconds) => {
        showToast(`${message} Nouvel essai automatique dans ${seconds} s.`, { isError: true, duration: seconds * 1000 });
    });

    /** Enregistre uniquement les réglages donnés. Renvoie false en cas d'échec (déjà signalé). */
    async function save(items, { message, undo } = {}) {
        try {
            await chrome.storage.sync.set(items);
        } catch (err) {
            showToast(`Réglage non enregistré : ${err.message}`, { isError: true });
            return false;
        }
        // MAL-Sync applique les changements en direct ; le reste est lu au chargement des pages
        const isLive = Object.keys(items).every(key => MALSYNC_KEYS.includes(key));
        showToast(message || (isLive ? 'Enregistré' : 'Enregistré. Recharge les pages ouvertes pour l\'appliquer.'), { undo });
        return true;
    }

    /* ---------------------------------------------------------------------
       Onglets
       --------------------------------------------------------------------- */

    const tabs = Array.from(document.querySelectorAll('[role="tab"]'));

    function selectTab(id, { remember = true } = {}) {
        tabs.forEach(tab => {
            const selected = tab.id === id;
            tab.setAttribute('aria-selected', String(selected));
            tab.tabIndex = selected ? 0 : -1;
            $(tab.getAttribute('aria-controls')).hidden = !selected;
        });
        document.querySelector('main').scrollTop = 0;
        if (remember) localStorage.setItem(TAB_KEY, id);
        renderNotice();
    }

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => selectTab(tab.id));
        tab.addEventListener('keydown', event => {
            const target = {
                ArrowRight: (index + 1) % tabs.length,
                ArrowLeft: (index + tabs.length - 1) % tabs.length,
                Home: 0,
                End: tabs.length - 1
            }[event.key];
            if (target === undefined) return;
            event.preventDefault();
            selectTab(tabs[target].id);
            tabs[target].focus();
        });
    });

    /* ---------------------------------------------------------------------
       Interrupteurs et champs numériques
       --------------------------------------------------------------------- */

    function clampNumber(input, fallback) {
        let value = parseInt(input.value, 10);
        if (Number.isNaN(value)) value = fallback;
        if (input.min !== '') value = Math.max(value, Number(input.min));
        if (input.max !== '') value = Math.min(value, Number(input.max));
        input.value = value;
        return value;
    }

    function renderScoreRow() {
        $('scoreRow').classList.toggle('is-off', !$('finish').checked);
    }

    document.querySelectorAll('.switch').forEach(input => {
        input.addEventListener('change', () => {
            renderScoreRow();
            save({ [input.id]: input.checked });
        });
    });

    document.querySelectorAll('.stepper').forEach(stepper => {
        const input = stepper.querySelector('input');
        // Clics répétés sur − / + : un seul enregistrement (chrome.storage.sync limite les écritures)
        const saveSoon = AT.utils.debounce(() => save({ [input.id]: clampNumber(input, DEFAULTS[input.id]) }), 250);

        input.addEventListener('change', () => save({ [input.id]: clampNumber(input, DEFAULTS[input.id]) }));
        stepper.querySelectorAll('button').forEach(btn => btn.addEventListener('click', () => {
            input.value = (parseInt(input.value, 10) || 0) + Number(btn.dataset.step);
            clampNumber(input, DEFAULTS[input.id]);
            saveSoon();
        }));
    });

    /* ---------------------------------------------------------------------
       Choix de listes AniList
       --------------------------------------------------------------------- */

    /** Select d'une liste surveillée : garde la valeur enregistrée même si elle n'est pas (encore) connue. */
    function fillSelect(select, selected) {
        const names = [...availableLists];
        if (selected && !names.includes(selected)) names.unshift(selected);
        select.replaceChildren(new Option('Aucune', ''), ...names.map(name => new Option(name, name)));
        select.value = selected || '';
    }

    /** Menu « Ajouter une liste » : propose les listes encore libres, revient à son intitulé après le choix. */
    function fillPicker(select, names, label, onPick) {
        select.replaceChildren(new Option(label, ''), ...names.map(name => new Option(name, name)));
        select.disabled = !names.length;
        select.onchange = () => { if (select.value) onPick(select.value); };
        return select;
    }

    function createChip(name, onRemove) {
        return el('button', {
            className: 'chip', text: name, attrs: { type: 'button', title: 'Retirer', 'aria-label': `Retirer ${name}` },
            on: { click: onRemove }
        });
    }

    function createDeleteButton(label, onDelete) {
        return el('button', {
            className: 'icon-btn', html: svgIcon(TRASH_ICON), attrs: { type: 'button', title: 'Supprimer', 'aria-label': label },
            on: { click: onDelete }
        });
    }

    ['notifList', 'crVfList'].forEach(id => $(id).addEventListener('change', () => save({ [id]: $(id).value })));

    /* ---------------------------------------------------------------------
       Listes colorées
       --------------------------------------------------------------------- */

    function saveColorLists(options) {
        return save({ listsConfig: JSON.stringify(state.colorLists) }, options);
    }

    function createColorRow(item) {
        const color = el('input', { attrs: { type: 'color', 'aria-label': `Couleur de ${item.name}` } });
        const hex = el('input', { attrs: { type: 'text', maxlength: 7, spellcheck: 'false', 'aria-label': `Code couleur de ${item.name}` } });
        color.value = hex.value = HEX_COLOR.test(item.color) ? item.color : DEFAULT_LIST_COLOR;

        // « input » suit le curseur du sélecteur ; on n'enregistre qu'une fois la couleur validée (« change »)
        color.addEventListener('input', () => {
            hex.value = color.value;
            hex.classList.remove('is-invalid');
        });
        color.addEventListener('change', () => {
            item.color = color.value;
            saveColorLists();
        });
        hex.addEventListener('input', () => {
            const valid = HEX_COLOR.test(hex.value.trim());
            hex.classList.toggle('is-invalid', !valid);
            if (valid) color.value = hex.value.trim();
        });
        hex.addEventListener('change', () => {
            // Code invalide : retour à la dernière couleur valide
            hex.value = color.value;
            hex.classList.remove('is-invalid');
            if (item.color === color.value) return;
            item.color = color.value;
            saveColorLists();
        });

        const remove = createDeleteButton(`Supprimer ${item.name}`, () => {
            const previous = state.colorLists;
            state.colorLists = previous.filter(other => other !== item);
            renderColorLists();
            saveColorLists({
                message: `« ${item.name} » supprimée`,
                undo: () => {
                    state.colorLists = previous;
                    renderColorLists();
                    saveColorLists({ message: 'Suppression annulée' });
                }
            });
        });

        return el('div', { className: 'color-row' }, color, el('span', { className: 'name', text: item.name, attrs: { title: item.name } }), hex, remove);
    }

    function renderColorLists() {
        $('colorLists').replaceChildren(...state.colorLists.map(createColorRow));
        const used = new Set(state.colorLists.map(item => item.name));
        fillPicker($('addColorList'), availableLists.filter(name => !used.has(name)), 'Ajouter une liste…', name => {
            state.colorLists = [...state.colorLists, { name, color: DEFAULT_LIST_COLOR }];
            renderColorLists();
            saveColorLists();
        });
    }

    /* ---------------------------------------------------------------------
       Listes à quitter après l'enregistrement d'une date
       --------------------------------------------------------------------- */

    function setRemoveList(names) {
        state.removeList = names;
        renderRemoveLists();
        save({ removeList: names });
    }

    function renderRemoveLists() {
        const { removeList } = state;
        $('removeLists').replaceChildren(
            ...removeList.map(name => createChip(name, () => setRemoveList(removeList.filter(other => other !== name)))),
            fillPicker(
                el('select', { attrs: { 'aria-label': 'Ajouter une liste à quitter' } }),
                availableCustomLists.filter(name => !removeList.includes(name)),
                'Ajouter…',
                name => setRemoveList([...removeList, name])
            )
        );
    }

    /* ---------------------------------------------------------------------
       Règles de transfert entre listes personnalisées
       --------------------------------------------------------------------- */

    /**
     * Enregistre les règles complètes. Une règle sans liste à quitter garde sa dernière
     * version complète : elle n'est pas perdue si le popup se ferme pendant la modification.
     */
    function saveTransferRules(options) {
        state.transferRules.forEach(rule => {
            if (rule.from.length) rule.saved = { trigger: rule.trigger, from: rule.from, to: rule.to };
        });
        const complete = state.transferRules.map(rule => rule.saved).filter(Boolean);
        return save({ transferRules: JSON.stringify(parseTransferRules(complete)) }, options);
    }

    function updateRule(rule, changes) {
        Object.assign(rule, changes);
        renderTransferRules();
        // Règle incomplète : rien à enregistrer, l'avertissement de la carte suffit
        if (rule.from.length) saveTransferRules();
    }

    /** Un côté d'une règle (« from » ou « to ») : listes choisies et menu pour en ajouter. */
    function createRuleSide(rule, side, title, emptyLabel) {
        const free = availableCustomLists.filter(name => !rule.from.includes(name) && !rule.to.includes(name));
        return el('div', { className: 'rule-side' },
            el('span', { text: title }),
            el('div', { className: 'chips' },
                rule[side].map(name => createChip(name, () => updateRule(rule, { [side]: rule[side].filter(other => other !== name) }))),
                fillPicker(
                    el('select', { attrs: { 'aria-label': `${title} : ajouter une liste` } }),
                    free,
                    rule[side].length ? 'Ajouter…' : emptyLabel,
                    name => updateRule(rule, { [side]: [...rule[side], name] })
                )
            )
        );
    }

    function createRuleCard(rule) {
        const trigger = el('select', { attrs: { 'aria-label': 'Condition' } });
        trigger.append(...Object.entries(TRANSFER_TRIGGERS).map(([value, label]) => new Option(`Quand : ${label}`, value)));
        trigger.value = rule.trigger;
        trigger.addEventListener('change', () => updateRule(rule, { trigger: trigger.value }));

        const remove = createDeleteButton('Supprimer la règle', () => {
            const previous = state.transferRules;
            state.transferRules = previous.filter(other => other !== rule);
            renderTransferRules();
            saveTransferRules({
                message: 'Règle supprimée',
                undo: () => {
                    state.transferRules = previous;
                    renderTransferRules();
                    saveTransferRules({ message: 'Suppression annulée' });
                }
            });
        });

        const warning = rule.saved
            ? 'Choisis une liste à quitter. En attendant, la version précédente de la règle reste active.'
            : 'Choisis une liste à quitter pour activer cette règle.';

        return el('div', { className: 'rule' },
            el('div', { className: 'rule-head' }, trigger, remove),
            createRuleSide(rule, 'from', 'Quitter', 'Choisir une liste…'),
            createRuleSide(rule, 'to', 'Rejoindre', 'Aucune'),
            !rule.from.length && el('p', { className: 'rule-warning', text: warning })
        );
    }

    function renderTransferRules() {
        $('transferRules').replaceChildren(...state.transferRules.map(createRuleCard));
    }

    $('addTransferRule').addEventListener('click', () => {
        state.transferRules = [...state.transferRules, { trigger: 'finished', from: [], to: [], saved: null }];
        renderTransferRules();
        $('transferRules').lastElementChild.scrollIntoView({ block: 'nearest' });
    });

    /* ---------------------------------------------------------------------
       Compte AniList (OAuth implicite)
       --------------------------------------------------------------------- */

    // 'disconnected' | 'loading' | 'connected' | 'expired' (session à renouveler) | 'error'
    let anilistState = 'loading';
    let anilistError = '';

    /** Message au-dessus des réglages de listes quand celles du compte ne sont pas disponibles. */
    function renderNotice() {
        const notice = {
            disconnected: ['Connecte ton compte AniList pour choisir parmi tes listes.', 'Connecter'],
            expired: ['Ta session AniList a expiré.', 'Reconnecter'],
            error: [anilistError, 'Réessayer']
        }[anilistState];
        $('listsNotice').hidden = !notice || !$('panel-accounts').hidden;
        $('listsNoticeText').textContent = notice?.[0] ?? '';
        $('listsNoticeBtn').textContent = notice?.[1] ?? '';
    }

    function needsLogin() {
        return anilistState === 'disconnected' || anilistState === 'expired';
    }

    function setAnilistState(newState, error = '') {
        anilistState = newState;
        anilistError = error;
        const hasToken = newState !== 'disconnected';
        const username = $('anilistUsername').value;

        const status = $('anilistStatus');
        status.textContent = {
            disconnected: 'Non connecté',
            loading: 'Chargement du compte…',
            connected: `Connecté : ${username}`,
            expired: 'Session expirée',
            error
        }[newState];
        status.classList.toggle('is-connected', newState === 'connected');
        status.classList.toggle('is-error', newState === 'expired' || newState === 'error');

        $('anilistAuthBtn').textContent = needsLogin() ? (hasToken ? 'Se reconnecter' : 'Se connecter') : 'Se déconnecter';
        $('anilistAuthBtn').classList.toggle('is-connected', !needsLogin());
        // Connecté : le pseudo vient du compte
        $('usernameField').hidden = hasToken;
        $('tab-accounts').classList.toggle('needs-attention', needsLogin() || newState === 'error');
        renderNotice();
    }

    function renderLists() {
        fillSelect($('notifList'), $('notifList').value);
        fillSelect($('crVfList'), $('crVfList').value);
        renderColorLists();
        renderRemoveLists();
        renderTransferRules();
    }

    /** Charge le pseudo et les listes du compte connecté. */
    async function loadViewer() {
        setAnilistState('loading');
        try {
            const viewer = await AT.anilistApi.getViewer();
            if (!viewer) throw new Error('Compte AniList introuvable.');

            const { customLists, sectionOrder } = viewer.mediaListOptions?.animeList || {};
            availableCustomLists = customLists || [];
            availableLists = [...new Set([...(sectionOrder || []), ...availableCustomLists])];

            if ($('anilistUsername').value !== viewer.name) {
                $('anilistUsername').value = viewer.name;
                await chrome.storage.sync.set({ anilistUsername: viewer.name });
            }
            renderLists();
            setAnilistState('connected');
        } catch (err) {
            setAnilistState(err.status === 401 ? 'expired' : 'error', err.message);
        }
    }

    async function login() {
        const authUrl = `https://anilist.co/api/v2/oauth/authorize?client_id=${ANILIST_CLIENT_ID}&response_type=token`;
        let redirectUrl;
        try {
            redirectUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
        } catch {
            showToast('Connexion annulée ou refusée.', { isError: true });
            return;
        }

        const token = new URLSearchParams(new URL(redirectUrl).hash.slice(1)).get('access_token');
        if (!token) {
            showToast('AniList n\'a pas renvoyé d\'autorisation. Réessaie.', { isError: true });
            return;
        }

        if (!await save({ anilistToken: token }, { message: 'Compte AniList connecté' })) return;
        AT.anilistApi.clearCache();
        await loadViewer();
    }

    async function logout() {
        if (!await save({ anilistToken: '', anilistUsername: '' }, { message: 'Compte AniList déconnecté' })) return;
        AT.anilistApi.clearCache();
        availableLists = [];
        availableCustomLists = [];
        $('anilistUsername').value = '';
        setAnilistState('disconnected');
        renderLists();
    }

    /** Empêche un second clic pendant une connexion ou une déconnexion. */
    async function runAnilistStep(step) {
        const buttons = [$('anilistAuthBtn'), $('listsNoticeBtn')];
        buttons.forEach(btn => { btn.disabled = true; });
        try {
            await step();
        } finally {
            buttons.forEach(btn => { btn.disabled = false; });
        }
    }

    $('anilistAuthBtn').addEventListener('click', () => runAnilistStep(needsLogin() ? login : logout));
    $('listsNoticeBtn').addEventListener('click', () => runAnilistStep(() => {
        if (needsLogin()) return login();
        AT.anilistApi.clearCache();
        return loadViewer();
    }));
    $('anilistUsername').addEventListener('change', () => save({ anilistUsername: $('anilistUsername').value.trim() }));

    /* ---------------------------------------------------------------------
       Compte Supabase (OAuth + choix du projet)
       --------------------------------------------------------------------- */

    // Nom du projet configuré via OAuth ('' = configuration manuelle)
    let supabaseProjectName = '';

    function isSupabaseConfigured() {
        return Boolean($('supabaseUrl').value.trim() && $('supabaseKey').value.trim());
    }

    function setSupabaseStatus(message, status = '') {
        $('supabaseStatus').textContent = message;
        $('supabaseStatus').classList.toggle('is-connected', status === 'connected');
        $('supabaseStatus').classList.toggle('is-error', status === 'error');
    }

    /** Affiche l'état réel de la configuration enregistrée. */
    function renderSupabaseStatus() {
        const configured = isSupabaseConfigured();
        $('supabaseAuthBtn').textContent = configured ? 'Se déconnecter' : 'Se connecter';
        $('supabaseAuthBtn').classList.toggle('is-connected', configured);
        $('supabaseNeeded').hidden = configured;
        if (!configured) {
            setSupabaseStatus('Non connecté');
            return;
        }
        let label = supabaseProjectName;
        if (!label) {
            try { label = new URL($('supabaseUrl').value.trim()).hostname; } catch { label = 'projet manuel'; }
        }
        setSupabaseStatus(`Connecté : ${label}`, 'connected');
    }

    async function saveSupabase(options) {
        $('supabaseUrl').value = $('supabaseUrl').value.trim().replace(/\/+$/, '');
        $('supabaseKey').value = $('supabaseKey').value.trim();
        $('tableName').value = $('tableName').value.trim() || DEFAULTS.tableName;
        const saved = await save({
            supabaseUrl: $('supabaseUrl').value,
            supabaseKey: $('supabaseKey').value,
            supabaseProjectName,
            tableName: $('tableName').value
        }, options);
        if (saved) renderSupabaseStatus();
    }

    function hideProjectPicker() {
        $('supabaseProjectPicker').hidden = true;
        $('supabaseProject').replaceChildren();
    }

    /** Configure le projet choisi : clé publique, création de la table puis sauvegarde. */
    async function useSupabaseProject(ref, name) {
        setSupabaseStatus(`Configuration de « ${name} »…`);
        const tableName = $('tableName').value.trim() || DEFAULTS.tableName;
        const { supabaseUrl, supabaseKey } = await AT.supabaseManagement.setupProject(ref, tableName);

        $('supabaseUrl').value = supabaseUrl;
        $('supabaseKey').value = supabaseKey;
        supabaseProjectName = name;
        hideProjectPicker();
        // Le token de gestion ne sert plus : seule la clé publique est conservée
        await AT.supabaseManagement.clearSession();
        await saveSupabase({ message: 'Supabase connecté' });
    }

    /** Liste les projets du compte ; s'il n'y en a qu'un seul actif, il est choisi directement. */
    async function showSupabaseProjects() {
        setSupabaseStatus('Chargement des projets…');
        const projects = await AT.supabaseManagement.listProjects();
        if (!projects.length) {
            setSupabaseStatus('Aucun projet : crée-en un sur supabase.com puis reconnecte-toi.', 'error');
            return;
        }

        const active = projects.filter(project => project.status === 'ACTIVE_HEALTHY');
        if (projects.length === 1 && active.length === 1) {
            await useSupabaseProject(active[0].ref, active[0].name);
            return;
        }

        const select = $('supabaseProject');
        select.replaceChildren(...projects.map(project => {
            const paused = project.status !== 'ACTIVE_HEALTHY';
            const option = new Option(`${project.name}${paused ? ' (en pause)' : ''}`, project.ref);
            option.disabled = paused;
            option.dataset.name = project.name;
            return option;
        }));
        select.value = active[0]?.ref || '';
        $('supabaseProjectPicker').hidden = false;
        setSupabaseStatus('Choisis un projet pour terminer');
    }

    /** Exécute une étape Supabase en affichant ses erreurs dans le bloc. */
    async function runSupabaseStep(step) {
        const buttons = [$('supabaseAuthBtn'), $('supabaseUseProject')];
        buttons.forEach(btn => { btn.disabled = true; });
        try {
            await step();
        } catch (err) {
            if (err.needsLogin) hideProjectPicker();
            setSupabaseStatus(err.message, 'error');
        } finally {
            buttons.forEach(btn => { btn.disabled = false; });
        }
    }

    $('supabaseAuthBtn').addEventListener('click', () => runSupabaseStep(async () => {
        if (isSupabaseConfigured()) {
            $('supabaseUrl').value = '';
            $('supabaseKey').value = '';
            supabaseProjectName = '';
            hideProjectPicker();
            await AT.supabaseManagement.clearSession();
            await saveSupabase({ message: 'Supabase déconnecté' });
            return;
        }

        setSupabaseStatus('Connexion dans la fenêtre Supabase…');
        // Le flux OAuth tourne dans le service worker : il aboutit même si le popup se ferme
        const response = await chrome.runtime.sendMessage({ type: 'at:supabase-login' });
        if (!response?.ok) throw new Error(response?.error || 'Connexion impossible.');
        await showSupabaseProjects();
    }));

    $('supabaseUseProject').addEventListener('click', () => runSupabaseStep(async () => {
        const option = $('supabaseProject').selectedOptions[0];
        if (!option) return;
        await useSupabaseProject(option.value, option.dataset.name);
    }));

    // Une saisie manuelle de l'URL ou de la clé remplace le projet choisi via OAuth
    ['supabaseUrl', 'supabaseKey'].forEach(id => $(id).addEventListener('change', () => {
        supabaseProjectName = '';
        saveSupabase();
    }));
    $('tableName').addEventListener('change', () => {
        $('tableName').value = $('tableName').value.trim() || DEFAULTS.tableName;
        save({ tableName: $('tableName').value });
    });

    /* ---------------------------------------------------------------------
       Initialisation
       --------------------------------------------------------------------- */

    async function init() {
        $('version').textContent = `v${chrome.runtime.getManifest().version}`;
        const items = await chrome.storage.sync.get(DEFAULTS);

        document.querySelectorAll('.switch').forEach(input => { input.checked = Boolean(items[input.id]); });
        ['score', 'delay', 'spinnerDuration', 'anilistUsername', 'supabaseUrl', 'supabaseKey', 'tableName']
            .forEach(id => { $(id).value = items[id]; });
        renderScoreRow();

        state.colorLists = parseListsConfig(items.listsConfig);
        state.removeList = parseRemoveLists(items.removeList);
        state.transferRules = parseTransferRules(items.transferRules).map(rule => ({ ...rule, saved: { ...rule } }));
        fillSelect($('notifList'), items.notifList);
        fillSelect($('crVfList'), items.crVfList);
        renderLists();

        supabaseProjectName = items.supabaseProjectName;
        renderSupabaseStatus();
        setAnilistState(items.anilistToken ? 'loading' : 'disconnected');

        // Connexion Supabase terminée alors que le popup était fermé : on reprend au choix du projet
        const resumeSupabase = !isSupabaseConfigured() && Boolean(await AT.supabaseManagement.getAccessToken());
        const lastTab = tabs.find(tab => tab.id === localStorage.getItem(TAB_KEY))?.id;
        // Premier lancement : rien n'est utilisable sans compte, on commence donc par là
        const firstTab = lastTab || (items.anilistToken ? 'tab-lists' : 'tab-accounts');
        selectTab(resumeSupabase ? 'tab-accounts' : firstTab, { remember: false });

        if (resumeSupabase) runSupabaseStep(showSupabaseProjects);
        if (items.anilistToken) await loadViewer();
    }

    init();
})();
