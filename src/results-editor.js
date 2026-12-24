import { parseTime, formatCentiseconds, normalizeLegacyResultMode } from './domain.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE_SIZE = 16;
export const resultDraft = exercise => ({ mode: exercise.resultMode, entries: exercise.results.map(r => ({ id: r.id, round: r.round, repeat: r.repeat ?? null, value: formatCentiseconds(r.timeCs) })) });
export const hasResultsBeyond = (draft, rounds, repeats = 1) => draft.mode !== 'best' && draft.entries.some(r => (r.round > rounds || (draft.mode === 'each' && r.repeat > repeats)) && r.value.trim());
export function resizeDraft(draft, rounds, repeats = 1) {
  if (hasResultsBeyond(draft, rounds, repeats)) throw new Error('В удаляемых проходах или повторах есть записанные времена. Количество не изменено.');
  return { ...draft, entries: draft.entries.filter(r => draft.mode === 'best' || (r.round <= rounds && (draft.mode !== 'each' || r.repeat <= repeats))).map(r => ({ ...r })) };
}
export function changeResultMode(draft, mode) {
  if (!Object.hasOwn(availableResultModes(draft.mode), mode)) throw new Error('Выберите «Один лучший» или «Каждое выполнение».');
  if (mode !== draft.mode && draft.entries.some(r => r.value.trim())) throw new Error('Режим нельзя изменить, пока есть записанные времена. Результаты сохранены; для другого режима можно дублировать упражнение.');
  return mode === draft.mode ? draft : { mode, entries: [] };
}
export const availableResultModes = () => ({ best: 'Один лучший', each: 'Каждое выполнение' });
export function legacyResultsNotice(workouts) {
  const count = workouts.reduce((sum, workout) => sum + workout.blocks.reduce((n, block) =>
    n + block.exercises.filter(exercise => exercise.resultMode === 'rounds' && exercise.results.length > 1).length, 0), 0);
  return count ? `<p class="exercise-hint" role="status">Упражнений с несколькими прежними временами: ${count}. Они сохранены без объединения; результаты доступны для просмотра в дневнике.</p>` : '';
}
const modeOptions = current => Object.entries(availableResultModes(current)).map(([mode, label]) => `<option value="${mode}" ${current === mode ? 'selected' : ''}>${label}</option>`).join('');
export const resultSlotCount = (mode, rounds, repeats = 1) => mode === 'best' ? 1 : mode === 'each' ? rounds * repeats : rounds;
export function resultPage(draft, rounds, requestedPage = 0, repeats = 1, selectedRound = 1) {
  const count = draft.mode === 'best' ? 1 : draft.mode === 'each' ? repeats : rounds;
  const page = Math.max(0, Math.min(requestedPage, Math.ceil(count / PAGE_SIZE) - 1));
  const start = page * PAGE_SIZE;
  const slots = Array.from({ length: Math.min(PAGE_SIZE, count - start) }, (_, i) => {
    const round = draft.mode === 'best' ? null : draft.mode === 'each' ? Math.max(1, Math.min(rounds, selectedRound)) : start + i + 1;
    const repeat = draft.mode === 'each' ? start + i + 1 : null;
    return { round, repeat, value: draft.entries.find(r => r.round === round && (r.repeat ?? null) === repeat)?.value || '' };
  });
  return { count, page, start, slots };
}
export function readResultDraft(draft, createId = () => crypto.randomUUID()) {
  return { resultMode: draft.mode, results: draft.entries.filter(r => r.value.trim()).map(r => ({ id: r.id || createId(), round: draft.mode === 'best' ? null : r.round, repeat: draft.mode === 'each' ? r.repeat : null, timeCs: parseTime(r.value) })) };
}
export function resultOverview(draft, rounds, repeats = 1) {
  const times = draft.entries.flatMap(r => {
    try { const value = parseTime(r.value); return value === null ? [] : [value]; } catch { return []; }
  });
  const best = times.length ? times.reduce((min, time) => Math.min(min, time)) : null;
  const label = best === null ? 'Нет результатов' : `Лучшее: ${best < 6000 ? (best / 100).toFixed(2) + ' с' : formatCentiseconds(best)}`;
  const slots = resultSlotCount(draft.mode, rounds, repeats);
  return { best, count: times.length, label: `${label}${slots === 1 ? '' : ` · ${times.length} из ${slots}`}` };
}
export function repetitionSummary(exercise) {
  if (exercise.resultMode === 'best') return null;
  let count = 0, totalCs = 0, bestCs = Infinity, worstCs = 0;
  for (const { timeCs } of exercise.results) {
    if (!Number.isSafeInteger(timeCs) || timeCs <= 0) continue;
    count++;
    totalCs += timeCs;
    bestCs = Math.min(bestCs, timeCs);
    worstCs = Math.max(worstCs, timeCs);
  }
  // Keep the mean as total/count; round only when formatting it for display.
  return count < 2 ? null : { count, totalCs, bestCs, worstCs, spreadCs: worstCs - bestCs };
}
export function withExerciseResults(workout, exerciseId, draft, createId) {
  let found = false;
  const blocks = workout.blocks.map(b => ({ ...b, exercises: b.exercises.map(e => {
    if (e.id !== exerciseId) return e;
    found = true;
    return { ...e, ...readResultDraft(draft, createId) };
  }) }));
  if (!found) throw new Error('Упражнение уже удалено. Откройте тренировку заново.');
  return { ...workout, blocks };
}
export function resultsEditorHTML(exercise, rounds, open = false) {
  // Persisted exercises always have results. Only unfinished form rows use resultState.
  const state = Array.isArray(exercise.results) ? null : exercise.resultState;
  if (!state) exercise = normalizeLegacyResultMode(exercise);
  const draft = state?.draft ?? resultDraft(exercise);
  const repeats = exercise.repeats ?? 1;
  const single = rounds * repeats === 1;
  return `<details class="inline-results" data-single="${single}" ${open || single ? 'open' : ''}><summary>Время <span class="result-count">${esc(resultOverview(draft, rounds, repeats).label)}</span></summary><div class="results-body">
    <label class="result-mode-label" ${single || exercise.resultMode === 'rounds' ? 'hidden' : ''}>Записать <select name="result-mode">${modeOptions(exercise.resultMode)}</select></label>
    ${exercise.resultMode === 'rounds' ? '<p class="result-hint">Сохранено несколько времён по проходам. Они не объединены и доступны только для просмотра.</p>' : ''}
    <div class="result-round-navigation" ${exercise.resultMode === 'each' && rounds > 1 ? '' : 'hidden'}><button type="button" class="icon-button" data-results-round="prev" aria-label="Предыдущий проход">←</button><label>Проход <input name="result-block-round" type="number" min="1" max="${rounds}" step="1" inputmode="numeric" value="1" aria-label="Номер прохода блока"></label><span>из ${rounds}</span><button type="button" class="icon-button" data-results-round="next" aria-label="Следующий проход">→</button></div>
    <p class="result-change-error form-error" role="alert" hidden></p>
    <div class="result-grid"></div><div class="result-pages" hidden><button type="button" class="icon-button" data-results-page="prev" aria-label="Предыдущие результаты">←</button><span></span><button type="button" class="icon-button" data-results-page="next" aria-label="Следующие результаты">→</button></div>
    <p class="result-hint">Неизвестное время оставьте пустым. Например: 49.82 или 1:48.37.</p></div></details>`;
}
export function mountResultsEditor(root, exercise, initialRounds, onChange = () => {}, state) {
  let draft = state?.draft ?? resultDraft(normalizeLegacyResultMode(exercise));
  let rounds = initialRounds;
  let repeats = exercise.repeats ?? 1;
  let selectedRound = state?.selectedRound ?? 1;
  let page = state?.page ?? 0;
  const grid = root.querySelector('.result-grid');
  const select = root.querySelector('[name="result-mode"]');
  const pages = root.querySelector('.result-pages');
  const navigation = root.querySelector('.result-round-navigation');
  const roundInput = navigation.querySelector('input');
  const error = root.querySelector('.result-change-error');
  const updateSummary = () => { root.querySelector('.result-count').textContent = resultOverview(draft, rounds, repeats).label; };
  const render = () => {
    select.innerHTML = modeOptions(draft.mode); select.value = draft.mode;
    // A single execution keeps its saved mode and result identity.
    const single = rounds * repeats === 1;
    root.dataset.single = String(single);
    root.querySelector('.result-mode-label').hidden = single || draft.mode === 'rounds';
    if (single) root.open = true;
    selectedRound = Math.max(1, Math.min(rounds, selectedRound));
    navigation.hidden = draft.mode !== 'each' || rounds === 1;
    roundInput.value = selectedRound; roundInput.max = rounds;
    navigation.querySelector('span').textContent = `из ${rounds}`;
    navigation.querySelector('[data-results-round="prev"]').disabled = selectedRound === 1;
    navigation.querySelector('[data-results-round="next"]').disabled = selectedRound === rounds;
    const current = resultPage(draft, rounds, page, repeats, selectedRound);
    const { count, start } = current;
    page = current.page;
    grid.innerHTML = current.slots.map(({ round, repeat, value }) => `<label class="result-cell"><span>${single ? 'Время' : round === null ? 'Лучшее время' : repeat !== null ? `Повтор ${repeat}` : `Проход ${round}`}</span><input name="result-time" data-round="${round ?? ''}" data-repeat="${repeat ?? ''}" ${draft.mode === 'rounds' ? 'readonly' : ''} inputmode="decimal" maxlength="14" placeholder="—" value="${esc(value)}"></label>`).join('');
    pages.hidden = count <= PAGE_SIZE;
    pages.querySelector('span').textContent = `${start + 1}–${Math.min(count, start + PAGE_SIZE)} из ${count}`;
    pages.querySelector('[data-results-page="prev"]').disabled = page === 0;
    pages.querySelector('[data-results-page="next"]').disabled = start + PAGE_SIZE >= count;
    updateSummary();
  };
  root.addEventListener('input', event => {
    if (event.target.name !== 'result-time' || draft.mode === 'rounds') return;
    const round = draft.mode === 'best' ? null : Number(event.target.dataset.round);
    const repeat = draft.mode === 'each' ? Number(event.target.dataset.repeat) : null;
    const entry = draft.entries.find(r => r.round === round && (r.repeat ?? null) === repeat);
    if (entry) entry.value = event.target.value;
    else draft.entries.push({ id: null, round, repeat, value: event.target.value });
    draft.entries.sort((a, b) => (a.round ?? 0) - (b.round ?? 0) || (a.repeat ?? 0) - (b.repeat ?? 0));
    updateSummary(); onChange();
  });
  root.addEventListener('change', event => {
    if (event.target === roundInput) {
      const next = Number(roundInput.value);
      if (Number.isSafeInteger(next) && next >= 1 && next <= rounds) { selectedRound = next; page = 0; }
      render(); return;
    }
    if (event.target !== select) return;
    try {
      draft = changeResultMode(draft, select.value); error.hidden = true;
      page = 0; selectedRound = 1; render(); onChange();
    } catch (reason) { select.value = draft.mode; error.textContent = reason.message; error.hidden = false; }
  });
  root.addEventListener('click', event => {
    const button = event.target.closest('[data-results-page], [data-results-round]');
    if (!button || button.disabled) return;
    if (button.dataset.resultsRound) { selectedRound += button.dataset.resultsRound === 'next' ? 1 : -1; page = 0; }
    else page += button.dataset.resultsPage === 'next' ? 1 : -1;
    render();
  });
  render();
  return {
    getState: () => ({ draft: structuredClone(draft), selectedRound, page }),
    getDraft: () => ({ ...draft, entries: draft.entries.filter(r => r.value.trim()).map(r => ({ ...r })) }),
    hasBeyond: (next, nextRepeats = repeats) => hasResultsBeyond(draft, next, nextRepeats),
    setRounds(next) { draft = resizeDraft(draft, next, repeats); rounds = next; render(); },
    setRepeats(next) { draft = resizeDraft(draft, rounds, next); repeats = next; render(); },
    overview: () => resultOverview(draft, rounds, repeats),
    read: () => readResultDraft(draft),
  };
}

