import { backupJSON, parseBackup, MAX_WORKOUTS, validateWorkout } from './domain.js';
export const STORAGE_KEY = 'nyrok.workouts.v1';
export const READ_ONLY_MESSAGE = 'Без Web Locks доступны только чтение и экспорт дневника. Для сохранения откройте приложение через HTTPS или localhost в браузере с поддержкой Web Locks.';

export function workoutLocks() {
  try { return globalThis.navigator?.locks; }
  catch { return null; }
}

export function parseStoredWorkouts(raw) {
  return raw === null ? [] : parseBackup(raw);
}
export function readWorkouts(storage) {
  return parseStoredWorkouts(storage.getItem(STORAGE_KEY));
}
// Low-level writer. All application writes go through commitWorkouts.
export function writeWorkouts(storage, workouts, expectedRaw) {
  if (workouts.length > MAX_WORKOUTS) throw new Error('Дневник вмещает до 10 000 записей. Экспортируйте резервную копию.');
  const normalized = workouts.map(workout => validateWorkout(workout));
  const ids = new Set(normalized.map(workout => workout.id));
  if (ids.size !== normalized.length) throw new Error('Идентификаторы записей должны быть уникальны.');
  const raw = backupJSON(normalized);
  // This last check can detect an outside writer, but cannot replace the exclusive lock.
  if (expectedRaw !== undefined && storage.getItem(STORAGE_KEY) !== expectedRaw) {
    throw new Error('Дневник изменился в другой вкладке во время сохранения. Изменения не записаны. Проверьте актуальные данные.');
  }
  try { storage.setItem(STORAGE_KEY, raw); }
  catch { throw new Error('Не удалось сохранить данные в браузере. Проверьте доступ к хранилищу и свободное место. Изменения не сохранены.'); }
  return { workouts: normalized, raw };
}

// Apply only the submitted workout to the latest diary. The original comes from the open form.
export function applyWorkoutChange(current, { before, after }) {
  const id = before?.id ?? after.id;
  const actual = current.find(item => item.id === id);
  if (!before) {
    if (actual) throw new Error('В другой вкладке уже сохранена тренировка с таким идентификатором. Запись не заменена.');
    return [...current, after];
  }
  if (JSON.stringify(actual) !== JSON.stringify(before)) {
    throw new Error(after
      ? 'Тренировка изменена или удалена в другой вкладке. Сохранение отменено. Скопируйте нужные данные из формы и откройте актуальную запись.'
      : 'Тренировка изменена или удалена в другой вкладке. Удаление отменено. Проверьте запись в дневнике.');
  }
  if (!after) return current.filter(item => item.id !== id);
  return current.map(item => item.id === id ? after : item);
}

export async function commitWorkouts(storage, change, locks = workoutLocks()) {
  if (!locks?.request) throw new Error(READ_ONLY_MESSAGE);
  return locks.request(STORAGE_KEY, { mode: 'exclusive' }, () => {
    const raw = storage.getItem(STORAGE_KEY);
    if (change.type === 'import') {
      // A confirmed recovery may replace even an unreadable diary, but only the one previewed.
      if (raw !== change.expectedRaw) {
        throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
      }
      return writeWorkouts(storage, change.workouts, raw);
    }
    const previous = parseStoredWorkouts(raw);
    const next = applyWorkoutChange(previous, change);
    return { previous, ...writeWorkouts(storage, next, raw) };
  });
}
