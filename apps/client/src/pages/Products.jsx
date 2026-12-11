import { useMemo, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Boxes, Package, PackagePlus, Pencil, Plus, Trash2, TrendingUp } from 'lucide-react';
import { toMinor } from '@cod-commerce-os/shared/money';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useLanguage } from '../i18n/LanguageContext';
import { productService } from '../services/products';
import { canDelete, canManageProducts } from '../lib/permissions';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  FilterBar,
  FormField,
  Input,
  Modal,
  ModalFooter,
  Pagination,
  Select,
  Skeleton,
  Spinner,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
} from '../components/ui';
import { apiErrorMessage, formatDate, formatMoney, dateLocale, formatPercent } from '../lib/utils';
import { addDaysToDateString, dateRangeError, dateStringInTimezone } from '../lib/dates';
import { useListParams } from '../hooks/useListParams';
import { useDebouncedValue } from '../hooks/useDebouncedValue';

// Products (Phase 2) — docs/API_DOCUMENTATION.md §6.
// Money is integer centimes on the wire. The form works in MAD amounts
// and converts with `toMinor` at the boundary; display uses `formatMoney`
// (shared formatMinor). Cost prices are shown only when the backend sends
// them — Operators/Viewers never receive them (API §6 / DB §6).
// Stock never moves through the variant edit form: it moves only through
// the stock-adjustment endpoint, which records a reason (DB §6.1).

const moneyField = (t) =>
  z
    .string()
    .min(1, t('validation.required'))
    .refine((v) => {
      try {
        return toMinor(v) >= 0;
      } catch {
        return false;
      }
    }, t('validation.amountInvalid'));

const intField = (t) =>
  z
    .string()
    .min(1, t('validation.required'))
    .refine((v) => /^\d+$/.test(v.trim()), t('validation.integerInvalid'));

function emptyVariant() {
  return { sku: '', colour: '', size: '', price: '', costPrice: '', stockQty: '', lowStockThreshold: '' };
}

function variantToPayload(v) {
  return {
    sku: v.sku.trim().toUpperCase(),
    attributes: {
      ...(v.colour?.trim() ? { colour: v.colour.trim() } : {}),
      ...(v.size?.trim() ? { size: v.size.trim() } : {}),
    },
    // Wire names are the schema names (validation/products.js) — the API
    // doc's price/costPrice/stockQty aliases are not accepted.
    sellingPriceMinor: toMinor(v.price),
    costPriceMinor: toMinor(v.costPrice),
    stockQuantity: Number.parseInt(v.stockQty, 10),
    ...(v.lowStockThreshold !== '' && v.lowStockThreshold !== undefined
      ? { lowStockThreshold: Number.parseInt(v.lowStockThreshold, 10) }
      : {}),
  };
}

function variantLabel(variant) {
  const attrs = variant.attributes || {};
  return [attrs.colour, attrs.size].filter(Boolean).join(' / ') || variant.sku;
}

