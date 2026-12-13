import { STYLES, formatCentiseconds } from './domain.js';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
const seconds = value => `${Math.floor(value / 100).toLocaleString('ru-RU')},${String(value % 100).padStart(2, '0')} с`;
const artwork = `<svg class="record-notice-art" viewBox="0 0 120 92" fill="none" aria-hidden="true">
  <circle cx="74" cy="43" r="34"/><circle cx="74" cy="43" r="25"/><circle cx="74" cy="43" r="16"/>
  <path d="M4 60c16-18 27 18 45 0s27 18 45 0M4 73c16-18 27 18 45 0s27 18 45 0"/>
  <path class="record-notice-accent" d="M12 12h30M12 20h30M12 28h30"/>
</svg>`;
const poolMosaic = `<svg class="record-notice-art" viewBox="-1 -1 86 86" fill="none" aria-hidden="true">
  <g stroke="#A4C6CD" stroke-width=".7">
    <path fill="#83B8C8" d="M14 0h14v14H14z M42 14h14v14H42z M56 28h14v14H56z M42 56h14v14H42z"/>
    <path fill="#548FA9" d="M28 0h14v14H28z M0 14h14v14H0z M42 28h14v14H42z M14 42h14v14H14z M56 42h14v14H56z M70 56h14v14H70z M42 70h14v14H42z"/>
    <path fill="#397795" d="M42 0h14v14H42z M28 14h14v14H28z M14 28h14v14H14z M70 28h14v14H70z M0 42h14v14H0z M42 42h14v14H42z M28 56h14v14H28z M56 70h14v14H56z"/>
    <path fill="#255C7A" d="M14 14h14v14H14z M56 14h14v14H56z M0 28h14v14H0z M28 42h14v14H28z M56 56h14v14H56z M28 70h14v14H28z"/>
    <path fill="#1B455E" d="M28 28h14v14H28z M70 42h14v14H70z M14 56h14v14H14z"/>
  </g>
  <g stroke="#F3EFE4" stroke-opacity=".62" stroke-linecap="round">
    <path d="M1 36C17 36 17 19 35 25S59 45 83 30 M15 62C33 63 36 45 52 49S68 61 83 56"/>
    <path stroke-width=".8" d="M1 42C19 41 20 27 34 31S61 52 83 37 M22 1C22 21 46 26 44 43S29 63 36 83"/>
  </g>
</svg>`;

function noticeContent(notice) {
  if (notice.kind === 'return') {
    return { title: 'С возвращением', punctuation: '!', label: 'БЕЗ СПЕШКИ И ДАВЛЕНИЯ',
      discipline: 'Как здорово, что вы снова в воде. Продолжайте в своём ритме' };
  }
  if (notice.kind === 'longest-month' || notice.kind === 'longest-year') {
    const year = notice.kind === 'longest-year';
    const distance = `${notice.distance.toLocaleString('ru-RU')} м`;
    const previous = `${notice.previousDistance.toLocaleString('ru-RU')} м`;
    return { title: year ? 'Новая глубина' : 'Больше метров', punctuation: year ? '.' : '!',
      discipline: `Ваша самая длинная тренировка в этом ${year ? 'году' : 'месяце'}`,
      result: `<strong>${distance}</strong><span>Прежний максимум — ${previous}</span>`,
      spokenResult: ` ${distance}. Прежний максимум — ${previous}.` };
  }
  const first = notice.kind === 'first';
  return {
    title: first ? 'Первый результат' : 'Новый личный рекорд',
    discipline: `${notice.distance.toLocaleString('ru-RU')} м · ${STYLES[notice.style]}`,
    result: `<strong>${formatCentiseconds(notice.timeCs)}</strong>${first ? '<span>Точка отсчёта для следующих заплывов</span>' : `<div><span>Раньше — ${formatCentiseconds(notice.previousTimeCs)}</span><b>Быстрее на ${seconds(notice.improvementCs)}</b></div>`}`,
    spokenResult: ` ${formatCentiseconds(notice.timeCs)}.${first ? '' : ` Раньше ${formatCentiseconds(notice.previousTimeCs)}, быстрее на ${seconds(notice.improvementCs)}.`}`,
  };
}

