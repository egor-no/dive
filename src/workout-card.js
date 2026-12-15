import { STYLES, dateKey, chronological, totalDistance, exercisesOf, executionSequence,
  personalBests, recordKey, formatCentiseconds } from './domain.js';
import { styleDistances } from './statistics.js';
import { CARD_WIDTH, CARD_HEIGHT, text, techniqueText, line, circle, base, canvasPNG } from './monthly-card.js';

const C = { paper: '#F1EBDD', ink: '#203E50', coral: '#C66A50', blue: '#97B1BB' };
export const STYLE_COLORS = { freestyle: '#203E50', breaststroke: '#C66A50', backstroke: '#779DAE',
  butterfly: '#BFA27C', medley: '#5C7974', mixed: '#9BA5AE', unknown: '#C6BDAE' };
const numeral = '"Arial Black", "Segoe UI", sans-serif';
export const WORKOUT_DESIGNS = {
  paper: { name: 'Paper', header: drawPaper, ...C, accent: C.coral, heading: C.ink, rule: C.ink,
    divider: '#C8C5BA', track: '#DED6C8', styles: STYLE_COLORS },
  night: { name: 'Night', header: drawNight, paper: '#0D2538', ink: '#F5ECD9', accent: '#DEBD82',
    heading: '#DEBD82', rule: '#7894A1', divider: '#3E5A6A', track: '#294353', blue: '#7FA4B7',
    styles: { freestyle: '#80B4C9', breaststroke: '#DEBD82', backstroke: '#6583AB', butterfly: '#D79079',
      medley: '#90B8A8', mixed: '#B0A6C9', unknown: '#D6D0BE' } },
  'avant-garde': { name: 'Avant-garde', header: drawAvantGarde, paper: '#F2E8D3', ink: '#162C40',
    accent: '#B43E2C', heading: '#B43E2C', rule: '#162C40', divider: '#BDB3A2', track: '#D9CFBC', blue: '#657F8D',
    styles: { ...STYLE_COLORS, freestyle: '#162C40', breaststroke: '#B43E2C', backstroke: '#597E96' } },
};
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
  const previous = new Map(personalBests(workouts.filter(item => chronological(item, workout) < 0), today)
    .map(result => [recordKey(result), result]));
  const bests = personalBests([workout], today);
  const records = bests.flatMap(result => {
    const prior = previous.get(recordKey(result));
    return prior && result.timeCs >= prior.timeCs ? [] : [{ ...result,
      previousTimeCs: prior?.timeCs ?? null, improvementCs: prior ? prior.timeCs - result.timeCs : null }];
  });
  return { id, date: workout.date, title: (workout.title || '').trim(), distance: totalDistance(workout),
    exerciseCount: exercises.length, longest: exercises.reduce((max, exercise) => Math.max(max, exercise.distance || 0), 0) || null,
    styles: styleDistances([workout]),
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

function waves(ctx, x, y, width, count = 4, theme = C) {
  for (let i = 0; i < count; i++) {
    ctx.beginPath(); ctx.strokeStyle = i === 0 ? theme.ink : theme.blue; ctx.lineWidth = 3;
    ctx.moveTo(x, y + i * 13);
    ctx.bezierCurveTo(x + width * .3, y - 38 + i * 13, x + width * .65, y + 44 + i * 13, x + width, y + i * 13);
    ctx.stroke();
  }
}

function drawStyles(ctx, data, top, theme) {
  write(ctx, 'КАЖДОМУ СТИЛЮ — СВОИ МЕТРЫ', 64, top, 20, 952, { weight: 500, color: theme.heading });
  const total = data.styles.reduce((sum, item) => sum + item.distance, 0);
  let x = 64;
  ctx.fillStyle = theme.track; ctx.fillRect(x, top + 24, 952, 26);
  for (const item of data.styles) {
    const width = item.distance / total * 952;
    ctx.fillStyle = theme.styles[item.style]; ctx.fillRect(x, top + 24, width, 26); x += width;
  }
  data.styles.forEach((item, index) => {
    const x = 64 + index % 3 * 325, y = top + 87 + Math.floor(index / 3) * 40;
    ctx.fillStyle = theme.styles[item.style]; ctx.fillRect(x, y - 13, 12, 12);
    write(ctx, `${label(item.style)} · ${number(item.distance)} м`, x + 24, y, 20, 286, { weight: 400, color: theme.ink });
  });
  return data.styles.length ? top + 87 + Math.floor((data.styles.length - 1) / 3) * 40 : top + 50;
}

function drawResults(ctx, data, top, theme) {
  write(ctx, data.kind === 'records' ? 'НОВЫЕ ЛИЧНЫЕ РЕКОРДЫ' : 'ЛУЧШИЕ РЕЗУЛЬТАТЫ ТРЕНИРОВКИ', 64, top, 25, 952, { color: theme.heading });
  const visible = data.results.slice(0, 5);
  const overflow = data.results.length > visible.length;
  const rowStep = Math.min(61, (1246 - (overflow ? 28 : 0) - top - 84) / Math.max(1, visible.length - 1));
  visible.forEach((result, index) => {
    const y = top + 50 + index * rowStep;
    write(ctx, `${number(result.distance)} м · ${label(result.style)}`, 64, y, 23, 530, { color: theme.ink });
    if (result.technique) write(ctx, result.technique, 64, y + 24, 18, 530, { weight: 400, color: theme.ink });
    write(ctx, formatCentiseconds(result.timeCs), 1016, y, 31, 366, { align: 'right', color: theme.ink });
    if (data.kind === 'records') write(ctx, result.improvementCs === null ? 'Первый результат' : `Быстрее на ${seconds(result.improvementCs)}`,
      1016, y + 24, 18, 366, { align: 'right', color: theme.accent, weight: 500 });
    line(ctx, 64, y + 34, 1016, y + 34, theme.divider);
  });
  if (overflow) write(ctx, `Ещё ${number(data.results.length - visible.length)} · все результаты в дневнике`, 64, Math.min(top + 362, 1246), 18, 952, { weight: 400, color: theme.ink });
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

function drawFootprint(ctx, data, top, theme) {
  write(ctx, 'ОТПЕЧАТОК ТРЕНИРОВКИ', 64, top, 25, 952, { color: theme.heading });
  write(ctx, 'НАЧАЛО →', 64, top + 41, 17, 400, { weight: 500, color: theme.ink });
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
        line(ctx, x, y - 7, x, y + height + 6, theme.accent, 2);
        previousBlock = item.blockId;
      }
      if (width > 0) {
        ctx.fillStyle = theme.styles[item.style]; ctx.fillRect(x, y, width, height);
        for (let lane = 1; lane < 4; lane++) line(ctx, x, y + lane * height / 4, x + width, y + lane * height / 4, '#F1EBDD55');
      }
      x += allotted;
    }
  });
  if (!rows.length) waves(ctx, 64, top + 128, 952, 5, theme);
  const bottom = rows.length ? start + rows.length * height + (rows.length - 1) * gap : top + 200;
  if (footprint.omitted) write(ctx, `Первые ${footprint.items.length} из ${number(footprint.total)} выполнений`, 64, bottom + 24 + 17, 16, 650, { weight: 400, color: theme.ink });
  write(ctx, '→ КОНЕЦ', 1016, bottom + 24 + 17, 17, 240, { align: 'right', weight: 500, color: theme.ink });
}

