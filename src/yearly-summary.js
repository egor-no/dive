import { dateKey, validDate } from './domain.js';
import { reportSummary } from './report-summary.js';

export function yearlyReport(workouts, year, today = dateKey()) {
  const start = `${year}-01-01`;
  if (!validDate(start) || start > today) throw new Error('Выберите текущий или прошедший год.');
  const end = today < `${year}-12-31` ? today : `${year}-12-31`;
  const previousStart = `${Number(year) - 1}-01-01`;
  const months = Array.from({ length: 12 }, (_, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`;
    const future = key > today.slice(0, 7);
    return { key, count: future ? null : 0, distance: future ? null : 0, future };
  });
  const { summary } = reportSummary(workouts, { start, end, previousStart, months });
  return { year, end, months, ...summary };
}
