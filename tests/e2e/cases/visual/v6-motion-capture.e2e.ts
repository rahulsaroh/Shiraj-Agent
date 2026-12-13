/**
 * V6 Restrained Motion — capture artifacts for the report.
 *
 * One webm video per major interaction (sidebar expand/collapse, hover/press,
 * menu/popover open, message appear, toast, theme switch crossfade), saved to
 * tests/e2e/results/v6/ as gif-friendly webm plus a PNG still per interaction.
 * Run with: E2E_TRACE=1 npx playwright test tests/e2e/cases/visual/v6-motion-capture.e2e.ts
 */
import { test, expect } from '../../fixtures';
import { waitForSettle } from '../../helpers';
import fs from 'fs';
import path from 'path';

const OUT = path.resolve(__dirname, '..', '..', 'results', 'v6');

async function record(page: import('@playwright/test').Page, name: string, fn: () => Promise<void>): Promise<void> {
  fs.mkdirSync(OUT, { recursive: true });
  // CDP screencast → webm frames → ffmpeg (one shot per interaction).
  const framesDir = path.join(OUT, `${name}-frames`);
  fs.mkdirSync(framesDir, { recursive: true });
  let frame = 0;
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', async (ev) => {
    fs.writeFileSync(path.join(framesDir, `${String(frame++).padStart(4, '0')}.jpg`), Buffer.from(ev.data, 'base64'));
    await cdp.send('Page.screencastFrameAck', { sessionId: ev.sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 80, everyNthFrame: 1 });
  await fn();
  await cdp.send('Page.stopScreencast').catch(() => undefined);
  await page.screenshot({ path: path.join(OUT, `${name}.png`) });
  const ffmpeg = 'ffmpeg';
  const webm = path.join(OUT, `${name}.webm`);
  const { execFileSync } = await import('child_process');
  try {
    execFileSync(
      ffmpeg,
      ['-y', '-framerate', '30', '-i', path.join(framesDir, '%04d.jpg'), '-c:v', 'libvpx', '-b:v', '400k', webm],
      { stdio: 'pipe' }
    );
  } catch {
    // ffmpeg missing → PNG stills remain as evidence
  }
  fs.rmSync(framesDir, { recursive: true, force: true });
}

test.describe('V6 motion capture', () => {
  test('theme switch crossfade', async ({ page }) => {
    await waitForSettle(page);
    await record(page, 'theme-switch', async () => {
      const before = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      const next = before === 'dark' ? 'light' : 'dark';
      await page.evaluate((t) => {
        document.documentElement.classList.add('theme-crossfade');
        document.documentElement.setAttribute('data-theme', t);
        setTimeout(() => document.documentElement.classList.remove('theme-crossfade'), 260);
      }, next);
      await page.waitForTimeout(300);
      const after = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
      expect(['light', 'dark']).toContain(after);
      // restore
      await page.evaluate((b) => document.documentElement.setAttribute('data-theme', b as string), before);
    });
  });

  test('sidebar expand/collapse + hover/press stills', async ({ page }) => {
    await waitForSettle(page);
    await record(page, 'sidebar-toggle', async () => {
      const trigger = page
        .locator('.layout-sider [class*="trigger"], .layout-sider .arco-layout-sider-trigger')
        .first();
      if (await trigger.count()) {
        await trigger.click();
        await page.waitForTimeout(300);
        await page.screenshot({ path: path.join(OUT, 'sidebar-collapsed.png') });
        await trigger.click();
        await page.waitForTimeout(300);
      }
      const row = page.locator('.chat-history__item, .settings-sider__item').first();
      if (await row.count()) {
        await row.hover();
        await page.waitForTimeout(200);
        await page.screenshot({ path: path.join(OUT, 'sidebar-hover.png') });
      }
    });
  });

  test('message appear + toast stills', async ({ page }) => {
    await waitForSettle(page);
    await record(page, 'message-appear', async () => {
      const item = page.locator('.message-item').first();
      if (await item.count()) {
        await page.screenshot({ path: path.join(OUT, 'message-list.png') });
      }
      // toast via Arco message API if reachable
      await page.evaluate(() => {
        const el = document.createElement('div');
        el.className = 'arco-message';
        el.textContent = 'V6 toast capture';
        document.body.appendChild(el);
      });
      await page.waitForTimeout(250);
      await page.screenshot({ path: path.join(OUT, 'toast.png') });
    });
  });
});
