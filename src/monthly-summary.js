import { dateKey, validDate, monthKey } from './domain.js';
import { reportSummary } from './report-summary.js';

export function monthLastDay(month) {
  if (!validDate(`${month}-01`)) throw new Error('Выберите корректный месяц и год.');
  const [year, number] = month.split('-').map(Number);
  return dateKey(new Date(year, number, 0, 12));
}

export function latestSummaryMonth(today = dateKey()) {
  const month = today.slice(0, 7);
  return today === monthLastDay(month) ? month : monthKey(-1, today);
}

export function isSummaryMonthAvailable(month, today = dateKey()) {
  return validDate(`${month}-01`) && monthLastDay(month) <= today;
}

export function assertSummaryMonthAvailable(month, today = dateKey()) {
  if (!isSummaryMonthAvailable(month, today)) {
    throw new Error('Итоги доступны с последнего календарного дня месяца. Выберите завершённый месяц.');
  }
}

export function summaryAnnouncementMonth(workouts, today = dateKey()) {
  const day = Number(today.slice(8, 10));
  if (day < 1 || day > 7) return null;
  const previousMonth = monthKey(-1, today);
  return workouts.some(workout => workout.date.slice(0, 7) === previousMonth) ? previousMonth : null;
}

function monthData(workouts, month, today, details) {
  assertSummaryMonthAvailable(month, today);
  const start = `${month}-01`;
  const previousMonth = monthKey(-1, start);
  const { summary, previousDistance } = reportSummary(workouts, {
    start, end: monthLastDay(month), previousStart: `${previousMonth}-01`, details,
  });
  return { month, ...summary, previousMonth, previousDistance,
    distanceChangePercent: previousDistance > 0 ? (summary.distance - previousDistance) / previousDistance * 100 : null,
  };
}

export function monthlySummary(workouts, month, today = dateKey()) {
  return monthData(workouts, month, today, false);
}

export function monthlyReport(workouts, month, today = dateKey()) {
  return monthData(workouts, month, today, true);
}
