import {
  STYLES, dateKey, monthKey, validateWorkout, summary, sortedWorkouts, formatTime, formatTotalDistance,
  pace, personalBests, previousResult, dayNumber,
  recordKey, createDemo, parseBackup, totalDistance, totalDuration,
  exercisesOf, blockDistance, formatCentiseconds, timedResults, copyWorkout, templateWorkouts,
} from './domain.js';
import { statisticsData, dailyPaceSeries, createRecordPreview } from './statistics.js';
import { achievementsData, achievementHistory, savedRecordNotices, savedWorkoutNotices } from './achievements.js';
import { createRecordNotifier } from './record-notifier.js';
import { monthSummaryPage, mountMonthSummary, mountYearShare, resetSummaryMonth } from './monthly-page.js';
import { yearSummaryPage, mountYearJourney } from './yearly-page.js';
import { summaryAnnouncementMonth } from './monthly-summary.js';
import { canShareWorkout } from './workout-card.js';
import { workoutShareHTML, mountWorkoutShare } from './workout-share.js';
import {
  applyWorkoutChange, DiaryReadError,
  backupBlob, checkBackupSize, MAX_BACKUP_MIB,
} from './storage.js';
import { createDiaryStore } from './diary-migration.js';
import { SNAPSHOT_LIMIT, SNAPSHOT_BYTES } from './diary-snapshots.js';
import { TRASH_DAYS } from './workout-trash.js';
import { createDraftStore, autosaveDraft } from './workout-drafts.js';
import { editorHTML, mountEditor, newBlock } from './editor.js';
import { updateLibraryFavorite } from './favorites.js';
import { openFavoriteLibrary } from './favorites-ui.js';
import { resultDraft, resultOverview, resultSlotCount, repetitionSummary, resultsEditorHTML, mountResultsEditor, withExerciseResults, discardHTML, protectEditor, legacyResultsNotice } from './results-editor.js';

const icons = {
  wave: '<path d="M2 9q5-5 10 0t10 0M2 16q5-5 10 0t10 0"/>',
  home: '<rect x="3" y="3" width="7" height="7" rx="2"/><rect x="14" y="3" width="7" height="7" rx="2"/><rect x="3" y="14" width="7" height="7" rx="2"/><rect x="14" y="14" width="7" height="7" rx="2"/>',
  book: '<path d="M5 3h14a1 1 0 0 1 1 1v17H6a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2ZM3 17h17M7 3v14M11 7h5M11 11h4"/>',
  chart: '<path d="M4 3v17h17M8 15l4-5 4 2 5-7"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14M14 7l5 5-5 5"/>',
  left: '<path d="m14 6-6 6 6 6"/>',
  right: '<path d="m10 6 6 6-6 6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4M17 3v4M3 11h18M8 15h2M14 15h2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  history: '<path d="M3 10a9 9 0 1 1 1 8M3 4v6h6M12 7v5l3 2"/>',
  drop: '<path d="M12 3C9 7 5 11 5 15a7 7 0 0 0 14 0c0-4-4-8-7-12Z"/><path d="M9 15a3 3 0 0 0 3 3"/>',
  rhythm: '<path d="M2 12h4l3-6 5 12 3-6h5"/>',
  trophy: '<path d="M8 3h8v7a4 4 0 0 1-8 0ZM8 5H4v3a4 4 0 0 0 4 4M16 5h4v3a4 4 0 0 1-4 4M12 14v5M8 21h8M10 19h4"/>',
  shield: '<path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6ZM8 12l3 3 5-6"/>',
  settings: '<path d="M4 7h16M4 17h16"/><circle cx="9" cy="7" r="3" fill="currentColor" stroke="none"/><circle cx="15" cy="17" r="3" fill="currentColor" stroke="none"/>',
  close: '<path d="m6 6 12 12M6 18 18 6"/>',
  edit: '<path d="m15 4 5 5M4 20l5-1L21 7a2 2 0 0 0-5-5L4 14ZM13 20h8"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7M14 10v7"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  upload: '<path d="M12 16V4m-5 5 5-5 5 5M4 16v5h16v-5"/>',
  share: '<path d="M12 15V3m-4 4 4-4 4 4M7 10H4v11h16V10h-3"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  search: '<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>',
};
const icon = (name, extra = '') => `<svg class="icon ${extra}" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || icons.wave}</svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const number = value => new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 }).format(value);
const plural = (n, one, few, many) => n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && !(n % 100 >= 12 && n % 100 <= 14) ? few : many;
const dateLabel = (key, options = { day: 'numeric', month: 'long' }) => new Date(`${key}T12:00:00`).toLocaleDateString('ru-RU', options);
const monthLabel = key => dateLabel(`${key}-01`, { month: 'long', year: 'numeric' }).replace(' г.', '');
const distanceLabel = value => value === null ? 'Без дистанции' : `${number(value)} м`;
const app = document.querySelector('#app');
const modalRoot = document.querySelector('#modal-root');
const recordNotifier = createRecordNotifier();
const store = createDiaryStore();
const drafts = createDraftStore();
let today = dateKey();
let workouts = [];
let storageError = '';
let storageRevision;
let canRecover = false;
let readSequence = 0;
let saving = false;
const routes = ['dashboard', 'diary', 'stats', 'achievements', 'month', 'year'];
function currentRoute() {
  const target = location.hash.slice(1);
  const match = /^year\/(\d{4})$/.exec(target);
  const year = match && Number(match[1]);
  if (year >= 1900 && year <= Number(today.slice(0, 4))) return { target: 'year', year };
  return { target, year: null };
}
let { target: view, year: reportYear } = currentRoute();
if (!routes.includes(view)) view = 'dashboard';
let calendarMonth = today.slice(0, 7);
let stopYearJourney;
let demo = false;
let realWorkouts = [];

const DIARY_PAGE_SIZE = 20;
let diaryLimit = DIARY_PAGE_SIZE;
let filterMonth = '';
let filterSearch = '';
let diarySearchTimer;
let statsPeriod = 'all';
let selectedPace = '';
let recordPreview = null;
let toastTimer;
let lastFocus;
let activeEditor = null;
let activeShare = null;
const nav = [['dashboard', 'home', 'Обзор'], ['diary', 'book', 'Дневник'], ['stats', 'chart', 'Статистика']];

function toast(message) {
  const element = document.querySelector('#toast');
  element.textContent = message;
  element.classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => element.classList.remove('visible'), 4500);
}
function notifySaved(message, notices, warning) {
  if (warning || !notices.length) toast(warning ? `${message}. ${warning}` : message);
  else {
    clearTimeout(toastTimer);
    document.querySelector('#toast').classList.remove('visible');
  }
  if (notices.length) recordNotifier.show(notices);
}
async function persist(change) {
  if (saving) throw new Error('Дождитесь завершения сохранения.');
  if (demo) {
    if (change.type === 'import') throw new Error('Выйдите из примера перед импортом.');
    const previous = workouts;
    workouts = applyWorkoutChange(previous, change);
    return previous;
  }
  if (storageError && change.type !== 'import') throw new Error('Сначала восстановите дневник в разделе «Данные», чтобы не перезаписать исходные записи.');
  const dialogs = document.querySelectorAll('dialog[open]');
  saving = true;
  try {
    dialogs.forEach(dialog => { dialog.inert = true; });
    let saved;
    if (change.trashId) saved = await store.restoreWorkout(change.trashId);
    else if (change.snapshot) saved = await store.restoreSnapshot(change.snapshot.id, change.expectedRevision, change.snapshot.checksum);
    else if (change.type === 'import') saved = await store.replaceAll(change.workouts, change.expectedRevision);
    else if (change.after) saved = await store.saveWorkout(change.after, change.before);
    else saved = await store.deleteWorkout(change.before);
    ++readSequence;
    workouts = saved.workouts;
    storageRevision = saved.revision;
    storageError = '';
    canRecover = false;
    if (change.draft) await change.draft.finish();
    return saved.previous;
  } catch (error) {
    // A storage event can arrive after the rejection. Refresh the list, leaving the form intact.
    await refreshDiary();
    throw error;
  } finally {
    saving = false;
    dialogs.forEach(dialog => { dialog.inert = false; });
  }
}
function emptyState(title, text, action = 'add', label = 'Добавить тренировку', symbol = 'wave') {
  return `<div class="empty-state"><span class="empty-symbol">${icon(symbol)}</span><h3>${title}</h3><p>${text}</p>${action ? `<button class="button secondary small" data-action="${action}">${icon(action === 'add' ? 'plus' : 'arrow')}${label}</button>` : ''}</div>`;
}
function regularityText(stats) {
  // summary uses unique local calendar dates and excludes future visits.
  if (stats.lastDate === today) return {
    title: 'Сегодня вы уже были на воде',
    text: stats.average === null
      ? 'Начало положено. После второго дня в бассейне мы рассчитаем ваш привычный интервал.'
      : `В среднем вы возвращаетесь в бассейн каждые ${number(stats.average)} дн. Продолжайте так, как комфортно вам.`,
    tag: 'Без спешки и давления', image: 'rhythm-today.webp', warm: false,
  };
  if (!stats.overdue) return null;
  return {
    title: 'Кажется, пора поплавать!',
    text: `Ваш привычный интервал — ${number(stats.average)} дн. Возможно, самое время запланировать встречу с водой.`,
    tag: 'Вода подождёт вас', image: 'rhythm-due.webp', warm: true,
  };
}
function statCard(label, value, unit, caption, symbol, accent = false) {
  return `<article class="stat-card ${accent ? 'accent' : ''}"><div class="stat-label">${label}${icon(symbol)}</div><div class="stat-value">${value}<span>${unit}</span></div><p>${caption}</p></article>`;
}
function render({ revealWorkoutId } = {}) {
  clearTimeout(diarySearchTimer);
  diarySearchTimer = null;
  if (view !== 'diary') diaryLimit = DIARY_PAGE_SIZE;
  const list = view === 'diary' ? diaryResults(revealWorkoutId) : null;
  stopYearJourney?.();
  stopYearJourney = null;
  const stats = summary(workouts, today);
  const titles = { dashboard: ['МОЁ ПРОСТРАНСТВО', 'Хороший день для воды'], diary: ['МОЯ ИСТОРИЯ', 'Дневник тренировок'], stats: ['МОЙ ПРОГРЕСС', 'Каждый заплыв имеет значение'], achievements: ['МОЙ ПРОГРЕСС', 'Личные достижения'], month: ['МОЯ ИСТОРИЯ В ЦИФРАХ', 'Месяц в воде'], year: ['МОЯ ИСТОРИЯ В ЦИФРАХ', 'Год в воде'] };
  const isReport = view === 'month' || view === 'year';
  const activeNav = view === 'achievements' || isReport ? 'stats' : view;
  const readOnlyMessage = !demo && !storageError && store.readOnlyMessage;
  app.innerHTML = `
    <a class="skip-link" href="#main">К содержимому</a>
    <aside class="sidebar">
      <a class="brand" href="#dashboard" aria-label="Нырок — на главную"><img class="brand-symbol" src="/src/nyrok-logo.svg" width="42" height="42" alt=""><span>нырок<span class="brand-dot">.</span><small>дневник плавания</small></span></a>
      <div class="sidebar-label">ВАШ ДНЕВНИК</div>
      <nav aria-label="Основная навигация">${nav.map(([key, symbol, label]) => `<a href="#${key}" class="nav-item ${activeNav === key ? 'active' : ''}" ${activeNav === key ? `aria-current="${view === key ? 'page' : 'location'}"` : ''}>${icon(symbol)}<span>${label}</span>${activeNav === key ? '<span class="nav-dot"></span>' : ''}</a>`).join('')}</nav>
      <button class="button primary sidebar-add" data-action="add">${icon('plus')}<span>Добавить тренировку</span></button>
      <div class="sidebar-note"><div class="small-waves">${icon('wave')}</div><p>Не быстрее других.<br>Ближе к себе.</p><span>Плывите в своём ритме</span></div>
      <div class="sidebar-bottom"><button class="nav-item" data-action="settings">${icon('settings')}<span>Данные и настройки</span></button><div class="local-label"><span class="status-dot"></span>Хранится на этом устройстве</div></div>
    </aside>
    <main id="main" class="${view === 'dashboard' ? 'journal-page' : view === 'diary' ? 'diary-page' : view === 'achievements' ? 'stats-page achievements-page' : view === 'month' ? 'stats-page monthly-page' : 'stats-page'}" tabindex="-1">
      ${demo ? `<div class="demo-banner"><span>${isReport ? 'Итоги рассчитаны по вашему дневнику. Демонстрационные записи здесь не используются.' : 'Вы смотрите пример. Эти записи не сохраняются в вашем дневнике.'}</span><button data-action="demo-off">Вернуться к моим данным ${icon('close')}</button></div>` : ''}
      ${storageError ? `<div class="error-banner" role="alert">${esc(storageError)} <button data-action="settings">Открыть данные</button></div>` : ''}
      ${readOnlyMessage ? `<div class="error-banner" role="alert">${esc(readOnlyMessage)}</div>` : ''}
      ${legacyResultsNotice(workouts)}
      ${activeNav !== view ? `<a class="text-link achievements-back" href="#stats">${icon('left')}К статистике</a>` : ''}
      ${view === 'dashboard' ? journalHeader() : `<header class="page-header"><div><p class="eyebrow">${titles[view][0]}</p><h1>${titles[view][1]}<span class="title-dot">.</span></h1><p class="header-date">${view === 'diary' ? 'Место для больших дистанций и маленьких побед.' : view === 'achievements' ? 'Ваши лучшие результаты за всю историю, по сегодняшний день.' : view === 'month' ? 'Соберите пройденный путь в одну историю.' : view === 'year' ? 'Ваши дистанции и личные рекорды за календарный год.' : 'Замечайте изменения, наслаждайтесь процессом.'}</p></div>${isReport ? '' : `<button class="button primary" data-action="add">${icon('plus')}<span>Добавить тренировку</span></button>`}</header>`}
      ${view === 'dashboard' ? dashboard(stats) : view === 'diary' ? diary(list.html) : view === 'achievements' ? achievements() : view === 'month' ? monthSummaryPage(demo ? realWorkouts : workouts, Boolean(storageError)) : view === 'year' ? yearSummaryPage(demo ? realWorkouts : workouts, reportYear, today) : statistics()}
      <footer class="page-footer"><span>НЫРОК <span class="footer-dot">•</span> В своём ритме</span><span>${icon('shield')} Только вы и ваша история</span></footer>
    </main>
    <nav class="mobile-nav" aria-label="Мобильная навигация">${nav.map(([key, symbol, label]) => `<a href="#${key}" class="${activeNav === key ? 'active' : ''}" ${activeNav === key ? `aria-current="${view === key ? 'page' : 'location'}"` : ''}>${icon(symbol)}${label}</a>`).join('')}<button data-action="settings">${icon('settings')}Данные</button></nav>`;
  if (list) list.mount();
  if (view === 'stats') mountPaceTooltip();
  if (isReport) {
    stopYearJourney = mountYearJourney(app);
    const mount = view === 'month' ? mountMonthSummary : mountYearShare;
    mount(app, { getWorkouts: () => demo ? realWorkouts : workouts, getStorageError: () => storageError, render, openModal, toast });
  }
}
function journalHeader() {
  return `<header class="journal-header">
    <div class="journal-hero">
      <div class="journal-hero-copy"><p class="journal-label">Моё пространство</p><h1>Хороший день<br>для <em>воды.</em></h1><p class="journal-greeting">Привет! Сегодня ${dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}.</p></div>
      <figure class="journal-poster" aria-hidden="true">
        <img src="/src/hero-swim.png" width="523" height="291" alt="">
      </figure>
      <div class="journal-header-actions"><button class="button primary" data-action="add">${icon('plus')}<span>Добавить тренировку</span></button><p aria-hidden="true">ВДОХ.<br>ВЫДОХ.<br>ПЛЫВЁМ.</p></div>
    </div>
  </header>`;
}
const calendarBands = [
  { below: 1000, label: 'Менее 1 000 м' },
  { below: 2000, label: '1 000–1 999 м' },
  { below: 2500, label: '2 000–2 499 м' },
  { below: Infinity, label: 'От 2 500 м' },
];

const yearOrbits = `<svg class="year-orbits" viewBox="0 0 144 76" fill="none" aria-hidden="true">
  <circle cx="79" cy="32" r="28" stroke="var(--slate)" stroke-width=".9"/>
  <ellipse cx="74" cy="34" rx="60" ry="16" transform="rotate(-18 74 34)" stroke="currentColor" stroke-width="1.3"/>
  <path d="M9 44 53 17 39 44Z" fill="currentColor"/>
  <circle cx="82" cy="31" r="19" fill="var(--coral)"/>
  <path d="M-60 0A60 16 0 0 0 60 0" transform="translate(74 34) rotate(-18)" stroke="currentColor" stroke-width="1.3"/>
  <circle cx="118" cy="10" r="4" fill="currentColor"/>
  <circle cx="31" cy="15" r="3" fill="var(--coral)"/>
  <path d="M107 54l11-17m-5 17 11-17m-5 17 11-17m-5 17 11-17" stroke="var(--slate)"/>
  <path d="M5 60Q16 53 27 60T49 60T71 60T93 60T115 60T137 60M5 67Q16 60 27 67T49 67T71 67T93 67T115 67T137 67" stroke="currentColor" stroke-width="1.6"/>
