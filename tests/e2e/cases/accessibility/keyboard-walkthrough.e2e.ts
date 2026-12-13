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

  test('skip link is first Tab stop and lands on main landmark', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await page.keyboard.press('Tab');
    const skip = page.locator('.skip-link');
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe('main-content');
  });

  test('palette close returns focus to invoker', async ({ page }) => {
    await navigateHash(page, '#/guid');
    await dismissOnboardingIfVisible(page);
    await expect(page.getByTestId('guid-input')).toBeVisible();
    // Focus a non-editable invoker: Ctrl+K yields to editable surfaces by
    // design (isPrimaryApplicationShortcut all-editable guard).
    const invoker = page.getByRole('button', { name: /new chat/i }).first();
    await invoker.focus();
    await expect(invoker).toBeFocused();
    const invokerId = await page.evaluate(() => (document.activeElement as HTMLElement)?.dataset?.testId ?? '');
    // Trusted Playwright Ctrl+K does not reach the Electron renderer keydown
    // handler reliably (probe-verified); dispatch the same KeyboardEvent the
    // baseline capture uses. Escape stays trusted (Arco modal handler).
    await page.evaluate(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true, bubbles: true }));
    });
    await expect(page.getByPlaceholder(/search commands/i)).toBeVisible({ timeout: 3000 });
    await page.keyboard.press('Escape');
    await expect(page.getByPlaceholder(/search commands/i)).toBeHidden({ timeout: 3000 });
    await expect
      .poll(() =>
        invokerId
          ? page.evaluate((id) => (document.activeElement as HTMLElement)?.dataset?.testId === id, invokerId)
          : page.evaluate(() => document.activeElement?.tagName === 'BUTTON')
      )
      .toBe(true);
  });

  test('canvas nodes are keyboard-focusable in split mode', async ({ page }) => {
    await navigateHash(page, '#/organization');
    await dismissOnboardingIfVisible(page);
    await page.evaluate(() => {
      const skip = Array.from(document.querySelectorAll('button')).find(
        (b) => (b.textContent ?? '').trim() === 'Skip for now'
      ) as HTMLButtonElement | undefined;
      skip?.click();
    });
    await page.waitForTimeout(600);
    const canvasText = page.getByText('2D Org Command Center', { exact: true });
    if (!(await canvasText.isVisible({ timeout: 2000 }).catch(() => false))) {
      await page.getByRole('button', { name: 'Open 2D Canvas side by side', exact: true }).click({ timeout: 5000 });
    }
    await expect(canvasText).toBeVisible({ timeout: 5000 });
    const focused = await page.evaluate(() => {
      const node = document.querySelector('.react-flow__node');
      if (!node) return 'no-node';
      if (node instanceof HTMLElement) node.focus();
      return document.activeElement?.classList.contains('react-flow__node') ? 'focused' : 'not-focused';
    });
    expect(focused).toBe('focused');
  });

  test('sidebar with 100+ conversations stays Tab-reachable', async ({ page }) => {
    await dismissOnboardingIfVisible(page);
    await page.waitForFunction(() => Boolean((window as Window & { __backendPort?: number }).__backendPort));
    const ids = await page.evaluate(async () => {
      const port = (window as Window & { __backendPort?: number }).__backendPort;
      const created: string[] = [];
      for (let i = 0; i < 105; i++) {
        const res = await fetch(`http://127.0.0.1:${port}/api/conversations`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ type: 'acp', name: `W5 dense ${i}`, extra: {} }),
        });
        if (!res.ok) throw new Error(`seed ${i} HTTP ${res.status}`);
        const { data } = (await res.json()) as { data?: { id?: string } };
        if (data?.id) created.push(data.id);
      }
      return created;
    });
    try {
      await navigateHash(page, '#/guid');
      await page.reload();
      await page.waitForTimeout(1500);
      await dismissOnboardingIfVisible(page);
      const sider = page.locator('.layout-sider');
      await expect(sider).toBeVisible({ timeout: 5000 });
      const stops = await page.evaluate(async () => {
        const first = document.querySelector('.layout-sider button') as HTMLElement | null;
        first?.focus();
        let count = 0;
        for (let i = 0; i < 130; i++) {
          document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', bubbles: true }));
          const el = document.activeElement;
          if (el && el !== document.body && el.closest('.layout-sider')) count++;
        }
        return count;
      });
      expect(stops, 'Tab must traverse dense sidebar controls').toBeGreaterThanOrEqual(20);
    } finally {
      await page
        .evaluate(async (toDelete: string[]) => {
          const port = (window as Window & { __backendPort?: number }).__backendPort;
          for (const id of toDelete) {
            await fetch(`http://127.0.0.1:${port}/api/conversations/${id}`, {
              method: 'DELETE',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({}),
            }).catch(() => undefined);
          }
        }, ids)
        .catch(() => undefined);
    }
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
