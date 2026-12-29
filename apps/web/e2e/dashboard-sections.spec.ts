import { expect, test, type Page } from '@playwright/test';

// Sagi, 2026-12-29: take a dashboard section off the page (e.g. Current fuel) and add it back,
// saved to the account.
const ORIGIN = { origin: 'http://localhost:5173' };

const order = (page: Page, list: string) =>
  page
    .locator(`[data-list-root="${list}"] > [data-panel-frame]`)
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.panelFrame));

test.describe('dashboard sections', () => {
  test.afterEach(async ({ page }) => {
    await page.request.put('/api/me/preferences', { headers: ORIGIN, data: { layouts: null } });
  });

  test('a removed section stays removed after reload and comes back in its place', async ({
    page,
  }) => {
    await page.goto('/');
    await expect.poll(() => order(page, 'start')).toEqual(['kpi', 'fuel', 'timeline']);
    await page.getByTestId('layout-arrange').click();
    const saved = page.waitForResponse(
      (r) => r.url().endsWith('/api/me/preferences') && r.request().method() === 'PUT',
    );
    await page.getByTestId('hide-fuel').click();
    expect((await saved).ok()).toBeTruthy();
    // While arranging it stays as a bar, so it can come back where it was.
    await expect(page.locator('[data-panel-frame=fuel]')).toHaveAttribute('data-hidden', '');
    await page.getByTestId('layout-arrange').click();
    await expect.poll(() => order(page, 'start')).toEqual(['kpi', 'timeline']);

    await page.reload();
    await expect.poll(() => order(page, 'start')).toEqual(['kpi', 'timeline']);
    await expect(page.getByTestId('fuel-panel')).toHaveCount(0);

    await page.getByTestId('layout-arrange').click();
    await page.getByTestId('show-fuel').click();
    await page.getByTestId('layout-arrange').click();
    await expect.poll(() => order(page, 'start')).toEqual(['kpi', 'fuel', 'timeline']);
  });

  test('with the whole column removed, the fleet takes the full width', async ({ page }) => {
    await page.goto('/');
    await page.getByTestId('layout-arrange').click();
    for (const id of ['kpi', 'fuel', 'timeline']) await page.getByTestId(`hide-${id}`).click();
    await page.getByTestId('layout-arrange').click();
    await expect(page.locator('[data-columns]')).toHaveCount(0);
    await expect.poll(() => order(page, 'start')).toEqual(['grid']);
  });
});