</svg>`;

function reportAnnouncements() {
  if (storageError) return '';
  const entries = demo ? realWorkouts : workouts;
  const month = summaryAnnouncementMonth(entries, today);
  const previousYear = Number(today.slice(0, 4)) - 1;
  const showYear = today.slice(5, 7) === '01' && Number(today.slice(8)) <= 14
    && entries.some(workout => workout.date.startsWith(`${previousYear}-`));
  if (!month && !showYear) return '';
  return `<div class="report-announcements">
    ${month ? `<aside class="report-announcement month-announcement report-paper" aria-labelledby="month-announcement-title">
      <div class="report-copy"><p class="journal-label">ВАША ИСТОРИЯ · ${monthLabel(month).toLocaleUpperCase('ru-RU')}</p>
        <h2 id="month-announcement-title">${dateLabel(`${month}-01`, { month: 'long' })} в воде. Итоги готовы<span>.</span></h2>
        <p>Вспомните свои дистанции и достижения</p></div>
      <span class="month-announcement-wave" aria-hidden="true">${icon('wave')}</span>
      <a href="#month" class="text-link">Посмотреть итоги ${icon('arrow')}</a>
    </aside>` : ''}
    ${showYear ? `<aside class="report-announcement year-announcement" aria-labelledby="year-announcement-title">
      <div class="report-copy"><p class="journal-label">ВАША ИСТОРИЯ · ${previousYear}</p>
        <h2 id="year-announcement-title">Год в воде<span>.</span></h2>
        <p>От первого заплыва до последнего</p></div>
      ${yearOrbits}
      <a href="#year/${previousYear}" class="text-link">Открыть отчёт ${icon('arrow')}</a>
    </aside>` : ''}
  </div>`;
}

function dashboard(stats) {
  const rhythm = regularityText(stats);
  const distance = formatTotalDistance(stats.monthDistance);
  const recent = sortedWorkouts(workouts.filter(w => w.date <= today)).slice(0, 3);
  const markers = recordMarkers(recent);
  const todayWorkout = !demo && stats.lastDate === today
    ? sortedWorkouts(workouts.filter(w => w.date === today && canShareWorkout(w, today)))[0] : null;
  return `${reportAnnouncements()}
    <section class="journal-month" aria-labelledby="month-heading">
      <div class="journal-section-heading"><h2 id="month-heading">Этот месяц <span>/ ${dateLabel(`${today.slice(0, 7)}-01`, { month: 'long' })}</span></h2><a href="#stats" class="text-link">Вся статистика ${icon('arrow')}</a></div>
      <div class="journal-metrics">
        <div class="journal-distance"><span class="journal-label">Дистанция за месяц</span><div><strong>${distance.value}</strong><span>${distance.unit}</span></div><p>Каждый метр имеет значение</p></div>
        <dl class="journal-facts">
          <div><dt>${icon('wave')}<span>Тренировок за месяц</span></dt><dd>${number(stats.monthCount)}</dd></div>
          <div><dt>${icon('clock')}<span>Последний раз</span></dt><dd>${stats.lastDate ? dateLabel(stats.lastDate, { day: 'numeric', month: 'short' }).replace('.', '') : '—'}</dd></div>
          <div><dt>${icon('rhythm')}<span>Средний интервал</span></dt><dd>${stats.average === null ? '—' : `${number(stats.average)} <small>дн.</small>`}</dd></div>
        </dl>
        <div class="journal-distance-art" aria-hidden="true"><img src="/src/month-water.png" width="430" height="290" alt=""></div>
      </div>
    </section>
    <section class="journal-lower${rhythm ? '' : ' without-rhythm'}" aria-label="Календарь и регулярность">
      <article class="journal-calendar"><div class="journal-section-heading"><h2>Дни в воде</h2>
        <span class="legend"><span>Меньше метров</span>${calendarBands.map(({ label }, index) => `<i class="distance-band-${index}" title="${label}" role="img" aria-label="${label}"></i>`).join('')}<span>Больше метров</span></span>
      </div>${calendar()}</article>
      ${rhythm ? `<article class="journal-rhythm${rhythm.warm ? ' journal-rhythm--warm' : ''}"><div class="journal-rhythm-copy"><div class="journal-rhythm-heading"><span class="journal-label">Регулярность</span>${icon('wave')}</div><p class="journal-rhythm-tag">${rhythm.tag}</p><h2>${todayWorkout ? `<button type="button" class="journal-rhythm-link" data-action="detail" data-id="${esc(todayWorkout.id)}" aria-label="Открыть последнюю сегодняшнюю тренировку"><span>${rhythm.title}</span>${icon('arrow')}</button>` : rhythm.title}</h2><p class="journal-rhythm-text">${rhythm.text}</p>${todayWorkout ? shareWorkoutButton(todayWorkout.id) : ''}</div><img class="journal-rhythm-art" src="/src/${rhythm.image}" width="1806" height="871" alt="" aria-hidden="true"></article>` : ''}
    </section>
    <section class="journal-recent" aria-labelledby="recent-heading"><div class="journal-section-heading"><h2 id="recent-heading">Последние тренировки</h2><a class="text-link" href="#diary">Весь дневник ${icon('arrow')}</a></div>${recent.length ? `<div class="recent-list">${recent.map(w => workoutRow(w, markers, true)).join('')}</div>` : emptyState('Здесь начинается ваша история', 'Запишите посещение бассейна — даже если не считали метры и минуты.', 'add', 'Записать первый заплыв')}</section>
    ${!workouts.length && !demo ? `<div class="demo-invite"><span>Хотите посмотреть, как оживает дневник?</span><button class="text-link" data-action="demo-on">Открыть пример ${icon('arrow')}</button></div>` : ''}`;
}
function calendar() {
  const first = new Date(`${calendarMonth}-01T12:00:00`);
  const leading = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const visits = new Map();
  workouts.filter(w => w.date.startsWith(calendarMonth)).forEach(w => {
    const day = visits.get(w.date) ?? { count: 0, distance: null };
    const meters = totalDistance(w);
    day.count++;
    if (meters != null) day.distance = (day.distance ?? 0) + meters;
    visits.set(w.date, day);
  });

  return `<div class="calendar-toolbar"><h3>${monthLabel(calendarMonth)}</h3><div><button class="calendar-today" data-action="calendar-today">Сегодня</button><button class="icon-button" data-action="prev-month" aria-label="Предыдущий месяц">${icon('left')}</button><button class="icon-button" data-action="next-month" aria-label="Следующий месяц">${icon('right')}</button></div></div>
    <div class="calendar-grid"><div class="week-label">Пн</div><div class="week-label">Вт</div><div class="week-label">Ср</div><div class="week-label">Чт</div><div class="week-label">Пт</div><div class="week-label weekend">Сб</div><div class="week-label weekend">Вс</div>
    ${Array.from({ length: leading }, () => '<span class="calendar-spacer"></span>').join('')}
    ${Array.from({ length: days }, (_, i) => {
      const key = `${calendarMonth}-${String(i + 1).padStart(2, '0')}`;
      const { count = 0, distance = null } = visits.get(key) ?? {};
      const band = count ? calendarBands.findIndex(({ below }) => (distance ?? 0) < below) : -1;
      const tooltip = count ? distanceLabel(distance) + (distance === null ? '' : ' за день') : '';
      return `<button class="day ${count ? `has-workout distance-band-${band}` : ''} ${key === today ? 'today' : ''} ${key > today ? 'future' : ''}" data-action="day" data-date="${key}" ${key === today ? 'aria-current="date"' : ''} ${tooltip ? `title="${tooltip}"` : ''} aria-label="${dateLabel(key, { day: 'numeric', month: 'long', year: 'numeric' })}, ${count} ${plural(count, 'тренировка', 'тренировки', 'тренировок')}${tooltip ? ', ' + tooltip : ''}"><span>${i + 1}</span>${count ? `<span class="day-dots">${Array.from({ length: Math.min(count, 3) }, () => '<i></i>').join('')}</span>` : ''}</button>`;
    }).join('')}</div><div class="calendar-footer"><span>${visits.size} ${plural(visits.size, 'день', 'дня', 'дней')} в воде в этом месяце</span><span>Ваше время для себя</span></div>`;
}
const hasTimedResults = w => exercisesOf(w).some(exercise => exercise.results.length);
function recordMarkers(entries) {
  const markers = new Map();
  if (!entries.some(hasTimedResults)) return markers;
  // Filters affect visible rows only. Records always come from the full diary.
  for (const { id, exerciseId } of personalBests(workouts, today)) {
    if (!markers.has(id)) markers.set(id, new Set());
    markers.get(id).add(exerciseId);
  }
  return markers;
}
function workoutRow(w, markers, compact = false) {
  const isTimed = compact && hasTimedResults(w);
  const records = markers.get(w.id);
  const exerciseCount = exercisesOf(w).length;
  const duration = totalDuration(w);
  const distance = totalDistance(w);
  const title = esc(w.title || (w.style ? STYLES[w.style] : 'Тренировка'));
  const record = records ? `<span class="record-marker" aria-label="Личный рекорд">${icon('trophy')}</span>` : '';
  const share = !compact && !demo && w.date === dateKey() && canShareWorkout(w) ? shareWorkoutButton(w.id) : '';
  const rowTag = compact ? 'button' : 'div';
  const row = `<${rowTag} class="workout-row ${compact ? 'compact' : ''}" data-action="detail" data-id="${esc(w.id)}">
    ${compact ? `<span class="workout-symbol ${isTimed ? 'timed' : ''}">${icon(isTimed ? 'clock' : 'wave')}</span>` : `<time class="entry-date" datetime="${esc(w.date)}" aria-label="${dateLabel(w.date, { day: 'numeric', month: 'long', year: 'numeric' })}"><span class="entry-day">${w.date.slice(8)}</span><span class="entry-date-caption"><span>${dateLabel(w.date, { month: 'short' }).replace('.', '')}</span><span>${dateLabel(w.date, { weekday: 'short' })}</span></span></time>`}
    <span class="workout-description"><span class="workout-title">${compact ? title : `<button type="button" class="workout-title-button" data-action="detail" data-id="${esc(w.id)}">${title}</button>`}${compact ? record : record || share ? `<span class="workout-title-icons">${record}${share}</span>` : ''}</span><span class="workout-subtitle">${compact ? `${dateLabel(w.date)} · ` : ''}${exerciseCount} ${plural(exerciseCount, 'задание', 'задания', 'заданий')}</span>${!compact && w.comment ? `<span class="workout-comment">${esc(w.comment)}</span>` : ''}</span>
    <span class="workout-numbers${!compact && distance === null ? ' unknown-distance' : ''}"><strong>${!compact && distance !== null ? `${number(distance)} <small>м</small>` : distanceLabel(distance)}</strong><span>${duration !== null ? `${formatCentiseconds(w.durationCs)} мин:сек` : 'В своём ритме'}</span></span>${icon('right', 'row-arrow')}</${rowTag}>`;
  if (compact) return row;
  const recordIds = records ? ` data-records="${esc([...records].join(' '))}"` : '';
  return `<div class="diary-entry"><div class="diary-entry-header">${row}</div>${exerciseCount ? `<details class="exercise-disclosure" data-id="${esc(w.id)}"${recordIds}><summary>Задания (${exerciseCount})</summary></details>` : ''}</div>`;
}
function diary(results) {
  const months = [...new Set(workouts.map(w => w.date.slice(0, 7)))].sort().reverse();
  return `<div class="diary-toolbar"><div class="diary-inputs"><label class="search-box">${icon('search')}<input id="diary-search" type="search" placeholder="Найти в дневнике" aria-label="Поиск по комментариям, стилю и дистанции" maxlength="200" value="${esc(filterSearch)}"></label><select id="diary-month" aria-label="Месяц тренировок"><option value="">Все месяцы</option>${months.map(key => `<option value="${key}" ${filterMonth === key ? 'selected' : ''}>${monthLabel(key)}</option>`).join('')}</select></div><button type="button" class="button secondary small diary-library-button" data-action="library">${icon('book')}Библиотека</button></div>
    <div id="diary-results">${results}</div>`;
}

function updateDiaryResults(delay = 0) {
  clearTimeout(diarySearchTimer);
  diaryLimit = DIARY_PAGE_SIZE;
  const update = () => {
    diarySearchTimer = null;
    const list = diaryResults();
    document.querySelector('#diary-results').innerHTML = list.html;
    list.mount();
  };
  if (delay) diarySearchTimer = setTimeout(update, delay);
  else update();
}

function diaryResults(revealWorkoutId) {
  const query = filterSearch.toLocaleLowerCase('ru');
  const items = sortedWorkouts(workouts.filter(w =>
    (!filterMonth || w.date.startsWith(filterMonth)) &&
    (!query || `${w.title} ${w.comment} ${STYLES[w.style] || ''} ${totalDistance(w) || ''} ${exercisesOf(w).map(e => `${e.description} ${e.technique} ${STYLES[e.style]} ${e.distance}`).join(' ')}`.toLocaleLowerCase('ru').includes(query))));
  const markers = recordMarkers(items);
  const totals = new Map();
  items.forEach((w, index) => {
    const key = w.date.slice(0, 7);
    totals.set(key, (totals.get(key) || 0) + (totalDistance(w) || 0));
    if (w.id === revealWorkoutId && index >= diaryLimit) {
      diaryLimit = (Math.floor(index / DIARY_PAGE_SIZE) + 1) * DIARY_PAGE_SIZE;
    }
  });

  // Only the button for this result set retains the sorted entries and record markers.
  function batch(start, end) {
    const groups = new Map();
    for (const w of items.slice(start, end)) {
      const key = w.date.slice(0, 7);
      groups.set(key, (groups.get(key) || '') + workoutRow(w, markers));
    }
    const previous = items[start - 1]?.date.slice(0, 7);
    if (groups.has(previous)) {
      document.querySelector(`#diary-list-${previous}`).insertAdjacentHTML('beforeend', groups.get(previous));
      groups.delete(previous);
    }
    return [...groups].map(([key, rows]) => `<section class="diary-group"><div class="section-intro"><h2>${monthLabel(key)}</h2><span class="muted">${number(totals.get(key))} м</span></div><div class="panel diary-list" id="diary-list-${key}">${rows}</div></section>`).join('');
  }

  let shown = Math.min(items.length, diaryLimit);
  const html = `<div class="diary-count">${items.length} ${plural(items.length, 'запись', 'записи', 'записей')} <span>Всё начинается с одного заплыва</span></div>
    ${items.length ? batch(0, shown) : `<section class="panel">${emptyState(workouts.length ? 'Таких записей пока нет' : 'Ваша история начинается здесь', workouts.length ? 'Попробуйте другой месяц или поисковый запрос.' : 'Добавляйте тренировки с результатами или просто отмечайте дни, проведённые в бассейне.', workouts.length ? 'reset-filters' : 'add', workouts.length ? 'Сбросить фильтры' : 'Добавить тренировку', 'book')}</section>`}
    ${shown < items.length ? '<button type="button" class="button secondary diary-more" id="diary-more">Показать ещё</button>' : ''}`;
  function mount() {
    if (shown === items.length) return;
    const button = document.querySelector('#diary-more');
    button.addEventListener('click', () => {
      if (diarySearchTimer != null || !button.isConnected) return;
      diaryLimit = shown + DIARY_PAGE_SIZE;
      const next = Math.min(diaryLimit, items.length);
      const sections = batch(shown, next);
      if (sections) button.insertAdjacentHTML('beforebegin', sections);
      shown = next;
      if (shown === items.length) button.remove();
    });
  }
  return { html, mount };
}
function barChart(series, metric, label, unit, daily = false) {
  const max = Math.max(...series.map(item => item[metric]), 1);
  const current = item => item.end ? item.key <= today && item.end >= today : daily ? item.key === today : item.key === today.slice(0, 7);
  const axisLabel = item => item.end ? `${dateLabel(item.key, { day: 'numeric', month: 'short' }).replace('.', '')}<br>– ${dateLabel(item.end, { day: 'numeric', month: 'short' }).replace('.', '')}`
    : daily ? `${dateLabel(item.key, { weekday: 'short' })}<br>${dateLabel(item.key, { day: 'numeric' })}`
    : dateLabel(`${item.key}-01`, { month: 'short' }).replace('.', '');
  return `<div class="bar-chart" role="img" aria-label="${label}: ${series.map(item => `${item.key}${item.end ? ' — ' + item.end : ''} — ${item.future ? 'будущий период, нет данных' : `${item[metric]} ${unit}`}`).join('; ')}"><div class="chart-gridlines"><span>${number(max)}</span><span>${number(max / 2)}</span><span>0</span></div><div class="bars">${series.map(item => `<div class="bar-column${item.future ? ' future' : ''}"><span class="bar-number">${item.future ? '—' : number(item[metric])}</span><div class="bar-track"><div class="bar ${current(item) ? 'current' : ''}" style="height:${item[metric] ? Math.max(2, item[metric] / max * 100) : 0}%"></div></div><span class="bar-label">${axisLabel(item)}</span></div>`).join('')}</div></div>`;
}
function statistics() {
  const { selected, stats, chartSeries, records, favorites } = statisticsData(workouts, statsPeriod, today);
  const distance = formatTotalDistance(stats.distance);
  recordPreview ??= createRecordPreview(personalBests(workouts, today));
  const previewRecords = recordPreview(records);
  if (!records.some(w => recordKey(w) === selectedPace)) selectedPace = records[0] ? recordKey(records[0]) : '';
  const daily = statsPeriod === 'week';
  const chartRange = daily ? 'Текущая неделя · будущие дни без данных'
    : statsPeriod === 'month' ? `${monthLabel(today.slice(0, 7))} · полные недели пн–вс` : '6 последних календарных месяцев';
  return `<div class="stats-period"><div class="segmented" role="group" aria-label="Период статистики">${[['week', 'Неделя'], ['month', 'Месяц'], ['all', 'Всё время']].map(([key, label]) => `<button data-action="stats-period" data-value="${key}" class="${statsPeriod === key ? 'selected' : ''}" aria-pressed="${statsPeriod === key}">${label}</button>`).join('')}</div><p>По ${dateLabel(today, { day: 'numeric', month: 'long', year: 'numeric' })} включительно</p>
    <div class="report-links">
      <a href="#month" class="report-paper">
        <svg class="report-mark" viewBox="0 0 32 32" fill="none" aria-hidden="true">
          <circle cx="16" cy="12" r="9" fill="var(--coral)"/>
          <g stroke="currentColor" stroke-width="1.5" stroke-linecap="round">
            <path d="M2 18Q9 14 16 18T30 18V23H2Z" fill="var(--white)" stroke="none"/>
            <path d="M2 18Q9 14 16 18T30 18M2 22Q9 18 16 22T30 22M2 26Q9 22 16 26T30 26"/>
          </g>
        </svg>
        <span>Месяц в воде<small>Итоги месяца</small></span>${icon('arrow')}
      </a>
      <a href="#year" class="report-night">
        <svg class="report-mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" aria-hidden="true">
          <circle cx="16" cy="16" r="13.5" opacity=".55"/>
          <circle cx="16" cy="16" r="9.5"/>
          <ellipse cx="16" cy="16" rx="16.5" ry="5.5" transform="rotate(-32 16 16)"/>
          <circle cx="16" cy="16" r="2.5" fill="currentColor"/>
          <circle cx="25" cy="6" r="1.6" fill="currentColor"/>
        </svg>
        <span>Год в воде<small>Итоги года</small></span>${icon('arrow')}
      </a>
    </div>
  </div>
    <section class="stats-overview" aria-label="Общие показатели за выбранный период">
    <article class="stats-distance"><h2>Вся дистанция</h2><div class="stats-distance-value">${distance.value}<span>${distance.unit}</span></div><p>${stats.unknownDistance ? `${stats.unknownDistance} ${plural(stats.unknownDistance, 'запись', 'записи', 'записей')} без дистанции` : 'Каждый известный метр'}</p></article>
    <div class="stats-facts">
      ${statCard('Всего тренировок', number(stats.total), '', `${stats.days} ${plural(stats.days, 'день', 'дня', 'дней')} посещения бассейна`, 'wave')}
      ${statCard('Средний перерыв', stats.average === null ? '—' : number(stats.average), stats.average === null ? '' : 'дн.', 'Между тренировочными днями', 'rhythm')}
      ${statCard('Средняя дистанция за тренировку', number(stats.averageDistance), 'м', 'Дистанция / число тренировок', 'wave')}
    </div>
    </section>
    <section class="charts-grid"><article class="panel chart-panel"><div class="panel-heading"><div><p class="eyebrow">РЕГУЛЯРНОСТЬ</p><h2>Встречи с водой</h2></div></div><p class="chart-description">Количество тренировок · ${chartRange}</p>${barChart(chartSeries, 'count', 'Количество тренировок', 'тренировок', daily)}</article>
    <article class="panel chart-panel"><div class="panel-heading"><div><p class="eyebrow">ДИСТАНЦИЯ</p><h2>Метр за метром</h2></div><span class="chart-unit">метры</span></div><p class="chart-description">Известная дистанция · ${chartRange}</p>${barChart(chartSeries, 'distance', daily ? 'Дистанция по дням' : statsPeriod === 'month' ? 'Дистанция по неделям месяца' : 'Дистанция по месяцам', 'м', daily)}</article></section>
    <article class="panel pace-panel"><div class="panel-heading"><div><p class="eyebrow">ЗАПЛЫВЫ НА ВРЕМЯ</p><h2>Как меняется ваш темп</h2></div>${records.length ? `<select id="pace-selection" aria-label="Дистанция, стиль и техника для графика темпа">${records.map(w => `<option value="${esc(recordKey(w))}" ${recordKey(w) === selectedPace ? 'selected' : ''}>${w.distance} м · ${STYLES[w.style]}${w.technique ? ' · ' + esc(w.technique) : ''}</option>`).join('')}</select>` : ''}</div><p class="chart-description">Темп на 100 м · лучший результат каждого дня за выбранный период. Дистанции, стили и техники учитываются отдельно. Нажмите на точку, чтобы увидеть время.</p>${records.length ? paceChart(dailyPaceSeries(selected, selectedPace)) : emptyState('В этом периоде пока нет результатов', 'Выберите другой период или запишите время заплыва. Результаты сравниваются на одинаковой дистанции, в одном стиле и с одинаковым уточнением техники.', 'add-timed', 'Записать результат', 'chart')}</article>
    ${favoriteDistancesPanel(favorites)}
    <article class="panel records-panel"><div class="panel-heading"><div><p class="eyebrow">ЛИЧНЫЕ ДОСТИЖЕНИЯ</p><h2>Ваши лучшие заплывы</h2></div><span class="record-badge">${icon('trophy')} Маленькие победы</span></div>${records.length ? `<div class="table-wrap"><table><thead><tr><th>Дистанция и стиль</th><th>Результат</th><th>Темп / 100 м</th><th>Дата</th><th><span class="sr-only">Подробнее</span></th></tr></thead><tbody>${previewRecords.map(w => `<tr><td><strong>${w.distance} м</strong><span class="table-style">${STYLES[w.style]}${w.technique ? ' · ' + esc(w.technique) : ''}</span></td><td class="best-time">${formatCentiseconds(w.timeCs)}</td><td>${formatCentiseconds(pace(w) * 100)}</td><td>${dateLabel(w.date, { day: 'numeric', month: 'short', year: 'numeric' })}</td><td><button class="icon-button" data-action="detail" data-id="${esc(w.id)}" aria-label="Открыть рекорд ${w.distance} м ${STYLES[w.style]}">${icon('arrow')}</button></td></tr>`).join('')}</tbody></table></div>` : `<p class="records-empty">Здесь появятся лучшие результаты для каждой дистанции и стиля. Соревнуйтесь только с собой — и только если хочется.</p>`}<div class="records-footer"><a href="#achievements" class="text-link">Все достижения ${icon('arrow')}</a></div></article>`;
}
function favoriteDistancesPanel(items) {
  return `<article class="panel favorites-panel" aria-labelledby="favorites-heading"><div class="panel-heading"><div><p class="eyebrow">ВАШ РИТМ</p><h2 id="favorites-heading">Любимые дистанции</h2></div></div>
    ${items.length ? `<ol class="favorite-list">${items.map((item, index) => `<li>
      <span class="favorite-rank" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span>
      <div class="favorite-info"><h3>${number(item.distance)} м · ${STYLES[item.style]}</h3>${item.technique ? `<p>${esc(item.technique)}</p>` : ''}</div>
      <dl class="favorite-values"><div><dt class="sr-only">Количество выполнений</dt><dd>${number(item.count)} ${plural(item.count, 'раз', 'раза', 'раз')}</dd></div><div><dt class="sr-only">Суммарная дистанция</dt><dd>${number(item.totalDistance)} м</dd></div></dl>
      <div class="favorite-bar" aria-hidden="true"><span style="width:${item.count / items[0].count * 100}%"></span></div>
    </li>`).join('')}</ol>` : '<p class="favorites-empty">В этом периоде пока нет упражнений. Здесь появятся дистанции, к которым вы возвращаетесь чаще всего.</p>'}
  </article>`;
}
function achievementRow(distance, style, record) {
  const label = `${distance} м · ${STYLES[style]}${record?.technique ? ' · ' + record.technique : ''}`;
  return `<li class="achievement-row ${record ? 'has-record' : 'not-yet'}">
    <div class="achievement-discipline"><strong>${STYLES[style]}</strong>${record?.technique ? `<span>${esc(record.technique)}</span>` : ''}</div>
    ${record ? `<dl class="achievement-values">
      <div><dt>Лучшее время</dt><dd class="achievement-time">${formatCentiseconds(record.timeCs)}</dd></div>
      <div><dt>Темп / 100 м</dt><dd>${formatCentiseconds(pace(record) * 100)}</dd></div>
      <div><dt>Дата</dt><dd class="achievement-date">${dateLabel(record.date, { day: 'numeric', month: 'short', year: 'numeric' })}</dd></div>
    </dl><div class="achievement-actions"><button class="icon-button achievement-open achievement-history-button" data-action="achievement-history" data-record-key="${esc(recordKey(record))}" title="История достижения" aria-label="История достижения: ${esc(label)}">${icon('history')}</button><button class="icon-button achievement-open" data-action="detail" data-id="${esc(record.id)}" title="Открыть тренировку" aria-label="Открыть тренировку: ${esc(label)}">${icon('arrow')}</button></div>` : '<p class="achievement-pending">Ещё не проплыто</p>'}
  </li>`;
}
function achievementGroup(group, idPrefix = 'achievement-distance') {
  const headingId = `${idPrefix}-${group.distance}`;
  return `<section class="achievement-group" aria-labelledby="${headingId}"><h3 id="${headingId}" class="achievement-distance">${number(group.distance)} <span>м</span></h3><ul class="achievement-list">${group.disciplines.map(({ style, record }) => achievementRow(group.distance, style, record)).join('')}</ul></section>`;
}
function achievements() {
  const { standard, other } = achievementsData(workouts, today);
  const otherGroups = new Map();
  for (const record of other) {
    if (!otherGroups.has(record.distance)) otherGroups.set(record.distance, { distance: record.distance, disciplines: [] });
    otherGroups.get(record.distance).disciplines.push({ style: record.style, record });
  }
  return `<section class="achievements-standard" aria-labelledby="standard-achievements">
    <div class="panel-heading"><div><p class="eyebrow">КЛАССИКА ЖАНРА</p><h2 id="standard-achievements">Стандартные дисциплины</h2></div></div>
    <p class="achievements-description">25-метровый бассейн · дистанция и стиль без дополнительного уточнения техники. Каждая непройденная дистанция — приглашение попробовать.</p>
    ${standard.map(group => achievementGroup(group)).join('')}
    </section>
    <section class="achievements-other" aria-labelledby="other-achievements"><div class="panel-heading"><div><p class="eyebrow">МОЙ СОБСТВЕННЫЙ МАРШРУТ</p><h2 id="other-achievements">Другие достижения</h2></div></div><p class="achievements-description">Другие дистанции, стили и заплывы с уточнением техники.</p>
    ${other.length ? [...otherGroups.values()].map(group => achievementGroup(group, 'other-achievement-distance')).join('') : '<p class="records-empty">Здесь появятся ваши рекорды на других дистанциях и в отдельных техниках.</p>'}</section>`;
}
function showAchievementHistory(key) {
  const history = achievementHistory(workouts, key, today);
  if (!history.first) return toast('Для этой дисциплины пока нет результатов.');
  const { first, best, improvementCs, events, daily } = history;
  const label = `${best.distance} м · ${STYLES[best.style]}${best.technique ? ' · ' + best.technique : ''}`;
  const date = value => dateLabel(value, { day: 'numeric', month: 'long', year: 'numeric' });
  const seconds = value => `${Math.floor(value / 100)},${String(value % 100).padStart(2, '0')}`;
  openModal('История достижения', `<div class="achievement-history-content">
    <p class="modal-subtitle">${esc(label)}</p>
    <dl class="history-summary">
      <div><dt>Первый результат</dt><dd><strong>${formatCentiseconds(first.timeCs)}</strong><time datetime="${first.date}">${date(first.date)}</time></dd></div>
      <div><dt>Текущий рекорд</dt><dd><strong>${formatCentiseconds(best.timeCs)}</strong><time datetime="${best.date}">${date(best.date)}</time></dd></div>
      <div><dt>Улучшение с первого результата</dt><dd><strong>${seconds(improvementCs)} <small>с</small></strong></dd></div>
    </dl>
    <section class="history-section" aria-labelledby="history-timeline-heading"><h3 id="history-timeline-heading">Путь к рекорду</h3>
      <ol class="history-timeline">${events.map(event => `<li><div><time datetime="${event.date}">${date(event.date)}</time><div class="history-event-result"><strong>${formatCentiseconds(event.timeCs)}</strong><span>${event.improvementCs === null ? 'Первый результат' : `Быстрее на ${seconds(event.improvementCs)} с`}</span></div></div><button class="icon-button" data-action="history-workout" data-id="${esc(event.id)}" title="Открыть тренировку" aria-label="Открыть тренировку ${date(event.date)}, результат ${formatCentiseconds(event.timeCs)}">${icon('arrow')}</button></li>`).join('')}</ol>
    </section>
    <section class="history-section" aria-labelledby="history-swims-heading"><h3 id="history-swims-heading">Все заплывы</h3><p class="chart-description">Темп на 100 м · лучший результат каждого дня за всю историю, включая дни без улучшения рекорда. Нажмите на точку, чтобы увидеть время.</p>${paceChart(daily, 'achievement-history-tooltip')}</section>
  </div>`, true);
  const dialog = modalRoot.querySelector('dialog');
  dialog.classList.add('history-modal');
  mountPaceTooltip(dialog);
}
function paceChart(series, tooltipId = 'pace-tooltip') {
  if (!series.length) return '<p class="records-empty">В этом периоде пока нет результатов.</p>';
  const width = 820, height = 190, pad = 35;
  const min = Math.max(0, Math.floor(Math.min(...series.map(w => w.pace)) / 10) * 10 - 10);
  const max = Math.ceil(Math.max(...series.map(w => w.pace)) / 10) * 10 + 10;
  const firstDay = dayNumber(series[0].date), lastDay = dayNumber(series.at(-1).date);
  const x = date => firstDay === lastDay ? width / 2 : 66 + (dayNumber(date) - firstDay) / (lastDay - firstDay) * (width - 100);
  const y = value => pad + (max - value) / (max - min) * (height - pad * 2);
  // Keep calendar spacing, but omit crowded labels; every date remains in the tooltip/table.
  const labels = new Set([0, series.length - 1]);
  let previousLabelX = x(series[0].date);
  series.forEach((w, i) => {
    const position = x(w.date);
    if (position - previousLabelX >= 90 && x(series.at(-1).date) - position >= 90) {
      labels.add(i); previousLabelX = position;
    }
  });
  return `${series.length === 1 ? '<p class="single-point-note">Первая точка есть. После такого заплыва в другой день появится линия прогресса.</p>' : ''}
    <div class="pace-chart"><svg viewBox="0 0 ${width} ${height + 30}" role="group" aria-label="Динамика темпа: лучший результат за каждый тренировочный день">
    ${[min, (min + max) / 2, max].map(value => `<line x1="58" x2="${width - 20}" y1="${y(value)}" y2="${y(value)}" stroke="#e8ecec" stroke-dasharray="4 5"/><text x="0" y="${y(value) + 4}" fill="#6b7d86" font-size="12">${formatTime(value)}</text>`).join('')}
    ${series.length > 1 ? `<polyline points="${series.map(w => `${x(w.date)},${y(w.pace)}`).join(' ')}" fill="none" stroke="#667f91" stroke-width="3" stroke-linejoin="round"/>` : ''}
    ${series.map((w, i) => {
      const date = dateLabel(w.date, { day: 'numeric', month: 'long', year: 'numeric' });
      const time = formatCentiseconds(w.timeCs);
      const label = `${w.distance} м · ${STYLES[w.style]}${w.technique ? ' · ' + w.technique : ''}`;
      return `<g class="pace-point${i === series.length - 1 ? ' latest' : ''}" tabindex="0" role="button" aria-label="${esc(`${date}: лучшее время ${time}, ${label}`)}" data-pace-date="${esc(date)}" data-pace-time="${time}" data-pace-label="${esc(label)}"><circle class="pace-hit" cx="${x(w.date)}" cy="${y(w.pace)}" r="20"/><circle class="pace-dot" cx="${x(w.date)}" cy="${y(w.pace)}" r="5" stroke-width="2"/></g>${labels.has(i) ? `<text x="${x(w.date)}" y="${height + 14}" text-anchor="middle" font-size="12">${dateLabel(w.date, { day: 'numeric', month: 'short' })}</text>` : ''}`;
    }).join('')}
    </svg><div id="${tooltipId}" class="pace-tooltip" role="tooltip" hidden></div></div><details class="chart-data"><summary>Лучшие результаты по дням (${series.length})</summary><div class="table-wrap"><table><thead><tr><th>Дата</th><th>Результат</th><th>Темп / 100 м</th></tr></thead><tbody>${series.map(w => `<tr><td>${dateLabel(w.date, { day: 'numeric', month: 'long', year: 'numeric' })}</td><td>${formatCentiseconds(w.timeCs)}</td><td>${formatCentiseconds(w.pace * 100)}</td></tr>`).join('')}</tbody></table></div></details>`;
}
function hidePaceTooltip() {
  document.querySelectorAll('.pace-tooltip').forEach(tooltip => { tooltip.hidden = true; });
  document.querySelectorAll('.pace-point[aria-describedby]').forEach(point => point.removeAttribute('aria-describedby'));
}
function mountPaceTooltip(root = app) {
  const tooltip = root.querySelector('.pace-tooltip');
  if (!tooltip) return;
  const show = point => {
    hidePaceTooltip();
    tooltip.innerHTML = `<span>${esc(point.dataset.paceDate)}</span><strong>${point.dataset.paceTime}</strong><span>Лучшее время · ${esc(point.dataset.paceLabel)}</span>`;
    tooltip.hidden = false;
    point.setAttribute('aria-describedby', tooltip.id);
    const anchor = point.querySelector('.pace-dot').getBoundingClientRect();
    const box = tooltip.getBoundingClientRect();
    const left = Math.max(12, Math.min(anchor.left + anchor.width / 2 - box.width / 2, document.documentElement.clientWidth - box.width - 12));
    const preferredTop = anchor.top >= box.height + 20 ? anchor.top - box.height - 10 : anchor.bottom + 10;
    const top = Math.max(12, Math.min(preferredTop, document.documentElement.clientHeight - box.height - 12));
    tooltip.style.left = `${left}px`;
    tooltip.style.top = `${top}px`;
  };
  for (const point of root.querySelectorAll('.pace-point')) {
    point.addEventListener('pointerenter', event => { if (event.pointerType !== 'touch') show(point); });
    point.addEventListener('pointerleave', event => {
      if (document.activeElement !== point && !tooltip.contains(event.relatedTarget)) hidePaceTooltip();
    });
    point.addEventListener('focus', () => show(point));
    point.addEventListener('blur', hidePaceTooltip);
    point.addEventListener('click', () => show(point));
    point.addEventListener('keydown', event => {
      if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); show(point); }
      else if (event.key === 'Escape') {
        if (!point.closest('dialog')) event.preventDefault();
        hidePaceTooltip();
      }
    });
  }
  tooltip.addEventListener('pointerleave', () => {
    if (!document.activeElement?.classList.contains('pace-point')) hidePaceTooltip();
  });
}
function openModal(title, body, wide = false) {
  activeShare?.dispose(); activeShare = null;
  recordNotifier.clear();
  hidePaceTooltip();
  activeEditor?.dispose(); activeEditor = null;
  lastFocus = document.activeElement;
  modalRoot.innerHTML = `<dialog class="modal ${wide ? 'wide' : ''}" aria-labelledby="modal-title"><div class="modal-heading"><h2 id="modal-title">${title}</h2><button class="icon-button" data-action="close-modal" aria-label="Закрыть окно">${icon('close')}</button></div>${body}</dialog>`;
  const dialog = modalRoot.querySelector('dialog');
  document.body.classList.add('modal-open');
  dialog.showModal();
  dialog.addEventListener('cancel', event => { event.preventDefault(); closeModal(); });
}
function closeModal(force = false, restoreShare = true) {
  if (saving) return false;
  if (!force && activeEditor && !activeEditor.canClose()) return false;
  const sharing = activeShare;
  sharing?.dispose(); activeShare = null;
  hidePaceTooltip();
  activeEditor?.dispose(); activeEditor = null;
  modalRoot.querySelector('dialog')?.close();
  modalRoot.innerHTML = '';
  if (sharing) {
    lastFocus = sharing.originFocus;
    if (restoreShare && !force && sharing.returnDialog) {
      modalRoot.append(sharing.returnDialog);
      sharing.returnDialog.showModal();
      sharing.returnFocus?.focus({ preventScroll: true });
      sharing.returnDialog.scrollTop = sharing.returnScroll;
      window.scrollTo({ left: sharing.scrollX, top: sharing.scrollY, behavior: 'instant' });
      return true;
    }
  }
  document.body.classList.remove('modal-open');
  if (lastFocus?.isConnected) lastFocus.focus({ preventScroll: true });
  if (sharing) window.scrollTo({ left: sharing.scrollX, top: sharing.scrollY, behavior: 'instant' });
  return true;
}