function drawPaper(ctx, data, date) {
  write(ctx, date, 1016, 87, 23, 610, { align: 'right', weight: 500 });
  line(ctx, 64, 121, 1016, 121, C.ink);
  if (data.title) techniqueText(ctx, data.title, 64, 208, 47, 625, 2, 57, { color: C.ink, weight: 600 });
  const offset = data.title ? 0 : -152;
  circle(ctx, 883, 222, 74, C.coral);
  waves(ctx, 719, 268, 297);
  write(ctx, 'МОЯ ДИСТАНЦИЯ · МЕТРЫ', 64, 356 + offset, 22, 625, { weight: 500 });
  write(ctx, data.distance === null ? '—' : number(data.distance), 54, 514 + offset, 172, data.title ? 962 : 625, { family: numeral, weight: 900 });
  write(ctx, `Заданий · ${number(data.exerciseCount)}`, 64, 576 + offset, 30, 400);
  write(ctx, `${data.longest === null ? '—' : number(data.longest) + ' м'} · длиннейший отрезок`, 1016, 576 + offset, 26, 520, { align: 'right', weight: 500 });
  line(ctx, 64, 656 + offset, 1016, 656 + offset, C.ink);
  return 720 + offset;
}

function drawNight(ctx, data, date, { ink, accent, blue, divider }) {
  write(ctx, date, 1016, 87, 23, 360, { color: accent, align: 'right', weight: 500 });
  line(ctx, 364, 78, 630, 78, divider);
  circle(ctx, 630, 78, 4, accent);

  const cx = 344, cy = 363;
  for (const radius of [192, 200, 212, 228, 247, 270]) {
    circle(ctx, cx, cy, radius, radius === 212 ? accent : radius === 247 ? blue : divider, true, 1.5);
  }
  for (const [radius, start, end] of [[270, -.97, -.34], [228, 1.94, 2.87], [200, 3.48, 4.02]]) {
    ctx.beginPath(); ctx.strokeStyle = accent; ctx.lineWidth = 3;
    ctx.arc(cx, cy, radius, start, end); ctx.stroke();
  }
  circle(ctx, cx + 270 * Math.cos(-.97), cy + 270 * Math.sin(-.97), 15, accent);
  circle(ctx, cx + 228 * Math.cos(2.87), cy + 228 * Math.sin(2.87), 6, ink);
  write(ctx, 'МОЯ ДИСТАНЦИЯ', cx, 267, 19, 263, { color: accent, align: 'center', weight: 500 });
  write(ctx, data.distance === null ? '—' : number(data.distance), cx, 401, 145, 333,
    { family: numeral, color: ink, align: 'center', weight: 900 });
  write(ctx, 'МЕТРЫ', cx, 462, 20, 220, { color: accent, align: 'center', weight: 500 });

  if (data.title) techniqueText(ctx, data.title, 659, 174, 32, 357, 2, 38, { color: ink });
  const countY = data.title ? 328 : 273;
  write(ctx, number(data.exerciseCount), 1016, countY, 102, 260, { family: 'Georgia, serif', color: ink, align: 'right' });
  write(ctx, 'ЗАДАНИЙ', 1016, countY + 38, 20, 280, { color: accent, align: 'right', weight: 500 });
  line(ctx, 659, countY - 24, 738, countY - 24, accent);
  circle(ctx, 659, countY - 24, 4, accent);
  const longestY = data.title ? 496 : 459;
  write(ctx, data.longest === null ? '—' : number(data.longest) + ' м', 657, longestY, 68, 359, { color: ink });
  write(ctx, 'ДЛИННЕЙШИЙ ОТРЕЗОК', 659, longestY + 40, 20, 357, { color: accent, weight: 500 });
  for (let i = 0; i < 5; i++) {
    const y = 582 + i * 10;
    ctx.beginPath(); ctx.strokeStyle = i === 0 ? accent : divider; ctx.lineWidth = 1.5;
    ctx.moveTo(540 + i * 23, y);
    ctx.bezierCurveTo(719, y - 53, 857, y + 52, 1080, y - 14); ctx.stroke();
  }
  return 680;
}

