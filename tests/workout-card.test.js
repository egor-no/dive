import test from 'node:test';
import assert from 'node:assert/strict';
import { workoutCardData, workoutFootprint, footprintRows, renderWorkoutCard, workoutCardPNG, canShareWorkout, STYLE_COLORS } from '../src/workout-card.js';
import { totalDistance, executionSequence, personalBests } from '../src/domain.js';
import { canvasPNG } from '../src/monthly-card.js';

const TODAY = '2026-11-29';
const LOGO = { src: '/src/nyrok-logo.svg' };
let serial = 0;
const exercise = (changes = {}) => ({ id: `e-${++serial}`, distance: 50, repeats: 1, style: 'freestyle', technique: '',
  description: '', plannedTimeCs: null, restAfterCs: null, resultMode: 'best', results: [], ...changes });
const timed = (timeCs, changes = {}) => exercise({ results: [{ id: `r-${++serial}`, round: null, repeat: null, timeCs }], ...changes });
const block = (exercises, rounds = 1) => ({ id: `b-${++serial}`, title: 'Блок', rounds, exercises, restBetweenCs: null, restAfterCs: null });
const workout = (date, exercises, changes = {}) => ({ id: `w-${++serial}`, date, title: 'В своём ритме', status: 'COMPLETED',
  blocks: [block(exercises)], createdAt: `${date}T08:00:00Z`, distance: null, durationCs: null, style: '', comment: '', ...changes });

test('records compare with preceding history, including same-day order, and survive later improvements', () => {
  const older = workout('2026-01-05', [timed(5000)]);
  const early = workout(TODAY, [timed(4800)], { createdAt: `${TODAY}T07:00:00Z` });
  const chosen = workout(TODAY, [timed(4750), timed(4701)]);
  const later = workout(TODAY, [timed(4000)], { createdAt: `${TODAY}T09:00:00Z` });
  const entries = [later, chosen, older, early], original = structuredClone(entries);
  const data = workoutCardData(entries, chosen.id, TODAY);
  assert.equal(data.kind, 'records'); assert.equal(data.results.length, 1);
  assert.equal(data.results[0].timeCs, 4701);
  assert.equal(data.results[0].previousTimeCs, 4800);
  assert.equal(data.results[0].improvementCs, 99);
  assert.equal(personalBests(entries)[0].timeCs, 4000);
  assert.deepEqual(entries, original);
});

test('first disciplines and normalized techniques remain separate from ordinary strokes', () => {
  const old = workout('2026-10-01', [timed(3000), timed(6000, { technique: ' В  ЛАСТАХ ' })]);
  const chosen = workout(TODAY, [timed(5800, { technique: 'в ластах' }), timed(9000, { distance: 100, style: 'breaststroke' })]);
  const data = workoutCardData([old, chosen], chosen.id, TODAY);
  assert.equal(data.kind, 'records'); assert.equal(data.results.length, 2);
  assert.equal(data.results[0].improvementCs, 200);
  assert.equal(data.results[1].previousTimeCs, null); assert.equal(data.results[1].improvementCs, null);
});

test('equal and slower swims show only best times within this workout when no record improved', () => {
  const old = workout('2026-10-01', [timed(4000), timed(8000, { distance: 100 })]);
  const chosen = workout(TODAY, [exercise({ resultMode: 'each', repeats: 3, results: [
    { id: 'a', round: 1, repeat: 1, timeCs: 4800 }, { id: 'b', round: 1, repeat: 2, timeCs: 4000 },
    { id: 'c', round: 1, repeat: 3, timeCs: 4100 },
  ] }), timed(9000, { distance: 100 })]);
  const data = workoutCardData([old, chosen], chosen.id, TODAY);
  assert.equal(data.kind, 'bests'); assert.deepEqual(data.results.map(result => result.timeCs), [4000, 9000]);
  const record = workout(TODAY, [timed(3900), timed(9000, { distance: 100 })]);
  assert.equal(workoutCardData([old, record], record.id, TODAY).results.length, 1);
});

