import { backupJSON, parseBackup, totalDistance, validateStoredWorkout } from './domain.js';
import { checkProgramComplexity } from './backup-validation.js';
import { byteLength, checkBackupSize, checkDiaryLimits, checkWorkoutCount, diaryBytes, diaryState, MAX_WORKOUTS,
  diaryWarning, exceedsLimits, SNAPSHOT_BYTES } from './storage-limits.js';
export { checkBackupSize, MAX_BACKUP_MIB } from './storage-limits.js';
import { existingMigration, makeSnapshot, snapshotArchive } from './diary-snapshots.js';
import { manageTrash, moveLocalWorkout, restoreInto, settleLocalTrash, trashEntry } from './workout-trash.js';
export const STORAGE_KEY = 'nyrok.workouts.v1';
export const MIGRATION_KEY = STORAGE_KEY + '.indexeddb';

// Also checked inside the lock: an old tab may already be waiting to save.
function requireLocalDiary(storage) {
  if (storage.getItem(MIGRATION_KEY) !== null) {
    throw new Error('Дневник переносится или уже перенесён в IndexedDB. Запись в прежнее хранилище заблокирована.');
  }
}
export const READ_ONLY_MESSAGE = 'Без Web Locks доступны только чтение и экспорт дневника. Для сохранения откройте приложение через HTTPS или localhost в браузере с поддержкой Web Locks.';

export function workoutLocks() {
  try { return globalThis.navigator?.locks; }
  catch { return null; }
}

export function parseStoredWorkouts(raw) {
  return raw === null ? [] : parseBackup(raw, undefined, { existing: true });
}
export function readWorkouts(storage) {
  return parseStoredWorkouts(storage.getItem(STORAGE_KEY));
}

// Both the exact stored image and its normalized v4 re-import must fit.
export function measureDiary(workouts, rows = workouts, state = diaryState(rows)) {
  const active = diaryBytes(rows, state);
  const imported = rows === workouts ? active : diaryBytes(workouts, diaryState(workouts, state.migrationId ?? null));
  return { count: workouts.length, active: Math.max(active, imported), backup: new Blob([backupJSON(workouts)]).size };
}

export function limitStatus(usage) {
  const warning = diaryWarning(usage);
  return warning ? { warning, oversized: exceedsLimits(usage) } : {};
}

function localUsage(workouts, raw) {
  if (!raw) return measureDiary(workouts);
  const source = JSON.parse(raw);
  return measureDiary(workouts, source.workouts, diaryState(source.workouts, undefined, source.version));
}

export class BackupCompatibilityError extends Error {
  constructor(workouts, cause) {
    // The full importer stops at the first error. Diagnose individual records
    // only on failure, retaining the v4 envelope for correct nesting limits.
    const reasons = new Set();
    let count = 0;
    for (const workout of workouts) {
      try { parseBackup(backupJSON([workout], { compact: true })); }
      catch (error) {
        count++;
        reasons.add(error.message.replace(/^Запись 1: /, ''));
      }
    }
    const detail = count
      ? `Несовместимых тренировок — ${count} из ${workouts.length}. ${[...reasons].join(' ')}`
      : `Ограничение относится ко всему файлу. ${cause.message}`;
    super(`Восстановить дневник из этой копии обычным импортом не получится. ${detail}`, { cause });
  }
}

export function backupBlob(workouts) {
  checkWorkoutCount(workouts.length);
  const text = backupJSON(workouts);
  const file = new Blob([text], { type: 'application/json;charset=utf-8' });
  checkBackupSize(file.size, 'Размер резервной копии после форматирования');
  try {
    // Use the external import rules, not the more permissive storage reader.
    const restored = parseBackup(text);
    checkDiaryLimits({ count: restored.length, active: diaryBytes(restored), backup: file.size });
  } catch (error) {
    throw new BackupCompatibilityError(workouts, error);
  }
  return file;
}

