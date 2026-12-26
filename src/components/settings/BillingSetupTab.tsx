import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileText,
  QrCode,
  Send,
} from 'lucide-react';
import {
  BillingCycle,
  formatBillingAmount,
  formatPlanPrice,
  PLAN_LIST,
  PlanTier,
  PricingCurrency,
  timestampToMillis,
} from '../../config/plans';
import {
  DEFAULT_PLATFORM_BILLING_CONFIG,
  fetchPlatformBillingConfig,
  fetchStoreInvoices,
  fetchStorePaymentRequests,
  submitPaymentRequest,
} from '../../services/platformBillingService';
import {
  Order,
  PlatformBillingConfig,
  PlatformInvoice,
  PlatformPaymentMethod,
  PlatformPaymentRequest,
  PlatformUsageMonth,
  SalespersonOption,
  StoreProfile,
  TeamInvite,
} from '../../types/socialdesk';
import { getStoreQuotaSummary, QuotaMetric } from '../../utils/planLimits';
import { QrCodePreview } from '../QrCodePreview';

interface BillingSetupTabProps {
  storeId: string;
  store: StoreProfile;
  usage: PlatformUsageMonth | null;
  orders: Order[];
  teamRoster: SalespersonOption[];
  invites: TeamInvite[];
  isDemo?: boolean;
  onShowToast: (msg: string) => void;
}

