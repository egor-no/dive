// Loaded only by the built HTML.
if ('serviceWorker' in navigator && !new URL(location.href).searchParams.has('dev')) {
  document.querySelector('script[src="/src/app.js"]').addEventListener('error', () => {
    const app = document.querySelector('#app');
    if (app.hasChildNodes()) return;
    const notice = document.createElement('p');
    notice.id = 'offline-error';
    notice.setAttribute('role', 'alert');
    notice.textContent = 'Не удалось загрузить все файлы «Нырка». Подключитесь к сети и обновите страницу. Данные дневника не изменены.';
    app.append(notice);
  });
  window.addEventListener('load', async () => {
    try {
      const existing = await navigator.serviceWorker.getRegistration('/');
      const registration = existing ?? await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
      watchUpdates(registration, Boolean(existing));
    } catch {
      console.warn('Не удалось зарегистрировать Service Worker. Приложение доступно через сеть.');
    }
  }, { once: true });
}

function watchUpdates(registration, existing) {
  const sw = navigator.serviceWorker;
  const watched = new WeakSet();
  let offered, deferred, notice, applying = false, checking = false, reloading = false;
  let lastCheck = existing ? -Infinity : performance.now();
  sw.controller?.postMessage('nyrok:loaded');

  function blocked() {
    // The application clears the reason only after startup and a safe check.
    const detail = { reason: 'Дождитесь открытия дневника и повторите обновление.' };
    window.dispatchEvent(new CustomEvent('nyrok:check-update', { detail }));
    return detail.reason;
  }

  function show(worker) {
    notice?.remove();
    offered = worker;
    notice = document.createElement('aside');
    notice.className = 'record-notice pwa-update';
    notice.setAttribute('aria-label', 'Обновление приложения');
    notice.innerHTML = `<h2>Доступна новая версия</h2>
      <p role="status">Нырок стал немного лучше. Обновись, когда будет удобно.</p>
      <div><button class="button primary small" id="apply-update">Обновить</button>
      <button class="button secondary small" id="defer-update">Позже</button></div>`;
    document.body.append(notice);
    const status = notice.querySelector('p');
    notice.querySelector('#defer-update').onclick = () => {
      if (applying) return;
      deferred = worker;
      notice.remove();
    };
    notice.querySelector('#apply-update').onclick = async () => {
      if (applying || reloading || worker !== offered || worker === deferred) return;
      const reason = blocked();
      if (reason) { status.textContent = reason; return; }
      applying = true;
      // No new editor can open between the local check and the worker reply.
      document.body.inert = true;
      status.textContent = 'Проверяем обновление…';
      try {
        const result = await askWorker(worker, 'nyrok:apply');
        if (result === 'close-tabs') {
          status.textContent = 'Закройте остальные вкладки и окна «Нырка» и повторите обновление.';
          return;
        }
        if (result === 'manual') {
          status.textContent = 'Сохраните изменения и закройте все окна «Нырка». Новая версия запустится при следующем открытии.';
          return;
        }
        if (result !== 'accepted') throw new Error();
        await activated(worker);
        if (registration.active !== worker || blocked()) throw new Error();
        // Only this click can reload its own page. A controllerchange in any
        // other document, including the initial installation, never reloads it.
        reloading = true;
        location.reload();
      } catch {
        reloading = false;
        status.textContent = 'Не удалось завершить обновление. Закройте окна «Нырка» после сохранения и откройте приложение заново.';
      } finally {
        document.body.inert = false;
        applying = false;
      }
    };
  }

  async function inspect() {
    const worker = registration.waiting;
    if (!worker || !registration.active || worker === deferred || worker === offered || applying) return;
    try {
      if (await askWorker(worker, 'nyrok:check') === 'ready' && registration.waiting === worker &&
          worker !== offered && worker !== deferred && !applying) show(worker);
    } catch { /* Recheck on return. The active worker remains usable. */ }
  }
  function watch() {
    const worker = registration.installing ?? registration.waiting;
    if (worker && !watched.has(worker)) {
      watched.add(worker);
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') inspect();
        if (worker.state === 'redundant' && offered === worker) notice?.remove();
      });
    }
    inspect();
  }
  async function check() {
    if (document.hidden) return;
    watch();
    if (!navigator.onLine || checking || registration.waiting || registration.installing ||
        performance.now() - lastCheck < 5 * 60_000) return;
    checking = true;
    lastCheck = performance.now();
    try { await registration.update(); }
    catch { /* Offline or unavailable release. Keep serving the current build. */ }
    finally { checking = false; watch(); }
  }
  registration.addEventListener('updatefound', watch);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('pageshow', check);
  window.addEventListener('online', check);
  check();
}

function askWorker(worker, command) {
  return new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const timer = setTimeout(() => { channel.port1.close(); reject(new Error()); }, 8000);
    channel.port1.onmessage = event => {
      clearTimeout(timer);
      channel.port1.close();
      resolve(event.data);
    };
    worker.postMessage({ command, expires: Date.now() + 7000 }, [channel.port2]);
  });
}

function activated(worker) {
  return new Promise((resolve, reject) => {
    function finish() {
      clearTimeout(timer);
      worker.removeEventListener('statechange', changed);
      if (worker.state === 'activated') resolve();
      else reject(new Error());
    }
    function changed() {
      if (worker.state === 'activated' || worker.state === 'redundant') finish();
    }
    const timer = setTimeout(finish, 8000);
    worker.addEventListener('statechange', changed);
    changed();
  });
}