function sameDiary(raw, expected) {
  if (raw === expected) return true;
  if (raw == null || expected == null) return false;
  // Ignore indentation and exportedAt only for readable diaries. Recovery needs an exact match.
  try { return JSON.stringify(parseStoredWorkouts(raw)) === JSON.stringify(parseStoredWorkouts(expected)); }
  catch { return false; }
}

// Both backends must accept only diaries that can be exported and restored.
export function validateDiary(workouts, reducing = false) {
  if (!reducing) checkWorkoutCount(workouts.length);
  const normalized = workouts.map(workout => validateStoredWorkout(workout));
  const ids = new Set(normalized.map(workout => workout.id));
  if (ids.size !== normalized.length) throw new Error('Идентификаторы записей должны быть уникальны.');
  return normalized;
}

export function prepareDiaryWrite(workouts, previous, source) {
  const normalized = validateDiary(workouts, Boolean(previous));
  const usage = measureDiary(normalized);
  checkDiaryLimits(usage, previous && exceedsLimits(usage) ? localUsage(previous, source) : null);
  return { workouts: normalized, raw: backupJSON(normalized, { compact: true }) };
}

// Low-level localStorage writer. All localStorage writes go through commitWorkouts.
export function writeWorkouts(storage, workouts, expectedRaw, previous) {
  const { workouts: normalized, raw } = prepareDiaryWrite(workouts, previous, expectedRaw);
  return writePrepared(storage, normalized, raw, expectedRaw);
}

function writePrepared(storage, normalized, raw, expectedRaw) {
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
    checkProgramComplexity(after);
    return [...current, after];
  }
  if (JSON.stringify(actual) !== JSON.stringify(before)) {
    throw new Error(after
      ? 'Тренировка изменена или удалена в другой вкладке. Сохранение отменено. Скопируйте нужные данные из формы и откройте актуальную запись.'
      : 'Тренировка изменена или удалена в другой вкладке. Удаление отменено. Проверьте запись в дневнике.');
  }
  if (!after) return current.filter(item => item.id !== id);
  if (after.id !== id) throw new Error('Нельзя изменить идентификатор тренировки.');
  checkProgramComplexity(after, 4, actual);
  const edited = validateStoredWorkout(after, undefined, actual);
  // Keep room for exact integer sums even at the diary limit. A historical
  // outlier may be retained or shortened, but must not increase this risk.
  const distance = totalDistance(edited);
  if (distance > Math.floor(Number.MAX_SAFE_INTEGER / MAX_WORKOUTS) && distance > totalDistance(actual)) {
    throw new Error('Нельзя увеличить дистанцию этой тренировки без риска потери точности итогов дневника.');
  }
  return current.map(item => item.id === id ? edited : item);
}

