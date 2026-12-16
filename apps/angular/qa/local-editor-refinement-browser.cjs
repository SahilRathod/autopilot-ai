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
    const filename = page.getByRole('textbox', { name: 'Filename' });
    await filename.fill('bad-name.txt');
    await page.getByRole('button', { name: 'Import a file' }).click();
    await page.locator('#editor-filename-error').waitFor({timeout:2000});
    assert.equal(await filename.getAttribute('aria-invalid'), 'true');
    await filename.fill('missing-fixture.webm');
    await page.getByRole('button', { name: 'Import a file' }).click();
    await page.locator('#editor-filename-error').waitFor({timeout:3000});
    assert.equal(await filename.getAttribute('aria-invalid'), 'true');
    await filename.fill('timeline-fixture.webm');
    await page.getByRole('button', { name: 'Import a file' }).click();
    const slider = page.getByRole('slider', { name: 'Timeline playhead' });
    await slider.waitFor();
    await slider.focus();
    await slider.press('ArrowRight');
    assert.notEqual(await slider.inputValue(), '0');
    const render = page.getByRole('button', { name: 'Render local MP4' });
    assert(await render.isDisabled(), 'Rights declaration is required before export');
    const start = page.getByRole('spinbutton', { name: 'In point (s)' });
    const end = page.getByRole('spinbutton', { name: 'Out point (s)' });
    await end.fill('0.02');
    await page.locator('#editor-range-error').waitFor({timeout:2000});
    assert.equal(await end.getAttribute('aria-invalid'), 'true');
    assert(await render.isDisabled(), 'An invalid range cannot be exported');
    await start.fill('1.2');
    await end.fill('1.8');
    await page.locator('#editor-range-error').waitFor({state:'hidden',timeout:2000});
    await page.getByRole('checkbox', { name: /I own or have permission/ }).check();
    await page.waitForFunction(() => {
      const render = document.querySelector('.render-button');
      return render && !render.disabled;
    });
    for (const width of [900, 390]) {
      await page.setViewportSize({ width, height: 844 });
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'Studio overflows at ' + width);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: Studio inline errors, correction, export gating, keyboard scrub and responsive widths');
  } finally {
    await browser.close();
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
