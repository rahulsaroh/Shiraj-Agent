/**
 * V7 item 6: RTL + long-text sanity.
 *
 * The renderer only eager-loads en-US; other bundles are injected here via
 * the test-only `window.__i18n` seam (services/i18n/index.ts), then
 * `changeLanguage` drives the real direction/Arco-locale plumbing.
 * Screenshots of settings + home are attached for clipping review;
 * assertions check `dir`/`lang` and that key controls stay on-screen.
 *
 * NOTE: the app instance is shared across the suite — always restore
 * en-US in afterEach.
 */
import { test, expect, type Page } from '../../fixtures';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const LOCALES_DIR = join(process.cwd(), 'packages/desktop/src/renderer/services/i18n/locales');

function loadBundle(language: string): Record<string, unknown> {
  const dir = join(LOCALES_DIR, language);
  const bundle: Record<string, unknown> = {};
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const moduleName = file.replace(/\.json$/, '');
    const content = JSON.parse(readFileSync(join(dir, file), 'utf8')) as Record<string, unknown>;
    bundle[moduleName] = { ...(bundle[moduleName] as Record<string, unknown> | undefined), ...content };
  }
  return bundle;
}

async function switchLanguage(page: Page, language: string): Promise<void> {
  const bundle = language === 'en-US' ? null : loadBundle(language);
  await page.evaluate(
    async ({ language: lng, bundle: b }) => {
      const w = window as unknown as {
        __i18n?: {
          addResourceBundle: (lng: string, ns: string, res: unknown, deep?: boolean, overwrite?: boolean) => void;
          changeLanguage: (lng: string) => Promise<unknown>;
        };
      };
      if (!w.__i18n) throw new Error('window.__i18n missing — test seam not active');
      if (b) w.__i18n.addResourceBundle(lng, 'translation', b, true, true);
      await w.__i18n.changeLanguage(lng);
    },
    { language, bundle }
  );
  await page.waitForTimeout(800);
}

async function navigateHash(page: Page, hash: string): Promise<void> {
  await page.evaluate((nextHash) => {
    window.location.hash = nextHash;
  }, hash);
  await expect.poll(() => new URL(page.url()).hash).toBe(hash);
  await page.waitForTimeout(1000);
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    const doc = document.documentElement;
    return { scrollWidth: doc.scrollWidth, clientWidth: doc.clientWidth };
  });
  expect(
    overflow.scrollWidth,
    `no horizontal page overflow (${overflow.scrollWidth}px vs ${overflow.clientWidth}px)`
  ).toBeLessThanOrEqual(overflow.clientWidth + 2);
}

test.describe('Locale sanity (V7)', () => {
  test.afterEach(async ({ page }) => {
    await switchLanguage(page, 'en-US').catch(() => undefined);
  });

  test('fa-IR applies RTL document direction', async ({ page }, testInfo) => {
    await switchLanguage(page, 'fa-IR');
    await navigateHash(page, '#/settings/appearance');
    const attrs = await page.evaluate(() => ({
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
    }));
    expect(attrs.dir).toBe('rtl');
    expect(attrs.lang).toBe('fa-IR');
    await expectNoHorizontalOverflow(page);
    await testInfo.attach('fa-ir-settings.png', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });

  test('de-DE long strings do not clip or overflow', async ({ page }, testInfo) => {
    await switchLanguage(page, 'de-DE');
    await navigateHash(page, '#/settings/appearance');
    const attrs = await page.evaluate(() => ({
      dir: document.documentElement.dir,
      lang: document.documentElement.lang,
    }));
    expect(attrs.dir).toBe('ltr');
    expect(attrs.lang).toBe('de-DE');
    await expectNoHorizontalOverflow(page);
    await testInfo.attach('de-de-settings.png', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    await navigateHash(page, '#/guid');
    await expectNoHorizontalOverflow(page);
    await testInfo.attach('de-de-home.png', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });
});
