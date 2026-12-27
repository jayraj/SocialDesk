import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Circle,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Store,
} from 'lucide-react';
import { CurrencyCode } from '../../types/socialdesk';
import { SocialConnector } from './SocialConnector';
import type {
  SocialConnectorProps,
  SocialPageOption,
  SocialWhatsAppOption,
} from './SocialConnector';

const CURRENCIES: CurrencyCode[] = ['NPR', 'USD', 'INR', 'GBP', 'EUR', 'AUD', 'SGD', 'PHP'];

type WizardStep = 1 | 2 | 3;

interface ReadinessSnapshot {
  coreReady?: boolean;
  appUrl?: string;
  domainSource?: string;
  isHttps?: boolean;
  checks?: {
    httpsCanonical?: boolean;
    metaAppIdConfigured?: boolean;
    metaAppSecretConfigured?: boolean;
    metaVerifyTokenConfigured?: boolean;
    metaEncryptionKeyConfigured?: boolean;
    webhookSignatureEnforced?: boolean;
    geminiConfigured?: boolean;
  };
}

interface OnboardingWizardProps {
  storeName: string;
  storeNameError: string;
  onStoreNameChange: (v: string) => void;
  currency: CurrencyCode;
  onCurrencyChange: (v: CurrencyCode) => void;
  shippingFee: number;
  onShippingFeeChange: (v: number) => void;
  outsideValleyShippingFee: number;
  onOutsideValleyShippingFeeChange: (v: number) => void;
  savingStore: boolean;
  hasOriginMismatch: boolean;
  expectedOrigin: string;
  metaConfigured: boolean;
  facebook: SocialConnectorProps['facebook'];
  instagram: SocialConnectorProps['instagram'];
  whatsapp: SocialConnectorProps['whatsapp'];
  availablePages: SocialPageOption[];
  connectedPageIds: string[];
  availablePhones: SocialWhatsAppOption[];
  connectingOAuth: boolean;
  bindingPage: boolean;
  bindingPhone: boolean;
  disconnecting: boolean;
  errorNotice: string | null;
  connectedChannelCount: number;
  onConnectMeta: (opts?: { manage?: boolean }) => void;
  onCancelConnect: () => void;
  onTogglePage: (pageId: string) => void;
  onSelectPage: (pageId: string) => void;
  onSelectPhone: (phoneNumberId: string) => void;
  onDisconnectAll: () => void;
  enabledCouriers?: string[];
  defaultCourier?: string;
  onToggleCourier?: (courierName: string) => void;
  onSaveBasics: () => Promise<boolean>;
  onFinishOnboarding: () => Promise<void>;
}