export const discardHTML = () => `<p id="draft-error" class="form-error" role="alert" hidden></p>
  <div id="discard-confirm" class="discard-confirm" role="alertdialog" aria-label="Несохранённые изменения" tabindex="-1" hidden><p>Закрыть форму и потерять несохранённые изменения?</p>
  <div class="modal-actions"><button type="button" class="button secondary" id="keep-editing">Продолжить редактирование</button>
  <button type="button" class="button secondary" id="keep-draft" hidden></button>
  <button type="button" class="button danger" id="discard-editing">Закрыть без сохранения</button></div></div>`;
export function protectEditor(form, snapshot, onDiscard) {
  const baseline = snapshot();
  const isDirty = () => snapshot() !== baseline;
  const unload = event => { if (isDirty()) { event.preventDefault(); event.returnValue = ''; } };
  window.addEventListener('beforeunload', unload);
  form.querySelector('#keep-editing').onclick = () => { form.querySelector('#discard-confirm').hidden = true; };
  form.querySelector('#discard-editing').onclick = onDiscard;
  return {
    canClose() {
      if (!isDirty()) return true;
      const prompt = form.querySelector('#discard-confirm'); prompt.hidden = false; prompt.focus(); prompt.scrollIntoView({ block: 'nearest' }); return false;
    },
    dispose() { window.removeEventListener('beforeunload', unload); },
  };
}
