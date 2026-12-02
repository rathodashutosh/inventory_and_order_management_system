export type OrderStatus = 'draft' | 'confirmed' | 'cancelled';
export type MovementReason = 'receipt' | 'order_deduction' | 'adjustment';

export interface PaginatedResponse<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  quantity_on_hand: number;
  reorder_level: number;
  is_low_stock: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface StockMovement {
  id: number;
  product_id: number;
  product_sku: string;
  product_name: string;
  change_qty: number;
  reason: MovementReason;
  order_id: number | null;
  order_customer_ref: string | null;
  note: string | null;
  created_at: string;
}

export interface StockReceiptResult {
  product: Product;
  movement: StockMovement;
}

export interface OrderItem {
  id: number;
  product_id: number;
  product_sku: string;
  product_name: string;
  quantity: number;
  available_quantity: number;
  shortage: number;
}

export interface Order {
  id: number;
  customer_ref: string;
  status: OrderStatus;
  version: number;
  created_at: string;
  confirmed_at: string | null;
  updated_at: string;
  items: OrderItem[];
}

export interface OrderSummary {
  id: number;
  customer_ref: string;
  status: OrderStatus;
  item_count: number;
  total_units: number;
  version: number;
  created_at: string;
  confirmed_at: string | null;
  updated_at: string;
}

export interface DashboardData {
  total_products: number;
  total_units_on_hand: number;
  low_stock_count: number;
  draft_orders_count: number;
  low_stock_items: Product[];
  recent_movements: StockMovement[];
}

export interface ErrorDetail {
  field?: string;
  message?: string;
  product_id?: number;
  sku?: string;
  name?: string;
  requested?: number;
  available?: number;
  shortage?: number;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details: ErrorDetail[];
}
