import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  Unlink,
  X,
} from 'lucide-react';
import { auth } from '../../firebase';
import { COURIER_PRESETS, CourierPartnerPreset } from '../../config/couriers';
import { CurrencyCode, Order } from '../../types/socialdesk';
import { getCourierContactDraft } from '../../utils/courierContacts';
import { buildOrderShippedNotificationText } from '../../utils/orderNotifications';

export interface PathaoPickupStoreOption {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

interface ShippingSetupTabProps {
  storeId: string;
  currency: CurrencyCode;
  codEnabled: boolean;
  onCodEnabledChange: (val: boolean) => void;
  shippingFee: number;
  onShippingFeeChange: (val: number) => void;
  outsideValleyShippingFee: number;
  onOutsideValleyShippingFeeChange: (val: number) => void;
  shippingPolicy: string;
  onShippingPolicyChange: (val: string) => void;
  defaultPolicyPreset: string;
  defaultCourier: string;
  onDefaultCourierChange: (val: string) => void;
  enabledCouriers: string[];
  onEnabledCouriersChange: (next: string[]) => void;
  onPersistCouriers: (nextCouriers: string[], nextDefault: string, toastMsg?: string) => void | Promise<void>;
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
  onBack: () => void;
  onSaveOnly: () => void;
  onSaveAndNext: () => void;
  onShowToast: (msg: string) => void;
}

export const ShippingSetupTab: React.FC<ShippingSetupTabProps> = ({
  storeId,
  currency,
  codEnabled,
  onCodEnabledChange,
  shippingFee,
  onShippingFeeChange,
  outsideValleyShippingFee,
  onOutsideValleyShippingFeeChange,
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
  pathaoEnv,
  onPathaoEnvChange,
  pathaoClientId,
  onPathaoClientIdChange,
  pathaoClientSecret,
  onPathaoClientSecretChange,
  pathaoUsername,
  onPathaoUsernameChange,
  pathaoPassword,
  onPathaoPasswordChange,
  pathaoStoreId,
  onPathaoStoreIdChange,
  pathaoErrorNotice,
  savingPathao,
  onSavePathao,
  onDisconnectPathao,
  savingStore,
  onBack,
  onSaveOnly,
  onSaveAndNext,
  onShowToast,
}) => {
  const [testingPathao, setTestingPathao] = useState(false);
  const [pathaoTestNotice, setPathaoTestNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [pickupStores, setPickupStores] = useState<PathaoPickupStoreOption[]>([]);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewMode, setPreviewMode] = useState<'cod' | 'prepaid'>('cod');

  const getRowKey = (name: string) => `courier:${name.trim().toLowerCase()}`;
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [pathaoApiOpen, setPathaoApiOpen] = useState(Boolean(pathaoEnabled || pathaoConfigured));
  const [showAddPicker, setShowAddPicker] = useState(false);
  const [newCustomName, setNewCustomName] = useState('');

  const isPathaoConnected = pathaoEnabled || pathaoConfigured;
  const activeCourierName = (defaultCourier || '').trim();

  const findPresetByName = (name: string): CourierPartnerPreset | undefined =>
    COURIER_PRESETS.find((c) => c.name.toLowerCase() === name.trim().toLowerCase());

  const availablePresets = useMemo(
    () =>
      COURIER_PRESETS.filter(
        (preset) => !enabledCouriers.some((name) => name.toLowerCase() === preset.name.toLowerCase())
      ),
    [enabledCouriers]
  );

  const handleSetPrimaryByName = (name: string) => {
    const clean = name.trim();
    if (!clean) return;
    const nextList = enabledCouriers.some((c) => c.toLowerCase() === clean.toLowerCase())
      ? enabledCouriers
      : [...enabledCouriers, clean];
    onDefaultCourierChange(clean);
    onEnabledCouriersChange(nextList);
    void onPersistCouriers(nextList, clean, `${clean} set as default delivery partner.`);
  };

  const handleAddCourier = (rawName: string) => {
    const clean = rawName.trim().slice(0, 80);
    if (!clean) return;
    if (enabledCouriers.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      setExpandedKey(getRowKey(clean));
      setShowAddPicker(false);
      onShowToast(`${clean} is already in your list.`);
      return;
    }
    if (enabledCouriers.length >= 12) {
      onShowToast('You can add up to 12 delivery partners per store.');
      return;
    }
    const nextList = [...enabledCouriers, clean];
    const nextDefault = activeCourierName || clean;
    onEnabledCouriersChange(nextList);
    if (!activeCourierName) onDefaultCourierChange(nextDefault);
    setExpandedKey(getRowKey(clean));
    setNewCustomName('');
    setShowAddPicker(false);
    void onPersistCouriers(nextList, nextDefault, `${clean} added to your store.`);
  };

  const handleRemoveCourier = (name: string) => {
    const preset = findPresetByName(name);
    if (preset?.id === 'pathao' && isPathaoConnected) {
      onShowToast('Turn off Pathao auto-booking before removing Pathao.');
      return;
    }
    const nextList = enabledCouriers.filter((c) => c.toLowerCase() !== name.toLowerCase());
    const wasPrimary = activeCourierName.toLowerCase() === name.toLowerCase();
    const nextDefault = wasPrimary ? nextList[0] || '' : activeCourierName;
    onEnabledCouriersChange(nextList);
    onDefaultCourierChange(nextDefault);
    setExpandedKey((prev) => (prev === getRowKey(name) ? null : prev));
    void onPersistCouriers(
      nextList,
      nextDefault,
      wasPrimary && nextDefault
        ? `${name} removed. ${nextDefault} is now default.`
        : `${name} removed from your delivery partners.`
    );
  };

  const handleTestPathao = async () => {
    const user = auth.currentUser;
    if (!user || testingPathao) return;
    setTestingPathao(true);
    setPathaoTestNotice(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch(`/api/pathao/stores?storeId=${encodeURIComponent(storeId)}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = (await res.json()) as {
        ok?: boolean;
        stores?: PathaoPickupStoreOption[];
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg = data.error || 'Could not connect to Pathao. Check your credentials.';
        setPathaoTestNotice({ ok: false, text: msg });
        onShowToast(msg);
        return;
      }
      const stores = Array.isArray(data.stores) ? data.stores : [];
      setPickupStores(stores);
      if (!pathaoStoreId.trim() && stores.length > 0) {
        const preferred = stores.find((s) => s.isDefault) ?? stores[0];
        onPathaoStoreIdChange(preferred.id);
      }
      const msg = data.message || 'Pathao account verified!';
      setPathaoTestNotice({ ok: true, text: msg });
      onShowToast(msg);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Network error checking Pathao.';
      setPathaoTestNotice({ ok: false, text: msg });
      onShowToast(msg);
    } finally {
      setTestingPathao(false);
    }
  };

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

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <label htmlFor="setup-inside-valley-fee" className="block font-medium text-[#475569] mb-1">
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
            <label htmlFor="setup-outside-valley-fee" className="block font-medium text-[#475569] mb-1">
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

      {/* 2. Delivery Partners */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#2563EB]" />
              <span>Delivery Partners</span>
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Pick the courier or riders you ship with when marking orders shipped.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowAddPicker((prev) => !prev)}
            className="inline-flex items-center gap-1 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] transition-colors whitespace-nowrap"
          >
            {showAddPicker ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
            <span>{showAddPicker ? 'Close' : 'Add Courier'}</span>
          </button>
        </div>

        {showAddPicker && (
          <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
            {availablePresets.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {availablePresets.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleAddCourier(preset.name)}
                    className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-white border border-[#E2E8F0] hover:border-[#2563EB] text-left transition-colors"
                  >
                    <span className="text-xs font-semibold text-[#0F172A] truncate">{preset.name}</span>
                    <Plus className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
                  </button>
                ))}
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                maxLength={80}
                value={newCustomName}
                onChange={(e) => setNewCustomName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddCourier(newCustomName);
                  }
                }}
                placeholder="Or enter a local rider / courier name..."
                className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
              />
              <button
                type="button"
                disabled={!newCustomName.trim()}
                onClick={() => handleAddCourier(newCustomName)}
                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
              >
                Add
              </button>
            </div>
          </div>
        )}

        {enabledCouriers.length === 0 ? (
          <div className="border border-dashed border-[#CBD5E1] rounded-lg p-6 text-center space-y-2 bg-[#F8FAFC]/50">
            <div className="text-xs font-semibold text-[#0F172A]">No delivery partners added</div>
            <p className="text-[11px] text-[#64748B]">
              Add Pathao, Nepal Can Move, Upaya, or your own delivery rider.
            </p>
          </div>
        ) : (
          <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0] overflow-hidden">
            {enabledCouriers.map((courierName) => {
              const preset = findPresetByName(courierName);
              const rowKey = getRowKey(courierName);
              const isPrimary = activeCourierName.toLowerCase() === courierName.toLowerCase();
              const isExpanded = expandedKey === rowKey;
              const isPathao = preset?.id === 'pathao';
              const contactDraft = getCourierContactDraft(courierContacts, courierName);

              return (
                <div key={rowKey} className="bg-white">
                  <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      onClick={() => setExpandedKey((prev) => (prev === rowKey ? null : rowKey))}
                      className="flex-1 min-w-0 text-left flex items-center gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#0F172A] truncate">
                          <span>{courierName}</span>
                          {isPathao && isPathaoConnected && (
                            <span className="text-[11px] font-medium text-[#15803D]">
                              · Auto-booking {pathaoActiveEnv === 'live' ? 'Live' : 'Test Mode'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                          {contactDraft.trim()
                            ? contactDraft.trim().split('\n')[0]
                            : preset?.subtitle || 'Custom courier or own delivery rider'}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 ml-auto">
                      {!isPrimary ? (
                        <button
                          type="button"
                          onClick={() => handleSetPrimaryByName(courierName)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                        >
                          Make Default
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 min-h-[34px] px-2 text-[11px] font-semibold text-[#15803D] whitespace-nowrap">
                          <Check className="w-3.5 h-3.5" />
                          <span>Default</span>
                        </span>
                      )}

                      <button
                        type="button"
                        onClick={() => setExpandedKey((prev) => (prev === rowKey ? null : rowKey))}
                        aria-label={isExpanded ? `Close ${courierName}` : `Edit ${courierName}`}
                        className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC]"
                      >
                        <ChevronDown
                          className={`w-4 h-4 transition-transform ${isExpanded ? 'rotate-180' : ''}`}
                        />
                      </button>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 pb-4 pt-3 border-t border-[#F1F5F9] bg-[#F8FAFC]/50 space-y-3.5">
                      <div>
                        <label
                          htmlFor={`contact-${rowKey}`}
                          className="block font-medium text-[#475569] mb-1"
                        >
                          Rider / Hub Phone Number &amp; Pickup Note (optional)
                        </label>
                        <textarea
                          id={`contact-${rowKey}`}
                          rows={2}
                          maxLength={400}
                          value={contactDraft}
                          onChange={(e) => onCourierContactChange(courierName, e.target.value)}
                          placeholder="e.g. Rider Ramesh: 98XXXXXXXX (4 PM pickup)"
                          className="w-full px-3 py-2 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A] resize-none"
                        />
                      </div>

                      {isPathao && (
                        <div className="border-t border-[#E2E8F0] pt-3 space-y-3">
                          <button
                            type="button"
                            aria-expanded={pathaoApiOpen}
                            onClick={() => setPathaoApiOpen((prev) => !prev)}
                            className="flex items-center justify-between w-full text-left text-xs font-semibold text-[#0F172A]"
                          >
                            <span>Connect Pathao Auto-Booking Account (Optional)</span>
                            <ChevronDown
                              className={`w-4 h-4 text-[#64748B] transition-transform ${
                                pathaoApiOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          {pathaoApiOpen && (
                            <div className="space-y-3 pt-1">
                              <p className="text-[11px] text-[#64748B]">
                                Connect your Pathao Merchant account to create parcel bookings directly from Orders without leaving the app.
                              </p>

                              {pathaoErrorNotice && (
                                <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#B91C1C]">
                                  {pathaoErrorNotice}
                                </div>
                              )}
                              {pathaoTestNotice && (
                                <div
                                  className={`p-2.5 rounded-lg border text-[11px] flex items-center gap-2 ${
                                    pathaoTestNotice.ok
                                      ? 'bg-[#ECFDF5] border-[#A7F3D0] text-[#047857]'
                                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                                  }`}
                                >
                                  {pathaoTestNotice.ok && <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />}
                                  <span>{pathaoTestNotice.text}</span>
                                </div>
                              )}

                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                <div>
                                  <label htmlFor="pathao-env" className="block font-medium text-[#475569] mb-1">
                                    Mode
                                  </label>
                                  <select
                                    id="pathao-env"
                                    value={pathaoEnv}
                                    onChange={(e) =>
                                      onPathaoEnvChange(e.target.value === 'live' ? 'live' : 'sandbox')
                                    }
                                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                                  >
                                    <option value="sandbox">Test Mode (Sandbox)</option>
                                    <option value="live">Live Merchant</option>
                                  </select>
                                </div>
                                <div>
                                  <label htmlFor="pathao-store-id" className="block font-medium text-[#475569] mb-1">
                                    Pickup Store
                                  </label>
                                  {pickupStores.length > 0 ? (
                                    <select
                                      id="pathao-store-id"
                                      value={pathaoStoreId}
                                      onChange={(e) => onPathaoStoreIdChange(e.target.value)}
                                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                                    >
                                      {pickupStores.map((s) => (
                                        <option key={s.id} value={s.id}>
                                          {s.name} {s.address ? `(${s.address})` : ''}
                                        </option>
                                      ))}
                                    </select>
                                  ) : (
                                    <input
                                      id="pathao-store-id"
                                      type="text"
                                      maxLength={80}
                                      value={pathaoStoreId}
                                      onChange={(e) => onPathaoStoreIdChange(e.target.value)}
                                      placeholder="Click Check Stores after connecting"
                                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                                    />
                                  )}
                                </div>
                                <div>
                                  <label htmlFor="pathao-client-id" className="block font-medium text-[#475569] mb-1">
                                    Client ID
                                  </label>
                                  <input
                                    id="pathao-client-id"
                                    type="text"
                                    maxLength={80}
                                    value={pathaoClientId}
                                    onChange={(e) => onPathaoClientIdChange(e.target.value)}
                                    placeholder={pathaoEnv === 'sandbox' ? 'Optional for test mode' : 'Paste Client ID'}
                                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="pathao-client-secret" className="block font-medium text-[#475569] mb-1">
                                    Client Secret
                                  </label>
                                  <input
                                    id="pathao-client-secret"
                                    type="password"
                                    autoComplete="new-password"
                                    value={pathaoClientSecret}
                                    onChange={(e) => onPathaoClientSecretChange(e.target.value)}
                                    placeholder={pathaoConfigured ? 'Saved (leave blank to keep)' : 'Paste Client Secret'}
                                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="pathao-username" className="block font-medium text-[#475569] mb-1">
                                    Pathao Email
                                  </label>
                                  <input
                                    id="pathao-username"
                                    type="email"
                                    maxLength={160}
                                    value={pathaoUsername}
                                    onChange={(e) => onPathaoUsernameChange(e.target.value)}
                                    placeholder="merchant@yourshop.com"
                                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                                  />
                                </div>
                                <div>
                                  <label htmlFor="pathao-password" className="block font-medium text-[#475569] mb-1">
                                    Pathao Password
                                  </label>
                                  <input
                                    id="pathao-password"
                                    type="password"
                                    autoComplete="new-password"
                                    value={pathaoPassword}
                                    onChange={(e) => onPathaoPasswordChange(e.target.value)}
                                    placeholder={pathaoConfigured ? 'Saved (leave blank to keep)' : 'Enter password'}
                                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                                  />
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center gap-2 pt-1">
                                <button
                                  type="button"
                                  disabled={savingPathao}
                                  onClick={() => onSavePathao(pathaoEnv)}
                                  className="min-h-[36px] px-4 py-1.5 rounded-lg bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] disabled:opacity-50"
                                >
                                  {savingPathao
                                    ? 'Connecting...'
                                    : pathaoEnv === 'sandbox'
                                      ? 'Enable Pathao Test Mode'
                                      : 'Connect Pathao Live'}
                                </button>
                                {isPathaoConnected && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={testingPathao || savingPathao}
                                      onClick={() => void handleTestPathao()}
                                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50"
                                    >
                                      <RefreshCw
                                        className={`w-3.5 h-3.5 text-[#2563EB] ${
                                          testingPathao ? 'animate-spin' : ''
                                        }`}
                                      />
                                      <span>Check Stores</span>
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingPathao}
                                      onClick={onDisconnectPathao}
                                      className="inline-flex items-center gap-1 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:bg-[#F8FAFC] disabled:opacity-50"
                                    >
                                      <Unlink className="w-3.5 h-3.5" />
                                      <span>Turn Off</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          )}
                        </div>
                      )}

                      <div className="flex justify-end pt-1">
                        <button
                          type="button"
                          onClick={() => handleRemoveCourier(courierName)}
                          className="inline-flex items-center gap-1 text-[11px] font-medium text-[#DC2626] hover:underline"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove courier</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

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
        <button
          type="button"
          onClick={onBack}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back: Social Channels</span>
        </button>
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