function shareWorkoutButton(id, fromDetail = false) {
  return `<button type="button" class="icon-button workout-share-button" data-action="share-workout" data-id="${esc(id)}" ${fromDetail ? 'data-from-detail="true"' : ''} title="Поделиться тренировкой" aria-label="Поделиться тренировкой">${icon('share')}</button>`;
}

function showWorkoutShare(id, fromDetail = false) {
  if (storageError || demo) return toast('Карточка доступна для сохранённых тренировок вашего дневника.');
  if (!canShareWorkout(workouts.find(item => item.id === id))) return toast('Тренировка недоступна.');
  const returnDialog = fromDetail ? modalRoot.querySelector('dialog') : null;
  const state = { returnDialog, returnScroll: returnDialog?.scrollTop ?? 0, returnFocus: document.activeElement,
    originFocus: returnDialog ? lastFocus : document.activeElement, scrollX: window.scrollX, scrollY: window.scrollY };
  // Keep the actual detail DOM (expanded exercises and scroll position), but only one open dialog.
  if (returnDialog) { returnDialog.close(); returnDialog.remove(); }
  openModal('Поделиться тренировкой', workoutShareHTML(), true);
  const dispose = mountWorkoutShare(modalRoot.querySelector('dialog'), {
    id, getWorkouts: () => workouts, getStorageError: () => storageError,
  });
  activeShare = { ...state, dispose };
}
function showCreateChoice(initialDate = today, timed = false) {
  openModal('Добавить тренировку', `<p class="modal-subtitle">Начните с пустой формы или возьмите за основу знакомый план.</p>
    <div class="creation-options">
      <button class="button secondary creation-option" id="create-empty">${icon('plus')}<span>Новая тренировка<small>Пустая форма с возможностью добавить задания</small></span></button>
      <button class="button secondary creation-option" id="create-template">${icon('book')}<span>На основе предыдущей<small>Выбрать тренировку и скопировать её план</small></span></button>
    </div>`);
  document.querySelector('#create-empty').addEventListener('click', () => {
    const seed = timed ? { blocks: [newBlock()] } : null;
    showForm(null, initialDate, seed);
  });
  document.querySelector('#create-template').addEventListener('click', showTemplatePicker);
}
function showTemplatePicker() {
  openModal('На основе предыдущей', `<p class="modal-subtitle">Перенесём название и задания. Дата будет сегодняшней, результаты и самочувствие останутся в исходной записи.</p>
    <label class="search-box template-search">${icon('search')}<input id="template-search" type="search" placeholder="Найти по названию" aria-label="Поиск тренировки по названию" maxlength="200"></label>
    <div id="template-results" class="template-results"></div>`);
  const renderTemplates = query => {
    const items = templateWorkouts(workouts, query);
    document.querySelector('#template-results').innerHTML = items.length ? items.map(w => `<button class="template-row" data-action="copy-template" data-id="${esc(w.id)}"><span><strong>${esc(w.title || 'Без названия')}</strong><small>${dateLabel(w.date, { day: 'numeric', month: 'long', year: 'numeric' })}</small></span><span><strong>${distanceLabel(totalDistance(w))}</strong><small>${exercisesOf(w).length} ${plural(exercisesOf(w).length, 'задание', 'задания', 'заданий')}</small></span>${icon('right')}</button>`).join('') : `<p class="records-empty">${workouts.length ? 'Тренировки с таким названием не найдены.' : 'Сохранённых тренировок пока нет. Начните с новой тренировки.'}</p>`;
  };
  renderTemplates('');
  document.querySelector('#template-search').addEventListener('input', event => renderTemplates(event.target.value));
}
function trackDraft(form, editor, initial, capture) {
  if (demo) return editor;
  const error = form.querySelector('#draft-error');
  const session = autosaveDraft(drafts, initial, capture, message => {
    error.textContent = message;
    error.hidden = !message;
    if (message && !form.isConnected) toast(message);
  });
  const keep = form.querySelector('#keep-draft');
  keep.textContent = 'Оставить черновик';
  keep.hidden = false;
  form.querySelector('#discard-confirm p').textContent = 'Оставить черновик, чтобы продолжить позже?';
  form.querySelector('#discard-editing').textContent = 'Удалить черновик';
  keep.onclick = async () => {
    if (saving) return;
    saving = true;
    form.inert = true;
    const saved = await session.flush();
    saving = false;
    form.inert = false;
    if (saved) closeModal(true);
  };
  return {
    ...editor, schedule: session.schedule, flush: session.flush,
    async finish() {
      try { await session.finish(); }
      catch { this.warning = 'Не удалось удалить черновик. Проверьте его в разделе «Ваши данные».'; }
    },
    dispose() { session.dispose(); editor.dispose(); },
  };
}

