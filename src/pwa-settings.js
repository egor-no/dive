// Keep the one-use browser invitation in this document only.
let invitation, dismissed = false, installed = false, prompting = false;
const standalone = typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)');
const production = standalone && document.querySelector('script[src="/src/register-sw.js"]') &&
  !new URL(location.href).searchParams.has('dev');
if (production) {
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault();
    if (installed || dismissed || prompting) return;
    invitation = event;
    renderInstall();
  });
  window.addEventListener('appinstalled', () => {
    installed = true;
    invitation = null;
    renderInstall();
  });
  standalone.addEventListener('change', renderInstall);
}

function renderInstall() {
  const slot = document.querySelector('#install-options');
  if (!slot) return;
  slot.replaceChildren();
  if (!production || standalone.matches || navigator.standalone || installed || dismissed || prompting) return;
  if (invitation) {
    slot.innerHTML = `<div class="settings-item"><div><h3>«Нырок» как приложение</h3>
      <p>Открывайте дневник в отдельном окне.</p></div>
      <button type="button" class="button secondary small" id="install-app">Установить</button></div>`;
    slot.querySelector('button').onclick = async () => {
      const event = invitation;
      if (!event || prompting || installed || standalone.matches) return;
      invitation = null;
      prompting = true;
      try {
        const choice = await event.prompt();
        const result = choice ?? await event.userChoice;
        // Acceptance is not confirmation of installation. Wait for appinstalled.
        dismissed = result?.outcome === 'dismissed' || result?.outcome === 'accepted';
      } catch { /* Fall back to the browser menu, if available. */ }
      finally { prompting = false; renderInstall(); }
    };
    return;
  }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  let hint;
  if (ios) hint = 'В Safari нажмите «Поделиться» → «На экран Домой» → «Добавить».';
  else if (/Android/.test(ua)) hint = 'Откройте меню браузера и выберите «Установить приложение» или «Добавить на главный экран», если такой пункт доступен.';
  else if (/Chrome\//.test(ua)) hint = 'Если установка доступна, нажмите значок установки в адресной строке или выберите установку приложения в меню браузера.';
  else if (/Safari\//.test(ua)) hint = 'В Safari выберите «Файл» → «Добавить в Dock», если этот пункт доступен.';
  if (hint) {
    slot.innerHTML = '<details class="install-help"><summary>Как установить «Нырок»</summary><p></p></details>';
    slot.querySelector('p').textContent = hint;
  }
}

function showUsage(element, estimate) {
  const bytes = estimate?.usage;
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return;
  const mb = bytes / 1048576;
  const amount = mb < 0.1 ? 'меньше 0,1' : 'около ' + mb.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
  element.textContent = 'Весь сайт, включая кеш, занимает ' + amount + ' МиБ.';
}

let requesting = false;
export async function showDeviceSettings() {
  const root = document.querySelector('#device-storage');
  if (!root?.querySelector) return;
  renderInstall();
  const status = root.querySelector('[role="status"]');
  const button = root.querySelector('button');
  const unavailable = 'Браузер не сообщает статус постоянного хранения.';
  const unknown = 'Не удалось проверить режим хранения. Попробуйте позже.';
  const protectedText = 'Постоянное хранение включено. Резервные копии по-прежнему нужны.';
  let storage;
  try { storage = navigator.storage; }
  catch { status.textContent = unknown; return; }
  if (storage?.estimate) {
    Promise.resolve().then(() => storage.estimate()).then(value => showUsage(root.querySelector('.site-usage'), value))
      .catch(() => {}); // The estimate is optional and independent of persistence.
  }
  if (!storage?.persisted) { status.textContent = unavailable; return; }
  try {
    const granted = await storage.persisted();
    if (granted !== false) {
      status.textContent = granted === true ? protectedText : unknown;
      return;
    }
  } catch { status.textContent = unknown; return; }
  status.textContent = 'Постоянное хранение выключено. При нехватке места браузер может удалить данные сайта.';
  if (!storage.persist || requesting) return;
  button.hidden = false;
  button.onclick = async () => {
    if (requesting || button.hidden) return;
    requesting = true;
    button.disabled = true;
    try {
      const result = await storage.persist();
      status.textContent = result === true ? protectedText :
        'Браузер не разрешил постоянное хранение. Регулярно скачивайте резервные копии.';
    } catch {
      status.textContent = 'Не удалось запросить постоянное хранение. Попробуйте позже.';
    } finally {
      requesting = false;
      button.hidden = true;
      if (!root.isConnected) showDeviceSettings();
    }
  };
}
