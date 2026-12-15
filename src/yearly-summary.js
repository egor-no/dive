import { dateKey, validDate, monthlySeries, totalDistance, blockDistance, sortedWorkouts } from './domain.js';
import { favoriteDistances, styleDistances } from './statistics.js';
import { periodRecords } from './achievements.js';

export function yearlyReport(workouts, year, today = dateKey()) {
  const start = `${year}-01-01`;
  if (!validDate(start) || start > today) throw new Error('Выберите текущий или прошедший год.');
  const end = today < `${year}-12-31` ? today : `${year}-12-31`;
  const previousStart = `${Number(year) - 1}-01-01`;
  const history = workouts.filter(w => w.date <= end);
  const selected = history.filter(w => w.date >= start);
  const previous = history.filter(w => w.date >= previousStart && w.date < start);
  const { records, newRecords, previousRecords } = periodRecords(history, start, end, previousStart);
  const months = monthlySeries(selected, `${year}-12-31`, 12).map(month =>
    month.key > today.slice(0, 7) ? { ...month, future: true, distance: null, count: null } : { ...month, future: false });
  const distance = months.reduce((sum, month) => sum + (month.distance ?? 0), 0);
  const averageDistance = selected.length ? distance / selected.length : 0;
  const previousDistance = previous.reduce((sum, w) => sum + (totalDistance(w) ?? 0), 0);

  // A legacy workout total contributes metres, but doesn't imply any particular segments.
  let executionCount = 0, executionDistance = 0;
  for (const workout of selected) for (const block of workout.blocks) {
    executionDistance += blockDistance(block);
    executionCount += block.rounds * block.exercises.reduce((sum, exercise) => sum + (exercise.repeats ?? 1), 0);
  }
  const longestWorkout = sortedWorkouts(selected).reduce((longest, workout) => {
    const meters = totalDistance(workout);
    return meters > (longest?.distance ?? 0) ? { id: workout.id, date: workout.date, distance: meters } : longest;
  }, null);
  return {
    year, end, months, distance, trainingCount: selected.length, averageDistance, newRecords, records,
    changes: previous.length ? {
      distance: distance - previousDistance, trainingCount: selected.length - previous.length,
      averageDistance: averageDistance - previousDistance / previous.length, newRecords: newRecords - previousRecords,
    } : null,
    favorite: favoriteDistances(selected)[0] ?? null,
    averageSegment: executionCount ? Math.round(executionDistance / executionCount) : null,
    longestWorkout, styles: styleDistances(selected),
  };
}
