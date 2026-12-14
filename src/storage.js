import { backupJSON, parseBackup, MAX_WORKOUTS, validateWorkout } from './domain.js';
export const STORAGE_KEY = 'nyrok.workouts.v1';
export const MAX_BACKUP_MIB = 32;
const MAX_BACKUP_BYTES = MAX_BACKUP_MIB * 1024 * 1024;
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

export function checkBackupSize(bytes, label = 'Размер файла') {
  if (bytes > MAX_BACKUP_BYTES) {
    throw new Error(`${label} превышает ${MAX_BACKUP_MIB} МиБ. Дневник не изменён.`);
  }
}

export function backupBlob(workouts) {
  const file = new Blob([backupJSON(workouts)], { type: 'application/json;charset=utf-8' });
  checkBackupSize(file.size, 'Размер резервной копии после форматирования');
  return file;
}

function sameDiary(raw, expected) {
  if (raw === expected) return true;
  if (raw == null || expected == null) return false;
  // Ignore indentation and exportedAt only for readable diaries. Recovery needs an exact match.
  try { return JSON.stringify(parseBackup(raw)) === JSON.stringify(parseBackup(expected)); }
  catch { return false; }
}

// Low-level writer. All application writes go through commitWorkouts.
export function writeWorkouts(storage, workouts, expectedRaw) {
  if (workouts.length > MAX_WORKOUTS) throw new Error('Дневник вмещает до 10 000 записей. Экспортируйте резервную копию.');
  const normalized = workouts.map(workout => validateWorkout(workout));
  const ids = new Set(normalized.map(workout => workout.id));
  if (ids.size !== normalized.length) throw new Error('Идентификаторы записей должны быть уникальны.');
  const raw = backupJSON(normalized, { compact: true });
  // Skip building a second copy for small diaries. The v4 format fits well within
  // 8 bytes per compact UTF-16 unit: up to 3 for UTF-8 plus under 3 for ASCII indentation.
  if (raw.length > MAX_BACKUP_BYTES / 8) backupBlob(normalized);
  // This last check can detect an outside writer, but cannot replace the exclusive lock.
  if (expectedRaw !== undefined && !sameDiary(storage.getItem(STORAGE_KEY), expectedRaw)) {
    throw new Error('Дневник изменился в другой вкладке во время сохранения. Изменения не записаны. Проверьте актуальные данные.');
  }
  try { storage.setItem(STORAGE_KEY, raw); }
  catch (error) {
    if (error.name === 'QuotaExceededError' || error.name === 'NS_ERROR_DOM_QUOTA_REACHED') {
      throw new Error('В хранилище браузера недостаточно места. Изменения не сохранены. Освободите место, не удаляя данные «Нырка», и повторите попытку.');
    }
    throw new Error('Не удалось сохранить данные в браузере. Проверьте доступ к хранилищу и свободное место. Изменения не сохранены.');
  }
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
      if (!sameDiary(raw, change.expectedRaw)) {
        throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
      }
      return writeWorkouts(storage, change.workouts, raw);
    }
    const previous = parseStoredWorkouts(raw);
    const next = applyWorkoutChange(previous, change);
    return { previous, ...writeWorkouts(storage, next, raw) };
  });
}
