/* ==========================================================================
   MODULE CONNEXION SUPABASE (OAuth + Management API)
   Sert uniquement à configurer Supabase depuis le popup : connexion au compte,
   choix du projet, récupération de la clé publique et création de la table.
   Utilisé par le service worker (flux OAuth, qui survit à la fermeture du popup)
   et par le popup. Les content scripts n'utilisent que l'URL + la clé enregistrées.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    if (AT.supabaseManagement) return;

    const API = 'https://api.supabase.com';
    const SCOPES = 'projects:read secrets:read database:write';
    const CLIENT_KEY = 'supabaseOAuthClient'; // chrome.storage.local : client OAuth propre à cette installation
    const TOKEN_KEY = 'supabaseOAuthToken';   // chrome.storage.session : token de gestion, jamais persisté
    const TABLE_NAME = /^[a-z_][a-z0-9_]*$/i;

    /* ---------------------------------------------------------------------
       Outils PKCE
       --------------------------------------------------------------------- */

    function base64Url(bytes) {
        return btoa(String.fromCharCode(...new Uint8Array(bytes)))
            .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    }

    function randomString(size = 32) {
        return base64Url(crypto.getRandomValues(new Uint8Array(size)));
    }

    async function sha256(text) {
        return base64Url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
    }

    async function readError(response) {
        const text = await response.text().catch(() => '');
        try {
            const json = JSON.parse(text);
            return json.message || json.error_description || json.error || text;
        } catch {
            return text || `HTTP ${response.status}`;
        }
    }

    /* ---------------------------------------------------------------------
       Client OAuth enregistré dynamiquement (RFC 7591)
       Supabase exige un client_secret à l'échange du code : plutôt que d'en
       mettre un dans le code source, chaque installation s'enregistre elle-même
       une fois et garde ses identifiants dans chrome.storage.local.
       --------------------------------------------------------------------- */

    async function getOAuthClient(redirectUri) {
        const { [CLIENT_KEY]: saved } = await chrome.storage.local.get(CLIENT_KEY);
        if (saved?.client_id && saved.redirect_uri === redirectUri) return saved;

        const response = await fetch(`${API}/platform/oauth/apps/register`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                client_name: 'AniList Tweaks',
                redirect_uris: [redirectUri],
                grant_types: ['authorization_code', 'refresh_token'],
                response_types: ['code'],
                token_endpoint_auth_method: 'client_secret_basic',
                scope: SCOPES
            })
        });
        if (!response.ok) throw new Error(`Enregistrement OAuth refusé : ${await readError(response)}`);

        const json = await response.json();
        if (!json.client_id) throw new Error('Enregistrement OAuth : aucun client_id reçu.');
        const client = { client_id: json.client_id, client_secret: json.client_secret || '', redirect_uri: redirectUri };
        await chrome.storage.local.set({ [CLIENT_KEY]: client });
        return client;
    }

    /* ---------------------------------------------------------------------
       Connexion (à lancer depuis le service worker)
       --------------------------------------------------------------------- */

    /** Ouvre la fenêtre de connexion Supabase et stocke le token de gestion pour la session. */
    async function login() {
        const redirectUri = chrome.identity.getRedirectURL('supabase');
        const client = await getOAuthClient(redirectUri);

        const verifier = randomString(48);
        const state = randomString(16);
        const authUrl = new URL(`${API}/v1/oauth/authorize`);
        authUrl.search = new URLSearchParams({
            client_id: client.client_id,
            redirect_uri: redirectUri,
            response_type: 'code',
            state,
            code_challenge: await sha256(verifier),
            code_challenge_method: 'S256'
        });

        let redirectUrl;
        try {
            redirectUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl.toString(), interactive: true });
        } catch (err) {
            throw new Error('Connexion annulée ou refusée.');
        }

        const params = new URL(redirectUrl).searchParams;
        if (params.get('error')) throw new Error(params.get('error_description') || params.get('error'));
        if (params.get('state') !== state) throw new Error('Réponse OAuth invalide (state).');
        const code = params.get('code');
        if (!code) throw new Error('Aucun code reçu de Supabase.');

        const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
        if (client.client_secret) headers.Authorization = `Basic ${btoa(`${client.client_id}:${client.client_secret}`)}`;
        const response = await fetch(`${API}/v1/oauth/token`, {
            method: 'POST',
            headers,
            body: new URLSearchParams({
                grant_type: 'authorization_code',
                code,
                redirect_uri: redirectUri,
                code_verifier: verifier,
                client_id: client.client_id
            })
        });
        if (!response.ok) {
            // Client invalidé côté Supabase : on le réenregistrera à la prochaine tentative
            if (response.status === 401) await chrome.storage.local.remove(CLIENT_KEY);
            throw new Error(`Échange du code refusé : ${await readError(response)}`);
        }

        const token = await response.json();
        await chrome.storage.session.set({
            [TOKEN_KEY]: {
                accessToken: token.access_token,
                expiresAt: Date.now() + (Number(token.expires_in) || 3600) * 1000
            }
        });
    }

    /* ---------------------------------------------------------------------
       Management API (popup)
       --------------------------------------------------------------------- */

    /** Token de gestion encore valide, ou null s'il faut se reconnecter. */
    async function getAccessToken() {
        const { [TOKEN_KEY]: token } = await chrome.storage.session.get(TOKEN_KEY);
        return token?.accessToken && token.expiresAt > Date.now() + 30000 ? token.accessToken : null;
    }

    async function clearSession() {
        await chrome.storage.session.remove(TOKEN_KEY);
    }

    async function api(path, options = {}) {
        const accessToken = await getAccessToken();
        if (!accessToken) throw Object.assign(new Error('Session Supabase expirée : reconnecte-toi.'), { needsLogin: true });

        const response = await fetch(`${API}${path}`, {
            ...options,
            headers: { Authorization: `Bearer ${accessToken}`, ...(options.headers || {}) }
        });
        if (response.status === 401) {
            await clearSession();
            throw Object.assign(new Error('Session Supabase expirée : reconnecte-toi.'), { needsLogin: true });
        }
        if (!response.ok) throw new Error(await readError(response));
        return response.json().catch(() => null);
    }

    /** Projets du compte : [{ ref, name, region, status }]. */
    async function listProjects() {
        const projects = await api('/v1/projects') || [];
        return projects
            .map(({ ref, id, name, region, status }) => ({ ref: ref || id, name, region, status }))
            .sort((a, b) => a.name.localeCompare(b.name));
    }

    /**
     * Clé publique du projet : la clé « anon » historique si elle existe,
     * sinon la nouvelle clé « publishable ». Jamais une clé secrète.
     */
    async function getPublicKey(ref) {
        const keys = (await api(`/v1/projects/${encodeURIComponent(ref)}/api-keys?reveal=true`) || [])
            .filter(key => key.api_key);
        const key = keys.find(k => k.type === 'legacy' && k.name === 'anon')
            || keys.find(k => k.type === 'publishable');
        if (!key) throw new Error('Aucune clé publique trouvée pour ce projet.');
        return key.api_key;
    }

    /** SQL idempotent : crée la table d'historique et autorise la clé publique à la lire / écrire. */
    function buildTableSql(tableName) {
        const table = `public."${tableName}"`;
        const policy = `${tableName}_anon_all`;
        return `
create table if not exists ${table} (
    media_id bigint primary key,
    completed_at timestamptz not null
);
alter table ${table} enable row level security;
grant select, insert, update on ${table} to anon;
do $$
begin
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = '${tableName}' and policyname = '${policy}') then
        create policy "${policy}" on ${table} for all to anon using (true) with check (true);
    end if;
end $$;`;
    }

    async function ensureTable(ref, tableName) {
        if (!TABLE_NAME.test(tableName)) throw new Error('Nom de table invalide (lettres, chiffres et _ uniquement).');
        await api(`/v1/projects/${encodeURIComponent(ref)}/database/query`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ query: buildTableSql(tableName) })
        });
    }

    /** Configure un projet de bout en bout et renvoie { supabaseUrl, supabaseKey }. */
    async function setupProject(ref, tableName) {
        const supabaseKey = await getPublicKey(ref);
        await ensureTable(ref, tableName);
        return { supabaseUrl: `https://${ref}.supabase.co`, supabaseKey };
    }

    AT.supabaseManagement = { login, getAccessToken, clearSession, listProjects, setupProject };
})();