test('untimed footprint follows full block passes and inner repeats; totals and longest segment match diary semantics', () => {
  const first = block([exercise({ repeats: 2 }), exercise({ distance: 100, style: 'breaststroke', plannedTimeCs: 8000 })], 4);
  const second = block([exercise({ distance: 200, style: 'backstroke', repeats: 2 })], 1);
  const chosen = workout(TODAY, [], { blocks: [first, second], status: 'PLANNED', durationCs: 100000 });
  const data = workoutCardData([chosen], chosen.id, TODAY);
  assert.equal(data.kind, 'footprint'); assert.equal(data.exerciseCount, 3); assert.equal(data.longest, 200);
  assert.equal(data.distance, 1200); assert.equal(data.distance, totalDistance(chosen));
  assert.deepEqual(data.styles, [{ style: 'freestyle', distance: 400 }, { style: 'breaststroke', distance: 400 }, { style: 'backstroke', distance: 400 }]);
  const footprint = workoutFootprint(data.blocks);
  assert.equal(footprint.total, 14); assert.equal(footprint.omitted, 0);
  assert.deepEqual(footprint.items.map(item => item.distance), [50, 50, 100, 50, 50, 100, 50, 50, 100, 50, 50, 100, 200, 200]);
  assert.deepEqual(footprint.items.slice(0, 12).map(({ blockId, blockIndex, style, ...execution }) => execution), [...executionSequence(first)]);
  assert.equal(footprint.items[12].blockId, second.id);
  assert.deepEqual(footprintRows(footprint.items).flat(), footprint.items);
});

test('card is sourced by saved ID, accepts past/local-today records and does not invent legacy exercises', () => {
  const chosen = workout(TODAY, [], { blocks: [], distance: 1300, style: 'freestyle' });
  const data = workoutCardData([chosen], chosen.id, TODAY);
  assert.equal(data.distance, 1300); assert.equal(data.exerciseCount, 0); assert.equal(data.longest, null);
  assert.deepEqual(data.styles, [{ style: 'freestyle', distance: 1300 }]);
  assert.deepEqual(workoutFootprint(data.blocks), { items: [], total: 0, omitted: 0 });
  assert.equal(canShareWorkout(chosen, TODAY), true);
  assert.equal(canShareWorkout(chosen, '2026-11-28'), false);
  assert.throws(() => workoutCardData([chosen], 'unsaved', TODAY));
  assert.throws(() => workoutCardData([chosen], chosen.id, '2026-11-28'));
});

test('huge repetitions use bounded drawing and exact overflow count without mutating the sequence', () => {
  const blocks = [block([], 1e9), block([exercise({ repeats: 1e6 })], 1e3)];
  const footprint = workoutFootprint(blocks);
  assert.equal(footprint.total, 1e9); assert.equal(footprint.items.length, 10000); assert.equal(footprint.omitted, 1e9 - 10000);
  assert.equal(footprint.items.at(-1).repeat, 10000);
  assert.ok(footprintRows(footprint.items).every(row => row.reduce((sum, item) => sum + item.distance, 0) <= 1500));
});

function recordingCanvas() {
  const written = [], rectangles = [], images = [], lines = [];
  const ctx = {
    font: '20px sans-serif', save() {}, restore() {}, beginPath() {}, stroke() {}, fill() {},
    moveTo(x, y) { this.start = { x, y }; },
    lineTo(x, y) { lines.push({ start: this.start, end: { x, y } }); },
    bezierCurveTo() {}, arc() {}, translate() {}, rotate() {},
    drawImage(image, x, y, w, h) { images.push({ image, x, y, w, h }); },
    fillRect(x, y, w, h) { rectangles.push({ x, y, w, h, color: this.fillStyle }); },
    measureText(value) { return { width: [...String(value)].length * Number(this.font.match(/([\d.]+)px/)[1]) * .6 }; },
    fillText(value, x, y) { written.push({ value: String(value), x, y }); },
  };
  return { canvas: { getContext: () => ctx }, written, rectangles, images, lines };
}

