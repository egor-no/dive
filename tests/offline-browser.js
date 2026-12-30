// Test control stays on a private Chromium debugging socket even when the
// production server is closed. No test code or fixtures enter the worker cache.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { serve } from '../scripts/server.mjs';
import { pageGuard, temporaryProfile, testOrigin } from './browser-sandbox.js';

export async function launchTestBrowser(browser, profile, traffic = []) {
  assert.ok(isAbsolute(browser));
  await profile.verify();
  const file = join(profile.path, 'DevToolsActivePort');
  const previous = await readFile(file, 'utf8').catch(() => '');
  const flags = ['--user-data-dir=' + profile.path, '--profile-directory=' + profile.directory];
  const child = spawn(browser, [...flags, '--headless=new', '--enable-automation', '--remote-debugging-port=0',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-sync',
    '--disable-extensions', '--disable-gpu', '--no-proxy-server', 'about:blank'], { windowsHide: true, stdio: 'ignore' });
  const exit = once(child, 'exit');
  exit.catch(() => {});
  let socket, seq = 0;
  const pending = new Map();
  function call(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => reject(new Error('Timeout: ' + method)), 30000);
      pending.set(id, msg => {
        clearTimeout(timer);
        pending.delete(id);
        if (msg.error) reject(new Error(method + ': ' + msg.error.message));
        else resolve(msg.result);
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  try {
    let endpoint;
    for (let i = 0; i < 160; i++) {
      await delay(100);
      const current = await readFile(file, 'utf8').catch(() => '');
      if (current === previous || !current.includes('/devtools/browser/')) continue;
      const [port, path] = current.trim().split(/\r?\n/);
      assert.match(path, /^\/devtools\/browser\/[a-f0-9-]+$/);
      endpoint = testOrigin({ address: '127.0.0.1', port: Number(port) }).replace('http:', 'ws:') + path;
      break;
    }
    assert.ok(endpoint, 'No private browser endpoint');
    await profile.verify(true);
    socket = new WebSocket(endpoint);
    socket.addEventListener('message', event => {
      const msg = JSON.parse(event.data);
      if (msg.method === 'Network.requestWillBeSent') {
        const { url, method, hasPostData } = msg.params.request;
        if (!/^(blob|data):/.test(url)) traffic.push({ url, method, hasPostData });
      }
      if (msg.method === 'Network.webSocketCreated') traffic.push({ url: msg.params.url, method: 'WS' });
      pending.get(msg.id)?.(msg);
    });
    await once(socket, 'open', { signal: AbortSignal.timeout(5000) });
    const args = (await call('Browser.getBrowserCommandLine')).arguments;
    for (const flag of flags) assert.ok(args.includes(flag), 'Incorrect browser profile');
    return { call, async close() {
      try {
        await call('Browser.close');
        const [code] = await onceExit(exit);
        assert.equal(code, 0);
      } finally {
        socket.close();
        if (child.exitCode === null) child.kill();
      }
    } };
  } catch (error) {
    socket?.close();
    child.kill();
    throw error;
  }
}

async function onceExit(exit) {
  const timer = new AbortController();
  try {
    return await Promise.race([exit, delay(12000, null, { signal: timer.signal }).then(() => {
      throw new Error('Browser did not exit');
    })]);
  } finally { timer.abort(); }
}

export async function sandbox(t, browser, serveStatic = serve) {
  assert.ok(isAbsolute(browser));
  const profile = await temporaryProfile();
  const token = randomUUID();
  const entry = '/?run=' + token;
  const requests = [];
  const traffic = [];
  let origin, port, instance, tab, send, verified = false, interrupt = false, interrupted = false;
  const server = createServer((req, res) => {
    if ('http://' + req.headers.host !== origin || req.socket.remoteAddress !== '127.0.0.1') return res.writeHead(403).end();
    if (!verified && req.url === entry) {
      return res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store',
        'Set-Cookie': 'sandbox=' + token + '; Max-Age=900; HttpOnly; SameSite=Lax; Path=/' }).end('<title>Sandbox</title>');
    }
    if (!verified) return res.writeHead(403).end();
    requests.push(req.url);
    if (interrupt && req.url === '/src/rhythm-today.webp' && req.headers['sec-fetch-dest'] === 'empty') {
      interrupted = true;
      return res.destroy();
    }
    return serveStatic(req, res, true);
  });
  async function startServer() {
    server.listen(port ?? 0, '127.0.0.1');
    await once(server, 'listening');
    const url = testOrigin(server.address());
    if (origin) assert.equal(url, origin);
    port = server.address().port;
    origin = url;
  }
  async function stopServer() {
    if (!server.listening) return;
    const closed = once(server, 'close');
    server.close();
    server.closeAllConnections();
    await closed;
    assert.equal(server.listening, false);
  }
  t.after(async () => {
    await stopServer();
    await instance?.close();
    await profile.dispose();
  });
  async function newTab(keep = false) {
    const { call } = instance;
    const old = tab;
    tab = (await call('Target.createTarget', { url: 'about:blank' })).targetId;
    const { sessionId } = await call('Target.attachToTarget', { targetId: tab, flatten: true });
    send = (method, params) => call(method, params, sessionId);
    if (old && !keep) await call('Target.closeTarget', { targetId: old });
    await send('Network.enable');
  }
  async function proof() {
    await profile.verify(true);
    const { cookies } = await send('Network.getCookies', { urls: [origin] });
    assert.ok(cookies.some(c => c.name === 'sandbox' && c.value === token && c.httpOnly), 'Missing sandbox identity');
  }
  async function evaluate(expression) {
    const result = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text);
    return result.result.value;
  }
  async function until(condition, label) {
    for (let attempt = 0; attempt < 160; attempt++) {
      try { if (await evaluate(condition)) return; }
      catch (error) { if (!/context|navigat/i.test(error.message)) throw error; }
      await delay(75);
    }
    throw new Error('Timeout: ' + label + ' ' + await evaluate('document.body?.innerText?.slice(0,180)'));
  }
  await startServer();
  instance = await launchTestBrowser(browser, profile, traffic);
  await newTab();
  await send('Page.navigate', { url: origin + entry });
  await until('document.title === "Sandbox"', 'bootstrap');
  await proof();
  await evaluate(pageGuard(origin, token));
  assert.equal(await evaluate('(async()=>localStorage.length + (await indexedDB.databases()).length + (await caches.keys()).length + (await navigator.serviceWorker.getRegistrations()).length)()'), 0);
  verified = true;
  traffic.length = 0; // Exclude the sandbox bootstrap URL and its private token.
  return {
    requests, traffic, startServer, stopServer, newTab,
    async viewport(width, height, mobile = false) {
      await proof();
      await send('Emulation.setDeviceMetricsOverride', { width, height, mobile, deviceScaleFactor: 1 });
    },
    async screenshot() {
      await proof();
      assert.equal(await evaluate('location.origin'), origin);
      const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true });
      return Buffer.from(data, 'base64');
    },
    async suppressInstallPrompt() {
      await proof();
      await send('Page.enable');
      await send('Page.addScriptToEvaluateOnNewDocument', {
        source: `if (location.origin === ${JSON.stringify(origin)}) {
          window.promptSuppressed = true;
          window.addEventListener('beforeinstallprompt', event => {
            event.preventDefault();
            event.stopImmediatePropagation();
          }, true);
        }`,
      });
    },
    async installationInfo() {
      await proof();
      const { installabilityErrors } = await send('Page.getInstallabilityErrors');
      const { url, errors } = await send('Page.getAppManifest');
      return { url, errors, installabilityErrors };
    },
    async secondTab() {
      await proof();
      const original = { tab, send };
      await newTab(true);
      const other = { tab, send };
      const focus = async target => {
        ({ tab, send } = target);
        await send('Page.bringToFront');
        await proof();
      };
      return {
        first: () => focus(original), second: () => focus(other),
        async close() {
          await focus(original);
          await instance.call('Target.closeTarget', { targetId: other.tab });
        },
      };
    },
    interrupt(value) { interrupt = value; },
    get interrupted() { return interrupted; },
    async restart() {
      await instance.close();
      instance = null;
      tab = null;
      instance = await launchTestBrowser(browser, profile, traffic);
      await newTab();
      await proof();
    },
    async offline(value) {
      await send('Network.emulateNetworkConditions', { offline: value, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
      assert.equal(await evaluate('navigator.onLine'), !value);
    },
    async open({ cold = false, controlled = true, ready = '#diary-search', hash = '#diary' } = {}) {
      await proof();
      const result = await send('Page.navigate', { url: origin + '/' + hash });
      if (cold) return assert.match(result.errorText || '', /INTERNET_DISCONNECTED|CONNECTION_REFUSED/);
      assert.equal(result.errorText, undefined);
      await until('location.origin === ' + JSON.stringify(origin) + ' && document.readyState === "complete" && !!document.querySelector(' + JSON.stringify(ready) + ')', ready);
      if (controlled) assert.equal(await evaluate('navigator.serviceWorker.controller?.scriptURL'), origin + '/sw.js');
    },
    async run(fn, ...args) {
      await proof();
      return evaluate(`(async () => {
        if (origin !== ${JSON.stringify(origin)} || top !== window || !navigator.webdriver) throw Error("Unverified page");
        return (${fn})(...${JSON.stringify(args)});
      })()`);
    },
    until,
  };
}
