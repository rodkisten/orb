import { chromium } from 'playwright';
import { observeNetwork } from './network-contract.mjs';

// Must run inside the dedicated Prisma container, never via a public endpoint.
export async function attachPrisma() {
  const browser = await chromium.connectOverCDP('http://127.0.0.1:9222', { timeout: 5000 });
  const context = browser.contexts()[0];
  const page = context?.pages().find(page => /^https:\/\/(?:www\.)?x\.com\//.test(page.url()));
  if (!page) throw new Error('Open X in the dedicated Prisma desktop first');
  const cdp = await context.newCDPSession(page);
  const observer = observeNetwork(cdp);
  try {
    await cdp.send('Network.enable');
  } catch (error) {
    observer.close();
    await cdp.detach();
    throw error;
  }
  return {
    network: observer.snapshot,
    async dom() {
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
    },
    async detach() {
      observer.close();
      await cdp.detach();
    },
  };
}