export function Products() {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  // UX-03: list state in the URL (refresh/back keep it). UX-04: search is
  // debounced before it enters the query key.
  const [params, setParams] = useListParams({ page: '1', search: '', status: 'all' });
  const page = Number(params.page) || 1;
  const search = params.search;
  const statusFilter = params.status;
  const debouncedSearch = useDebouncedValue(search);
  const [productModal, setProductModal] = useState(null); // null | 'new' | product
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [performanceTarget, setPerformanceTarget] = useState(null);
  const [stockTarget, setStockTarget] = useState(null); // { product, variant }
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');

  const canManage = canManageProducts(role);
  const canDeleteProducts = canDelete(role);

  const productsQuery = useQuery({
    queryKey: ['products', currentWorkspaceId, page, debouncedSearch, statusFilter],
    queryFn: () =>
      productService.list({
        page,
        limit: 20,
        search: debouncedSearch.trim() || undefined,
        // List filter is `status` (active/draft/archived) — there is no
        // `isActive` query param on the backend.
        status: statusFilter === 'all' ? undefined : statusFilter,
      }),
    enabled: Boolean(currentWorkspaceId),
    staleTime: 30 * 1000,
  });

  // List envelopes carry the bare array in `data` (§1.5).
  const products = productsQuery.data?.data ?? [];
  const meta = productsQuery.data?.meta || null;

  // Low-stock watchlist (Manager+ only — the endpoint is Manager+).
  const lowStockQuery = useQuery({
    queryKey: ['products-low-stock', currentWorkspaceId],
    queryFn: () => productService.listLowStock({ page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId) && canManage,
    retry: false,
    staleTime: 60 * 1000,
  });
  const lowStockVariants = lowStockQuery.data?.data ?? [];
  const lowStockAvailable = !lowStockQuery.isError;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['products', currentWorkspaceId] });
    queryClient.invalidateQueries({ queryKey: ['products-low-stock', currentWorkspaceId] });
  };

  const deleteMutation = useMutation({
    mutationFn: (id) => productService.remove(id),
    onSuccess: () => {
      setActionNotice(t('products.deleted'));
      setActionError('');
      setDeleteTarget(null);
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const productSchema = useMemo(
    () =>
      z.object({
        name: z.string().min(2, t('validation.nameMin')),
        description: z.string().max(5000).optional(),
        category: z.string().max(100).optional(),
        // Product status enum (DATABASE_SCHEMA.md §5): active/draft/archived.
        status: z.enum(['active', 'draft', 'archived']),
        variants: z.array(
          z.object({
            sku: z.string().min(1, t('validation.required')),
            colour: z.string().optional(),
            size: z.string().optional(),
            price: moneyField(t),
            costPrice: moneyField(t),
            stockQty: intField(t),
            lowStockThreshold: z.string().optional(),
          }),
        ),
      }),
    [t],
  );

  const productForm = useForm({
    resolver: zodResolver(productSchema),
    defaultValues: { name: '', description: '', category: '', status: 'active', variants: [emptyVariant()] },
  });
  const variantsArray = useFieldArray({ control: productForm.control, name: 'variants' });

  const createMutation = useMutation({
    mutationFn: (values) =>
      productService.create({
        name: values.name.trim(),
        description: values.description?.trim() || undefined,
        category: values.category?.trim() || undefined,
        status: values.status,
        variants: values.variants.map(variantToPayload),
      }),
    onSuccess: () => {
      setActionNotice(t('products.created'));
      setActionError('');
      setProductModal(null);
      productForm.reset();
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, values }) =>
      productService.update(id, {
        name: values.name.trim(),
        description: values.description?.trim() || '',
        category: values.category?.trim() || undefined,
        status: values.status,
      }),
    onSuccess: () => {
      setActionNotice(t('products.updated'));
      setActionError('');
      setProductModal(null);
      invalidate();
    },
    onError: (err) => setActionError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const openCreate = () => {
    setActionError('');
    productForm.reset({
      name: '',
      description: '',
      category: '',
      status: 'active',
      variants: [emptyVariant()],
    });
    setProductModal('new');
  };

  const openEdit = (product) => {
    setActionError('');
    productForm.reset({
      name: product.name || '',
      description: product.description || '',
      category: product.category || '',
      status: product.status || 'active',
      variants: [],
    });
    setProductModal(product);
  };

  const submitProduct = (values) => {
    if (productModal === 'new') {
      if (!values.variants || values.variants.length === 0) {
        productForm.setError('variants', { message: t('products.atLeastOneVariant') });
        return;
      }
      createMutation.mutate(values);
    } else if (productModal) {
      updateMutation.mutate({ id: productModal.id, values });
    }
  };

  const isCreating = productModal === 'new';
  const modalBusy = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t('products.title')}</h1>
          <p className="page-subtitle">{t('products.subtitle')}</p>
        </div>
        {canManage ? (
          <Button onClick={openCreate}>
            <PackagePlus className="h-4 w-4" aria-hidden="true" />
            {t('products.createProduct')}
          </Button>
        ) : null}
      </div>

      {!canManage ? (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-700 dark:bg-amber-500/10 dark:text-amber-300">
          {t('products.cannotManage')}
        </p>
      ) : null}
      {actionError ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {actionError}
        </p>
      ) : null}
      {actionNotice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {actionNotice}
        </p>
      ) : null}

      {canManage && lowStockAvailable && lowStockVariants.length > 0 ? (
        <Card>
          <div className="flex items-center gap-2 px-4 pt-4">
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden="true" />
            <h2 className="section-title">{t('products.lowStockTitle')}</h2>
          </div>
          <p className="px-4 pt-1 text-xs text-slate-500 dark:text-slate-400">{t('products.lowStockHint')}</p>
          <ul className="divide-y divide-slate-100 px-4 py-2 dark:divide-ink-800">
            {lowStockVariants.map((v) => (
              <li
                key={v.variantId || v.sku}
                className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
              >
                <span className="font-medium text-slate-900 dark:text-slate-100">
                  {v.productName} <span className="font-normal text-slate-500">· {v.sku}</span>
                </span>
                <Badge variant="warning">
                  {t('products.stock')}: {v.stockQuantity} / {v.lowStockThreshold ?? '—'}
                </Badge>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}

      <Card>
        <div className="border-b border-slate-100 px-4 py-3 dark:border-ink-800">
          <FilterBar
            search={{
              value: search,
              onChange: (v) => setParams({ search: v }),
              placeholder: t('products.searchPlaceholder'),
            }}
            filters={[
              {
                key: 'status',
                label: t('products.statusFilter'),
                value: statusFilter,
                onChange: (v) => setParams({ status: v }),
                options: [
                  { value: 'all', label: t('products.allStatuses') },
                  { value: 'active', label: t('products.active') },
                  { value: 'draft', label: t('products.draft') },
                  { value: 'archived', label: t('products.archived') },
                ],
              },
            ]}
          />
        </div>

        {productsQuery.isPending ? (
          <div className="space-y-3 px-4 py-4" aria-label={t('common.loading')}>
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-2/3" />
          </div>
        ) : productsQuery.isError ? (
          <div className="px-4 py-12 text-center">
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {apiErrorMessage(productsQuery.error, t('errors.serverError'))}
            </p>
            <Button variant="outline" size="sm" className="mt-4" onClick={() => productsQuery.refetch()}>
              {t('common.retry')}
            </Button>
          </div>
        ) : products.length === 0 ? (
          <EmptyState
            icon={Package}
            title={t('products.noProducts')}
            description={t('products.noProductsHint')}
            action={
              canManage ? (
                <Button onClick={openCreate} aria-label={t('products.createProductEmptyLabel')}>
                  {t('products.createProduct')}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>{t('products.productName')}</TableHead>
                  <TableHead>{t('products.variants')}</TableHead>
                  <TableHead>{t('products.totalStock')}</TableHead>
                  <TableHead>{t('products.price')}</TableHead>
                  <TableHead>{t('products.status')}</TableHead>
                  <TableHead>{t('common.actions')}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((p) => {
                  const variants = p.variants || [];
                  const totalStock = variants.reduce((sum, v) => sum + (Number(v.stockQuantity) || 0), 0);
                  const prices = variants.map((v) => v.sellingPriceMinor).filter((v) => Number.isInteger(v));
                  const minPrice = prices.length ? Math.min(...prices) : null;
                  const maxPrice = prices.length ? Math.max(...prices) : null;
                  const low = variants.some(
                    (v) =>
                      Number.isInteger(v.lowStockThreshold) &&
                      (Number(v.stockQuantity) || 0) <= v.lowStockThreshold,
                  );
                  const statusLabel =
                    p.status === 'draft'
                      ? t('products.draft')
                      : p.status === 'archived'
                        ? t('products.archived')
                        : t('products.active');
                  return (
                    <TableRow key={p.id}>
                      <TableCell>
                        <span className="block font-medium text-slate-900 dark:text-slate-100">{p.name}</span>
                        {p.category ? (
                          <span className="block text-xs text-slate-500">{p.category}</span>
                        ) : null}
                      </TableCell>
                      <TableCell>{variants.length}</TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-2">
                          {totalStock}
                          {low ? <Badge variant="warning">{t('products.lowStock')}</Badge> : null}
                        </span>
                      </TableCell>
                      <TableCell dir="ltr" className="whitespace-nowrap">
                        {minPrice === null
                          ? '—'
                          : minPrice === maxPrice
                            ? formatMoney(minPrice, p.currency || 'MAD', locale)
                            : `${formatMoney(minPrice, p.currency || 'MAD', locale)} – ${formatMoney(maxPrice, p.currency || 'MAD', locale)}`}
                      </TableCell>
                      <TableCell>
                        <Badge variant={p.status === 'active' ? 'success' : 'default'}>{statusLabel}</Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          {canManage ? (
                            <Button variant="ghost" size="sm" onClick={() => openEdit(p)}>
                              <Pencil className="h-4 w-4" aria-hidden="true" /> {t('common.edit')}
                            </Button>
                          ) : null}
                          {canManage ? (
                            <Button variant="ghost" size="sm" onClick={() => setPerformanceTarget(p)}>
                              <TrendingUp className="h-4 w-4" aria-hidden="true" />{' '}
                              {t('products.performance')}
                            </Button>
                          ) : null}
                          {canManageProducts(role) && canDeleteProducts ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="text-red-600 hover:text-red-700"
                              onClick={() => setDeleteTarget(p)}
                            >
                              <Trash2 className="h-4 w-4" aria-hidden="true" /> {t('common.delete')}
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
            <Pagination meta={meta} onPageChange={(p) => setParams({ page: String(p) })} t={t} />
          </>
        )}
      </Card>

      {/* Create / edit product */}
      <Modal
        open={Boolean(productModal)}
        onClose={() => setProductModal(null)}
        title={isCreating ? t('products.createProduct') : t('products.editProduct')}
        className="max-w-2xl"
      >
        <form onSubmit={productForm.handleSubmit(submitProduct)} className="space-y-4" noValidate>
          {actionError ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {actionError}
            </p>
          ) : null}
          <FormField
            label={t('products.productName')}
            htmlFor="product-name"
            error={productForm.formState.errors.name?.message}
            required
          >
            <Input id="product-name" {...productForm.register('name')} />
          </FormField>
          <FormField
            label={t('products.description')}
            htmlFor="product-description"
            error={productForm.formState.errors.description?.message}
          >
            <Textarea id="product-description" rows={3} {...productForm.register('description')} />
          </FormField>
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label={t('products.category')}
              htmlFor="product-category"
              error={productForm.formState.errors.category?.message}
            >
              <Input id="product-category" {...productForm.register('category')} />
            </FormField>
            <FormField label={t('products.status')} htmlFor="product-status">
              <Select id="product-status" {...productForm.register('status')}>
                <option value="active">{t('products.active')}</option>
                <option value="draft">{t('products.draft')}</option>
                <option value="archived">{t('products.archived')}</option>
              </Select>
            </FormField>
          </div>

          {isCreating ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {t('products.variants')}
                </h3>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => variantsArray.append(emptyVariant())}
                >
                  <Plus className="h-4 w-4" aria-hidden="true" /> {t('products.addVariant')}
                </Button>
              </div>
              {productForm.formState.errors.variants?.message ? (
                <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                  {productForm.formState.errors.variants.message}
                </p>
              ) : null}
              {variantsArray.fields.map((field, index) => (
                <div
                  key={field.id}
                  className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-ink-700"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      {t('products.variant')} {index + 1}
                    </span>
                    {variantsArray.fields.length > 1 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-600"
                        onClick={() => variantsArray.remove(index)}
                      >
                        {t('common.remove')}
                      </Button>
                    ) : null}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <FormField
                      label={t('products.sku')}
                      htmlFor={`variant-${index}-sku`}
                      error={productForm.formState.errors.variants?.[index]?.sku?.message}
                      required
                    >
                      <Input id={`variant-${index}-sku`} {...productForm.register(`variants.${index}.sku`)} />
                    </FormField>
                    <FormField label={t('products.colour')} htmlFor={`variant-${index}-colour`}>
                      <Input
                        id={`variant-${index}-colour`}
                        {...productForm.register(`variants.${index}.colour`)}
                      />
                    </FormField>
                    <FormField label={t('products.size')} htmlFor={`variant-${index}-size`}>
                      <Input
                        id={`variant-${index}-size`}
                        {...productForm.register(`variants.${index}.size`)}
                      />
                    </FormField>
                    <FormField
                      label={t('products.price')}
                      htmlFor={`variant-${index}-price`}
                      error={productForm.formState.errors.variants?.[index]?.price?.message}
                      required
                    >
                      <Input
                        id={`variant-${index}-price`}
                        inputMode="decimal"
                        placeholder="249.99"
                        {...productForm.register(`variants.${index}.price`)}
                      />
                    </FormField>
                    <FormField
                      label={t('products.costPrice')}
                      htmlFor={`variant-${index}-cost`}
                      error={productForm.formState.errors.variants?.[index]?.costPrice?.message}
                      required
                    >
                      <Input
                        id={`variant-${index}-cost`}
                        inputMode="decimal"
                        placeholder="90"
                        {...productForm.register(`variants.${index}.costPrice`)}
                      />
                    </FormField>
                    <FormField
                      label={t('products.stock')}
                      htmlFor={`variant-${index}-stock`}
                      error={productForm.formState.errors.variants?.[index]?.stockQty?.message}
                      required
                    >
                      <Input
                        id={`variant-${index}-stock`}
                        inputMode="numeric"
                        placeholder="40"
                        {...productForm.register(`variants.${index}.stockQty`)}
                      />
                    </FormField>
                    <FormField label={t('products.lowStockThreshold')} htmlFor={`variant-${index}-threshold`}>
                      <Input
                        id={`variant-${index}-threshold`}
                        inputMode="numeric"
                        placeholder="5"
                        {...productForm.register(`variants.${index}.lowStockThreshold`)}
                      />
                    </FormField>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            productModal && (
              <VariantManager
                product={productModal}
                onStockClick={(variant) => setStockTarget({ product: productModal, variant })}
              />
            )
          )}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setProductModal(null)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" disabled={modalBusy}>
              {modalBusy ? (
                <Spinner label={t('common.loading')} />
              ) : isCreating ? (
                t('common.create')
              ) : (
                t('common.save')
              )}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Delete product */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title={t('products.deleteProduct')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {deleteTarget ? t('products.deleteProductConfirm', { name: deleteTarget.name }) : ''}
        </p>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setDeleteTarget(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={deleteMutation.isPending}
            onClick={() => deleteTarget && deleteMutation.mutate(deleteTarget.id)}
          >
            {deleteMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.delete')}
          </Button>
        </ModalFooter>
      </Modal>

      {performanceTarget ? (
        <PerformanceModal product={performanceTarget} onClose={() => setPerformanceTarget(null)} />
      ) : null}
      {stockTarget ? (
        <StockModal
          product={stockTarget.product}
          variant={stockTarget.variant}
          onClose={() => setStockTarget(null)}
        />
      ) : null}
    </div>
  );
}

// Variants of an existing product: list, add, edit (price/cost/threshold /
// attributes — never stock, which moves through the stock endpoint),
// delete. Lives inside the edit-product modal.
function VariantManager({ product, onStockClick }) {
  const { currentWorkspaceId, role } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState(null); // variant id
  const [deleteVariant, setDeleteVariant] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const canManage = canManageProducts(role);
  const canDeleteVariants = canDelete(role);
  const variants = product.variants || [];

  const detailQuery = useQuery({
    queryKey: ['product', currentWorkspaceId, product.id],
    queryFn: () => productService.get(product.id),
    enabled: Boolean(currentWorkspaceId && product.id),
    staleTime: 30 * 1000,
  });
  // Prefer the fresh detail (variants change here) over the list snapshot.
  const freshVariants = detailQuery.data?.product?.variants || detailQuery.data?.variants || variants;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: ['products', currentWorkspaceId] });
    queryClient.invalidateQueries({ queryKey: ['product', currentWorkspaceId, product.id] });
  };

  const addSchema = useMemo(
    () =>
      z.object({
        sku: z.string().min(1, t('validation.required')),
        colour: z.string().optional(),
        size: z.string().optional(),
        price: moneyField(t),
        costPrice: moneyField(t),
        stockQty: intField(t),
        lowStockThreshold: z.string().optional(),
      }),
    [t],
  );
  const addForm = useForm({ resolver: zodResolver(addSchema), defaultValues: emptyVariant() });

  const addMutation = useMutation({
    mutationFn: (values) => productService.addVariant(product.id, variantToPayload(values)),
    onSuccess: () => {
      setNotice(t('products.variantCreated'));
      setError('');
      setAdding(false);
      addForm.reset(emptyVariant());
      invalidate();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const editSchema = useMemo(
    () =>
      z.object({
        colour: z.string().optional(),
        size: z.string().optional(),
        price: moneyField(t),
        costPrice: moneyField(t),
        lowStockThreshold: z.string().optional(),
      }),
    [t],
  );
  const editForm = useForm({ resolver: zodResolver(editSchema) });

  const updateMutation = useMutation({
    mutationFn: ({ variantId, values }) =>
      productService.updateVariant(product.id, variantId, {
        attributes: {
          ...(values.colour?.trim() ? { colour: values.colour.trim() } : {}),
          ...(values.size?.trim() ? { size: values.size.trim() } : {}),
        },
        sellingPriceMinor: toMinor(values.price),
        costPriceMinor: toMinor(values.costPrice),
        ...(values.lowStockThreshold !== '' && values.lowStockThreshold !== undefined
          ? { lowStockThreshold: Number.parseInt(values.lowStockThreshold, 10) }
          : {}),
      }),
    onSuccess: () => {
      setNotice(t('products.variantUpdated'));
      setError('');
      setEditing(null);
      invalidate();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const removeMutation = useMutation({
    mutationFn: (variantId) => productService.removeVariant(product.id, variantId),
    onSuccess: () => {
      setNotice(t('products.variantDeleted'));
      setError('');
      setDeleteVariant(null);
      invalidate();
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  const startEdit = (variant) => {
    const attrs = variant.attributes || {};
    editForm.reset({
      colour: attrs.colour || '',
      size: attrs.size || '',
      price: Number.isInteger(variant.sellingPriceMinor) ? String(variant.sellingPriceMinor / 100) : '',
      costPrice: Number.isInteger(variant.costPriceMinor) ? String(variant.costPriceMinor / 100) : '',
      lowStockThreshold:
        variant.lowStockThreshold !== undefined && variant.lowStockThreshold !== null
          ? String(variant.lowStockThreshold)
          : '',
    });
    setEditing(variant.id);
  };

  if (!canManage) return null;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{t('products.variants')}</h3>
        {!adding ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" /> {t('products.addVariant')}
          </Button>
        ) : null}
      </div>
      {error ? (
        <p
          role="alert"
          className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p
          role="status"
          className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
        >
          {notice}
        </p>
      ) : null}

      {freshVariants.length === 0 ? (
        <p className="text-sm text-slate-500 dark:text-slate-400">{t('products.noVariantsHint')}</p>
      ) : (
        <ul className="space-y-2">
          {freshVariants.map((v) => (
            <li key={v.id} className="rounded-lg border border-slate-200 p-3 dark:border-ink-700">
              {editing === v.id ? (
                <form
                  onSubmit={editForm.handleSubmit((values) =>
                    updateMutation.mutate({ variantId: v.id, values }),
                  )}
                  className="space-y-3"
                  noValidate
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <FormField label={t('products.colour')} htmlFor={`edit-${v.id}-colour`}>
                      <Input id={`edit-${v.id}-colour`} {...editForm.register('colour')} />
                    </FormField>
                    <FormField label={t('products.size')} htmlFor={`edit-${v.id}-size`}>
                      <Input id={`edit-${v.id}-size`} {...editForm.register('size')} />
                    </FormField>
                    <FormField
                      label={t('products.price')}
                      htmlFor={`edit-${v.id}-price`}
                      error={editForm.formState.errors.price?.message}
                      required
                    >
                      <Input id={`edit-${v.id}-price`} inputMode="decimal" {...editForm.register('price')} />
                    </FormField>
                    <FormField
                      label={t('products.costPrice')}
                      htmlFor={`edit-${v.id}-cost`}
                      error={editForm.formState.errors.costPrice?.message}
                      required
                    >
                      <Input
                        id={`edit-${v.id}-cost`}
                        inputMode="decimal"
                        {...editForm.register('costPrice')}
                      />
                    </FormField>
                    <FormField label={t('products.lowStockThreshold')} htmlFor={`edit-${v.id}-threshold`}>
                      <Input
                        id={`edit-${v.id}-threshold`}
                        inputMode="numeric"
                        {...editForm.register('lowStockThreshold')}
                      />
                    </FormField>
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditing(null)}>
                      {t('common.cancel')}
                    </Button>
                    <Button type="submit" size="sm" disabled={updateMutation.isPending}>
                      {updateMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.save')}
                    </Button>
                  </div>
                </form>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-sm">
                    <span className="font-medium text-slate-900 dark:text-slate-100">{variantLabel(v)} </span>
                    <span className="text-slate-500" dir="ltr">
                      {v.sku}
                    </span>
                    <span className="block text-xs text-slate-500">
                      {formatMoney(v.sellingPriceMinor, v.currency || 'MAD', locale)}
                      {Number.isInteger(v.costPriceMinor)
                        ? ` · ${t('products.costPrice')}: ${formatMoney(v.costPriceMinor, v.currency || 'MAD', locale)}`
                        : ''}
                      {' · '}
                      {t('products.stock')}: {v.stockQuantity ?? '—'}
                      {Number.isInteger(v.lowStockThreshold) &&
                      (Number(v.stockQuantity) || 0) <= v.lowStockThreshold ? (
                        <Badge variant="warning" className="ms-2">
                          {t('products.lowStock')}
                        </Badge>
                      ) : null}
                    </span>
                  </div>
                  <div className="flex items-center gap-1">
                    <Button type="button" variant="ghost" size="sm" onClick={() => onStockClick(v)}>
                      <Boxes className="h-4 w-4" aria-hidden="true" /> {t('products.adjustStock')}
                    </Button>
                    <Button type="button" variant="ghost" size="sm" onClick={() => startEdit(v)}>
                      <Pencil className="h-4 w-4" aria-hidden="true" /> {t('common.edit')}
                    </Button>
                    {canDeleteVariants ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-red-600 hover:text-red-700"
                        onClick={() => setDeleteVariant(v)}
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" /> {t('common.delete')}
                      </Button>
                    ) : null}
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <form
          onSubmit={addForm.handleSubmit((values) => addMutation.mutate(values))}
          className="space-y-3 rounded-lg border border-slate-200 p-3 dark:border-ink-700"
          noValidate
        >
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField
              label={t('products.sku')}
              htmlFor="add-variant-sku"
              error={addForm.formState.errors.sku?.message}
              required
            >
              <Input id="add-variant-sku" {...addForm.register('sku')} />
            </FormField>
            <FormField label={t('products.colour')} htmlFor="add-variant-colour">
              <Input id="add-variant-colour" {...addForm.register('colour')} />
            </FormField>
            <FormField label={t('products.size')} htmlFor="add-variant-size">
              <Input id="add-variant-size" {...addForm.register('size')} />
            </FormField>
            <FormField
              label={t('products.price')}
              htmlFor="add-variant-price"
              error={addForm.formState.errors.price?.message}
              required
            >
              <Input
                id="add-variant-price"
                inputMode="decimal"
                placeholder="249.99"
                {...addForm.register('price')}
              />
            </FormField>
            <FormField
              label={t('products.costPrice')}
              htmlFor="add-variant-cost"
              error={addForm.formState.errors.costPrice?.message}
              required
            >
              <Input
                id="add-variant-cost"
                inputMode="decimal"
                placeholder="90"
                {...addForm.register('costPrice')}
              />
            </FormField>
            <FormField
              label={t('products.stock')}
              htmlFor="add-variant-stock"
              error={addForm.formState.errors.stockQty?.message}
              required
            >
              <Input
                id="add-variant-stock"
                inputMode="numeric"
                placeholder="40"
                {...addForm.register('stockQty')}
              />
            </FormField>
            <FormField label={t('products.lowStockThreshold')} htmlFor="add-variant-threshold">
              <Input
                id="add-variant-threshold"
                inputMode="numeric"
                placeholder="5"
                {...addForm.register('lowStockThreshold')}
              />
            </FormField>
          </div>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" size="sm" onClick={() => setAdding(false)}>
              {t('common.cancel')}
            </Button>
            <Button type="submit" size="sm" disabled={addMutation.isPending}>
              {addMutation.isPending ? <Spinner label={t('common.loading')} /> : t('products.addVariant')}
            </Button>
          </div>
        </form>
      ) : null}

      <Modal
        open={Boolean(deleteVariant)}
        onClose={() => setDeleteVariant(null)}
        title={t('products.deleteVariant')}
      >
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {deleteVariant ? t('products.deleteVariantConfirm', { sku: deleteVariant.sku }) : ''}
        </p>
        <ModalFooter>
          <Button variant="secondary" onClick={() => setDeleteVariant(null)}>
            {t('common.cancel')}
          </Button>
          <Button
            variant="destructive"
            disabled={removeMutation.isPending}
            onClick={() => deleteVariant && removeMutation.mutate(deleteVariant.id)}
          >
            {removeMutation.isPending ? <Spinner label={t('common.loading')} /> : t('common.delete')}
          </Button>
        </ModalFooter>
      </Modal>
    </div>
  );
}

// Stock adjustment + movement history for one variant.
function StockModal({ product, variant, onClose }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t, locale } = useLanguage();
  const queryClient = useQueryClient();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const stockQuery = useQuery({
    queryKey: ['variant-stock', currentWorkspaceId, product.id, variant.id],
    queryFn: () => productService.getVariantStock(product.id, variant.id, { page: 1, limit: 20 }),
    enabled: Boolean(currentWorkspaceId),
    staleTime: 10 * 1000,
  });
  const stock = stockQuery.data || {};
  const movements = stock.movements || [];

  const stockSchema = useMemo(
    () =>
      z.object({
        type: z.enum(['restock', 'adjustment', 'damage', 'loss']),
        qtyDelta: z.coerce
          .number({ invalid_type_error: t('validation.integerInvalid') })
          .int(t('validation.integerInvalid'))
          .refine((v) => v !== 0, t('products.qtyDeltaHint')),
        reason: z.string().min(1, t('validation.required')),
        note: z.string().optional(),
      }),
    [t],
  );
  const form = useForm({
    resolver: zodResolver(stockSchema),
    defaultValues: { type: 'restock', qtyDelta: '', reason: '', note: '' },
  });

  const adjustMutation = useMutation({
    mutationFn: (values) =>
      productService.adjustVariantStock(product.id, variant.id, {
        type: values.type,
        qtyDelta: values.qtyDelta,
        reason: values.reason.trim(),
        note: values.note?.trim() || undefined,
      }),
    onSuccess: () => {
      setNotice(t('products.stockAdjusted'));
      setError('');
      form.reset({ type: 'restock', qtyDelta: '', reason: '', note: '' });
      queryClient.invalidateQueries({
        queryKey: ['variant-stock', currentWorkspaceId, product.id, variant.id],
      });
      queryClient.invalidateQueries({ queryKey: ['products', currentWorkspaceId] });
      queryClient.invalidateQueries({ queryKey: ['products-low-stock', currentWorkspaceId] });
    },
    onError: (err) => setError(apiErrorMessage(err, t('errors.serverError'))),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={t('products.adjustStock')}
      description={`${product.name} · ${variantLabel(variant)}`}
      className="max-w-2xl"
    >
      <div className="space-y-4">
        {stockQuery.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner label={t('common.loading')} />
          </div>
        ) : (
          // The stock endpoint returns only the on-hand quantity (plus the
          // movement log) — there is no reserved/available split in Phase 2.
          <dl className="grid grid-cols-2 gap-3 text-center">
            <div className="rounded-lg bg-slate-50 px-2 py-3 dark:bg-ink-800">
              <dt className="text-xs text-slate-500">{t('products.stock')}</dt>
              <dd className="text-lg font-bold text-slate-900 dark:text-white">
                {stock.stockQuantity ?? variant.stockQuantity ?? '—'}
              </dd>
            </div>
            <div className="rounded-lg bg-slate-50 px-2 py-3 dark:bg-ink-800">
              <dt className="text-xs text-slate-500">{t('products.lowStockThreshold')}</dt>
              <dd className="text-lg font-bold text-slate-900 dark:text-white">
                {variant.lowStockThreshold ?? '—'}
              </dd>
            </div>
          </dl>
        )}

        <form
          onSubmit={form.handleSubmit((values) => adjustMutation.mutate(values))}
          className="space-y-3"
          noValidate
        >
          {error ? (
            <p
              role="alert"
              className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-500/10 dark:text-red-300"
            >
              {error}
            </p>
          ) : null}
          {notice ? (
            <p
              role="status"
              className="rounded-lg bg-brand-50 px-3 py-2 text-sm text-brand-700 dark:bg-brand-500/10 dark:text-brand-300"
            >
              {notice}
            </p>
          ) : null}
          <p className="text-xs text-slate-500 dark:text-slate-400">{t('products.adjustStockHint')}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField label={t('products.adjustType')} htmlFor="stock-type">
              <Select id="stock-type" {...form.register('type')}>
                {['restock', 'adjustment', 'damage', 'loss'].map((type) => (
                  <option key={type} value={type}>
                    {t(`products.${type}`)}
                  </option>
                ))}
              </Select>
            </FormField>
            <FormField
              label={t('products.qtyDelta')}
              htmlFor="stock-qty"
              hint={t('products.qtyDeltaHint')}
              error={form.formState.errors.qtyDelta?.message}
              required
            >
              <Input id="stock-qty" inputMode="numeric" placeholder="+10" {...form.register('qtyDelta')} />
            </FormField>
          </div>
          <FormField
            label={t('products.reason')}
            htmlFor="stock-reason"
            error={form.formState.errors.reason?.message}
            required
          >
            <Input id="stock-reason" {...form.register('reason')} />
          </FormField>
          <FormField label={t('products.note')} htmlFor="stock-note">
            <Input id="stock-note" {...form.register('note')} />
          </FormField>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={onClose}>
              {t('common.close')}
            </Button>
            <Button type="submit" disabled={adjustMutation.isPending}>
              {adjustMutation.isPending ? <Spinner label={t('common.loading')} /> : t('products.adjustStock')}
            </Button>
          </div>
        </form>

        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {t('products.stockMovements')}
          </h3>
          {movements.length === 0 ? (
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400">{t('products.noMovements')}</p>
          ) : (
            <ul className="mt-2 divide-y divide-slate-100 dark:divide-ink-800">
              {movements.map((m, i) => (
                <li
                  key={m.id || i}
                  className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                >
                  <span>
                    {/* The human reason travels in `note` (the route folds
                        the form's reason into it); `reason` is the mapped
                        enum (restock / manual_adjustment / damage /
                        correction). */}
                    <span className="font-medium text-slate-900 dark:text-slate-100">
                      {m.note || (m.reason ? t(`enumLabels.stockMovementReasons.${m.reason}`) : '—')}
                    </span>
                    {m.note && m.reason ? (
                      <span className="block text-xs text-slate-500">{t(`enumLabels.stockMovementReasons.${m.reason}`)}</span>
                    ) : null}
                    <span className="block text-xs text-slate-500 dark:text-slate-400">
                      {m.createdAt ? formatDate(m.createdAt, { locale: dateLocale(locale) }) : ''}
                    </span>
                  </span>
                  <span className="text-end">
                    <span
                      className={
                        Number(m.delta) >= 0 ? 'font-semibold text-brand-700' : 'font-semibold text-red-600'
                      }
                      dir="ltr"
                    >
                      {Number(m.delta) > 0 ? `+${m.delta}` : m.delta}
                    </span>
                    <span className="block text-xs text-slate-500">→ {m.quantityAfter ?? '—'}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </Modal>
  );
}

// Delivered-basis performance for one product (API §6).
function PerformanceModal({ product, onClose }) {
  const { currentWorkspaceId } = useWorkspace();
  const { t, locale } = useLanguage();
  // D6: defaults in the workspace timezone (Africa/Casablanca), not UTC.
  const [startDate, setStartDate] = useState(() =>
    addDaysToDateString(dateStringInTimezone(new Date()), -30),
  );
  const [endDate, setEndDate] = useState(() => dateStringInTimezone(new Date()));
  const rangeError = dateRangeError(startDate, endDate);

  const perfQuery = useQuery({
    queryKey: ['product-performance', currentWorkspaceId, product.id, startDate, endDate],
    queryFn: () => productService.getPerformance(product.id, { startDate, endDate }),
    enabled: Boolean(currentWorkspaceId),
    retry: false,
    staleTime: 30 * 1000,
  });
  const perf = perfQuery.data?.performance || perfQuery.data || {};

  // Real performance shape (productsService.getProductPerformance):
  // deliveredRevenueMinor / deliveredCostMinor / grossProfitMinor are
  // integer centimes; gross profit exists only when costs are visible.
  // There is no netProfit field — it is not shown rather than invented.
  const stats = [
    { label: t('products.createdOrders'), value: perf.createdOrders ?? '—' },
    { label: t('products.deliveredOrders'), value: perf.deliveredOrders ?? '—' },
    { label: t('products.returnedOrders'), value: perf.returnedOrders ?? '—' },
    { label: t('products.deliveredQuantity'), value: perf.deliveredQuantity ?? '—' },
    {
      label: t('products.deliveredRevenue'),
      value: Number.isInteger(perf.deliveredRevenueMinor)
        ? formatMoney(perf.deliveredRevenueMinor, 'MAD', locale)
        : '—',
    },
    {
      label: t('products.returnRate'),
      value: typeof perf.returnRate === 'number' ? formatPercent(perf.returnRate, 1, locale) : '—',
    },
    {
      label: t('products.grossProfit'),
      value: Number.isInteger(perf.grossProfitMinor)
        ? formatMoney(perf.grossProfitMinor, 'MAD', locale)
        : '—',
    },
  ];

  return (
    <Modal open onClose={onClose} title={t('products.performance')} description={product.name}>
      <div className="space-y-4">
        <p className="text-xs text-slate-500 dark:text-slate-400">{t('products.performanceHint')}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <FormField label={t('orders.from')} htmlFor="perf-start">
            <Input
              id="perf-start"
              type="date"
              value={startDate}
              max={endDate || undefined}
              onChange={(e) => setStartDate(e.target.value)}
            />
          </FormField>
          <FormField label={t('orders.to')} htmlFor="perf-end">
            <Input
              id="perf-end"
              type="date"
              value={endDate}
              min={startDate || undefined}
              onChange={(e) => setEndDate(e.target.value)}
            />
          </FormField>
        </div>
        {rangeError ? (
          <p role="alert" className="text-xs text-red-600 dark:text-red-400">
            {t(rangeError)}
          </p>
        ) : null}
        {perfQuery.isPending ? (
          <div className="flex justify-center py-6">
            <Spinner label={t('common.loading')} />
          </div>
        ) : perfQuery.isError ? (
          <p role="alert" className="text-sm text-red-600 dark:text-red-400">
            {apiErrorMessage(perfQuery.error, t('errors.serverError'))}
          </p>
        ) : (
          <dl className="grid gap-3 sm:grid-cols-2">
            {stats.map((s) => (
              <div key={s.label} className="rounded-lg bg-slate-50 px-3 py-3 dark:bg-ink-800">
                <dt className="text-xs text-slate-500">{s.label}</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900 dark:text-white" dir="ltr">
                  {s.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
        <div className="flex justify-end">
          <Button variant="secondary" onClick={onClose}>
            {t('common.close')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default Products;
