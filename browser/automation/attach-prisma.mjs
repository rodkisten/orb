import { chromium } from 'playwright';
import { observeNetwork } from './network-contract.mjs';

// Must run inside the dedicated Prisma container, never via a public endpoint.
export async function attachPrisma() {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 5000 });
  const context = browser.contexts()[0];
  if (!context) throw new Error('Prisma browser context unavailable');
  const existing = context.pages().find(page => /^https:\/\/(?:www\.)?x\.com\//.test(page.url()));
  const page = existing ?? await context.newPage();
  const cdp = await context.newCDPSession(page);
  const observer = observeNetwork(cdp);
  try {
    await cdp.send('Network.enable');
    if (!existing) await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 7000 });
  } catch (error) {
    observer.close();
    await cdp.detach();
    throw error;
  }
  const captureDom = async () => {
      if (new URL(page.url()).origin !== 'https://x.com' && new URL(page.url()).origin !== 'https://www.x.com') return null;
      return page.evaluate(() => {
        const nodes = [];
        const walk = (element, parent) => {
          if (nodes.length >= 5000 || /^(SCRIPT|STYLE|IFRAME|NOSCRIPT)$/i.test(element.tagName)) return;
          const index = nodes.length;
          const attributes = {};
          for (const key of ['data-testid', 'role', 'type', 'aria-expanded', 'aria-selected']) {
            const value = element.getAttribute(key);
            if (value && /^[a-zA-Z_-][a-zA-Z_-]{0,100}$/.test(value)) attributes[key] = value;
          }
          nodes.push({ parent, tag: element.localName, attributes });
          for (const child of element.children) walk(child, index);
        };
        if (document.body) walk(document.body, -1);
        return { version: 1, truncated: nodes.length >= 5000, nodes };
      });
  };
  return {
    network: observer.snapshot,
    dom: captureDom,
    async survey() {
      const snapshots = [];
      for (const [name, url] of [
        ['home', 'https://x.com/home'],
        ['lists', 'https://x.com/i/lists'],
        ['video-search', 'https://x.com/search?q=filter%3Anative_video&src=typed_query&f=live'],
      ]) {
        try {
          await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 7000 });
          await page.locator('main').first().waitFor({ timeout: 5000 });
          snapshots.push({ name, dom: await captureDom() });
        } catch {
          snapshots.push({ name, error: 'Page unavailable' });
        }
      }
      return snapshots;
    },
    async detach() {
      observer.close();
      await cdp.detach();
    },
  };
}