export function createRecordNotifier() {
  const stack = document.createElement('div');
  stack.className = 'record-notice-stack';
  stack.hidden = true;
  const announcer = document.createElement('p');
  announcer.className = 'sr-only';
  announcer.setAttribute('role', 'status');
  document.body.append(stack, announcer);
  let notices = [];
  const priority = notice => notice.kind === 'return' ? 0
    : notice.kind === 'longest-month' || notice.kind === 'longest-year' ? 1 : 2;

  const clear = () => {
    notices = []; stack.hidden = true; stack.replaceChildren(); announcer.textContent = '';
  };
  const createCard = ({ notice, position }) => {
    const card = document.createElement('aside');
    const titleId = `record-notice-title-${position}`;
    card.className = 'record-notice';
    card.setAttribute('aria-labelledby', titleId);
    const first = notice.kind === 'first';
    const year = notice.kind === 'longest-year';
    const { title, punctuation = '.', label, discipline, result, spokenResult = '' } = noticeContent(notice);
    card.classList.toggle('is-first', first);
    card.classList.toggle('is-year', year);
    card.innerHTML = `<button type="button" class="icon-button record-notice-close" data-notice="close" aria-label="Закрыть уведомление о достижении">×</button>
      <div class="record-notice-heading"><div><p class="journal-label">${label ?? (first ? 'НАЧАЛО ВАШЕЙ ИСТОРИИ' : 'ЕЩЁ ОДНА НОВАЯ ГРАНЬ')}</p><h2 id="${titleId}">${title}<span>${punctuation}</span></h2></div>${year ? poolMosaic : artwork}</div>
      <p class="record-notice-discipline">${discipline}</p>${notice.technique ? `<p class="record-notice-technique">${esc(notice.technique)}</p>` : ''}
      ${result ? `<div class="record-notice-result">${result}</div>` : ''}`;
    const announcement = `${title}${punctuation} ${discipline}${notice.technique ? ', ' + notice.technique : ''}.${spokenResult}`;
    return { card, announcement };
  };
  const render = () => {
    if (!notices.length) { clear(); return; }
    stack.hidden = false;
    const styles = getComputedStyle(stack);
    const single = styles.getPropertyValue('--notice-layout').trim() === 'single';
    const gap = parseFloat(styles.rowGap);
    let remaining = stack.clientHeight, visible = 0;
    const announcements = [];
    for (const entry of notices) {
      entry.view ??= createCard(entry);
      const { card, announcement } = entry.view;
      const added = card.parentNode !== stack;
      if (added) stack.append(card);
      const height = card.getBoundingClientRect().height;
      if (visible && height > remaining) break;
      if (added) announcements.push(announcement);
      remaining -= height + gap;
      visible++;
      if (single || remaining <= 0) break;
    }
    while (stack.childElementCount > visible) stack.lastElementChild.remove();
    if (announcements.length) announcer.textContent = announcements.join(' ');
  };
  const dismiss = card => {
    const index = notices.findIndex(entry => entry.view?.card === card);
    if (index < 0) return;
    const focused = card.contains(document.activeElement);
    notices.splice(index, 1);
    card.remove();
    render();
    if (focused) (stack.children[index] ?? stack.lastElementChild)?.querySelector('[data-notice="close"]').focus({ preventScroll: true });
  };
  stack.addEventListener('click', event => {
    const button = event.target.closest('[data-notice]');
    if (button) dismiss(button.closest('.record-notice'));
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !stack.hidden) dismiss(document.activeElement?.closest('.record-notice') ?? stack.firstElementChild);
  });
  window.addEventListener('resize', () => { if (notices.length) render(); });
  return {
    show(items) {
      if (!items.length) return;
      stack.replaceChildren();
      notices = [...notices.map(entry => entry.notice), ...items]
        .sort((a, b) => priority(a) - priority(b))
        .map((notice, index) => ({ notice, position: index + 1 }));
      render();
    },
    clear,
  };
}