export async function commitWorkouts(storage, change, locks = workoutLocks(), options = {}) {
  if (!locks?.request) throw new Error(READ_ONLY_MESSAGE);
  return locks.request(STORAGE_KEY, { mode: 'exclusive' }, async () => {
    requireLocalDiary(storage);
    let hasTrash = false;
    const settle = db => {
      hasTrash = true;
      return settleLocalTrash(db, () => readWorkouts(storage));
    };
    if (await existingMigration(options, settle)) throw new Error('Дневник уже перенесён. Запись в прежнее хранилище заблокирована.');
    requireLocalDiary(storage);
    if (change.type === 'trash') {
      if (!hasTrash && change.operation === 'prune') return;
      return manageTrash(options, change.operation, change.ids);
    }
    const raw = storage.getItem(STORAGE_KEY);
    if (change.type === 'import') {
      // A confirmed recovery may replace even an unreadable diary, but only the one previewed.
      if (!sameDiary(raw, change.expectedRaw)) {
        throw new Error('Дневник изменился в другой вкладке. Импорт отменён. Проверьте дневник и выберите файл заново.');
      }
      const prepared = prepareDiaryWrite(change.workouts);
      let current;
      try { current = parseStoredWorkouts(raw); } catch { current = null; }
      // Unreadable sources remain download-only. Never classify a size error as corruption.
      if (current) checkDiaryLimits(localUsage(current, raw));
      if (change.selected) checkDiaryLimits(localUsage(prepared.workouts, change.selected.data));
      // A legacy pretty-printed file may fit only after removing whitespace.
      let data = raw ?? backupJSON([]);
      if (current && byteLength(data) > SNAPSHOT_BYTES) data = JSON.stringify(JSON.parse(data));
      const protection = await makeSnapshot('local', data, current?.length ?? null, change.selected ? 'restore' : 'import');
      // localStorage cannot join the IndexedDB transaction. Wait for durable
      // snapshot completion first, then recheck the exact source under the lock.
      const undoSnapshot = await snapshotArchive(options).save(protection, change.selected);
      try {
        requireLocalDiary(storage);
        if (storage.getItem(STORAGE_KEY) !== raw) throw new Error('Дневник изменился в другой вкладке. Импорт отменён.');
        return writePrepared(storage, prepared.workouts, change.selected?.data ?? prepared.raw, raw);
      } catch (error) {
        try { await undoSnapshot(); }
        catch { throw new Error(`${error.message} Не удалось вернуть прежний состав архива снимков.`, { cause: error }); }
        throw error;
      }
    }
    const previous = parseStoredWorkouts(raw);
    if (change.after) return { previous, ...writeWorkouts(storage, applyWorkoutChange(previous, change), raw, change.before && previous) };

    const source = raw === null ? { version: 4, workouts: [] } : JSON.parse(raw);
    const restoring = change.type === 'restore';
    const remaining = restoring ? null : applyWorkoutChange(previous, change);
    const index = restoring ? -1 : previous.findIndex(item => item.id === change.before.id);
    const deleted = restoring ? null : trashEntry(source.workouts[index], index, source.version);
    return moveLocalWorkout(options, deleted, change.trashId, entry => {
      const next = restoring ? restoreInto(previous, entry) : remaining;
      const normalized = validateDiary(next, !restoring);
      // Keep raw fields unknown to the current validator, including nested metadata.
      const records = source.version >= 3 ? source.workouts : previous.slice();
      if (restoring) records.splice(entry.position, 0, entry.version >= 3 ? entry.workout : next.find(w => w.id === entry.workoutId));
      else records.splice(index, 1);
      const updated = backupJSON(records, { compact: true });
      const usage = measureDiary(normalized, records);
      checkDiaryLimits(usage, !restoring && exceedsLimits(usage) ? localUsage(previous, raw) : null);
      requireLocalDiary(storage);
      if (storage.getItem(STORAGE_KEY) !== raw) throw new Error('Дневник изменился в другой вкладке. Операция отменена.');
      return { previous, ...writePrepared(storage, normalized, updated, raw) };
    }, () => readWorkouts(storage));
  });
}

// A failed read is never an empty diary. An unreadable but accessible revision
// can still be backed up and explicitly replaced after import confirmation.
const readProblems = {
  missing: 'Перенесённая база IndexedDB не найдена.',
  metadata: 'Служебные данные дневника отсутствуют или повреждены.',
  mismatch: 'Идентификатор переноса в базе не совпадает с отметкой в браузере.',
  unavailable: 'Нет доступа к IndexedDB. Проверьте разрешения браузера.',
  read: 'Ошибка чтения записей дневника.',
};

export class DiaryReadError extends Error {
  constructor(cause, revision, code = 'read') {
    super('Не удалось прочитать дневник. ' + readProblems[code], { cause });
    this.code = code;
    this.detail = readProblems[code];
    this.revision = revision;
    this.canRecover = Boolean(revision);
  }
}

/**
 * Application storage contract. Reads and writes return { workouts, revision }.
 * Treat the revision as opaque: retain the one shown at import preview.
 * Save/delete also return the previous diary from the same transaction.
 * Access the browser storage lazily because the getter itself can throw.
 */
