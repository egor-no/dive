import { assertSummaryMonthAvailable, monthlyReport } from './monthly-summary.js';
import { STYLES } from './domain.js';

export const CARD_DESIGNS = ['paper', 'night', 'avant-garde'];
export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1350;
const C = { paper: '#F3EFE4', ink: '#203B4D', coral: '#C75C48', blue: '#9FB7BE' };
const sans = '"Segoe UI", Arial, sans-serif';
const serif = 'Georgia, "Times New Roman", serif';
const numeral = '"Arial Black", "Segoe UI", Arial, sans-serif';
const number = (value, decimals = 0) => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: decimals }).format(value);
export const summaryMonthLabel = month => new Date(`${month}-01T12:00:00`).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', '');
export function summaryComparison(data) {
  if (data.distanceChangePercent === null) return '';
  const value = data.distanceChangePercent;
  if (value === 0) return 'Та же дистанция, что и месяцем раньше';
  const magnitude = Math.abs(value);
  const percent = magnitude < 0.1 ? '<0,1' : number(magnitude, 1);
  return `${value > 0 ? '+' : '−'}${percent}% дистанции к прошлому месяцу`;
}

export function text(ctx, value, x, y, size, width, options = {}) {
  ctx.save();
  ctx.fillStyle = options.color || C.ink;
  ctx.textAlign = options.align || 'left';
  ctx.textBaseline = 'alphabetic';
  const font = px => `${options.italic ? 'italic ' : ''}${options.weight || 600} ${px}px ${options.family || sans}`;
  ctx.font = font(size);
  const measured = ctx.measureText(String(value)).width;
  if (measured > width) ctx.font = font(size * width / measured);
  ctx.fillText(String(value), x, y);
  ctx.restore();
}
function favoriteLabels(favorite) {
  const few = favorite.count % 10 >= 2 && favorite.count % 10 <= 4 && !(favorite.count % 100 >= 12 && favorite.count % 100 <= 14);
  return { title: `${number(favorite.distance)} м · ${STYLES[favorite.style]}`, technique: favorite.technique,
    totals: `${number(favorite.count)} ${few ? 'раза' : 'раз'}` };
}
const longestLabel = data => data.longestWorkout ? `${number(data.longestWorkout.distance)} м` : '—';
// Keep the full technique, including long words, within each design's reserved area.
export function techniqueText(ctx, value, x, y, size, width, maxLines, lineHeight, options = {}) {
  if (!value) return 0;
  let lines;
  ctx.save();
  do {
    ctx.font = `400 ${size}px ${sans}`;
    lines = [''];
    for (const word of value.split(/\s+/)) {
      const current = lines.at(-1);
      const joined = current ? `${current} ${word}` : word;
      if (ctx.measureText(joined).width <= width) lines[lines.length - 1] = joined;
      else {
        if (current) lines.push('');
        for (const letter of word) {
          if (lines.at(-1) && ctx.measureText(lines.at(-1) + letter).width > width) lines.push('');
          lines[lines.length - 1] += letter;
        }
      }
    }
    if (lines.length <= maxLines || size <= 1) break;
    size--;
  } while (true);
  ctx.restore();
  lines.forEach((value, index) => text(ctx, value, x, y + index * lineHeight, size, width, { ...options, weight: 400 }));
  return lines.length;
}
export function line(ctx, x1, y1, x2, y2, color = C.ink, width = 1) {
  ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = width;
  ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
}
export function circle(ctx, x, y, radius, color, stroke = false, width = 1) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (stroke) { ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(); }
  else { ctx.fillStyle = color; ctx.fill(); }
}
export function base(ctx, color, grain) {
  ctx.fillStyle = color; ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  // A fixed sequence makes the paper grain deterministic and independent of data.
  let seed = 1970;
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
  ctx.save(); ctx.fillStyle = grain; ctx.globalAlpha = 0.07;
  for (let i = 0; i < 6500; i++) ctx.fillRect(next() * CARD_WIDTH, next() * CARD_HEIGHT, 1 + next() * 1.5, 1);
  ctx.restore();
}
function masthead(ctx, data, logo, color, rule = color) {
  if (logo) ctx.drawImage(logo, 64, 44, 64, 64);
  text(ctx, 'нырок.', logo ? 146 : 64, 94, 49, 230, { family: serif, italic: true, weight: 700, color });
  text(ctx, summaryMonthLabel(data.month).toLocaleUpperCase('ru-RU'), 1016, 87, 25, 575, { align: 'right', color, weight: 500 });
  line(ctx, 64, 121, 1016, 121, rule);
}

