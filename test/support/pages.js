import assert from 'node:assert/strict';
import { chromium } from 'playwright';

export function pagePool() {
  const idle = [];
  let browser;
  async function create() {
    const context = await browser.newContext(), page = await context.newPage(), lane = { context, page, errors: [] };
    page.setDefaultTimeout(5000);
    page.on('pageerror', error => lane.errors.push(error.message));
    await context.route('**/*', route => lane.serve(route));
    return lane;
  }
  return {
    async launch() { browser = await chromium.launch({ headless: true, args: ['--mute-audio'] }); },
    close: () => browser?.close(),
    async take(t, { viewport, colorScheme = 'light', reducedMotion = 'no-preference', serve, reuse = true }) {
      const lane = (reuse && idle.pop()) || await create();
      Object.assign(lane, { serve, errors: [] });
      t.after(async () => {
        const errors = lane.errors;
        if (reuse && t.passed) {
          lane.serve = route => route.fulfill({ contentType: 'text/html', body: '' });
          await lane.page.mouse.up(); await lane.page.goto(new URL('/', lane.page.url()).href); await lane.page.mouse.move(0, 0);
          idle.push(lane);
        } else await lane.context.close();
        assert.deepEqual(errors, [], 'no page errors');
      });
      await lane.page.setViewportSize(viewport);
      await lane.page.emulateMedia({ colorScheme, reducedMotion });
      return lane.page;
    }
  };
}
