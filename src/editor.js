import { STYLES, validateWorkout, parseTime, formatCentiseconds, copyExercise, copyBlock, favoriteFields } from './domain.js';
import { resultsEditorHTML, mountResultsEditor, discardHTML, protectEditor } from './results-editor.js';
import { moveProgramItem } from './editor-move.js';
import { mountEditorDrag } from './editor-drag.js';
import { favoriteDefaultName, withFavorite } from './favorites.js';
import { openFavoriteName, openFavoriteLibrary } from './favorites-ui.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const id = () => crypto.randomUUID();
const valueTime = value => value === null ? '' : formatCentiseconds(value);
const TECHNIQUE_PRESETS = ['Ногами с доской', 'Руками с колобашкой', 'В ластах', 'С лопатками'];
const BLOCK_TITLE_PRESETS = ['Разминка', 'Основная часть', 'Техника', 'На время', 'На выносливость', 'Спринт', 'Заминка'];
const presetButtons = (values, action, label) => `<div class="technique-presets" role="group" aria-label="${esc(label)}">${values.map(value => `<button type="button" data-edit="${action}" data-value="${esc(value)}">${esc(value)}</button>`).join('')}</div>`;
const field = (name, label, value = '', attrs = '') => `<label class="field"><span>${label}</span><input name="${name}" value="${esc(value)}" ${attrs}></label>`;
const timeField = (name, label, value) => field(name, label, valueTime(value), 'inputmode="decimal" placeholder="мин:сек или секунды" maxlength="14"');
const time = (card, name) => parseTime(card.querySelector(`[name="${name}"]`).value);
const val = (card, name) => card.querySelector(`[name="${name}"]`).value;
const num = (card, name) => {
  const input = card.querySelector(`[name="${name}"]`);
  return input.validity.badInput ? NaN : input.value === '' ? null : Number(input.value);
};
const newExercise = () => ({ id: id(), distance: null, repeats: 1, style: 'freestyle', technique: '', description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'best', results: [] });
export const newBlock = (number = 1) => ({ id: id(), title: `Блок ${number}`, rounds: 1, restBetweenCs: null, restAfterCs: null, exercises: [newExercise()] });
const hasValue = value => value !== null && value !== undefined && String(value).trim() !== '';
// Inspect raw input, including invalid times, before any validation or removal.
export function exerciseNeedsDeleteConfirmation(fields, draft, persisted = false) {
  return persisted || Boolean(fields.badInput) || fields.favorite === true || hasValue(fields.favoriteName) ||
    [fields.distance, fields.technique, fields.description, fields.plannedTimeCs, fields.restAfterCs, fields.legacy?.durationCs].some(hasValue) ||
    (hasValue(fields.style) && fields.style !== 'freestyle') ||
    (hasValue(fields.repeats) && Number(fields.repeats) !== 1) ||
    draft.mode === 'each' || draft.entries.some(entry => hasValue(entry.value));
}
export function blockNeedsDeleteConfirmation(fields, automaticTitle, hasFilledExercise, persisted = false) {
  return persisted || hasFilledExercise || Boolean(fields.badInput) || fields.favorite === true || hasValue(fields.favoriteName) ||
    (hasValue(fields.title) && fields.title.trim() !== automaticTitle) ||
    (hasValue(fields.rounds) && Number(fields.rounds) !== 1) ||
    [fields.restBetweenCs, fields.restAfterCs].some(hasValue);
}
const circleLabel = n => `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'проход' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'прохода' : 'проходов'}`;
const dragHandle = type => `<button type="button" class="editor-drag-handle" data-drag="${type}" aria-label="Перетащить ${type === 'block' ? 'блок' : 'упражнение'}" title="Перетащить ${type === 'block' ? 'блок' : 'упражнение'}">⋮⋮</button>`;
const favoriteButton = (item, type) => `<button type="button" class="favorite-toggle" data-edit="${type}-favorite" aria-pressed="${item.favorite === true}" aria-label="${item.favorite === true ? 'Убрать из избранного' : 'Добавить в избранное'}" title="${item.favorite === true ? 'Убрать из избранного' : 'Добавить в избранное'}">${item.favorite === true ? '★' : '☆'}</button>`;
const tools = type => `<div class="compact-tools"><button type="button" class="text-link exercise-duplicate-button" data-edit="${type}-duplicate" aria-label="Дублировать ${type === 'block' ? 'блок' : 'упражнение'}">Дублировать</button><button type="button" class="icon-button" data-edit="${type}-up" aria-label="${type === 'block' ? 'Блок' : 'Упражнение'} выше">↑</button><button type="button" class="icon-button" data-edit="${type}-down" aria-label="${type === 'block' ? 'Блок' : 'Упражнение'} ниже">↓</button><button type="button" class="icon-button" data-edit="${type}-remove" aria-label="Удалить ${type === 'block' ? 'блок' : 'упражнение'}">×</button></div>`;
function exerciseHTML(e, rounds) {
  return `<details class="exercise-editor compact-exercise" data-id="${esc(e.id)}" data-repeats="${e.repeats ?? 1}" ${e.distance === null ? 'open' : ''}><summary>${dragHandle('exercise')}<span class="exercise-caption"></span><span class="exercise-description-caption"></span><span class="exercise-result-caption"></span>${favoriteButton(e, 'exercise')}</summary><div class="editor-body">
    <div class="exercise-main-fields">${field('exercise-distance', 'Дистанция, м', e.distance ?? '', 'type="number" min="1" max="100000" step="1" inputmode="numeric"')}
    <label class="field exercise-style-field"><span>Стиль</span><select name="exercise-style">${Object.entries(STYLES).map(([k,v]) => `<option value="${k}" ${e.style === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    ${field('exercise-repeats', 'Повторы', e.repeats ?? 1, 'type="number" min="1" step="1" inputmode="numeric"')}</div>
    <details class="editor-options"><summary>Техника и плановые параметры</summary><div class="form-grid">
    <div class="technique-field">${field('exercise-technique', 'Техника', e.technique, 'maxlength="200" placeholder="Ногами, с доской…"')}${presetButtons(TECHNIQUE_PRESETS, 'set-technique', 'Быстрый выбор техники')}</div>
    ${field('exercise-description', 'Название или описание', e.description, 'maxlength="500"')}
    ${timeField('exercise-planned', 'Плановое время', e.plannedTimeCs)}${timeField('exercise-rest', 'Отдых после упражнения', e.restAfterCs)}</div>
    ${e.legacy?.durationCs ? `<p class="exercise-hint">Продолжительность старого задания: ${formatCentiseconds(e.legacy.durationCs)}.</p>` : ''}</details>
    ${resultsEditorHTML(e, rounds)}${tools('exercise')}</div></details>`;
}
function blockHTML(b, index) {
  return `<details class="block-editor compact-block" data-id="${esc(b.id)}" data-rounds="${b.rounds}" data-default-title="Блок ${index + 1}" open><summary>${dragHandle('block')}<span class="block-caption"></span>${favoriteButton(b, 'block')}</summary><div class="editor-body">
    <div class="block-main-fields">${field('block-rounds', 'Проходы блока', b.rounds, 'type="number" min="1" step="1" inputmode="numeric"')}
    <div class="between-rest" ${b.rounds > 1 ? '' : 'hidden'}>${timeField('block-between', 'Отдых между проходами', b.restBetweenCs)}</div></div>
    <div class="block-exercises">${b.exercises.map(e => exerciseHTML(e, b.rounds)).join('')}</div>
    <div class="favorite-editor-actions"><button type="button" class="text-link add-element" data-edit="add-exercise">+ Добавить упражнение</button><button type="button" class="text-link add-element" data-edit="library-exercise">Из библиотеки</button></div>
    <details class="editor-options"><summary>Настройки блока</summary><div class="form-grid"><div class="technique-field">${field('block-title', 'Название · необязательно', b.title || `Блок ${index + 1}`, 'maxlength="200"')}${presetButtons(BLOCK_TITLE_PRESETS, 'set-block-title', 'Быстрый выбор названия блока')}</div>${timeField('block-after', 'Отдых после блока', b.restAfterCs)}</div><p class="exercise-hint">В конце круга отдых упражнения заменяется паузой между кругами, в конце блока — паузой после блока.</p></details>
    ${tools('block')}</div></details>`;
}
export function editorHTML(w, { editing = false, draft } = {}) {
  return `<form id="workout-form" novalidate><div class="form-grid">
    ${field('date', 'Дата', w.date, 'type="date" min="1900-01-01"')}${field('title', 'Название тренировки', w.title, 'maxlength="200"')}
    </div>
    <div id="block-editors">${(draft?.blocks ?? w.blocks).map(blockHTML).join('')}</div>
    <p id="program-move-status" class="sr-only" role="status"></p>
    <div class="favorite-editor-actions"><button type="button" class="button secondary add-element" id="add-block">+ Добавить блок</button><button type="button" class="text-link add-element" data-edit="library-block">Из библиотеки</button></div>
    <div class="training-totals"><div id="manual-distance-field">${field('distance', 'Дистанция без блоков, м · необязательно', w.distance ?? '', 'type="number" min="1" max="100000" step="1"')}</div><p id="calculated-distance" class="calculated-total"></p></div>
    <details class="editor-options workout-extra"><summary>Продолжительность и комментарий</summary>
    ${timeField('duration', 'Общая фактическая продолжительность', w.durationCs)}
    ${w.legacy?.manualDurationCs && w.legacy.manualDurationCs !== w.durationCs ? `<p class="exercise-hint">Старое ручное значение: ${formatCentiseconds(w.legacy.manualDurationCs)}.</p>` : ''}
    ${w.style ? `<p class="exercise-hint">Стиль исходной записи: ${STYLES[w.style]}</p>` : ''}
    <label class="field comment-field"><span>Комментарий и самочувствие</span><textarea name="comment" rows="2" maxlength="2000">${esc(w.comment)}</textarea></label></details>
    <div id="form-error" class="form-error" role="alert" tabindex="-1" hidden></div>${discardHTML()}
    <div class="modal-actions editor-save-actions"><button type="button" class="button secondary" data-action="close-modal">Отмена</button>
    <button type="submit" class="button primary">${editing ? 'Сохранить изменения' : 'Сохранить'}</button>
    </div></form>`;
}
export function mountEditor(w, { today, onSave, onDiscard, persisted = false, getWorkouts = () => [], draft, onChange, onFailure }) {
  const form = document.querySelector('#workout-form');
  const list = form.querySelector('#block-editors');
  const resultEditors = new Map();
  const initial = draft?.blocks ?? w.blocks;
  const favoriteDrafts = new Map(initial.flatMap(b => [b, ...b.exercises]).map(item => [item.id, favoriteFields(item)]));
  let closeFavoriteDialog = null;
  const legacy = new Map(initial.flatMap(b => b.exercises.filter(e => e.legacy).map(e => [e.id, e.legacy])));
  const savedBlocks = new Set(persisted ? w.blocks.map(b => b.id) : []);
  const savedExercises = new Set(persisted ? w.blocks.flatMap(b => b.exercises.map(e => e.id)) : []);
  const blocks = () => [...list.children];
  const exercises = b => [...b.querySelector('.block-exercises').children];
  const exerciseHasContent = card => exerciseNeedsDeleteConfirmation({
    ...favoriteDrafts.get(card.dataset.id),
    distance: val(card, 'exercise-distance'), repeats: val(card, 'exercise-repeats'), style: val(card, 'exercise-style'),
    technique: val(card, 'exercise-technique'), description: val(card, 'exercise-description'),
    plannedTimeCs: val(card, 'exercise-planned'), restAfterCs: val(card, 'exercise-rest'),
    badInput: ['exercise-distance', 'exercise-repeats'].some(name => card.querySelector(`[name="${name}"]`).validity.badInput),
    legacy: legacy.get(card.dataset.id),
  }, resultEditors.get(card.dataset.id).getDraft(), savedExercises.has(card.dataset.id));
  const caption = e => `${val(e, 'exercise-distance') || '—'} м${num(e, 'exercise-repeats') > 1 ? ' × ' + val(e, 'exercise-repeats') : ''} · ${STYLES[val(e, 'exercise-style')]}${val(e, 'exercise-technique') ? ' · ' + val(e, 'exercise-technique') : ''}`;
  let ready = false;
  const update = () => {
    if (ready) onChange?.();
    let distance = 0;
    for (const [bi, b] of blocks().entries()) {
      const items = exercises(b);
      const rounds = Number(b.dataset.rounds);
      const metres = items.reduce((sum, e) => sum + (num(e, 'exercise-distance') || 0) * (num(e, 'exercise-repeats') || 0), 0) * rounds;
      distance += metres;
      b.querySelector('.block-caption').textContent = `${val(b, 'block-title').trim() || `Блок ${bi + 1}`} · ${circleLabel(rounds)} · ${metres} м`;
      b.querySelector('.between-rest').hidden = rounds <= 1;
      b.querySelector('[data-edit="block-up"]').disabled = bi === 0;
      b.querySelector('[data-edit="block-down"]').disabled = bi === blocks().length - 1;
      items.forEach((e, ei) => {
        e.querySelector('.exercise-caption').textContent = caption(e);
        e.querySelector('.exercise-description-caption').textContent = val(e, 'exercise-description');
        e.querySelector('.exercise-description-caption').hidden = !val(e, 'exercise-description');
        e.querySelector('.exercise-result-caption').textContent = resultEditors.get(e.dataset.id)?.overview().label || 'Нет результатов';
        e.querySelector('[data-edit="exercise-up"]').disabled = ei === 0;
        e.querySelector('[data-edit="exercise-down"]').disabled = ei === items.length - 1;
      });
    }
    form.querySelector('#manual-distance-field').hidden = blocks().length > 0;
    form.querySelector('#calculated-distance').textContent = blocks().length ? `Всего: ${distance} м` : '';
  };
  const mountExercise = (card, exercise, rounds, state) => resultEditors.set(exercise.id, mountResultsEditor(card.querySelector('.inline-results'), exercise, rounds, update, state));
  const structureError = message => {
    const error = form.querySelector('#form-error');
    error.textContent = message; error.hidden = false; error.focus();
  };
  const syncRounds = b => {
    const next = num(b, 'block-rounds');
    const previous = Number(b.dataset.rounds);
    if (!Number.isSafeInteger(next) || next < 1 || next === previous) return true;
    if (exercises(b).some(e => !Number.isSafeInteger(next * Number(e.dataset.repeats)))) {
      b.querySelector('[name="block-rounds"]').value = previous;
      structureError('Слишком большое общее количество выполнений. Количество проходов не изменено.'); return false;
    }
    const affected = exercises(b).some(e => resultEditors.get(e.dataset.id).hasBeyond(next));
    if (affected) {
      b.querySelector('[name="block-rounds"]').value = previous;
      structureError('В этих проходах есть записанные времена. Уменьшить количество проходов нельзя: результаты сохранены.');
      return false;
    }
    for (const e of exercises(b)) resultEditors.get(e.dataset.id).setRounds(next);
    b.dataset.rounds = String(next); update(); return true;
  };
  const syncRepeats = card => {
    const next = num(card, 'exercise-repeats');
    const previous = Number(card.dataset.repeats);
    if (!Number.isSafeInteger(next) || next < 1 || next === previous) return true;
    const controller = resultEditors.get(card.dataset.id);
    if (!Number.isSafeInteger(next * Number(card.closest('.block-editor').dataset.rounds))) {
      card.querySelector('[name="exercise-repeats"]').value = previous;
      structureError('Слишком большое общее количество выполнений. Количество повторов не изменено.'); update(); return false;
    }
    if (controller.hasBeyond(Number(card.closest('.block-editor').dataset.rounds), next)) {
      card.querySelector('[name="exercise-repeats"]').value = previous;
      structureError('В этих повторах есть записанные времена. Уменьшить количество повторов нельзя: результаты сохранены.');
      update(); return false;
    }
    controller.setRepeats(next); card.dataset.repeats = String(next); update(); return true;
  };
  const reveal = card => { card.open = true; card.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); card.querySelector('input')?.focus({ preventScroll: true }); };
  // Keep raw input separate from the applied counts used to address result slots.
  const fields = (card, names) => Object.fromEntries(names.map(name => [name, val(card, name)]));
  const getState = () => ({
    fields: fields(form, ['date', 'title', 'distance', 'duration', 'comment']),
    expanded: [...form.querySelectorAll('details')].map(item => item.open),
    blocks: blocks().map(b => ({
      id: b.dataset.id, rounds: Number(b.dataset.rounds), ...favoriteDrafts.get(b.dataset.id),
      fields: fields(b, ['block-title', 'block-rounds', 'block-between', 'block-after']),
      exercises: exercises(b).map(e => {
        const id = e.dataset.id;
        const resultState = resultEditors.get(id).getState();
        return {
          id, repeats: Number(e.dataset.repeats), ...favoriteDrafts.get(id), legacy: legacy.get(id),
          fields: fields(e, ['exercise-distance', 'exercise-repeats', 'exercise-style', 'exercise-technique',
            'exercise-description', 'exercise-planned', 'exercise-rest']),
          resultState, resultMode: resultState.draft.mode,
        };
      }),
    })),
  });
  const restoreFields = (card, values) => {
    for (const input of card.querySelectorAll('input,select,textarea')) {
      if (Object.hasOwn(values, input.name)) input.value = values[input.name];
    }
  };
  if (draft) restoreFields(form, draft.fields);
  blocks().forEach((b, i) => {
    const block = initial[i];
    if (draft) restoreFields(b, block.fields);
    exercises(b).forEach((e, j) => {
      const exercise = block.exercises[j];
      if (draft) restoreFields(e, exercise.fields);
      mountExercise(e, exercise, block.rounds, draft ? exercise.resultState : undefined);
    });
  });
  if (draft) form.querySelectorAll('details').forEach((item, i) => { item.open = draft.expanded[i]; });
  const dragController = mountEditorDrag(list, destination => {
    try {
      if (blocks().some(b => !syncRounds(b) || exercises(b).some(e => !syncRepeats(e)))) return;
      const current = blocks().map(b => ({ id: b.dataset.id, rounds: num(b, 'block-rounds'),
        exercises: exercises(b).map(e => ({ id: e.dataset.id, repeats: num(e, 'exercise-repeats') })) }));
      const next = moveProgramItem(current, destination, e => resultEditors.get(e.id).getDraft());
      const nodes = blocks();
      if (destination.kind === 'block') {
        const card = nodes.find(b => b.dataset.id === destination.id);
        const index = next.findIndex(b => b.id === destination.id);
        list.insertBefore(card, nodes.find(b => b.dataset.id === next[index + 1]?.id) ?? null);
      } else {
        const card = nodes.flatMap(exercises).find(e => e.dataset.id === destination.id);
        const target = nodes.find(b => b.dataset.id === destination.targetBlockId);
        const order = next.find(b => b.id === destination.targetBlockId).exercises;
        const index = order.findIndex(e => e.id === destination.id);
        const before = exercises(target).find(e => e.dataset.id === order[index + 1]?.id) ?? null;
        resultEditors.get(destination.id).setRounds(Number(target.dataset.rounds));
        target.querySelector('.block-exercises').insertBefore(card, before);
        target.open = true;
      }
      update(); form.querySelector('#form-error').hidden = true;
      form.querySelector('#program-move-status').textContent = destination.kind === 'block' ? 'Порядок блоков изменён.' : 'Упражнение перемещено.';
    } catch (reason) { structureError(reason.message); }
  });
  form.querySelector('#add-block').addEventListener('click', () => {
    const block = newBlock(blocks().length + 1);
    list.insertAdjacentHTML('beforeend', blockHTML(block, blocks().length));
    const card = list.lastElementChild;
    mountExercise(exercises(card)[0], block.exercises[0], block.rounds);
    update(); reveal(card); reveal(exercises(card)[0]);
  });
  form.addEventListener('click', event => {
    const button = event.target.closest('[data-edit]');
    if (!button) return;
    const action = button.dataset.edit;
    const b = button.closest('.block-editor');
    if (action === 'block-favorite' || action === 'exercise-favorite') {
      event.preventDefault(); event.stopPropagation();
      const kind = action === 'block-favorite' ? 'block' : 'exercise';
      const card = kind === 'block' ? b : button.closest('.exercise-editor');
      const current = favoriteDrafts.get(card.dataset.id) || {};
      const setFavorite = name => {
        favoriteDrafts.set(card.dataset.id, favoriteFields(withFavorite(current, name)));
        onChange?.();
        const selected = name !== null;
        button.textContent = selected ? '★' : '☆';
        button.setAttribute('aria-pressed', String(selected));
        button.title = selected ? 'Убрать из избранного' : 'Добавить в избранное';
        button.setAttribute('aria-label', button.title);
      };
      if (current.favorite === true) setFavorite(null);
      else {
        const item = kind === 'block' ? { title: val(b, 'block-title') || b.dataset.defaultTitle }
          : { distance: num(card, 'exercise-distance'), repeats: num(card, 'exercise-repeats') || 1, style: val(card, 'exercise-style'), technique: val(card, 'exercise-technique') };
        closeFavoriteDialog = openFavoriteName(favoriteDefaultName(kind, item), setFavorite);
      }
    } else if (action === 'library-block' || action === 'library-exercise') {
      const kind = action === 'library-block' ? 'block' : 'exercise';
      closeFavoriteDialog = openFavoriteLibrary({ getWorkouts, kind, onChoose: entry => {
        if (kind === 'block') {
          const block = copyBlock(entry.item);
          list.insertAdjacentHTML('beforeend', blockHTML(block, blocks().length));
          const card = list.lastElementChild;
          exercises(card).forEach((e, index) => mountExercise(e, block.exercises[index], block.rounds));
          card.classList.add('block-duplicate'); update(); reveal(card);
        } else {
          if (!b.isConnected) throw new Error('Блок уже удалён.');
          if (!syncRounds(b)) throw new Error('Проверьте количество проходов блока.');
          const exercise = copyExercise(entry.item);
          const items = b.querySelector('.block-exercises');
          items.insertAdjacentHTML('beforeend', exerciseHTML(exercise, Number(b.dataset.rounds)));
          mountExercise(items.lastElementChild, exercise, Number(b.dataset.rounds));
          items.lastElementChild.classList.add('exercise-duplicate'); update(); reveal(items.lastElementChild);
        }
      } });
    } else if (action === 'set-technique' || action === 'set-block-title') {
      const input = action === 'set-block-title' ? b.querySelector('[name="block-title"]')
        : button.closest('.exercise-editor').querySelector('[name="exercise-technique"]');
      input.value = button.dataset.value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus({ preventScroll: true });
      input.setSelectionRange(input.value.length, input.value.length);
    } else if (action === 'block-duplicate') {
      if (!syncRounds(b) || exercises(b).some(e => !syncRepeats(e))) return;
      const originals = exercises(b);
      const block = copyBlock({ title: val(b, 'block-title'), rounds: Number(b.dataset.rounds),
        restBetweenCs: null, restAfterCs: null, exercises: originals.map(e => ({
          distance: num(e, 'exercise-distance'), repeats: Number(e.dataset.repeats), style: val(e, 'exercise-style'),
          technique: val(e, 'exercise-technique'), description: val(e, 'exercise-description'),
          plannedTimeCs: null, restAfterCs: null, resultMode: resultEditors.get(e.dataset.id).getDraft().mode,
        })) });
      b.insertAdjacentHTML('afterend', blockHTML(block, blocks().indexOf(b) + 1));
      const card = b.nextElementSibling;
      for (const name of ['block-title', 'block-rounds', 'block-between', 'block-after']) card.querySelector(`[name="${name}"]`).value = val(b, name);
      exercises(card).forEach((e, index) => {
        for (const name of ['exercise-repeats', 'exercise-planned', 'exercise-rest']) e.querySelector(`[name="${name}"]`).value = val(originals[index], name);
        mountExercise(e, block.exercises[index], block.rounds);
      });
      card.classList.add('block-duplicate'); update(); reveal(card);
    } else if (action === 'exercise-duplicate') {
      const source = button.closest('.exercise-editor');
      if (!syncRepeats(source)) return;
      const exercise = copyExercise({
        distance: num(source, 'exercise-distance'), repeats: num(source, 'exercise-repeats'), style: val(source, 'exercise-style'),
        technique: val(source, 'exercise-technique'), description: val(source, 'exercise-description'),
        plannedTimeCs: null, restAfterCs: null,
        resultMode: resultEditors.get(source.dataset.id).getDraft().mode,
      });
      const rounds = Number(b.dataset.rounds);
      source.insertAdjacentHTML('afterend', exerciseHTML(exercise, rounds));
      const card = source.nextElementSibling;
      // Retain unfinished plan input verbatim; validation still happens on save.
      for (const name of ['exercise-planned', 'exercise-rest']) {
        card.querySelector(`[name="${name}"]`).value = val(source, name);
      }
      mountExercise(card, exercise, rounds);
      card.classList.add('exercise-duplicate');
      update(); reveal(card);
    } else if (action === 'add-exercise') {
      const items = b.querySelector('.block-exercises');
      for (const e of items.children) if (num(e, 'exercise-distance') > 0) e.open = false;
      const exercise = newExercise();
      items.insertAdjacentHTML('beforeend', exerciseHTML(exercise, Number(b.dataset.rounds)));
      mountExercise(items.lastElementChild, exercise, Number(b.dataset.rounds));
      update(); reveal(items.lastElementChild);
    } else {
      const card = action.startsWith('block-') ? b : button.closest('.exercise-editor');
      const parent = card.parentElement;
      if (action.endsWith('-remove')) {
        const needsConfirmation = card === b ? blockNeedsDeleteConfirmation({
          ...favoriteDrafts.get(b.dataset.id),
          title: val(b, 'block-title'), rounds: val(b, 'block-rounds'),
          restBetweenCs: val(b, 'block-between'), restAfterCs: val(b, 'block-after'),
          badInput: b.querySelector('[name="block-rounds"]').validity.badInput,
        }, b.dataset.defaultTitle, exercises(b).some(exerciseHasContent), savedBlocks.has(b.dataset.id)) : exerciseHasContent(card);
        if (needsConfirmation && !window.confirm('Удалить элемент программы вместе с его результатами?')) return;
        for (const e of card === b ? exercises(b) : [card]) resultEditors.delete(e.dataset.id);
        card.remove();
      } else if (action.endsWith('-up') && card.previousElementSibling) parent.insertBefore(card, card.previousElementSibling);
      else if (action.endsWith('-down') && card.nextElementSibling) parent.insertBefore(card.nextElementSibling, card);
      update();
    }
  });
  form.addEventListener('change', event => {
    if (event.target.name === 'block-rounds') syncRounds(event.target.closest('.block-editor'));
    if (event.target.name === 'exercise-repeats') syncRepeats(event.target.closest('.exercise-editor'));
  });
  form.addEventListener('input', event => {
    if (!event.target.closest('.inline-results')) update();
  });
  update();
  ready = true;
  const protection = protectEditor(form, () => JSON.stringify({
    fields: [...form.querySelectorAll('input,select,textarea')].filter(input => !input.closest('.inline-results')).map(input => [input.name, input.value]),
    program: blocks().map(b => [b.dataset.id, exercises(b).map(e => [e.dataset.id, resultEditors.get(e.dataset.id).getDraft()])]),
    favorites: blocks().flatMap(b => [b, ...exercises(b)]).map(card => [card.dataset.id, favoriteDrafts.get(card.dataset.id) || {}]),
  }), onDiscard);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const error = form.querySelector('#form-error');
    try {
      if (blocks().some(b => !syncRounds(b) || exercises(b).some(e => !syncRepeats(e)))) return;
      const program = blocks().map((b, i) => ({ id: b.dataset.id, title: val(b, 'block-title').trim() || `Блок ${i + 1}`, rounds: num(b, 'block-rounds'),
        ...favoriteDrafts.get(b.dataset.id),
        restBetweenCs: time(b, 'block-between'), restAfterCs: time(b, 'block-after'),
        exercises: exercises(b).map(e => ({ id: e.dataset.id, distance: num(e, 'exercise-distance'), repeats: num(e, 'exercise-repeats'), style: val(e, 'exercise-style'),
          ...favoriteDrafts.get(e.dataset.id),
          technique: val(e, 'exercise-technique'), description: val(e, 'exercise-description'), plannedTimeCs: time(e, 'exercise-planned'), restAfterCs: time(e, 'exercise-rest'),
          ...resultEditors.get(e.dataset.id).read(), ...(legacy.has(e.dataset.id) ? { legacy: legacy.get(e.dataset.id) } : {}),
        })),
      }));
      const candidate = validateWorkout({ ...w, date: val(form, 'date'), title: val(form, 'title'),
        blocks: program, distance: blocks().length ? w.distance : num(form, 'distance'), durationCs: time(form, 'duration'), comment: val(form, 'comment') }, today());
      await onSave(candidate);
    } catch (reason) { onFailure?.(); error.textContent = reason.message; error.hidden = false; error.focus(); }
  });
  return { ...protection, getState, dispose() { closeFavoriteDialog?.(); dragController.dispose(); protection.dispose(); } };
}
