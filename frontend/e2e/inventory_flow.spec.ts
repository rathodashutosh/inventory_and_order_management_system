import { expect, test } from '@playwright/test';

test('end-to-end inventory receipt, order confirmation, oversell protection, and movement history', async ({
  page,
}) => {
  const uniqueSuffix = Date.now().toString().slice(-6);
  const sku = `E2E-${uniqueSuffix}`;
  const productName = `E2E Valve ${uniqueSuffix}`;

  // 1. Add product from Catalogue
  await page.goto('/products');
  await page.getByRole('button', { name: /Add Product/i }).click();
  await page.getByLabel(/^SKU$/i).fill(sku);
  await page.getByLabel(/Product Name/i).fill(productName);
  await page.getByLabel(/Reorder Level/i).fill('2');
  await page.getByRole('button', { name: /Create Product/i }).click();
  await expect(page.getByText(sku)).toBeVisible();

  // 2. Receive 10 units of stock
  await page.goto('/receipts');
  await page.getByLabel(/Filter Product List/i).fill(sku);
  const select = page.getByLabel(/^Product$/i);
  await select.selectOption({ label: `${sku} — ${productName} (0 on hand)` });
  await page.getByLabel(/Quantity Received/i).fill('10');
  await page.getByLabel(/Reference \/ Note/i).fill(`PO-${uniqueSuffix}`);
  await page.getByRole('button', { name: /Save Stock Receipt/i }).click();
  await expect(page.getByText(new RegExp(`Received \\+10 units of ${productName}`))).toBeVisible();

  // 3. Create & confirm first draft order for 7 units
  await page.goto('/orders/new');
  await page.getByLabel(/Customer Reference/i).fill(`CUST-1-${uniqueSuffix}`);
  await page.getByLabel(/Product for line 1/i).selectOption({ label: `${sku} — ${productName}` });
  await page.getByLabel(/Quantity for line 1/i).fill('7');
  await page.getByRole('button', { name: /Create Draft Order/i }).click();

  await expect(page.getByRole('button', { name: /Confirm Order/i })).toBeVisible();
  await page.getByRole('button', { name: /Confirm Order/i }).click();
  await page.getByRole('button', { name: /Confirm & Deduct Stock/i }).click();
  await expect(page.getByText('Confirmed', { exact: true })).toBeVisible();

  // 4. Create second draft order for 7 units and verify shortage block (3 available)
  await page.goto('/orders/new');
  await page.getByLabel(/Customer Reference/i).fill(`CUST-2-${uniqueSuffix}`);
  await page.getByLabel(/Product for line 1/i).selectOption({ label: `${sku} — ${productName}` });
  await page.getByLabel(/Quantity for line 1/i).fill('7');
  await page.getByRole('button', { name: /Create Draft Order/i }).click();
  await expect(page.getByText(/Exceeds available by 4/i)).toBeVisible();
  await page.getByRole('button', { name: /Confirm Order/i }).click();
  await page.getByRole('button', { name: /Confirm & Deduct Stock/i }).click();
  await expect(page.getByText(/Confirmation blocked: insufficient stock/i)).toBeVisible();

  // 5. Verify Movement History shows both receipt (+10) and deduction (-7)
  await page.goto('/movements');
  await expect(page.getByText(sku).first()).toBeVisible();
  await expect(page.getByText('+10').first()).toBeVisible();
  await expect(page.getByText('-7').first()).toBeVisible();
});
