import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Timestamp } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  ExternalLink,
  FileText,
  Mail,
  Pencil,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  XCircle,
} from 'lucide-react';
import {
  computeTrialEndDate,
  DEFAULT_NPR_PER_USD,
  formatBillingAmount,
  formatPlanPrice,
  getCurrentUsageMonthKey,
  getPlanDefinition,
  getSubscriptionHealth,
  PLAN_CATALOG,
  PLAN_LIST,
  PlanStatus,
  PlanTier,
  PricingCurrency,
  SubscriptionHealth,
  timestampToMillis,
} from '../config/plans';
import {
  createPlatformOnboard,
  deletePlatformOnboard,
  fetchAllPlatformAdminNotes,
  fetchAllPlatformOnboards,
  fetchAllStoresForSuperAdmin,
  fetchStoreTeamCountForSuperAdmin,
  updatePlatformOnboard,
  upsertStoreBillingBySuperAdmin,
} from '../services/storeService';
import {
  approvePaymentRequest,
  DEFAULT_PLATFORM_BILLING_CONFIG,
  fetchAllAttributionsForSuperAdmin,
  fetchAllInvoicesForSuperAdmin,
  fetchAllPaymentRequestsForSuperAdmin,
  fetchAllUsageForMonthForSuperAdmin,
  fetchPlatformBillingConfig,
  rejectPaymentRequest,
  savePlatformBillingConfig,
} from '../services/platformBillingService';
import {
  CurrencyCode,
  PlatformAdminNote,
  PlatformAttribution,
  PlatformBillingConfig,
  PlatformInvoice,
  PlatformOnboard,
  PlatformPaymentRequest,
  PlatformUsageMonth,
  StoreProfile,
} from '../types/socialdesk';
import { ResponsiveSheet } from './ui/ResponsiveSheet';
import { BetaValidationKitModal } from './admin/BetaValidationKitModal';

