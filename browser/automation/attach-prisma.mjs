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
    async detach() {
      observer.close();
      await cdp.detach();
    },
  };
}
