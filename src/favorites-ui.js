import { blockDistance } from './domain.js';
import { favoriteDefaultName, favoriteLibrary } from './favorites.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function favoriteDialog(title, body, onClose = () => {}) {
  const previousFocus = document.activeElement;
  const dialog = document.createElement('dialog');
  const titleId = `favorite-title-${crypto.randomUUID()}`;
  dialog.className = 'modal favorite-dialog';
  dialog.setAttribute('aria-labelledby', titleId);
  dialog.innerHTML = `<div class="modal-heading"><h2 id="${titleId}">${esc(title)}</h2><button type="button" class="icon-button" data-favorite-close aria-label="Закрыть окно">×</button></div>${body}`;
  const close = () => {
    if (!dialog.isConnected || dialog.inert) return;
    onClose(); dialog.close(); dialog.remove();
    if (!document.querySelector('dialog[open]')) document.body.classList.remove('modal-open');
    if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
  };
  dialog.addEventListener('cancel', event => { event.preventDefault(); event.stopPropagation(); close(); });
  dialog.addEventListener('click', event => {
    event.stopPropagation();
    if (event.target.closest('[data-favorite-close]')) close();
  });
  document.body.append(dialog); document.body.classList.add('modal-open'); dialog.showModal();
  return { dialog, close };
}

export function openFavoriteName(value, onConfirm) {
  const { dialog, close } = favoriteDialog('Название в библиотеке', `<form class="favorite-name-form" novalidate>
    <label class="field"><span>Название</span><input name="favorite-name" maxlength="200" value="${esc(value.slice(0, 200))}" required></label>
    <p class="form-error" role="alert" hidden></p><div class="modal-actions"><button type="button" class="button secondary" data-favorite-close>Отмена</button><button type="submit" class="button primary">Сохранить название</button></div></form>`);
  dialog.querySelector('form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const name = dialog.querySelector('input').value.trim();
      if (!name || name.length > 200) throw new Error('Введите название длиной от 1 до 200 символов.');
      await onConfirm(name); close();
    } catch (reason) { const error = dialog.querySelector('.form-error'); error.textContent = reason.message; error.hidden = false; }
  });
  dialog.querySelector('input').focus(); dialog.querySelector('input').select();
  return close;
}

export function favoriteRows(entries, picking = false, searching = false) {
  if (!entries.length) return `<p class="records-empty">${searching ? 'По этому названию ничего не найдено.' : 'Библиотека пока пуста. Отметьте блок или упражнение звёздочкой в редакторе и сохраните тренировку.'}</p>`;
  return entries.map(entry => `<article class="favorite-library-row" data-favorite-key="${esc(entry.key)}">
    <div class="favorite-library-content"><h3>${esc(entry.name)}</h3>
    <p class="favorite-library-meta">${entry.kind === 'block' ? `${entry.item.rounds} × блок · ${blockDistance(entry.item)} м` : esc(favoriteDefaultName('exercise', entry.item))}</p>
    ${entry.kind === 'block' ? `<ul>${entry.item.exercises.map(e => `<li>${esc(favoriteDefaultName('exercise', e))}${e.description ? `<small>${esc(e.description)}</small>` : ''}</li>`).join('')}</ul>` : ''}
    <small class="muted">Тренировка ${esc(entry.date.split('-').reverse().join('.'))}</small></div>
    <div class="favorite-library-actions">${picking ? '<button type="button" class="button primary small" data-library-action="choose">Добавить</button>'
      : '<button type="button" class="text-link" data-library-action="rename">Переименовать</button><button type="button" class="text-link" data-library-action="remove">Убрать из библиотеки</button>'}</div></article>`).join('');
}

export function openFavoriteLibrary({ getWorkouts, kind: fixedKind = null, onChoose = null, onChange = null }) {
  let kind = fixedKind || 'block';
  let closeName = null;
  let dispose = () => {};
  const { dialog, close } = favoriteDialog(fixedKind ? (kind === 'block' ? 'Блоки из библиотеки' : 'Упражнения из библиотеки') : 'Библиотека', `
    ${fixedKind ? '' : '<div class="segmented favorite-library-tabs" role="group" aria-label="Раздел библиотеки"><button type="button" data-library-kind="block" class="selected" aria-pressed="true">Блоки</button><button type="button" data-library-kind="exercise" aria-pressed="false">Упражнения</button></div>'}
    <label class="search-box favorite-library-search"><input type="search" placeholder="Найти по названию" aria-label="Поиск в библиотеке" maxlength="200"></label>
    <p class="form-error" role="alert" hidden></p><div class="favorite-library-results"></div>`, () => { closeName?.(); dispose(); });
  dialog.classList.add('favorite-library-dialog');
  const input = dialog.querySelector('input');
  const results = dialog.querySelector('.favorite-library-results');
  const render = () => {
    results.innerHTML = favoriteRows(favoriteLibrary(getWorkouts(), kind, input.value), Boolean(onChoose), Boolean(input.value.trim()));
    dialog.querySelectorAll('[data-library-kind]').forEach(button => {
      const selected = button.dataset.libraryKind === kind;
      button.classList.toggle('selected', selected); button.setAttribute('aria-pressed', String(selected));
    });
  };
  input.addEventListener('input', render);
  dialog.addEventListener('click', async event => {
    const tab = event.target.closest('[data-library-kind]');
    if (tab) { kind = tab.dataset.libraryKind; render(); return; }
    const button = event.target.closest('[data-library-action]');
    if (!button) return;
    const error = dialog.querySelector('.form-error'); error.hidden = true;
    try {
      const key = button.closest('[data-favorite-key]').dataset.favoriteKey;
      const workouts = getWorkouts();
      const entry = favoriteLibrary(workouts, kind).find(item => item.key === key);
      if (!entry) { render(); throw new Error('Элемент уже удалён из библиотеки.'); }
      if (button.dataset.libraryAction === 'choose') { onChoose(entry); close(); return; }
      const original = workouts.find(workout => workout.id === entry.workoutId);
      const change = async name => { await onChange(entry, name, original); render(); };
      if (button.dataset.libraryAction === 'remove') await change(null);
      else closeName = openFavoriteName(entry.name, change);
    } catch (reason) { error.textContent = reason.message; error.hidden = false; }
  });
  window.addEventListener('nyrok:diary-updated', render);
  dispose = () => window.removeEventListener('nyrok:diary-updated', render);
  render(); input.focus();
  return close;
}
