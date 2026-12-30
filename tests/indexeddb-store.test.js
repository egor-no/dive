// Opt in with NYROK_TEST_BROWSER pointing to Edge or Chromium. Node has no
// native IndexedDB. Serve only the test module and its dependencies.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile, readdir } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pageGuard, temporaryProfile, testOrigin } from './browser-sandbox.js';
import { launchTestBrowser } from './offline-browser.js';
import { setTimeout as delay } from 'node:timers/promises';
import { securityHeaders, serve } from '../scripts/server.mjs';

const browser = process.env.NYROK_TEST_BROWSER;
const isolated = { skip: !browser && 'Set NYROK_TEST_BROWSER to run in an isolated browser' };
test('IndexedDB workout store', isolated, async t => {
  let count = 0;
  for (const group of ['editors', 'trash', 'snapshots', 'limits', 'migration', 'recovery', 'operations']) {
    await t.test(group, async child => { count += await runBrowserCases(child, 'indexeddb-store', group); });
  }
  assert.ok(count, 'No matching IndexedDB cases');
});
test('Diary recovery across browser restart', isolated, t => runBrowserCases(t, 'recovery-restart'));
test('Safe DOM rendering', isolated, t => runBrowserCases(t, 'safe-rendering'));
test('CSP application flows', isolated, t => runBrowserCases(t, 'csp'));
test('Production Service Worker', isolated, t => runBrowserCases(t, 'service-worker'));

