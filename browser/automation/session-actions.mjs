import { ProtocolError } from './session-protocol.mjs';

const TIMEOUT = 5000;

export async function executeSessionAction(page, signal, params) {
  signal.throwIfAborted();

  let result;

  switch (params.action) {
    case 'navigate':
      await page.goto(params.url, {
        waitUntil: 'domcontentloaded',
        timeout: 15000,
      });
      result = { navigated: true };
      break;

    case 'snapshot':
      result = {
        snapshot: (
          await page.locator('body').ariaSnapshot({
            timeout: TIMEOUT,
          })
        ).slice(0, 32768),
      };
      break;

    case 'click':
      await page.locator(params.selector).click({
        timeout: TIMEOUT,
      });
      result = { clicked: true };
      break;

    case 'fill':
      await page.locator(params.selector).fill(params.value, { timeout: TIMEOUT });
      result = { filled: true };
      break;

    case 'scroll':
      await page.bringToFront();
      await page.mouse.wheel(0, params.deltaY);
      result = { scrolled: true, deltaY: params.deltaY };
      break;

    case 'activate':
      await page.bringToFront();
      result = { activated: true };
      break;

    default:
      throw new ProtocolError('UNSUPPORTED_ACTION', 'Unsupported action');
  }

  signal.throwIfAborted();

  return result;
}
