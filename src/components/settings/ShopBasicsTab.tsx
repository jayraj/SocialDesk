import React, { useState } from 'react';
import { ArrowRight, ChevronDown } from 'lucide-react';
import { CurrencyCode } from '../../types/socialdesk';
import { sanitizeSafeHttpUrl } from '../../utils/paymentQr';
import { DangerZoneSection } from './DangerZoneSection';

const CURRENCIES: CurrencyCode[] = ['NPR', 'USD', 'INR', 'EUR', 'GBP', 'PHP', 'SGD', 'AUD'];

interface ShopBasicsTabProps {
  storeId: string;
  storeName: string;
  storeNameError: string;
  storeNameInputRef: React.RefObject<HTMLInputElement | null>;
  onStoreNameChange: (value: string) => void;
  currency: CurrencyCode;
  onCurrencyChange: (value: CurrencyCode) => void;
  shopLocation: string;
  onShopLocationChange: (value: string) => void;
  shopMapUrl: string;
  onShopMapUrlChange: (value: string) => void;
  panVatNumber: string;
  onPanVatNumberChange: (value: string) => void;
  onboardingMode: boolean;
  savingStore: boolean;
  ordersCount: number;
  checkoutSubmissionsCount: number;
  conversationsCount: number;
  customersCount: number;
  onChatsCleared?: () => void;
  onSaveOnly: () => void;
  onFinishOnboarding: () => void;
  onSaveAndNext: () => void;
  onShowToast: (msg: string) => void;
}

export const ShopBasicsTab: React.FC<ShopBasicsTabProps> = ({
  storeId,
  storeName,
  storeNameError,
  storeNameInputRef,
  onStoreNameChange,
  currency,
  onCurrencyChange,
  shopLocation,
  onShopLocationChange,
  shopMapUrl,
  onShopMapUrlChange,
  panVatNumber,
  onPanVatNumberChange,
  onboardingMode,
  savingStore,
  ordersCount,
  checkoutSubmissionsCount,
  conversationsCount,
  customersCount,
  onChatsCleared,
  onSaveOnly,
  onFinishOnboarding,
  onSaveAndNext,
  onShowToast,
}) => {
  const [extrasOpen, setExtrasOpen] = useState(() =>
    Boolean(shopMapUrl.trim() || panVatNumber.trim())
  );
  const safeMapUrl = sanitizeSafeHttpUrl(shopMapUrl);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSaveAndNext();
      }}
      noValidate
      className="space-y-4 text-xs"
    >
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Shop Details</h2>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            Shown on customer orders, payment pages, and replies.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-12 gap-3.5">
          <div className="sm:col-span-8">
            <label htmlFor="setup-store-name" className="block font-medium text-[#475569] mb-1">
              Shop Name <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="setup-store-name"
              ref={storeNameInputRef}
              type="text"
              maxLength={80}
              value={storeName}
              onChange={(e) => onStoreNameChange(e.target.value)}
              placeholder="e.g. Himalayan Loom Studio"
              className={`w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border text-[#0F172A] ${
                storeNameError ? 'border-[#DC2626]' : 'border-[#E2E8F0]'
              }`}
            />
            {storeNameError && (
              <p className="mt-1 text-[11px] font-medium text-[#DC2626]">{storeNameError}</p>
            )}
          </div>

          <div className="sm:col-span-4">
            <label htmlFor="setup-currency" className="block font-medium text-[#475569] mb-1">
              Currency
            </label>
            <select
              id="setup-currency"
              value={currency}
              onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
              className="w-full min-h-[42px] sm:min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div className="sm:col-span-12">
            <div className="flex items-center justify-between gap-2 mb-1">
              <label htmlFor="setup-shop-location" className="block font-medium text-[#475569]">
                Shop Address
              </label>
              <button
                type="button"
                onClick={() => onShopLocationChange('Online only')}
                className="text-[11px] font-medium text-[#2563EB] hover:text-[#1D4ED8] hover:underline whitespace-nowrap"
              >
                Use &ldquo;Online only&rdquo;
              </button>
            </div>
            <input
              id="setup-shop-location"
              type="text"
              maxLength={300}
              value={shopLocation}
              onChange={(e) => onShopLocationChange(e.target.value)}
              placeholder="e.g. Jhamsikhel, Lalitpur (or Online only)"
              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
            />
            <p className="text-[11px] text-[#64748B] mt-1">
              Shared automatically when buyers ask where your shop is located.
            </p>
          </div>
        </div>

        {/* Optional Map Link & Tax Number */}
        <div className="border-t border-[#E2E8F0] pt-3">
          <button
            type="button"
            aria-expanded={extrasOpen}
            onClick={() => setExtrasOpen((prev) => !prev)}
            className="flex items-center justify-between w-full text-left py-1 text-xs font-medium text-[#334155] hover:text-[#0F172A]"
          >
            <span>Google Maps pin &amp; PAN / VAT number (optional)</span>
            <ChevronDown
              className={`w-4 h-4 text-[#64748B] transition-transform ${
                extrasOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {extrasOpen && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 pt-3">
              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label htmlFor="setup-shop-map-url" className="block font-medium text-[#475569]">
                    Google Maps Link
                  </label>
                  {safeMapUrl && (
                    <a
                      href={safeMapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[11px] font-medium text-[#2563EB] hover:underline"
                    >
                      Open link ↗
                    </a>
                  )}
                </div>
                <input
                  id="setup-shop-map-url"
                  type="url"
                  maxLength={400}
                  value={shopMapUrl}
                  onChange={(e) => onShopMapUrlChange(e.target.value)}
                  placeholder="https://maps.app.goo.gl/..."
                  className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                />
              </div>

              <div>
                <label htmlFor="setup-pan-vat" className="block font-medium text-[#475569] mb-1">
                  PAN / VAT Number
                </label>
                <input
                  id="setup-pan-vat"
                  type="text"
                  maxLength={32}
                  value={panVatNumber}
                  onChange={(e) => onPanVatNumberChange(e.target.value)}
                  placeholder="e.g. 609812345 (for packing slips)"
                  className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                />
              </div>
            </div>
          )}
        </div>
      </section>

      {!onboardingMode && (
        <DangerZoneSection
          storeId={storeId}
          ordersCount={ordersCount}
          checkoutSubmissionsCount={checkoutSubmissionsCount}
          conversationsCount={conversationsCount}
          customersCount={customersCount}
          onChatsCleared={onChatsCleared}
          onShowToast={onShowToast}
        />
      )}

      {/* Save Footer */}
      <div className="sticky bottom-[68px] lg:bottom-3 z-20 bg-white/95 backdrop-blur border border-[#E2E8F0] rounded-xl p-2.5 sm:p-3 shadow-sm flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
        {onboardingMode ? (
          <button
            type="button"
            onClick={onFinishOnboarding}
            disabled={savingStore}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            Save &amp; Go to Inbox
          </button>
        ) : (
          <button
            type="button"
            onClick={onSaveOnly}
            disabled={savingStore}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            Save Shop
          </button>
        )}
        <button
          type="submit"
          disabled={savingStore}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          <span>{savingStore ? 'Saving...' : 'Save & Next: Social Channels'}</span>
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </form>
  );
};
