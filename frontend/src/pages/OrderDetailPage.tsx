import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Plus,
  Save,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';

import {
  ApiError,
  cancelOrder,
  confirmOrder,
  createOrder,
  fetchOrder,
  fetchProducts,
  replaceOrderItems,
} from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { TableSkeleton } from '../components/Skeletons';
import { OrderStatusBadge } from '../components/StatusBadge';
import { useToast } from '../components/toastContext';
import { formatDateTime, formatNumber } from '../lib/format';
import type { ErrorDetail, Product } from '../types/api';

interface DraftLine {
  key: string;
  product_id: number;
  quantity: number;
}

function makeLineKey(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function OrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const isNew = !id || id === 'new';
  const orderId = isNew ? null : Number(id);

  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const [customerRef, setCustomerRef] = useState('');
  const [lines, setLines] = useState<DraftLine[]>([
    { key: makeLineKey(), product_id: 0, quantity: 1 },
  ]);
  const [isDirty, setIsDirty] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [shortageAlerts, setShortageAlerts] = useState<ErrorDetail[]>([]);
  const [confirmModalOpen, setConfirmModalOpen] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);
  const idempotencyKeyRef = useRef<string>(
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`
  );

  useEffect(() => {
    document.title = isNew
      ? 'New Draft Order | StockFlow Ops'
      : `Order #${id} | StockFlow Ops`;
  }, [isNew, id]);

  const productsQuery = useQuery({
    queryKey: ['products', 'order-builder'],
    queryFn: () => fetchProducts({ page: 1, page_size: 100, sort_by: 'name', sort_dir: 'asc' }),
  });

  const orderQuery = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => fetchOrder(orderId!),
    enabled: !isNew && orderId !== null && Number.isFinite(orderId),
  });

  useEffect(() => {
    if (orderQuery.data && !isDirty) {
      setCustomerRef(orderQuery.data.customer_ref);
      setLines(
        orderQuery.data.items.map((item) => ({
          key: `item-${item.product_id}`,
          product_id: item.product_id,
          quantity: item.quantity,
        }))
      );
    }
  }, [orderQuery.data, isDirty]);

  const productsById = useMemo(() => {
    const map = new Map<number, Product>();
    for (const p of productsQuery.data?.items ?? []) {
      map.set(p.id, p);
    }
    return map;
  }, [productsQuery.data]);

  const shortageByProductId = useMemo(() => {
    const map = new Map<number, ErrorDetail>();
    for (const detail of shortageAlerts) {
      if (detail.product_id) {
        map.set(detail.product_id, detail);
      }
    }
    return map;
  }, [shortageAlerts]);

  const refreshAllRelatedQueries = () => {
    void queryClient.invalidateQueries({ queryKey: ['orders'] });
    if (orderId) {
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
    }
    void queryClient.invalidateQueries({ queryKey: ['products'] });
    void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
    void queryClient.invalidateQueries({ queryKey: ['movements'] });
  };

  const createMutation = useMutation({
    mutationFn: (payload: {
      customer_ref: string;
      items: Array<{ product_id: number; quantity: number }>;
    }) => createOrder(payload, idempotencyKeyRef.current),
    onSuccess: (created) => {
      setIsDirty(false);
      setFormError(null);
      refreshAllRelatedQueries();
      showToast({
        kind: 'success',
        title: `Draft Order #${created.id} created`,
        description: `Ready to review and confirm for ${created.customer_ref}.`,
      });
      navigate(`/orders/${created.id}`, { replace: true });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to create order');
    },
  });

  const saveItemsMutation = useMutation({
    mutationFn: (items: Array<{ product_id: number; quantity: number }>) =>
      replaceOrderItems(orderId!, items),
    onSuccess: () => {
      setIsDirty(false);
      setShortageAlerts([]);
      setFormError(null);
      refreshAllRelatedQueries();
      showToast({
        kind: 'success',
        title: 'Draft items updated',
        description: 'Order lines saved.',
      });
    },
    onError: (err) => {
      setFormError(err instanceof Error ? err.message : 'Failed to update draft items');
    },
  });

  const confirmMutation = useMutation({
    mutationFn: () => confirmOrder(orderId!),
    onSuccess: (confirmed) => {
      setConfirmModalOpen(false);
      setShortageAlerts([]);
      setFormError(null);
      refreshAllRelatedQueries();
      showToast({
        kind: 'success',
        title: `Order #${confirmed.id} confirmed`,
        description: 'Stock quantities have been deducted atomically.',
      });
    },
    onError: (err) => {
      setConfirmModalOpen(false);
      if (err instanceof ApiError && err.code === 'INSUFFICIENT_STOCK') {
        setShortageAlerts(err.details);
        setFormError(err.message);
        refreshAllRelatedQueries();
        showToast({
          kind: 'error',
          title: 'Insufficient stock',
          description: 'Order was not confirmed and no stock was deducted.',
        });
        return;
      }
      setFormError(err instanceof Error ? err.message : 'Confirmation failed');
      showToast({
        kind: 'error',
        title: 'Confirmation failed',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    },
  });

  const cancelMutation = useMutation({
    mutationFn: () => cancelOrder(orderId!),
    onSuccess: (cancelled) => {
      setCancelModalOpen(false);
      setShortageAlerts([]);
      refreshAllRelatedQueries();
      showToast({
        kind: 'info',
        title: `Order #${cancelled.id} cancelled`,
        description: 'Draft abandoned with zero stock impact.',
      });
    },
    onError: (err) => {
      setCancelModalOpen(false);
      showToast({
        kind: 'error',
        title: 'Could not cancel order',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    },
  });

  const validateLines = (): Array<{ product_id: number; quantity: number }> | null => {
    setFormError(null);
    if (isNew && !customerRef.trim()) {
      setFormError('Customer reference is required.');
      return null;
    }
    const cleaned = lines.filter((l) => l.product_id > 0);
    if (cleaned.length === 0) {
      setFormError('Add at least one valid product line.');
      return null;
    }
    for (const line of cleaned) {
      if (!Number.isInteger(line.quantity) || line.quantity <= 0) {
        setFormError('All line quantities must be positive whole numbers.');
        return null;
      }
    }
    return cleaned.map((l) => ({ product_id: l.product_id, quantity: l.quantity }));
  };

  const handleSaveOrCreate = (e: React.FormEvent) => {
    e.preventDefault();
    const validItems = validateLines();
    if (!validItems) return;
    if (isNew) {
      createMutation.mutate({
        customer_ref: customerRef.trim(),
        items: validItems,
      });
    } else {
      saveItemsMutation.mutate(validItems);
    }
  };

  const updateLine = (key: string, patch: Partial<DraftLine>) => {
    setIsDirty(true);
    setShortageAlerts([]);
    setLines((prev) => prev.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  };

  const addLine = () => {
    setIsDirty(true);
    setLines((prev) => [...prev, { key: makeLineKey(), product_id: 0, quantity: 1 }]);
  };

  const removeLine = (key: string) => {
    setIsDirty(true);
    setShortageAlerts([]);
    setLines((prev) => (prev.length > 1 ? prev.filter((l) => l.key !== key) : prev));
  };

  const order = orderQuery.data;
  const isDraft = isNew || order?.status === 'draft';

  // Aggregate requested per product across lines for live availability check
  const requestedByProduct = useMemo(() => {
    const map = new Map<number, number>();
    for (const line of lines) {
      if (line.product_id > 0) {
        map.set(line.product_id, (map.get(line.product_id) ?? 0) + (line.quantity || 0));
      }
    }
    return map;
  }, [lines]);

  if (!isNew && orderQuery.isLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6">
        <TableSkeleton rows={5} cols={4} />
      </div>
    );
  }

  if (!isNew && orderQuery.isError) {
    return (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-rose-900">
        <p className="font-semibold">Order could not be loaded</p>
        <p className="mt-1 text-sm">
          {orderQuery.error instanceof Error ? orderQuery.error.message : 'Not found'}
        </p>
        <Link to="/orders" className="mt-3 inline-block text-sm font-semibold underline">
          Back to orders
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <Link
            to="/orders"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-slate-900"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Orders
          </Link>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              {isNew ? 'New Draft Order' : `Order #${order?.id}`}
            </h1>
            {order && <OrderStatusBadge status={order.status} />}
          </div>
          {order && (
            <p className="text-xs text-slate-500">
              Customer: <strong className="text-slate-800">{order.customer_ref}</strong> · Created{' '}
              {formatDateTime(order.created_at)}
              {order.confirmed_at && ` · Confirmed ${formatDateTime(order.confirmed_at)}`}
            </p>
          )}
        </div>

        {!isNew && order?.status === 'draft' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => setCancelModalOpen(true)}
              disabled={cancelMutation.isPending || confirmMutation.isPending}
              className="inline-flex items-center gap-2 rounded-lg border border-rose-300 bg-white px-3.5 py-2 text-sm font-medium text-rose-700 hover:bg-rose-50 disabled:opacity-50"
            >
              <XCircle className="h-4 w-4" aria-hidden="true" />
              Cancel Draft
            </button>
            <button
              type="button"
              onClick={() => setConfirmModalOpen(true)}
              disabled={isDirty || confirmMutation.isPending || saveItemsMutation.isPending}
              className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {confirmMutation.isPending ? 'Confirming...' : 'Confirm Order'}
            </button>
          </div>
        )}
      </div>

      {/* Shortage / API Error Alert */}
      {(formError || shortageAlerts.length > 0) && (
        <div
          role="alert"
          className="rounded-xl border border-rose-300 bg-rose-50 p-4 text-rose-950"
        >
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" aria-hidden="true" />
            <div className="space-y-2">
              <p className="text-sm font-semibold">
                {shortageAlerts.length > 0
                  ? 'Confirmation blocked: insufficient stock'
                  : formError}
              </p>
              {shortageAlerts.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-xs text-rose-900">
                  {shortageAlerts.map((item) => (
                    <li key={item.product_id}>
                      <strong>{item.sku}</strong> ({item.name}): requested{' '}
                      <strong>{item.requested}</strong>, available{' '}
                      <strong>{item.available}</strong> (short by{' '}
                      <strong>{item.shortage}</strong>)
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {isDraft ? (
        <form
          onSubmit={handleSaveOrCreate}
          className="space-y-6 rounded-xl border border-slate-200 bg-white p-6 shadow-sm"
        >
          {isNew && (
            <div className="max-w-md">
              <label htmlFor="customer-ref" className="block text-sm font-medium text-slate-800">
                Customer Reference
              </label>
              <input
                id="customer-ref"
                type="text"
                required
                autoFocus
                value={customerRef}
                onChange={(e) => {
                  setCustomerRef(e.target.value);
                  idempotencyKeyRef.current =
                    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
                      ? crypto.randomUUID()
                      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
                }}
                placeholder="e.g. ACME-PO-209"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
              />
            </div>
          )}

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-slate-900">Order Line Items</h2>
              <button
                type="button"
                onClick={addLine}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Add Line
              </button>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Draft order line items</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Available Now</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Requested Qty</th>
                    <th scope="col" className="px-4 py-3 font-semibold">Stock Check</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Remove</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {lines.map((line, index) => {
                    const prod = productsById.get(line.product_id);
                    const totalRequestedForProd =
                      line.product_id > 0 ? requestedByProduct.get(line.product_id) ?? 0 : 0;
                    const available = prod?.quantity_on_hand;
                    const serverShortage = shortageByProductId.get(line.product_id);
                    const isShort =
                      Boolean(serverShortage) ||
                      (available !== undefined && totalRequestedForProd > available);

                    return (
                      <tr
                        key={line.key}
                        className={isShort ? 'bg-rose-50/70' : undefined}
                      >
                        <td className="px-4 py-3">
                          <label htmlFor={`line-prod-${line.key}`} className="visually-hidden">
                            Product for line {index + 1}
                          </label>
                          <select
                            id={`line-prod-${line.key}`}
                            value={line.product_id}
                            onChange={(e) =>
                              updateLine(line.key, { product_id: Number(e.target.value) })
                            }
                            className="w-full min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900"
                          >
                            <option value={0}>Select product...</option>
                            {(productsQuery.data?.items ?? []).map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.sku} — {p.name}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-slate-700">
                          {available !== undefined ? formatNumber(available) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          <label htmlFor={`line-qty-${line.key}`} className="visually-hidden">
                            Quantity for line {index + 1}
                          </label>
                          <input
                            id={`line-qty-${line.key}`}
                            type="number"
                            min={1}
                            value={line.quantity}
                            onChange={(e) =>
                              updateLine(line.key, {
                                quantity: Math.max(1, Number.parseInt(e.target.value || '1', 10)),
                              })
                            }
                            className={`w-28 rounded-lg border px-3 py-1.5 font-mono text-sm ${
                              isShort
                                ? 'border-rose-400 bg-white text-rose-900'
                                : 'border-slate-300 text-slate-900'
                            }`}
                          />
                        </td>
                        <td className="px-4 py-3 text-xs">
                          {serverShortage ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">
                              Requested {serverShortage.requested} vs {serverShortage.available} available
                            </span>
                          ) : available === undefined ? (
                            <span className="text-slate-400">Select product</span>
                          ) : isShort ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2.5 py-0.5 font-semibold text-rose-800">
                              Exceeds available by {totalRequestedForProd - available}
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 font-medium text-emerald-800">
                              In stock
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => removeLine(line.key)}
                            disabled={lines.length === 1}
                            aria-label={`Remove line ${index + 1}`}
                            className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-rose-700 disabled:opacity-30"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
            <p className="text-xs text-slate-500">
              {isNew
                ? 'Creating a draft does not reserve or deduct stock until confirmed.'
                : isDirty
                  ? 'You have unsaved line changes. Save draft changes before confirming.'
                  : 'Draft is saved. Click Confirm Order to deduct stock atomically.'}
            </p>
            <button
              type="submit"
              disabled={createMutation.isPending || saveItemsMutation.isPending || (!isNew && !isDirty)}
              className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {isNew
                ? createMutation.isPending
                  ? 'Creating Draft...'
                  : 'Create Draft Order'
                : saveItemsMutation.isPending
                  ? 'Saving Changes...'
                  : 'Save Draft Changes'}
            </button>
          </div>
        </form>
      ) : (
        /* Read-only Confirmed / Cancelled view */
        <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
            <h2 className="text-base font-semibold text-slate-900">Order Lines</h2>
            {order?.status === 'confirmed' && (
              <Link
                to="/movements?reason=order_deduction"
                className="text-xs font-semibold text-brand-600 hover:underline"
              >
                View stock deductions
              </Link>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="visually-hidden">Finalized order lines</caption>
              <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">SKU</th>
                  <th scope="col" className="px-4 py-3 font-semibold">Product</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">Quantity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {order?.items.map((item) => (
                  <tr key={item.id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                      {item.product_sku}
                    </td>
                    <td className="px-4 py-3 font-medium text-slate-900">{item.product_name}</td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                      {formatNumber(item.quantity)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Confirm Order Dialog */}
      <ModalDialog
        open={confirmModalOpen}
        onClose={() => setConfirmModalOpen(false)}
        title={`Confirm Order #${order?.id ?? ''}?`}
        description="Confirming atomically deducts all requested quantities from stock and writes ledger movements."
      >
        <div className="space-y-4">
          <p className="text-sm text-slate-700">
            If any product does not have enough units on hand, confirmation will fail safely with zero deductions.
          </p>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              autoFocus
              onClick={() => setConfirmModalOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Keep as Draft
            </button>
            <button
              type="button"
              disabled={confirmMutation.isPending}
              onClick={() => confirmMutation.mutate()}
              className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {confirmMutation.isPending ? 'Confirming...' : 'Confirm & Deduct Stock'}
            </button>
          </div>
        </div>
      </ModalDialog>

      {/* Cancel Draft Dialog */}
      <ModalDialog
        open={cancelModalOpen}
        onClose={() => setCancelModalOpen(false)}
        title={`Cancel Draft Order #${order?.id ?? ''}?`}
        description="Cancelling abandons this draft permanently. No stock was deducted."
      >
        <div className="space-y-4">
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              autoFocus
              onClick={() => setCancelModalOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Go Back
            </button>
            <button
              type="button"
              disabled={cancelMutation.isPending}
              onClick={() => cancelMutation.mutate()}
              className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
            >
              {cancelMutation.isPending ? 'Cancelling...' : 'Yes, Cancel Draft'}
            </button>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
