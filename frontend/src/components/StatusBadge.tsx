import type { MovementReason, OrderStatus } from '../types/api';

const ORDER_STATUS_STYLES: Record<OrderStatus, string> = {
  draft: 'bg-amber-50 text-amber-800 ring-amber-600/20',
  confirmed: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  cancelled: 'bg-rose-50 text-rose-800 ring-rose-600/20',
};

const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  draft: 'Draft',
  confirmed: 'Confirmed',
  cancelled: 'Cancelled',
};

export function OrderStatusBadge({ status }: { status: OrderStatus }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${ORDER_STATUS_STYLES[status]}`}
    >
      {ORDER_STATUS_LABELS[status]}
    </span>
  );
}

export function StockHealthBadge({
  quantity,
  reorderLevel,
}: {
  quantity: number;
  reorderLevel: number;
}) {
  if (quantity === 0) {
    return (
      <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-800 ring-1 ring-inset ring-rose-600/20">
        Out of stock
      </span>
    );
  }
  if (quantity <= reorderLevel) {
    return (
      <span className="inline-flex items-center rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-800 ring-1 ring-inset ring-amber-600/20">
        Low stock
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-medium text-emerald-800 ring-1 ring-inset ring-emerald-600/20">
      Healthy
    </span>
  );
}

const REASON_STYLES: Record<MovementReason, string> = {
  receipt: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  order_deduction: 'bg-brand-50 text-brand-700 ring-brand-600/20',
  adjustment: 'bg-amber-50 text-amber-800 ring-amber-600/20',
};

const REASON_LABELS: Record<MovementReason, string> = {
  receipt: 'Receipt',
  order_deduction: 'Order deduction',
  adjustment: 'Adjustment',
};

export function MovementReasonBadge({ reason }: { reason: MovementReason }) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${REASON_STYLES[reason]}`}
    >
      {REASON_LABELS[reason]}
    </span>
  );
}
