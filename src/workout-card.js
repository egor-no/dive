import { STYLES, dateKey, chronological, totalDistance, blockDistance, exercisesOf, executionSequence,
  personalBests, recordKey, formatCentiseconds } from './domain.js';
import { CARD_WIDTH, CARD_HEIGHT, text, techniqueText, line, circle, base, canvasPNG } from './monthly-card.js';

const C = { paper: '#F1EBDD', ink: '#203E50', coral: '#C66A50', blue: '#97B1BB' };
export const STYLE_COLORS = { freestyle: '#203E50', breaststroke: '#C66A50', backstroke: '#779DAE',
  butterfly: '#BFA27C', medley: '#5C7974', mixed: '#9BA5AE', unknown: '#C6BDAE' };
const number = value => new Intl.NumberFormat('ru-RU').format(value);
const label = style => STYLES[style] || 'Стиль не указан';
const write = (ctx, value, x, y, size, width, options = {}) => text(ctx, value, x, y, size, width, { color: C.ink, ...options });
const seconds = cs => `${Math.floor(cs / 100)},${String(cs % 100).padStart(2, '0')} с`;
let logoPromise;
export function loadWorkoutCardLogo() {
  return logoPromise ??= new Promise((resolve, reject) => {
    const logo = new Image(64, 64);
    logo.onload = () => resolve(logo);
    logo.onerror = () => reject(new Error('Не удалось загрузить логотип. Откройте карточку ещё раз.'));
    logo.src = new URL('./nyrok-logo.svg', import.meta.url).href;
  }).catch(error => { logoPromise = null; throw error; });
}

// Saved workouts are visits, including the historical PLANNED status. No draft is passed here.
export const canShareWorkout = (workout, today = dateKey()) => Boolean(workout && workout.date <= today);

export function workoutCardData(workouts, id, today = dateKey()) {
  const workout = workouts.find(item => item.id === id);
  if (!canShareWorkout(workout, today)) throw new Error('Сохранённая тренировка за эту дату недоступна.');
  const exercises = exercisesOf(workout);
  const styles = new Map();
  const addStyle = (style, distance) => {
    if (distance > 0) styles.set(style, (styles.get(style) || 0) + distance);
  };
  for (const block of workout.blocks) for (const exercise of block.exercises) {
    addStyle(exercise.style, blockDistance({ rounds: block.rounds, exercises: [exercise] }));
  }
  if (!workout.blocks.length) addStyle(workout.style || 'unknown', workout.distance);
  const previous = new Map(personalBests(workouts.filter(item => chronological(item, workout) < 0))
    .map(result => [recordKey(result), result]));
  const bests = personalBests([workout]);
  const records = bests.flatMap(result => {
    const prior = previous.get(recordKey(result));
    return prior && result.timeCs >= prior.timeCs ? [] : [{ ...result,
      previousTimeCs: prior?.timeCs ?? null, improvementCs: prior ? prior.timeCs - result.timeCs : null }];
  });
  return { id, date: workout.date, title: (workout.title || '').trim(), distance: totalDistance(workout),
    exerciseCount: exercises.length, longest: exercises.reduce((max, exercise) => Math.max(max, exercise.distance || 0), 0) || null,
    styles: [...styles].map(([style, distance]) => ({ style, distance })),
    kind: records.length ? 'records' : bests.length ? 'bests' : 'footprint',
    results: records.length ? records : bests, blocks: workout.blocks };
}

// Bound only the drawing, not totals or the source sequence. Very large plans retain an explicit overflow count.
export function workoutFootprint(blocks, limit = 10000) {
  const total = blocks.reduce((sum, block) => sum + block.rounds * block.exercises.reduce((n, e) => n + (e.repeats ?? 1), 0), 0);
  const items = [];
  outer: for (const [blockIndex, block] of blocks.entries()) {
    if (!block.exercises.length) continue;
    const exercises = new Map(block.exercises.map(exercise => [exercise.id, exercise]));
    for (const execution of executionSequence(block)) {
      if (items.length >= limit) break outer;
      items.push({ ...execution, blockId: block.id, blockIndex, style: exercises.get(execution.exerciseId).style });
    }
  }
  return { items, total, omitted: total - items.length };
}

