# AGENTS.md — AniList Tweaks

Extension Chrome (Manifest V3) qui améliore anilist.co, automatise les pop-ups MAL-Sync et enregistre les dates de visionnage dans Supabase. Pas de build, pas de dépendances : le JS est chargé tel quel par le navigateur.

## Règles à respecter

- **Commentaires du code en français**, comme dans tout le projet. Les messages de commit sont en anglais.
- Ne jamais coder en dur de données personnelles (pseudo AniList, URL / clé Supabase, token) : tout passe par `chrome.storage.sync` et le popup.
- Pas de bundler ni de modules ES dans les content scripts : chaque fichier est une IIFE qui s'attache au namespace global `globalThis.AT`.
- Les styles vont dans `styles/anilist.css` (anilist.co) ou `popup/popup.css`, pas dans des `style.cssText`. Seule exception : `content-video-sync.js` injecte son CSS via `AT.utils.injectStyle`, car il tourne sur des sites tiers.
- Construire le DOM avec `AT.utils.el()` / `textContent`. Toute donnée externe insérée en HTML passe par `AT.utils.escapeHtml`.
- Lire les données via l'API AniList (`AT.anilistApi`) plutôt qu'en parsant le DOM d'AniList, qui change souvent.
- Pas de `console.*` pour une erreur prévisible (réseau, token, Supabase) : la créer avec `AT.utils.userError` (ou `AniListError`) et la signaler avec `AT.notify.error(err, { title, userAction })`, qui affiche un pop-up. La console est réservée aux bugs imprévus. Les échecs de données secondaires (calendriers VF) restent silencieux.
- L'API AniList est limitée en nombre de requêtes : lancer les appels en parallèle (`Promise.all`) pour qu'ils soient regroupés, jamais un par un dans une boucle `await`.

## Structure

```
manifest.json                 Déclare les 5 groupes de content scripts (l'ordre des fichiers compte)
popup/                        Page de configuration (popup.html / .css / .js)
styles/anilist.css            Tout le CSS injecté sur anilist.co
scripts/common/config.js      AT.config : DEFAULTS (source unique des valeurs par défaut), TRANSFER_TRIGGERS, load(), parseListsConfig(), parseTransferRules()
scripts/common/utils.js       AT.utils : el, svgIcon, escapeHtml, injectStyle, debounce, daysSince, formatDuration…
scripts/common/network.js     AT.network : cause réelle d'un échec réseau (429, panne, hors ligne…) via un essai du service worker, messages par code HTTP, délais avant renvoi automatique (retryDelay) et annonce de l'attente (onWait)
scripts/api/anilistApi.js     AT.anilistApi : client GraphQL AniList (opérations simultanées regroupées en une requête, cache de promesses, token optionnel/obligatoire)
scripts/api/supabaseApi.js    AT.supabaseApi.createClient(config) → null si Supabase n'est pas configuré
scripts/api/historySync.js    AT.historySync.run(config) : activités AniList → upsert Supabase (lève une erreur en cas d'échec)
scripts/api/supabaseManagement.js AT.supabaseManagement : connexion OAuth Supabase (client enregistré dynamiquement), choix du projet, clé publique, création de la table — popup + service worker uniquement
scripts/api/crunchyrollApi.js AT.crunchyrollApi : épisodes VF du calendrier Crunchyroll, cache dans chrome.storage.local
background.js                 Service worker : calendrier Crunchyroll à la demande (CORS) et flux OAuth Supabase (survit à la fermeture du popup)
scripts/crunchyroll/          Rafraîchit le même cache depuis crunchyroll.com (secours si Cloudflare bloque le service worker)
scripts/anilist/core/         notify.js (pop-ups, surtout d'erreur), router.js (MutationObserver unique, blocs des fiches et leur actualisation), sidebar.js (insertion ordonnée), collection.js (cache de la liste, partagé entre onglets), list-transfer.js (règles de transfert entre listes personnalisées), watch-history.js (dates Supabase)
scripts/anilist/features/     Un fichier par fonctionnalité visible sur anilist.co ; media-refresh.js relit les blocs d'une fiche anime après plus d'une minute d'absence et doit rester déclaré avant les autres
scripts/anilist/page/         Script exécuté dans la page (« world: MAIN ») : seul accès au store Vue d'AniList, sans AT ni chrome.*, dialogue par événements
scripts/anilist/main.js       Point d'entrée : charge la config puis initialise les features et le routeur
scripts/malsync/              Clic automatique sur les pop-ups MAL-Sync (toutes les pages)
scripts/video-sync/           Compte à rebours à 91 % d'un épisode puis synchro Supabase (toutes les frames)
.github/workflows/release.yml À chaque push sur main : zip de l'extension, publié en release vX.Y.Z si ce tag n'existe pas encore
```

## Ajouter une fonctionnalité sur anilist.co

1. Créer `scripts/anilist/features/<nom>.js` :

   ```js
   (function () {
       'use strict';
       const AT = (globalThis.AT ??= {});

       (AT.features ??= []).push({
           name: '<nom>',
           init(config) {
               // Bloc lié à une fiche anime/manga : supprimé et reconstruit à chaque changement de page
               AT.router.registerMediaBlock({ id, mediaTypes, getTarget, build, insert, canReplace });
               // Ou, pour un comportement libre : AT.router.register((route, changed) => { … });
           }
       });
   })();
   ```

2. L'ajouter dans `manifest.json`, dans le groupe `*://anilist.co/*`, **avant** `scripts/anilist/main.js`.
3. Mettre ses styles dans `styles/anilist.css`, préfixés `at-`.

Les handlers du routeur sont appelés à chaque mutation du DOM (avec debounce) : ils doivent être idempotents. Une fonctionnalité qui dépend de Supabase ou du token doit se désactiver seule (`config.hasSupabase`, `config.anilistToken`) sans bloquer les autres.

## Configuration

Toute nouvelle option se déclare dans `AT.config.DEFAULTS` (`scripts/common/config.js`), puis s'ajoute au popup, dans l'onglet qui lui correspond (Listes, Notifications, Lecture, Comptes). Le popup charge `config.js`, `utils.js`, `network.js` et `anilistApi.js` pour partager ces valeurs. Il n'a pas de bouton « Sauvegarder » : chaque réglage s'enregistre seul dès qu'il change, avec `save({ clé: valeur })`. `listsConfig` et `transferRules` sont stockés en JSON sérialisé, le premier pour rester compatible avec les anciennes versions.

## Vérifier un changement

- Syntaxe : `node --check <fichier>` sur chaque JS modifié.
- Le manifest doit rester un JSON valide, et chaque chemin de fichier qu'il déclare doit exister.
- Test réel : recharger l'extension dans `chrome://extensions` (mode développeur, « Charger l'extension non empaquetée »), puis vérifier une fiche anime, `/user/<pseudo>/animelist`, la page de profil et un épisode sur un site de streaming pris en charge.
- Augmenter `version` dans `manifest.json` avant chaque push : le patch pour un correctif ou une retouche (7.1.0 → 7.1.1), le mineur pour une nouvelle fonctionnalité (7.1.0 → 7.2.0), le majeur pour une refonte. La mention de version (`(vX.Y.Z)`) peut figurer dans le message du dernier commit poussé. Sans changement de version, le push ne publie pas de release.