async function discardEditing() {
  if (saving) return;
  const editor = activeEditor;
  const cleanup = editor?.finish?.();
  closeModal(true);
  await cleanup;
  if (editor?.warning) toast(editor.warning);
}

function showForm(existing = null, initialDate = today, seed = null, savedDraft = null) {
  const w = structuredClone(existing || {
    id: crypto.randomUUID(), date: initialDate, title: '', status: 'COMPLETED', blocks: [],
    distance: null, durationCs: null, style: '', comment: '', createdAt: new Date().toISOString(), ...seed,
  });
  const draft = savedDraft?.state;
  openModal(existing ? 'Редактировать тренировку' : 'Новая тренировка', editorHTML(w, { editing: Boolean(existing), draft }), true);
  const editor = mountEditor(w, {
    today: () => today,
    getWorkouts: () => workouts,
    persisted: Boolean(existing),
    draft, onChange: () => activeEditor?.schedule?.(), onFailure: () => activeEditor?.flush?.(),
    onDiscard: discardEditing,
    onSave: async candidate => {
      const draftSession = activeEditor;
      const previous = await persist({ before: existing, after: candidate, draft: draftSession });
      const notices = demo ? [] : savedWorkoutNotices(previous, workouts, candidate.id);
      closeModal(true); render(); notifySaved('Тренировка сохранена', notices, draftSession.warning);
    },
  });
  activeEditor = trackDraft(document.querySelector('#workout-form'), editor, savedDraft ?? {
    id: crypto.randomUUID(), source: existing, seed: existing ? null : { ...w, blocks: [] },
  }, editor.getState);
}
function exerciseList(w, records, comparisons = false) {
  const swims = comparisons ? timedResults([w]) : [];
  return w.blocks.map(b => `<section class="program-block compact-program"><h3>${esc(b.title)} · ${b.rounds} ${plural(b.rounds, 'проход', 'прохода', 'проходов')} · ${blockDistance(b)} м</h3><div class="diary-exercises">${b.exercises.map(e => {
    const overview = resultOverview(resultDraft(e), b.rounds, e.repeats ?? 1);
    const repetitions = comparisons ? null : repetitionSummary(e);
    const best = records?.has(e.id);
    const timeLabel = overview.best === null ? '' : formatCentiseconds(overview.best);
    const slots = resultSlotCount(e.resultMode, b.rounds, e.repeats ?? 1);
    const countLabel = slots === 1 ? '' : `${overview.count} из ${slots} ${e.resultMode === 'rounds' && e.repeats > 1 ? 'лучших по проходам' : 'результатов'}`;
    const history = comparisons ? e.results.map(r => {
      const swim = swims.find(s => s.resultId === r.id);
      const previous = swim ? previousResult(workouts, swim, today) : null;
      const delta = previous ? r.timeCs - previous.timeCs : null;
      return `<li>${r.round === null ? '' : `Проход ${r.round} · `}${r.repeat == null ? '' : `Повтор ${r.repeat} · `}${formatCentiseconds(r.timeCs)}${previous ? `<p>${delta < 0 ? 'Быстрее' : delta > 0 ? 'Дольше' : 'Без изменения'}${delta ? ' на ' + formatCentiseconds(Math.abs(delta)) : ''}. Предыдущий: ${formatCentiseconds(previous.timeCs)}.</p>` : ''}</li>`;
    }).join('') : '';
    return `<div class="diary-exercise"><button class="exercise-quick-button" data-action="quick-results" data-id="${esc(w.id)}" data-exercise-id="${esc(e.id)}" aria-label="Время: ${e.distance} м${e.repeats > 1 ? ' × ' + e.repeats : ''} ${STYLES[e.style]}${e.technique ? ' ' + esc(e.technique) : ''}${timeLabel ? ', ' + esc(timeLabel) : ''}"><span class="exercise-quick-info"><strong>${e.distance} м${e.repeats > 1 ? ' × ' + e.repeats : ''} · ${STYLES[e.style]}${e.technique ? ' · ' + esc(e.technique) : ''}</strong>${e.description ? `<span class="exercise-description-caption">${esc(e.description)}</span>` : ''}${countLabel ? `<small>${esc(countLabel)}</small>` : ''}</span><span class="exercise-quick-time" ${overview.best === null ? '' : 'title="Лучшее время в этом упражнении"'}>${best ? `<span class="record-marker" aria-label="Личный рекорд">${icon('trophy')}</span>` : ''}${timeLabel ? `<span>${esc(timeLabel)}</span>` : ''}${icon('clock')}</span></button>
      ${repetitions ? `${e.resultMode === 'rounds' && e.repeats > 1 ? '<p class="exercise-hint">Сводка лучших времён по проходам</p>' : ''}<dl class="repetition-summary" aria-label="Сводка записанных результатов">
        <div><dt>Лучшее время</dt><dd>${formatCentiseconds(repetitions.bestCs)}</dd></div>
        <div><dt>${e.resultMode === 'rounds' && e.repeats > 1 ? 'Среднее лучших' : 'Среднее время'}</dt><dd>${formatCentiseconds(repetitions.totalCs / repetitions.count)}</dd></div>
        <div><dt>Худшее время</dt><dd>${formatCentiseconds(repetitions.worstCs)}</dd></div>
        <div><dt>Разброс</dt><dd>${Math.floor(repetitions.spreadCs / 100)},${String(repetitions.spreadCs % 100).padStart(2, '0')} с</dd></div>
      </dl>` : ''}
      ${comparisons && (history || e.plannedTimeCs || e.restAfterCs || e.legacy?.durationCs) ? `<details class="exercise-extra"><summary>Подробности</summary>${e.plannedTimeCs ? `<p>План: ${formatCentiseconds(e.plannedTimeCs)}</p>` : ''}${e.restAfterCs ? `<p>Отдых после упражнения: ${formatCentiseconds(e.restAfterCs)} (кроме последнего в круге)</p>` : ''}${e.legacy?.durationCs ? `<p>Старая продолжительность: ${formatCentiseconds(e.legacy.durationCs)}</p>` : ''}${history ? `<ul class="exercise-list">${history}</ul>` : ''}</details>` : ''}</div>`;
  }).join('')}</div>${comparisons && (b.restBetweenCs || b.restAfterCs) ? `<details class="exercise-extra"><summary>Отдых в блоке</summary>${b.rounds > 1 && b.restBetweenCs ? `<p>Между кругами: ${formatCentiseconds(b.restBetweenCs)}</p>` : ''}${b.restAfterCs ? `<p>После блока: ${formatCentiseconds(b.restAfterCs)}</p>` : ''}</details>` : ''}</section>`).join('');
}
function showQuickResults(id, exerciseId, savedDraft = null) {
  const w = savedDraft?.source ?? workouts.find(item => item.id === id);
  const block = w?.blocks.find(b => b.exercises.some(e => e.id === exerciseId));
  const exercise = block?.exercises.find(e => e.id === exerciseId);
  if (!exercise) return toast('Упражнение уже удалено.');
  openModal(`${exercise.distance} м${exercise.repeats > 1 ? ' × ' + exercise.repeats : ''} · ${STYLES[exercise.style]}`, `<p class="modal-subtitle">${esc(block.title)} · ${block.rounds} ${plural(block.rounds, 'проход', 'прохода', 'проходов')}${exercise.technique ? ' · ' + esc(exercise.technique) : ''}</p>
    <form id="quick-results-form" novalidate>${resultsEditorHTML(exercise, block.rounds, true)}<div id="quick-error" class="form-error" role="alert" tabindex="-1" hidden></div>${discardHTML()}<div class="modal-actions"><button type="button" class="button secondary" data-action="close-modal">Отмена</button><button type="submit" class="button primary">Сохранить</button></div></form>`);
  const form = document.querySelector('#quick-results-form');
  const editor = mountResultsEditor(form.querySelector('.inline-results'), exercise, block.rounds,
    () => activeEditor?.schedule?.(), savedDraft?.state);
  const protection = protectEditor(form, () => JSON.stringify(editor.getDraft()), discardEditing);
  activeEditor = trackDraft(form, protection, savedDraft ?? { id: crypto.randomUUID(), source: w, exerciseId }, editor.getState);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    try {
      const updated = validateWorkout(withExerciseResults(w, exerciseId, editor.getDraft()), today);
      const draftSession = activeEditor;
      const previous = await persist({ before: w, after: updated, draft: draftSession });
      const notices = demo ? [] : savedRecordNotices(previous, workouts, id);
      closeModal(true); render({ revealWorkoutId: w.id });
      const disclosure = app.querySelector(`details.exercise-disclosure[data-id="${w.id}"]`);
      if (disclosure) disclosure.open = true;
      notifySaved('Результаты сохранены', notices, draftSession.warning);
    } catch (reason) { activeEditor?.flush?.(); const error = form.querySelector('#quick-error'); error.textContent = reason.message; error.hidden = false; error.focus(); }
  });
}
function showDetail(id) {
  const w = workouts.find(item => item.id === id);
  if (!w) return toast('Запись уже удалена.');
  const duration = totalDuration(w);
  openModal(esc(w.title || 'Тренировка'), `
    <p class="modal-subtitle">${dateLabel(w.date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })} · ${exercisesOf(w).length} ${plural(exercisesOf(w).length, 'задание', 'задания', 'заданий')}</p>
    <div class="detail-grid"><div><span>Общая дистанция</span><strong>${distanceLabel(totalDistance(w))}</strong></div><div><span>Общая продолжительность</span><strong>${formatCentiseconds(w.durationCs)} <small>${duration === null ? '' : 'мин:сек'}</small></strong></div>${w.style ? `<div><span>Стиль исходной записи</span><strong>${STYLES[w.style]}</strong></div>` : ''}</div>
    ${exercisesOf(w).length ? exerciseList(w, recordMarkers([w]).get(w.id), true) : '<p class="records-empty">Тренировка без отдельных заданий.</p>'}
    <div class="detail-comment"><span class="eyebrow">ОБЩИЙ КОММЕНТАРИЙ И САМОЧУВСТВИЕ</span><p>${w.comment ? esc(w.comment) : 'Комментария нет.'}</p></div>
    <button class="text-link" data-action="copy-template" data-id="${esc(w.id)}">${icon('plus')}Создать на основе этой тренировки</button>
    <div class="modal-actions between"><button class="button danger-quiet" data-action="delete" data-id="${esc(w.id)}">${icon('trash')}Удалить</button><button class="button secondary" data-action="edit" data-id="${esc(w.id)}">${icon('edit')}Редактировать</button></div>`);
  modalRoot.querySelector('[data-action="delete"]').addEventListener('click', () => confirmDelete(w));
  if (!demo && canShareWorkout(w)) modalRoot.querySelector('.modal-heading [data-action="close-modal"]')
    .insertAdjacentHTML('beforebegin', shareWorkoutButton(w.id, true));
}

