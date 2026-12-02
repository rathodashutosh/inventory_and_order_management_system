import type {
  ApiErrorBody,
  DashboardData,
  ErrorDetail,
  MovementReason,
  Order,
  OrderStatus,
  OrderSummary,
  PaginatedResponse,
  Product,
  StockMovement,
  StockReceiptResult,
} from '../types/api';

export class ApiError extends Error {
  status: number;
  code: string;
  details: ErrorDetail[];

  constructor(status: number, body: ApiErrorBody) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code;
    this.details = body.details ?? [];
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api${path}`, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    let body: ApiErrorBody = {
      code: 'HTTP_ERROR',
      message: `Request failed with status ${response.status}`,
      details: [],
    };
    try {
      const parsed = (await response.json()) as Partial<ApiErrorBody>;
      if (parsed && typeof parsed.code === 'string' && typeof parsed.message === 'string') {
        body = {
          code: parsed.code,
          message: parsed.message,
          details: Array.isArray(parsed.details) ? parsed.details : [],
        };
      }
    } catch {
      // keep fallback error body
    }
    throw new ApiError(response.status, body);
  }

  return (await response.json()) as T;
}

function toQuery(params: Record<string, string | number | boolean | undefined | null>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== '') {
      search.set(key, String(value));
    }
  }
  const str = search.toString();
  return str ? `?${str}` : '';
}

export function fetchDashboard(): Promise<DashboardData> {
  return request<DashboardData>('/dashboard');
}

export interface ProductQuery {
  q?: string;
  low_stock?: boolean;
  sort_by?: string;
  sort_dir?: 'asc' | 'desc';
  page?: number;
  page_size?: number;
}

export function fetchProducts(query: ProductQuery = {}): Promise<PaginatedResponse<Product>> {
  return request<PaginatedResponse<Product>>(`/products${toQuery({ ...query })}`);
}

export function fetchProduct(id: number): Promise<Product> {
  return request<Product>(`/products/${id}`);
}

export function createProduct(payload: {
  sku: string;
  name: string;
  reorder_level: number;
}): Promise<Product> {
  return request<Product>('/products', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function updateProduct(
  id: number,
  payload: { name?: string; reorder_level?: number }
): Promise<Product> {
  return request<Product>(`/products/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  });
}

export function fetchProductMovements(
  productId: number,
  query: { page?: number; page_size?: number } = {}
): Promise<PaginatedResponse<StockMovement>> {
  return request<PaginatedResponse<StockMovement>>(
    `/products/${productId}/movements${toQuery({ ...query })}`
  );
}

export function recordReceipt(payload: {
  product_id: number;
  quantity: number;
  note?: string | null;
}): Promise<StockReceiptResult> {
  return request<StockReceiptResult>('/stock/receipts', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export interface MovementQuery {
  product_id?: number;
  reason?: MovementReason;
  date_from?: string;
  date_to?: string;
  page?: number;
  page_size?: number;
}

export function fetchMovements(
  query: MovementQuery = {}
): Promise<PaginatedResponse<StockMovement>> {
  return request<PaginatedResponse<StockMovement>>(`/movements${toQuery({ ...query })}`);
}

export function fetchOrders(
  query: { status?: OrderStatus; q?: string; page?: number; page_size?: number } = {}
): Promise<PaginatedResponse<OrderSummary>> {
  return request<PaginatedResponse<OrderSummary>>(`/orders${toQuery({ ...query })}`);
}

export function fetchOrder(id: number): Promise<Order> {
  return request<Order>(`/orders/${id}`);
}

export function createOrder(
  payload: {
    customer_ref: string;
    items: Array<{ product_id: number; quantity: number }>;
  },
  idempotencyKey?: string
): Promise<Order> {
  return request<Order>('/orders', {
    method: 'POST',
    headers: idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    body: JSON.stringify(payload),
  });
}

export function replaceOrderItems(
  orderId: number,
  items: Array<{ product_id: number; quantity: number }>
): Promise<Order> {
  return request<Order>(`/orders/${orderId}/items`, {
    method: 'PUT',
    body: JSON.stringify({ items }),
  });
}

export function confirmOrder(orderId: number): Promise<Order> {
  return request<Order>(`/orders/${orderId}/confirm`, {
    method: 'POST',
  });
}

export function cancelOrder(orderId: number): Promise<Order> {
  return request<Order>(`/orders/${orderId}/cancel`, {
    method: 'POST',
  });
}