function safeExternalUrl(raw?: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

interface SuperAdminViewProps {
  adminEmail: string;
  currentStoreId: string | null;
  onCurrentStoreUpdated?: (store: StoreProfile) => void;
  onShowToast: (msg: string) => void;
}

type StatusFilterOption = 'all' | 'needs_renewal' | 'expiring_soon' | PlanStatus;
type OnboardPreset =
  | 'trial_14'
  | 'trial_30'
  | 'paid_30'
  | 'paid_365'
  | 'free_forever';

const STORE_CURRENCIES: CurrencyCode[] = [
  'NPR',
  'USD',
  'INR',
  'GBP',
  'EUR',
  'AUD',
  'SGD',
  'PHP',
];

function toDateInputValue(ts: unknown): string {
  const ms = timestampToMillis(ts);
  if (ms === null) return '';
  const d = new Date(ms);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function dateInputToEndOfDayDate(val: string): Date | null {
  const trimmed = val.trim();
  if (!trimmed) return null;
  const parsed = new Date(`${trimmed}T23:59:59`);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function formatShortDate(ts: unknown): string {
  const ms = timestampToMillis(ts);
  if (ms === null) return '—';
  return new Date(ms).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function summarizeChannels(store: StoreProfile): string {
  const items: string[] = [];
  if (store.metaPageName || store.metaPageId) items.push('FB');
  if (store.metaIgUsername) items.push('IG');
  if (store.waDisplayPhone || store.waPhoneNumberId) items.push('WA');
  if (store.esewaEnabled) items.push('eSewa');
  if (store.khaltiEnabled) items.push('Khalti');
  if (items.length === 0) {
    return store.setupCompleted ? 'Manual / QR' : 'Setup pending';
  }
  return items.join(' · ');
}

function healthDotClass(health: SubscriptionHealth): string {
  switch (health) {
    case 'suspended':
    case 'expired':
      return 'bg-[#DC2626]';
    case 'past_due':
    case 'expiring_soon':
      return 'bg-[#D97706]';
    case 'healthy':
    default:
      return 'bg-[#059669]';
  }
}

function healthTextClass(health: SubscriptionHealth): string {
  switch (health) {
    case 'suspended':
    case 'expired':
      return 'text-[#B91C1C]';
    case 'past_due':
    case 'expiring_soon':
      return 'text-[#B45309]';
    case 'healthy':
    default:
      return 'text-[#047857]';
  }
}

function buildRenewalMailto(shop: StoreProfile, healthLabel: string): string {
  const email = (shop.ownerEmail ?? '').trim();
  const planName = getPlanDefinition(shop.planTier).name;
  const subject = `Renewal Reminder: ${shop.storeName} (${planName} Plan)`;
  const body = [
    `Hi ${shop.ownerDisplayName || 'there'},`,
    '',
    `Your SocialDesk AI subscription for "${shop.storeName}" (${planName} plan) has status: ${healthLabel}.`,
    'Reply to this email or send payment confirmation so we can extend your plan without interrupting your inbox, auto-replies, or team seats.',
    '',
    'Thank you,',
    'SocialDesk AI Support',
  ].join('\n');
  return `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function buildOnboardInviteMailto(onboard: PlatformOnboard, appOrigin: string): string {
  const planName = getPlanDefinition(onboard.planTier).name;
  const subject = `Your SocialDesk AI Shop "${onboard.shopName}" is Ready`;
  const body = [
    `Hi ${onboard.ownerName || 'there'},`,
    '',
    `Your SocialDesk AI workspace for "${onboard.shopName}" has been pre-configured on the ${planName} tier (${onboard.planStatus === 'trialing' ? 'Trial' : 'Active'}).`,
    `Open ${appOrigin || 'the app'} and sign in with Google using ${onboard.ownerEmail} to activate your storefront automatically.`,
    '',
    'Best,',
    'SocialDesk AI Team',
  ].join('\n');
  return `mailto:${encodeURIComponent(onboard.ownerEmail)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

export const SuperAdminView: React.FC<SuperAdminViewProps> = ({
  adminEmail,
  currentStoreId,
  onCurrentStoreUpdated,
  onShowToast,
}) => {
  const [stores, setStores] = useState<StoreProfile[]>([]);
  const [notesMap, setNotesMap] = useState<Record<string, PlatformAdminNote>>({});
  const [onboards, setOnboards] = useState<PlatformOnboard[]>([]);
  const [usageMap, setUsageMap] = useState<Map<string, PlatformUsageMonth>>(new Map());
  const [paymentRequests, setPaymentRequests] = useState<PlatformPaymentRequest[]>([]);
  const [invoices, setInvoices] = useState<PlatformInvoice[]>([]);
  const [attributionMap, setAttributionMap] = useState<Map<string, PlatformAttribution>>(
    new Map()
  );
  const [billingConfig, setBillingConfig] = useState<PlatformBillingConfig>(
    DEFAULT_PLATFORM_BILLING_CONFIG
  );
  const [billingQueueTab, setBillingQueueTab] = useState<'requests' | 'invoices'>('requests');
  const [processingReqId, setProcessingReqId] = useState<string | null>(null);
  const [rejectingRequest, setRejectingRequest] = useState<PlatformPaymentRequest | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Platform Billing QR Config Sheet
  const [qrConfigOpen, setQrConfigOpen] = useState(false);
  const [cfgLabel, setCfgLabel] = useState(DEFAULT_PLATFORM_BILLING_CONFIG.paymentLabel);
  const [cfgQrPayload, setCfgQrPayload] = useState('');
  const [cfgPaymentLinkUrl, setCfgPaymentLinkUrl] = useState('');
  const [cfgEsewaId, setCfgEsewaId] = useState('');
  const [cfgKhaltiId, setCfgKhaltiId] = useState('');
  const [cfgBankDetails, setCfgBankDetails] = useState('');
  const [cfgInstructions, setCfgInstructions] = useState(
    DEFAULT_PLATFORM_BILLING_CONFIG.instructions
  );
  const [cfgNprPerUsd, setCfgNprPerUsd] = useState(String(DEFAULT_NPR_PER_USD));
  const [savingCfg, setSavingCfg] = useState(false);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [currency, setCurrency] = useState<PricingCurrency>('NPR');

  const [searchQuery, setSearchQuery] = useState('');
  const [planFilter, setPlanFilter] = useState<'all' | PlanTier>('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilterOption>('all');

  // Manage Shop Sheet State
  const [editingStore, setEditingStore] = useState<StoreProfile | null>(null);
  const [manageNotice, setManageNotice] = useState<string | null>(null);
  const [teamSeatCount, setTeamSeatCount] = useState<number | null>(null);
  const [draftTier, setDraftTier] = useState<PlanTier>('starter');
  const [draftStatus, setDraftStatus] = useState<PlanStatus>('active');
  const [draftTrialDate, setDraftTrialDate] = useState('');
  const [draftPlanExpiryDate, setDraftPlanExpiryDate] = useState('');
  const [draftNotes, setDraftNotes] = useState('');
  const [confirmSuspend, setConfirmSuspend] = useState(false);
  const [saving, setSaving] = useState(false);

  // Onboard Customer Sheet State
  const [onboardSheetOpen, setOnboardSheetOpen] = useState(false);
  const [editingOnboard, setEditingOnboard] = useState<PlatformOnboard | null>(null);
  const [obShopName, setObShopName] = useState('');
  const [obOwnerEmail, setObOwnerEmail] = useState('');
  const [obOwnerName, setObOwnerName] = useState('');
  const [obOwnerPhone, setObOwnerPhone] = useState('');
  const [obCurrency, setObCurrency] = useState<CurrencyCode>('NPR');
  const [obTier, setObTier] = useState<PlanTier>('growth');
  const [obPreset, setObPreset] = useState<OnboardPreset>('trial_14');
  const [obExpiryDate, setObExpiryDate] = useState(() =>
    toDateInputValue(computeTrialEndDate(14))
  );
  const [obNotes, setObNotes] = useState('');
  const [savingOnboard, setSavingOnboard] = useState(false);
  const [betaKitOpen, setBetaKitOpen] = useState(false);

  const loadDirectory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    const monthKey = getCurrentUsageMonthKey();
    try {
      const [
        allStores,
        allNotes,
        allOnboards,
        allUsage,
        allRequests,
        allInvoices,
        allAttributions,
        bConfig,
      ] = await Promise.all([
        fetchAllStoresForSuperAdmin(),
        fetchAllPlatformAdminNotes(),
        fetchAllPlatformOnboards().catch(() => [] as PlatformOnboard[]),
        fetchAllUsageForMonthForSuperAdmin(monthKey).catch(
          () => new Map<string, PlatformUsageMonth>()
        ),
        fetchAllPaymentRequestsForSuperAdmin().catch(() => [] as PlatformPaymentRequest[]),
        fetchAllInvoicesForSuperAdmin().catch(() => [] as PlatformInvoice[]),
        fetchAllAttributionsForSuperAdmin().catch(() => new Map<string, PlatformAttribution>()),
        fetchPlatformBillingConfig(),
      ]);
      setStores(allStores);
      setNotesMap(allNotes);
      setOnboards(allOnboards);
      setUsageMap(allUsage);
      setPaymentRequests(allRequests);
      setInvoices(allInvoices);
      setAttributionMap(allAttributions);
      setBillingConfig(bConfig);
    } catch (err: unknown) {
      setLoadError(
        err instanceof Error ? err.message : 'Unable to load tenant shops.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const openQrConfigSheet = () => {
    setCfgLabel(billingConfig.paymentLabel);
    setCfgQrPayload(billingConfig.qrPayload);
    setCfgPaymentLinkUrl(billingConfig.paymentLinkUrl);
    setCfgEsewaId(billingConfig.esewaId);
    setCfgKhaltiId(billingConfig.khaltiId);
    setCfgBankDetails(billingConfig.bankDetails);
    setCfgInstructions(billingConfig.instructions);
    setCfgNprPerUsd(String(billingConfig.nprPerUsd || DEFAULT_NPR_PER_USD));
    setQrConfigOpen(true);
  };

  const handleSaveQrConfig = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setSavingCfg(true);
    try {
      await savePlatformBillingConfig({
        paymentLabel: cfgLabel,
        qrPayload: cfgQrPayload,
        paymentLinkUrl: cfgPaymentLinkUrl,
        esewaId: cfgEsewaId,
        khaltiId: cfgKhaltiId,
        bankDetails: cfgBankDetails,
        instructions: cfgInstructions,
        nprPerUsd: Number(cfgNprPerUsd) || DEFAULT_NPR_PER_USD,
        adminEmail,
      });
      await loadDirectory();
      setQrConfigOpen(false);
      onShowToast('Saved platform billing QR & payment details.');
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not save billing config.'
      );
    } finally {
      setSavingCfg(false);
    }
  };

  const handleApproveRequest = async (req: PlatformPaymentRequest) => {
    const targetStore = stores.find((s) => s.id === req.storeId);
    setProcessingReqId(req.id);
    try {
      const result = await approvePaymentRequest({
        request: req,
        currentPlanExpiresAt: targetStore?.planExpiresAt,
        nprPerUsd: billingConfig.nprPerUsd || DEFAULT_NPR_PER_USD,
        adminEmail,
      });
      await loadDirectory();
      if (targetStore && currentStoreId === targetStore.id && onCurrentStoreUpdated) {
        onCurrentStoreUpdated({
          ...targetStore,
          planTier: req.requestedTier,
          planStatus: 'active',
          trialEndsAt: null,
          planExpiresAt: Timestamp.fromDate(result.periodEnd),
        });
      }
      onShowToast(
        `Approved ${req.storeName} (${result.invoiceNumber}) through ${formatShortDate(
          result.periodEnd.getTime()
        )}.`
      );
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not approve payment request.'
      );
    } finally {
      setProcessingReqId(null);
    }
  };

  const handleConfirmRejectRequest = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!rejectingRequest) return;
    if (!rejectReason.trim()) {
      onShowToast('Enter a short reason before rejecting.');
      return;
    }
    setProcessingReqId(rejectingRequest.id);
    try {
      await rejectPaymentRequest({
        requestId: rejectingRequest.id,
        adminEmail,
        adminNote: rejectReason.trim(),
      });
      setRejectingRequest(null);
      setRejectReason('');
      await loadDirectory();
      onShowToast(`Rejected payment request for ${rejectingRequest.storeName}.`);
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not reject payment request.'
      );
    } finally {
      setProcessingReqId(null);
    }
  };

  useEffect(() => {
    void loadDirectory();
  }, [loadDirectory]);

  const claimedOnboardByStoreId = useMemo(() => {
    const map: Record<string, PlatformOnboard> = {};
    for (const o of onboards) {
      if (o.status === 'claimed' && o.claimedStoreId) {
        map[o.claimedStoreId] = o;
      }
    }
    return map;
  }, [onboards]);

  const pendingOnboards = useMemo(
    () => onboards.filter((o) => o.status === 'pending'),
    [onboards]
  );

  const openManageSheet = (
    shop: StoreProfile,
    options?: { presetRenewMonth?: boolean }
  ) => {
    const tier = getPlanDefinition(shop.planTier).id;
    const status: PlanStatus = shop.planStatus ?? 'active';
    const existingNote = notesMap[shop.id]?.internalNotes ?? '';
    const claimedNote = claimedOnboardByStoreId[shop.id]?.internalNotes ?? '';

    setEditingStore(shop);
    setDraftTier(tier);
    setDraftNotes(existingNote || claimedNote);
    setTeamSeatCount(null);

    if (options?.presetRenewMonth) {
      const baseMs = Math.max(
        Date.now(),
        timestampToMillis(shop.planExpiresAt) ?? 0
      );
      setDraftStatus('active');
      setDraftTrialDate('');
      setDraftPlanExpiryDate(toDateInputValue(computeTrialEndDate(30, baseMs)));
      setConfirmSuspend(false);
      setManageNotice(
        'Staged +1 month paid renewal. Confirm the plan tier below and click Save Shop Settings.'
      );
    } else {
      setDraftStatus(status);
      setDraftTrialDate(toDateInputValue(shop.trialEndsAt));
      setDraftPlanExpiryDate(toDateInputValue(shop.planExpiresAt));
      setConfirmSuspend(status === 'suspended');
      setManageNotice(null);
    }

    void fetchStoreTeamCountForSuperAdmin(shop.id).then((count) => {
      setTeamSeatCount(count);
    });
  };

  const handleSaveShop = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!editingStore) return;
    if (
      draftStatus === 'suspended' &&
      editingStore.planStatus !== 'suspended' &&
      !confirmSuspend
    ) {
      onShowToast('Confirm shop suspension before saving.');
      return;
    }

    setSaving(true);
    try {
      const trialEndsAt = dateInputToEndOfDayDate(draftTrialDate);
      const planExpiresAt = dateInputToEndOfDayDate(draftPlanExpiryDate);

      await upsertStoreBillingBySuperAdmin({
        storeId: editingStore.id,
        planTier: draftTier,
        planStatus: draftStatus,
        trialEndsAt,
        planExpiresAt,
        internalNotes: draftNotes,
        adminEmail,
      });

      await loadDirectory();
      if (currentStoreId === editingStore.id && onCurrentStoreUpdated) {
        onCurrentStoreUpdated({
          ...editingStore,
          planTier: draftTier,
          planStatus: draftStatus,
          trialEndsAt: trialEndsAt ? Timestamp.fromDate(trialEndsAt) : null,
          planExpiresAt: planExpiresAt ? Timestamp.fromDate(planExpiresAt) : null,
        });
      }
      setEditingStore(null);
      setManageNotice(null);
      onShowToast(`Updated subscription for ${editingStore.storeName}.`);
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not update shop subscription.'
      );
    } finally {
      setSaving(false);
    }
  };

  const applyOnboardPreset = (preset: OnboardPreset) => {
    setObPreset(preset);
    if (preset === 'trial_14') {
      if (obTier === 'starter') setObTier('growth');
      setObExpiryDate(toDateInputValue(computeTrialEndDate(14)));
    } else if (preset === 'trial_30') {
      if (obTier === 'starter') setObTier('growth');
      setObExpiryDate(toDateInputValue(computeTrialEndDate(30)));
    } else if (preset === 'paid_30') {
      if (obTier === 'starter') setObTier('growth');
      setObExpiryDate(toDateInputValue(computeTrialEndDate(30)));
    } else if (preset === 'paid_365') {
      if (obTier === 'starter') setObTier('growth');
      setObExpiryDate(toDateInputValue(computeTrialEndDate(365)));
    } else {
      setObTier('starter');
      setObExpiryDate('');
    }
  };

  const openCreateOnboardSheet = () => {
    setEditingOnboard(null);
    setObShopName('');
    setObOwnerEmail('');
    setObOwnerName('');
    setObOwnerPhone('');
    setObCurrency('NPR');
    setObTier('growth');
    setObPreset('trial_14');
    setObExpiryDate(toDateInputValue(computeTrialEndDate(14)));
    setObNotes('');
    setOnboardSheetOpen(true);
  };

  const openEditOnboardSheet = (onboard: PlatformOnboard) => {
    setEditingOnboard(onboard);
    setObShopName(onboard.shopName);
    setObOwnerEmail(onboard.ownerEmail);
    setObOwnerName(onboard.ownerName ?? '');
    setObOwnerPhone(onboard.ownerPhone ?? '');
    setObCurrency(onboard.currency);
    setObTier(onboard.planTier);
    const hasTrial = onboard.planStatus === 'trialing';
    setObPreset(
      hasTrial
        ? 'trial_14'
        : onboard.planTier === 'starter' && !onboard.planExpiresAt
          ? 'free_forever'
          : 'paid_30'
    );
    setObExpiryDate(
      toDateInputValue(hasTrial ? onboard.trialEndsAt : onboard.planExpiresAt)
    );
    setObNotes(onboard.internalNotes ?? '');
    setOnboardSheetOpen(true);
  };

  const handleSaveOnboard = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const cleanEmail = obOwnerEmail.trim().toLowerCase();
    const cleanShop = obShopName.trim();
    if (!cleanShop) {
      onShowToast('Enter the customer shop name.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      onShowToast('Enter the owner Google sign-in email.');
      return;
    }

    const alreadyRegistered = stores.some(
      (s) => (s.ownerEmail ?? '').trim().toLowerCase() === cleanEmail
    );
    if (!editingOnboard && alreadyRegistered) {
      onShowToast('This owner already has a registered shop — manage it in the table below.');
      return;
    }

    const isTrialPreset = obPreset === 'trial_14' || obPreset === 'trial_30';
    const planStatus: 'active' | 'trialing' = isTrialPreset ? 'trialing' : 'active';
    const parsedEnd = dateInputToEndOfDayDate(obExpiryDate);
    const trialEndsAt = isTrialPreset ? parsedEnd : null;
    const planExpiresAt = !isTrialPreset && obPreset !== 'free_forever' ? parsedEnd : null;

    setSavingOnboard(true);
    try {
      if (editingOnboard) {
        await updatePlatformOnboard(editingOnboard.id, {
          shopName: cleanShop,
          ownerEmail: cleanEmail,
          ownerName: obOwnerName,
          ownerPhone: obOwnerPhone,
          currency: obCurrency,
          planTier: obTier,
          planStatus,
          trialEndsAt,
          planExpiresAt,
          internalNotes: obNotes,
        });
        onShowToast(`Updated onboarding for ${cleanShop}.`);
      } else {
        await createPlatformOnboard({
          shopName: cleanShop,
          ownerEmail: cleanEmail,
          ownerName: obOwnerName,
          ownerPhone: obOwnerPhone,
          currency: obCurrency,
          planTier: obTier,
          planStatus,
          trialEndsAt,
          planExpiresAt,
          internalNotes: obNotes,
          adminEmail,
        });
        onShowToast(
          `Onboarded ${cleanShop}. Share the app link so ${cleanEmail} can sign in.`
        );
      }

      setOnboardSheetOpen(false);
      setEditingOnboard(null);
      await loadDirectory();
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Unable to save customer onboarding.'
      );
    } finally {
      setSavingOnboard(false);
    }
  };

  const handleRevokeOnboard = async (onboard: PlatformOnboard) => {
    try {
      await deletePlatformOnboard(onboard.id);
      onShowToast(`Removed pending onboarding for ${onboard.shopName}.`);
      await loadDirectory();
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not remove onboarding record.'
      );
    }
  };

  const copySignInLink = async (onboard: PlatformOnboard) => {
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';
    const text = `Hi ${onboard.ownerName || onboard.shopName}, sign in at ${origin} using your Google account (${onboard.ownerEmail}) to open your ${getPlanDefinition(onboard.planTier).name} shop workspace.`;
    try {
      await navigator.clipboard.writeText(text);
      onShowToast(`Copied onboarding message for ${onboard.shopName}.`);
    } catch {
      onShowToast(origin || 'Copy link failed.');
    }
  };

  const pendingRequestsCount = useMemo(
    () => paymentRequests.filter((r) => r.status === 'pending').length,
    [paymentRequests]
  );

  const stats = useMemo(() => {
    let activePaid = 0;
    let trialingCount = 0;
    let needsRenewalCount = 0;
    let expiringSoonCount = 0;
    let mrrNpr = 0;
    let mrrUsd = 0;
    let totalAiDrafts = 0;
    let totalAiCostUsd = 0;

    for (const s of stores) {
      const tier = getPlanDefinition(s.planTier).id;
      const status: PlanStatus = s.planStatus ?? 'active';
      const healthSummary = getSubscriptionHealth(s);

      if (
        tier !== 'starter' &&
        status === 'active' &&
        healthSummary.health !== 'expired'
      ) {
        activePaid += 1;
        mrrNpr += PLAN_CATALOG[tier].priceNpr;
        mrrUsd += PLAN_CATALOG[tier].priceUsd;
      } else if (status === 'trialing' && healthSummary.health !== 'expired') {
        trialingCount += 1;
      }

      if (healthSummary.health === 'expired' || healthSummary.health === 'past_due') {
        needsRenewalCount += 1;
      } else if (healthSummary.health === 'expiring_soon') {
        expiringSoonCount += 1;
      }
    }

    usageMap.forEach((u) => {
      totalAiDrafts += Math.max(0, Number(u.aiDraftsCount) || 0);
      totalAiCostUsd += Math.max(0, Number(u.estimatedAiCostUsd) || 0);
    });

    const funnelDenom = activePaid + trialingCount;
    const trialToPaidPct =
      funnelDenom > 0 ? Math.round((activePaid / funnelDenom) * 100) : 0;
    const aiCostPctOfMrr =
      mrrUsd > 0 ? Math.round((totalAiCostUsd / mrrUsd) * 1000) / 10 : null;

    return {
      total: stores.length,
      activePaid,
      trialingCount,
      trialToPaidPct,
      needsRenewalCount,
      expiringSoonCount,
      totalAiDrafts,
      totalAiCostUsd,
      aiCostPctOfMrr,
      mrrDisplay:
        currency === 'NPR'
          ? `Rs ${mrrNpr.toLocaleString('en-US')}`
          : `$${mrrUsd.toLocaleString('en-US')}`,
    };
  }, [stores, currency, usageMap]);

  const filteredStores = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = stores.filter((s) => {
      const tier = getPlanDefinition(s.planTier).id;
      const status: PlanStatus = s.planStatus ?? 'active';
      const health = getSubscriptionHealth(s).health;

      if (planFilter !== 'all' && tier !== planFilter) return false;
      if (statusFilter === 'needs_renewal') {
        if (health !== 'expired' && health !== 'past_due') return false;
      } else if (statusFilter === 'expiring_soon') {
        if (health !== 'expiring_soon') return false;
      } else if (statusFilter !== 'all' && status !== statusFilter) {
        return false;
      }
      if (!q) return true;

      return (
        s.storeName.toLowerCase().includes(q) ||
        (s.ownerEmail ?? '').toLowerCase().includes(q) ||
        (s.ownerDisplayName ?? '').toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q)
      );
    });

    // Surface expired / past_due / expiring_soon first so renewals never hide at the bottom
    const priority = (shop: StoreProfile): number => {
      const h = getSubscriptionHealth(shop).health;
      if (h === 'expired') return 0;
      if (h === 'past_due') return 1;
      if (h === 'expiring_soon') return 2;
      if (h === 'suspended') return 4;
      return 3;
    };

    return [...list].sort((a, b) => priority(a) - priority(b));
  }, [stores, searchQuery, planFilter, statusFilter]);

  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      {/* Header Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#2563EB]" />
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-[#0F172A]">
              Platform Admin
            </h1>
          </div>
          <p className="text-xs text-[#64748B] mt-0.5">
            Monitor active &amp; expired subscriptions, process renewals, and onboard new shop owners.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <div
            role="group"
            aria-label="Revenue currency view"
            className="inline-flex items-center p-0.5 rounded-lg border border-[#E2E8F0] bg-white"
          >
            {(['NPR', 'USD'] as const).map((cur) => (
              <button
                key={cur}
                type="button"
                aria-pressed={currency === cur}
                onClick={() => setCurrency(cur)}
                className={`min-h-[34px] px-2.5 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                  currency === cur
                    ? 'bg-[#0F172A] text-white'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {cur}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadDirectory()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>

          <button
            type="button"
            onClick={openQrConfigSheet}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
          >
            <QrCode className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>Billing QR</span>
          </button>

          <button
            type="button"
            onClick={() => setBetaKitOpen(true)}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
          >
            <FileText className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>5-Shop Beta Kit</span>
          </button>

          <button
            type="button"
            onClick={openCreateOnboardSheet}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Onboard Shop</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        <button
          type="button"
          onClick={() => setStatusFilter('all')}
          className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
            statusFilter === 'all'
              ? 'border-[#CBD5E1]'
              : 'border-[#E2E8F0] hover:border-[#CBD5E1]'
          }`}
        >
          <div className="text-[11px] font-medium text-[#64748B]">Total Shops</div>
          <div className="font-display text-2xl font-bold font-mono tabular-nums text-[#0F172A] mt-1">
            {stats.total}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1 font-mono tabular-nums">
            {pendingOnboards.length > 0
              ? `+${pendingOnboards.length} awaiting login`
              : `${stats.trialingCount} active trial`}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'needs_renewal' ? 'all' : 'needs_renewal'
            )
          }
          className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
            statusFilter === 'needs_renewal'
              ? 'border-[#DC2626] bg-[#FEF2F2]/40'
              : 'border-[#E2E8F0] hover:border-[#FCA5A5]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#64748B]">
            <span>Expired / Renew</span>
            {stats.needsRenewalCount > 0 && (
              <span className="w-2 h-2 rounded-full bg-[#DC2626]" />
            )}
          </div>
          <div
            className={`font-display text-2xl font-bold font-mono tabular-nums mt-1 ${
              stats.needsRenewalCount > 0 ? 'text-[#B91C1C]' : 'text-[#0F172A]'
            }`}
          >
            {stats.needsRenewalCount}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">
            Expired or past due
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter((prev) =>
              prev === 'expiring_soon' ? 'all' : 'expiring_soon'
            )
          }
          className={`text-left bg-white border rounded-xl p-4 transition-colors cursor-pointer ${
            statusFilter === 'expiring_soon'
              ? 'border-[#D97706] bg-[#FFFBEB]/50'
              : 'border-[#E2E8F0] hover:border-[#FCD34D]'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-[#64748B]">
            <span>Expiring ≤5 Days</span>
            {stats.expiringSoonCount > 0 && (
              <Clock className="w-3.5 h-3.5 text-[#D97706]" />
            )}
          </div>
          <div
            className={`font-display text-2xl font-bold font-mono tabular-nums mt-1 ${
              stats.expiringSoonCount > 0 ? 'text-[#B45309]' : 'text-[#0F172A]'
            }`}
          >
            {stats.expiringSoonCount}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1">
            Trials &amp; plans ending
          </div>
        </button>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="text-[11px] font-medium text-[#64748B]">
            MRR ({currency})
          </div>
          <div className="font-display text-2xl font-bold font-mono tabular-nums text-[#0F172A] mt-1">
            {stats.mrrDisplay}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1 font-mono tabular-nums">
            {stats.activePaid} paid · {stats.trialToPaidPct}% trial→paid
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] font-medium text-[#64748B]">
            Est. AI Cost ({getCurrentUsageMonthKey()})
          </div>
          <div className="font-display text-2xl font-bold font-mono tabular-nums text-[#0F172A] mt-1">
            ${stats.totalAiCostUsd.toFixed(3)}
          </div>
          <div className="text-[11px] text-[#64748B] mt-1 font-mono tabular-nums">
            {stats.totalAiDrafts} drafts
            {stats.aiCostPctOfMrr !== null ? ` · ${stats.aiCostPctOfMrr}% of MRR` : ''}
          </div>
        </div>
      </div>

      {/* Payment Requests & Invoices Queue */}
      <section
        aria-label="Manual payment requests and invoices"
        className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[#0F172A]">
              Billing Queue &amp; Invoices
              {pendingRequestsCount > 0 ? ` (${pendingRequestsCount} pending)` : ''}
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Verify manual QR, eSewa, Khalti, or bank proofs to activate plans and issue immutable invoices.
            </p>
          </div>
          <div
            role="group"
            aria-label="Billing queue tab"
            className="inline-flex items-center p-0.5 rounded-lg border border-[#E2E8F0] bg-white self-start sm:self-auto"
          >
            <button
              type="button"
              onClick={() => setBillingQueueTab('requests')}
              className={`min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                billingQueueTab === 'requests'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Requests ({paymentRequests.length})
            </button>
            <button
              type="button"
              onClick={() => setBillingQueueTab('invoices')}
              className={`min-h-[30px] px-2.5 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                billingQueueTab === 'invoices'
                  ? 'bg-[#0F172A] text-white'
                  : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              Invoices ({invoices.length})
            </button>
          </div>
        </div>

        {billingQueueTab === 'requests' ? (
          paymentRequests.length === 0 ? (
            <div className="px-4 py-5 text-xs text-[#64748B]">
              No manual payment requests submitted yet. Merchants submit proofs from Settings → Billing &amp; Plan.
            </div>
          ) : (
            <div className="divide-y divide-[#F1F5F9]">
              {paymentRequests.slice(0, 20).map((req) => {
                const isPending = req.status === 'pending';
                const proofHref = safeExternalUrl(req.proofUrl);
                const busy = processingReqId === req.id;
                return (
                  <div
                    key={req.id}
                    className="px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-semibold text-[#0F172A]">{req.storeName}</span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className="font-mono tabular-nums text-[#2563EB] font-semibold">
                          {getPlanDefinition(req.requestedTier).name} ({req.billingCycle})
                        </span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span className="font-mono tabular-nums text-[#0F172A] font-semibold">
                          {formatBillingAmount(req.amount, req.currency)}
                        </span>
                        <span className="text-[#CBD5E1]">·</span>
                        <span
                          className={`font-semibold uppercase text-[10px] tracking-wider ${
                            req.status === 'approved'
                              ? 'text-[#16A34A]'
                              : req.status === 'rejected'
                                ? 'text-[#DC2626]'
                                : 'text-[#D97706]'
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-[#64748B] font-mono tabular-nums truncate">
                        {req.paymentMethod.toUpperCase()} · Ref: {req.referenceId} · {req.ownerEmail}
                        {req.payerNote ? ` · "${req.payerNote}"` : ''}
                      </div>
                      {req.adminNote && !isPending && (
                        <div className="text-[11px] text-[#475569]">
                          Admin note: {req.adminNote}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {proofHref && (
                        <a
                          href={proofHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                        >
                          <ExternalLink className="w-3 h-3 text-[#64748B]" />
                          <span>Receipt</span>
                        </a>
                      )}
                      {isPending && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApproveRequest(req)}
                            className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg bg-[#16A34A] text-white text-[11px] font-semibold hover:bg-[#15803D] disabled:opacity-50 cursor-pointer"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{busy ? 'Approving...' : 'Approve'}</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRejectingRequest(req);
                              setRejectReason('');
                            }}
                            className="inline-flex items-center gap-1 min-h-[32px] px-2.5 py-1 rounded-lg border border-[#FECACA] bg-white text-[#DC2626] text-[11px] font-semibold hover:bg-[#FEF2F2] disabled:opacity-50 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )
        ) : invoices.length === 0 ? (
          <div className="px-4 py-5 text-xs text-[#64748B]">
            No invoices issued yet. Approving a payment request automatically generates an immutable invoice.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                  <th className="py-2.5 px-4">Invoice #</th>
                  <th className="py-2.5 px-4">Shop</th>
                  <th className="py-2.5 px-4">Plan</th>
                  <th className="py-2.5 px-4">Amount</th>
                  <th className="py-2.5 px-4">Ref</th>
                  <th className="py-2.5 px-4">Period End</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] font-mono tabular-nums">
                {invoices.slice(0, 30).map((inv) => (
                  <tr key={inv.id} className="hover:bg-[#F8FAFC]">
                    <td className="py-2.5 px-4 font-semibold text-[#0F172A]">
                      {inv.invoiceNumber}
                    </td>
                    <td className="py-2.5 px-4 font-sans text-[#0F172A]">{inv.storeName}</td>
                    <td className="py-2.5 px-4 font-sans text-[#475569]">
                      {getPlanDefinition(inv.planTier).name} · {inv.billingCycle}
                    </td>
                    <td className="py-2.5 px-4 text-[#0F172A]">
                      {formatBillingAmount(inv.amount, inv.currency)}
                    </td>
                    <td className="py-2.5 px-4 text-[#64748B]">{inv.referenceId}</td>
                    <td className="py-2.5 px-4 text-[#64748B]">
                      {formatShortDate(inv.periodEnd)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Pending Customer Onboardings */}
      {pendingOnboards.length > 0 && (
        <section
          aria-label="Pending customer onboardings"
          className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-xs font-semibold text-[#0F172A]">
                Pending Customer Onboardings ({pendingOnboards.length})
              </h2>
              <p className="text-[11px] text-[#64748B] mt-0.5">
                Pre-configured shops waiting for the owner&apos;s first Google sign-in. Plan, currency, and expiry apply automatically.
              </p>
            </div>
          </div>

          <div className="divide-y divide-[#F1F5F9]">
            {pendingOnboards.map((ob) => {
              const plan = getPlanDefinition(ob.planTier);
              const endDate =
                ob.planStatus === 'trialing' ? ob.trialEndsAt : ob.planExpiresAt;
              return (
                <div
                  key={ob.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#0F172A]">
                        {ob.shopName}
                      </span>
                      <span className="font-mono text-[11px] text-[#2563EB]">
                        {plan.name} · {ob.planStatus === 'trialing' ? 'Trial' : 'Active'}
                      </span>
                      <span className="font-mono text-[11px] text-[#64748B]">
                        {ob.currency}
                      </span>
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate">
                      Owner: <span className="text-[#0F172A]">{ob.ownerEmail}</span>
                      {ob.ownerName ? ` (${ob.ownerName})` : ''}
                      {ob.ownerPhone ? ` · ${ob.ownerPhone}` : ''}
                      {endDate ? ` · Ends ${formatShortDate(endDate)}` : ''}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void copySignInLink(ob)}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      <Copy className="w-3 h-3 text-[#64748B]" />
                      <span>Copy Invite</span>
                    </button>
                    <a
                      href={buildOnboardInviteMailto(ob, appOrigin)}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC]"
                    >
                      <Mail className="w-3 h-3 text-[#64748B]" />
                      <span>Email</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => openEditOnboardSheet(ob)}
                      aria-label={`Edit onboarding for ${ob.shopName}`}
                      className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleRevokeOnboard(ob)}
                      aria-label={`Remove onboarding for ${ob.shopName}`}
                      className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Filters */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search shop name, owner email, or Store ID..."
            aria-label="Search shops"
            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB] focus:bg-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter by plan tier"
            className="inline-flex items-center p-0.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC]"
          >
            {(['all', 'starter', 'growth', 'pro'] as const).map((tier) => (
              <button
                key={tier}
                type="button"
                onClick={() => setPlanFilter(tier)}
                className={`min-h-[32px] px-2.5 py-1 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer ${
                  planFilter === tier
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tier === 'all' ? 'All Plans' : tier}
              </button>
            ))}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StatusFilterOption)}
            aria-label="Filter by subscription status"
            className="min-h-[36px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A]"
          >
            <option value="all">All Statuses</option>
            <option value="needs_renewal">Expired / Needs Renew</option>
            <option value="expiring_soon">Expiring Within 5 Days</option>
            <option value="active">Active</option>
            <option value="trialing">Trialing</option>
            <option value="past_due">Past Due</option>
            <option value="suspended">Suspended</option>
          </select>
        </div>
      </div>

      {/* Error State */}
      {loadError && (
        <div
          role="alert"
          className="p-4 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]"
        >
          {loadError}
        </div>
      )}

      {/* Shops Table (Desktop) */}
      <div className="hidden lg:block bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold uppercase tracking-wider text-[#64748B]">
                <th className="py-3 px-4">Shop &amp; Owner</th>
                <th className="py-3 px-4">Channels &amp; Checkout</th>
                <th className="py-3 px-4">Plan</th>
                <th className="py-3 px-4">Subscription Health</th>
                <th className="py-3 px-4">Updated</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9]">
              {loading && stores.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#64748B]">
                    Loading tenant storefronts...
                  </td>
                </tr>
              ) : filteredStores.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-[#64748B]">
                    No shops match your current search or filter.
                  </td>
                </tr>
              ) : (
                filteredStores.map((shop) => {
                  const plan = getPlanDefinition(shop.planTier);
                  const healthInfo = getSubscriptionHealth(shop);
                  const needsAction =
                    healthInfo.health === 'expired' ||
                    healthInfo.health === 'past_due' ||
                    healthInfo.health === 'expiring_soon';
                  const displayNote =
                    notesMap[shop.id]?.internalNotes?.trim() ||
                    claimedOnboardByStoreId[shop.id]?.internalNotes?.trim() ||
                    '';

                  return (
                    <tr
                      key={shop.id}
                      className="hover:bg-[#F8FAFC]/80 transition-colors"
                    >
                      <td className="py-3.5 px-4 max-w-[270px]">
                        <div className="font-semibold text-[#0F172A] truncate">
                          {shop.storeName}
                          {shop.id === currentStoreId && (
                            <span className="ml-2 text-[10px] font-mono text-[#2563EB]">
                              (Your shop)
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                          {shop.ownerEmail || 'Owner email syncs on login'}
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-mono">{shop.id.slice(0, 8)}</span>
                        </div>
                        {(() => {
                          const attr = attributionMap.get(shop.id);
                          const u = usageMap.get(shop.id);
                          const parts: string[] = [];
                          if (attr?.utmSource && attr.utmSource !== 'direct') {
                            parts.push(`src:${attr.utmSource}`);
                          }
                          if (attr?.referralCode) {
                            parts.push(`ref:${attr.referralCode}`);
                          }
                          if (u && (u.aiDraftsCount > 0 || u.ordersCreated > 0)) {
                            parts.push(
                              `${u.aiDraftsCount} AI · ${u.ordersCreated} ord (~$${u.estimatedAiCostUsd.toFixed(3)})`
                            );
                          }
                          if (parts.length === 0) return null;
                          return (
                            <div className="text-[10px] font-mono tabular-nums text-[#64748B] mt-0.5 truncate">
                              {parts.join(' · ')}
                            </div>
                          );
                        })()}
                      </td>

                      <td className="py-3.5 px-4 text-[#475569]">
                        <div>{summarizeChannels(shop)}</div>
                        <div className="text-[11px] text-[#94A3B8] mt-0.5">
                          {shop.currency} · {shop.setupCompleted ? 'Configured' : 'Setup incomplete'}
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-[#0F172A]">{plan.name}</div>
                        <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                          {formatPlanPrice(plan.id, currency)}/mo
                        </div>
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="inline-flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${healthDotClass(
                              healthInfo.health
                            )}`}
                          />
                          <span
                            className={`font-semibold ${healthTextClass(
                              healthInfo.health
                            )}`}
                          >
                            {healthInfo.label}
                          </span>
                        </div>
                        {healthInfo.expiresAtMs !== null && (
                          <div className="text-[11px] text-[#64748B] mt-0.5 font-mono tabular-nums">
                            {shop.planStatus === 'trialing' ? 'Trial end' : 'Cycle end'}:{' '}
                            {formatShortDate(healthInfo.expiresAtMs)}
                          </div>
                        )}
                        {displayNote && (
                          <div className="text-[11px] text-[#475569] mt-0.5 truncate max-w-[210px]">
                            Note: {displayNote}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-[#64748B] font-mono tabular-nums whitespace-nowrap">
                        {formatShortDate(shop.updatedAt ?? shop.createdAt)}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {needsAction && shop.ownerEmail && (
                            <a
                              href={buildRenewalMailto(shop, healthInfo.label)}
                              title={`Send renewal reminder email to ${shop.ownerEmail}`}
                              aria-label={`Send renewal reminder to ${shop.storeName}`}
                              className="inline-flex items-center justify-center min-h-[34px] min-w-[34px] rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#2563EB] hover:border-[#BFDBFE] transition-colors"
                            >
                              <Mail className="w-3.5 h-3.5" />
                            </a>
                          )}
                          {needsAction && (
                            <button
                              type="button"
                              onClick={() =>
                                openManageSheet(shop, { presetRenewMonth: true })
                              }
                              className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] transition-colors cursor-pointer"
                            >
                              Renew
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openManageSheet(shop)}
                            className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] transition-colors cursor-pointer"
                          >
                            <SlidersHorizontal className="w-3.5 h-3.5 text-[#64748B]" />
                            <span>Manage</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Shops Cards (Mobile) */}
      <div className="lg:hidden space-y-3">
        {loading && stores.length === 0 ? (
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 text-center text-xs text-[#64748B]">
            Loading tenant storefronts...
          </div>
        ) : filteredStores.length === 0 ? (
          <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 text-center text-xs text-[#64748B]">
            No shops match your current search or filter.
          </div>
        ) : (
          filteredStores.map((shop) => {
            const plan = getPlanDefinition(shop.planTier);
            const healthInfo = getSubscriptionHealth(shop);
            const needsAction =
              healthInfo.health === 'expired' ||
              healthInfo.health === 'past_due' ||
              healthInfo.health === 'expiring_soon';
            return (
              <div
                key={shop.id}
                className="bg-white border border-[#E2E8F0] rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#0F172A] truncate">
                      {shop.storeName}
                    </div>
                    <div className="text-[11px] text-[#64748B] truncate mt-0.5">
                      {shop.ownerEmail || 'Owner email pending login'}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {needsAction && (
                      <button
                        type="button"
                        onClick={() =>
                          openManageSheet(shop, { presetRenewMonth: true })
                        }
                        className="min-h-[40px] px-3 py-1.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs font-semibold text-[#1D4ED8]"
                      >
                        Renew
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => openManageSheet(shop)}
                      className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A]"
                    >
                      Manage
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-[#F1F5F9]">
                  <div>
                    <div className="text-[11px] text-[#64748B]">Plan</div>
                    <div className="font-semibold text-[#0F172A] font-mono tabular-nums">
                      {plan.name} · {formatPlanPrice(plan.id, currency)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-[#64748B]">Health</div>
                    <div className="inline-flex items-center gap-1.5 font-semibold">
                      <span
                        className={`w-2 h-2 rounded-full ${healthDotClass(
                          healthInfo.health
                        )}`}
                      />
                      <span className={healthTextClass(healthInfo.health)}>
                        {healthInfo.label}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                  <span>
                    {summarizeChannels(shop)} · Updated{' '}
                    {formatShortDate(shop.updatedAt ?? shop.createdAt)}
                  </span>
                  {needsAction && shop.ownerEmail && (
                    <a
                      href={buildRenewalMailto(shop, healthInfo.label)}
                      className="font-semibold text-[#2563EB]"
                    >
                      Send Reminder
                    </a>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Manage Shop Subscription & Status Sheet */}
      <ResponsiveSheet
        open={Boolean(editingStore)}
        onClose={() => {
          if (!saving) {
            setEditingStore(null);
            setManageNotice(null);
          }
        }}
        title={editingStore ? `Manage ${editingStore.storeName}` : 'Manage Shop'}
        subtitle={
          editingStore
            ? `${editingStore.ownerEmail || 'Owner email pending'} · ID ${editingStore.id}`
            : undefined
        }
        maxWidthClass="sm:max-w-lg"
        onSubmit={handleSaveShop}
        footer={
          <div className="flex items-center justify-between gap-2.5 w-full">
            <div>
              {editingStore?.ownerEmail && (
                <a
                  href={buildRenewalMailto(
                    editingStore,
                    getSubscriptionHealth(editingStore).label
                  )}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569] hover:text-[#2563EB]"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Email Owner</span>
                </a>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={saving}
                onClick={() => {
                  setEditingStore(null);
                  setManageNotice(null);
                }}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Shop Settings'}
              </button>
            </div>
          </div>
        }
      >
        {editingStore && (
          <>
            {manageNotice && (
              <div className="p-3 rounded-xl bg-[#EFF6FF] border border-[#BFDBFE] text-xs text-[#1E40AF]">
                {manageNotice}
              </div>
            )}

            {/* Shop Operational Snapshot (Non-PII) */}
            <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="text-[11px] text-[#64748B]">Owner Name</div>
                <div className="font-medium text-[#0F172A] mt-0.5 truncate">
                  {editingStore.ownerDisplayName || '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Team Seats</div>
                <div className="font-mono tabular-nums font-medium text-[#0F172A] mt-0.5">
                  {teamSeatCount === null
                    ? 'Checking...'
                    : `1 owner + ${teamSeatCount} rep${teamSeatCount === 1 ? '' : 's'}`}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Channels &amp; Gateways</div>
                <div className="font-medium text-[#0F172A] mt-0.5">
                  {summarizeChannels(editingStore)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#64748B]">Store Currency</div>
                <div className="font-mono font-medium text-[#0F172A] mt-0.5">
                  {editingStore.currency} ·{' '}
                  {editingStore.setupCompleted ? 'Configured' : 'Onboarding'}
                </div>
              </div>
            </div>

            {/* Plan Tier Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#0F172A]">
                Subscription Tier
              </label>
              <div className="grid grid-cols-3 gap-2">
                {PLAN_LIST.map((p) => {
                  const selected = draftTier === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setDraftTier(p.id)}
                      className={`min-h-[54px] p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">{p.name}</div>
                      <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                        {formatPlanPrice(p.id, currency)}/mo
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Account Status Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-[#0F172A]">
                Account Status
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'active', label: 'Active' },
                    { id: 'trialing', label: 'Trialing' },
                    { id: 'past_due', label: 'Past Due' },
                    { id: 'suspended', label: 'Suspended' },
                  ] as const
                ).map((item) => {
                  const selected = draftStatus === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setDraftStatus(item.id);
                        if (item.id !== 'suspended') {
                          setConfirmSuspend(false);
                        }
                      }}
                      className={`min-h-[40px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                        selected
                          ? item.id === 'suspended'
                            ? 'border-[#DC2626] bg-[#FEF2F2] text-[#B91C1C]'
                            : 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Suspension Safety Confirmation */}
            {draftStatus === 'suspended' && (
              <div className="p-3.5 rounded-xl bg-[#FEF2F2] border border-[#FECACA] space-y-2">
                <div className="flex items-start gap-2 text-xs text-[#991B1B]">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    Suspending pauses workspace access for this shop owner and its sales reps until you mark it Active or Trialing again.
                  </span>
                </div>
                {editingStore.planStatus !== 'suspended' && (
                  <label className="flex items-center gap-2 text-xs font-semibold text-[#991B1B] cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      checked={confirmSuspend}
                      onChange={(e) => setConfirmSuspend(e.target.checked)}
                      className="rounded border-[#FCA5A5]"
                    />
                    <span>I confirm pausing this shop&apos;s workspace access</span>
                  </label>
                )}
              </div>
            )}

            {/* Trial & Plan Dates */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label
                  htmlFor="superadmin-trial-end"
                  className="block text-xs font-semibold text-[#0F172A]"
                >
                  Trial Ends On
                </label>
                <input
                  id="superadmin-trial-end"
                  type="date"
                  value={draftTrialDate}
                  onChange={(e) => setDraftTrialDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[7, 14, 30].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        setDraftStatus('trialing');
                        setDraftTrialDate(
                          toDateInputValue(computeTrialEndDate(days))
                        );
                      }}
                      className="px-2 py-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      +{days}d
                    </button>
                  ))}
                  {draftTrialDate && (
                    <button
                      type="button"
                      onClick={() => setDraftTrialDate('')}
                      className="px-2 py-1 rounded border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="superadmin-plan-expiry"
                  className="block text-xs font-semibold text-[#0F172A]"
                >
                  Billing Renewal / Expiry
                </label>
                <input
                  id="superadmin-plan-expiry"
                  type="date"
                  value={draftPlanExpiryDate}
                  onChange={(e) => setDraftPlanExpiryDate(e.target.value)}
                  className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
                />
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {[30, 365].map((days) => (
                    <button
                      key={days}
                      type="button"
                      onClick={() => {
                        const baseMs = Math.max(
                          Date.now(),
                          timestampToMillis(dateInputToEndOfDayDate(draftPlanExpiryDate)) ?? 0
                        );
                        setDraftStatus('active');
                        setDraftPlanExpiryDate(
                          toDateInputValue(computeTrialEndDate(days, baseMs))
                        );
                      }}
                      className="px-2 py-1 rounded border border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      {days === 30 ? '+1 mo' : '+1 yr'}
                    </button>
                  ))}
                  {draftPlanExpiryDate && (
                    <button
                      type="button"
                      onClick={() => setDraftPlanExpiryDate('')}
                      className="px-2 py-1 rounded border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Founder-Only Private Notes */}
            <div className="space-y-1.5">
              <label
                htmlFor="superadmin-notes"
                className="block text-xs font-semibold text-[#0F172A]"
              >
                Founder Notes (Private)
              </label>
              <textarea
                id="superadmin-notes"
                rows={3}
                maxLength={2000}
                value={draftNotes}
                onChange={(e) => setDraftNotes(e.target.value)}
                placeholder="Payment follow-up details, eSewa/bank ref, custom pricing notes, or rollout context..."
                className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus:outline-none focus:border-[#2563EB]"
              />
              <p className="text-[11px] text-[#64748B]">
                Stored in isolated admin notes — never visible to shop owners or sales reps.
              </p>
            </div>
          </>
        )}
      </ResponsiveSheet>

      {/* Onboard New Shop Owner Sheet */}
      <ResponsiveSheet
        open={onboardSheetOpen}
        onClose={() => !savingOnboard && setOnboardSheetOpen(false)}
        title={
          editingOnboard
            ? `Edit Onboarding · ${editingOnboard.shopName}`
            : 'Onboard New Shop Owner'
        }
        subtitle="Pre-configure a customer shop. Their plan activates automatically on first Google sign-in."
        maxWidthClass="sm:max-w-lg"
        onSubmit={handleSaveOnboard}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <button
              type="button"
              disabled={savingOnboard}
              onClick={() => setOnboardSheetOpen(false)}
              className="min-h-[42px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569] hover:text-[#0F172A]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingOnboard}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {savingOnboard
                ? 'Saving...'
                : editingOnboard
                  ? 'Save Onboarding'
                  : 'Create Shop Onboarding'}
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="onboard-shop-name"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Shop Name <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="onboard-shop-name"
              type="text"
              required
              maxLength={80}
              value={obShopName}
              onChange={(e) => setObShopName(e.target.value)}
              placeholder="e.g. Himalayan Threads"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            />
          </div>

          <div className="space-y-1.5 sm:col-span-2">
            <label
              htmlFor="onboard-owner-email"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Owner Google Sign-In Email <span className="text-[#DC2626]">*</span>
            </label>
            <input
              id="onboard-owner-email"
              type="email"
              required
              maxLength={160}
              value={obOwnerEmail}
              onChange={(e) => setObOwnerEmail(e.target.value)}
              placeholder="owner@gmail.com"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            />
            <p className="text-[11px] text-[#64748B]">
              Must match the Google account email the customer will use to log in.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="onboard-owner-name"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Owner Name
            </label>
            <input
              id="onboard-owner-name"
              type="text"
              maxLength={80}
              value={obOwnerName}
              onChange={(e) => setObOwnerName(e.target.value)}
              placeholder="e.g. Aarav Shrestha"
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="onboard-owner-phone"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              WhatsApp / Phone
            </label>
            <input
              id="onboard-owner-phone"
              type="text"
              maxLength={32}
              value={obOwnerPhone}
              onChange={(e) => setObOwnerPhone(e.target.value)}
              placeholder="+977 98..."
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
            />
          </div>
        </div>

        <div className="space-y-2">
          <label className="block text-xs font-semibold text-[#0F172A]">
            Subscription Plan
          </label>
          <div className="grid grid-cols-3 gap-2">
            {PLAN_LIST.map((p) => {
              const selected = obTier === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setObTier(p.id);
                    if (p.id === 'starter' && obPreset !== 'free_forever') {
                      setObPreset('free_forever');
                      setObExpiryDate('');
                    } else if (p.id !== 'starter' && obPreset === 'free_forever') {
                      setObPreset('trial_14');
                      setObExpiryDate(toDateInputValue(computeTrialEndDate(14)));
                    }
                  }}
                  className={`min-h-[54px] p-2.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="text-xs font-semibold">{p.name}</div>
                  <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                    {formatPlanPrice(p.id, currency)}/mo
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <label
              htmlFor="onboard-preset"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Initial Access Setup
            </label>
            <select
              id="onboard-preset"
              value={obPreset}
              onChange={(e) => applyOnboardPreset(e.target.value as OnboardPreset)}
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            >
              <option value="trial_14">14-Day Free Trial</option>
              <option value="trial_30">30-Day Extended Trial</option>
              <option value="paid_30">1 Month Paid (Active)</option>
              <option value="paid_365">1 Year Paid (Active)</option>
              <option value="free_forever">Free Starter Plan</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="onboard-currency"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              Store Currency
            </label>
            <select
              id="onboard-currency"
              value={obCurrency}
              onChange={(e) => setObCurrency(e.target.value as CurrencyCode)}
              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
            >
              {STORE_CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {obPreset !== 'free_forever' && (
          <div className="space-y-1.5">
            <label
              htmlFor="onboard-expiry"
              className="block text-xs font-semibold text-[#0F172A]"
            >
              {obPreset === 'trial_14' || obPreset === 'trial_30'
                ? 'Trial End Date'
                : 'First Renewal / Expiry Date'}
            </label>
            <input
              id="onboard-expiry"
              type="date"
              value={obExpiryDate}
              onChange={(e) => setObExpiryDate(e.target.value)}
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
            />
          </div>
        )}

        <div className="space-y-1.5">
          <label
            htmlFor="onboard-notes"
            className="block text-xs font-semibold text-[#0F172A]"
          >
            Onboarding Notes (Founder-only)
          </label>
          <textarea
            id="onboard-notes"
            rows={2}
            maxLength={2000}
            value={obNotes}
            onChange={(e) => setObNotes(e.target.value)}
            placeholder="e.g. Paid NPR 1,499 via eSewa · Needs help connecting Instagram"
            className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
          />
        </div>
      </ResponsiveSheet>

      <ResponsiveSheet
        open={Boolean(rejectingRequest)}
        onClose={() => {
          if (!processingReqId) {
            setRejectingRequest(null);
            setRejectReason('');
          }
        }}
        title="Reject Payment Request"
        subtitle={
          rejectingRequest
            ? `${rejectingRequest.storeName} · Ref ${rejectingRequest.referenceId}`
            : undefined
        }
        maxWidthClass="sm:max-w-md"
        onSubmit={handleConfirmRejectRequest}
        footer={
          <div className="flex items-center justify-end gap-2.5 w-full">
            <button
              type="button"
              disabled={Boolean(processingReqId)}
              onClick={() => {
                setRejectingRequest(null);
                setRejectReason('');
              }}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={Boolean(processingReqId)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] disabled:opacity-50"
            >
              {processingReqId ? 'Rejecting...' : 'Confirm Reject'}
            </button>
          </div>
        }
      >
        <div className="space-y-1.5">
          <label
            htmlFor="reject-reason"
            className="block text-xs font-semibold text-[#0F172A]"
          >
            Reason shown to merchant
          </label>
          <textarea
            id="reject-reason"
            rows={3}
            required
            maxLength={400}
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="e.g. Transaction reference not found on eSewa statement — please double-check and resubmit."
            className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A] placeholder:text-[#94A3B8]"
          />
        </div>
      </ResponsiveSheet>

      <ResponsiveSheet
        open={qrConfigOpen}
        onClose={() => {
          if (!savingCfg) setQrConfigOpen(false);
        }}
        title="Platform Billing QR & Payment Info"
        subtitle="Displayed to merchants in Plan & Billing (Profile → Upgrade) for manual upgrades."
        maxWidthClass="sm:max-w-lg"
        onSubmit={handleSaveQrConfig}
        footer={
          <div className="flex items-center justify-end gap-2.5 w-full">
            <button
              type="button"
              disabled={savingCfg}
              onClick={() => setQrConfigOpen(false)}
              className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={savingCfg}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {savingCfg ? 'Saving...' : 'Save Billing Details'}
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="cfg-label" className="block font-semibold text-[#0F172A]">
                Receiving Label
              </label>
              <input
                id="cfg-label"
                type="text"
                maxLength={100}
                value={cfgLabel}
                onChange={(e) => setCfgLabel(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-fx" className="block font-semibold text-[#0F172A]">
                NPR per 1 USD (for invoice FX)
              </label>
              <input
                id="cfg-fx"
                type="number"
                min={50}
                max={500}
                step="0.5"
                value={cfgNprPerUsd}
                onChange={(e) => setCfgNprPerUsd(e.target.value)}
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label htmlFor="cfg-esewa" className="block font-semibold text-[#0F172A]">
                eSewa ID
              </label>
              <input
                id="cfg-esewa"
                type="text"
                maxLength={80}
                value={cfgEsewaId}
                onChange={(e) => setCfgEsewaId(e.target.value)}
                placeholder="98XXXXXXXX"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="cfg-khalti" className="block font-semibold text-[#0F172A]">
                Khalti ID
              </label>
              <input
                id="cfg-khalti"
                type="text"
                maxLength={80}
                value={cfgKhaltiId}
                onChange={(e) => setCfgKhaltiId(e.target.value)}
                placeholder="98XXXXXXXX"
                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
              />
            </div>
          </div>

          <div className="space-y-1">
            <label htmlFor="cfg-qr" className="block font-semibold text-[#0F172A]">
              QR Payload String (Fonepay / EMV / URL)
            </label>
            <textarea
              id="cfg-qr"
              rows={2}
              maxLength={600}
              value={cfgQrPayload}
              onChange={(e) => setCfgQrPayload(e.target.value)}
              placeholder="Paste QR payload text to render a scannable QR code..."
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="cfg-link" className="block font-semibold text-[#0F172A]">
              Hosted Payment Link (optional)
            </label>
            <input
              id="cfg-link"
              type="url"
              maxLength={400}
              value={cfgPaymentLinkUrl}
              onChange={(e) => setCfgPaymentLinkUrl(e.target.value)}
              placeholder="https://..."
              className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-mono text-[#0F172A]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="cfg-bank" className="block font-semibold text-[#0F172A]">
              Bank Transfer Details
            </label>
            <textarea
              id="cfg-bank"
              rows={2}
              maxLength={400}
              value={cfgBankDetails}
              onChange={(e) => setCfgBankDetails(e.target.value)}
              placeholder="Bank name, account name, account number, branch"
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            />
          </div>

          <div className="space-y-1">
            <label htmlFor="cfg-instructions" className="block font-semibold text-[#0F172A]">
              Merchant Instructions
            </label>
            <textarea
              id="cfg-instructions"
              rows={2}
              maxLength={600}
              value={cfgInstructions}
              onChange={(e) => setCfgInstructions(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs text-[#0F172A]"
            />
          </div>
        </div>
      </ResponsiveSheet>

      <BetaValidationKitModal
        open={betaKitOpen}
        onClose={() => setBetaKitOpen(false)}
      />
    </div>
  );
};
