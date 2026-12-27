import React, { useMemo, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { COURIER_PRESETS, getCourierProviderIdByName } from '../../config/couriers';
import { CourierProviderId, StoreProfile } from '../../types/socialdesk';
import { CourierQuickConnectModal } from './CourierQuickConnectModal';

interface DeliveryProvidersSectionProps {
  storeId: string;
  store: StoreProfile;
  isDemo?: boolean;
  defaultCourier: string;
  enabledCouriers: string[];
  courierContacts: Record<string, string>;
  pathaoActiveEnv: 'sandbox' | 'live';
  pathaoConfigured: boolean;
  onDefaultCourierChange: (val: string) => void;
  onEnabledCouriersChange: (next: string[]) => void;
  onPersistCouriers: (
    nextCouriers: string[],
    nextDefault: string,
    toastMsg?: string
  ) => void | Promise<void>;
  onCourierContactChange: (courierName: string, val: string) => void;
  onPathaoEnvChange: (env: 'sandbox' | 'live') => void;
  onPathaoStoreIdChange: (val: string) => void;
  onPathaoClientIdChange: (val: string) => void;
  onPathaoUsernameChange: (val: string) => void;
  onDisconnectPathao: () => void;
  savingPathao: boolean;
  onCourierPatch: (patch: Partial<StoreProfile>) => void;
  onShowToast: (msg: string) => void;
}

export const DeliveryProvidersSection: React.FC<DeliveryProvidersSectionProps> = ({
  storeId,
  store,
  isDemo = false,
  defaultCourier,
  enabledCouriers,
  pathaoActiveEnv,
  pathaoConfigured,
  onDefaultCourierChange,
  onEnabledCouriersChange,
  onPersistCouriers,
  onPathaoEnvChange,
  onPathaoStoreIdChange,
  onPathaoClientIdChange,
  onPathaoUsernameChange,
  onCourierPatch,
  onShowToast,
}) => {
  const [addingRider, setAddingRider] = useState(false);
  const [newRiderName, setNewRiderName] = useState('');
  const [connectProvider, setConnectProvider] = useState<CourierProviderId | null>(null);

  const customCouriers = useMemo(
    () =>
      enabledCouriers.filter(
        (name) => !COURIER_PRESETS.some((p) => p.name.toLowerCase() === name.toLowerCase())
      ),
    [enabledCouriers]
  );

  const rows = useMemo(
    () => [
      ...COURIER_PRESETS.map((p) => ({
        name: p.name,
        subtitle: p.subtitle,
        providerId: getCourierProviderIdByName(p.name),
        isCustom: false,
      })),
      ...customCouriers.map((name) => ({
        name,
        subtitle: 'Custom local rider',
        providerId: null as CourierProviderId | null,
        isCustom: true,
      })),
    ],
    [customCouriers]
  );

  const isOnByName = (name: string) =>
    enabledCouriers.some((c) => c.toLowerCase() === name.toLowerCase());

  const getApiState = (providerId: CourierProviderId | null) => {
    if (providerId === 'pathao') {
      const connected = Boolean(store.pathaoEnabled || pathaoConfigured);
      const env = (store.pathaoEnv ?? pathaoActiveEnv) === 'live' ? 'Live' : 'Test mode';
      return { connected, label: connected ? env : '' };
    }
    if (providerId === 'ncm') {
      const connected = Boolean(store.ncmEnabled);
      const env = store.ncmEnv === 'live' ? 'Live' : 'Test mode';
      return { connected, label: connected ? env : '' };
    }
    if (providerId === 'upaya') {
      const connected = Boolean(store.upayaEnabled);
      const env = store.upayaEnv === 'live' ? 'Live' : 'Test mode';
      return { connected, label: connected ? env : '' };
    }
    return { connected: false, label: '' };
  };

  const handleToggle = (name: string) => {
    const currentlyOn = isOnByName(name);
    if (currentlyOn) {
      const nextList = enabledCouriers.filter((c) => c.toLowerCase() !== name.toLowerCase());
      const nextDefault =
        defaultCourier.trim().toLowerCase() === name.toLowerCase()
          ? nextList[0] || ''
          : defaultCourier;
      onEnabledCouriersChange(nextList);
      onDefaultCourierChange(nextDefault);
      void onPersistCouriers(nextList, nextDefault, `${name} turned off.`);
    } else {
      if (enabledCouriers.length >= 12) {
        onShowToast('You can enable up to 12 delivery partners.');
        return;
      }
      const nextList = [...enabledCouriers, name];
      const nextDefault = defaultCourier.trim() || name;
      onEnabledCouriersChange(nextList);
      if (!defaultCourier.trim()) onDefaultCourierChange(nextDefault);
      void onPersistCouriers(nextList, nextDefault, `${name} turned on.`);
    }
  };

  const handleAddRider = () => {
    const clean = newRiderName.trim().slice(0, 80);
    if (!clean) return;
    if (isOnByName(clean)) {
      onShowToast(`${clean} is already enabled.`);
      setNewRiderName('');
      setAddingRider(false);
      return;
    }
    if (enabledCouriers.length >= 12) {
      onShowToast('You can add up to 12 delivery partners.');
      return;
    }
    const nextList = [...enabledCouriers, clean];
    const nextDefault = defaultCourier.trim() || clean;
    onEnabledCouriersChange(nextList);
    if (!defaultCourier.trim()) onDefaultCourierChange(nextDefault);
    setNewRiderName('');
    setAddingRider(false);
    void onPersistCouriers(nextList, nextDefault, `${clean} added.`);
  };

  const handleRemoveRider = (name: string) => {
    const nextList = enabledCouriers.filter((c) => c.toLowerCase() !== name.toLowerCase());
    const nextDefault =
      defaultCourier.trim().toLowerCase() === name.toLowerCase()
        ? nextList[0] || ''
        : defaultCourier;
    onEnabledCouriersChange(nextList);
    onDefaultCourierChange(nextDefault);
    void onPersistCouriers(nextList, nextDefault, `${name} removed.`);
  };

  const handleChangeDefault = (nextDefault: string) => {
    onDefaultCourierChange(nextDefault);
    void onPersistCouriers(enabledCouriers, nextDefault, `${nextDefault} set as default.`);
  };

  return (
    <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden text-xs">
      {/* Header */}
      <div className="px-5 py-4 border-b border-[#F1F5F9] flex items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Delivery Partners</h2>
          <p className="text-[12px] text-[#64748B] mt-0.5">
            Turn on the couriers you use. Changes save right away.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAddingRider((prev) => !prev)}
          className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0 transition-colors"
        >
          {addingRider ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          <span>{addingRider ? 'Cancel' : 'Add rider'}</span>
        </button>
      </div>

      {/* Inline Add Custom Rider */}
      {addingRider && (
        <div className="px-5 py-3 border-b border-[#F1F5F9] bg-[#F8FAFC] flex flex-col sm:flex-row gap-2">
          <input
            type="text"
            maxLength={80}
            value={newRiderName}
            onChange={(e) => setNewRiderName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleAddRider();
              }
            }}
            placeholder="Rider or local courier name"
            className="flex-1 min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[12px] text-[#0F172A]"
          />
          <button
            type="button"
            disabled={!newRiderName.trim()}
            onClick={handleAddRider}
            className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0F172A] text-white text-[12px] font-semibold hover:bg-[#1E293B] disabled:opacity-45 whitespace-nowrap shrink-0"
          >
            Add
          </button>
        </div>
      )}

      {/* Flat Provider List */}
      <div className="divide-y divide-[#F1F5F9]">
        {rows.map((row) => {
          const isOn = isOnByName(row.name);
          const api = getApiState(row.providerId);

          return (
            <div
              key={row.name}
              className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F8FAFC]/60 transition-colors"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-baseline gap-x-1.5">
                  <span className="text-[13px] font-medium text-[#0F172A]">{row.name}</span>
                  {row.providerId && api.connected && (
                    <span className="text-[11px] font-medium text-[#15803D]">
                      · Auto-booking ({api.label})
                    </span>
                  )}
                </div>
                <p className="text-[12px] text-[#64748B] truncate mt-0.5">{row.subtitle}</p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {row.providerId && isOn && (
                  <button
                    type="button"
                    onClick={() => setConnectProvider(row.providerId)}
                    className="text-[12px] font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                  >
                    {api.connected ? 'Manage' : 'Connect'}
                  </button>
                )}

                {row.isCustom && (
                  <button
                    type="button"
                    onClick={() => handleRemoveRider(row.name)}
                    aria-label={`Remove ${row.name}`}
                    className="text-[#94A3B8] hover:text-[#DC2626] transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  role="switch"
                  aria-checked={isOn}
                  aria-label={`${isOn ? 'Turn off' : 'Turn on'} ${row.name}`}
                  onClick={() => handleToggle(row.name)}
                  className={`relative inline-flex h-6 w-11 items-center rounded-full shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]/40 ${
                    isOn ? 'bg-[#2563EB]' : 'bg-[#CBD5E1]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow-xs transition-transform ${
                      isOn ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Default Picker (only when 2+ partners are turned on) */}
      {enabledCouriers.length > 1 && (
        <div className="px-5 py-3 border-t border-[#F1F5F9] bg-[#F8FAFC]/70 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <label htmlFor="default-delivery-partner" className="text-[12px] text-[#475569]">
            Default partner for new orders
          </label>
          <select
            id="default-delivery-partner"
            value={defaultCourier || enabledCouriers[0] || ''}
            onChange={(e) => handleChangeDefault(e.target.value)}
            className="sm:w-60 min-h-[36px] px-3 py-1 rounded-lg bg-white border border-[#E2E8F0] text-[12px] font-medium text-[#0F172A]"
          >
            {enabledCouriers.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}

      <CourierQuickConnectModal
        open={Boolean(connectProvider)}
        providerId={connectProvider}
        storeId={storeId}
        store={store}
        isDemo={isDemo}
        onClose={() => setConnectProvider(null)}
        onConnected={(summary, patch) => {
          if (summary.provider === 'pathao') {
            onPathaoEnvChange(summary.env);
            if (summary.locationId) onPathaoStoreIdChange(summary.locationId);
            if (patch.pathaoClientId) onPathaoClientIdChange(patch.pathaoClientId);
            if (patch.pathaoUsername) onPathaoUsernameChange(patch.pathaoUsername);
          }
          onCourierPatch(patch);
        }}
        onDisconnected={(_provider, patch) => {
          onCourierPatch(patch);
        }}
        onShowToast={onShowToast}
      />
    </section>
  );
};
