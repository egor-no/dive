// Loaded only by the built HTML.
if ('serviceWorker' in navigator && !new URL(location.href).searchParams.has('dev')) {
  window.addEventListener('load', async () => {
    try {
      await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    } catch {
      console.warn('Не удалось зарегистрировать Service Worker. Приложение доступно через сеть.');
    }
  }, { once: true });
}
