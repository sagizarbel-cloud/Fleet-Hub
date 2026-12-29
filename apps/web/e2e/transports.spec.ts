import { expect, test } from '@playwright/test';
import { VIEWER_STATE } from './helpers';

// 2026-12-29: the transport log, its own tab for transports of vehicles and tools.
const VEHICLE = 'EX-102';
const CONTRACTOR = `E2E Haulers ${Date.now()}`;

test.describe('transport log', () => {
  test("adds a vehicle's transport, shows it in the log and the vehicle's history", async ({
    page,
  }) => {
    await page.goto('/transports');
    await page.getByTestId('transport-add').click();
    const form = page.getByTestId('transport-form');
    await form.getByTestId('transport-kind-vehicle').check();
    await form.getByTestId('transport-which').selectOption(VEHICLE);
    const from = await form.getByTestId('transport-from').inputValue();
    const places = await form
      .getByTestId('transport-to')
      .locator('option')
      .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    const to = places.find((v) => v && v !== '__new__' && v !== from)!;
    await form.getByTestId('transport-to').selectOption(to);
    await form.getByLabel('Transport contractor').fill(CONTRACTOR);
    await form.getByTestId('transport-cost').fill('1200');
    await form.getByTestId('transport-save').click();
    await expect(form).toBeHidden();

    await page.getByTestId('transport-search').fill(CONTRACTOR);
    const row = page.getByTestId('transport-row');
    await expect(row).toHaveCount(1);
    await expect(row).toContainText(VEHICLE);
    await expect(page.getByTestId('transport-totals')).toContainText('1,200');

    await page.goto(`/vehicles/${VEHICLE}?panel=transports`);
    await expect(page.getByTestId('record-panel')).toContainText(CONTRACTOR);

    // Delete it from the log, with Undo.
    await page.goto(`/transports?q=${encodeURIComponent(CONTRACTOR)}`);
    await page.getByTestId('transport-delete').click();
    await expect(page.getByTestId('transport-row')).toHaveCount(0);
  });

  test("adds a tool's transport from its sheet on the equipment page", async ({ page }) => {
    await page.goto('/equipment');
    await page.getByTestId('item-row').first().click();
    const box = page.getByTestId('item-transports');
    await box.getByTestId('item-transport-add').click();
    const form = box.getByTestId('transport-form');
    const from = await form.getByTestId('transport-from').inputValue();
    const places = await form
      .getByTestId('transport-to')
      .locator('option')
      .evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
    await form
      .getByTestId('transport-to')
      .selectOption(places.find((v) => v && v !== '__new__' && v !== from)!);
    await form.getByTestId('transport-save').click();
    await expect(form).toBeHidden();
    await expect(box.getByTestId('transport-edit').first()).toBeVisible();
  });

  test.describe('as a viewer', () => {
    test.use({ storageState: VIEWER_STATE });
    test('reads the log but cannot add', async ({ page }) => {
      await page.goto('/transports');
      await expect(page.getByRole('heading', { name: 'Transport log' })).toBeVisible();
      await expect(page.getByTestId('transport-add')).toHaveCount(0);
    });
  });
});
