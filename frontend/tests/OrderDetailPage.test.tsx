import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { ToastProvider } from '../src/components/ToastProvider';
import { OrderDetailPage } from '../src/pages/OrderDetailPage';

function renderOrderPage(initialEntry: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <MemoryRouter initialEntries={[initialEntry]}>
          <Routes>
            <Route path="/orders/new" element={<OrderDetailPage />} />
            <Route path="/orders/:id" element={<OrderDetailPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}

describe('OrderDetailPage', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('displays shortage details on 409 INSUFFICIENT_STOCK and disables confirm button while pending', async () => {
    const user = userEvent.setup();

    let resolveConfirm: ((value: Response) => void) | undefined;
    const confirmPromise = new Promise<Response>((resolve) => {
      resolveConfirm = resolve;
    });

    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.startsWith('/api/products')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              items: [
                {
                  id: 1,
                  sku: 'SKU-ROTOR',
                  name: 'Servo Rotor',
                  quantity_on_hand: 3,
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

      if (url === '/api/orders/42' && (!init?.method || init.method === 'GET')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              id: 42,
              customer_ref: 'ACME-99',
              status: 'draft',
              version: 0,
              created_at: '2026-12-02T10:00:00',
              confirmed_at: null,
              updated_at: '2026-12-02T10:00:00',
              items: [
                {
                  id: 10,
                  product_id: 1,
                  product_sku: 'SKU-ROTOR',
                  product_name: 'Servo Rotor',
                  quantity: 7,
                  available_quantity: 3,
                  shortage: 4,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          )
        );
      }

      if (url === '/api/orders/42/confirm' && init?.method === 'POST') {
        return confirmPromise;
      }

      return Promise.reject(new Error(`Unexpected fetch: ${url}`));
    });

    renderOrderPage('/orders/42');

    expect(await screen.findByText('Order #42')).toBeInTheDocument();
    expect(screen.getByText(/Exceeds available by 4/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Confirm Order/i }));
    const confirmAction = screen.getByRole('button', { name: /Confirm & Deduct Stock/i });
    await user.click(confirmAction);

    await waitFor(() => {
      expect(confirmAction).toBeDisabled();
    });

    resolveConfirm!(
      new Response(
        JSON.stringify({
          code: 'INSUFFICIENT_STOCK',
          message: 'One or more order lines exceed available stock.',
          details: [
            {
              product_id: 1,
              sku: 'SKU-ROTOR',
              name: 'Servo Rotor',
              requested: 7,
              available: 3,
              shortage: 4,
            },
          ],
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } }
      )
    );

    expect(await screen.findByText(/Confirmation blocked: insufficient stock/i)).toBeInTheDocument();
    expect(screen.getByText(/Requested 7 vs 3 available/i)).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalled();
  });
});
