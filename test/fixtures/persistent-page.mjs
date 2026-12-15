import { test, webkit } from 'playwright/test';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// WebKit's ephemeral Linux test context cannot persist IndexedDB Blobs. A fresh
// persistent profile exercises the same storage mode as a normal Safari tab.
export const persistentTest = test.extend({
  page: async ({ browserName, page }, use, info) => {
    if (browserName !== 'webkit') return use(page);
    const profile = await mkdtemp(join(tmpdir(), 'line-studio-reference-'));
    const { baseURL, viewport, isMobile, hasTouch, userAgent } = info.project.use;
    let context;
    try {
      context = await webkit.launchPersistentContext(profile, { baseURL, viewport, isMobile, hasTouch, userAgent });
      await use(context.pages()[0]);
    } finally {
      await context?.close();
      await rm(profile, { recursive: true, force: true });
    }
  }
});