function showDay(date) {
  const entries = sortedWorkouts(workouts.filter(w => w.date === date));
  const markers = recordMarkers(entries);
  openModal(dateLabel(date, { day: 'numeric', month: 'long', year: 'numeric' }), `<p class="modal-subtitle">${entries.length ? `${entries.length} ${plural(entries.length, 'тренировка', 'тренировки', 'тренировок')} в этот день` : 'В этот день записей нет'}</p>${entries.map(w => workoutRow(w, markers, true)).join('')}${!entries.length ? `<div class="day-empty">${icon('wave')}<p>${date > today ? 'В этот день пока нет тренировок.' : 'Возможно, здесь будет ещё один хороший день в воде.'}</p></div>` : ''}<div class="modal-actions"><button class="button primary" data-action="add-date" data-date="${date}">${icon('plus')}Добавить тренировку</button></div>`);
}
function confirmDelete(w) {
  const id = w.id;
  openModal('Удалить тренировку?', `<p class="modal-subtitle">${dateLabel(w.date)} · ${distanceLabel(totalDistance(w))}. Эта запись исчезнет из дневника и статистики.${demo ? '' : ` В течение ${TRASH_DAYS} дней её можно восстановить из корзины в разделе «Ваши данные».`}</p><div id="delete-error" class="form-error" role="alert" hidden></div><div class="modal-actions"><button class="button secondary" data-action="detail" data-id="${esc(id)}">Оставить</button><button class="button danger" id="confirm-delete">${icon('trash')}Удалить запись</button></div>`);
  document.querySelector('#confirm-delete').addEventListener('click', async () => {
    try { await persist({ before: w }); closeModal(); render(); toast('Тренировка удалена'); }
    catch (error) { const element = document.querySelector('#delete-error'); element.hidden = false; element.textContent = error.message; }
  });
}
function backupControls(importing) {
  if (storageError) {
    return `<p class="import-warning" role="alert">Не удалось прочитать существующий дневник. Обычный экспорт недоступен.
      ${importing ? 'При подтверждении импорта исходные данные будут заменены.' : ''}
      ${canRecover ? 'Перед заменой скачайте исходные данные для восстановления.' : 'Исходные данные недоступны для скачивания.'}</p>
      ${canRecover ? `<button class="text-link" data-action="export-raw">${icon('download')}Скачать исходник</button>` : ''}`;
  }
  if (importing) return `<button class="text-link" data-action="export">${icon('download')}Скачать текущий дневник перед заменой</button>`;
  const count = `${workouts.length} ${plural(workouts.length, 'запись', 'записи', 'записей')}`;
  return `<div class="settings-item"><div><h3>Экспорт дневника</h3><p>${count} · JSON${demo ? ' · пример' : ''}</p></div><button class="button secondary small" data-action="export">${icon('download')}Скачать</button></div>`;
}
function refreshBackupControls() {
  const controls = modalRoot.querySelector('[data-backup-controls]');
  if (!controls) return;
  const importing = controls.dataset.backupControls === 'import';
  controls.innerHTML = backupControls(importing);
  if (!importing) return;
  modalRoot.querySelector('#import-current').innerHTML = importSummary(storageError ? null : workouts);
  const warning = modalRoot.querySelector('#empty-import-warning');
  if (warning && (storageError || workouts.length)) {
    warning.hidden = false;
    modalRoot.querySelector('#confirm-empty-import').checked = false;
    modalRoot.querySelector('#confirm-import').disabled = true;
  }
}
async function showDrafts(startup = false) {
  const previous = modalRoot.querySelector('dialog');
  let entries;
  try { entries = await drafts.list(); }
  catch {
    if (!startup) toast('Не удалось открыть черновики. Проверьте доступ к хранилищу.');
    return;
  }
  if (demo || activeEditor || previous !== modalRoot.querySelector('dialog') || (startup && (!entries.length || previous))) return;
  openModal('Черновики', `<p class="modal-subtitle">Продолжите заполнение или удалите ненужные черновики. В дневник они попадут только после сохранения тренировки.</p>
    <div id="draft-list">${entries.map(({ source, state, exerciseId, updatedAt }, i) => {
      const title = state.fields?.title || (exerciseId && source.title) || 'Тренировка';
      const date = state.fields?.date ?? source?.date;
      const changed = source && JSON.stringify(workouts.find(w => w.id === source.id)) !== JSON.stringify(source);
      return `<div class="settings-item trash-item"><div><h3>${esc(title)}</h3>
        <p>${exerciseId ? 'Ввод результатов' : source ? 'Редактирование' : 'Новая тренировка'}${date ? ' · ' + esc(dateLabel(date, { dateStyle: 'medium' })) : ''}<br>
        Черновик от ${esc(new Date(updatedAt).toLocaleString('ru-RU'))}</p>
        ${changed ? '<p>Исходная тренировка изменена или удалена. Записать изменения поверх неё нельзя.</p>' : ''}</div>
        <div class="trash-actions"><button class="button secondary small" data-resume="${i}">Продолжить</button>
        <button class="button danger-quiet small" data-discard="${i}">Удалить</button></div></div>`;
    }).join('') || '<p class="records-empty">Нет незавершённых тренировок.</p>'}</div>
    <p id="draft-list-error" class="form-error" role="alert" hidden></p>
    <div class="modal-actions"><button class="button secondary" data-action="${startup ? 'close-modal' : 'settings'}">${startup ? 'Позже' : 'Назад'}</button></div>`);
  const list = modalRoot.querySelector('#draft-list');
  const error = modalRoot.querySelector('#draft-list-error');
  list.addEventListener('click', async event => {
    const button = event.target.closest('[data-resume], [data-discard]');
    if (!button || list.inert) return;
    const draft = entries[button.dataset.resume ?? button.dataset.discard];
    try {
      if (button.dataset.discard !== undefined) {
        if (!window.confirm('Удалить черновик без возможности восстановления?')) return;
        list.inert = true;
        await drafts.remove(draft);
        if (!list.isConnected) return;
        button.closest('.settings-item').remove();
        if (!list.childElementCount) closeModal(true);
      } else if (draft.exerciseId) showQuickResults(draft.source.id, draft.exerciseId, draft);
      else showForm(draft.source, today, draft.seed, draft);
    } catch (reason) {
      error.textContent = reason.message || 'Не удалось открыть или удалить черновик.';
      error.hidden = false;
    } finally { list.inert = false; }
  });
}