test('one shared renderer draws all three variants within 1080×1350 with matching style colors', () => {
  const old = workout('2026-10-01', [timed(4000)]);
  for (const [chosen, heading] of [
    [workout(TODAY, [timed(3999)]), 'НОВЫЕ ЛИЧНЫЕ РЕКОРДЫ'],
    [workout(TODAY, [timed(5000)]), 'ЛУЧШИЕ РЕЗУЛЬТАТЫ ТРЕНИРОВКИ'],
    [workout(TODAY, [exercise({ repeats: 4 })]), 'ОТПЕЧАТОК ТРЕНИРОВКИ'],
  ]) {
    const data = workoutCardData([old, chosen], chosen.id, TODAY), output = recordingCanvas();
    renderWorkoutCard(output.canvas, data, LOGO);
    assert.equal(output.canvas.width, 1080); assert.equal(output.canvas.height, 1350);
    assert.deepEqual(output.images, [{ image: LOGO, x: 64, y: 44, w: 64, h: 64 }]);
    assert.ok(output.written.some(item => item.value === heading));
    assert.ok(output.written.every(item => item.x >= 0 && item.x <= 1080 && item.y >= 0 && item.y <= 1350));
    const bar = output.rectangles.find(item => item.h === 26 && item.color === STYLE_COLORS.freestyle);
    assert.ok(bar);
    if (data.kind === 'footprint') {
      assert.ok(!output.written.some(item => item.value === 'Ширина — дистанция · отметки — границы блоков'));
      assert.ok(output.written.some(item => item.value === 'НАЧАЛО →'));
      assert.ok(output.written.some(item => item.value === '→ КОНЕЦ'));
      const footprintTop = output.written.find(item => item.value === heading).y + 60;
      const pieces = output.rectangles.filter(item => item.y >= footprintTop && item.color === STYLE_COLORS.freestyle && item.h > 2);
      assert.equal(pieces.length, 4); assert.ok(pieces.every(item => item.color === bar.color));
      assert.ok(pieces.every(item => item.x + item.w <= 1016.001));
      assert.ok(pieces.every(item => item.y + item.h <= 1214));
    }
  }
});

test('large result lists fit the card with an explicit remaining count', () => {
  const styles = ['freestyle', 'breaststroke', 'backstroke', 'butterfly', 'medley', 'mixed'];
  const chosen = workout(TODAY, Array.from({ length: 20 }, (_, i) => timed(5000 + i, { distance: 25 * (i + 1), style: styles[i % styles.length], technique: 'Длинное уточнение '.repeat(10) })));
  const data = workoutCardData([chosen], chosen.id, TODAY);
  assert.equal(data.results.length, 20);
  for (const design of ['paper', 'night', 'avant-garde']) {
    const output = recordingCanvas();
    renderWorkoutCard(output.canvas, data, LOGO, design);
    assert.ok(output.written.some(item => item.value === 'Ещё 15 · все результаты в дневнике'));
    assert.ok(output.written.find(item => item.value.startsWith('Ещё 15')).y <= 1246);
    assert.ok(output.written.every(item => item.y <= 1350));
  }
});

test('Night and Avant-garde share the footprint scale, height limit and stroke colors with their legends', () => {
  const chosen = workout(TODAY, [exercise({ distance: 100, repeats: 90 })]);
  const data = workoutCardData([chosen], chosen.id, TODAY);
  for (const design of ['night', 'avant-garde']) {
    const output = recordingCanvas();
    renderWorkoutCard(output.canvas, data, LOGO, design);
    assert.deepEqual([output.canvas.width, output.canvas.height], [1080, 1350]);
    assert.ok(output.written.some(item => item.value === (design === 'night' ? 'МОЯ ДИСТАНЦИЯ' : 'В воду!')));
    const bar = output.rectangles.findLast(item => item.h === 26 && item.w === 952);
    const top = output.written.find(item => item.value === 'ОТПЕЧАТОК ТРЕНИРОВКИ').y + 60;
    const pieces = output.rectangles.filter(item => item.y >= top && item.h > 2);
    assert.equal(pieces.length, 90);
    assert.equal(new Set(pieces.map(item => item.y)).size, 6);
    assert.ok(pieces.every(item => item.w === 100 * (952 / 1500) - 3 && item.y + item.h <= 1205.001));
    assert.ok(pieces.every(item => item.color === bar.color));
  }
});

