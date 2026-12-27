/* ==========================================================================
   POPUP DE CONFIGURATION (AniList Tweaks + MalSync Auto)
   Dépend de scripts/common/config.js, scripts/api/anilistApi.js et scripts/api/supabaseManagement.js.
   ========================================================================== */

(function () {
    'use strict';

    const { DEFAULTS, MALSYNC_KEYS, TRANSFER_TRIGGERS, parseListsConfig, parseRemoveLists, parseTransferRules } = AT.config;
    const ANILIST_CLIENT_ID = '53105';
    const DEFAULT_LIST_COLOR = '#00ffff';
    const HEX_COLOR = /^#[0-9a-f]{6}$/i;

    const $ = id => document.getElementById(id);

    // Noms de listes AniList connus (vide tant que l'utilisateur n'est pas connecté)
    let availableLists = [];
    // Parmi elles, les listes personnalisées : les seules où l'on peut ajouter ou retirer un anime
    let availableCustomLists = [];

    /* ---------------------------------------------------------------------
       Navigation entre les vues
       --------------------------------------------------------------------- */

    function switchView(viewId) {
        document.querySelectorAll('.menu-view').forEach(view => view.classList.toggle('active', view.id === viewId));
    }

    $('btn-go-anilist').addEventListener('click', () => switchView('view-anilist'));
    $('btn-go-malsync').addEventListener('click', () => switchView('view-malsync'));
    document.querySelectorAll('.back-btn').forEach(btn => {
        btn.addEventListener('click', () => switchView(btn.dataset.target));
    });

    /* ---------------------------------------------------------------------
       Champs numériques : flèches ▲ ▼ et bornes min / max
       --------------------------------------------------------------------- */

    function clampNumber(input, fallback) {
        let value = parseInt(input.value, 10);
        if (Number.isNaN(value)) value = fallback;
        if (input.min !== '') value = Math.max(value, Number(input.min));
        if (input.max !== '') value = Math.min(value, Number(input.max));
        input.value = value;
        return value;
    }

    document.querySelectorAll('button[data-dir][data-target]').forEach(btn => {
        btn.addEventListener('click', () => {
            const input = $(btn.dataset.target);
            if (!input) return;
            input.value = (parseInt(input.value, 10) || 0) + (btn.dataset.dir === 'up' ? 1 : -1);
            input.dispatchEvent(new Event('change', { bubbles: true }));
        });
    });

    /* ---------------------------------------------------------------------
       Messages de statut
       --------------------------------------------------------------------- */

    let statusTimer = null;
    function showStatus(message, isError = false, duration = isError ? 4000 : 2000) {
        const status = $('status');
        status.textContent = message;
        status.classList.toggle('is-error', isError);
        status.classList.toggle('is-success', !isError);
        clearTimeout(statusTimer);
        statusTimer = setTimeout(() => { status.textContent = ''; }, duration);
    }

    AT.network.onWait((message, seconds) => {
        showStatus(`${message} Nouvel essai automatique dans ${seconds} s.`, true, seconds * 1000);
    });

    /* ---------------------------------------------------------------------
       Selects de listes AniList
       --------------------------------------------------------------------- */

    /**
     * Remplit un <select> avec les listes connues, en conservant toujours la
     * valeur enregistrée (même si elle n'est pas encore chargée depuis AniList).
     */
    function fillSelect(select, selected, { allowEmpty = false } = {}) {
        const names = [...availableLists];
        if (selected && !names.includes(selected)) names.unshift(selected);

        select.replaceChildren();
        if (allowEmpty) select.add(new Option('— Aucune —', ''));
        if (!names.length && !allowEmpty) select.add(new Option('-- Connecte-toi pour charger les listes --', ''));
        names.forEach(name => select.add(new Option(name, name)));
        select.value = selected || '';
    }

    /* ---------------------------------------------------------------------
       Listes colorées
       --------------------------------------------------------------------- */

    /** Bouton ❌ commun aux lignes de listes : supprime la ligne puis sauvegarde. */
    function createDeleteButton(row) {
        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'config-list-delete';
        deleteBtn.textContent = '❌';
        deleteBtn.title = 'Supprimer';
        deleteBtn.addEventListener('click', () => {
            row.remove();
            syncRemoveListOptions();
            saveAnilistOptions();
        });
        return deleteBtn;
    }

    /** Premier nom de liste AniList pas encore utilisé dans les selects donnés. */
    function firstFreeList(selector) {
        const used = new Set(Array.from(document.querySelectorAll(selector), select => select.value));
        return availableLists.find(name => !used.has(name)) || availableLists[0] || '';
    }

    function createListRow({ name = '', color = DEFAULT_LIST_COLOR } = {}) {
        if (!HEX_COLOR.test(color)) color = DEFAULT_LIST_COLOR;

        const row = document.createElement('div');
        row.className = 'config-list-row';

        const select = document.createElement('select');
        select.className = 'config-list-name';
        fillSelect(select, name);

        // Sélecteur natif masqué, ouvert par la pastille
        const nativeColor = document.createElement('input');
        nativeColor.type = 'color';
        nativeColor.className = 'config-list-color-native';
        nativeColor.value = color;

        const swatch = document.createElement('button');
        swatch.type = 'button';
        swatch.className = 'config-list-swatch';
        swatch.style.backgroundColor = color;
        swatch.title = 'Choisir une couleur';

        const hex = document.createElement('input');
        hex.type = 'text';
        hex.className = 'config-list-hex';
        hex.value = color;
        hex.maxLength = 7;

        swatch.addEventListener('click', () => (nativeColor.showPicker ? nativeColor.showPicker() : nativeColor.click()));
        nativeColor.addEventListener('input', () => {
            swatch.style.backgroundColor = nativeColor.value;
            hex.value = nativeColor.value;
            hex.classList.remove('is-invalid');
        });
        hex.addEventListener('input', () => {
            const value = hex.value.trim();
            const valid = HEX_COLOR.test(value);
            hex.classList.toggle('is-invalid', !valid);
            if (valid) {
                nativeColor.value = value;
                swatch.style.backgroundColor = value;
            }
        });

        row.append(select, nativeColor, swatch, hex, createDeleteButton(row));
        return row;
    }

    function renderListRows(config) {
        $('listsContainer').replaceChildren(...config.map(createListRow));
    }

    /** Lit la configuration des listes depuis le DOM. */
    function readListRows() {
        return Array.from(document.querySelectorAll('#listsContainer .config-list-row'))
            .map(row => ({
                name: row.querySelector('.config-list-name').value.trim(),
                color: row.querySelector('.config-list-color-native').value
            }))
            .filter(item => item.name);
    }

    /** Recharge toutes les listes en conservant les choix en cours. */
    function refreshListSelects() {
        fillSelect($('notifList'), $('notifList').value);
        fillSelect($('crVfList'), $('crVfList').value, { allowEmpty: true });
        document.querySelectorAll('#listsContainer .config-list-name, #removeListsContainer .config-list-name')
            .forEach(select => fillSelect(select, select.value));
        syncRemoveListOptions();
        renderTransferRules();
    }

    $('addList').addEventListener('click', () => {
        $('listsContainer').appendChild(createListRow({ name: firstFreeList('#listsContainer .config-list-name') }));
    });

    /* ---------------------------------------------------------------------
       Listes à retirer automatiquement après la synchro
       --------------------------------------------------------------------- */

    function createRemoveListRow(name = '') {
        const row = document.createElement('div');
        row.className = 'config-list-row';

        const select = document.createElement('select');
        select.className = 'config-list-name';
        fillSelect(select, name);
        select.addEventListener('change', syncRemoveListOptions);

        row.append(select, createDeleteButton(row));
        return row;
    }

    function renderRemoveListRows(names) {
        $('removeListsContainer').replaceChildren(...names.map(name => createRemoveListRow(name)));
        syncRemoveListOptions();
    }

    /**
     * Une même liste ne peut être choisie qu'une fois : on grise dans chaque select
     * les listes déjà prises par les autres lignes, et on désactive le bouton
     * d'ajout quand il ne reste plus aucune liste libre.
     */
    function syncRemoveListOptions() {
        const selects = Array.from(document.querySelectorAll('#removeListsContainer .config-list-name'));
        selects.forEach(select => {
            const takenElsewhere = new Set(selects.filter(other => other !== select).map(other => other.value));
            Array.from(select.options).forEach(option => {
                option.disabled = option.value !== '' && takenElsewhere.has(option.value);
            });
        });

        const used = new Set(selects.map(select => select.value));
        $('addRemoveList').disabled = availableLists.length > 0 && availableLists.every(name => used.has(name));
    }

    /** Lit les listes à retirer depuis le DOM (sans doublons ni vides). */
    function readRemoveListRows() {
        return parseRemoveLists(Array.from(document.querySelectorAll('#removeListsContainer .config-list-name'), select => select.value));
    }

    $('addRemoveList').addEventListener('click', () => {
        const used = new Set(Array.from(document.querySelectorAll('#removeListsContainer .config-list-name'), select => select.value));
        const freeList = availableLists.find(name => !used.has(name));
        // Toutes les listes sont déjà choisies : rien à ajouter
        if (availableLists.length && !freeList) return;
        $('removeListsContainer').appendChild(createRemoveListRow(freeList || ''));
        syncRemoveListOptions();
    });

    /* ---------------------------------------------------------------------
       Règles de transfert entre listes personnalisées
       --------------------------------------------------------------------- */

    // Règles en cours d'édition : [{ trigger, from: [], to: [] }], éventuellement incomplètes
    let transferRules = [];

    /** Un côté d'une règle (« from » ou « to ») : listes choisies et menu pour en ajouter. */
    function createRuleSide(rule, side, title, emptyLabel) {
        const heading = document.createElement('div');
        heading.className = 'rule-side-title';
        heading.textContent = title;

        const chips = document.createElement('div');
        chips.className = 'rule-chips';
        chips.append(...rule[side].map(name => {
            const chip = document.createElement('button');
            chip.type = 'button';
            chip.className = 'rule-chip';
            chip.textContent = `${name} ×`;
            chip.title = 'Retirer';
            chip.addEventListener('click', () => {
                rule[side] = rule[side].filter(item => item !== name);
                renderTransferRules();
            });
            return chip;
        }));

        const select = document.createElement('select');
        select.className = 'rule-add';
        select.setAttribute('aria-label', title);
        const free = availableCustomLists.filter(name => !rule.from.includes(name) && !rule.to.includes(name));
        select.add(new Option(availableCustomLists.length ? (rule[side].length ? '➕ Ajouter une liste…' : emptyLabel) : '-- Connecte-toi pour charger les listes --', ''));
        free.forEach(name => select.add(new Option(name, name)));
        select.disabled = !free.length;
        select.addEventListener('change', () => {
            rule[side] = [...rule[side], select.value];
            renderTransferRules();
        });

        return [heading, chips, select];
    }

    function createRuleCard(rule) {
        const card = document.createElement('div');
        card.className = 'rule-card';

        const trigger = document.createElement('select');
        trigger.className = 'config-list-name';
        trigger.setAttribute('aria-label', 'Condition');
        Object.entries(TRANSFER_TRIGGERS).forEach(([value, label]) => trigger.add(new Option(`Quand : ${label}`, value)));
        trigger.value = rule.trigger;
        trigger.addEventListener('change', () => { rule.trigger = trigger.value; });

        const deleteBtn = document.createElement('button');
        deleteBtn.type = 'button';
        deleteBtn.className = 'config-list-delete';
        deleteBtn.textContent = '❌';
        deleteBtn.title = 'Supprimer';
        deleteBtn.addEventListener('click', () => {
            transferRules = transferRules.filter(item => item !== rule);
            renderTransferRules();
            saveAnilistOptions();
        });

        const head = document.createElement('div');
        head.className = 'config-list-row';
        head.append(trigger, deleteBtn);
        card.append(
            head,
            ...createRuleSide(rule, 'from', 'Listes à quitter', '➕ Choisir une liste…'),
            ...createRuleSide(rule, 'to', 'Listes à rejoindre', '➕ Aucune (retrait simple)…')
        );
        return card;
    }

    function renderTransferRules() {
        $('transferRulesContainer').replaceChildren(...transferRules.map(createRuleCard));
    }

    /** Signale les règles sans liste à quitter, qui ne sont pas enregistrées. Renvoie leur nombre. */
    function markIncompleteRules() {
        const cards = $('transferRulesContainer').children;
        transferRules.forEach((rule, index) => cards[index].classList.toggle('is-invalid', !rule.from.length));
        return transferRules.filter(rule => !rule.from.length).length;
    }

    $('addTransferRule').addEventListener('click', () => {
        transferRules.push({ trigger: 'finished', from: [], to: [] });
        renderTransferRules();
    });

    /* ---------------------------------------------------------------------
       Sauvegarde de la vue AniList
       --------------------------------------------------------------------- */

    async function saveAnilistOptions() {
        try {
            await chrome.storage.sync.set({
                anilistUsername: $('anilistUsername').value.trim(),
                notifList: $('notifList').value,
                crVfList: $('crVfList').value,
                removeList: readRemoveListRows(),
                supabaseUrl: $('supabaseUrl').value.trim().replace(/\/+$/, ''),
                supabaseKey: $('supabaseKey').value.trim(),
                supabaseProjectName,
                tableName: $('tableName').value.trim() || DEFAULTS.tableName,
                spinnerDuration: clampNumber($('spinnerDuration'), DEFAULTS.spinnerDuration),
                isExpandedByDefault: $('isExpandedByDefault').checked,
                listsConfig: JSON.stringify(readListRows()),
                transferRules: JSON.stringify(parseTransferRules(transferRules))
            });
            renderSupabaseStatus();
            if (markIncompleteRules()) showStatus('Sauvegardé, sauf la règle de transfert sans liste à quitter.', true);
            else showStatus('Configuration sauvegardée !');
        } catch (err) {
            showStatus(`Erreur : ${err.message}`, true);
        }
    }

    $('saveAnilist').addEventListener('click', saveAnilistOptions);
    // Les réglages Supabase sont enregistrés dès qu'on quitte le champ ;
    // une saisie manuelle de l'URL ou de la clé remplace le projet choisi via OAuth
    ['supabaseUrl', 'supabaseKey'].forEach(id => $(id).addEventListener('change', () => {
        supabaseProjectName = '';
        saveAnilistOptions();
    }));
    $('tableName').addEventListener('change', saveAnilistOptions);
    $('spinnerDuration').addEventListener('change', () => clampNumber($('spinnerDuration'), DEFAULTS.spinnerDuration));

    /* ---------------------------------------------------------------------
       Connexion AniList (OAuth implicite)
       --------------------------------------------------------------------- */

    function setConnectedUI(connected) {
        const status = $('anilistStatus');
        status.textContent = connected ? 'Connecté ✓' : 'Non connecté';
        status.classList.toggle('is-connected', connected);
        $('anilistAuthBtn').textContent = connected ? 'Se déconnecter' : 'Se connecter à AniList';
        // Connecté : le pseudo vient du compte et n'est plus modifiable
        $('anilistUsername').disabled = connected;
    }

    /** Charge le pseudo et les listes du compte connecté. Renvoie le message d'erreur en cas d'échec, sinon null. */
    async function loadViewer() {
        try {
            const viewer = await AT.anilistApi.getViewer();
            if (!viewer) return 'Compte AniList introuvable.';

            const animeOptions = viewer.mediaListOptions?.animeList || {};
            availableCustomLists = animeOptions.customLists || [];
            availableLists = Array.from(new Set([...(animeOptions.sectionOrder || []), ...(animeOptions.customLists || [])]));

            $('anilistUsername').value = viewer.name;
            await chrome.storage.sync.set({ anilistUsername: viewer.name });
            refreshListSelects();
            return null;
        } catch (err) {
            return err.message;
        }
    }

    async function login() {
        const authUrl = `https://anilist.co/api/v2/oauth/authorize?client_id=${ANILIST_CLIENT_ID}&response_type=token`;
        let redirectUrl;
        try {
            redirectUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
        } catch (err) {
            showStatus('Connexion annulée ou refusée.', true);
            return;
        }

        const token = new URLSearchParams(new URL(redirectUrl).hash.slice(1)).get('access_token');
        if (!token) {
            showStatus('Aucun token reçu d\'AniList.', true);
            return;
        }

        await chrome.storage.sync.set({ anilistToken: token });
        AT.anilistApi.clearCache();
        setConnectedUI(true);
        const error = await loadViewer();
        if (error) showStatus(error, true);
    }

    async function logout() {
        await chrome.storage.sync.set({ anilistToken: '', anilistUsername: '' });
        AT.anilistApi.clearCache();
        availableLists = [];
        availableCustomLists = [];
        $('anilistUsername').value = '';
        setConnectedUI(false);
        refreshListSelects();
    }

    $('anilistAuthBtn').addEventListener('click', async () => {
        const btn = $('anilistAuthBtn');
        btn.disabled = true;
        try {
            const { anilistToken } = await chrome.storage.sync.get({ anilistToken: '' });
            await (anilistToken ? logout() : login());
        } finally {
            btn.disabled = false;
        }
    });

    /* ---------------------------------------------------------------------
       Connexion Supabase (OAuth + choix du projet)
       --------------------------------------------------------------------- */

    // Nom du projet configuré via OAuth ('' = configuration manuelle)
    let supabaseProjectName = '';

    function isSupabaseConfigured() {
        return Boolean($('supabaseUrl').value.trim() && $('supabaseKey').value.trim());
    }

    function setSupabaseStatus(message, state = '') {
        const status = $('supabaseStatus');
        status.textContent = message;
        status.classList.toggle('is-connected', state === 'connected');
        status.classList.toggle('is-error', state === 'error');
    }

    /** Affiche l'état réel de la configuration enregistrée. */
    function renderSupabaseStatus() {
        const configured = isSupabaseConfigured();
        $('supabaseAuthBtn').textContent = configured ? 'Se déconnecter' : 'Se connecter avec Supabase';
        if (!configured) {
            setSupabaseStatus('Non configuré');
            return;
        }
        let label = supabaseProjectName;
        if (!label) {
            try { label = new URL($('supabaseUrl').value.trim()).hostname; } catch { label = 'projet manuel'; }
        }
        setSupabaseStatus(`Connecté ✓ — ${label}`, 'connected');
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
        $('tableName').value = tableName;
        supabaseProjectName = name;
        hideProjectPicker();
        // Le token de gestion ne sert plus : seule la clé publique est conservée
        await AT.supabaseManagement.clearSession();
        await saveAnilistOptions();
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
        setSupabaseStatus('Choisis le projet à utiliser :');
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
            await saveAnilistOptions();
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

    /* ---------------------------------------------------------------------
       MalSync Auto : sauvegarde immédiate à chaque modification
       --------------------------------------------------------------------- */

    $('view-malsync').addEventListener('change', event => {
        const input = event.target;
        if (input.tagName !== 'INPUT' || !MALSYNC_KEYS.includes(input.id)) return;

        const value = input.type === 'checkbox' ? input.checked : clampNumber(input, DEFAULTS[input.id]);
        chrome.storage.sync.set({ [input.id]: value });
    });

    /* ---------------------------------------------------------------------
       Initialisation
       --------------------------------------------------------------------- */

    async function init() {
        const items = await chrome.storage.sync.get(DEFAULTS);

        // Vue AniList
        $('anilistUsername').value = items.anilistUsername;
        $('supabaseUrl').value = items.supabaseUrl;
        $('supabaseKey').value = items.supabaseKey;
        $('tableName').value = items.tableName;
        supabaseProjectName = items.supabaseProjectName;
        renderSupabaseStatus();
        $('spinnerDuration').value = items.spinnerDuration;
        $('isExpandedByDefault').checked = items.isExpandedByDefault;
        fillSelect($('notifList'), items.notifList);
        fillSelect($('crVfList'), items.crVfList, { allowEmpty: true });
        renderRemoveListRows(parseRemoveLists(items.removeList));
        renderListRows(parseListsConfig(items.listsConfig));
        transferRules = parseTransferRules(items.transferRules);
        renderTransferRules();

        // Vue MalSync
        MALSYNC_KEYS.forEach(key => {
            const input = $(key);
            if (input.type === 'checkbox') input.checked = Boolean(items[key]);
            else input.value = items[key];
        });

        // Connexion Supabase terminée alors que le popup était fermé : on reprend au choix du projet
        if (!isSupabaseConfigured() && await AT.supabaseManagement.getAccessToken()) {
            runSupabaseStep(showSupabaseProjects);
        }

        setConnectedUI(Boolean(items.anilistToken));
        const error = items.anilistToken ? await loadViewer() : null;
        if (error) showStatus(error, true);
    }

    init();
})();