function showSettings() {
  openModal('Ваши данные', `<p class="modal-subtitle">Личный дневник остаётся личным.</p>
    <div class="privacy-note">${icon('shield')}<div><strong>На этом устройстве, в этом браузере</strong><p>Без аккаунта и облака. Очистка данных браузера удалит дневник. Время от времени сохраняйте резервную копию.</p></div></div>
    <div data-backup-controls="settings">${backupControls(false)}</div>
    <div class="settings-item"><div><h3>Восстановление из файла</h3><p>JSON до ${MAX_BACKUP_MIB} МиБ. Перед заменой покажем состав копии.</p></div><button class="button secondary small" data-action="choose-import" ${demo ? 'disabled' : ''}>${icon('upload')}Импорт</button><input id="import-file" type="file" accept=".json,application/json" hidden></div>
    <div id="import-error" class="form-error" role="alert" hidden></div>
    ${demo ? '' : `<div class="settings-item"><div><h3>Снимки дневника</h3><p>Сохраняются на этом устройстве перед импортом и восстановлением.</p></div><button class="button secondary small" data-action="snapshots">Открыть</button></div>`}
    ${demo ? '' : `<div class="settings-item"><div><h3>Черновики</h3><p>Незавершённые тренировки и результаты на этом устройстве.</p></div><button class="button secondary small" data-action="drafts">${icon('edit')}Открыть</button></div>
    <div class="settings-item"><div><h3>Корзина</h3><p>Удалённые тренировки хранятся ${TRASH_DAYS} дней.</p></div><button class="button secondary small" data-action="trash">${icon('trash')}Открыть</button></div>`}
    <div class="settings-item"><div><h3>Посмотреть пример</h3><p>Знакомство с заполненным дневником.<br>Ваши записи останутся на месте.</p></div><button class="button secondary small" data-action="${demo ? 'demo-off' : 'demo-on'}">${demo ? 'Выйти' : 'Открыть'}</button></div>
    <div class="settings-footnote"><strong>Как считаем регулярность</strong><p>Если вы плавали хотя бы в два разных дня, мы считаем средний интервал между днями тренировок за всю историю и округляем его вверх до целого дня. Напоминание появляется, когда с последней тренировки прошло столько дней или больше.</p><p>Нырок · версия 1.0 · всё в вашем ритме</p></div>`);
  document.querySelector('#import-file').addEventListener('change', async event => {
    const file = event.target.files[0];
    if (!file) return;
    const errorBox = document.querySelector('#import-error');
    try {
      checkBackupSize(file.size);
      const expectedRevision = storageRevision;
      if (expectedRevision === undefined) throw new Error('Нет доступа к дневнику. Проверьте разрешения браузера и откройте приложение заново.');
      const pendingImport = parseBackup(await file.text(), today);
      if (errorBox.isConnected) showImportPreview(pendingImport, expectedRevision);
    } catch (error) { errorBox.textContent = error.message; errorBox.hidden = false; event.target.value = ''; }
  });
}
async function showTrash() {
  if (demo) return;
  openModal('Корзина', `<p class="modal-subtitle">Тренировку можно восстановить в течение ${TRASH_DAYS} дней после удаления.</p>
    <div id="trash-list" aria-live="polite">Загрузка…</div>
    <p id="trash-error" class="form-error" role="alert" hidden></p>
    <div class="modal-actions between"><button class="button secondary" data-action="settings">Назад</button>
      <button class="button danger-quiet" id="clear-trash" disabled>Очистить корзину</button></div>`);
  const list = modalRoot.querySelector('#trash-list');
  const clear = modalRoot.querySelector('#clear-trash');
  const error = modalRoot.querySelector('#trash-error');
  try {
    const entries = await store.listTrash();
    if (!list.isConnected) return;
    list.innerHTML = entries.map(({ workout, deletedAt, trashId }) => `<div class="settings-item trash-item">
      <div><h3>${esc(workout.title || 'Тренировка')}</h3>
      <p>${dateLabel(workout.date, { day: 'numeric', month: 'long', year: 'numeric' })} · ${distanceLabel(totalDistance(workout))}<br>
      Удалена ${esc(new Date(deletedAt).toLocaleString('ru-RU'))}</p></div>
      <div class="trash-actions"><button class="button secondary small" data-restore="${esc(trashId)}">Восстановить</button>
      <button class="button danger-quiet small" data-purge="${esc(trashId)}">Удалить навсегда</button></div></div>`).join('')
      || '<p class="modal-subtitle">Корзина пуста.</p>';
    clear.disabled = !entries.length;
    clear.addEventListener('click', () => confirmPurge(entries));
    list.addEventListener('click', async event => {
      const button = event.target.closest('[data-restore], [data-purge]');
      if (!button || button.disabled) return;
      if (button.dataset.purge) return confirmPurge(entries, button.dataset.purge);
      try {
        await persist({ trashId: button.dataset.restore });
        render();
        await showTrash();
        toast('Тренировка восстановлена');
      } catch (reason) { error.textContent = reason.message; error.hidden = false; }
    });
  } catch (reason) { list.textContent = reason.message; }
}

