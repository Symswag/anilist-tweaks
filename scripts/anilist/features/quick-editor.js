/* ==========================================================================
   ÉDITION RAPIDE (statut, progression, note, listes perso) en tête de sidebar
   Nécessite un token AniList.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, svgIcon, escapeHtml } = AT.utils;

    const SAVED_TOAST_ID = 'at-saved-toast';
    const SAVED_DISPLAY_MS = 4000;
    const CHECK_ICON = 'M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4z';

    const STATUSES = [
        ['CURRENT', 'En cours (Watching)', 'Watching'],
        ['COMPLETED', 'Terminé (Completed)', 'Completed'],
        ['REPEATING', 'En rewatch (Repeating)', 'Repeating'],
        ['PAUSED', 'En pause (Paused)', 'Paused'],
        ['DROPPED', 'Abandonné (Dropped)', 'Dropped'],
        ['PLANNING', 'À voir (Planning)', 'Planning']
    ];

    const SCORES = [
        [0, 'Non noté'], [10, "(10) Chef-d'œuvre"], [9, '(9) Superbe'], [8, '(8) Très bon'],
        [7, '(7) Bon'], [6, '(6) Bien'], [5, '(5) Moyen'], [4, '(4) Mauvais'],
        [3, '(3) Très mauvais'], [2, '(2) Horrible'], [1, '(1) Atroce']
    ];

    /** Listes perso du viewer, triées selon l'ordre défini sur AniList. */
    function getOrderedCustomLists(viewer) {
        const options = viewer?.mediaListOptions?.animeList;
        const lists = options?.customLists || [];
        const order = options?.sectionOrder || [];
        const ordered = order.filter(name => lists.includes(name));
        return [...ordered, ...lists.filter(name => !ordered.includes(name))];
    }

    /** Met à jour le libellé du bouton natif d'AniList ("Watching", "Completed"...). */
    function updateNativeStatusButton(status) {
        const label = STATUSES.find(([key]) => key === status)?.[2] || 'Add to List';
        const button = document.querySelector('.actions .list .add');
        if (button) button.textContent = label;
    }

    /** Pop-up de confirmation : ce qu'AniList a réellement enregistré. */
    function showSavedToast(media, entry) {
        // Sauvegardes successives : la dernière remplace la précédente
        document.getElementById(SAVED_TOAST_ID)?.remove();

        const total = media.episodes;
        const progress = entry.progress ?? 0;
        const statusLabel = STATUSES.find(([key]) => key === entry.status)?.[1].replace(/ \(.*\)$/, '');
        const summary = [
            statusLabel,
            `Ép. ${progress}${total ? ` / ${total}` : ''}`,
            entry.score ? `Note ${Math.round(entry.score / 10)}/10` : 'Non noté'
        ].filter(Boolean).join(' · ');
        const cover = media.coverImage?.large;

        const toast = el('div', { className: 'at-toast at-saved-toast', id: SAVED_TOAST_ID },
            cover && el('div', { className: 'at-resume-cover' }, el('img', { attrs: { src: cover, alt: '' } })),
            el('div', { className: 'at-toast-body' },
                el('div', { className: 'at-saved-label' },
                    el('span', { className: 'at-saved-check', html: svgIcon(CHECK_ICON) }),
                    'Enregistré'
                ),
                el('div', { className: 'at-toast-title', text: media.title.userPreferred || media.title.romaji }),
                el('div', { className: 'at-toast-message', text: summary })
            ),
            // Nombre d'épisodes inconnu : pas de barre de progression
            total && el('div', {
                className: 'at-resume-progress',
                style: { '--at-resume-ratio': Math.min(1, progress / total) }
            }),
            el('button', {
                className: 'at-toast-close',
                text: '×',
                attrs: { type: 'button', 'aria-label': 'Fermer' },
                on: { click: () => toast.remove() }
            })
        );
        AT.notify.show(toast, SAVED_DISPLAY_MS);
    }

    /** `forceExpanded` : état à reprendre lors d'une actualisation (sinon choisi selon la liste). */
    function buildEditor(media, viewer, isExpandedByDefault, forceExpanded = null) {
        const entry = media.mediaListEntry;
        let currentEntry = entry ? { ...entry } : null;
        const total = media.episodes || null; // null = nombre d'épisodes inconnu
        const status = entry?.status || 'PLANNING';
        const score10 = entry?.score ? Math.round(entry.score / 10) : 0;
        const entryLists = entry?.customLists || {};
        const customLists = getOrderedCustomLists(viewer);

        // Ouvert d'office si l'anime n'est pas encore dans la liste
        let isExpanded = forceExpanded ?? (isExpandedByDefault || !entry?.status);

        const options = (items, selected) => items
            .map(([value, label]) => `<option value="${value}" ${value === selected ? 'selected' : ''}>${escapeHtml(label)}</option>`)
            .join('');

        const customListsHtml = customLists.length ? `
            <div class="qe-custom-lists">
                <label class="qe-label">Listes Personnalisées</label>
                <div class="qe-custom-lists-items">
                    ${customLists.map(name => `
                        <label class="qe-checkbox">
                            <input type="checkbox" class="qe-custom-list-cb" data-list-name="${escapeHtml(name)}" ${entryLists[name] ? 'checked' : ''}>
                            ${escapeHtml(name)}
                        </label>`).join('')}
                </div>
            </div>` : '';

        const box = el('div', {
            className: `at-quick-editor${isExpanded ? ' is-expanded' : ''}`,
            html: `
                <div class="qe-header">
                    <span class="qe-title">⚡ Édition Rapide</span>
                    <span class="qe-arrow">▼</span>
                </div>
                <div class="qe-wrapper">
                    <div class="qe-content">
                        <div class="qe-inner">
                            <div class="qe-field">
                                <label class="qe-label">Statut</label>
                                <select class="qe-input qe-status">${options(STATUSES, status)}</select>
                            </div>
                            <div class="qe-field">
                                <label class="qe-label">Épisodes (/ ${total ?? '?'})</label>
                                <div class="qe-progress">
                                    <button type="button" class="qe-prog-btn qe-prog-minus">-</button>
                                    <input class="qe-progress-input" type="number" min="0" ${total ? `max="${total}"` : ''} value="${entry?.progress ?? 0}">
                                    <button type="button" class="qe-prog-btn qe-prog-plus">+</button>
                                </div>
                            </div>
                            <div class="qe-field">
                                <label class="qe-label">Note</label>
                                <select class="qe-input qe-score">${options(SCORES, score10)}</select>
                            </div>
                            ${customListsHtml}
                            <button type="button" class="qe-save-btn">Sauvegarder</button>
                        </div>
                    </div>
                </div>`
        });

        const statusSelect = box.querySelector('.qe-status');
        const scoreSelect = box.querySelector('.qe-score');
        const progressInput = box.querySelector('.qe-progress-input');
        const minusBtn = box.querySelector('.qe-prog-minus');
        const plusBtn = box.querySelector('.qe-prog-plus');
        const saveBtn = box.querySelector('.qe-save-btn');

        // Saisie non sauvegardée ou plus récente que les données relues : une actualisation ne doit pas l'effacer
        function markEdited() {
            box.dataset.editedAt = Date.now();
            box.dataset.unsaved = 'true';
        }
        box.addEventListener('input', markEdited);
        box.addEventListener('change', markEdited);
        [minusBtn, plusBtn].forEach(button => button.addEventListener('click', markEdited));

        const getProgress = () => Math.max(0, parseInt(progressInput.value, 10) || 0);

        function setProgress(value) {
            const clamped = Math.max(0, total ? Math.min(total, value) : value);
            progressInput.value = clamped;
            minusBtn.disabled = clamped <= 0;
            plusBtn.disabled = total !== null && clamped >= total;
        }

        box.querySelector('.qe-header').addEventListener('click', () => {
            isExpanded = !isExpanded;
            box.classList.toggle('is-expanded', isExpanded);
        });

        minusBtn.addEventListener('click', () => setProgress(getProgress() - 1));
        plusBtn.addEventListener('click', () => setProgress(getProgress() + 1));
        progressInput.addEventListener('input', () => setProgress(getProgress()));

        statusSelect.addEventListener('change', () => {
            if (statusSelect.value === 'REPEATING' && currentEntry?.status === 'COMPLETED') {
                // Passage de "Completed" à "Repeating" : on repart de zéro
                setProgress(0);
            } else if (statusSelect.value === 'COMPLETED' && total) {
                setProgress(total);
            }
        });

        saveBtn.addEventListener('click', async () => {
            const progress = getProgress();
            if (total && progress === total) statusSelect.value = 'COMPLETED';

            const payload = {
                status: statusSelect.value,
                progress,
                scoreRaw: (parseInt(scoreSelect.value, 10) || 0) * 10,
                customLists: Array.from(box.querySelectorAll('.qe-custom-list-cb:checked'), cb => cb.dataset.listName)
            };

            markEdited();
            const { editedAt } = box.dataset;
            saveBtn.disabled = true;
            saveBtn.textContent = '...';
            try {
                const updated = await AT.anilistApi.saveMediaListEntry(media.id, payload);
                if (!updated) throw AT.utils.userError('AniList a renvoyé une réponse vide.');

                currentEntry = { ...currentEntry, ...updated };
                // Champs modifiés pendant l'envoi : ils restent à sauvegarder
                if (box.dataset.editedAt === editedAt) delete box.dataset.unsaved;
                box.dataset.editedAt = Date.now();
                updateNativeStatusButton(updated.status);
                showSavedToast(media, updated);
            } catch (err) {
                AT.notify.error(err, { title: 'Modification non enregistrée', userAction: true });
            } finally {
                saveBtn.disabled = false;
                saveBtn.textContent = 'Sauvegarder';
            }
        });

        setProgress(getProgress());
        return box;
    }

    (AT.features ??= []).push({
        name: 'quick-editor',
        init(config) {
            if (!config.anilistToken) return;

            // Transfert fait depuis les notifications : un éditeur gardé à cause d'une saisie non
            // sauvegardée remettrait sinon l'anime dans ses anciennes listes
            document.addEventListener('at:lists-moved', ({ detail: { mediaId, removed, added } }) => {
                if (AT.router.getRoute().mediaId !== mediaId) return;
                document.querySelectorAll('#custom-quick-editor .qe-custom-list-cb').forEach(checkbox => {
                    const { listName } = checkbox.dataset;
                    if (removed.includes(listName)) checkbox.checked = false;
                    if (added.includes(listName)) checkbox.checked = true;
                });
            });

            AT.router.registerMediaBlock({
                id: 'custom-quick-editor',
                getTarget: AT.sidebar.getSidebar,
                build: async ({ mediaId }, previous) => {
                    const [media, viewer] = await Promise.all([
                        AT.anilistApi.getMedia(mediaId),
                        AT.anilistApi.getViewer().catch(err => {
                            AT.notify.error(err, { title: 'Compte AniList indisponible' });
                            return null;
                        })
                    ]);
                    if (!media) return null;
                    const forceExpanded = previous ? previous.classList.contains('is-expanded') : null;
                    return buildEditor(media, viewer, config.isExpandedByDefault, forceExpanded);
                },
                canReplace: (editor, since) =>
                    !editor.dataset.unsaved && Number(editor.dataset.editedAt || 0) < since,
                insert: (element, sidebar) => sidebar.prepend(element)
            });
        }
    });
})();
