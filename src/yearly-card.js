import { STYLES } from './domain.js';
import { CARD_WIDTH, CARD_HEIGHT, canvasPNG, text, techniqueText, circle, line } from './monthly-card.js';
import { WORKOUT_DESIGNS } from './workout-card.js';
import { yearlyReport } from './yearly-summary.js';
import { reportFactText } from './yearly-page.js';

export const YEAR_DESIGNS = { paper: 'Бумага', night: 'Ночь', 'avant-garde': 'Авангард' };
const months = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format;
const plural = new Intl.PluralRules('ru-RU');
const serif = 'Georgia, "Times New Roman", serif';
const heavy = { family: '"Arial Black", "Segoe UI", Arial, sans-serif', weight: 900 };
const center = { align: 'center' };
const right = { align: 'right' };

function brand(ctx, logo, color) {
  if (logo) ctx.drawImage(logo, 64, 40, 58, 58);
  text(ctx, 'нырок.', logo ? 138 : 64, 86, 46, 208, { color, family: serif, weight: 700, italic: true });
}

function waves(ctx, x, y, width, color, count = 4) {
  for (let i = 0; i < count; i++) {
    const top = y + i * 12;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.bezierCurveTo(x + width * .31, top - 47, x + width * .64, top + 50, x + width, top - 4);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function metrics(ctx, data, theme, positions, align = 'left') {
  const items = [
    [number(data.trainingCount), 'ТРЕНИРОВОК'],
    [number(data.newRecords), 'НОВЫХ ЛИЧНЫХ', 'РЕКОРДОВ'],
    [number(data.averageDistance) + ' м', 'В СРЕДНЕМ', 'ЗА ТРЕНИРОВКУ'],
    [data.longestWorkout ? number(data.longestWorkout.distance) + ' м' : '—', 'САМАЯ ДЛИННАЯ', 'ТРЕНИРОВКА'],
  ];
  items.forEach(([value, ...labels], index) => {
    const [x, y, width, size] = positions[index];
    text(ctx, value, x, y, size, width, { color: index === 1 ? theme.accent : theme.ink, weight: 750, align });
    labels.forEach((label, i) => text(ctx, label, x, y + 35 + i * 24, 18, width, { color: theme.ink, weight: 500, align }));
  });
}

function styles(ctx, data, theme, y) {
  text(ctx, 'ДИСТАНЦИЯ ПО СТИЛЯМ', 64, y, 19, 520, { color: theme.heading });
  ctx.fillStyle = theme.track;
  ctx.fillRect(64, y + 17, 952, 20);
  const total = data.styles.reduce((sum, item) => sum + item.distance, 0);
  let start = 64;
  const columns = Math.min(4, data.styles.length);
  data.styles.forEach(({ style, distance }, i) => {
    const share = distance / total;
    ctx.fillStyle = theme.styles[style] || theme.styles.unknown;
    ctx.fillRect(start, y + 17, share * 952, 20);
    start += share * 952;
    const x = 64 + (i % columns) * 952 / columns;
    const baseline = y + 68 + Math.floor(i / columns) * 28;
    ctx.fillRect(x, baseline - 13, 13, 13);
    const percent = share < .001 ? '<0,1' : number(share * 100);
    text(ctx, `${STYLES[style] || 'Стиль не указан'} · ${percent}%`, x + 22, baseline, 19, 952 / columns - 32,
      { color: theme.ink, weight: 400 });
  });
}

function favorite(ctx, item, theme, x, y, width, centered = false) {
  const align = centered ? 'center' : 'left';
  text(ctx, 'ЛЮБИМАЯ ДИСТАНЦИЯ', x, y, 19, width, { color: theme.accent, align });
  const count = item && `${number(item.count)} ${plural.select(item.count) === 'few' ? 'раза' : 'раз'}`;
  const title = item ? `${number(item.distance)} м · ${STYLES[item.style]} · ${count}` : '—';
  text(ctx, title, x, y + 45, 34, width, { color: theme.ink, align, weight: 700 });
  techniqueText(ctx, item?.technique, x, y + 78, 22, width, centered ? 2 : 3, 25, { color: theme.ink, align });
}

function drawPaper(ctx, data, logo, theme, max, fact) {
  const { ink, accent, blue, divider } = theme;
  brand(ctx, logo, ink);
  text(ctx, data.year, 1016, 88, 47, 320, { ...right, color: ink, family: serif });
  line(ctx, 64, 121, 1016, 121, ink);
  text(ctx, 'Год в воде', 60, 225, 98, 635, { family: serif, italic: true, color: ink });
  circle(ctx, 876, 263, 107, accent);
  waves(ctx, 704, 299, 376, ink, 5);
  text(ctx, number(data.distance), 54, 402, 176, 637, { ...heavy, color: ink });
  text(ctx, 'МЕТРОВ ЗА ГОД', 66, 444, 23, 580, { color: ink, weight: 500 });
  line(ctx, 64, 471, 1016, 471, ink);
  metrics(ctx, data, theme, [[64, 550, 180, 68], [282, 550, 174, 68], [490, 550, 225, 56], [766, 550, 250, 56]]);
  for (const x of [260, 468, 742]) line(ctx, x, 499, x, 613, divider);

  text(ctx, 'ПУТЬ ДЛИНОЮ В ГОД', 64, 670, 21, 540, { color: ink });
  if (max) text(ctx, `Максимум · ${number(max)} м`, 1016, 670, 22, 380, { ...right, color: accent });
  for (const y of [697, 747, 797]) line(ctx, 64, y, 1016, y, divider);
  data.months.forEach(({ distance, future }, i) => {
    const x = 64 + (i + .5) * 952 / 12;
    const height = max ? 150 * distance / max : 0;
    ctx.fillStyle = distance === max ? accent : blue;
    if (height) ctx.fillRect(x - 23, 847 - height, 46, height);
    text(ctx, months[i], x, 880, 20, 72, { ...center, color: future ? blue : ink, weight: 500 });
  });
  line(ctx, 64, 847, 1016, 847, ink);
  styles(ctx, data, theme, 932);
  line(ctx, 64, 1055, 1016, 1055, ink);
  favorite(ctx, data.favorite, theme, 64, 1096, 399);
  if (fact) {
    line(ctx, 487, 1080, 487, 1232, divider);
    text(ctx, 'ЗА ПРЕДЕЛАМИ БАССЕЙНА', 516, 1096, 19, 500, { color: accent });
    techniqueText(ctx, fact, 516, 1140, 25, 500, 4, 30, { color: ink });
  }
  line(ctx, 64, 1261, 1016, 1261, ink);
  text(ctx, 'В своём ритме', 64, 1313, 30, 600, { color: ink, family: serif, italic: true });
  waves(ctx, 805, 1291, 211, accent, 2);
}

function star(ctx, x, y, radius, color) {
  line(ctx, x - radius, y, x + radius, y, color, 1.5);
  line(ctx, x, y - radius, x, y + radius, color, 1.5);
  circle(ctx, x, y, radius * .28, color);
}

function drawNight(ctx, data, logo, theme, max, fact) {
  const { paper, ink, accent: gold, blue, divider } = theme;
  brand(ctx, logo, ink);
  text(ctx, 'Год в воде', 540, 87, 47, 364, { ...center, family: serif, italic: true, color: ink });
  text(ctx, data.year, 1016, 86, 45, 210, { ...right, color: gold });

  ctx.save();
  ctx.translate(540, 319);
  ctx.rotate(-.1);
  for (const [rx, ry, color, angle] of [[429, 145, divider, 0], [455, 153, gold, 2.6],
    [510, 167, divider, 5.22], [573, 180, blue, 1.18], [645, 191, divider, 0]]) {
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, 2 * Math.PI);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    if (angle) {
      const x = rx * Math.cos(angle), y = ry * Math.sin(angle);
      circle(ctx, x, y, 12, paper);
      circle(ctx, x, y, 12, gold, true);
      circle(ctx, x, y, 6, gold);
    }
  }
  ctx.restore();
  for (const [x, y, radius] of [[60, 244, 9], [137, 186, 4], [299, 142, 8], [918, 149, 6],
    [1008, 404, 11], [919, 475, 5], [66, 518, 5], [273, 479, 8]]) star(ctx, x, y, radius, gold);
  text(ctx, number(data.distance), 540, 349, 143, 646, { ...heavy, ...center, color: ink });
  text(ctx, 'МЕТРОВ ЗА ГОД', 540, 401, 22, 490, { ...center, color: gold, weight: 500 });

  metrics(ctx, data, theme, [[174, 578, 202, 59], [405, 578, 212, 59], [640, 578, 220, 48], [893, 578, 244, 48]], 'center');
  for (const x of [289, 520, 761]) star(ctx, x, 584, 6, gold);
  line(ctx, 64, 683, 387, 683, divider);
  line(ctx, 693, 683, 1016, 683, divider);
  text(ctx, 'ПУТЬ ДЛИНОЮ В ГОД', 540, 690, 20, 280, { ...center, color: gold });
  data.months.forEach(({ distance, future }, i) => {
    const x = 64 + (i + .5) * 952 / 12;
    const y = 765 + 20 * Math.sin(i * Math.PI / 5);
    if (distance) {
      // The area of each disc, rather than its radius, represents metres.
      circle(ctx, x, y, 36 * Math.sqrt(distance / max), distance === max ? gold : theme.styles.freestyle);
    } else {
      circle(ctx, x, y, 6, future ? divider : blue, true, 2);
    }
    text(ctx, months[i], x, 855, 20, 72, { ...center, color: future ? blue : ink, weight: 500 });
  });
  styles(ctx, data, theme, 914);
  favorite(ctx, data.favorite, theme, 540, 1066, 878, true);
  if (fact) {
    star(ctx, 540, 1193, 8, gold);
    techniqueText(ctx, fact, 540, 1233, 25, 915, 2, 30, { ...center, color: ink });
  }
  waves(ctx, 0, 1290, 360, blue, 3);
  waves(ctx, 720, 1290, 360, blue, 3);
  text(ctx, 'В своём ритме', 540, 1313, 30, 330, { ...center, family: serif, italic: true, color: gold });
}

function drawAvantGarde(ctx, data, logo, theme, max, fact) {
  const { paper, ink, accent: red } = theme;
  brand(ctx, logo, ink);
  circle(ctx, 960, 89, 159, red);
  circle(ctx, 933, 71, 175, ink, true, 3);
  text(ctx, data.year, 926, 113, 69, 190, { ...heavy, ...center, color: paper });
  text(ctx, 'Год в воде', 57, 190, 104, 646, { ...heavy, color: ink });
  for (let x = 456; x < 679; x += 13) line(ctx, x, 90, x + 30, 43, ink, 3);

  ctx.fillStyle = ink;
  ctx.beginPath();
  ctx.moveTo(576, 418); ctx.lineTo(1080, 348);
  ctx.lineTo(1080, 1048); ctx.lineTo(491, 1048);
  ctx.fill();
  ctx.save();
  ctx.translate(0, 310);
  ctx.rotate(-.14);
  ctx.fillStyle = red;
  ctx.fillRect(-60, 0, 1230, 228);
  text(ctx, number(data.distance), 42, 177, 178, 736, { ...heavy, color: paper });
  line(ctx, 818, 43, 818, 185, paper, 3);
  text(ctx, 'МЕТРОВ', 851, 108, 34, 191, { ...heavy, color: paper });
  text(ctx, 'ЗА ГОД', 851, 156, 34, 191, { ...heavy, color: paper });
  line(ctx, -50, 245, 442, 245, ink, 10);
  ctx.restore();

  metrics(ctx, data, theme, [[64, 643, 177, 70], [278, 643, 201, 70],
    [64, 789, 178, 46], [278, 789, 192, 46]]);
  line(ctx, 64, 729, 479, 729, ink);
  line(ctx, 64, 877, 472, 877, ink, 3);
  favorite(ctx, data.favorite, theme, 64, 908, 403);

  text(ctx, 'ПУТЬ ДЛИНОЮ В ГОД', 615, 505, 26, 401, { ...heavy, color: paper });
  data.months.forEach(({ distance, future }, i) => {
    const y = 545 + i * 41;
    text(ctx, months[i], 615, y + 7, 20, 58, { color: future ? '#9FB7BE' : paper });
    line(ctx, 684, y, 1016, y, '#416074');
    if (distance) {
      ctx.fillStyle = distance === max ? '#DF664D' : paper;
      ctx.fillRect(684, y - 10, 332 * distance / max, 20);
    }
  });
  styles(ctx, data, theme, 1080);
  line(ctx, 64, 1200, 1016, 1200, ink, 2);
  if (fact) {
    line(ctx, 55, 1310, 72, 1224, red, 10);
    techniqueText(ctx, fact, 100, 1247, 24, 623, 3, 29, { color: ink });
  }
  for (let x = 792; x < 991; x += 12) line(ctx, x, 1254, x + 18, 1226, red, 3);
  text(ctx, 'В своём ритме', 1016, 1302, 30, 251, { ...right, color: ink, weight: 800, italic: true });
}

export function renderYearCard(canvas, data, design = 'paper', logo) {
  if (!Object.hasOwn(YEAR_DESIGNS, design)) throw new Error('Выберите одно из трёх оформлений.');
  canvas.width = CARD_WIDTH;
  canvas.height = CARD_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Не удалось создать карточку годового отчёта.');
  const theme = WORKOUT_DESIGNS[design];
  ctx.fillStyle = theme.paper;
  ctx.fillRect(0, 0, CARD_WIDTH, CARD_HEIGHT);
  const max = Math.max(...data.months.map(month => month.distance ?? 0));
  const draw = { paper: drawPaper, night: drawNight, 'avant-garde': drawAvantGarde }[design];
  draw(ctx, data, logo, theme, max, reportFactText(data.distance, data.year));
}

export async function yearCardPNG(canvas, workouts, year, design, logo) {
  await document.fonts.ready;
  const data = yearlyReport(workouts, year);
  renderYearCard(canvas, data, design, logo);
  return { blob: await canvasPNG(canvas), data, filename: `nyrok-${year}-${design}.png` };
}
