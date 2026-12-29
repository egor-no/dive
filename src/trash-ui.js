import { totalDistance } from './domain.js';
import { TRASH_DAYS } from './workout-trash.js';
import { dateLabel, distanceLabel, esc, icon, plural, showError } from './ui.js';

export function createTrashUI({ store, diary, persist, modalRoot, openModal, closeModal, render, toast, trackWrite }) {
  function confirmDelete(w) {
    const id = w.id;
    openModal('Удалить тренировку?', `<p class="modal-subtitle">${dateLabel(w.date)} · ${distanceLabel(totalDistance(w))}. Эта запись исчезнет из дневника и статистики.${diary.demo ? '' : ` В течение ${TRASH_DAYS} дней её можно восстановить из корзины в разделе «Ваши данные».`}</p><div id="delete-error" class="form-error" role="alert" hidden></div><div class="modal-actions"><button class="button secondary" data-action="detail" data-id="${esc(id)}">Оставить</button><button class="button danger" id="confirm-delete">${icon('trash')}Удалить запись</button></div>`);
    document.querySelector('#confirm-delete').addEventListener('click', async () => {
      try { await persist({ before: w }); closeModal(); render(); toast('Тренировка удалена'); }
      catch (error) { showError(document.querySelector('#delete-error'), error); }
    });
  }

  async function showTrash() {
    if (diary.demo) return;
    openModal('Корзина', `<p class="modal-subtitle">Тренировку можно восстановить в течение ${TRASH_DAYS} дней после удаления.</p>
      <div id="trash-list" aria-live="polite">Загрузка…</div>
      <p id="trash-error" class="form-error" role="alert" hidden></p>
      <div class="modal-actions between"><button class="button secondary" data-action="settings">Назад</button>
        <button class="button danger-quiet" id="clear-trash" disabled>Очистить корзину</button></div>`);
    const list = modalRoot.querySelector('#trash-list');
    const clear = modalRoot.querySelector('#clear-trash');
    const error = modalRoot.querySelector('#trash-error');
    try {
      const entries = await store.listTrash();
      if (!list.isConnected) return;
      list.innerHTML = entries.map(({ workout, deletedAt, trashId }) => `<div class="settings-item trash-item">
        <div><h3>${esc(workout.title || 'Тренировка')}</h3>
        <p>${dateLabel(workout.date, { day: 'numeric', month: 'long', year: 'numeric' })} · ${distanceLabel(totalDistance(workout))}<br>
        Удалена ${esc(new Date(deletedAt).toLocaleString('ru-RU'))}</p></div>
        <div class="trash-actions"><button class="button secondary small" data-restore="${esc(trashId)}">Восстановить</button>
        <button class="button danger-quiet small" data-purge="${esc(trashId)}">Удалить навсегда</button></div></div>`).join('')
        || '<p class="modal-subtitle">Корзина пуста.</p>';
      clear.disabled = !entries.length;
      clear.addEventListener('click', () => confirmPurge(entries));
      list.addEventListener('click', async event => {
        const button = event.target.closest('[data-restore], [data-purge]');
        if (!button || button.disabled) return;
        if (button.dataset.purge) return confirmPurge(entries, button.dataset.purge);
        try {
          await persist({ trashId: button.dataset.restore });
          render();
          await showTrash();
          toast('Тренировка восстановлена');
        } catch (reason) { showError(error, reason); }
      });
    } catch (reason) { list.textContent = reason.message; }
  }

  function confirmPurge(entries, trashId) {
    const workout = entries.find(entry => entry.trashId === trashId)?.workout;
    if (trashId && !workout) return;
    const title = workout ? 'Удалить тренировку навсегда?' : 'Очистить корзину?';
    const label = workout ? `${workout.title || 'Тренировка'} · ${dateLabel(workout.date)}` :
      `${entries.length} ${plural(entries.length, 'тренировка', 'тренировки', 'тренировок')}`;
    openModal(title, `<p class="modal-subtitle">${esc(label)}. Восстановить ${workout ? 'запись' : 'эти записи'} из корзины больше не получится.</p>
      <p id="purge-error" class="form-error" role="alert" hidden></p>
      <div class="modal-actions"><button class="button secondary" data-action="trash">Отмена</button>
        <button class="button danger" id="confirm-purge">${workout ? 'Удалить навсегда' : 'Очистить корзину'}</button></div>`);
    const confirm = modalRoot.querySelector('#confirm-purge');
    const error = modalRoot.querySelector('#purge-error');
    confirm.addEventListener('click', async () => {
      confirm.disabled = true;
      try {
        if (trashId) await trackWrite(store.purgeWorkout(trashId));
        else await trackWrite(store.clearTrash(entries.map(entry => entry.trashId)));
        if (confirm.isConnected) await showTrash();
      } catch (reason) { showError(error, reason); }
    });
  }

  return { confirmDelete, showTrash };
}