function confirmPurge(entries, trashId) {
  const workout = entries.find(entry => entry.trashId === trashId)?.workout;
  if (trashId && !workout) return;
  const title = workout ? 'Удалить тренировку навсегда?' : 'Очистить корзину?';
  const label = workout ? `${workout.title || 'Тренировка'} · ${dateLabel(workout.date)}` :
    `${entries.length} ${plural(entries.length, 'тренировка', 'тренировки', 'тренировок')}`;
  openModal(title, `<p class="modal-subtitle">${esc(label)}. Восстановить ${workout ? 'запись' : 'эти записи'} из корзины больше не получится.</p>
    <p id="purge-error" class="form-error" role="alert" hidden></p>
    <div class="modal-actions"><button class="button secondary" data-action="trash">Отмена</button>
      <button class="button danger" id="confirm-purge">${workout ? 'Удалить навсегда' : 'Очистить корзину'}</button></div>`);
  const confirm = modalRoot.querySelector('#confirm-purge');
  const error = modalRoot.querySelector('#purge-error');
  confirm.addEventListener('click', async () => {
    confirm.disabled = true;
    try {
      if (trashId) await store.purgeWorkout(trashId);
      else await store.clearTrash(entries.map(entry => entry.trashId));
      if (confirm.isConnected) await showTrash();
    } catch (reason) { error.textContent = reason.message; error.hidden = false; }
  });
}