export function createWorkoutStore({
  getStorage = () => globalThis.localStorage,
  getLocks = workoutLocks,
  events = globalThis.window,
  ...options
} = {}) {
  const archive = snapshotArchive(options);
  async function readSnapshot(id) {
    const entry = await archive.read(id);
    if (entry.source !== 'local') throw new Error('Снимок относится к другому хранилищу.');
    const workouts = parseStoredWorkouts(entry.data);
    if (workouts.length !== entry.count) throw new Error('Количество записей в снимке не совпадает.');
    checkDiaryLimits(localUsage(workouts, entry.data));
    return { workouts, entry };
  }
  function snapshot() {
    let revision;
    try {
      const storage = getStorage();
      requireLocalDiary(storage);
      revision = storage.getItem(STORAGE_KEY);
      const workouts = parseStoredWorkouts(revision);
      return { workouts, revision, ...limitStatus(localUsage(workouts, revision)) };
    } catch (error) {
      throw new DiaryReadError(error, revision);
    }
  }

  async function commit(change) {
    try {
      const result = await commitWorkouts(getStorage(), change, getLocks(), options);
      if (change.type === 'trash') return result;
      const { workouts, raw, previous } = result;
      return { workouts, revision: raw, previous, ...limitStatus(localUsage(workouts, raw)) };
    } catch (error) {
      if (error.name === 'SecurityError' || error.name === 'NotAllowedError') {
        throw new Error('Браузер запретил безопасную запись дневника. Изменения не сохранены. Проверьте разрешения сайта.', { cause: error });
      }
      throw error;
    }
  }

  return {
    get readOnlyMessage() { return getLocks()?.request ? '' : READ_ONLY_MESSAGE; },
    async getAll() { return snapshot(); },
    async saveWorkout(after, before = null) {
      if (!after?.id || (before && before.id !== after.id)) throw new Error('Некорректный идентификатор тренировки.');
      return commit({ before, after });
    },
    async deleteWorkout(before) {
      if (!before?.id) throw new Error('Для удаления нужна исходная тренировка.');
      return commit({ before });
    },
    listTrash: () => commit({ type: 'trash', operation: 'list' }),
    pruneTrash: () => commit({ type: 'trash', operation: 'prune' }),
    purgeWorkout: trashId => commit({ type: 'trash', operation: 'purge', ids: [trashId] }),
    clearTrash: ids => commit({ type: 'trash', operation: 'clear', ids: [...ids] }),
    async restoreWorkout(trashId) {
      if (!trashId) throw new Error('Выберите запись в корзине.');
      return commit({ type: 'restore', trashId });
    },
    async replaceAll(workouts, expectedRevision) {
      if (expectedRevision === undefined) throw new Error('Нет доступа к дневнику. Проверьте разрешения браузера и откройте приложение заново.');
      return commit({ type: 'import', workouts, expectedRaw: expectedRevision });
    },
    listSnapshots: archive.listSnapshots,
    async previewSnapshot(id) {
      const { workouts, entry } = await readSnapshot(id);
      return { workouts, checksum: entry.checksum };
    },
    async restoreSnapshot(id, expectedRevision, checksum) {
      const { workouts, entry } = await readSnapshot(id);
      if (checksum !== undefined && entry.checksum !== checksum) throw new Error('Снимок изменился.');
      return commit({ type: 'import', workouts, selected: entry, expectedRaw: expectedRevision });
    },
    async getSnapshotSource(id) {
      return new Blob([(await archive.read(id)).data], { type: 'application/json;charset=utf-8' });
    },
    async getBackup() {
      const current = snapshot();
      return { ...current, blob: backupBlob(current.workouts) };
    },
    async getRecoveryBackup() {
      let raw;
      try {
        const storage = getStorage();
        requireLocalDiary(storage);
        raw = storage.getItem(STORAGE_KEY);
      }
      catch { return null; }
      return raw ? new Blob([raw], { type: 'application/json;charset=utf-8' }) : null;
    },
    subscribe(listener) {
      const onChange = event => {
        if (event.key === STORAGE_KEY || event.key === MIGRATION_KEY || event.key === null) return listener();
      };
      events.addEventListener('storage', onChange);
      return () => events.removeEventListener('storage', onChange);
    },
  };
}
