import { dateKey, STYLES, formatCentiseconds } from './domain.js';
import { latestSummaryMonth, isSummaryMonthAvailable, assertSummaryMonthAvailable, monthlyReport } from './monthly-summary.js';
import { CARD_DESIGNS, renderMonthCard, monthCardPNG, summaryMonthLabel } from './monthly-card.js';
import { STYLE_COLORS, loadWorkoutCardLogo } from './workout-card.js';
import { beyondPool } from './yearly-page.js';
import { yearlyReport } from './yearly-summary.js';
import { renderYearCard, yearCardPNG, YEAR_DESIGNS } from './yearly-card.js';

let selectedMonth = '';
let refreshShare = null;
const number = value => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value);
const escapeHTML = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

function monthChange(value, unit = '', context = false) {
  if (value === undefined || value === null) return '';
  const magnitude = Math.abs(value);
  const label = value === 0 ? 'Без изменений' : `${value > 0 ? '+' : '−'}${magnitude < 0.1 ? '<0,1' : number(magnitude)}${unit}`;
  return `<span class="month-change">${escapeHTML(label)}${context ? '<span>к прошлому месяцу</span>' : ''}</span>`;
}

function monthTraining(data) {
  const favorite = data.favorite, longest = data.longestWorkout;
  const count = favorite?.count ?? 0;
  const times = count % 10 >= 2 && count % 10 <= 4 && !(count % 100 >= 12 && count % 100 <= 14) ? 'раза' : 'раз';
  const total = data.styles.reduce((sum, item) => sum + item.distance, 0);
  const styles = data.styles.map(item => ({ ...item, label: STYLES[item.style] || 'Стиль не указан',
    percent: item.distance / total * 100 }));
  const percent = value => `${value < 0.1 ? '<0,1' : number(value)}%`;
  return `<section class="month-training" aria-labelledby="month-training-heading"><h2 id="month-training-heading">Тренировки месяца</h2>
    <dl class="month-training-facts">
      <div><dt>Любимая дистанция</dt><dd>${favorite ? `<strong class="month-favorite-name">${favorite.distance === null ? '—' : number(favorite.distance)} м · ${STYLES[favorite.style]}</strong>${favorite.technique ? `<span>${escapeHTML(favorite.technique)}</span>` : ''}<span>${number(count)} ${times}</span>` : '<strong>—</strong>'}</dd></div>
      <div><dt>Средний отрезок</dt><dd><strong>${data.averageSegment === null ? '—' : `${number(data.averageSegment)} <small>м</small>`}</strong></dd></div>
      <div><dt>Самая длинная тренировка</dt><dd><strong>${longest ? `${number(longest.distance)} <small>м</small>` : '—'}</strong>${longest ? `<time datetime="${longest.date}">${new Date(`${longest.date}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}</time>` : ''}</dd></div>
    </dl>
    <div class="month-style-chart"><h3>Дистанция по стилям</h3>${styles.length ? `<div class="month-style-bar" role="img" aria-label="${escapeHTML(styles.map(item => `${item.label}: ${percent(item.percent)}`).join('; '))}">${styles.map(item => `<span aria-hidden="true" style="width:${item.percent}%;background:${STYLE_COLORS[item.style]}"></span>`).join('')}</div>
      <ul class="month-style-legend">${styles.map(item => `<li><i aria-hidden="true" style="background:${STYLE_COLORS[item.style]}"></i><span>${item.label}</span><strong>${escapeHTML(percent(item.percent))}</strong></li>`).join('')}</ul>` : '<p class="month-styles-empty">Пока нет дистанций для распределения по стилям.</p>'}</div>
  </section>`;
}

function monthRecords(records) {
  return `<section class="month-records" aria-labelledby="month-records-heading"><h2 id="month-records-heading">Рекорды месяца</h2>
    ${records.length ? `<ul class="month-record-list">${records.map(record => {
      const improvements = record.eventCount - (record.previousBestCs === null ? 1 : 0);
      const improvementLabel = improvements % 10 === 1 && improvements % 100 !== 11 ? 'улучшение'
        : improvements % 10 >= 2 && improvements % 10 <= 4 && !(improvements % 100 >= 12 && improvements % 100 <= 14) ? 'улучшения' : 'улучшений';
      const change = record.improvementCs === null ? 'Первый результат'
        : `${number(Math.floor(record.improvementCs / 100))},${String(record.improvementCs % 100).padStart(2, '0')} с`;
      return `<li><div class="month-record-discipline"><strong>${number(record.distance)} м · ${STYLES[record.style]}</strong>${record.technique ? `<span>${escapeHTML(record.technique)}</span>` : ''}</div>
        <dl class="month-record-values"><div><dt>Лучшее время</dt><dd>${formatCentiseconds(record.timeCs)}</dd></div><div><dt>Улучшение</dt><dd class="${record.improvementCs === null ? 'month-record-first' : ''}">${change}</dd>${record.eventCount > 1 ? `<small>${improvements} ${improvementLabel} за месяц</small>` : ''}</div></dl></li>`;
    }).join('')}</ul>` : '<p class="month-records-empty">В этом месяце новых личных рекордов пока нет. Каждая тренировка — часть вашей истории.</p>'}
  </section>`;
}

export function resetSummaryMonth() { selectedMonth = latestSummaryMonth(); }

export function monthSummaryPage(workouts, unreadable = false) {
  const now = dateKey();
  const latest = latestSummaryMonth(now);
  if (!isSummaryMonthAvailable(selectedMonth, now)) selectedMonth = latest;
  const data = monthlyReport(workouts, selectedMonth, now);
  const [year, month] = selectedMonth.split('-');
  const years = Array.from({ length: Number(latest.slice(0, 4)) - 1899 }, (_, i) => Number(latest.slice(0, 4)) - i);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, '0')}`)
    .filter(key => isSummaryMonthAvailable(key, now));
  return `<section class="month-summary" aria-labelledby="summary-month-heading">
    <div class="month-summary-toolbar"><div class="month-summary-selectors">
      <label for="summary-month">Месяц<select id="summary-month">${months.map(key => `<option value="${key.slice(5)}" ${key === selectedMonth ? 'selected' : ''}>${new Date(`${key}-01T12:00:00`).toLocaleDateString('ru-RU', { month: 'long' })}</option>`).join('')}</select></label>
      <label for="summary-year">Год<select id="summary-year">${years.map(value => `<option value="${value}" ${String(value) === year ? 'selected' : ''}>${value}</option>`).join('')}</select></label>
    </div><p>Итоги открываются в последний день месяца.<br>Последний доступный — ${summaryMonthLabel(latest)}.</p></div>
    <h2 id="summary-month-heading">${summaryMonthLabel(`${year}-${month}`)}</h2>
    <div class="month-summary-metrics"><div class="month-summary-distance"><p class="journal-label">МЕТРОВ В ВОДЕ</p><div><strong>${number(data.distance)}</strong><span>м</span></div>${monthChange(data.changes?.distance, ' м', true)}</div>
    <dl class="month-summary-facts"><div><dt>Тренировок</dt><dd>${number(data.trainingCount)}${monthChange(data.changes?.trainingCount)}</dd></div><div><dt>Средняя дистанция за тренировку</dt><dd>${number(data.averageDistance)} <small>м</small>${monthChange(data.changes?.averageDistance, ' м')}</dd></div><div><dt>Новых личных рекордов</dt><dd>${number(data.newRecords)}${monthChange(data.changes?.newRecords)}</dd></div></dl></div>
    ${!data.trainingCount ? '<p class="month-summary-empty">В этом месяце пока нет записей. Итоги с нулевыми показателями тоже можно сохранить.</p>' : ''}
    <div class="month-summary-share"><button class="button primary" id="share-month" ${unreadable ? 'disabled' : ''}>Поделиться итогами <span aria-hidden="true">↗</span></button><p>Три оформления вашей истории.<br>Карточка PNG · 1080 × 1350</p></div>
    ${monthTraining(data)}
    ${monthRecords(data.records)}
    ${data.trainingCount ? beyondPool(data.distance, selectedMonth) : ''}
  </section>`;
}

