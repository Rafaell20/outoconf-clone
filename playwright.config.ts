import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:3148';

export default defineConfig({
  testDir: './tests/e2e',
  workers: 1, retries: 0, timeout: 45000,
  use: {baseURL, trace: 'retain-on-failure', locale: 'pt-BR',
    channel: process.platform === 'win32' && !process.env.CI ? 'chrome' : undefined},
  webServer: {
    command: 'node scripts/serve.mjs', url: baseURL, timeout: 120000,
    reuseExistingServer: false, env: {PORT: '3148'}
  },
  projects: [
    {name: 'desktop', use: {viewport: {width:1440, height:900}}},
    {name: 'tablet', use: {viewport: {width:768, height:1024}}},
    {name: 'celular', use: {viewport: {width:390, height:844}}}
  ]
});