export const OnboardingWizard: React.FC<OnboardingWizardProps> = ({
  storeName,
  storeNameError,
  onStoreNameChange,
  currency,
  onCurrencyChange,
  shippingFee,
  onShippingFeeChange,
  outsideValleyShippingFee,
  onOutsideValleyShippingFeeChange,
  savingStore,
  hasOriginMismatch,
  expectedOrigin,
  metaConfigured,
  facebook,
  instagram,
  whatsapp,
  availablePages,
  connectedPageIds,
  availablePhones,
  connectingOAuth,
  bindingPage,
  bindingPhone,
  disconnecting,
  errorNotice,
  connectedChannelCount,
  onConnectMeta,
  onCancelConnect,
  onTogglePage,
  onSelectPage,
  onSelectPhone,
  onDisconnectAll,
  enabledCouriers = [],
  defaultCourier = '',
  onToggleCourier,
  onSaveBasics,
  onFinishOnboarding,
}) => {
  const [step, setStep] = useState<WizardStep>(() => {
    if (connectedChannelCount > 0) return 3;
    if (storeName.trim()) return 2;
    return 1;
  });
  const [readiness, setReadiness] = useState<ReadinessSnapshot | null>(null);
  const [checkingReadiness, setCheckingReadiness] = useState(false);

  const loadReadiness = useCallback(async () => {
    setCheckingReadiness(true);
    try {
      const res = await fetch('/api/health/readiness');
      if (res.ok) {
        setReadiness((await res.json()) as ReadinessSnapshot);
      }
    } catch {
      // Non-fatal in preview/offline state
    } finally {
      setCheckingReadiness(false);
    }
  }, []);

  useEffect(() => {
    if (step === 3) {
      void loadReadiness();
    }
  }, [step, loadReadiness]);

  const handleStep1Submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await onSaveBasics();
    if (ok) {
      setStep(2);
    }
  };

  const steps: Array<{ id: WizardStep; title: string; subtitle: string }> = [
    { id: 1, title: 'Shop Basics', subtitle: 'Name & delivery' },
    { id: 2, title: 'Connect Channels', subtitle: 'FB · IG · WhatsApp' },
    { id: 3, title: 'Verify & Launch', subtitle: 'Ready check' },
  ];

  const isStepDone = (id: WizardStep): boolean => {
    if (id === 1) return Boolean(storeName.trim()) && step > 1;
    if (id === 2) return connectedChannelCount > 0;
    return false;
  };

  const fbConnectedCount = facebook?.connected ? Math.max(1, connectedPageIds.length) : 0;
  const igConnected = Boolean(instagram?.connected);
  const waConnected = Boolean(whatsapp?.connected);

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
            Quick Setup · ~2 min
          </div>
          <h1 className="font-display text-lg sm:text-xl font-bold text-[#0F172A] mt-0.5">
            Launch your social shop inbox
          </h1>
          <p className="text-xs text-[#64748B] mt-1">
            Three short steps to start turning Facebook, Instagram &amp; WhatsApp chats into tracked orders. Shipping couriers, eSewa/Khalti, and billing can wait until later.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void onFinishOnboarding()}
          disabled={savingStore || !storeName.trim()}
          className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:underline disabled:opacity-40 whitespace-nowrap shrink-0"
        >
          Skip to Inbox
        </button>
      </div>

      {/* Flat Progress Stepper */}
      <nav
        aria-label="Onboarding progress"
        className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden grid grid-cols-3 divide-x divide-[#E2E8F0]"
      >
        {steps.map((s) => {
          const active = step === s.id;
          const done = isStepDone(s.id);
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => {
                if (s.id > 1 && !storeName.trim()) return;
                setStep(s.id);
              }}
              aria-current={active ? 'step' : undefined}
              className={`px-3 sm:px-4 py-3 text-left transition-colors flex items-center gap-2.5 min-w-0 ${
                active ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
              }`}
            >
              <span
                className={`w-6 h-6 rounded-md font-mono text-xs font-bold flex items-center justify-center shrink-0 ${
                  done
                    ? 'bg-[#16A34A] text-white'
                    : active
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#F1F5F9] text-[#475569]'
                }`}
              >
                {done ? <Check className="w-3.5 h-3.5 stroke-[3]" /> : s.id}
              </span>
              <span className="min-w-0">
                <span
                  className={`block text-xs font-semibold truncate ${
                    active ? 'text-[#1D4ED8]' : 'text-[#0F172A]'
                  }`}
                >
                  {s.title}
                </span>
                <span className="hidden sm:block text-[11px] text-[#64748B] truncate">
                  {s.subtitle}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Step 1: Shop Basics */}
      {step === 1 && (
        <form
          onSubmit={(e) => void handleStep1Submit(e)}
          className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-[#E2E8F0]">
            <h2 className="font-display text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2">
              <Store className="w-4 h-4 text-[#2563EB]" />
              <span>Tell us your shop basics</span>
            </h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Used for AI reply drafts, order totals, and your shareable shop checkout link.
            </p>
          </div>

          <div className="p-5 grid grid-cols-1 sm:grid-cols-12 gap-4 text-xs">
            <div className="sm:col-span-8">
              <label htmlFor="wizard-store-name" className="block font-medium text-[#475569] mb-1">
                Shop Name <span className="text-[#DC2626]">*</span>
              </label>
              <input
                id="wizard-store-name"
                type="text"
                required
                maxLength={80}
                value={storeName}
                onChange={(e) => onStoreNameChange(e.target.value)}
                placeholder="e.g. Lureava Studio"
                className={`w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border text-[#0F172A] ${
                  storeNameError ? 'border-[#DC2626]' : 'border-[#E2E8F0]'
                }`}
              />
              {storeNameError && (
                <p className="mt-1 text-[11px] font-medium text-[#DC2626]">{storeNameError}</p>
              )}
            </div>

            <div className="sm:col-span-4">
              <label htmlFor="wizard-currency" className="block font-medium text-[#475569] mb-1">
                Currency
              </label>
              <select
                id="wizard-currency"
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

            <div className="sm:col-span-6">
              <label htmlFor="wizard-fee-inside" className="block font-medium text-[#475569] mb-1">
                Inside Valley Delivery Fee ({currency})
              </label>
              <input
                id="wizard-fee-inside"
                type="number"
                min={0}
                step="any"
                value={shippingFee}
                onChange={(e) => onShippingFeeChange(Math.max(0, Number(e.target.value) || 0))}
                className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
              />
            </div>

            <div className="sm:col-span-6">
              <label htmlFor="wizard-fee-outside" className="block font-medium text-[#475569] mb-1">
                Outside Valley Delivery Fee ({currency})
              </label>
              <input
                id="wizard-fee-outside"
                type="number"
                min={0}
                step="any"
                value={outsideValleyShippingFee}
                onChange={(e) =>
                  onOutsideValleyShippingFeeChange(Math.max(0, Number(e.target.value) || 0))
                }
                className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono tabular-nums text-[#0F172A]"
              />
            </div>

            {onToggleCourier && (
              <div className="sm:col-span-12 pt-2 border-t border-[#F1F5F9]">
                <div className="flex flex-wrap items-baseline justify-between gap-2 mb-2">
                  <span className="font-medium text-[#475569]">
                    Which couriers do you use? <span className="text-[#64748B] font-normal">(optional)</span>
                  </span>
                  <span className="text-[11px] text-[#64748B]">
                    No API keys needed now — connect later from Dispatch
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  {['Pathao Parcel', 'Nepal Can Move (NCM)', 'Upaya', 'Self Delivery'].map((name) => {
                    const selected = enabledCouriers.some(
                      (c) => c.toLowerCase() === name.toLowerCase()
                    );
                    const isPrimary =
                      defaultCourier.trim().toLowerCase() === name.toLowerCase();
                    return (
                      <button
                        key={name}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onToggleCourier(name)}
                        className={`inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          selected
                            ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                            : 'bg-white border-[#E2E8F0] text-[#475569] hover:border-[#CBD5E1] hover:text-[#0F172A]'
                        }`}
                      >
                        {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                        <span>{name}</span>
                        {selected && isPrimary && (
                          <span className="text-[10px] font-mono opacity-80">· default</span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <span className="text-[11px] text-[#64748B]">
              Step 1 of 3 · You can edit these anytime in Settings
            </span>
            <button
              type="submit"
              disabled={savingStore}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {savingStore ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Saving...</span>
                </>
              ) : (
                <>
                  <span>Continue to Channels</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </form>
      )}

      {/* Step 2: Connect Meta Apps */}
      {step === 2 && (
        <div className="space-y-4">
          {hasOriginMismatch && expectedOrigin && (
            <div className="p-3.5 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] text-xs text-[#92400E] flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="font-semibold">Open the canonical domain before connecting Meta</div>
                <p className="text-[11px] leading-relaxed">
                  Meta OAuth redirects to{' '}
                  <span className="font-mono break-all text-[#0F172A]">{expectedOrigin}</span>.
                  If the popup rejects the redirect URI, open that address directly and reconnect.
                </p>
              </div>
            </div>
          )}

          <SocialConnector
            configured={metaConfigured}
            facebook={facebook}
            instagram={instagram}
            whatsapp={whatsapp}
            availablePages={availablePages}
            connectedPageIds={connectedPageIds}
            availablePhones={availablePhones}
            connecting={connectingOAuth}
            bindingPage={bindingPage}
            bindingPhone={bindingPhone}
            disconnecting={disconnecting}
            errorNotice={errorNotice}
            onConnectMeta={onConnectMeta}
            onCancelConnect={onCancelConnect}
            onTogglePage={onTogglePage}
            onSelectPage={onSelectPage}
            onSelectPhone={onSelectPhone}
            onDisconnectAll={onDisconnectAll}
          />

          <div className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-3.5 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
              {connectedChannelCount === 0 && (
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="w-full sm:w-auto min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
                >
                  I&apos;ll connect later
                </button>
              )}
              <button
                type="button"
                onClick={() => setStep(3)}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] whitespace-nowrap shrink-0"
              >
                <span>Verify &amp; Finish</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Step 3: Verify & Launch */}
      {step === 3 && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-[#16A34A]" />
                <span>Ready to open your Inbox</span>
              </h2>
              <p className="text-xs text-[#64748B] mt-0.5">
                Quick check of your shop details, connected channels, and ordering tools.
              </p>
            </div>
            <button
              type="button"
              onClick={() => void loadReadiness()}
              disabled={checkingReadiness}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#334155] hover:bg-[#F1F5F9] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3 h-3 ${checkingReadiness ? 'animate-spin' : ''}`} />
              <span>Re-check</span>
            </button>
          </div>

          <div className="divide-y divide-[#F1F5F9] text-xs">
            {[
              {
                label: 'Shop Details & Delivery Rates',
                detail: `${storeName.trim() || 'Your Shop'} · ${currency} · ${shippingFee} / ${outsideValleyShippingFee} delivery`,
                ok: Boolean(storeName.trim()),
                status: storeName.trim() ? 'Ready' : 'Needs name',
              },
              {
                label: 'Social Channels (FB · IG · WhatsApp)',
                detail:
                  fbConnectedCount > 0 || igConnected || waConnected
                    ? [
                        fbConnectedCount > 0
                          ? `${fbConnectedCount} FB Page${fbConnectedCount === 1 ? '' : 's'}`
                          : '',
                        igConnected ? 'Instagram linked' : '',
                        waConnected ? 'WhatsApp linked' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Not connected yet — you can connect anytime under Settings → Social Channels',
                ok: fbConnectedCount > 0 || igConnected || waConnected,
                status:
                  fbConnectedCount > 0 || igConnected || waConnected
                    ? 'Connected'
                    : 'Optional now',
              },
              {
                label: 'Inbox & Live Orders Ready',
                detail: readiness?.coreReady
                  ? 'Live messaging, QR payments, and order tracking are online'
                  : 'Your inbox and catalog are ready — finish connecting channels anytime',
                ok: Boolean(readiness?.coreReady ?? storeName.trim()),
                status: !readiness ? 'Checking' : 'Ready',
              },
              {
                label: 'AI Reply Assistant',
                detail: readiness?.checks?.geminiConfigured
                  ? 'Ready to help draft customer replies in your Inbox'
                  : 'You can send replies and create orders manually right away',
                ok: Boolean(readiness?.checks?.geminiConfigured),
                status: !readiness
                  ? 'Checking'
                  : readiness.checks?.geminiConfigured
                    ? 'Active'
                    : 'Optional',
              },
            ].map((row) => (
              <div
                key={row.label}
                className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {row.ok ? (
                    <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                  ) : (
                    <Circle className="w-4 h-4 text-[#94A3B8] shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0">
                    <div className="font-semibold text-[#0F172A]">{row.label}</div>
                    <div className="text-[11px] text-[#64748B] mt-0.5 break-words">{row.detail}</div>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-semibold font-mono tabular-nums whitespace-nowrap shrink-0 ${
                    row.ok ? 'text-[#16A34A]' : 'text-[#64748B]'
                  }`}
                >
                  {row.status}
                </span>
              </div>
            ))}
          </div>

          <div className="px-5 py-3.5 bg-[#F8FAFC] border-t border-[#E2E8F0] flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Channels</span>
            </button>
            <button
              type="button"
              onClick={() => void onFinishOnboarding()}
              disabled={savingStore || !storeName.trim()}
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <span>{savingStore ? 'Opening Inbox...' : 'Open Inbox & Start Selling'}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