function drawAvantGarde(ctx, data, date, { ink, paper, accent }) {
  write(ctx, date, 1016, data.title ? 57 : 87, 22, 580, { color: accent, align: 'right', weight: 800 });
  if (data.title) techniqueText(ctx, data.title, 1016, 92, 27, 610, 2, 31, { color: ink, align: 'right' });
  write(ctx, 'В воду!', 58, 237, 121, 433, { color: accent, family: numeral, weight: 900 });

  circle(ctx, 887, 305, 161, accent);
  circle(ctx, 872, 319, 169, ink, true, 2);
  write(ctx, number(data.exerciseCount), 887, 319, 120, 256, { color: paper, family: numeral, weight: 900, align: 'center' });
  write(ctx, 'ЗАДАНИЙ', 887, 364, 23, 244, { color: paper, align: 'center', weight: 800 });

  ctx.save(); ctx.translate(82, 543); ctx.rotate(-.27);
  write(ctx, data.distance === null ? '—' : number(data.distance) + ' м', 0, 0, 215, 640, { color: ink, family: numeral, weight: 900 });
  ctx.fillStyle = accent; ctx.fillRect(-108, 25, 785, 19);
  line(ctx, -108, 55, 677, 55, ink, 3);
  ctx.restore();

  ctx.beginPath(); ctx.moveTo(0, 630); ctx.lineTo(1080, 366); ctx.lineTo(1080, 630);
  ctx.fillStyle = ink; ctx.fill();
  for (let x = 165; x <= 538; x += 14) {
    const height = x * 264 / 1080;
    line(ctx, x, 630 - height, x - height * .58, 630, paper, 2);
  }
  write(ctx, data.longest === null ? '—' : number(data.longest) + ' м', 1016, 545, 76, 332,
    { color: paper, family: numeral, weight: 900, align: 'right' });
  write(ctx, 'ДЛИННЕЙШИЙ ОТРЕЗОК', 1016, 588, 22, 340, { color: paper, align: 'right', weight: 700 });
  ctx.fillStyle = accent; ctx.fillRect(0, 630, 260, 11);
  return 682;
}