async function runBrowserCases(t, suite, group = 'cases') {
  assert.ok(isAbsolute(browser), 'Set an absolute browser executable path');
  const production = suite === 'service-worker';
  const standalone = suite === 'csp' || production;
  if (production) execFileSync(process.execPath, [fileURLToPath(new URL('../scripts/build.mjs', import.meta.url))]);
  const modules = new Map();
  for (const file of ['src/storage.js', 'src/domain.js', 'src/indexeddb-store.js', 'src/diary-migration.js', 'src/diary-snapshots.js',
    'src/storage-limits.js', 'src/backup-validation.js', 'src/diary-usage.js', 'src/workout-trash.js', 'src/statistics.js', 'src/favorites.js', 'src/achievements.js',
    'src/monthly-summary.js', 'src/yearly-summary.js', 'src/report-summary.js', `tests/${suite}.browser.js`,
    'src/app.js', 'src/editor.js', 'src/editor-drag.js', 'src/editor-move.js', 'src/favorites-ui.js',
    'src/diary-session.js', 'src/ui.js', 'src/backup-ui.js', 'src/pwa-settings.js', 'src/draft-ui.js', 'src/trash-ui.js',
    'src/results-editor.js', 'src/workout-drafts.js', 'src/record-notifier.js', 'src/distance-facts.js',
    'src/monthly-page.js', 'src/monthly-card.js', 'src/yearly-page.js', 'src/yearly-card.js',
    'src/workout-card.js', 'src/workout-share.js']) {
    modules.set('/' + file, await readFile(new URL('../' + file, import.meta.url)));
  }
  const app = await readFile(new URL(production ? '../dist/index.html' : '../index.html', import.meta.url));
  const assets = production ? ['/', '/manifest.webmanifest', '/favicon.svg',
    ...(await readdir(new URL('../src/', import.meta.url))).filter(name => /\.(js|css|png|svg|webp)$/.test(name)).map(name => '/src/' + name)] : [];
  if (suite === 'recovery-restart') modules.set('/stable-v4.json', await readFile(new URL('./stable-v4.json', import.meta.url)));
  const caseFilter = JSON.stringify(process.env.NYROK_TEST_CASE || '').replaceAll('<', '\\u003c');
  // Hold the page load until the tests finish so --dump-dom exits by itself,
  // including on Windows where Edge may restart in another process.
  const profile = await temporaryProfile();
  const cookie = 'nyrok-' + randomUUID() + '=' + randomUUID();
  let child, controlled, server, timeout, pending, firstRun, origin, token, entry, verified, launched;
  const page = () => `<!doctype html><meta charset="utf-8">${standalone ? '' : '<img src="/wait">'}<script type="module">
    const results = [];
    try {
      ${pageGuard(origin, token)}
      if (!${Boolean(firstRun)} && (localStorage.length || (await indexedDB.databases()).length ||
          (await caches.keys()).length || (await navigator.serviceWorker.getRegistrations()).length)) {
        throw new Error('Expected an empty test origin');
      }
      const response = await fetch('/verify', { method: 'POST', body: '${token}' });
      if (!response.ok) throw new Error('Test environment rejected');
    } catch (error) {
      await fetch('/rejected', { method: 'POST', body: String(error) });
      throw error;
    }
    if (${standalone}) location.replace(location.href + '&app');
    else {
    try {
      const cases = (await import('/tests/${suite}.browser.js')).${group};
      for (const [name, run] of Object.entries(cases)) {
        if (!name.includes(${caseFilter})) continue;
        ${pageGuard(origin, token)}
        try { await run(); results.push({ name }); }
        catch (error) { results.push({ name, error: String(error.stack || error) }); }
      }
    } catch (error) { results.push({ name: 'load', error: String(error) }); }
    await fetch('/results', { method: 'POST', body: JSON.stringify(results) });
    }
  </script>`;
  t.after(async () => {
    clearTimeout(timeout);
    server.close();
    server.closeAllConnections();
    await controlled?.close();
    await delay(1200);
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      const exit = once(child, 'exit');
      child.kill();
      await exit;
    }
    await profile.dispose();
  });
  const results = await new Promise((done, fail) => {
    server = createServer((req, res) => handle(req, res).catch(error => {
      res.destroy();
      fail(error);
    }));
    async function handle(req, res) {
      const deny = () => res.writeHead(403).end();
      if (!origin || 'http://' + req.headers.host !== origin || req.socket.remoteAddress !== '127.0.0.1') return deny();
      res.setHeader('Cache-Control', 'no-store');
      const sameProfile = req.headers.cookie?.split('; ').includes(cookie);
      if (req.url === entry && !launched && req.method === 'GET') {
        launched = true;
        await profile.verify(true);
        if (firstRun) assert.ok(sameProfile, 'Restart did not reuse the same disposable profile');
        else res.setHeader('Set-Cookie', cookie + '; Path=/; Max-Age=600; HttpOnly; SameSite=Lax');
        return res.writeHead(200, { 'Content-Type': 'text/html' }).end(page());
      }
      // Cache.addAll deliberately omits credentials. Only static resources,
      // never test scripts, navigations or results, may use this exception.
      if (production && verified && req.method === 'GET' && req.headers['sec-fetch-dest'] === 'empty' &&
          !req.url.startsWith('/tests/')) return serve(req, res, true);
      if (!sameProfile || !launched) return deny();
      if (req.url === '/wait') { pending = res; return; }
      if (req.method === 'POST' && req.headers.origin !== origin) return deny();
      if (!verified && req.method === 'POST' && ['/verify', '/rejected'].includes(req.url)) {
        let proof = '';
        for await (const chunk of req) proof += chunk;
        if (req.url === '/rejected') throw new Error(proof);
        if (proof !== token) return deny();
        await profile.verify(true);
        verified = true;
        return res.writeHead(204).end();
      }
      if (!verified) return deny();
      if (req.url === '/tests/verified-environment.js') {
        return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(pageGuard(origin, token));
      }
      if (standalone) {
        // Run at top level: production headers forbid framing and inline runners.
        if (req.url === entry + '&app') {
          const expected = production ? `<meta name="test-assets" content='${JSON.stringify(assets)}'>` : '';
          const html = app.toString().replace('<head>', `<head>${expected}<script type="module" src="/tests/${suite}.browser.js"></script>`);
          return res.writeHead(200, { ...securityHeaders, 'Content-Type': 'text/html; charset=utf-8' }).end(html);
        }
        if (req.url.startsWith('/results?')) {
          res.writeHead(204).end();
          return done(decodeURIComponent(req.url.slice('/results?'.length)));
        }
        if (req.url !== `/tests/${suite}.browser.js`) return serve(req, res, production);
      }
      if (req.url === '/draft-test') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(app);
      if (modules.has(req.url)) return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(modules.get(req.url));
      if (req.url !== '/results' || req.method !== 'POST') return res.writeHead(404).end();
      let body = '';
      for await (const chunk of req) body += chunk;
      // Start a second process only after the first has exited. Keep the same
      // disposable origin and profile so the test exercises durable storage.
      res.end();
      pending?.writeHead(204).end();
      if (suite === 'recovery-restart' && !firstRun) {
        firstRun = JSON.parse(body);
        if (firstRun.length !== 1 || firstRun[0].error) done(body);
        else {
          // Edge can remain alive after --dump-dom. Use the same verified
          // graceful shutdown and zero exit-code check as the offline tests.
          await controlled.close();
          controlled = null;
          clearTimeout(timeout);
          await launch();
        }
      } else done(body);
    }
    server.on('error', fail);
    server.listen(0, '127.0.0.1', () => launch().catch(fail));
    async function launch() {
      verified = launched = false;
      origin = testOrigin(server.address());
      token = randomUUID();
      entry = '/?run=' + token + (firstRun ? '&restart' : '');
      await profile.verify();
      const restart = Boolean(firstRun);
      timeout = setTimeout(() => {
        const stage = !launched ? 'starting' : !verified ? 'verifying profile'
          : firstRun && !restart ? 'waiting for first browser exit' : 'waiting for results';
        fail(new Error(`${suite}/${group} test timeout (${restart ? 'restart' : 'initial'}: ${stage})`));
      }, 45000);
      if (suite === 'recovery-restart') {
        controlled = await launchTestBrowser(browser, profile);
        await controlled.call('Target.createTarget', { url: origin + entry });
        return;
      }
      // Card rendering waits for document.fonts.ready, so let the CSP page finish loading.
      child = spawn(browser, ['--headless=new', '--enable-automation', ...(standalone ? [] : ['--dump-dom']), '--no-first-run', '--no-default-browser-check',
        '--disable-background-networking', '--disable-sync', '--disable-extensions', '--disable-gpu',
        '--user-data-dir=' + profile.path, '--profile-directory=' + profile.directory, origin + entry], { windowsHide: true, stdio: 'ignore' });
      child.on('error', fail);
      child.on('exit', code => { if (code) fail(new Error('Browser exited before reporting: ' + code)); });
    }
  });
  const checks = JSON.parse(results);
  if (suite !== 'indexeddb-store' || !process.env.NYROK_TEST_CASE) assert.ok(checks.length);
  for (const check of checks) await t.test(check.name, () => assert.ifError(check.error));
  if (suite === 'recovery-restart') assert.ok(firstRun[0].name === 'R2 confirmed' && checks[0].name === 'R2 reopened');
  return checks.length;
}
