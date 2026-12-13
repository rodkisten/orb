import { chromium } from 'playwright';
import { createHash } from 'node:crypto';

const source = 'https://raw.githubusercontent.com/rodkisten/userscripts-cf/189bcd010680d132f11b9db94f56a2def76de648/experiments/x3/x3.user.js';
export async function runX3Live() {
  const response = await fetch(source, { signal: AbortSignal.timeout(15000), redirect: 'error' });
  if (!response.ok) throw new Error('Bundle unavailable');
  const bundle = await response.text();
  if (bundle.length > 2000000 || !bundle.includes('==UserScript==')) throw new Error('Invalid bundle');
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
  const context = browser.contexts()[0];
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const viewport = { width: 430, height: 932, deviceScaleFactor: 3, mobile: true };
  const errors = [];
  const checks = [];
  const blocked = new Map();
  const failures = new Map();
  const record = (map, key) => { if (map.has(key) || map.size < 80) map.set(key, (map.get(key) || 0) + 1); };
  const operations = new Map();
  const responses = new Map();
  page.on('response', response => {
    const request = response.request();
    if (['document', 'script', 'fetch', 'xhr'].includes(request.resourceType())) record(responses, `${request.resourceType()} ${response.status()}`);
  });
  const diagnostics = () => ({ blocked: Object.fromEntries(blocked), failures: Object.fromEntries(failures), operations: Object.fromEntries(operations), responses: Object.fromEntries(responses) });
  let stage = 'emulation';
  try {
    await cdp.send('Emulation.setDeviceMetricsOverride', { ...viewport, screenWidth: 430, screenHeight: 932, screenOrientation: { type: 'portraitPrimary', angle: 0 } });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    stage = 'network-routing';
    page.on('requestfailed', request => {
      const url = new URL(request.url());
      record(failures, `${request.method()} ${url.hostname} ${request.resourceType()}`);
    });
    await page.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      const allowed = /^(x\.com|www\.x\.com|api\.x\.com|abs\.twimg\.com|pbs\.twimg\.com|video\.twimg\.com)$/.test(url.hostname);
      const mutation = /mutation|ListMemberAdd|CreateTweet|DeleteTweet|Retweet|FavoriteTweet/i.test(url.pathname);
      const readPost = request.method() === 'POST' && ['api.x.com', 'x.com', 'www.x.com'].includes(url.hostname) && (/^\/(?:i\/api\/)?graphql\/[\w-]+\/HomeTimeline\/?$/.test(url.pathname) || ['/1.1/flow/timeline.json', '/1.1/graphql/viewer_context.json'].includes(url.pathname));
      if (url.protocol !== 'https:' || !allowed || mutation || (!readPost && !['GET', 'HEAD', 'OPTIONS'].includes(request.method()))) {
        record(blocked, `${request.method()} ${url.hostname} ${request.resourceType()} ${!allowed ? 'host' : mutation ? 'mutation' : 'method-or-protocol'}`);
        if (url.hostname === 'api.x.com') {
          const operation = url.pathname.match(/^\/(?:i\/api\/)?graphql\/[\w-]+\/([A-Za-z][A-Za-z0-9_]{0,100})\/?$/)?.[1];
          const family = url.pathname.startsWith('/i/api/') ? 'i-api' : url.pathname.startsWith('/1.1/') ? 'v1.1' : url.pathname.startsWith('/2/') ? 'v2' : url.pathname.startsWith('/graphql/') ? 'graphql' : 'other';
          const rest = url.pathname.match(/^\/(?:i\/api\/)?1\.1\/([a-z_]+)\/([a-z_]+)(?:\.json)?\/?$/);
          record(operations, `${request.method()} ${operation || (rest ? `v1.1/${rest[1]}/${rest[2]}` : family)}`);
        }
        return route.abort();
      }
      return route.continue();
    });
    stage = 'shadow-inspection';
    await page.addInitScript(() => {
      const original = Element.prototype.attachShadow;
      Element.prototype.attachShadow = function (options) {
        return original.call(this, this.id === 'x3-root' ? { ...options, mode: 'open' } : options);
      };
    });
    // Inject only after the real origin is established; avoid opaque initial documents.
    page.on('pageerror', error => {
      const frames = String(error.stack || '').split('\n').slice(1, 7).map(frame => {
        const match = frame.match(/https:\/\/(abs\.twimg\.com|x\.com|api\.x\.com)\/[^\s?#)]+/);
        return match ? match[1] : 'inline-or-unknown';
      });
      const message = String(error.message || '');
      const category = /indexeddb|storage/i.test(message) ? 'storage' : /cross.origin|frame/i.test(message) ? 'cross-origin' : /permission|denied/i.test(message) ? 'permission' : 'unknown';
      errors.push({ category, type: /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error', frames });
    });
    stage = 'navigation';
    await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 15000 });
    stage = 'viewport-validation';
    const metrics = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, dpr: devicePixelRatio, touch: navigator.maxTouchPoints }));
    if (metrics.width !== 430 || metrics.dpr !== 3 || metrics.touch < 1) return { status: 'blocked', reason: 'mobile-viewport-mismatch', metrics, checks, errors };
    checks.push('iphone-viewport');
    stage = 'authentication';
    const authenticated = await page.locator('[data-testid="SideNav_AccountSwitcher_Button"], [data-testid="AppTabBar_Profile_Link"], a[data-testid="AppTabBar_DirectMessage_Link"]').first().waitFor({ timeout: 25000 }).then(() => true, () => false);
    if (!authenticated) return { status: 'blocked', reason: 'authenticated-navigation-not-confirmed', checks, errors, diagnostics: diagnostics(), navigation: await page.evaluate(() => ({ readyState: document.readyState, scripts: document.scripts.length, bodyChildren: document.body?.childElementCount ?? 0, rootChildren: document.getElementById('react-root')?.childElementCount ?? 0, home: location.pathname === '/home', login: location.pathname.includes('/login'), accountSwitcher: Boolean(document.querySelector('[data-testid="SideNav_AccountSwitcher_Button"]')), timeline: Boolean(document.querySelector('[data-testid="primaryColumn"]')), loginLink: Boolean(document.querySelector('a[href="/login"]')), testIds: [...new Set(Array.from(document.querySelectorAll('[data-testid]'), el => el.getAttribute('data-testid')).filter(value => /^[A-Za-z][A-Za-z_-]{0,80}$/.test(value)))].slice(0, 100) })) };
    checks.push('authenticated-navigation');
    stage = 'bundle-injection';
    await page.evaluate(bundle => { (0, eval)(bundle); }, bundle);
    stage = 'mount';
    const launch = page.getByRole('button', { name: 'X3 settings' });
    await launch.waitFor({ timeout: 15000 });
    checks.push('mount');
    await launch.click();
    await page.getByRole('dialog').waitFor();
    checks.push('dialog');
    await page.getByRole('tab', { name: 'Debug' }).click();
    checks.push('debug-tab');
    await page.getByRole('tab', { name: 'Ajustes' }).click();
    await page.getByRole('switch', { name: /Remove Grok/ }).waitFor();
    checks.push('settings-switch-visible');
    await page.getByRole('button', { name: 'Close', exact: true }).click();
    checks.push('close');
    return { status: errors.length ? 'failed' : 'passed', checks, errors, diagnostics: diagnostics(), bundleSha256: createHash('sha256').update(bundle).digest('hex'), mode: 'live-read-only-restricted' };
  } catch (error) {
    return { status: 'failed', stage, errorType: /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'Error', checks, errors, diagnostics: diagnostics(), mode: 'live-read-only-restricted' };
  } finally {
    await cdp.detach().catch(() => {});
    await page.close();
  }
}