test('PNG uses fresh saved data and the existing PNG encoder, including encoder failures', async () => {
  const originalDocument = globalThis.document;
  const originalImage = globalThis.Image;
  globalThis.document = { fonts: { ready: Promise.resolve() } };
  globalThis.Image = class {
    constructor(width, height) { assert.equal(width, 64); assert.equal(height, 64); }
    set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
  };
  try {
    const chosen = workout('2020-01-01', [exercise()]);
    const output = recordingCanvas(), blob = new Blob(['png'], { type: 'image/png' });
    output.canvas.toBlob = (callback, type) => { assert.equal(type, 'image/png'); callback(blob); };
    let calls = 0;
    const result = await workoutCardPNG(output.canvas, () => { calls++; return [chosen]; }, chosen.id);
    assert.equal(calls, 1); assert.equal(result.blob, blob);
    assert.equal(result.data.distance, 50); assert.match(result.filename, /^nyrok-workout-2020-01-01-/);
    assert.match(output.images[0].image.url, /\/src\/nyrok-logo\.svg$/);
    for (const design of ['night', 'avant-garde']) {
      const preview = recordingCanvas();
      renderWorkoutCard(preview.canvas, result.data, LOGO, design);
      const download = recordingCanvas();
      download.canvas.toBlob = output.canvas.toBlob;
      const png = await workoutCardPNG(download.canvas, () => [chosen], chosen.id, design);
      assert.ok(png.filename.endsWith(`-${design}.png`));
      assert.deepEqual(download.written, preview.written);
    }
    await assert.rejects(canvasPNG({ toBlob: callback => callback(null) }), /Не удалось создать PNG/);
  } finally {
    if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument;
    if (originalImage === undefined) delete globalThis.Image; else globalThis.Image = originalImage;
  }
});

test('only a saved title is rendered and unnamed cards close the title gap', () => {
  const named = workout(TODAY, [exercise()]);
  const render = entry => {
    const data = workoutCardData([entry], entry.id, TODAY), output = recordingCanvas();
    renderWorkoutCard(output.canvas, data, LOGO);
    return { data, ...output };
  };
  const withTitle = render(named), withoutTitle = render({ ...named, title: '  ' });
  assert.equal(withoutTitle.data.title, '');
  assert.ok(withTitle.written.some(item => item.value === named.title));
  assert.ok(!withoutTitle.written.some(item => ['Моя тренировка', 'Тренировка', named.title, ''].includes(item.value)));
  const metricY = output => output.written.find(item => item.value === 'МОЯ ДИСТАНЦИЯ · МЕТРЫ').y;
  assert.ok(metricY(withoutTitle) < metricY(withTitle));
  for (const output of [withTitle, withoutTitle]) {
    const styleTitle = output.written.find(item => item.value === 'КАЖДОМУ СТИЛЮ — СВОИ МЕТРЫ');
    const facts = output.written.find(item => item.value.startsWith('Заданий ·'));
    assert.ok(styleTitle.y - facts.y > 79); // More space than the previous layout.
    const divider = output.lines.find(item => item.start.x === 64 && item.end.x === 1016 && item.start.y > facts.y);
    assert.equal(divider.start.y - facts.y, 80); // Previous 35 px plus the requested 45 px.
    const legend = output.written.find(item => item.value === 'Кроль · 50 м');
    const lower = output.written.find(item => item.value === 'ОТПЕЧАТОК ТРЕНИРОВКИ');
    assert.ok(lower.y - legend.y < 80);
  }
});

