import { dateKey, STYLES, formatCentiseconds } from './domain.js';
import { STYLE_COLORS } from './workout-card.js';
import { yearlyReport } from './yearly-summary.js';
import { selectDistanceFact } from './distance-facts.js';

const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format;
const exact = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 3 }).format;
const plural = new Intl.PluralRules('ru-RU');
const date = key => new Date(`${key}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
const technique = value => value ? `<span>${value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')}</span>` : '';

function yearMetrics(data) {
  const change = (key, unit = '') => {
    if (!data.changes) return '';
    const value = data.changes[key];
    const amount = Math.abs(value);
    const label = !value ? 'Без изменений' : `${value > 0 ? '+' : '−'}${amount < .1 ? '&lt;0,1' : number(amount)}${unit}`;
    return `<span class="month-change">${label}${key === 'distance' ? `<span>к ${data.year - 1} году</span>` : ''}</span>`;
  };
  return `<div class="month-summary-metrics">
    <div class="month-summary-distance"><p class="journal-label">Метров в воде</p>
      <div><strong>${number(data.distance)}</strong><span>м</span></div>${change('distance', ' м')}</div>
    <dl class="month-summary-facts">
      <div><dt>Тренировок</dt><dd>${number(data.trainingCount)}${change('trainingCount')}</dd></div>
      <div><dt>Средняя дистанция за тренировку</dt><dd>${number(data.averageDistance)} <small>м</small>${change('averageDistance', ' м')}</dd></div>
      <div><dt>Новых личных рекордов</dt><dd>${number(data.newRecords)}${change('newRecords')}</dd></div>
    </dl>
  </div>`;
}

function yearChart(months) {
  const max = Math.max(...months.map(item => item.distance ?? 0));
  const labels = ['Янв', 'Фев', 'Мар', 'Апр', 'Май', 'Июн', 'Июл', 'Авг', 'Сен', 'Окт', 'Ноя', 'Дек'];
  return `<section class="year-chart" aria-labelledby="year-chart-title">
    <div class="year-chart-heading"><h2 id="year-chart-title">Путь длиною в год</h2>
      <div class="year-chart-key"><span>Дистанция, м</span>
        ${max ? `<span class="year-high">Максимум · ${number(max)} м</span>` : ''}
        ${months.some(item => item.future) ? '<span class="year-ahead">Предстоящие месяцы</span>' : ''}
      </div>
    </div>
    <ol class="year-columns">${months.map(({ key, distance, future }, index) => {
      const name = new Date(`${key}-01T12:00:00`).toLocaleDateString('ru-RU', { month: 'long' });
      const description = `${name} — ${future ? 'месяц ещё не начался' : number(distance) + ' м'}`;
      const state = future ? 'year-ahead' : max && distance === max ? 'year-high' : '';
      return `<li class="${state}" title="${description}" aria-label="${description}">
        <span class="year-column-value">${future ? '—' : number(distance)}</span>
        <span class="year-track" aria-hidden="true"><i style="height:${distance ? distance / max * 100 : 0}%"></i></span>
        <time datetime="${key}">${labels[index]}</time>
      </li>`;
    }).join('')}</ol>
  </section>`;
}

export function reportFactText(distance, period, emphasize = value => value) {
  const fact = selectDistanceFact(distance, Number.parseInt(period, 10));
  if (!fact) return '';
  if (fact.text) return fact.text;
  const unit = { one: 'длина', few: 'длины', many: 'длин', other: 'длины' }[plural.select(fact.lengths)];
  return `Это ${emphasize(exact(fact.lengths))} ${unit} 50-метрового бассейна.`;
}

export function beyondPool(distance, period) {
  const comparison = reportFactText(distance, period, value => `<strong>${value}</strong>`);
  if (!comparison) return '';
  const wave = 'M16 56 C64 8 110 8 158 56 S252 104 300 56 S394 8 442 56 S536 104 584 56';
  return `<section class="year-journey" data-journey="${period}-${distance}" aria-labelledby="year-journey-title">
    <div class="year-journey-heading"><p class="journal-label">За пределами бассейна</p>
      <h2 id="year-journey-title">Как далеко вы заплыли?</h2></div>
    <svg class="year-waves" viewBox="0 0 600 112" fill="none" aria-hidden="true">
      <g stroke="currentColor" stroke-width="1.6">
        <path d="${wave}" transform="translate(0 -16)"/><path d="${wave}"/><path d="${wave}" transform="translate(0 16)"/>
      </g>
      <path class="year-trail" d="${wave}" stroke-width="6" stroke-linecap="round"/>
      <circle cx="584" cy="56" r="11"/>
    </svg>
    <div class="year-fact">
      <strong>${exact(distance / 1000)} км</strong>
      <p>${comparison}</p>
      <p class="year-journey-caption">И всё это — заплыв за заплывом</p>
    </div>
  </section>`;
}

function yearTraining({ favorite, averageSegment, longestWorkout, styles, distance }) {
  const favoriteLabel = favorite ? `<strong class="month-favorite-name">${number(favorite.distance)} м · ${STYLES[favorite.style]}</strong>
    ${technique(favorite.technique)}<span>${number(favorite.count)} ${plural.select(favorite.count) === 'few' ? 'раза' : 'раз'}</span>` : '<strong>—</strong>';
  const parts = styles.map(item => ({ label: STYLES[item.style] || 'Стиль не указан',
    color: STYLE_COLORS[item.style], percent: item.distance / distance * 100 }));
  return `<section class="month-training" aria-labelledby="year-training-heading">
    <h2 id="year-training-heading">Тренировки года</h2>
    <dl class="month-training-facts">
      <div><dt>Любимая дистанция</dt><dd>${favoriteLabel}</dd></div>
      <div><dt>Средний отрезок</dt><dd><strong>${averageSegment === null ? '—' : number(averageSegment) + ' <small>м</small>'}</strong></dd></div>
      <div><dt>Самая длинная тренировка</dt><dd>${longestWorkout
        ? `<strong>${number(longestWorkout.distance)} <small>м</small></strong><time datetime="${longestWorkout.date}">${date(longestWorkout.date)}</time>`
        : '<strong>—</strong>'}</dd></div>
    </dl>
    <div class="month-style-chart"><h3>Дистанция по стилям</h3>${parts.length ? `
      <div class="month-style-bar" aria-hidden="true">${parts.map(part => `<span style="width:${part.percent}%;background:${part.color}"></span>`).join('')}</div>
      <ul class="month-style-legend">${parts.map(part => `<li><i style="background:${part.color}"></i>${part.label} <strong>${part.percent < .1 ? '&lt;0,1' : number(part.percent)}%</strong></li>`).join('')}</ul>`
      : '<p class="month-styles-empty">Пока нет дистанций для распределения по стилям.</p>'}</div>
  </section>`;
}

function yearRecords(records) {
  return `<section class="month-records" aria-labelledby="year-record-heading"><h2 id="year-record-heading">Рекорды года</h2>
    ${records.length ? `<ul class="month-record-list">${records.map(record => {
      const count = record.eventCount - (record.previousBestCs === null ? 1 : 0);
      const word = { one: 'улучшение', few: 'улучшения', many: 'улучшений' }[plural.select(count)];
      const cs = record.improvementCs;
      const delta = cs === null ? 'Первый результат' : `${number(Math.floor(cs / 100))},${String(cs % 100).padStart(2, '0')} с`;
      return `<li><div class="month-record-discipline"><strong>${number(record.distance)} м · ${STYLES[record.style]}</strong>${technique(record.technique)}</div>
        <dl class="month-record-values">
          <div><dt>Лучшее время</dt><dd>${formatCentiseconds(record.timeCs)}</dd></div>
          <div><dt>Улучшение</dt><dd class="${cs === null ? 'month-record-first' : ''}">${delta}</dd>
            ${count ? `<small>${number(count)} ${word} за год</small>` : ''}</div>
        </dl></li>`;
    }).join('')}</ul>` : '<p class="month-records-empty">В этом году пока нет новых личных рекордов.</p>'}
  </section>`;
}

export function yearSummaryPage(workouts, selectedYear, today = dateKey()) {
  const years = [...new Set(workouts.filter(workout => workout.date <= today)
    .map(workout => Number(workout.date.slice(0, 4))))].sort((a, b) => b - a);
  const year = years.includes(selectedYear) ? selectedYear : (years[0] ?? Number(today.slice(0, 4)));
  const data = yearlyReport(workouts, year, today);
  return `<section class="month-summary year-summary" aria-label="Итоги за ${year} год">
    <div class="month-summary-toolbar">
      <div class="month-summary-selectors"><label>Год<select id="report-year"${years.length ? '' : ' disabled'}>
        ${years.length ? years.map(value => `<option value="${value}" ${value === year ? 'selected' : ''}>${value}</option>`).join('') : `<option value="${year}">—</option>`}
      </select></label></div>
      <p>С 1 января по <time datetime="${data.end}">${date(data.end)}</time> включительно</p>
    </div>
    ${yearMetrics(data)}
    ${!data.trainingCount ? '<p class="month-summary-empty">За этот год пока нет записанных тренировок.</p>' : ''}
    <div class="month-summary-share"><button class="button primary" id="share-year">Поделиться итогами <span aria-hidden="true">↗</span></button><p>Три оформления вашей истории.<br>Карточка PNG · 1080 × 1350</p></div>
    ${yearChart(data.months)}
    ${yearTraining(data)}
    ${yearRecords(data.records)}
    ${data.trainingCount ? beyondPool(data.distance, year) : ''}
  </section>`;
}

const shownJourneys = new Set();

export function mountYearJourney(root) {
  const block = root.querySelector('.year-journey');
  if (!block || shownJourneys.has(block.dataset.journey)) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  if (motion.matches || !window.IntersectionObserver) return;
  const trail = block.querySelector('.year-trail');
  const marker = block.querySelector('circle');
  const length = trail.getTotalLength();
  let frame, start;
  const draw = progress => {
    const point = trail.getPointAtLength(progress * length);
    marker.setAttribute('cx', point.x);
    marker.setAttribute('cy', point.y);
    trail.style.strokeDashoffset = String((1 - progress) * length);
  };
  const tick = now => {
    start ??= now;
    const t = Math.min(1, (now - start) / 2500);
    draw(t * t * (3 - 2 * t));
    if (t < 1) frame = requestAnimationFrame(tick);
    else finish();
  };
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    shownJourneys.add(block.dataset.journey);
    frame = requestAnimationFrame(tick);
  }, { threshold: .2 });
  function stop() {
    observer.disconnect();
    cancelAnimationFrame(frame);
    motion.removeEventListener('change', finish);
  }
  function finish() {
    stop();
    draw(1);
    block.classList.remove('is-waiting');
  }
  trail.style.strokeDasharray = String(length);
  draw(0);
  block.classList.add('is-waiting');
  motion.addEventListener('change', finish);
  observer.observe(block);
  return stop;
}