function waves(ctx, x, y, width, count = 4) {
  for (let i = 0; i < count; i++) {
    ctx.beginPath(); ctx.strokeStyle = i === 0 ? C.ink : C.blue; ctx.lineWidth = 3;
    ctx.moveTo(x, y + i * 13);
    ctx.bezierCurveTo(x + width * .3, y - 38 + i * 13, x + width * .65, y + 44 + i * 13, x + width, y + i * 13);
    ctx.stroke();
  }
}

function drawStyles(ctx, data, top) {
  write(ctx, 'КАЖДОМУ СТИЛЮ — СВОИ МЕТРЫ', 64, top, 20, 952, { weight: 500 });
  const total = data.styles.reduce((sum, item) => sum + item.distance, 0);
  let x = 64;
  ctx.fillStyle = '#DED6C8'; ctx.fillRect(x, top + 24, 952, 26);
  for (const item of data.styles) {
    const width = item.distance / total * 952;
    ctx.fillStyle = STYLE_COLORS[item.style]; ctx.fillRect(x, top + 24, width, 26); x += width;
  }
  data.styles.forEach((item, index) => {
    const x = 64 + index % 3 * 325, y = top + 87 + Math.floor(index / 3) * 40;
    ctx.fillStyle = STYLE_COLORS[item.style]; ctx.fillRect(x, y - 13, 12, 12);
    write(ctx, `${label(item.style)} · ${number(item.distance)} м`, x + 24, y, 20, 286, { weight: 400 });
  });
  return data.styles.length ? top + 87 + Math.floor((data.styles.length - 1) / 3) * 40 : top + 50;
}

function drawResults(ctx, data, top) {
  write(ctx, data.kind === 'records' ? 'НОВЫЕ ЛИЧНЫЕ РЕКОРДЫ' : 'ЛУЧШИЕ РЕЗУЛЬТАТЫ ТРЕНИРОВКИ', 64, top, 25, 952);
  const visible = data.results.slice(0, 5);
  const overflow = data.results.length > visible.length;
  const rowStep = Math.min(61, (1246 - (overflow ? 28 : 0) - top - 84) / Math.max(1, visible.length - 1));
  visible.forEach((result, index) => {
    const y = top + 50 + index * rowStep;
    write(ctx, `${number(result.distance)} м · ${label(result.style)}`, 64, y, 23, 530);
    if (result.technique) write(ctx, result.technique, 64, y + 24, 18, 530, { weight: 400 });
    write(ctx, formatCentiseconds(result.timeCs), 1016, y, 31, 366, { align: 'right' });
    if (data.kind === 'records') write(ctx, result.improvementCs === null ? 'Первый результат' : `Быстрее на ${seconds(result.improvementCs)}`,
      1016, y + 24, 18, 366, { align: 'right', color: C.coral, weight: 500 });
    line(ctx, 64, y + 34, 1016, y + 34, '#C8C5BA');
  });
  if (overflow) write(ctx, `Ещё ${number(data.results.length - visible.length)} · все результаты в дневнике`, 64, Math.min(top + 362, 1246), 18, 952, { weight: 400 });
}

export function footprintRows(items, capacity = items.reduce((max, item) => Math.max(max, item.distance || 0), 1500)) {
  if (!items.length) return [];
  const rows = [[]]; let length = 0;
  for (const item of items) {
    if (rows.at(-1).length && length + (item.distance || 0) > capacity) { rows.push([]); length = 0; }
    rows.at(-1).push(item); length += item.distance || 0;
  }
  return rows;
}

