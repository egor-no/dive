import { randomUUID } from 'node:crypto';
import { lstat, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export function testOrigin({ address, port }) {
  if (address !== '127.0.0.1' || !Number.isInteger(port) || port < 1024 || port > 65535 ||
      [4173, 4174, 4175].includes(port)) throw new Error('Unsafe test address');
  return 'http://127.0.0.1:' + port;
}

// The caller can neither supply a profile path nor choose a cleanup target.
export async function temporaryProfile() {
  const parent = await realpath(tmpdir());
  const prefix = join(parent, 'nyrok-idb-test-');
  const path = await mkdtemp(prefix);
  const id = randomUUID();
  const owner = join(path, '.nyrok-owner');
  const original = await lstat(path, { bigint: true });
  await writeFile(owner, id, { flag: 'wx' });
  const directory = 'Test-' + id;
  async function verify(started = false) {
    const stat = await lstat(path, { bigint: true });
    if (!path.startsWith(prefix) || dirname(path) !== parent || !stat.isDirectory() || stat.isSymbolicLink() ||
        stat.dev !== original.dev || stat.ino !== original.ino || await realpath(path) !== path ||
        !(await lstat(owner)).isFile() || await readFile(owner, 'utf8') !== id) {
      throw new Error('Test profile ownership not confirmed');
    }
    if (started && !(await lstat(join(path, directory))).isDirectory()) {
      throw new Error('Browser did not open the disposable profile');
    }
  }
  return {
    path, directory, verify,
    async dispose() {
      await verify();
      await rm(path, { recursive: true, maxRetries: 6, retryDelay: 200 });
    },
  };
}

// Used before any browser storage access, then again as a mandatory module
// dependency of every scenario. The normal app server cannot supply that module.
export function verifyPage(origin, token, page = window) {
  if (page.top !== page || !page.navigator.webdriver || page.location.origin !== origin ||
      !/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(token) ||
      new URL(page.location.href).searchParams.get('run') !== token) {
    throw new Error('Unverified browser test environment');
  }
}

export function pageGuard(origin, token) {
  return `(${verifyPage})(${JSON.stringify(origin)}, ${JSON.stringify(token)});`;
}