// PAPER: an open, asymmetric magazine cover with staggered editorial captions.
function drawPaper(ctx, data, logo) {
  base(ctx, C.paper, C.ink);
  masthead(ctx, data, logo, C.ink);
  text(ctx, 'МЕСЯЦ', 64, 233, 91, 560, { weight: 800 });
  text(ctx, 'в воде.', 64, 330, 108, 540, { family: serif, italic: true });
  circle(ctx, 860, 268, 102, C.coral);
  for (let i = 0; i < 4; i++) {
    ctx.beginPath(); ctx.strokeStyle = C.ink; ctx.lineWidth = 2;
    ctx.moveTo(675, 324 + i * 15);
    ctx.bezierCurveTo(780, 255 + i * 15, 887, 405 + i * 15, 1016, 319 + i * 15); ctx.stroke();
  }
  text(ctx, 'ДИСТАНЦИЯ · МЕТРЫ', 66, 426, 23, 850, { weight: 500 });
  text(ctx, number(data.distance), 52, 602, 206, 963, { family: numeral, weight: 900 });
  line(ctx, 64, 639, 1016, 639);
  text(ctx, number(data.trainingCount), 64, 771, 111, 280, { family: numeral, weight: 800 });
  text(ctx, 'ТРЕНИРОВОК', 68, 814, 23, 280, { weight: 500 });
  line(ctx, 405, 682, 405, 931, C.blue);
  text(ctx, `${number(data.averageDistance, 1)} м`, 436, 886, 78, 565, { weight: 700 });
  text(ctx, 'В СРЕДНЕМ ЗА ТРЕНИРОВКУ', 438, 927, 21, 565, { weight: 500 });
  text(ctx, longestLabel(data), 746, 739, 64, 270, { weight: 700 });
  text(ctx, 'САМАЯ ДЛИННАЯ', 748, 776, 18, 268, { weight: 500 });
  text(ctx, 'ТРЕНИРОВКА', 748, 800, 18, 268, { weight: 500 });
  if (data.favorite) {
    const favorite = favoriteLabels(data.favorite);
    line(ctx, 64, 974, 124, 974, C.coral, 2);
    text(ctx, 'ЛЮБИМАЯ ДИСТАНЦИЯ', 145, 980, 19, 440, { weight: 500, color: C.coral });
    text(ctx, favorite.title, 64, 1030, 37, 535, { family: serif });
    techniqueText(ctx, favorite.technique, 64, 1066, 22, 535, 3, 28);
    text(ctx, favorite.totals, 64, favorite.technique ? 1180 : 1090, 26, 535, { weight: 500 });
  } else {
    for (let i = 0; i < 5; i++) {
      ctx.beginPath(); ctx.strokeStyle = i === 0 ? C.coral : C.blue; ctx.lineWidth = 12;
      ctx.moveTo(64, 1007 + i * 29);
      ctx.bezierCurveTo(190, 930 + i * 29, 310, 1117 + i * 29, 507, 1020 + i * 29); ctx.stroke();
    }
  }
  text(ctx, number(data.newRecords), 685, 1085, 122, 330, { family: serif, italic: true, color: C.coral });
  text(ctx, 'НОВЫХ ЛИЧНЫХ', 687, 1129, 21, 330, { weight: 500 });
  text(ctx, 'РЕКОРДОВ', 687, 1159, 21, 330, { weight: 500 });
  line(ctx, 64, 1210, 1016, 1210);
  text(ctx, summaryComparison(data) || 'Больше воды. Меньше суеты.', 64, 1255, 25, 950, { weight: 400 });
  text(ctx, 'ЛИЧНЫЙ ДНЕВНИК ПЛАВАНИЯ / В СВОЁМ РИТМЕ', 64, 1300, 17, 950, { weight: 500 });
}