function drawFootprint(ctx, data, top) {
  write(ctx, 'ОТПЕЧАТОК ТРЕНИРОВКИ', 64, top, 25, 952);
  write(ctx, 'НАЧАЛО →', 64, top + 41, 17, 400, { weight: 500 });
  const footprint = workoutFootprint(data.blocks);
  const capacity = data.blocks.reduce((max, block) => block.exercises.reduce((value, exercise) => Math.max(value, exercise.distance || 0), max), 1500);
  const rows = footprintRows(footprint.items, capacity);
  const scale = 952 / capacity;
  const start = top + 60;
  // Reserve a 24 px gap before the caption, its text height, and 24 px before the footer.
  const available = 1270 - 24 - 17 - 24 - start;
  const preferredHeight = rows.length === 1 ? 140 : rows.length === 2 ? 114 : 100;
  const gap = rows.length > 1 ? Math.min(12, available / (rows.length * 4)) : 0;
  const height = Math.min(preferredHeight, (available - gap * Math.max(0, rows.length - 1)) / Math.max(1, rows.length));
  let previousBlock = null;
  rows.forEach((row, index) => {
    const y = start + index * (height + gap); let x = 64;
    for (const item of row) {
      const allotted = (item.distance || 0) * scale;
      const width = allotted - Math.min(3, allotted * .2);
      if (item.blockId !== previousBlock) {
        line(ctx, x, y - 7, x, y + height + 6, C.coral, 2);
        previousBlock = item.blockId;
      }
      if (width > 0) {
        ctx.fillStyle = STYLE_COLORS[item.style]; ctx.fillRect(x, y, width, height);
        for (let lane = 1; lane < 4; lane++) line(ctx, x, y + lane * height / 4, x + width, y + lane * height / 4, '#F1EBDD55');
      }
      x += allotted;
    }
  });
  if (!rows.length) waves(ctx, 64, top + 128, 952, 5);
  const bottom = rows.length ? start + rows.length * height + (rows.length - 1) * gap : top + 200;
  if (footprint.omitted) write(ctx, `Первые ${footprint.items.length} из ${number(footprint.total)} выполнений`, 64, bottom + 24 + 17, 16, 650, { weight: 400 });
  write(ctx, '→ КОНЕЦ', 1016, bottom + 24 + 17, 17, 240, { align: 'right', weight: 500 });
}

export function renderWorkoutCard(canvas, data, logo) {
  canvas.width = CARD_WIDTH; canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает создание карточки.');
  base(ctx, C.paper, C.ink);
  ctx.drawImage(logo, 64, 44, 64, 64);
  write(ctx, 'нырок.', 146, 94, 49, 230, { family: 'Georgia, serif', italic: true, weight: 700 });
  const date = new Date(`${data.date}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  write(ctx, date.toLocaleUpperCase('ru-RU'), 1016, 87, 23, 610, { align: 'right', weight: 500 });
  line(ctx, 64, 121, 1016, 121, C.ink);
  if (data.title) techniqueText(ctx, data.title, 64, 208, 47, 625, 2, 57, { color: C.ink, weight: 600 });
  const offset = data.title ? 0 : -152;
  circle(ctx, 883, 222, 74, C.coral);
  waves(ctx, 719, 268, 297);
  write(ctx, 'МОЯ ДИСТАНЦИЯ · МЕТРЫ', 64, 356 + offset, 22, 625, { weight: 500 });
  write(ctx, data.distance === null ? '—' : number(data.distance), 54, 514 + offset, 172, data.title ? 962 : 625, { family: '"Arial Black", "Segoe UI", sans-serif', weight: 900 });
  write(ctx, `Заданий · ${number(data.exerciseCount)}`, 64, 576 + offset, 30, 400);
  write(ctx, `${data.longest === null ? '—' : number(data.longest) + ' м'} · длиннейший отрезок`, 1016, 576 + offset, 26, 520, { align: 'right', weight: 500 });
  line(ctx, 64, 656 + offset, 1016, 656 + offset, C.ink);
  const legendBottom = drawStyles(ctx, data, 720 + offset);
  line(ctx, 64, legendBottom + 24, 1016, legendBottom + 24, C.ink);
  const lowerTop = legendBottom + 61;
  if (data.kind === 'footprint') drawFootprint(ctx, data, lowerTop); else drawResults(ctx, data, lowerTop);
  line(ctx, 64, 1270, 1016, 1270, C.ink);
  write(ctx, 'ЛИЧНЫЙ ДНЕВНИК ПЛАВАНИЯ / В СВОЁМ РИТМЕ', 64, 1310, 18, 952, { weight: 500 });
}

export async function workoutCardPNG(canvas, getWorkouts, id) {
  const [, logo] = await Promise.all([document.fonts.ready, loadWorkoutCardLogo()]);
  const data = workoutCardData(getWorkouts(), id);
  renderWorkoutCard(canvas, data, logo);
  const blob = await canvasPNG(canvas);
  return { blob, data, filename: `nyrok-workout-${data.date}-${id}.png` };
}