function renderedFootprint(exercises, changes = {}) {
  const chosen = workout(TODAY, exercises, changes), output = recordingCanvas();
  renderWorkoutCard(output.canvas, workoutCardData([chosen], chosen.id, TODAY), LOGO);
  const top = output.written.find(item => item.value === 'ОТПЕЧАТОК ТРЕНИРОВКИ').y + 60;
  return { ...output, pieces: output.rectangles.filter(item => item.y >= top && item.color === STYLE_COLORS.freestyle && item.h > 2) };
}

test('short/full rows share the 1500 m scale and internal gaps never add to total width', () => {
  const short = renderedFootprint([exercise()]);
  assert.equal(short.pieces[0].h, 140);
  assert.equal(short.pieces[0].w, 50 / 1500 * 952 - 3);
  for (const [distance, repeats] of [[1500, 1], [500, 3], [100, 15]]) {
    const { pieces } = renderedFootprint([exercise({ distance, repeats })]);
    assert.equal(new Set(pieces.map(item => item.y)).size, 1);
    assert.equal(pieces.length, repeats);
    assert.ok(Math.abs(pieces.at(-1).x + pieces.at(-1).w - 64 - 949) < .001);
    assert.ok(pieces.every(item => item.h === 140));
  }
  const tiny = renderedFootprint([exercise({ distance: 1 })]).pieces[0];
  assert.ok(tiny.w > 0 && tiny.w < 952 / 1500);
});

test('2700 m occupies two unstretched rows and whole swims wrap to the next row', () => {
  const { pieces, written } = renderedFootprint([exercise({ distance: 100, repeats: 27 })]);
  assert.equal(pieces.length, 27);
  assert.equal(pieces.filter(item => item.y === pieces[0].y).length, 15);
  assert.equal(pieces.filter(item => item.y === pieces.at(-1).y).length, 12);
  assert.ok(pieces.every(item => item.h === 114));
  assert.equal(pieces.at(-1).y - pieces[0].y, 114 + 12);
  assert.ok(Math.abs(pieces.at(-1).x + pieces.at(-1).w - 64 - (1200 / 1500 * 952 - 3)) < .001);
  assert.equal(written.find(item => item.value === '→ КОНЕЦ').y - 17 - pieces.at(-1).y - pieces.at(-1).h, 24);
  const items = [800, 800, 700].map(distance => ({ distance }));
  assert.deepEqual(footprintRows(items).map(row => row.map(item => item.distance)), [[800], [800, 700]]);
});

test('longest swim expands the shared capacity and many repetitions shrink uniformly above the footer', () => {
  const long = renderedFootprint([exercise({ distance: 2000 }), exercise({ distance: 1000, repeats: 2 })]);
  assert.equal(long.pieces[0].w, 949);
  assert.equal(long.pieces[1].w, 473);
  assert.equal(long.pieces[2].y, long.pieces[1].y);
  const { pieces, written } = renderedFootprint([exercise({ distance: 25, repeats: 1000 })]);
  assert.equal(pieces.length, 1000); // No truncation at the earlier 180-execution preview limit.
  assert.equal(new Set(pieces.map(item => item.y)).size, 17);
  assert.equal(new Set(pieces.map(item => item.h)).size, 1);
  assert.ok(pieces.every(item => item.h > 0 && item.h < 100 && item.x + item.w <= 1016.001));
  const secondRow = pieces.find(item => item.y > pieces[0].y);
  assert.ok(secondRow.y - pieces[0].y - pieces[0].h < 12);
  const end = written.find(item => item.value === '→ КОНЕЦ');
  assert.ok(Math.abs(end.y - 17 - pieces.at(-1).y - pieces.at(-1).h - 24) < .001);
  assert.ok(end.y <= 1246.001);
  const threeRows = renderedFootprint([exercise({ distance: 1500, repeats: 3 })], { title: '' }).pieces;
  assert.ok(threeRows.every(item => item.h === 100));
});