// NIGHT: a central orbit and two satellites above the water line.
function drawNight(ctx, data, logo) {
  const cream = '#F5ECD9', gold = '#DEBD82', blue = '#7FA4B7', dim = '#36566C';
  base(ctx, '#0B2135', cream);
  masthead(ctx, data, logo, cream, dim);
  text(ctx, 'МЕСЯЦ В ВОДЕ', 64, 207, 57, 620, { color: cream, weight: 700 });
  const arc = (x, y, r, from, to, color, width = 1.5) => {
    ctx.beginPath(); ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.arc(x, y, r, from, to); ctx.stroke();
  };
  const cx = 415, cy = 619;
  for (const radius of [297, 306, 320, 340, 365, 394]) {
    circle(ctx, cx, cy, radius, radius === 320 ? '#AF966A' : radius === 365 ? blue : dim, true, 1.5);
  }
  for (const [r, start, end, dot] of [[394, -1.08, -.38, 11], [340, 1.76, 2.57, 8], [306, 3.48, 4.14, 5]]) {
    arc(cx, cy, r, start, end, gold, 3);
    const x = cx + r * Math.cos(start), y = cy + r * Math.sin(start);
    circle(ctx, x, y, dot, gold);
    circle(ctx, x, y, dot + 7, gold, true);
  }
  for (const [x, y, r] of [[81, 325, 3], [198, 273, 2], [703, 181, 4], [994, 550, 3],
    [889, 709, 4], [952, 678, 2], [92, 881, 4], [551, 959, 3], [994, 1177, 2]]) {
    circle(ctx, x, y, r, gold);
    if (r === 4) {
      line(ctx, x - 12, y, x + 12, y, gold);
      line(ctx, x, y - 12, x, y + 12, gold);
    }
  }

  const centered = { color: cream, align: 'center' };
  const caption = { color: gold, weight: 500, align: 'center' };
  const distanceY = data.favorite ? 563 : 636;
  text(ctx, number(data.distance), cx, distanceY, 153, data.favorite ? 476 : 536, { ...centered, family: numeral, weight: 900 });
  text(ctx, 'МЕТРОВ ЗА МЕСЯЦ', cx, distanceY + 55, 23, 432, caption);
  if (data.favorite) {
    const favorite = favoriteLabels(data.favorite);
    line(ctx, cx - 112, 655, cx - 15, 655, blue);
    line(ctx, cx + 15, 655, cx + 112, 655, blue);
    circle(ctx, cx, 655, 5, gold);
    text(ctx, 'ЛЮБИМАЯ ДИСТАНЦИЯ', cx, 704, 19, 420, caption);
    text(ctx, favorite.title, cx, 748, 36, 444, centered);
    const lines = techniqueText(ctx, favorite.technique, cx, 778, 21, 338, 4, 23, centered);
    text(ctx, favorite.totals, cx, lines ? 822 + (lines - 1) * 23 : 792, 24, 210, caption);
  }

  arc(898, 341, 128, 3.42, 6.12, blue);
  arc(898, 341, 138, 4.08, 5.42, gold, 2);
  circle(ctx, 898, 203, 7, gold);
  text(ctx, number(data.trainingCount), 898, 364, 110, 211, { ...centered, family: serif });
  text(ctx, 'ТРЕНИРОВОК', 898, 409, 20, 225, caption);
  arc(888, 902, 143, 2.98, 6.45, dim, 2);
  arc(888, 902, 134, 4.52, 5.95, gold, 2);
  circle(ctx, 1031, 902, 6, gold);
  text(ctx, number(data.newRecords), 888, 904, 103, 218, { ...centered, family: serif, italic: true, color: gold });
  text(ctx, 'НОВЫХ ЛИЧНЫХ', 888, 949, 19, 222, centered);
  text(ctx, 'РЕКОРДОВ', 888, 976, 19, 222, centered);

  for (let i = 0; i < 5; i++) {
    ctx.beginPath(); ctx.strokeStyle = i === 0 ? gold : dim; ctx.lineWidth = 1.5;
    ctx.moveTo(764 + i * 11, 580 + i * 12);
    ctx.bezierCurveTo(858, 526 + i * 16, 933, 673 + i * 7, 1080, 575 + i * 12); ctx.stroke();
  }
  for (let i = 0; i < 7; i++) {
    ctx.beginPath(); ctx.strokeStyle = i === 1 ? blue : dim; ctx.lineWidth = 1.5;
    ctx.moveTo(0, 955 + i * 8);
    ctx.bezierCurveTo(180, 900 + i * 8, 390, 1041 + i * 8, 666, 1006 + i * 8);
    ctx.bezierCurveTo(875, 980 + i * 9, 941, 1154 + i * 13, 1080, 1102 + i * 12); ctx.stroke();
  }
  text(ctx, `${number(data.averageDistance, 1)} м`, 64, 1112, 67, 320, { color: cream });
  text(ctx, 'В СРЕДНЕМ', 67, 1151, 19, 314, { color: gold, weight: 500 });
  text(ctx, 'ЗА ТРЕНИРОВКУ', 67, 1177, 19, 314, { color: gold, weight: 500 });
  text(ctx, longestLabel(data), 440, 1132, 55, 298, { color: cream });
  text(ctx, 'САМАЯ ДЛИННАЯ', 442, 1167, 18, 296, { color: gold, weight: 500 });
  text(ctx, 'ТРЕНИРОВКА', 442, 1192, 18, 296, { color: gold, weight: 500 });
  line(ctx, 64, 1220, 1016, 1220, dim);
  text(ctx, summaryComparison(data) || 'Вдох. Выдох. Ещё одна дорожка.', 64, 1267, 25, 950, { color: cream, weight: 400 });
  text(ctx, 'ЛИЧНЫЙ ДНЕВНИК ПЛАВАНИЯ', 64, 1310, 17, 950, { color: blue, weight: 500 });
}

