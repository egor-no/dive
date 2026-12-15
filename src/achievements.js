import { dateKey, personalBests, recordKey, recordChange, recordEvents, timedResults, regularity, totalDistance } from './domain.js';
import { statisticsWorkouts, dailyPaceSeries } from './statistics.js';

// All 18 distance/style combinations explicitly listed for the 25 m pool.
const STANDARD_DISCIPLINES = [
  [50, ['freestyle', 'breaststroke', 'backstroke', 'butterfly']],
  [100, ['freestyle', 'breaststroke', 'backstroke', 'butterfly', 'medley']],
  [200, ['freestyle', 'breaststroke', 'backstroke', 'butterfly', 'medley']],
  [400, ['freestyle', 'medley']],
  [800, ['freestyle']],
  [1500, ['freestyle']],
];

export function achievementsData(workouts, today = dateKey()) {
  const records = personalBests(workouts, today);
  const byKey = new Map(records.map(record => [recordKey(record), record]));
  const standardKeys = new Set();
  const standard = STANDARD_DISCIPLINES.map(([distance, styles]) => ({
    distance,
    disciplines: styles.map(style => {
      const key = recordKey({ distance, style });
      standardKeys.add(key);
      return { style, record: byKey.get(key) ?? null };
    }),
  }));
  return { standard, other: records.filter(record => !standardKeys.has(recordKey(record))) };
}

// Called only by an explicit result/workout save, never by loading or rendering data.
export function savedRecordNotices(before, after, savedId, today = dateKey()) {
  const saved = after.find(workout => workout.id === savedId);
  if (!saved || saved.date > today) return [];
  const original = before.find(workout => workout.id === savedId);
  const oldExercises = new Map((original?.blocks ?? []).flatMap(block => block.exercises.map(exercise => [exercise.id, exercise])));
  const oldResultIds = new Set([...oldExercises.values()].flatMap(exercise => exercise.results.map(result => result.id)));
  const exercises = new Map(saved.blocks.flatMap(block => block.exercises.map(exercise => [exercise.id, exercise])));
  const previous = new Map(personalBests(before, today).map(result => [recordKey(result), result]));
  return personalBests(after, today).flatMap(best => {
    if (best.id !== savedId || oldResultIds.has(best.resultId)) return [];
    const key = recordKey(best);
    const oldExercise = oldExercises.get(best.exerciseId);
    const exercise = exercises.get(best.exerciseId);
    // Editing/replacing a filled slot or converting existing results is not a new swim.
    if (oldExercise?.results.length && (oldExercise.resultMode !== exercise.resultMode
      || recordKey(oldExercise) !== key || oldExercise.results.some(result => result.round === best.round && (result.repeat ?? null) === (best.repeat ?? null)))) return [];
    const change = recordChange(best, previous.get(key));
    return change ? [{ ...best, kind: change.previousTimeCs === null ? 'first' : 'record', ...change }] : [];
  });
}

export function savedWorkoutNotices(before, after, savedId, today = dateKey()) {
  const notices = savedRecordNotices(before, after, savedId, today);
  const saved = after.find(workout => workout.id === savedId);
  if (!saved || saved.date > today || before.some(workout => workout.id === savedId)) return notices;

  const year = today.slice(0, 4);
  const month = today.slice(0, 7);
  const distance = totalDistance(saved);
  if (distance > 0 && saved.date.startsWith(year)) {
    let monthMax = null, yearMax = null, hasPreviousMonth = false;
    for (const workout of before) {
      if (workout.date > today || !workout.date.startsWith(year)) continue;
      const inMonth = workout.date.startsWith(month);
      if (!inMonth) hasPreviousMonth = true;
      const meters = totalDistance(workout);
      if (meters === null) continue;
      if (yearMax === null || meters > yearMax) yearMax = meters;
      if (inMonth && (monthMax === null || meters > monthMax)) monthMax = meters;
    }
    if (hasPreviousMonth && yearMax !== null && distance > yearMax) {
      notices.push({ kind: 'longest-year', distance, previousDistance: yearMax });
    } else if (saved.date.startsWith(month) && monthMax !== null && distance > monthMax) {
      notices.push({ kind: 'longest-month', distance, previousDistance: monthMax });
    }
  }
  if (saved.date === today && regularity(before, today).overdue) {
    notices.push({ kind: 'return' });
  }
  return notices;
}

export function achievementHistory(workouts, key, today = dateKey()) {
  const selected = statisticsWorkouts(workouts, 'all', today);
  const events = recordEvents(workouts, key, today);
  const first = events[0]?.result ?? null;
  const best = events.at(-1)?.result ?? null;
  return { first, best, improvementCs: first ? first.timeCs - best.timeCs : null,
    events: events.reverse().map(({ result, improvementCs }) => ({ ...result, improvementCs })),
    daily: dailyPaceSeries(selected, key) };
}

export function periodRecords(history, start, end, previousStart = start) {
  const keys = new Set(timedResults(history.filter(w => w.date >= previousStart && w.date <= end)).map(recordKey));
  const records = [];
  let newRecords = 0, previousRecords = 0;
  for (const key of keys) {
    // Establish the baseline from the entire history before selecting events in the period.
    const events = recordEvents(history, key, end);
    const current = events.filter(event => event.result.date >= start);
    previousRecords += events.filter(({ result }) => result.date >= previousStart && result.date < start).length;
    if (!current.length) continue;
    newRecords += current.length;
    const previousBestCs = current[0].previousTimeCs;
    const best = current.at(-1).result;
    records.push({ ...best, previousBestCs, eventCount: current.length,
      improvementCs: previousBestCs === null ? null : previousBestCs - best.timeCs });
  }
  records.sort((a, b) => a.distance - b.distance || a.style.localeCompare(b.style));
  return { records, newRecords, previousRecords };
}
