// Run against an isolated Angular loopback API seeded with timeline-fixture.webm and two channel profiles.
const assert = require('node:assert/strict');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

(async () => {
  const url = process.env.STUDIO_QA_URL;
  assert(url, 'Set STUDIO_QA_URL to your isolated Angular /studio page.');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url);
    await page.getByRole('heading', { name: 'Editing timeline' }).waitFor();
    await page.getByRole('textbox', { name: 'Filename' }).fill('timeline-fixture.webm');
    await page.getByRole('button', { name: 'Import a file' }).click();
    const slider = page.getByRole('slider', { name: 'Timeline playhead' });
    await slider.waitFor();
    await slider.focus();
    await slider.press('ArrowRight');
    assert.notEqual(await slider.inputValue(), '0');
    const render = page.getByRole('button', { name: 'Render local MP4' });
    assert(await render.isDisabled(), 'Rights declaration is required before export');
    await page.getByRole('spinbutton', { name: 'In point (s)' }).fill('1.2');
    await page.getByRole('spinbutton', { name: 'Out point (s)' }).fill('1.8');
    await page.getByRole('checkbox', { name: /I own or have permission/ }).check();
    await page.getByRole('combobox', { name: 'MP4 format' }).selectOption('long');
    await page.getByRole('button', { name: 'Play selection' }).click();
    await page.waitForFunction(() => {
      const video = document.querySelector('video[aria-label="Source footage preview"]');
      return video && video.paused && Math.abs(video.currentTime - 1.8) < 0.08;
    });
    await render.click();
    const reopen = page.getByRole('button', { name: 'Reopen MP4' }).first();
    await reopen.waitFor({ timeout: 60000 });
    await page.reload();
    await reopen.waitFor();
    await reopen.click();
    const preview = page.locator('video[aria-label="Saved MP4 preview"]');
    await preview.waitFor();
    const previewPath = await preview.getAttribute('src');
    assert.match(previewPath, /\/exports\/\d+\/preview$/);
    const file = await page.request.get(new URL(previewPath, url).href, { headers: {Range:'bytes=0-15'} });
    assert.equal(file.status(), 206);
    assert.equal(file.headers()['content-type'], 'video/mp4');
    await page.getByRole('button', { name: 'YouTube references' }).click();
    await page.getByRole('heading', { name: 'Find video references' }).waitFor();
    await page.getByRole('button', { name: 'Local editor' }).click();

    await page.setViewportSize({ width: 390, height: 844 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Studio overflows on mobile');
    await page.getByRole('button', { name: /Change workspace and channel/ }).click();
    const context = page.getByRole('dialog', { name: /Change workspace and channel/ });
    await context.getByRole('combobox', { name: 'Channel profile' }).selectOption({ index: 1 });
    await context.getByRole('button', { name: 'Done' }).click();
    await page.getByText('No exports to show.').waitFor();
    assert.equal(await preview.count(), 0, 'Prior channel’s file must not appear after switching');
    await page.goto(url + '?tab=research');
    await page.getByRole('heading', { name: 'Find video references' }).waitFor({ timeout: 6000 });
    await page.goto(url + '?tab=edit');
    await page.getByRole('heading', { name: 'Editing timeline' }).waitFor({ timeout: 6000 });
    assert.deepEqual(errors, []);
    console.log('PASS: timeline browser import, keyboard scrub, rights gate, range render, reload, MP4 reopen, mobile width and profile isolation');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
