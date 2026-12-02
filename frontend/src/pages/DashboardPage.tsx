import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownToLine,
  Boxes,
  ClipboardList,
  Package,
  Plus,
} from 'lucide-react';
import { useEffect } from 'react';
import { Link } from 'react-router-dom';

import { fetchDashboard } from '../api/client';
import { EmptyState, TableSkeleton } from '../components/Skeletons';
import { MovementReasonBadge, StockHealthBadge } from '../components/StatusBadge';
import { formatDateTime, formatNumber } from '../lib/format';

export function DashboardPage() {
  useEffect(() => {
    document.title = 'Dashboard | StockFlow Ops';
  }, []);

  const { data, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['dashboard'],
    queryFn: fetchDashboard,
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Operations Dashboard
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Real-time overview of inventory health, pending draft orders, and recent stock ledger activity.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Link
            to="/receipts"
            className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowDownToLine className="h-4 w-4" aria-hidden="true" />
            Receive Stock
          </Link>
          <Link
            to="/orders/new"
            className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Order
          </Link>
        </div>
      </div>

      {isError && (
        <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-900">
          <p className="font-semibold">Unable to load dashboard</p>
          <p className="mt-1">{error instanceof Error ? error.message : 'Unexpected error'}</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="mt-2 rounded-md bg-rose-700 px-3 py-1 text-xs font-semibold text-white hover:bg-rose-800"
          >
            Retry
          </button>
        </div>
      )}

      {/* Summary KPI cards */}
      <section aria-label="Key metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-600">Total Products</span>
            <Boxes className="h-5 w-5 text-brand-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : formatNumber(data?.total_products ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-600">Units on Hand</span>
            <Package className="h-5 w-5 text-emerald-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : formatNumber(data?.total_units_on_hand ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-600">Low-Stock SKUs</span>
            <AlertTriangle className="h-5 w-5 text-amber-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : formatNumber(data?.low_stock_count ?? 0)}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-600">Draft Orders</span>
            <ClipboardList className="h-5 w-5 text-amber-600" aria-hidden="true" />
          </div>
          <p className="mt-2 text-3xl font-bold text-slate-900">
            {isLoading ? '—' : formatNumber(data?.draft_orders_count ?? 0)}
          </p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Low Stock Widget */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Low-Stock Items</h2>
            <Link to="/products?low_stock=true" className="text-xs font-semibold text-brand-600 hover:underline">
              View all
            </Link>
          </div>
          {isLoading ? (
            <TableSkeleton rows={4} cols={4} />
          ) : !data || data.low_stock_items.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="All stock levels healthy"
                description="No products are currently at or below their reorder level."
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Products at or below reorder threshold</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                    <th scope="col" className="px-4 py-3 font-semibold">On Hand</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Status</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.low_stock_items.map((item) => (
                    <tr key={item.id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <p className="font-medium text-slate-900">{item.name}</p>
                        <p className="font-mono text-xs text-slate-500">{item.sku}</p>
                      </td>
                      <td className="px-4 py-3 text-slate-700">
                        <span className="font-semibold text-slate-900">{item.quantity_on_hand}</span>
                        <span className="text-xs text-slate-500"> / min {item.reorder_level}</span>
                      </td>
                      <td className="px-4 py-3">
                        <StockHealthBadge
                          quantity={item.quantity_on_hand}
                          reorderLevel={item.reorder_level}
                        />
                      </td>
                      <td className="px-4 py-3 text-right">
                        <Link
                          to={`/receipts?productId=${item.id}`}
                          className="text-xs font-semibold text-brand-600 hover:underline"
                        >
                          Receive
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Recent Movements Widget */}
        <section className="rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Recent Stock Movements</h2>
            <Link to="/movements" className="text-xs font-semibold text-brand-600 hover:underline">
              Full audit log
            </Link>
          </div>
          {isLoading ? (
            <TableSkeleton rows={4} cols={4} />
          ) : !data || data.recent_movements.length === 0 ? (
            <div className="p-5">
              <EmptyState
                title="No movements recorded yet"
                description="Receive stock or confirm an order to generate immutable ledger movements."
                action={
                  <Link
                    to="/receipts"
                    className="inline-flex items-center rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
                  >
                    Record first receipt
                  </Link>
                }
              />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Most recent inventory ledger movements</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Reason</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Delta</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Reference</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.recent_movements.map((mov) => (
                    <tr key={mov.id} className="hover:bg-slate-50">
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
                        {mov.change_qty > 0 ? `+${mov.change_qty}` : mov.change_qty}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-600">
                        {mov.order_id ? (
                          <Link to={`/orders/${mov.order_id}`} className="font-medium text-brand-600 hover:underline">
                            Order #{mov.order_id}
                          </Link>
                        ) : (
                          <span>{mov.note || formatDateTime(mov.created_at)}</span>
                        )}
                      </td>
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