export function mountMonthSummary(root, { getWorkouts, getStorageError, render, openModal, toast }) {
  const monthInput = root.querySelector('#summary-month');
  const yearInput = root.querySelector('#summary-year');
  for (const input of [monthInput, yearInput]) input.addEventListener('change', () => {
    try {
      let candidate = `${yearInput.value}-${monthInput.value}`;
      const latest = latestSummaryMonth();
      // Switching to the latest year can require selecting its last available month.
      if (input === yearInput && yearInput.value === latest.slice(0, 4) && candidate > latest) candidate = latest;
      assertSummaryMonthAvailable(candidate);
      selectedMonth = candidate;
    } catch (error) { toast(error.message); }
    render(); root.querySelector(`#${input.id}`)?.focus();
  });
  root.querySelector('#share-month').addEventListener('click', () => {
    try {
      if (getStorageError()) throw new Error('Сначала восстановите дневник в разделе «Данные».');
      assertSummaryMonthAvailable(selectedMonth);
      showReportDesigns({ month: selectedMonth }, getWorkouts, getStorageError, openModal);
    } catch (error) { toast(error.message); }
  });
  refreshShare?.(selectedMonth);
}

export function mountYearShare(root, { getWorkouts, getStorageError, openModal }) {
  const button = root.querySelector('#share-year');
  button.disabled = Boolean(getStorageError());
  button.addEventListener('click', () => {
    const year = Number(root.querySelector('#report-year').value);
    showReportDesigns({ year }, getWorkouts, getStorageError, openModal);
  });
  refreshShare?.(Number(root.querySelector('#report-year').value));
}

