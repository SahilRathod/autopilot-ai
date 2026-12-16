const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const fs = require('node:fs');
const path = require('node:path');
const files = path.resolve(process.argv[2] || 'dist/cloud-preview');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE });
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 860 } });
    await page.route('**/*', route => {
      const url = new URL(route.request().url());
      if (url.hostname !== 'fixture.test') return route.abort();
      assert.ok(!url.pathname.startsWith('/api/'), 'demo must not call the live API');
      const file = path.join(files, path.extname(url.pathname) ? path.basename(url.pathname) : 'index.html');
      return route.fulfill({ path: file });
    });
    await page.goto('https://fixture.test/#/studio');
    const title = page.getByRole('textbox', { name: 'Draft title' });
    const save = page.getByRole('button', { name: 'Save draft only' });
    await save.click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-describedby') === 'cloud-title-error');
    assert.equal(await title.getAttribute('aria-invalid'), 'true');
    await title.fill('Browser fixture');
    await page.getByRole('button', { name: 'Save to schedule' }).click();
    await page.waitForFunction(() => document.activeElement?.getAttribute('aria-describedby') === 'cloud-footage-basis-error');
    assert.equal(await page.locator('#cloud-schedule-error').textContent(), 'Enter a valid scheduled date and time.');
    await page.getByRole('combobox', { name: 'Footage rights' }).selectOption('owned');
    await save.click();
    await page.getByText('Draft saved in this browser.', { exact: false }).waitFor();
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('autopilot-cloud-drafts-v1')));
    assert.equal(saved[0].title, 'Browser fixture');
    assert.equal(saved[0].planned, null);
    console.log('PASS cloud validation: inline descriptions, error focus, and local draft persistence.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
