/* ==========================================================================
   ÉDITION RAPIDE (statut, progression, note, listes perso) en tête de sidebar
   Nécessite un token AniList.
   ========================================================================== */

(function () {
    'use strict';

    const AT = (globalThis.AT ??= {});
    const { el, escapeHtml } = AT.utils;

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

    function buildEditor(media, viewer, isExpandedByDefault) {
        const entry = media.mediaListEntry;
        let currentEntry = entry ? { ...entry } : null;
        const total = media.episodes || null; // null = nombre d'épisodes inconnu
        const status = entry?.status || 'PLANNING';
        const score10 = entry?.score ? Math.round(entry.score / 10) : 0;
        const entryLists = entry?.customLists || {};
        const customLists = getOrderedCustomLists(viewer);

        // Ouvert d'office si l'anime n'est pas encore dans la liste
        let isExpanded = isExpandedByDefault || !entry?.status;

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
                    <span class="qe-status-msg">Enregistré !</span>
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
        const statusMsg = box.querySelector('.qe-status-msg');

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

        let statusMsgTimer = null;

        saveBtn.addEventListener('click', async () => {
            const progress = getProgress();
            if (total && progress === total) statusSelect.value = 'COMPLETED';

            const payload = {
                status: statusSelect.value,
                progress,
                scoreRaw: (parseInt(scoreSelect.value, 10) || 0) * 10,
                customLists: Array.from(box.querySelectorAll('.qe-custom-list-cb:checked'), cb => cb.dataset.listName)
            };

            saveBtn.disabled = true;
            saveBtn.textContent = '...';
            try {
                const updated = await AT.anilistApi.saveMediaListEntry(media.id, payload);
                if (!updated) throw new Error('Réponse vide');

                currentEntry = { ...currentEntry, ...updated };
                updateNativeStatusButton(updated.status);

                statusMsg.classList.add('is-visible');
                clearTimeout(statusMsgTimer);
                statusMsgTimer = setTimeout(() => statusMsg.classList.remove('is-visible'), 2000);
            } catch (err) {
                console.error('[Quick Editor] Erreur de sauvegarde :', err);
                alert(`Erreur lors de la mise à jour sur AniList : ${err.message}`);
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

            AT.router.registerMediaBlock({
                id: 'custom-quick-editor',
                getTarget: AT.sidebar.getSidebar,
                build: async ({ mediaId }) => {
                    const [media, viewer] = await Promise.all([
                        AT.anilistApi.getMedia(mediaId),
                        AT.anilistApi.getViewer().catch(err => {
                            console.warn('[Quick Editor] Viewer indisponible :', err.message);
                            return null;
                        })
                    ]);
                    return media ? buildEditor(media, viewer, config.isExpandedByDefault) : null;
                },
                insert: (element, sidebar) => sidebar.prepend(element)
            });
        }
    });
})();