function showReportDesigns({ month, year }, getWorkouts, getStorageError, openModal) {
  let period = year ?? month;
  const periodLabel = () => year ? `${period} год` : summaryMonthLabel(period);
  const designName = design => year ? YEAR_DESIGNS[design] : design[0].toUpperCase() + design.slice(1);
  const renderCard = year ? renderYearCard : renderMonthCard;
  const exportCard = year ? yearCardPNG : monthCardPNG;
  openModal('Поделиться итогами', `<div class="month-share-content workout-share-content">
    <div class="month-designs" role="group" aria-label="${periodLabel()} · выберите оформление">${CARD_DESIGNS.map(design => `<button type="button" class="month-design" data-month-design="${design}" aria-pressed="${design === 'paper'}"><canvas aria-hidden="true"></canvas><span>${designName(design)}</span></button>`).join('')}</div>
    <div class="month-card-preview" aria-busy="true"><canvas id="month-card-canvas" role="img" aria-label="Предпросмотр итогов ${year ? 'года' : 'месяца'}"></canvas></div>
  </div>
  <div class="month-share-footer">
    <p class="month-share-error" role="alert" hidden></p>
    <p>PNG · 1080 × 1350<br>Сохраняется на ваше устройство</p><button type="button" class="button primary" id="download-month" disabled>Скачать PNG</button>
    <p class="sr-only" id="month-card-announcement" role="status"></p>
  </div>`, true);
  const dialog = document.querySelector('#modal-root dialog');
  dialog.classList.add('monthly-share-modal', 'workout-share-modal');
  const previewWrap = dialog.querySelector('.month-card-preview');
  const errorBox = dialog.querySelector('.month-share-error');
  const download = dialog.querySelector('#download-month');
  const buttons = [...dialog.querySelectorAll('[data-month-design]')];
  const announcement = dialog.querySelector('#month-card-announcement');
  let design = 'paper';
  // Retain just three full-size canvases, with only the selected one in the document.
  const preview = dialog.querySelector('#month-card-canvas');
  const cards = new Map(CARD_DESIGNS.map(key => [key, key === design ? preview : preview.cloneNode(false)]));
  let renderedSignature = null;
  let disposed = false;
  let pendingRefresh = false;
  let logo;
  let ready = false;
  let busy = false;

  const showError = error => {
    if (disposed) return;
    errorBox.textContent = error.message || 'Не удалось подготовить карточку. Закройте окно и попробуйте ещё раз.';
    errorBox.hidden = false; download.disabled = true;
  };
  const selectDesign = () => {
    const canvas = cards.get(design);
    if (previewWrap.firstElementChild !== canvas) previewWrap.replaceChildren(canvas);
    for (const button of buttons) button.setAttribute('aria-pressed', String(button.dataset.monthDesign === design));
  };
  const refresh = (nextPeriod = period) => {
    if (disposed || !dialog.isConnected) return;
    period = nextPeriod;
    if (!ready) return;
    if (busy) { pendingRefresh = true; return; }
    pendingRefresh = false;
    try {
      if (getStorageError()) throw new Error('Не удалось прочитать дневник. Восстановите данные перед экспортом.');
      // The full record history is not drawn on either card. Compare the bounded summary only.
      const { records, ...data } = year ? yearlyReport(getWorkouts(), period) : monthlyReport(getWorkouts(), period);
      const signature = JSON.stringify(data);
      if (signature === renderedSignature) return;
      const label = periodLabel();
      dialog.querySelector('.month-designs').setAttribute('aria-label', `${label} · выберите оформление`);
      const favorite = data.favorite;
      const favoriteDescription = favorite ? ` Любимая дистанция: ${number(favorite.distance)} м, ${STYLES[favorite.style]}${favorite.technique ? ', ' + favorite.technique : ''}. Выполнений: ${favorite.count}.` : '';
      const longestDescription = data.longestWorkout ? ` Самая длинная тренировка: ${number(data.longestWorkout.distance)} м.` : '';
      for (const button of buttons) {
        const key = button.dataset.monthDesign;
        const source = cards.get(key);
        renderCard(source, data, key, logo);
        source.setAttribute('aria-label', `${designName(key)}. ${label}. Дистанция ${number(data.distance)} м, тренировок ${data.trainingCount}, в среднем ${number(data.averageDistance)} м, новых личных рекордов ${data.newRecords}.${favoriteDescription}${longestDescription}`);
        const miniature = button.querySelector('canvas');
        miniature.width = 216; miniature.height = 270;
        const ctx = miniature.getContext('2d');
        if (!ctx) throw new Error('Не удалось создать предпросмотр карточки.');
        ctx.drawImage(source, 0, 0, 216, 270);
      }
      selectDesign();
      renderedSignature = signature;
      previewWrap.hidden = false; errorBox.hidden = true; download.disabled = false;
    } catch (error) { renderedSignature = null; previewWrap.hidden = true; showError(error); }
    finally { previewWrap.setAttribute('aria-busy', 'false'); }
  };
  refreshShare = refresh;
  dialog.addEventListener('close', () => {
    disposed = true;
    if (refreshShare === refresh) refreshShare = null;
    for (const canvas of cards.values()) canvas.width = canvas.height = 0;
    cards.clear();
    for (const button of buttons) {
      const miniature = button.querySelector('canvas');
      miniature.width = miniature.height = 0;
    }
  }, { once: true });
  for (const button of buttons) button.addEventListener('click', () => {
    if (disposed || busy || design === button.dataset.monthDesign) return;
    design = button.dataset.monthDesign;
    if (renderedSignature) selectDesign();
    announcement.textContent = `Выбрано оформление ${designName(design)}.`;
  });
  Promise.all([document.fonts.ready, loadWorkoutCardLogo()]).then(([, image]) => {
    if (disposed) return;
    logo = image; ready = true; refresh();
  }).catch(showError);
  download.addEventListener('click', async () => {
    if (disposed || busy || !ready || !renderedSignature) return;
    busy = true; download.disabled = true; download.textContent = 'Готовим PNG…';
    buttons.forEach(button => { button.disabled = true; });
    try {
      if (getStorageError()) throw new Error('Не удалось прочитать дневник. Восстановите данные перед экспортом.');
      const { blob, filename } = await exportCard(cards.get(design), getWorkouts(), period, design, logo);
      if (disposed || !dialog.isConnected) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement('a');
        link.href = url; link.download = filename;
        document.body.append(link); link.click(); link.remove();
      } finally { setTimeout(() => URL.revokeObjectURL(url), 60000); }
      announcement.textContent = 'PNG подготовлен. Проверьте загрузки браузера.';
      errorBox.hidden = true;
    } catch (error) { showError(error); }
    finally {
      busy = false; download.textContent = 'Скачать PNG';
      buttons.forEach(button => { button.disabled = false; });
      download.disabled = (!year && !isSummaryMonthAvailable(period)) || Boolean(getStorageError());
      if (pendingRefresh) refresh();
    }
  });
}