// AVANT-GARDE: the oblique cut separates the distance disc from the smaller figures.
function drawAvantGarde(ctx, data, logo) {
  const paper = '#F2E8D3', ink = '#162C40', red = '#B43E2C';
  const bold = { family: numeral, weight: 900, color: ink };
  const light = { color: paper, weight: 600 };
  base(ctx, paper, ink);
  masthead(ctx, data, logo, ink);
  ctx.beginPath(); ctx.moveTo(1080, 128); ctx.lineTo(1080, 1350); ctx.lineTo(284, 1350);
  ctx.fillStyle = ink; ctx.fill();
  line(ctx, 1044, 155, 265, 1350, red, 10);

  text(ctx, 'МЕСЯЦ В ВОДЕ', 58, 237, 100, 783, bold);
  for (let x = 862; x < 942; x += 12) line(ctx, x, 237, x + 44, 170, ink, 3);
  line(ctx, 955, 237, 999, 170, red, 12);

  circle(ctx, 358, 595, 306, red);
  circle(ctx, 332, 614, 326, ink, true, 3);
  ctx.save(); ctx.translate(358, 595); ctx.rotate(-.315);
  ctx.fillStyle = ink; ctx.fillRect(-365, -155, 295, 18);
  line(ctx, -365, -163, -70, -163, ink, 3);
  text(ctx, number(data.distance), 0, 24, 177, 530, { ...bold, color: paper, align: 'center' });
  line(ctx, -202, 55, 202, 55, paper, 2);
  text(ctx, 'МЕТРОВ / МОЯ ДИСТАНЦИЯ', 0, 99, 23, 445, { ...light, align: 'center' });
  ctx.restore();

  text(ctx, number(data.trainingCount), 752, 395, 106, 188, { ...bold, align: 'center' });
  text(ctx, 'ТРЕНИРОВОК', 752, 441, 21, 168, { color: ink, weight: 800, align: 'center' });
  circle(ctx, 945, 677, 154, paper, true, 2);
  circle(ctx, 966, 666, 170, red, true, 5);
  text(ctx, number(data.newRecords), 930, 675, 111, 180, { ...bold, color: paper, align: 'center' });
  text(ctx, 'НОВЫХ ЛИЧНЫХ', 930, 721, 20, 206, { ...light, align: 'center' });
  text(ctx, 'РЕКОРДОВ', 930, 748, 20, 206, { ...light, align: 'center' });

  if (data.favorite) {
    const favorite = favoriteLabels(data.favorite);
    text(ctx, 'ЛЮБИМАЯ ДИСТАНЦИЯ', 64, 979, 20, 397, { color: red, weight: 800 });
    text(ctx, favorite.title, 64, 1031, 38, 368, { color: ink, weight: 800 });
    const lines = techniqueText(ctx, favorite.technique, 64, 1066, 22, 308, 4, 24, { color: ink });
    text(ctx, favorite.totals, 64, lines ? 1104 + (lines - 1) * 24 : 1076, 27, 270, { color: ink, weight: 700 });
  } else {
    for (let i = 0; i < 4; i++) {
      line(ctx, 64, 1039 + i * 36, 403 - i * 23, 966 + i * 41, i === 0 ? red : ink, 15);
    }
  }

  text(ctx, `${number(data.averageDistance, 1)} м`, 640, 924, 68, 376, { ...bold, color: paper });
  text(ctx, 'В СРЕДНЕМ', 644, 966, 20, 345, light);
  text(ctx, 'ЗА ТРЕНИРОВКУ', 644, 993, 20, 345, light);
  text(ctx, longestLabel(data), 520, 1104, 62, 346, { ...bold, color: paper });
  text(ctx, 'САМАЯ ДЛИННАЯ', 524, 1145, 20, 340, light);
  text(ctx, 'ТРЕНИРОВКА', 524, 1172, 20, 340, light);
  circle(ctx, 1072, 1110, 110, red);
  for (let x = 877; x < 1074; x += 13) line(ctx, x, 1203, x + 100, 1050, paper, 2);
  line(ctx, 400, 1240, 1016, 1240, paper, 2);
  text(ctx, summaryComparison(data) || 'Каждый метр — часть вашей истории.', 1016, 1301, 25, 616,
    { ...light, align: 'right', weight: 500 });
}

export function renderMonthCard(canvas, data, design = 'paper', logo) {
  assertSummaryMonthAvailable(data.month);
  if (!CARD_DESIGNS.includes(design)) throw new Error('Выберите один из трёх вариантов оформления.');
  canvas.width = CARD_WIDTH; canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Браузер не поддерживает создание карточки. Попробуйте другой браузер.');
  ({ paper: drawPaper, night: drawNight, 'avant-garde': drawAvantGarde })[design](ctx, data, logo);
}

export async function monthCardPNG(canvas, workouts, month, design, logo) {
  // Never trust an old preview or a caller's calculated summary at the export boundary.
  await document.fonts.ready;
  const data = monthlyReport(workouts, month);
  renderMonthCard(canvas, data, design, logo);
  const blob = await canvasPNG(canvas);
  assertSummaryMonthAvailable(month);
  return { blob, data, filename: `nyrok-${month}-${design}.png` };
}

export function canvasPNG(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(value => value ? resolve(value) : reject(new Error('Не удалось создать PNG. Попробуйте скачать ещё раз.')), 'image/png');
  });
}
