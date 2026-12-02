import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { fetchMovements, fetchProducts } from '../api/client';
import { Pagination } from '../components/Pagination';
import { EmptyState, TableSkeleton } from '../components/Skeletons';
import { MovementReasonBadge } from '../components/StatusBadge';
import { formatDateTime, formatNumber } from '../lib/format';
import type { MovementReason } from '../types/api';

export function MovementsPage() {
  useEffect(() => {
    document.title = 'Movement History | StockFlow Ops';
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();
  const [page, setPage] = useState(1);

  const productIdParam = searchParams.get('product_id') ?? '';
  const reasonParam = (searchParams.get('reason') ?? '') as MovementReason | '';
  const dateFromParam = searchParams.get('date_from') ?? '';
  const dateToParam = searchParams.get('date_to') ?? '';

  const productsQuery = useQuery({
    queryKey: ['products', 'filter'],
    queryFn: () => fetchProducts({ page: 1, page_size: 100, sort_by: 'sku', sort_dir: 'asc' }),
  });

  const movementsQuery = useQuery({
    queryKey: [
      'movements',
      { productIdParam, reasonParam, dateFromParam, dateToParam, page },
    ],
    queryFn: () =>
      fetchMovements({
        product_id: productIdParam ? Number(productIdParam) : undefined,
        reason: reasonParam || undefined,
        date_from: dateFromParam ? `${dateFromParam}T00:00:00` : undefined,
        date_to: dateToParam ? `${dateToParam}T23:59:59` : undefined,
        page,
        page_size: 20,
      }),
  });

  const updateFilter = (key: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (value) next.set(key, value);
    else next.delete(key);
    setSearchParams(next);
    setPage(1);
  };

  const clearFilters = () => {
    setSearchParams({});
    setPage(1);
  };

  const movements = movementsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Stock Movement History
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Immutable audit trail tracing every quantity change back to its stock receipt or confirmed order.
        </p>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label htmlFor="filter-product" className="block text-xs font-medium text-slate-700">
            Product
          </label>
          <select
            id="filter-product"
            value={productIdParam}
            onChange={(e) => updateFilter('product_id', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">All products</option>
            {(productsQuery.data?.items ?? []).map((p) => (
              <option key={p.id} value={p.id}>
                {p.sku} — {p.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="filter-reason" className="block text-xs font-medium text-slate-700">
            Reason
          </label>
          <select
            id="filter-reason"
            value={reasonParam}
            onChange={(e) => updateFilter('reason', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">All reasons</option>
            <option value="receipt">Receipt</option>
            <option value="order_deduction">Order deduction</option>
            <option value="adjustment">Adjustment</option>
          </select>
        </div>

        <div>
          <label htmlFor="filter-from" className="block text-xs font-medium text-slate-700">
            From Date
          </label>
          <input
            id="filter-from"
            type="date"
            value={dateFromParam}
            onChange={(e) => updateFilter('date_from', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </div>

        <div>
          <label htmlFor="filter-to" className="block text-xs font-medium text-slate-700">
            To Date
          </label>
          <input
            id="filter-to"
            type="date"
            value={dateToParam}
            onChange={(e) => updateFilter('date_to', e.target.value)}
            className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
          />
        </div>

        <div className="flex items-end">
          <button
            type="button"
            onClick={clearFilters}
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Reset Filters
          </button>
        </div>
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {movementsQuery.isLoading ? (
          <TableSkeleton rows={8} cols={5} />
        ) : movementsQuery.isError ? (
          <div role="alert" className="p-6 text-sm text-rose-700">
            Failed to load movements:{' '}
            {movementsQuery.error instanceof Error ? movementsQuery.error.message : 'Unknown error'}
          </div>
        ) : movements.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No stock movements match"
              description="Adjust your filters or record a stock receipt to see ledger entries."
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Stock movement history</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Timestamp</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Reason</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Change</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Order / Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {movements.map((mov) => (
                    <tr key={mov.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {formatDateTime(mov.created_at)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{mov.product_name}</p>
                        <p className="font-mono text-xs text-slate-500">{mov.product_sku}</p>
                      </td>
                      <td className="px-4 py-3">
                        <MovementReasonBadge reason={mov.reason} />
                      </td>
                      <td
                        className={`px-4 py-3 text-right font-mono font-semibold ${
                          mov.change_qty > 0 ? 'text-emerald-700' : 'text-rose-700'
                        }`}
                      >
                        {mov.change_qty > 0
                          ? `+${formatNumber(mov.change_qty)}`
                          : formatNumber(mov.change_qty)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        {mov.order_id ? (
                          <Link
                            to={`/orders/${mov.order_id}`}
                            className="font-semibold text-brand-600 hover:underline"
                          >
                            Order #{mov.order_id}
                            {mov.order_customer_ref ? ` (${mov.order_customer_ref})` : ''}
                          </Link>
                        ) : (
                          <span>{mov.note || '—'}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={movementsQuery.data?.page ?? 1}
              totalPages={movementsQuery.data?.total_pages ?? 1}
              total={movementsQuery.data?.total ?? 0}
              onPageChange={setPage}
            />
          </>
        )}
      </section>
    </div>
  );
}
