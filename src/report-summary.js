import { blockDistance, chronological, totalDistance } from './domain.js';
import { favoriteTotals, styleTotals } from './statistics.js';
import { periodRecords } from './achievements.js';

// Only the selected period needs exercise details. Comparisons need totals and record counts.
export function reportSummary(workouts, { start, end, previousStart, months, details = true }) {
  const favorites = favoriteTotals();
  const styles = details ? styleTotals() : null;
  let distance = 0, trainingCount = 0, previousDistance = 0, previousCount = 0;
  let executionCount = 0, executionDistance = 0;
  let longest = null, longestDistance = 0;
  for (const workout of workouts) {
    if (workout.date < previousStart || workout.date > end) continue;
    if (workout.date < start) {
      previousDistance += totalDistance(workout) ?? 0;
      previousCount++;
      continue;
    }
    trainingCount++;
    let meters = 0;
    for (const block of workout.blocks) for (const exercise of block.exercises) {
      const count = block.rounds * (exercise.repeats ?? 1);
      const length = blockDistance({ rounds: block.rounds, exercises: [exercise] });
      meters += length;
      executionCount += count;
      favorites.add(exercise, count, length);
      styles?.add(exercise.style, length);
    }
    // A legacy visit can have a total but no individual segments.
    executionDistance += meters;
    if (!workout.blocks.length) {
      meters = workout.distance ?? 0;
      styles?.add(workout.style || 'unknown', meters);
    }
    distance += meters;
    if (months) {
      const month = months[Number(workout.date.slice(5, 7)) - 1];
      month.count++;
      month.distance += meters;
    }
    if (details && (meters > longestDistance || (longest && meters === longestDistance && chronological(workout, longest) > 0))) {
      longest = workout;
      longestDistance = meters;
    }
  }

  const { records, newRecords, previousRecords } = periodRecords(workouts, start, end,
    details ? previousStart : start, months ? previousStart : start);
  const averageDistance = trainingCount ? distance / trainingCount : 0;
  const summary = { distance, trainingCount, averageDistance, newRecords, records, favorite: favorites.top()[0] ?? null };
  if (details) {
    summary.changes = previousCount ? {
      distance: distance - previousDistance, trainingCount: trainingCount - previousCount,
      averageDistance: averageDistance - previousDistance / previousCount, newRecords: newRecords - previousRecords,
    } : null;
    summary.averageSegment = executionCount ? Math.round(executionDistance / executionCount) : null;
    summary.longestWorkout = longest ? { id: longest.id, date: longest.date, distance: longestDistance } : null;
    summary.styles = styles.list();
  }
  return { summary, previousDistance };
}
