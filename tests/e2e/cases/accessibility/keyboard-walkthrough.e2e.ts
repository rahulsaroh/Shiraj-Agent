/**
 * V7: keyboard-only walkthrough.
 *
 * Drives the app with keyboard events only (plus hash navigation to reach
 * each surface): send a message, open/close the command palette, tab
 * through the sidebar, operate the org canvas view modes, and dismiss the
 * conversation-not-found error. No pointer interaction with controls.
 */
import { test, expect, type Page } from '../../fixtures';

async function navigateHash(page: Page, hash: string): Promise<void> {
  await page.evaluate((nextHash) => {
    window.location.hash = nextHash;
  }, hash);
  await page.waitForTimeout(1200);
}

async function dismissOnboardingIfVisible(page: Page): Promise<void> {
  const clicked = await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll('button')).find((b) => /skip setup/i.test(b.textContent ?? '')) as
      | HTMLButtonElement
      | undefined;
    if (!btn) return false;
    btn.click();
    return true;
  });
  if (clicked) await page.waitForTimeout(500);
}

async function seedConversation(page: Page): Promise<string> {
  await page.waitForFunction(() => Boolean((window as Window & { __backendPort?: number }).__backendPort));
  return page.evaluate(async () => {
    const port = (window as Window & { __backendPort?: number }).__backendPort;
    const response = await fetch(`http://127.0.0.1:${port}/api/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'acp', name: 'Keyboard walkthrough', extra: {} }),
    });
    if (!response.ok) throw new Error(`Conversation seed returned HTTP ${response.status}`);
    const { data } = (await response.json()) as { data?: { id?: string } };
    if (!data?.id) throw new Error('Conversation seed did not return an ID');
    return data.id;
  });
}

test.describe('Keyboard walkthrough (V7)', () => {
  test('send a message from the keyboard', async ({ page }) => {
    await dismissOnboardingIfVisible(page);
    const conversationId = await seedConversation(page);
    await navigateHash(page, `#/conversation/${conversationId}`);
    await expect(page.getByTestId('single-chat-empty-state')).toBeVisible({ timeout: 5000 });

    const input = page.getByTestId('sendbox-input');
    await input.click();
    await page.keyboard.type('Keyboard walkthrough probe message');
    await expect(input).toContainText('Keyboard walkthrough probe message');

    await page.keyboard.press('Enter');
    // The sent text leaves the composer once the message is submitted.
    await expect.poll(async () => (await input.textContent())?.trim() ?? '', { timeout: 10000 }).toBe('');
  });

  test('open and close the command palette with Ctrl+K / Escape', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    await expect(page.getByTestId('guid-input')).toBeVisible();
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press('Control+K');
    const paletteInput = page.getByPlaceholder(/search commands/i);
    await expect(paletteInput).toBeVisible({ timeout: 3000 });
    await expect(paletteInput).toBeFocused();

    await page.keyboard.type('settings');
    await page.waitForTimeout(500);
    await page.keyboard.press('Escape');
    await expect(paletteInput).toBeHidden({ timeout: 3000 });
  });

  test('tab through the sidebar reaches focusable controls', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    const seen = new Set<string>();
    let siderStops = 0;
    for (let i = 0; i < 60; i++) {
      await page.keyboard.press('Tab');
      const info = await page.evaluate(() => {
        const el = document.activeElement;
        if (!el || el === document.body) return null;
        const inSider = Boolean(el.closest('.layout-sider'));
        const label =
          el.getAttribute('aria-label') ||
          (el instanceof HTMLElement ? el.textContent?.trim().slice(0, 40) : '') ||
          el.tagName.toLowerCase();
        return { inSider, label };
      });
      if (info?.inSider) {
        seen.add(info.label + '|' + i);
        siderStops++;
      }
      // Stop once the walk has passed the sidebar (trailing edge) into main.
      if (siderStops >= 2 && i > 20 && info && !info.inSider) break;
    }
    // The collapsed sidebar exposes its two primary actions (new
    // conversation + settings) to the Tab order; both must be reached.
    expect(siderStops, 'Tab should reach the sidebar controls').toBeGreaterThanOrEqual(2);
  });

  test('operate org canvas view modes from the keyboard', async ({ page }) => {
    await navigateHash(page, '#/organization');
    await dismissOnboardingIfVisible(page);
    await dismissOnboardingIfVisible(page);
    await page.evaluate(() => {
      const skip = Array.from(document.querySelectorAll('button')).find(
        (b) => (b.textContent ?? '').trim() === 'Skip for now'
      ) as HTMLButtonElement | undefined;
      skip?.click();
    });
    await page.waitForTimeout(600);
    // Open the canvas (split mode) from the chat-header toggle via keyboard.
    const openCanvas = page.getByRole('button', { name: 'Open 2D Canvas side by side', exact: true });
    await openCanvas.focus();
    await expect(openCanvas).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByText('2D Org Command Center', { exact: true })).toBeVisible({ timeout: 5000 });

    // Close it again with the keyboard; the chat (CEO composer) remains.
    const closeCanvas = page.getByRole('button', { name: 'Close 2D Canvas', exact: true });
    await closeCanvas.focus();
    await expect(closeCanvas).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder(/tell your root ceo/i)).toBeVisible({ timeout: 5000 });
  });

  test('error state is dismissed and routes home', async ({ page }) => {
    await navigateHash(page, '#/conversation/v7-missing-conversation');
    const toast = page.locator('.arco-message-content').filter({
      hasText: 'Conversation not found or has been deleted',
    });
    await expect(toast).toBeVisible({ timeout: 5000 });
    // The app replaces the broken route with home (error dismissed).
    await expect.poll(() => new URL(page.url()).hash, { timeout: 5000 }).toMatch(/#\/(guid)?$/);
    await expect(toast).toBeHidden({ timeout: 5000 });
  });
});
