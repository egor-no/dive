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
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    } catch {
      console.warn('Не удалось зарегистрировать Service Worker. Приложение доступно через сеть.');
    }
  }, { once: true });
}
