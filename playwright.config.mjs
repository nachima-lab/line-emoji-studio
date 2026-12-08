import { defineConfig, devices } from 'playwright/test';

const executablePath = process.env.CHROMIUM_PATH;
export default defineConfig({
  testDir: './test',
  testMatch: '**/*.spec.mjs',
  workers: 1,
  use: { baseURL: 'http://localhost:4173/line-emoji-studio/' },
  projects: [
    { name: 'chromium-mobile', use: { ...devices['Pixel 7'], launchOptions: { executablePath } } },
    { name: 'webkit-iphone', use: { ...devices['iPhone 13'] } }
  ],
  webServer: { command: 'node test/serve.mjs', url: 'http://localhost:4173/line-emoji-studio/' }
});