export function renderWorkoutCard(canvas, data, logo, design = 'paper') {
  if (!Object.hasOwn(WORKOUT_DESIGNS, design)) throw new Error('Выберите оформление карточки.');
  const theme = WORKOUT_DESIGNS[design];
  canvas.width = CARD_WIDTH; canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает создание карточки.');
  base(ctx, theme.paper, theme.ink);
  ctx.drawImage(logo, 64, 44, 64, 64);
  write(ctx, 'нырок.', 146, 94, 49, 230, { color: theme.ink, family: 'Georgia, serif', italic: true, weight: 700 });
  const date = new Date(`${data.date}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  const stylesTop = theme.header(ctx, data, date.toLocaleUpperCase('ru-RU'), theme);
  const legendBottom = drawStyles(ctx, data, stylesTop, theme);
  line(ctx, 64, legendBottom + 24, 1016, legendBottom + 24, theme.rule);
  const lowerTop = legendBottom + 61;
  if (data.kind === 'footprint') drawFootprint(ctx, data, lowerTop, theme); else drawResults(ctx, data, lowerTop, theme);
  line(ctx, 64, 1270, 1016, 1270, theme.rule);
  write(ctx, 'ЛИЧНЫЙ ДНЕВНИК ПЛАВАНИЯ / В СВОЁМ РИТМЕ', 64, 1310, 18, 952, { weight: 500, color: theme.ink });
}

export async function workoutCardPNG(canvas, getWorkouts, id, design = 'paper') {
  const [, logo] = await Promise.all([document.fonts.ready, loadWorkoutCardLogo()]);
  const data = workoutCardData(getWorkouts(), id);
  renderWorkoutCard(canvas, data, logo, design);
  const blob = await canvasPNG(canvas);
  const suffix = design === 'paper' ? '' : `-${design}`;
  return { blob, data, filename: `nyrok-workout-${data.date}-${id}${suffix}.png` };
}
