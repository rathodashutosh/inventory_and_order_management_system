import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpDown, History, Pencil, Plus, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router-dom';
import { z } from 'zod';

import {
  ApiError,
  createProduct,
  fetchProductMovements,
  fetchProducts,
  updateProduct,
} from '../api/client';
import { ModalDialog } from '../components/ModalDialog';
import { Pagination } from '../components/Pagination';
import { EmptyState, TableSkeleton } from '../components/Skeletons';
import { MovementReasonBadge, StockHealthBadge } from '../components/StatusBadge';
import { useToast } from '../components/toastContext';
import { formatDateTime, formatNumber } from '../lib/format';
import type { Product } from '../types/api';

const createProductSchema = z.object({
  sku: z
    .string()
    .trim()
    .min(1, 'SKU is required')
    .max(64, 'SKU must be at most 64 characters')
    .regex(
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/,
      'SKU must start with a letter/digit and use only letters, numbers, ".", "_" or "-"'
    ),
  name: z.string().trim().min(1, 'Product name is required').max(200),
  reorder_level: z.coerce.number().int().min(0, 'Must be 0 or greater').max(1_000_000),
});

const editProductSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(200),
  reorder_level: z.coerce.number().int().min(0, 'Must be 0 or greater').max(1_000_000),
});

type CreateProductValues = z.infer<typeof createProductSchema>;
type EditProductValues = z.infer<typeof editProductSchema>;

