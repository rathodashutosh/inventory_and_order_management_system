import { useQuery } from '@tanstack/react-query';
import { Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { fetchOrders } from '../api/client';
import { Pagination } from '../components/Pagination';
import { EmptyState, TableSkeleton } from '../components/Skeletons';
import { OrderStatusBadge } from '../components/StatusBadge';
import { formatDateTime, formatNumber } from '../lib/format';
import type { OrderStatus } from '../types/api';

const STATUS_TABS: Array<{ label: string; value: OrderStatus | 'all' }> = [
  { label: 'All', value: 'all' },
  { label: 'Draft', value: 'draft' },
  { label: 'Confirmed', value: 'confirmed' },
  { label: 'Cancelled', value: 'cancelled' },
];

export function OrdersPage() {
  useEffect(() => {
    document.title = 'Orders | StockFlow Ops';
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();
  const activeStatus = (searchParams.get('status') as OrderStatus | null) ?? 'all';
  const q = searchParams.get('q') ?? '';
  const [searchInput, setSearchInput] = useState(q);
  const [page, setPage] = useState(1);

  const ordersQuery = useQuery({
    queryKey: ['orders', { status: activeStatus, q, page }],
    queryFn: () =>
      fetchOrders({
        status: activeStatus === 'all' ? undefined : activeStatus,
        q: q || undefined,
        page,
        page_size: 15,
      }),
  });

  const selectStatus = (status: OrderStatus | 'all') => {
    const next = new URLSearchParams(searchParams);
    if (status === 'all') next.delete('status');
    else next.set('status', status);
    setSearchParams(next);
    setPage(1);
  };

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams(searchParams);
    if (searchInput.trim()) next.set('q', searchInput.trim());
    else next.delete('q');
    setSearchParams(next);
    setPage(1);
  };

  const orders = ordersQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Orders</h1>
          <p className="mt-1 text-sm text-slate-600">
            Create draft customer orders and confirm them atomically against available stock.
          </p>
        </div>
        <Link
          to="/orders/new"
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Draft Order
        </Link>
      </div>

      {/* Status tabs & search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div role="group" aria-label="Filter orders by status" className="flex flex-wrap gap-1.5">
          {STATUS_TABS.map((tab) => {
            const selected = activeStatus === tab.value;
            return (
              <button
                key={tab.value}
                type="button"
                aria-pressed={selected}
                onClick={() => selectStatus(tab.value)}
                className={`rounded-lg px-3 py-1.5 text-sm font-medium transition-colors ${
                  selected
                    ? 'bg-brand-600 text-white'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <form onSubmit={applySearch} className="flex w-full items-center gap-2 sm:w-auto sm:min-w-[280px]">
          <label htmlFor="order-search" className="visually-hidden">
            Search orders by customer reference or order ID
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="order-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Customer ref or Order #..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Search
          </button>
        </form>
      </div>

      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {ordersQuery.isLoading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : ordersQuery.isError ? (
          <div role="alert" className="p-6 text-sm text-rose-700">
            Failed to load orders:{' '}
            {ordersQuery.error instanceof Error ? ordersQuery.error.message : 'Unknown error'}
          </div>
        ) : orders.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No orders found"
              description={
                q || activeStatus !== 'all'
                  ? 'Try switching status tabs or clearing your search.'
                  : 'Create a draft order to allocate stock upon confirmation.'
              }
              action={
                <Link
                  to="/orders/new"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  New Draft Order
                </Link>
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Customer orders list</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Order</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Customer Ref</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Lines</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Total Units</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Created</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {orders.map((order) => (
                    <tr key={order.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-mono font-semibold text-slate-900">
                        #{order.id}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">
                        {order.customer_ref}
                      </td>
                      <td className="px-4 py-3">
                        <OrderStatusBadge status={order.status} />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-700">
                        {order.item_count}
                      </td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                        {formatNumber(order.total_units)}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {formatDateTime(order.created_at)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/orders/${order.id}`}
                          className="rounded-md border border-slate-200 px-3 py-1 text-xs font-semibold text-brand-700 hover:bg-brand-50"
                        >
                          {order.status === 'draft' ? 'Manage' : 'View'}
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={ordersQuery.data?.page ?? 1}
              totalPages={ordersQuery.data?.total_pages ?? 1}
              total={ordersQuery.data?.total ?? 0}
              onPageChange={setPage}
            />
          </>
        )}
      </section>
    </div>
  );
}
