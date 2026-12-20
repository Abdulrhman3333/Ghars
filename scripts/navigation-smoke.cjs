// Run after next build. Exercise the production middleware and worker without signing in.
const { createServer } = require('node:http');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const next = require('next');

async function run() {
  const app = next({ dev: false, hostname: '127.0.0.1' });
  await app.prepare();
  const server = createServer(app.getRequestHandler()).listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  let browser;
  try {
    const routes = {
      '/stats': '/', '/resources': '/', '/common-errors': '/', '/chat/123': '/sessions',
      '/people/circle/abc': '/people', '/mushaf/roster/abc/draft/582': '/people',
      '/people?invite=123456': '/people', '/admin/resources': '/admin',
      '/admin/common-errors': '/admin', '/sessions': '/login', '/people': '/login',
      '/profile': '/login', '/admin': '/login',
    };
    await Promise.all(Object.entries(routes).map(async ([path, target]) => {
      const response = await fetch(origin + path, { redirect: 'manual' });
      assert.equal(response.status, 307, path);
      const url = new URL(response.headers.get('location'), origin);
      assert.equal(url.pathname + url.search, target, path);
    }));
    browser = await chromium.launch({ channel: 'chrome' });
    const page = await browser.newPage();
    await page.goto(origin + '/offline.html');
    await page.evaluate(async () => {
      await caches.open('ghars-pwa-v3');
      await caches.open('ghars-pwa-fonts-v1');
      await navigator.serviceWorker.register('/sw.js');
    });
    await page.waitForFunction(async () => navigator.serviceWorker.controller &&
      !(await caches.has('ghars-pwa-v3')), null, { timeout: 10000 });
    const keys = await page.evaluate(() => caches.keys());
    assert(keys.includes('ghars-pwa-fonts-v1') && keys.includes('ghars-pwa-v4'));
    await page.goto(origin + '/login');
    await page.locator('#email').waitFor();
    console.log('Redirects, protected URLs, worker upgrade and login screen passed');
  } finally {
    await browser?.close();
    server.close();
    server.closeAllConnections();
    await app.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