function formatDateShort(ts: unknown): string {
  const ms = timestampToMillis(ts);
  if (ms === null) return '—';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function paymentMethodLabel(method: PlatformPaymentMethod): string {
  switch (method) {
    case 'esewa':
      return 'eSewa';
    case 'khalti':
      return 'Khalti';
    case 'qr_bank':
      return 'QR / Bank';
    default:
      return 'Other';
  }
}

export const BillingSetupTab: React.FC<BillingSetupTabProps> = ({
  storeId,
  store,
  usage,
  orders,
  teamRoster,
  invites,
  isDemo = false,
  onShowToast,
}) => {
  const defaultCurrency: PricingCurrency = store.currency === 'NPR' ? 'NPR' : 'USD';
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [displayCurrency, setDisplayCurrency] = useState<PricingCurrency>(defaultCurrency);
  const [billingConfig, setBillingConfig] = useState<PlatformBillingConfig>(
    DEFAULT_PLATFORM_BILLING_CONFIG
  );
  const [requests, setRequests] = useState<PlatformPaymentRequest[]>([]);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedUpgradeTier, setSelectedUpgradeTier] = useState<Exclude<
    PlanTier,
    'starter'
  > | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<PlatformPaymentMethod>('qr_bank');
  const [referenceId, setReferenceId] = useState('');
  const [proofUrl, setProofUrl] = useState('');
  const [payerNote, setPayerNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const loadBillingData = useCallback(async () => {
    if (isDemo) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [cfg, reqs, invs] = await Promise.all([
        fetchPlatformBillingConfig(),
        fetchStorePaymentRequests(storeId),
        fetchStoreInvoices(storeId),
      ]);
      setBillingConfig(cfg);
      setRequests(reqs);
      setInvoices(invs);
    } catch {
      // Non-fatal; empty states remain readable
    } finally {
      setLoading(false);
    }
  }, [storeId, isDemo]);

  useEffect(() => {
    void loadBillingData();
  }, [loadBillingData]);

  const quota = getStoreQuotaSummary({
    store,
    usage,
    orders,
    teamRoster,
    invites,
  });

  const quotaRows: QuotaMetric[] = [
    quota.aiDrafts,
    quota.orders,
    quota.seats,
    quota.channels,
  ];

  const handleSubmitProof = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUpgradeTier || submitting) return;
    if (isDemo) {
      onShowToast('Demo workspace — sign in with Google to submit upgrade payments.');
      return;
    }
    const cleanRef = referenceId.trim();
    if (cleanRef.length < 3) {
      setFormError('Enter your transaction / reference ID (at least 3 characters).');
      return;
    }
    if (proofUrl.trim() && !/^https?:\/\//i.test(proofUrl.trim())) {
      setFormError('Receipt URL must start with https:// or http://');
      return;
    }

    setSubmitting(true);
    setFormError(null);
    try {
      await submitPaymentRequest({
        storeId,
        storeName: store.storeName,
        ownerEmail: store.ownerEmail || '',
        requestedTier: selectedUpgradeTier,
        billingCycle,
        currency: displayCurrency,
        paymentMethod,
        referenceId: cleanRef,
        proofUrl: proofUrl.trim() || undefined,
        payerNote: payerNote.trim() || undefined,
      });
      setReferenceId('');
      setProofUrl('');
      setPayerNote('');
      setSelectedUpgradeTier(null);
      await loadBillingData();
      onShowToast('Payment reference submitted! We will verify and activate your plan shortly.');
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Could not submit payment reference.');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingRequest = requests.find((r) => r.status === 'pending');

  return (
    <div className="space-y-5">
      {/* Current Plan Summary & Usage Meters */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <div className="text-xs text-[#64748B] flex flex-wrap items-center gap-1.5">
              <span>Current Plan</span>
              <span aria-hidden="true">·</span>
              <span
                className={
                  quota.effective.isFallbackToStarter || quota.effective.health.health === 'expired'
                    ? 'text-[#DC2626] font-medium'
                    : quota.effective.health.health === 'expiring_soon'
                      ? 'text-[#D97706] font-medium'
                      : 'text-[#16A34A] font-medium'
                }
              >
                {quota.effective.health.label}
              </span>
            </div>
            <h2 className="font-display text-lg font-bold text-[#0F172A] mt-0.5">
              {quota.effective.effectivePlan.name}
              {quota.effective.isFallbackToStarter && (
                <span className="ml-2 text-xs font-normal text-[#64748B]">
                  (previously {quota.effective.rawTier} trial/plan)
                </span>
              )}
            </h2>
          </div>

          <button
            type="button"
            onClick={() => setSelectedUpgradeTier(quota.effective.effectiveTier === 'pro' ? 'pro' : 'growth')}
            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>
              {quota.effective.effectiveTier === 'pro' ? 'Renew Pro Plan' : 'Upgrade / Renew'}
            </span>
          </button>
        </div>

        {(quota.effective.isFallbackToStarter || quota.hasBlocked) && (
          <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div>
              {quota.effective.isFallbackToStarter
                ? 'Your trial or paid period ended, so this store is running on Starter limits. Your order and customer history stay safe—upgrade below to unlock full quotas.'
                : 'One or more monthly plan limits have been reached. Upgrade or renew below to continue without interruptions.'}
            </div>
          </div>
        )}

        <div className="pt-2 border-t border-[#F1F5F9] grid grid-cols-1 sm:grid-cols-2 gap-4">
          {quotaRows.map((row) => {
            const barColor =
              row.state === 'blocked'
                ? 'bg-[#DC2626]'
                : row.state === 'warning'
                  ? 'bg-[#D97706]'
                  : 'bg-[#2563EB]';
            const textColor =
              row.state === 'blocked'
                ? 'text-[#DC2626]'
                : row.state === 'warning'
                  ? 'text-[#D97706]'
                  : 'text-[#0F172A]';
            return (
              <div key={row.key} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#0F172A]">{row.label}</span>
                  <span className={`font-mono tabular-nums font-semibold ${textColor}`}>
                    {row.limit === null ? `${row.used} / Unlimited` : `${row.used} / ${row.limit}`}
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#F1F5F9] overflow-hidden">
                  <div
                    className={`h-full transition-all ${barColor}`}
                    style={{ width: row.limit === null ? '12%' : `${Math.max(row.used > 0 ? 4 : 0, row.pct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-[#64748B]">
                  <span>{row.helper}</span>
                  {row.state === 'blocked' && (
                    <span className="font-semibold text-[#DC2626]">Limit reached</span>
                  )}
                  {row.state === 'warning' && (
                    <span className="font-semibold text-[#D97706]">Near limit</span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Pending Payment Request Notice */}
      {pendingRequest && (
        <section className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs text-[#92400E]">
          <div className="flex items-start gap-2.5">
            <Clock className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
            <div>
              <div className="font-semibold text-[#78350F]">
                Payment verification pending · {pendingRequest.requestedTier.toUpperCase()} ({pendingRequest.billingCycle})
              </div>
              <div className="mt-0.5 font-mono tabular-nums">
                {formatBillingAmount(pendingRequest.amount, pendingRequest.currency)} · Ref: {pendingRequest.referenceId} · Submitted {formatDateShort(pendingRequest.createdAt)}
              </div>
            </div>
          </div>
          <span className="font-medium shrink-0">Awaiting review</span>
        </section>
      )}

      {/* Plan Comparison Matrix */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-bold text-[#0F172A]">
              Compare Plans
            </h3>
            <p className="text-xs text-[#64748B] mt-0.5">
              Annual billing saves 2 months. Switch anytime via manual QR/wallet verification.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(['NPR', 'USD'] as const).map((cur) => (
                <button
                  key={cur}
                  type="button"
                  onClick={() => setDisplayCurrency(cur)}
                  className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    displayCurrency === cur
                      ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {cur}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
              {(['monthly', 'annual'] as const).map((cycle) => (
                <button
                  key={cycle}
                  type="button"
                  onClick={() => setBillingCycle(cycle)}
                  className={`min-h-[30px] px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap cursor-pointer ${
                    billingCycle === cycle
                      ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {cycle === 'monthly' ? 'Monthly' : 'Annual (Save 2 mo)'}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {PLAN_LIST.map((plan) => {
            const isCurrent = quota.effective.effectiveTier === plan.id && !quota.effective.isFallbackToStarter;
            const isSelected = selectedUpgradeTier === plan.id;
            return (
              <div
                key={plan.id}
                className={`rounded-xl border p-4 flex flex-col justify-between gap-4 ${
                  isSelected
                    ? 'border-[#2563EB] bg-[#EFF6FF]/40'
                    : plan.recommended
                      ? 'border-[#BFDBFE] bg-white'
                      : 'border-[#E2E8F0] bg-white'
                }`}
              >
                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between gap-2 text-xs text-[#64748B]">
                      <span className="font-display text-sm font-bold text-[#0F172A]">
                        {plan.name}
                      </span>
                      <span>
                        {isCurrent
                          ? 'Active'
                          : plan.recommended
                            ? 'Recommended'
                            : plan.id === 'starter'
                              ? 'Free fallback'
                              : ''}
                      </span>
                    </div>
                    <div className="mt-1.5 font-mono tabular-nums text-2xl font-bold text-[#0F172A]">
                      {plan.id === 'starter'
                        ? formatBillingAmount(0, displayCurrency)
                        : formatPlanPrice(plan.id, displayCurrency, billingCycle)}
                      <span className="text-xs font-sans font-normal text-[#64748B] ml-1">
                        /{billingCycle === 'annual' ? 'yr' : 'mo'}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                      {plan.tagline}
                    </p>
                  </div>

                  <div className="pt-2.5 border-t border-[#F1F5F9] space-y-1.5 text-xs text-[#334155] font-mono tabular-nums">
                    <div>{plan.entitlements.monthlyAiDraftLimit.toLocaleString()} AI drafts / mo</div>
                    <div>
                      {plan.entitlements.maxMonthlyOrders === null
                        ? 'Unlimited orders / mo'
                        : `${plan.entitlements.maxMonthlyOrders} orders / mo`}
                    </div>
                    <div>{plan.entitlements.maxTeamSeats} team seat{plan.entitlements.maxTeamSeats === 1 ? '' : 's'}</div>
                    <div>
                      {plan.entitlements.maxChannels >= 99
                        ? 'All social channels'
                        : `${plan.entitlements.maxChannels} social channel${plan.entitlements.maxChannels === 1 ? '' : 's'}`}
                    </div>
                  </div>
                </div>

                {plan.id === 'starter' ? (
                  <div className="text-xs font-medium text-[#64748B] pt-2 border-t border-[#F1F5F9]">
                    Default fallback after trial ends
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      if (plan.id === 'growth' || plan.id === 'pro') {
                        setSelectedUpgradeTier(plan.id);
                      }
                      setFormError(null);
                    }}
                    className={`w-full min-h-[38px] px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                      isSelected
                        ? 'bg-[#1D4ED8] text-white'
                        : isCurrent
                          ? 'border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                          : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                    }`}
                  >
                    {isCurrent ? `Renew ${plan.name}` : `Choose ${plan.name}`}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Manual QR / Reference Proof Submission Form */}
      {selectedUpgradeTier && (
        <section className="bg-white border border-[#BFDBFE] rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-display text-sm font-bold text-[#0F172A]">
                Submit Payment Proof · {selectedUpgradeTier === 'pro' ? 'Pro' : 'Growth'} ({billingCycle})
              </h3>
              <p className="text-xs text-[#64748B] mt-0.5">
                Pay exact amount{' '}
                <strong className="font-mono tabular-nums text-[#0F172A]">
                  {formatPlanPrice(selectedUpgradeTier, displayCurrency, billingCycle)}
                </strong>{' '}
                using the platform payment details below, then enter your transaction reference ID.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setSelectedUpgradeTier(null)}
              className="text-xs font-medium text-[#64748B] hover:text-[#0F172A] cursor-pointer"
            >
              Cancel
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5 pt-2 border-t border-[#F1F5F9]">
            <div className="space-y-3">
              <div className="text-xs font-semibold text-[#0F172A] flex items-center gap-1.5">
                <QrCode className="w-3.5 h-3.5 text-[#2563EB]" />
                <span>{billingConfig.paymentLabel || 'SocialDesk AI Subscription'}</span>
              </div>

              {billingConfig.qrPayload ? (
                <div className="inline-block p-2.5 bg-white border border-[#E2E8F0] rounded-lg">
                  <QrCodePreview value={billingConfig.qrPayload} size={156} />
                </div>
              ) : (
                <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#64748B]">
                  Platform QR code is not configured yet. Use eSewa, Khalti, bank details below, or contact support after paying.
                </div>
              )}

              <div className="space-y-1.5 text-xs text-[#334155]">
                {billingConfig.esewaId && (
                  <div className="font-mono tabular-nums">
                    <span className="text-[#64748B] font-sans">eSewa ID: </span>
                    {billingConfig.esewaId}
                  </div>
                )}
                {billingConfig.khaltiId && (
                  <div className="font-mono tabular-nums">
                    <span className="text-[#64748B] font-sans">Khalti ID: </span>
                    {billingConfig.khaltiId}
                  </div>
                )}
                {billingConfig.bankDetails && (
                  <div className="whitespace-pre-wrap text-[#334155]">
                    <span className="text-[#64748B]">Bank Details: </span>
                    {billingConfig.bankDetails}
                  </div>
                )}
                {billingConfig.paymentLinkUrl && (
                  <a
                    href={billingConfig.paymentLinkUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-[#2563EB] font-semibold hover:underline"
                  >
                    <span>Open payment link</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                <p className="text-[11px] text-[#64748B] pt-1 leading-relaxed">
                  {billingConfig.instructions}
                </p>
              </div>
            </div>

            <form onSubmit={(e) => void handleSubmitProof(e)} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Payment Method
                </label>
                <select
                  value={paymentMethod}
                  onChange={(e) => setPaymentMethod(e.target.value as PlatformPaymentMethod)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
                >
                  <option value="qr_bank">Fonepay / Bank QR</option>
                  <option value="esewa">eSewa Transfer</option>
                  <option value="khalti">Khalti Transfer</option>
                  <option value="other">Other Transfer</option>
                </select>
              </div>

              <div>
                <label htmlFor="billing-ref-id" className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Transaction / Reference ID *
                </label>
                <input
                  id="billing-ref-id"
                  type="text"
                  required
                  value={referenceId}
                  onChange={(e) => setReferenceId(e.target.value)}
                  placeholder="e.g. ESW-8923412 or Bank Ref #"
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-mono text-[#0F172A]"
                />
              </div>

              <div>
                <label htmlFor="billing-proof-url" className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Receipt Screenshot URL (optional)
                </label>
                <input
                  id="billing-proof-url"
                  type="url"
                  value={proofUrl}
                  onChange={(e) => setProofUrl(e.target.value)}
                  placeholder="https://drive.google.com/..."
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
                />
              </div>

              <div>
                <label htmlFor="billing-payer-note" className="block text-xs font-semibold text-[#0F172A] mb-1">
                  Note (optional)
                </label>
                <textarea
                  id="billing-payer-note"
                  rows={2}
                  value={payerNote}
                  onChange={(e) => setPayerNote(e.target.value)}
                  placeholder="Sender name or wallet phone number for faster matching"
                  className="w-full px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] resize-none"
                />
              </div>

              {formError && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]">
                  {formError}
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{submitting ? 'Submitting...' : 'Submit Payment Proof'}</span>
              </button>
            </form>
          </div>
        </section>
      )}

      {/* Payment Requests & Invoice History */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2">
          <FileText className="w-4 h-4 text-[#64748B]" />
          <h3 className="font-display text-sm font-bold text-[#0F172A]">
            Invoices &amp; Payment History
          </h3>
        </div>

        {loading ? (
          <div className="space-y-2">
            {[0, 1].map((i) => (
              <div key={i} className="h-9 rounded bg-[#F1F5F9] animate-pulse" />
            ))}
          </div>
        ) : invoices.length === 0 && requests.length === 0 ? (
          <p className="text-xs text-[#64748B]">
            No invoices or payment requests yet. Upgrade above when you&apos;re ready to move beyond Starter limits.
          </p>
        ) : (
          <div className="space-y-4">
            {requests.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                      <th className="py-2 pr-3 font-medium">Date</th>
                      <th className="py-2 pr-3 font-medium">Plan</th>
                      <th className="py-2 pr-3 font-medium">Method / Ref</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      <th className="py-2 text-right font-medium">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {requests.map((r) => (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-mono tabular-nums text-[#475569] whitespace-nowrap">
                          {formatDateShort(r.createdAt)}
                        </td>
                        <td className="py-2.5 pr-3 text-[#0F172A] capitalize whitespace-nowrap">
                          {r.requestedTier} · {r.billingCycle}
                        </td>
                        <td className="py-2.5 pr-3 text-[#475569] font-mono">
                          {paymentMethodLabel(r.paymentMethod)} · {r.referenceId}
                          {r.adminNote && r.status === 'rejected' && (
                            <div className="text-[11px] font-sans text-[#DC2626] mt-0.5">
                              Reason: {r.adminNote}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              r.status === 'approved'
                                ? 'text-[#16A34A]'
                                : r.status === 'rejected'
                                  ? 'text-[#DC2626]'
                                  : 'text-[#D97706]'
                            }`}
                          >
                            {r.status === 'approved' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : r.status === 'rejected' ? (
                              <AlertCircle className="w-3.5 h-3.5" />
                            ) : (
                              <Clock className="w-3.5 h-3.5" />
                            )}
                            <span className="capitalize">{r.status}</span>
                          </span>
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                          {formatBillingAmount(r.amount, r.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {invoices.length > 0 && (
              <div className="pt-3 border-t border-[#F1F5F9] overflow-x-auto">
                <div className="text-[11px] font-semibold text-[#64748B] mb-2">
                  Issued Invoices
                </div>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                      <th className="py-2 pr-3 font-medium">Invoice #</th>
                      <th className="py-2 pr-3 font-medium">Plan Period</th>
                      <th className="py-2 pr-3 font-medium">Ref</th>
                      <th className="py-2 text-right font-medium">Paid</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {invoices.map((inv) => (
                      <tr key={inv.id}>
                        <td className="py-2.5 pr-3 font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                            {inv.invoiceNumber}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3 text-[#475569] font-mono tabular-nums whitespace-nowrap">
                          {formatDateShort(inv.periodStart)} → {formatDateShort(inv.periodEnd)}
                        </td>
                        <td className="py-2.5 pr-3 text-[#475569] font-mono truncate max-w-[180px]">
                          {inv.referenceId}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                          {formatBillingAmount(inv.amount, inv.currency)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
