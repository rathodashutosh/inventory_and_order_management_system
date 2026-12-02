import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../src/components/ToastProvider';
import { ProductsPage } from '../src/pages/ProductsPage';
import { StockReceiptsPage } from '../src/pages/StockReceiptsPage';

function renderWithProviders(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe('ProductsPage and StockReceiptsPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('shows inline SKU conflict error when adding a duplicate product', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/products') && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [], total: 0, page: 1, page_size: 15, total_pages: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url === '/api/products' && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              code: 'SKU_ALREADY_EXISTS',
              message: "Product with SKU 'SKU-DUP' already exists.",
              details: [{ field: 'sku', sku: 'SKU-DUP' }],
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    renderWithProviders(<ProductsPage />);

    await user.click(await screen.findByRole('button', { name: /Add Product/i }));
    await user.type(screen.getByLabelText(/^SKU$/i), 'SKU-DUP');
    await user.type(screen.getByLabelText(/Product Name/i), 'Duplicate Item');
    await user.click(screen.getByRole('button', { name: /Create Product/i }));

    expect(
      await screen.findByText(/Product with SKU 'SKU-DUP' already exists\./i)
    ).toBeInTheDocument();
  });

  it('records a stock receipt and highlights the updated quantity on hand', async () => {
    const user = userEvent.setup();

    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/products')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 5,
                  sku: 'SKU-5',
                  name: 'Bearing',
                  quantity_on_hand: 5,
                  reorder_level: 2,
                  is_low_stock: false,
                  version: 1,
                  created_at: '2026-12-02T10:00:00',
                  updated_at: '2026-12-02T10:00:00',
                },
              ],
              total: 1,
              page: 1,
              page_size: 100,
              total_pages: 1,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url.startsWith('/api/movements')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ items: [], total: 0, page: 1, page_size: 10, total_pages: 1 }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      if (url === '/api/stock/receipts' && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              product: {
                id: 5,
                sku: 'SKU-5',
                name: 'Bearing',
                quantity_on_hand: 15,
                reorder_level: 2,
                is_low_stock: false,
                version: 2,
                created_at: '2026-12-02T10:00:00',
                updated_at: '2026-12-02T10:05:00',
              },
              movement: {
                id: 11,
                product_id: 5,
                product_sku: 'SKU-5',
                product_name: 'Bearing',
                change_qty: 10,
                reason: 'receipt',
                order_id: null,
                order_customer_ref: null,
                note: 'PO-77',
                created_at: '2026-12-02T10:05:00',
              },
            }),
            { status: 201, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }
      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    renderWithProviders(<StockReceiptsPage />);

    await screen.findByRole('option', { name: /SKU-5/i });
    const select = screen.getByLabelText(/^Product$/i);
    await user.selectOptions(select, '5');
    await user.type(screen.getByLabelText(/Reference \/ Note/i), 'PO-77');
    await user.click(screen.getByRole('button', { name: /Save Stock Receipt/i }));

    expect(
      await screen.findByText(/Received \+10 units of Bearing \(SKU-5\)/i)
    ).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
  });
});
