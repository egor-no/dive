import { STYLES, favoriteFields, sortedWorkouts } from './domain.js';

export const favoriteDefaultName = (kind, item) => kind === 'block' ? item.title?.trim() || 'Блок'
  : `${item.distance ?? '—'} м × ${item.repeats ?? 1} · ${STYLES[item.style] || 'Кроль'}${item.technique?.trim() ? ' · ' + item.technique.trim() : ''}`;

export function withFavorite(item, name) {
  const { favorite, favoriteName, ...rest } = item;
  if (name === null) return rest;
  const fields = favoriteFields({ favorite: true, favoriteName: name });
  if (!fields.favoriteName) throw new Error('Введите название для библиотеки.');
  return { ...rest, ...fields };
}

// Entries reference their source; no library snapshots are stored.
export function favoriteLibrary(workouts, kind = 'block', query = '') {
  const search = query.trim().toLocaleLowerCase('ru-RU');
  const entries = [];
  for (const workout of sortedWorkouts(workouts)) {
    for (const block of workout.blocks) {
      for (const item of kind === 'block' ? [block] : block.exercises) {
        if (item.favorite !== true) continue;
        const name = item.favoriteName?.trim() || favoriteDefaultName(kind, item);
        if (!name.toLocaleLowerCase('ru-RU').includes(search)) continue;
        entries.push({ key: `${workout.id}:${kind}:${block.id}:${item.id}`, kind, workoutId: workout.id,
          blockId: block.id, id: item.id, date: workout.date, name, item });
      }
    }
  }
  return entries;
}

export function updateLibraryFavorite(workouts, entry, name) {
  let found = false;
  const next = workouts.map(workout => {
    if (workout.id !== entry.workoutId) return workout;
    return { ...workout, blocks: workout.blocks.map(block => {
      if (block.id !== entry.blockId) return block;
      if (entry.kind === 'block' && block.id === entry.id && block.favorite === true) {
        found = true; return withFavorite(block, name);
      }
      if (entry.kind !== 'exercise') return block;
      return { ...block, exercises: block.exercises.map(exercise => {
        if (exercise.id !== entry.id || exercise.favorite !== true) return exercise;
        found = true; return withFavorite(exercise, name);
      }) };
    }) };
  });
  if (!found) throw new Error('Этот элемент уже удалён из библиотеки. Откройте список заново.');
  return next;
}
