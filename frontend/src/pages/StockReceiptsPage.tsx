import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, CheckCircle2, Search } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import { fetchMovements, fetchProducts, recordReceipt } from '../api/client';
import { EmptyState, TableSkeleton } from '../components/Skeletons';
import { useToast } from '../components/toastContext';
import { formatDateTime, formatNumber } from '../lib/format';
import type { StockReceiptResult } from '../types/api';

const receiptSchema = z.object({
  product_id: z.coerce.number().int().positive('Please select a product'),
  quantity: z.coerce
    .number()
    .int()
    .positive('Quantity must be a positive integer')
    .max(1_000_000),
  note: z.string().max(500).optional(),
});

type ReceiptFormValues = z.infer<typeof receiptSchema>;

export function StockReceiptsPage() {
  useEffect(() => {
    document.title = 'Stock Receipts | StockFlow Ops';
  }, []);

  const [searchParams] = useSearchParams();
  const initialProductId = Number(searchParams.get('productId')) || 0;

  const [pickerFilter, setPickerFilter] = useState('');
  const [lastReceipt, setLastReceipt] = useState<StockReceiptResult | null>(null);

  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const productsQuery = useQuery({
    queryKey: ['products', 'picker'],
    queryFn: () => fetchProducts({ page: 1, page_size: 100, sort_by: 'name', sort_dir: 'asc' }),
  });

  const receiptsQuery = useQuery({
    queryKey: ['movements', { reason: 'receipt', page: 1 }],
    queryFn: () => fetchMovements({ reason: 'receipt', page: 1, page_size: 10 }),
  });

  const form = useForm<ReceiptFormValues>({
    resolver: zodResolver(receiptSchema),
    defaultValues: {
      product_id: initialProductId,
      quantity: 10,
      note: '',
    },
  });

  const selectedProductId = form.watch('product_id');

  const filteredProducts = useMemo(() => {
    const all = productsQuery.data?.items ?? [];
    const term = pickerFilter.trim().toLowerCase();
    if (!term) return all;
    return all.filter(
      (p) =>
        p.sku.toLowerCase().includes(term) ||
        p.name.toLowerCase().includes(term) ||
        p.id === Number(selectedProductId)
    );
  }, [productsQuery.data, pickerFilter, selectedProductId]);

  const selectedProduct = useMemo(
    () => (productsQuery.data?.items ?? []).find((p) => p.id === Number(selectedProductId)),
    [productsQuery.data, selectedProductId]
  );

  const mutation = useMutation({
    mutationFn: (vals: ReceiptFormValues) =>
      recordReceipt({
        product_id: vals.product_id,
        quantity: vals.quantity,
        note: vals.note?.trim() ? vals.note.trim() : null,
      }),
    onSuccess: (result) => {
      setLastReceipt(result);
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      void queryClient.invalidateQueries({ queryKey: ['movements'] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      showToast({
        kind: 'success',
        title: 'Stock receipt recorded',
        description: `${result.product.sku} now has ${result.product.quantity_on_hand} units on hand.`,
      });
      form.reset({
        product_id: result.product.id,
        quantity: 1,
        note: '',
      });
    },
    onError: (err) => {
      showToast({
        kind: 'error',
        title: 'Unable to record receipt',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Stock Receipts
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Record incoming inventory deliveries. Every receipt updates quantity on hand and appends an audit movement.
        </p>
      </div>

      {lastReceipt && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300 bg-emerald-50 p-4 text-emerald-950 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <CheckCircle2 className="h-5 w-5 shrink-0 text-emerald-600" aria-hidden="true" />
            <div>
              <p className="text-sm font-semibold">
                Received +{lastReceipt.movement.change_qty} units of {lastReceipt.product.name} ({lastReceipt.product.sku})
              </p>
              <p className="text-xs text-emerald-800">
                New quantity on hand:{' '}
                <strong className="font-mono text-sm">
                  {formatNumber(lastReceipt.product.quantity_on_hand)}
                </strong>
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
        <section className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm lg:col-span-2">
          <h2 className="text-base font-semibold text-slate-900">Record Incoming Goods</h2>

          <form
            onSubmit={form.handleSubmit((values) => mutation.mutate(values))}
            className="mt-4 space-y-4"
          >
            <div>
              <label htmlFor="picker-filter" className="block text-sm font-medium text-slate-800">
                Filter Product List
              </label>
              <div className="relative mt-1.5">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  id="picker-filter"
                  type="search"
                  value={pickerFilter}
                  onChange={(e) => setPickerFilter(e.target.value)}
                  placeholder="Type SKU or product name..."
                  className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900"
                />
              </div>
            </div>

            <div>
              <label htmlFor="receipt-product" className="block text-sm font-medium text-slate-800">
                Product
              </label>
              <select
                id="receipt-product"
                {...form.register('product_id')}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
              >
                <option value={0}>Select a product...</option>
                {filteredProducts.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} ({p.quantity_on_hand} on hand)
                  </option>
                ))}
              </select>
              {form.formState.errors.product_id && (
                <p role="alert" className="mt-1 text-xs text-rose-700">
                  {form.formState.errors.product_id.message}
                </p>
              )}
              {selectedProduct && (
                <p className="mt-1.5 text-xs text-slate-600">
                  Current stock on hand:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatNumber(selectedProduct.quantity_on_hand)}
                  </strong>
                </p>
              )}
            </div>

            <div>
              <label htmlFor="receipt-quantity" className="block text-sm font-medium text-slate-800">
                Quantity Received
              </label>
              <input
                id="receipt-quantity"
                type="number"
                min={1}
                {...form.register('quantity')}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
              {form.formState.errors.quantity && (
                <p role="alert" className="mt-1 text-xs text-rose-700">
                  {form.formState.errors.quantity.message}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="receipt-note" className="block text-sm font-medium text-slate-800">
                Reference / Note
              </label>
              <p id="receipt-note-hint" className="mt-0.5 text-xs text-slate-500">
                Optional PO number, supplier name, or delivery reference.
              </p>
              <input
                id="receipt-note"
                type="text"
                aria-describedby="receipt-note-hint"
                placeholder="e.g. PO-2026-0412"
                {...form.register('note')}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
              {form.formState.errors.note && (
                <p role="alert" className="mt-1 text-xs text-rose-700">
                  {form.formState.errors.note.message}
                </p>
              )}
            </div>

            <button
              type="submit"
              disabled={mutation.isPending}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
              {mutation.isPending ? 'Recording Receipt...' : 'Save Stock Receipt'}
            </button>
          </form>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white shadow-sm lg:col-span-3">
          <div className="border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Receipts</h2>
          </div>
          {receiptsQuery.isLoading ? (
            <TableSkeleton rows={5} cols={4} />
          ) : (receiptsQuery.data?.items.length ?? 0) === 0 ? (
            <div className="p-6">
              <EmptyState
                title="No receipts yet"
                description="Use the form on the left to log your first incoming stock delivery."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Recent stock receipts</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Date</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Qty</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {receiptsQuery.data?.items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {formatDateTime(item.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{item.product_name}</p>
                        <p className="font-mono text-xs text-slate-500">{item.product_sku}</p>
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-700">
                        +{formatNumber(item.change_qty)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">{item.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
