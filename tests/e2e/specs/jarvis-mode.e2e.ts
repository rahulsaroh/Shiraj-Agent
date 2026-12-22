import { test, expect } from '../fixtures';

test.describe('Jarvis Autonomous Mode', () => {
  test('opens Jarvis HUD from Workplace, persists across Workplace & Organization, and executes commands', async ({
    page,
  }) => {
    const jarvisEntry = page.getByTestId('jarvis-mode-entry');
    await expect(jarvisEntry).toBeVisible({ timeout: 15_000 });
    await jarvisEntry.click();

    const controller = page.getByTestId('jarvis-controller');
    await expect(controller).toBeVisible({ timeout: 10_000 });
    await expect(controller).toContainText('J.A.R.V.I.S. Online');

    const input = page.getByTestId('jarvis-command-input');
    await expect(input).toBeVisible();

    // 1. Navigate to Automation and verify docked mini-HUD persists
    await input.fill('open automation');
    await input.press('Enter');
    await expect(page).toHaveURL(/#\/automation/);
    await expect(controller).toBeVisible();
    await expect(controller).toContainText('Opening automation.');

    // 2. Navigate to Workplace and verify Jarvis stays alive across Workplace
    await input.fill('open workplace');
    await input.press('Enter');
    await expect(page).toHaveURL(/#\/guid/);
    await expect(controller).toBeVisible();
    await expect(controller).toContainText('Opening workplace.');

    // 3. Re-open full Jarvis HUD and test workspace + session commands
    await input.fill('open jarvis');
    await input.press('Enter');
    await expect(page).toHaveURL(/#\/jarvis/);

    await input.fill('set workspace to C:\\Organization\\App Development\\AIonUI');
    await input.press('Enter');
    await expect(controller).toContainText('Workspace set to C:\\Organization\\App Development\\AIonUI.');

    await input.fill('list models');
    await input.press('Enter');
    await expect(controller).toContainText('list models');

    await input.fill('new session');
    await input.press('Enter');
    await expect(controller).toContainText('Started a fresh Jarvis session.');
  });
});
