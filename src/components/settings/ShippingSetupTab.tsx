import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown } from 'lucide-react';
import { CurrencyCode, Order, StoreProfile } from '../../types/socialdesk';
import { buildOrderShippedNotificationText } from '../../utils/orderNotifications';
import { DeliveryProvidersSection } from './DeliveryProvidersSection';

export interface PathaoPickupStoreOption {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

interface ShippingSetupTabProps {
  storeId: string;
  store?: StoreProfile;
  isDemo?: boolean;
  onCourierPatch?: (patch: Partial<StoreProfile>) => void;
  currency: CurrencyCode;
  codEnabled: boolean;
  onCodEnabledChange: (val: boolean) => void;
  shippingFee: number;
  onShippingFeeChange: (val: number) => void;
  outsideValleyShippingFee: number;
  onOutsideValleyShippingFeeChange: (val: number) => void;
  freeShippingThreshold: number;
  onFreeShippingThresholdChange: (val: number) => void;
  shippingPolicy: string;
  onShippingPolicyChange: (val: string) => void;
  defaultPolicyPreset: string;
  defaultCourier: string;
  onDefaultCourierChange: (val: string) => void;
  enabledCouriers: string[];
  onEnabledCouriersChange: (next: string[]) => void;
  onPersistCouriers: (
    nextCouriers: string[],
    nextDefault: string,
    toastMsg?: string
  ) => void | Promise<void>;
  courierContacts: Record<string, string>;
  onCourierContactChange: (courierName: string, val: string) => void;
  pathaoEnabled: boolean;
  pathaoConfigured: boolean;
  pathaoActiveEnv: 'sandbox' | 'live';
  pathaoEnv: 'sandbox' | 'live';
  onPathaoEnvChange: (env: 'sandbox' | 'live') => void;
  pathaoClientId: string;
  onPathaoClientIdChange: (val: string) => void;
  pathaoClientSecret: string;
  onPathaoClientSecretChange: (val: string) => void;
  pathaoUsername: string;
  onPathaoUsernameChange: (val: string) => void;
  pathaoPassword: string;
  onPathaoPasswordChange: (val: string) => void;
  pathaoStoreId: string;
  onPathaoStoreIdChange: (val: string) => void;
  pathaoErrorNotice: string | null;
  savingPathao: boolean;
  onSavePathao: (mode?: 'sandbox' | 'live') => void;
  onDisconnectPathao: () => void;
  savingStore: boolean;
  hasUnsavedChanges?: boolean;
  onBack: () => void;
  onSaveOnly: () => void;
  onSaveAndNext: () => void;
  onShowToast: (msg: string) => void;
}

export const ShippingSetupTab: React.FC<ShippingSetupTabProps> = ({
  storeId,
  store,
  isDemo = false,
  onCourierPatch,
  currency,
  codEnabled,
  onCodEnabledChange,
  shippingFee,
  onShippingFeeChange,
  outsideValleyShippingFee,
  onOutsideValleyShippingFeeChange,
  freeShippingThreshold,
  onFreeShippingThresholdChange,
  shippingPolicy,
  onShippingPolicyChange,
  defaultPolicyPreset,
  defaultCourier,
  onDefaultCourierChange,
  enabledCouriers,
  onEnabledCouriersChange,
  onPersistCouriers,
  courierContacts,
  onCourierContactChange,
  pathaoEnabled,
  pathaoConfigured,
  pathaoActiveEnv,
  onPathaoEnvChange,
  pathaoClientId,
  onPathaoClientIdChange,
  pathaoUsername,
  onPathaoUsernameChange,
  pathaoStoreId,
  onPathaoStoreIdChange,
  savingPathao,
  onDisconnectPathao,
  savingStore,
  hasUnsavedChanges = false,
  onBack,
  onSaveOnly,
  onSaveAndNext,
  onShowToast,
}) => {
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'cod' | 'prepaid'>('cod');
  const [localCourierPatch, setLocalCourierPatch] = useState<Partial<StoreProfile>>({});

  const effectiveStore = useMemo<StoreProfile>(() => {
    const base: StoreProfile = store ?? {
      id: storeId,
      ownerId: storeId,
      storeName: 'Your Store',
      currency,
      shippingFee,
      shippingPolicy,
      aiTone: 'friendly',
      sampleSeeded: false,
      pathaoEnabled,
      pathaoEnv: pathaoActiveEnv,
      pathaoClientId,
      pathaoStoreId,
      pathaoUsername,
    };
    return { ...base, ...localCourierPatch };
  }, [
    store,
    storeId,
    currency,
    shippingFee,
    shippingPolicy,
    pathaoEnabled,
    pathaoActiveEnv,
    pathaoClientId,
    pathaoStoreId,
    pathaoUsername,
    localCourierPatch,
  ]);

  const activeCourierName = (defaultCourier || '').trim();

  const samplePreviewText = useMemo(() => {
    const sampleOrder = {
      orderNumber: 'ORD-1042',
      customerName: 'Aarav Shrestha',
      shippingFee,
      total: 1450 + shippingFee,
    } as Order;
    const previewCourier = activeCourierName || 'Pathao Parcel';
    const isPathao = previewCourier.toLowerCase().includes('pathao');
    return buildOrderShippedNotificationText({
      order: sampleOrder,
      courierPartner: previewCourier,
      trackingNumber: isPathao ? 'PTH-482910' : 'TRK-884210',
      currency,
      isCod: previewMode === 'cod',
      collectAmount: previewMode === 'cod' ? 1450 + shippingFee : shippingFee,
    });
  }, [activeCourierName, currency, previewMode, shippingFee]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSaveAndNext();
      }}
      noValidate
      className="space-y-4 text-xs"
    >
      {/* 1. Delivery Fees */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Delivery Fees</h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Added automatically on orders and your shareable checkout links.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 min-h-[36px] text-xs font-medium text-[#0F172A] cursor-pointer">
            <input
              type="checkbox"
              checked={codEnabled}
              onChange={(e) => onCodEnabledChange(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            <span>Cash on Delivery enabled</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <div>
            <label
              htmlFor="setup-inside-valley-fee"
              className="block font-medium text-[#475569] mb-1"
            >
              Inside Valley Delivery ({currency})
            </label>
            <input
              id="setup-inside-valley-fee"
              type="number"
              min={0}
              step="0.01"
              value={shippingFee}
              onChange={(e) => onShippingFeeChange(Number(e.target.value))}
              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor="setup-outside-valley-fee"
              className="block font-medium text-[#475569] mb-1"
            >
              Outside Valley Delivery ({currency})
            </label>
            <input
              id="setup-outside-valley-fee"
              type="number"
              min={0}
              step="0.01"
              value={outsideValleyShippingFee}
              onChange={(e) => onOutsideValleyShippingFeeChange(Number(e.target.value))}
              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
            />
          </div>
          <div>
            <label
              htmlFor="setup-free-shipping-threshold"
              className="block font-medium text-[#475569] mb-1"
            >
              Free Delivery Above ({currency})
            </label>
            <input
              id="setup-free-shipping-threshold"
              type="number"
              min={0}
              max={1000000}
              step="1"
              value={freeShippingThreshold}
              onChange={(e) => onFreeShippingThresholdChange(Math.max(0, Number(e.target.value) || 0))}
              placeholder="0 = off"
              className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
            />
            <p className="text-[11px] text-[#64748B] mt-1">
              Set 0 to disable free delivery.
            </p>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between gap-2 mb-1">
            <label htmlFor="setup-shipping-policy" className="font-medium text-[#475569]">
              Short Delivery Note (shown to buyers)
            </label>
            <button
              type="button"
              onClick={() => onShippingPolicyChange(defaultPolicyPreset)}
              className="text-[11px] font-medium text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
            >
              Fill Standard Note
            </button>
          </div>
          <textarea
            id="setup-shipping-policy"
            rows={2}
            maxLength={600}
            value={shippingPolicy}
            onChange={(e) => onShippingPolicyChange(e.target.value)}
            placeholder="e.g. Same-day delivery inside Valley, 2-3 days outside Valley."
            className="w-full px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] resize-none leading-relaxed"
          />
        </div>
      </section>

      {/* 2. Delivery Partners — Revamped Modular Configuration Panel */}
      <DeliveryProvidersSection
        storeId={storeId}
        store={effectiveStore}
        isDemo={isDemo}
        defaultCourier={defaultCourier}
        enabledCouriers={enabledCouriers}
        courierContacts={courierContacts}
        pathaoActiveEnv={pathaoActiveEnv}
        pathaoConfigured={pathaoConfigured}
        onDefaultCourierChange={onDefaultCourierChange}
        onEnabledCouriersChange={onEnabledCouriersChange}
        onPersistCouriers={onPersistCouriers}
        onCourierContactChange={onCourierContactChange}
        onPathaoEnvChange={onPathaoEnvChange}
        onPathaoStoreIdChange={onPathaoStoreIdChange}
        onPathaoClientIdChange={onPathaoClientIdChange}
        onPathaoUsernameChange={onPathaoUsernameChange}
        onDisconnectPathao={onDisconnectPathao}
        savingPathao={savingPathao}
        onCourierPatch={(patch) => {
          setLocalCourierPatch((prev) => ({ ...prev, ...patch }));
          onCourierPatch?.(patch);
        }}
        onShowToast={onShowToast}
      />

      {/* 3. Collapsed Preview */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <button
          type="button"
          aria-expanded={previewOpen}
          onClick={() => setPreviewOpen((prev) => !prev)}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC]"
        >
          <span className="text-xs font-semibold text-[#0F172A]">
            Preview message sent to buyer when order ships
          </span>
          <ChevronDown
            className={`w-4 h-4 text-[#64748B] transition-transform ${
              previewOpen ? 'rotate-180' : ''
            }`}
          />
        </button>

        {previewOpen && (
          <div className="px-5 pb-4 pt-2 border-t border-[#F1F5F9] space-y-2.5">
            <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setPreviewMode('cod')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  previewMode === 'cod' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                COD Order
              </button>
              <button
                type="button"
                onClick={() => setPreviewMode('prepaid')}
                className={`px-2.5 py-1 rounded-md font-medium ${
                  previewMode === 'prepaid' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
                }`}
              >
                Paid Order
              </button>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed text-[#0F172A] bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
              {samplePreviewText}
            </pre>
          </div>
        )}
      </section>

      {/* Save Footer */}
      <div className="sticky bottom-[68px] lg:bottom-3 z-20 bg-white/95 backdrop-blur border border-[#E2E8F0] rounded-xl p-2.5 sm:p-3 shadow-sm flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onBack}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back: Social Channels</span>
          </button>
          {hasUnsavedChanges && (
            <span className="text-[11px] font-medium text-[#B45309] whitespace-nowrap">
              Unsaved changes
            </span>
          )}
        </div>
        <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
          <button
            type="button"
            onClick={onSaveOnly}
            disabled={savingStore}
            className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            Save Delivery
          </button>
          <button
            type="submit"
            disabled={savingStore}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
          >
            <span>{savingStore ? 'Saving...' : 'Save & Next: Payment'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </form>
  );
};
