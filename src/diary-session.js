import { createDemo } from './domain.js';
import { applyWorkoutChange, backupBlob, DiaryReadError } from './storage.js';

// One session per running app. The adapter remains responsible for atomic writes.
export function createDiarySession(store, onRefresh) {
  let workouts = [];
  let example = null;
  let storageError = '';
  let storageRevision;
  let canRecover = false;
  let warning = '', oversized = false;
  let readSequence = 0;

  async function refreshDiary({ initial = false, backup = false } = {}) {
    const request = ++readSequence;
    let current;
    try {
      current = await (backup ? store.getBackup() : store.getAll());
    } catch (error) {
      if (!(error instanceof DiaryReadError)) throw error;
      current = error;
    }
    // A later read or a completed write takes precedence over a delayed response.
    if (request !== readSequence) return;
    const failed = current instanceof DiaryReadError;
    if (!initial && !failed && !storageError && current.revision === storageRevision) return current.blob;
    storageRevision = current.revision;
    canRecover = failed && current.canRecover;
    warning = current.warning ?? '';
    oversized = Boolean(current.oversized);
    if (failed) {
      storageError = `Не удалось прочитать существующий дневник. ${current.detail} Исходные данные не изменены.`;
    } else {
      workouts = current.workouts;
      storageError = '';
    }
    onRefresh({ initial });
    return current.blob;
  }

  async function persist(change) {
    const recovering = change.type === 'recovery';
    if (recovering && (example || !storageError || !store.migrated)) {
      throw new Error('Состояние дневника изменилось. Проверьте его заново.');
    }
    if (example) {
      if (change.type === 'import') throw new Error('Выйдите из примера перед импортом.');
      const previous = example;
      example = applyWorkoutChange(previous, change);
      return previous;
    }
    if (storageError && !recovering && (change.type !== 'import' || store.migrated)) throw new Error('Сначала восстановите дневник в разделе «Данные», чтобы не перезаписать исходные записи.');
    try {
      let saved;
      if (recovering) saved = await change.preview.confirm();
      else if (change.trashId) saved = await store.restoreWorkout(change.trashId);
      else if (change.snapshot) saved = await store.restoreSnapshot(change.snapshot.id, change.expectedRevision, change.snapshot.checksum);
      else if (change.type === 'import') saved = await store.replaceAll(change.workouts, change.expectedRevision);
      else if (change.after) saved = await store.saveWorkout(change.after, change.before);
      else saved = await store.deleteWorkout(change.before);
      ++readSequence;
      workouts = saved.workouts;
      storageRevision = saved.revision;
      warning = saved.warning ?? '';
      oversized = Boolean(saved.oversized);
      storageError = '';
      canRecover = false;
      return saved.previous;
    } catch (error) {
      if (recovering) throw error;
      // A storage event can arrive after the rejection. Keep the editor's original baseline.
      await refreshDiary();
      throw error;
    }
  }

  return {
    get workouts() { return example ?? workouts; },
    get realWorkouts() { return workouts; },
    get demo() { return example !== null; },
    get storageError() { return storageError; },
    get readOnlyMessage() { return !example && !storageError && store.readOnlyMessage; },
    get revision() { return storageRevision; },
    get canRecover() { return canRecover; },
    get warning() { return example ? '' : warning; },
    get oversized() { return !example && oversized; },
    start() {
      store.subscribe(() => refreshDiary());
      return refreshDiary({ initial: true });
    },
    setDemo(enabled, today) {
      if (!enabled) example = null;
      else example ??= createDemo(today);
    },
    persist,
    getBackup() {
      if (storageError) return null;
      return example ? backupBlob(example) : refreshDiary({ backup: true });
    },
    async getRecoveryBackup() {
      const blob = await store.getRecoveryBackup();
      if (!blob) canRecover = false;
      return blob;
    },
    pruneTrash() {
      if (!storageError && !store.readOnlyMessage) return store.pruneTrash().catch(() => {}); // Retry on the next access.
    },
  };
}