export function ProductsPage() {
  useEffect(() => {
    document.title = 'Product Catalogue | StockFlow Ops';
  }, []);

  const [searchParams, setSearchParams] = useSearchParams();
  const [searchInput, setSearchInput] = useState(searchParams.get('q') ?? '');
  const [lowStockOnly, setLowStockOnly] = useState(searchParams.get('low_stock') === 'true');
  const [sortBy, setSortBy] = useState<string>('id');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [isAddOpen, setIsAddOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [historyProduct, setHistoryProduct] = useState<Product | null>(null);

  const queryClient = useQueryClient();
  const { showToast } = useToast();

  const q = searchParams.get('q') ?? '';

  const productsQuery = useQuery({
    queryKey: ['products', { q, lowStockOnly, sortBy, sortDir, page }],
    queryFn: () =>
      fetchProducts({
        q: q || undefined,
        low_stock: lowStockOnly ? true : undefined,
        sort_by: sortBy,
        sort_dir: sortDir,
        page,
        page_size: 15,
      }),
  });

  const productMovementsQuery = useQuery({
    queryKey: ['product-movements', historyProduct?.id],
    queryFn: () => fetchProductMovements(historyProduct!.id, { page: 1, page_size: 20 }),
    enabled: historyProduct !== null,
  });

  const createForm = useForm<CreateProductValues>({
    resolver: zodResolver(createProductSchema),
    defaultValues: { sku: '', name: '', reorder_level: 5 },
  });

  const editForm = useForm<EditProductValues>({
    resolver: zodResolver(editProductSchema),
    defaultValues: { name: '', reorder_level: 0 },
  });

  useEffect(() => {
    if (editingProduct) {
      editForm.reset({
        name: editingProduct.name,
        reorder_level: editingProduct.reorder_level,
      });
    }
  }, [editingProduct, editForm]);

  const createMutation = useMutation({
    mutationFn: createProduct,
    onSuccess: (created) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast({
        kind: 'success',
        title: `Added ${created.sku}`,
        description: `${created.name} is now in the catalogue.`,
      });
      createForm.reset({ sku: '', name: '', reorder_level: 5 });
      setIsAddOpen(false);
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'SKU_ALREADY_EXISTS') {
        createForm.setError('sku', { message: err.message });
        return;
      }
      showToast({
        kind: 'error',
        title: 'Failed to create product',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    },
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }: { id: number; values: EditProductValues }) =>
      updateProduct(id, values),
    onSuccess: (updated) => {
      void queryClient.invalidateQueries({ queryKey: ['products'] });
      void queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      showToast({
        kind: 'success',
        title: `Updated ${updated.sku}`,
        description: 'Product metadata saved.',
      });
      setEditingProduct(null);
    },
    onError: (err) => {
      showToast({
        kind: 'error',
        title: 'Failed to update product',
        description: err instanceof Error ? err.message : 'Unexpected error',
      });
    },
  });

  const applySearch = (e: React.FormEvent) => {
    e.preventDefault();
    const next = new URLSearchParams(searchParams);
    if (searchInput.trim()) {
      next.set('q', searchInput.trim());
    } else {
      next.delete('q');
    }
    setSearchParams(next);
    setPage(1);
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(col);
      setSortDir('asc');
    }
    setPage(1);
  };

  const toggleLowStock = () => {
    const nextVal = !lowStockOnly;
    setLowStockOnly(nextVal);
    const next = new URLSearchParams(searchParams);
    if (nextVal) next.set('low_stock', 'true');
    else next.delete('low_stock');
    setSearchParams(next);
    setPage(1);
  };

  const items = productsQuery.data?.items ?? [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Product Catalogue
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Manage SKUs and reorder levels. Quantities change only through stock receipts and confirmed orders.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsAddOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          Add Product
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <form onSubmit={applySearch} className="flex flex-1 items-center gap-2 sm:max-w-md">
          <label htmlFor="product-search" className="visually-hidden">
            Search products by SKU or name
          </label>
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
              aria-hidden="true"
            />
            <input
              id="product-search"
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search SKU or name..."
              className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Search
          </button>
        </form>

        <button
          type="button"
          aria-pressed={lowStockOnly}
          onClick={toggleLowStock}
          className={`rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors ${
            lowStockOnly
              ? 'border-amber-300 bg-amber-50 text-amber-900'
              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          Low stock only
        </button>
      </div>

      {/* Catalogue table */}
      <section className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {productsQuery.isLoading ? (
          <TableSkeleton rows={6} cols={6} />
        ) : productsQuery.isError ? (
          <div role="alert" className="p-6 text-sm text-rose-700">
            Failed to load products:{' '}
            {productsQuery.error instanceof Error ? productsQuery.error.message : 'Unknown error'}
          </div>
        ) : items.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="No matching products"
              description={
                q || lowStockOnly
                  ? 'Try clearing your search or low-stock filter.'
                  : 'Register your first SKU to start receiving stock.'
              }
              action={
                !q && !lowStockOnly ? (
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(true)}
                    className="rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700"
                  >
                    Add Product
                  </button>
                ) : undefined
              }
            />
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <caption className="visually-hidden">Product catalogue</caption>
                <thead className="bg-slate-50 text-xs uppercase tracking-wider text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleSort('sku')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        SKU <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        Name <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">
                      <button
                        type="button"
                        onClick={() => toggleSort('quantity_on_hand')}
                        className="inline-flex items-center gap-1 hover:text-slate-900"
                      >
                        On Hand <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">
                      Reorder Level
                    </th>
                    <th scope="col" className="px-4 py-3 font-semibold">Health</th>
                    <th scope="col" className="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {items.map((product) => (
                    <tr
                      key={product.id}
                      onClick={() => setHistoryProduct(product)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-800">
                        {product.sku}
                      </td>
                      <td className="px-4 py-3 font-medium text-slate-900">{product.name}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900">
                        {formatNumber(product.quantity_on_hand)}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-slate-600">
                        {formatNumber(product.reorder_level)}
                      </td>
                      <td className="px-4 py-3">
                        <StockHealthBadge
                          quantity={product.quantity_on_hand}
                          reorderLevel={product.reorder_level}
                        />
                      </td>
                      <td
                        className="px-4 py-3 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setHistoryProduct(product)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            aria-label={`View movements for ${product.sku}`}
                          >
                            <History className="h-3.5 w-3.5" aria-hidden="true" />
                            History
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingProduct(product)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
                            aria-label={`Edit ${product.sku}`}
                          >
                            <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                            Edit
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination
              page={productsQuery.data?.page ?? 1}
              totalPages={productsQuery.data?.total_pages ?? 1}
              total={productsQuery.data?.total ?? 0}
              onPageChange={setPage}
            />
          </>
        )}
      </section>

      {/* Add Product Slide-over */}
      <ModalDialog
        open={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title="Add Product"
        description="New products start at 0 units on hand. Record a stock receipt afterwards to add units."
        variant="drawer"
      >
        <form
          onSubmit={createForm.handleSubmit((vals) => createMutation.mutate(vals))}
          className="space-y-4"
        >
          <div>
            <label htmlFor="add-sku" className="block text-sm font-medium text-slate-800">
              SKU
            </label>
            <p id="add-sku-hint" className="mt-0.5 text-xs text-slate-500">
              Unique identifier, e.g. SKU-1001.
            </p>
            <input
              id="add-sku"
              type="text"
              autoFocus
              aria-describedby="add-sku-hint"
              {...createForm.register('sku')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {createForm.formState.errors.sku && (
              <p role="alert" className="mt-1 text-xs text-rose-700">
                {createForm.formState.errors.sku.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="add-name" className="block text-sm font-medium text-slate-800">
              Product Name
            </label>
            <input
              id="add-name"
              type="text"
              {...createForm.register('name')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {createForm.formState.errors.name && (
              <p role="alert" className="mt-1 text-xs text-rose-700">
                {createForm.formState.errors.name.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="add-reorder" className="block text-sm font-medium text-slate-800">
              Reorder Level
            </label>
            <input
              id="add-reorder"
              type="number"
              min={0}
              {...createForm.register('reorder_level')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {createForm.formState.errors.reorder_level && (
              <p role="alert" className="mt-1 text-xs text-rose-700">
                {createForm.formState.errors.reorder_level.message}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setIsAddOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={createMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {createMutation.isPending ? 'Saving...' : 'Create Product'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Edit Product Slide-over */}
      <ModalDialog
        open={editingProduct !== null}
        onClose={() => setEditingProduct(null)}
        title={editingProduct ? `Edit ${editingProduct.sku}` : 'Edit Product'}
        description="Update product name or reorder threshold. Stock quantity is managed through receipts and orders."
        variant="drawer"
      >
        <form
          onSubmit={editForm.handleSubmit((values) => {
            if (editingProduct) {
              updateMutation.mutate({ id: editingProduct.id, values });
            }
          })}
          className="space-y-4"
        >
          <div>
            <label htmlFor="edit-name" className="block text-sm font-medium text-slate-800">
              Product Name
            </label>
            <input
              id="edit-name"
              type="text"
              autoFocus
              {...editForm.register('name')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {editForm.formState.errors.name && (
              <p role="alert" className="mt-1 text-xs text-rose-700">
                {editForm.formState.errors.name.message}
              </p>
            )}
          </div>

          <div>
            <label htmlFor="edit-reorder" className="block text-sm font-medium text-slate-800">
              Reorder Level
            </label>
            <input
              id="edit-reorder"
              type="number"
              min={0}
              {...editForm.register('reorder_level')}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900"
            />
            {editForm.formState.errors.reorder_level && (
              <p role="alert" className="mt-1 text-xs text-rose-700">
                {editForm.formState.errors.reorder_level.message}
              </p>
            )}
          </div>

          <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
            <button
              type="button"
              onClick={() => setEditingProduct(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={updateMutation.isPending}
              className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-50"
            >
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* Product Movement History Drawer */}
      <ModalDialog
        open={historyProduct !== null}
        onClose={() => setHistoryProduct(null)}
        title={historyProduct ? `${historyProduct.name} (${historyProduct.sku})` : 'Movement History'}
        description={
          historyProduct
            ? `Current quantity on hand: ${historyProduct.quantity_on_hand} units`
            : undefined
        }
        variant="drawer"
      >
        {historyProduct && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <Link
                to={`/receipts?productId=${historyProduct.id}`}
                className="rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700"
              >
                Receive Stock
              </Link>
              <Link
                to={`/movements?product_id=${historyProduct.id}`}
                className="text-xs font-semibold text-brand-600 hover:underline"
              >
                Open in Movement History
              </Link>
            </div>

            {productMovementsQuery.isLoading ? (
              <TableSkeleton rows={4} cols={3} />
            ) : (productMovementsQuery.data?.items.length ?? 0) === 0 ? (
              <EmptyState
                title="No movements yet"
                description="This product has not received stock or been deducted on any confirmed order."
              />
            ) : (
              <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {productMovementsQuery.data?.items.map((mov) => (
                  <li key={mov.id} className="flex items-center justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <MovementReasonBadge reason={mov.reason} />
                        <span className="text-xs text-slate-500">
                          {formatDateTime(mov.created_at)}
                        </span>
                      </div>
                      <p className="mt-1 truncate text-xs text-slate-600">
                        {mov.order_id ? (
                          <Link
                            to={`/orders/${mov.order_id}`}
                            className="font-medium text-brand-600 hover:underline"
                          >
                            Order #{mov.order_id} ({mov.order_customer_ref})
                          </Link>
                        ) : (
                          mov.note || 'Stock receipt'
                        )}
                      </p>
                    </div>
                    <span
                      className={`font-mono text-sm font-semibold ${
                        mov.change_qty > 0 ? 'text-emerald-700' : 'text-rose-700'
                      }`}
                    >
                      {mov.change_qty > 0 ? `+${mov.change_qty}` : mov.change_qty}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