async function showSnapshots() {
  if (demo) return;
  openModal('Снимки дневника', `<p class="modal-subtitle">До ${SNAPSHOT_LIMIT} последних снимков общим объёмом до ${SNAPSHOT_BYTES / 1024 / 1024} МиБ. Очистка данных браузера удалит их вместе с дневником.</p>
    <div id="snapshot-list" aria-live="polite">Загрузка…</div>
    <p class="form-error" id="snapshot-error" role="alert" hidden></p>
    <div class="modal-actions"><button class="button secondary" data-action="settings">Назад</button></div>`);
  const list = modalRoot.querySelector('#snapshot-list');
  try {
    const rows = await store.listSnapshots();
    list.innerHTML = rows.map(row => {
      const date = new Date(row.createdAt).toLocaleString('ru-RU');
      const count = row.count === null ? 'Повреждённый исходник' : `${number(row.count)} ${plural(row.count, 'тренировка', 'тренировки', 'тренировок')}`;
      return `<div class="settings-item"><div><h3>${esc(date)}</h3><p>${row.reason === 'restore' ? 'Перед восстановлением' : 'Перед импортом'} · ${esc(count)}</p></div>
        <button class="button secondary small" data-action="${row.count === null ? 'snapshot-source' : 'snapshot-preview'}" data-id="${esc(row.id)}">${row.count === null ? 'Скачать' : 'Выбрать'}</button></div>`;
    }).join('') || '<p class="modal-subtitle">Снимков пока нет.</p>';
  } catch { list.textContent = 'Не удалось открыть снимки. Проверьте доступ к хранилищу браузера.'; }
}

async function selectSnapshot(id, downloadOnly) {
  const error = modalRoot.querySelector('#snapshot-error');
  if (demo || !error) return;
  const expectedRevision = storageRevision;
  try {
    if (downloadOnly) return download(await store.getSnapshotSource(id), `nyrok-recovery-${id}.json`);
    const { workouts: entries, checksum } = await store.previewSnapshot(id);
    if (error.isConnected) showImportPreview(entries, expectedRevision, { id, checksum });
  } catch (reason) { error.textContent = reason.message; error.hidden = false; }
}

function importSummary(entries) {
  if (!entries) return '<p>Сведения недоступны</p>';
  // Import replaces every saved entry, including dates beyond today's statistics.
  let first = entries[0]?.date, last = first, meters = 0, unknown = 0;
  for (const entry of entries) {
    if (entry.date < first) first = entry.date;
    if (entry.date > last) last = entry.date;
    const distance = totalDistance(entry);
    if (distance === null) unknown++;
    else meters += distance;
  }
  const date = key => dateLabel(key, { day: '2-digit', month: '2-digit', year: 'numeric' });
  const range = !first ? 'Нет дат' : first === last ? date(first) : `${date(first)} — ${date(last)}`;
  return `<p><strong>${number(entries.length)}</strong> ${plural(entries.length, 'тренировка', 'тренировки', 'тренировок')}</p>
    <p>${range}</p><p class="import-distance">${unknown && unknown < entries.length ? 'Известная' : 'Общая'} дистанция</p>
    <strong>${unknown && unknown === entries.length ? 'Не указана' : distanceLabel(meters)}</strong>`;
}
function showImportPreview(pendingImport, expectedRevision, snapshot = null) {
  const empty = pendingImport.length === 0;
  const confirmEmpty = empty && (storageError || workouts.length > 0 || storageRevision !== expectedRevision);
  openModal('Восстановить дневник?', `<p class="import-warning"><strong>${snapshot ? 'Восстановление' : 'Импорт'} полностью заменит текущий дневник.</strong> В нём останутся только тренировки из ${snapshot ? 'снимка' : 'файла'}. Перед заменой сохраним снимок текущего дневника.</p>
    <div class="import-summary import-comparison">
      <section><h3>Текущий дневник</h3><div id="import-current">${importSummary(storageError ? null : workouts)}</div></section>
      <section><h3>${snapshot ? 'Выбранный снимок' : 'Копия из файла'}</h3>${importSummary(pendingImport)}</section>
    </div>
    <div data-backup-controls="import">${backupControls(true)}</div>
    ${empty ? `<div class="form-error import-empty" id="empty-import-warning" ${confirmEmpty ? '' : 'hidden'}><p><strong>Резервная копия пуста.</strong> При замене будут удалены все данные текущего дневника.</p>
      <label><input type="checkbox" id="confirm-empty-import" autocomplete="off">Я подтверждаю замену дневника пустой копией</label></div>` : ''}
    <div id="import-confirm-error" class="form-error" role="alert" hidden></div><div class="modal-actions"><button class="button secondary" data-action="${snapshot ? 'snapshots' : 'settings'}">Отмена</button><button class="button primary" id="confirm-import" ${confirmEmpty ? 'disabled' : ''}>Заменить дневник</button></div>`);
  const confirm = document.querySelector('#confirm-import');
  const consent = empty ? document.querySelector('#confirm-empty-import') : null;
  if (consent) consent.addEventListener('change', () => { confirm.disabled = !consent.checked; });
  confirm.addEventListener('click', async () => {
    if (empty && (confirmEmpty || storageError || workouts.length) && !consent?.checked) return;
    try {
      await persist({ type: 'import', workouts: pendingImport, expectedRevision, snapshot });
      filterMonth = ''; filterSearch = '';
      diaryLimit = DIARY_PAGE_SIZE;
      closeModal(); render(); toast(snapshot ? 'Дневник восстановлен из снимка' : 'Дневник восстановлен из резервной копии');
    } catch (error) { const element = document.querySelector('#import-confirm-error'); element.textContent = error.message; element.hidden = false; }
  });
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function navigate() {
  const { target, year } = currentRoute();
  if (!routes.includes(target)) return;
  if (!closeModal(false, false)) { history.replaceState(null, '', `#${view}`); return; }
  if (target === 'stats' && view !== 'stats') recordPreview = null;
  if (target === 'month' && view !== 'month') resetSummaryMonth();
  if (target === 'year') reportYear = year;
  view = target; render(); window.scrollTo({ top: 0, behavior: 'instant' });
}
window.addEventListener('hashchange', navigate);
window.addEventListener('resize', hidePaceTooltip);
document.addEventListener('scroll', event => {
  if (!event.target.closest?.('.pace-tooltip')) hidePaceTooltip();
}, true);
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('.pace-point, .pace-tooltip')) hidePaceTooltip();
});
document.addEventListener('keydown', event => { if (event.key === 'Escape') hidePaceTooltip(); });
// The native toggle event does not bubble. Only the summary exists before the first opening.
document.addEventListener('toggle', ({ target }) => {
  if (!target.open || !target.matches('details.exercise-disclosure') || target.childElementCount > 1) return;
  const workout = workouts.find(w => w.id === target.dataset.id);
  if (!workout) return;
  const records = target.dataset.records ? new Set(target.dataset.records.split(' ')) : undefined;
  target.insertAdjacentHTML('beforeend', exerciseList(workout, records));
}, true);
document.addEventListener('click', async event => {
  const target = event.target.closest('[data-action]');
  if (!target || target.disabled) return;
  const action = target.dataset.action;
  const id = target.dataset.id;
  if (action === 'add' || action === 'add-timed') showCreateChoice(today, action === 'add-timed');
  else if (action === 'add-date') showCreateChoice(target.dataset.date);
  else if (action === 'copy-template') {
    const source = workouts.find(item => item.id === id);
    if (source) showForm(null, today, copyWorkout(source, { today }));
    else toast('Исходная тренировка уже удалена.');
  }
  else if (action === 'close-modal') closeModal();
  else if (action === 'library') openFavoriteLibrary({ getWorkouts: () => workouts, onChange: async (entry, name, original) => {
    const [updated] = updateLibraryFavorite([original], entry, name);
    await persist({ before: original, after: updated });
    render();
  } });
  else if (action === 'detail') showDetail(id);
  else if (action === 'share-workout') { event.preventDefault(); event.stopPropagation(); showWorkoutShare(id, target.dataset.fromDetail === 'true'); }
  else if (action === 'achievement-history') showAchievementHistory(target.dataset.recordKey);
  else if (action === 'history-workout') { if (closeModal()) showDetail(id); }
  else if (action === 'quick-results') showQuickResults(id, target.dataset.exerciseId);
  else if (action === 'edit') { const w = workouts.find(item => item.id === id); if (w) showForm(w); }
  else if (action === 'day') showDay(target.dataset.date);
  else if (action === 'prev-month' || action === 'next-month') { calendarMonth = monthKey(action === 'prev-month' ? -1 : 1, `${calendarMonth}-01`); render(); }
  else if (action === 'calendar-today') { calendarMonth = today.slice(0, 7); render(); }

  else if (action === 'reset-filters') {
    filterMonth = ''; filterSearch = '';
    document.querySelector('#diary-month').value = '';
    document.querySelector('#diary-search').value = '';
    updateDiaryResults();
  }
  else if (action === 'stats-period') {
    statsPeriod = target.dataset.value; render();
    document.querySelector(`[data-action="stats-period"][data-value="${statsPeriod}"]`)?.focus();
  }
  else if (action === 'settings') showSettings();
  else if (action === 'drafts') await showDrafts();
  else if (action === 'snapshots') await showSnapshots();
  else if (action === 'trash') await showTrash();
  else if (action === 'snapshot-preview' || action === 'snapshot-source') await selectSnapshot(Number(id), action === 'snapshot-source');
  else if (action === 'export') {
    if (storageError) return toast('Не удалось прочитать дневник. Обычный экспорт недоступен.');
    try {
      const example = demo;
      const blob = example ? backupBlob(workouts) : await refreshDiary({ backup: true });
      if (!blob) return toast('Не удалось прочитать дневник. Обычный экспорт недоступен.');
      download(blob, `nyrok-${example ? 'example-' : ''}${today}.json`);
      toast('Резервная копия подготовлена');
    } catch (error) {
      const errorBox = modalRoot.querySelector('#import-error, #import-confirm-error');
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  }
  else if (action === 'export-raw') {
    const blob = await store.getRecoveryBackup();
    if (!blob) { canRecover = false; return refreshBackupControls(); }
    download(blob, `nyrok-recovery-${today}.json`);
  }
  else if (action === 'choose-import') document.querySelector('#import-file').click();
  else if (action === 'demo-on') { if (!demo) { realWorkouts = workouts; workouts = createDemo(today); demo = true; } closeModal(); render(); toast('Открыт пример. Ваш дневник не изменён.'); }
  else if (action === 'demo-off') { workouts = realWorkouts; demo = false; closeModal(); render(); }
});
document.addEventListener('change', event => {
  if (event.target.id === 'report-year') {
    reportYear = Number(event.target.value);
    render();
    document.querySelector('#report-year')?.focus({ preventScroll: true });
    return;
  }
  if (event.target.id === 'diary-month') { filterMonth = event.target.value; updateDiaryResults(); }
  else if (event.target.id === 'pace-selection') { selectedPace = event.target.value; render(); document.querySelector('#pace-selection')?.focus(); }
});
document.addEventListener('input', event => {
  if (event.target.id === 'diary-search') {
    filterSearch = event.target.value;
    updateDiaryResults(filterSearch ? 180 : 0);
  }
});
async function refreshDiary({ initial = false, backup = false } = {}) {
  const request = ++readSequence;
  let current;
  try {
    current = await (backup ? store.getBackup() : store.getAll());
  } catch (error) {
    if (!(error instanceof DiaryReadError)) throw error;
    current = error;
  }
  // A later read or a completed write takes precedence over a delayed response.
  if (request !== readSequence) return;
  const failed = current instanceof DiaryReadError;
  if (!initial && failed === Boolean(storageError) && current.revision === storageRevision) return current.blob;
  storageRevision = current.revision;
  canRecover = failed && current.canRecover;
  if (failed) {
    storageError = initial
      ? 'Не удалось прочитать сохранённый дневник. Исходные данные не изменены. Откройте «Данные» для восстановления.'
      : 'Данные изменились в другой вкладке, но их не удалось прочитать. Откройте «Данные».';
  } else {
    if (demo) realWorkouts = current.workouts; else workouts = current.workouts;
    storageError = '';
  }
  render();
  if (!initial) {
    refreshBackupControls();
    // Open dialogs must read the new snapshot only after the asynchronous refresh.
    window.dispatchEvent(new Event('nyrok:diary-updated'));
    if (!storageError && !saving) toast('Дневник обновлён в другой вкладке');
  }
  return current.blob;
}
store.subscribe(() => refreshDiary());
await refreshDiary({ initial: true });
if (!storageError) await showDrafts(true);
function pruneTrash() {
  if (!storageError && !store.readOnlyMessage) store.pruneTrash().catch(() => {}); // Retry on the next access.
}
pruneTrash();
setInterval(() => {
  const now = dateKey();
  if (now !== today) { today = now; render(); pruneTrash(); }
}, 30000);
