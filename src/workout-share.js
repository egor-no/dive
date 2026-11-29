import { workoutCardData, renderWorkoutCard, workoutCardPNG, loadWorkoutCardLogo } from './workout-card.js';
import { STORAGE_KEY } from './storage.js';

export const workoutShareHTML = () => `<div class="month-share-content workout-share-content">
  <div class="month-card-preview" aria-busy="true"><canvas id="workout-card-canvas" role="img" aria-label="Карточка тренировки"></canvas></div>
</div><div class="month-share-footer">
  <p class="month-share-error" role="alert" hidden></p>
  <p>PNG · 1080 × 1350<br>Сохраняется на ваше устройство</p>
  <button type="button" class="button primary" id="download-workout" disabled>Скачать PNG</button>
  <p class="sr-only" role="status" id="workout-card-announcement"></p>
</div>`;

export function mountWorkoutShare(dialog, { id, getWorkouts, getStorageError }) {
  dialog.classList.add('monthly-share-modal', 'workout-share-modal');
  const canvas = dialog.querySelector('#workout-card-canvas');
  const wrap = dialog.querySelector('.month-card-preview');
  const errorBox = dialog.querySelector('.month-share-error');
  const download = dialog.querySelector('#download-workout');
  const announcement = dialog.querySelector('#workout-card-announcement');
  let disposed = false, ready = false, busy = false;
  let logo;
  const assertReadable = () => {
    if (getStorageError()) throw new Error('Не удалось прочитать дневник. Восстановите данные перед экспортом.');
  };
  const showError = error => {
    if (disposed) return;
    errorBox.textContent = error.message || 'Не удалось подготовить карточку.';
    errorBox.hidden = false;
  };
  const refresh = () => {
    if (disposed || !ready || busy) return;
    try {
      assertReadable();
      const data = workoutCardData(getWorkouts(), id);
      renderWorkoutCard(canvas, data, logo);
      canvas.setAttribute('aria-label', `${data.title ? data.title + '. ' : ''}${data.date}. Дистанция: ${data.distance ?? 'не указана'} м. Заданий: ${data.exerciseCount}.`);
      wrap.hidden = false; errorBox.hidden = true; download.disabled = false;
    } catch (error) { wrap.hidden = true; download.disabled = true; showError(error); }
    finally { wrap.setAttribute('aria-busy', 'false'); }
  };
  Promise.all([document.fonts.ready, loadWorkoutCardLogo()]).then(([, image]) => { logo = image; ready = true; refresh(); }).catch(showError);
  const onStorage = event => { if (event.key === STORAGE_KEY || event.key === null) refresh(); };
  window.addEventListener('storage', onStorage);
  download.addEventListener('click', async () => {
    if (disposed || busy || !ready) return;
    busy = true; download.disabled = true; download.textContent = 'Готовим PNG…';
    try {
      assertReadable();
      const { blob, filename } = await workoutCardPNG(canvas, () => { assertReadable(); return getWorkouts(); }, id);
      if (disposed) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url; link.download = filename;
        document.body.append(link); link.click(); link.remove();
      } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
      announcement.textContent = 'PNG подготовлен. Проверьте загрузки браузера.';
      errorBox.hidden = true;
    } catch (error) { showError(error); }
    finally {
      busy = false;
      if (!disposed) { download.textContent = 'Скачать PNG'; download.disabled = false; }
    }
  });
  return () => { disposed = true; window.removeEventListener('storage', onStorage); };
}
