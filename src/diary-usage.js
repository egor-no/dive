import { backupJSON } from './domain.js';
import { byteLength, diaryBytes } from './storage-limits.js';

// Keep derived counters outside the diary header. They can be rebuilt and
// must not change the size or format of an existing restorable snapshot.
const compact = rows => byteLength(JSON.stringify(rows));
const emptyBackup = byteLength(backupJSON([]));

export function measureRows(workouts, rows, revision, file, stored = compact(rows)) {
  return {
    revision, count: workouts.length, stored,
    normalized: rows === workouts ? stored : compact(workouts),
    backup: file?.size ?? byteLength(backupJSON(workouts)),
  };
}

export function diaryUsage(totals, state) {
  // Replace the empty [] in each envelope with the measured array.
  const normalized = { revision: state.revision, order: state.order };
  if (state.migrationId) normalized.migrationId = state.migrationId;
  return {
    count: totals.count, backup: totals.backup,
    active: Math.max(diaryBytes([], state) + totals.stored,
      diaryBytes([], normalized) + totals.normalized) - 2,
  };
}

function contribution(row, workout) {
  if (!row) return { stored: 0, normalized: 0, backup: 0 };
  const stored = compact(row);
  return {
    stored, normalized: row === workout ? stored : compact(workout),
    backup: byteLength(backupJSON([workout])) - emptyBackup,
  };
}

export function updateTotals(previous, state, oldRow, before, newRow, after) {
  const removed = contribution(oldRow, before);
  const added = contribution(newRow, after);
  const count = state.order.length;
  const separators = Math.max(0, count - 1) - Math.max(0, previous.count - 1);
  // In pretty JSON two adjacent singleton contributions share "\n  "
  // at the closing bracket, replaced with a single comma (1 - 3 bytes).
  return {
    revision: state.revision, count,
    stored: previous.stored + added.stored - removed.stored + separators,
    normalized: previous.normalized + added.normalized - removed.normalized + separators,
    backup: previous.backup + added.backup - removed.backup - 2 * separators,
  };
}
