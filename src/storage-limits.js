export const MIB = 1024 * 1024;
export const MAX_WORKOUTS = 10_000;
export const MAX_BACKUP_MIB = 64;
export const MAX_BACKUP_BYTES = MAX_BACKUP_MIB * MIB;
export const SNAPSHOT_BYTES = 32 * MIB;
export const ACTIVE_BYTES = SNAPSHOT_BYTES;
export const ARCHIVE_BYTES = 96 * MIB;
export const SNAPSHOT_LIMIT = 5;
const WARNING_RATIO = 0.8;

export const nearLimit = (value, limit) => value >= limit * WARNING_RATIO;
export const byteLength = text => new TextEncoder().encode(text).length;

// Reserve the same UUID fields as a migrated diary when sizing local data.
const uuid = '00000000-0000-0000-0000-000000000000';
export function diaryState(rows, migrationId = uuid, version = 4) {
  const order = rows.map(row => row.id);
  const state = { revision: uuid, order };
  if (migrationId) state.migrationId = migrationId;
  if (version < 3) Object.assign(state, { legacyVersion: version, legacyIds: order });
  return state;
}

export const diaryBytes = (rows, state = diaryState(rows)) => byteLength(JSON.stringify({ state, rows }));

export function checkWorkoutCount(count) {
  if (count > MAX_WORKOUTS) throw new Error(`В одном дневнике может быть не более ${MAX_WORKOUTS.toLocaleString('ru-RU').replace(/\s/g, ' ')} записей.`);
}

export function checkBackupSize(bytes, label = 'Размер файла') {
  if (bytes > MAX_BACKUP_BYTES) throw new Error(`${label} превышает ${MAX_BACKUP_MIB} МиБ. Дневник не изменён.`);
}

export function exceedsLimits({ count, active, backup }) {
  return count > MAX_WORKOUTS || active > ACTIVE_BYTES || backup > MAX_BACKUP_BYTES;
}

export function checkDiaryLimits(usage, previous) {
  // Only an individual edit or deletion may reduce an already oversized diary.
  if (previous && usage.count <= previous.count &&
      (usage.count <= MAX_WORKOUTS || usage.count < previous.count) &&
      (usage.active <= ACTIVE_BYTES || usage.active < previous.active) &&
      (usage.backup <= MAX_BACKUP_BYTES || usage.backup < previous.backup)) return;
  checkWorkoutCount(usage.count);
  checkBackupSize(usage.backup, 'Размер резервной копии после форматирования');
  if (usage.active > ACTIVE_BYTES) {
    throw new Error(`Объём дневника с порядком и метаданными превышает ${ACTIVE_BYTES / MIB} МиБ. Дневник не изменён.`);
  }
}

export function diaryWarning({ count, active, backup }) {
  const limits = [];
  if (nearLimit(count, MAX_WORKOUTS)) limits.push(`тренировки (${MAX_WORKOUTS.toLocaleString('ru-RU')})`);
  if (nearLimit(active, ACTIVE_BYTES)) limits.push(`дневник и снимок (${ACTIVE_BYTES / MIB} МиБ)`);
  if (nearLimit(backup, MAX_BACKUP_BYTES)) limits.push(`резервная копия JSON (${MAX_BACKUP_MIB} МиБ)`);
  if (!limits.length) return '';
  return `Использовано не менее ${WARNING_RATIO * 100}% лимита — ${limits.join(', ')}. Скачайте резервную копию.`;
}

export function archiveWarning(entries) {
  const bytes = entries.reduce((sum, entry) => sum + entry.bytes, 0);
  const warnings = [];
  if (entries.some(entry => nearLimit(entry.bytes, SNAPSHOT_BYTES))) warnings.push('размер отдельного снимка');
  if (nearLimit(entries.length, SNAPSHOT_LIMIT)) warnings.push('количество снимков');
  if (nearLimit(bytes, ARCHIVE_BYTES)) warnings.push('объём архива');
  return warnings.length ? `Использовано не менее ${WARNING_RATIO * 100}% лимита — ${warnings.join(', ')}. При заполнении архива старые снимки удаляются.` : '';
}
