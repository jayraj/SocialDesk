import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  MapPin,
  Package,
  Search,
  ShoppingBag,
  Store,
  Truck,
  X,
} from 'lucide-react';
import { fetchPublicShopCatalog } from '../services/storeService';
import { PublicCatalog, PublicStorefront } from '../types/socialdesk';
import { formatMoney } from '../utils/formatters';
import { buildProductCheckoutUrl, sanitizeSafeHttpUrl } from '../utils/paymentQr';
import { formatColorLabels, parseColorToken, sanitizeColorsList } from '../utils/productColors';

function parseShopRoute(): string {
  if (typeof window === 'undefined') return '';
  const match = window.location.pathname.match(/^\/shop\/([^/]+)\/?$/i);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export const ShopStorefrontPage: React.FC = () => {
  const storeId = useMemo(() => parseShopRoute(), []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [storefront, setStorefront] = useState<PublicStorefront | null>(null);
  const [catalog, setCatalog] = useState<PublicCatalog | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'in_stock'>('all');
  const [sortMode, setSortMode] = useState<'featured' | 'price_asc' | 'price_desc'>('featured');
  const [brokenImgIds, setBrokenImgIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    let active = true;
    if (!storeId) {
      setError('Invalid shop link.');
      setLoading(false);
      return;
    }

    (async () => {
      try {
        const res = await fetchPublicShopCatalog(storeId);
        if (!active) return;
        if (!res.storefront && !res.catalog) {
          setError('This storefront is not published yet.');
        } else {
          setStorefront(res.storefront);
          setCatalog(res.catalog);
        }
      } catch {
        if (!active) return;
        setError('Could not load this shop right now. Please try again shortly.');
      } finally {
        if (active) setLoading(false);
      }
    })();

    return () => {
      active = false;
    };
  }, [storeId]);

  const storeName = storefront?.storeName || catalog?.storeName || 'Online Shop';
  const currency = storefront?.currency || catalog?.currency || 'NPR';

  const paymentMethodsList = useMemo(() => {
    const methods: string[] = [];
    if (storefront?.esewaEnabled) methods.push('eSewa');
    if (storefront?.khaltiEnabled) methods.push('Khalti');
    if (storefront?.paymentQrPayload?.trim() || storefront?.paymentLinkUrl?.trim()) {
      methods.push(storefront.paymentLabel?.trim() || 'QR Pay');
    }
    if (storefront?.codEnabled !== false) methods.push('Cash on Delivery');
    return methods;
  }, [storefront]);

  const allActiveItems = useMemo(
    () => (catalog?.items ?? []).filter((item) => item.active),
    [catalog]
  );

  const visibleItems = useMemo(() => {
    const items = allActiveItems.filter(
      (item) => filterMode === 'all' || item.stock > 0
    );
    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? items.filter(
          (item) =>
            item.name.toLowerCase().includes(q) ||
            item.sku.toLowerCase().includes(q) ||
            item.description.toLowerCase().includes(q) ||
            item.variants.some((v) => v.toLowerCase().includes(q)) ||
            (item.colors ?? []).some((c) => parseColorToken(c).label.toLowerCase().includes(q))
        )
      : items;
    return [...filtered].sort((a, b) => {
      if (sortMode === 'price_asc') return a.price - b.price;
      if (sortMode === 'price_desc') return b.price - a.price;
      return Number(b.stock > 0) - Number(a.stock > 0);
    });
  }, [allActiveItems, filterMode, searchQuery, sortMode]);

  useEffect(() => {
    if (typeof document !== 'undefined' && storeName) {
      document.title = `${storeName} — Shop`;
    }
  }, [storeName]);

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-center space-y-2">
          <div className="w-8 h-8 border-2 border-[#CBD5E1] border-t-[#0F172A] rounded-full animate-spin mx-auto" />
          <p className="text-sm text-[#64748B]">Loading storefront...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="max-w-sm w-full bg-white border border-[#E2E8F0] rounded-xl p-6 text-center space-y-3">
          <div className="w-11 h-11 rounded-lg bg-[#F1F5F9] flex items-center justify-center mx-auto">
            <Store className="w-5 h-5 text-[#64748B]" />
          </div>
          <h1 className="font-display text-lg font-semibold text-[#0F172A]">Shop unavailable</h1>
          <p className="text-sm text-[#64748B]">{error}</p>
        </div>
      </div>
    );
  }

  const safeMapUrl = sanitizeSafeHttpUrl(storefront?.shopMapUrl ?? '');
  const hasDeliveryRates =
    storefront &&
    (storefront.shippingPolicy?.trim() ||
      storefront.shippingFee > 0 ||
      (storefront.outsideValleyShippingFee ?? 0) > 0);
  const inStockCount = allActiveItems.filter((item) => item.stock > 0).length;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Slim Mobile Sticky Bar (<=52px) */}
      <header className="bg-white/95 backdrop-blur border-b border-[#E2E8F0] sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-[52px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <ShoppingBag className="w-4 h-4 text-[#2563EB] shrink-0" />
            <h1 className="font-display text-base sm:text-lg font-semibold text-[#0F172A] truncate">
              {storeName}
            </h1>
          </div>
          <span className="text-xs font-mono tabular-nums text-[#64748B] shrink-0">
            {allActiveItems.length} {allActiveItems.length === 1 ? 'item' : 'items'}
          </span>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5">
        {/* Non-Sticky Store Trust & Location Banner */}
        {(storefront?.shopLocation?.trim() || safeMapUrl || paymentMethodsList.length > 0 || (hasDeliveryRates && storefront)) && (
          <div className="bg-white border border-[#E2E8F0] rounded-xl px-4 py-3 space-y-2 text-xs">
            {(storefront?.shopLocation?.trim() || safeMapUrl || paymentMethodsList.length > 0) && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
                {(storefront?.shopLocation?.trim() || safeMapUrl) ? (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#64748B]">
                    {storefront?.shopLocation?.trim() && (
                      <span className="inline-flex items-center gap-1 min-w-0">
                        <MapPin className="w-3.5 h-3.5 text-[#64748B] shrink-0" />
                        <span className="text-[#0F172A] font-medium truncate">{storefront.shopLocation}</span>
                      </span>
                    )}
                    {safeMapUrl && (
                      <>
                        {storefront?.shopLocation?.trim() && <span aria-hidden="true" className="text-[#CBD5E1]">·</span>}
                        <a
                          href={safeMapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          Open Google Maps ↗
                        </a>
                      </>
                    )}
                  </div>
                ) : <div />}

                {paymentMethodsList.length > 0 && (
                  <div className="text-[#475569] shrink-0">
                    <span className="text-[#64748B]">Accepted: </span>
                    <span className="font-medium text-[#0F172A]">
                      {paymentMethodsList.join(' · ')}
                    </span>
                  </div>
                )}
              </div>
            )}

            {hasDeliveryRates && storefront && (
              <div className="pt-2 border-t border-[#F1F5F9] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-start gap-2 text-[#475569]">
                  <Truck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                  <span>
                    {storefront.shippingPolicy?.trim() ||
                      'Fast dispatch after order confirmation.'}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-[#64748B] whitespace-nowrap shrink-0">
                  Inside:{' '}
                  <strong className="text-[#0F172A] font-semibold">
                    {storefront.shippingFee > 0
                      ? formatMoney(storefront.shippingFee, currency)
                      : 'Free'}
                  </strong>
                  <span aria-hidden="true"> · </span>
                  Outside:{' '}
                  <strong className="text-[#0F172A] font-semibold">
                    {(storefront.outsideValleyShippingFee ?? storefront.shippingFee) > 0
                      ? formatMoney(
                          storefront.outsideValleyShippingFee ?? storefront.shippingFee,
                          currency
                        )
                      : 'Free'}
                  </strong>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Search, Stock Availability & Sort Controls */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="relative flex-1 sm:max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search products, colors, sizes, or SKU..."
              aria-label="Search store products"
              className="w-full min-h-[44px] pl-10 pr-9 py-2 rounded-xl bg-white border border-[#E2E8F0] text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear product search"
                className="absolute right-2 top-1/2 -translate-y-1/2 min-w-[32px] min-h-[32px] flex items-center justify-center rounded-md text-[#64748B] hover:text-[#0F172A]"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filter storefront products"
              className="inline-flex items-center gap-1 p-1 bg-white border border-[#E2E8F0] rounded-xl"
            >
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'all'}
                onClick={() => setFilterMode('all')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === 'all'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                All ({allActiveItems.length})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'in_stock'}
                onClick={() => setFilterMode('in_stock')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filterMode === 'in_stock'
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                In Stock ({inStockCount})
              </button>
            </div>

            <select
              value={sortMode}
              onChange={(e) => setSortMode(e.target.value as 'featured' | 'price_asc' | 'price_desc')}
              aria-label="Sort products"
              className="min-h-[44px] px-3 py-1.5 rounded-xl bg-white border border-[#E2E8F0] text-xs font-medium text-[#0F172A]"
            >
              <option value="featured">Sort: Featured</option>
              <option value="price_asc">Price: Low → High</option>
              <option value="price_desc">Price: High → Low</option>
            </select>
          </div>
        </div>

        {/* Product Grid */}
        {visibleItems.length === 0 ? (
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-10 text-center space-y-3">
            <Package className="w-8 h-8 text-[#94A3B8] mx-auto" />
            <p className="text-sm font-medium text-[#0F172A]">
              {searchQuery.trim()
                ? 'No matching products found.'
                : filterMode === 'in_stock'
                  ? 'No in-stock products available right now.'
                  : 'No active products listed yet.'}
            </p>
            <p className="text-xs text-[#64748B]">
              {searchQuery.trim() || filterMode === 'in_stock'
                ? 'Try a different keyword or view all items in the catalog.'
                : 'Check back soon or message the store directly to order.'}
            </p>
            {(searchQuery.trim() || filterMode === 'in_stock') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setFilterMode('all');
                }}
                className="min-h-[40px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#2563EB] hover:bg-[#EFF6FF]"
              >
                Reset Filters
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-6">
            {visibleItems.map((item) => {
              const inStock = item.stock > 0;
              const buyUrl = buildProductCheckoutUrl({
                storeId,
                productId: item.id,
                channel: 'web',
              });
              const showImage = Boolean(item.imageUrl) && !brokenImgIds[item.id];

              return (
                <a
                  key={item.id}
                  href={buyUrl}
                  className="group bg-white border border-[#E2E8F0] rounded-xl overflow-hidden hover:border-[#94A3B8] hover:-translate-y-0.5 hover:shadow-sm transition-all duration-200 flex flex-col"
                >
                  <div className="aspect-[4/3] bg-[#F1F5F9] overflow-hidden relative flex items-center justify-center">
                    {showImage ? (
                      <img
                        src={item.imageUrl}
                        alt={item.name}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        onError={() =>
                          setBrokenImgIds((prev) => ({ ...prev, [item.id]: true }))
                        }
                        className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-200"
                      />
                    ) : (
                      <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center bg-gradient-to-br from-[#F8FAFC] to-[#E2E8F0]/60">
                        <Package className="w-7 h-7 text-[#94A3B8] mb-1.5" />
                        <span className="text-[11px] font-mono text-[#64748B] truncate max-w-full">
                          {item.sku || 'ITEM'}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="p-3.5 sm:p-4 flex-1 flex flex-col gap-2.5">
                    <div className="space-y-1 flex-1">
                      <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                        <span className="font-mono truncate">{item.sku || 'ITEM'}</span>
                        <span
                          className={`font-medium shrink-0 ${
                            inStock
                              ? item.stock <= 5
                                ? 'text-[#D97706] font-semibold'
                                : 'text-[#16A34A]'
                              : 'text-[#DC2626]'
                          }`}
                        >
                          {inStock
                            ? item.stock <= 5
                              ? `Only ${item.stock} left`
                              : `${item.stock} left`
                            : 'Out of stock'}
                        </span>
                      </div>
                      <h2 className="text-sm sm:text-base font-semibold text-[#0F172A] line-clamp-2 leading-snug">
                        {item.name}
                      </h2>
                      {(() => {
                        const cardColors = sanitizeColorsList(item.colors).map(parseColorToken);
                        if (cardColors.length === 0 && item.variants.length === 0) return null;
                        return (
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5">
                            {cardColors.length > 0 && (
                              <span
                                className="inline-flex items-center gap-1"
                                title={`Colors: ${formatColorLabels(item.colors)}`}
                                aria-label={`Available colors: ${formatColorLabels(item.colors)}`}
                              >
                                {cardColors.slice(0, 5).map((c) => (
                                  <span
                                    key={c.raw}
                                    title={c.label}
                                    className="w-3 h-3 rounded-full border border-[#CBD5E1] shrink-0"
                                    style={{ backgroundColor: c.hex }}
                                  />
                                ))}
                                {cardColors.length > 5 && (
                                  <span className="text-[11px] font-mono text-[#64748B]">
                                    +{cardColors.length - 5}
                                  </span>
                                )}
                              </span>
                            )}
                            {item.variants.length > 0 && (
                              <span className="text-xs text-[#64748B] truncate">
                                {item.variants.join(' · ')}
                              </span>
                            )}
                          </div>
                        );
                      })()}
                      {item.description && (
                        <p className="hidden sm:line-clamp-2 text-xs text-[#64748B] leading-relaxed pt-0.5">
                          {item.description}
                        </p>
                      )}
                    </div>

                    <div className="pt-2.5 border-t border-[#F1F5F9] flex items-center justify-between gap-2">
                      <div className="font-mono text-sm sm:text-base font-semibold text-[#0F172A] tabular-nums truncate">
                        {formatMoney(item.price, currency)}
                      </div>
                      <span
                        className={`inline-flex items-center justify-center gap-1 min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                          inStock
                            ? 'bg-[#2563EB] text-white group-hover:bg-[#1D4ED8]'
                            : 'bg-[#F1F5F9] text-[#64748B]'
                        }`}
                      >
                        <span>{inStock ? 'Buy Now' : 'View'}</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </span>
                    </div>
                  </div>
                </a>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
