import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase';
import {
  BillingCycle,
  DEFAULT_NPR_PER_USD,
  getCurrentUsageMonthKey,
  getPlanAmount,
  isValidBillingCycle,
  isValidPlanTier,
  PlanTier,
  PricingCurrency,
  timestampToMillis,
} from '../config/plans';
import {
  PlatformAttribution,
  PlatformBillingConfig,
  PlatformInvoice,
  PlatformPaymentMethod,
  PlatformPaymentRequest,
  PlatformUsageMonth,
} from '../types/socialdesk';
import { consumeCapturedAttribution } from '../utils/attribution';

function clampString(val: string, maxLen: number): string {
  return val.trim().slice(0, maxLen);
}

function sanitizeSafeHttpUrl(raw: string, maxLen: number): string {
  const trimmed = raw.trim().slice(0, maxLen);
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
    return '';
  } catch {
    return '';
  }
}

export const DEFAULT_PLATFORM_BILLING_CONFIG: PlatformBillingConfig = {
  id: 'billing',
  paymentLabel: 'SocialDesk AI Subscription',
  qrPayload: '',
  paymentLinkUrl: '',
  esewaId: '',
  khaltiId: '',
  bankDetails: '',
  instructions:
    'Transfer the exact plan amount via QR, eSewa, Khalti, or bank deposit, then submit your transaction reference below for activation.',
  nprPerUsd: DEFAULT_NPR_PER_USD,
  updatedByEmail: '',
};

export async function fetchPlatformBillingConfig(): Promise<PlatformBillingConfig> {
  try {
    const snap = await getDoc(doc(db, 'platformConfig', 'billing'));
    if (!snap.exists()) {
      return DEFAULT_PLATFORM_BILLING_CONFIG;
    }
    return {
      ...DEFAULT_PLATFORM_BILLING_CONFIG,
      id: snap.id,
      ...(snap.data() as Partial<PlatformBillingConfig>),
    };
  } catch {
    return DEFAULT_PLATFORM_BILLING_CONFIG;
  }
}

export async function savePlatformBillingConfig(params: {
  paymentLabel: string;
  qrPayload: string;
  paymentLinkUrl: string;
  esewaId: string;
  khaltiId: string;
  bankDetails: string;
  instructions: string;
  nprPerUsd: number;
  adminEmail: string;
}): Promise<void> {
  const path = 'platformConfig/billing';
  const safeRate = Math.min(500, Math.max(50, Number(params.nprPerUsd) || DEFAULT_NPR_PER_USD));
  try {
    await setDoc(doc(db, 'platformConfig', 'billing'), {
      paymentLabel: clampString(params.paymentLabel || 'SocialDesk AI Subscription', 100),
      qrPayload: clampString(params.qrPayload, 600),
      paymentLinkUrl: sanitizeSafeHttpUrl(params.paymentLinkUrl, 400),
      esewaId: clampString(params.esewaId, 80),
      khaltiId: clampString(params.khaltiId, 80),
      bankDetails: clampString(params.bankDetails, 400),
      instructions: clampString(params.instructions, 600),
      nprPerUsd: Math.round(safeRate * 100) / 100,
      updatedByEmail: clampString(params.adminEmail, 160).toLowerCase(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export function createEmptyUsageMonth(storeId: string, monthKey: string): PlatformUsageMonth {
  return {
    id: `${storeId}_${monthKey}`,
    storeId,
    monthKey,
    aiDraftsCount: 0,
    aiInputTokens: 0,
    aiOutputTokens: 0,
    estimatedAiCostUsd: 0,
    ordersCreated: 0,
    ordersConfirmed: 0,
    confirmedGmv: 0,
    aiAssistedOrders: 0,
  };
}

export function subscribeStoreUsageForMonth(
  storeId: string,
  monthKey: string,
  onUpdate: (usage: PlatformUsageMonth) => void
): () => void {
  const usageId = `${storeId}_${monthKey}`;
  const usageRef = doc(db, 'platformUsage', usageId);
  return onSnapshot(
    usageRef,
    (snap) => {
      if (!snap.exists()) {
        onUpdate(createEmptyUsageMonth(storeId, monthKey));
        return;
      }
      onUpdate({
        ...createEmptyUsageMonth(storeId, monthKey),
        id: snap.id,
        ...(snap.data() as Partial<PlatformUsageMonth>),
      });
    },
    () => {
      onUpdate(createEmptyUsageMonth(storeId, monthKey));
    }
  );
}

export async function fetchStoreUsageForMonth(
  storeId: string,
  monthKey = getCurrentUsageMonthKey()
): Promise<PlatformUsageMonth> {
  const usageId = `${storeId}_${monthKey}`;
  try {
    const snap = await getDoc(doc(db, 'platformUsage', usageId));
    if (!snap.exists()) {
      return createEmptyUsageMonth(storeId, monthKey);
    }
    return {
      ...createEmptyUsageMonth(storeId, monthKey),
      id: snap.id,
      ...(snap.data() as Partial<PlatformUsageMonth>),
    };
  } catch {
    return createEmptyUsageMonth(storeId, monthKey);
  }
}

export async function fetchAllUsageForMonthForSuperAdmin(
  monthKey = getCurrentUsageMonthKey()
): Promise<Map<string, PlatformUsageMonth>> {
  const path = 'platformUsage';
  try {
    const snap = await getDocs(
      query(collection(db, 'platformUsage'), where('monthKey', '==', monthKey), limit(500))
    );
    const map = new Map<string, PlatformUsageMonth>();
    snap.forEach((d) => {
      const data = d.data() as Partial<PlatformUsageMonth>;
      if (data.storeId) {
        map.set(data.storeId, {
          ...createEmptyUsageMonth(data.storeId, monthKey),
          id: d.id,
          ...data,
        });
      }
    });
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function recordStoreUsageIncrement(
  storeId: string,
  delta: {
    ordersCreated?: number;
    ordersConfirmed?: number;
    confirmedGmv?: number;
    aiAssistedOrders?: number;
  },
  monthKey = getCurrentUsageMonthKey()
): Promise<void> {
  if (!storeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) return;
  const usageId = `${storeId}_${monthKey}`;
  const usageRef = doc(db, 'platformUsage', usageId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(usageRef);
      const base = snap.exists()
        ? (snap.data() as Partial<PlatformUsageMonth>)
        : createEmptyUsageMonth(storeId, monthKey);
      const nextOrdersCreated = Math.max(0, (Number(base.ordersCreated) || 0) + (delta.ordersCreated || 0));
      const nextOrdersConfirmed = Math.max(0, (Number(base.ordersConfirmed) || 0) + (delta.ordersConfirmed || 0));
      const nextConfirmedGmv = Math.max(
        0,
        Math.round(((Number(base.confirmedGmv) || 0) + (delta.confirmedGmv || 0)) * 100) / 100
      );
      const nextAiOrders = Math.max(0, (Number(base.aiAssistedOrders) || 0) + (delta.aiAssistedOrders || 0));

      const payload = {
        storeId,
        monthKey,
        aiDraftsCount: Math.max(0, Number(base.aiDraftsCount) || 0),
        aiInputTokens: Math.max(0, Number(base.aiInputTokens) || 0),
        aiOutputTokens: Math.max(0, Number(base.aiOutputTokens) || 0),
        estimatedAiCostUsd: Math.max(0, Number(base.estimatedAiCostUsd) || 0),
        ordersCreated: nextOrdersCreated,
        ordersConfirmed: nextOrdersConfirmed,
        confirmedGmv: nextConfirmedGmv,
        aiAssistedOrders: nextAiOrders,
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        tx.set(usageRef, payload);
      } else {
        tx.update(usageRef, {
          ordersCreated: payload.ordersCreated,
          ordersConfirmed: payload.ordersConfirmed,
          confirmedGmv: payload.confirmedGmv,
          aiAssistedOrders: payload.aiAssistedOrders,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch {
    // Usage telemetry must never block merchant checkout/order workflows
  }
}

export async function recordSignupAttribution(
  storeId: string,
  initialTier: PlanTier
): Promise<void> {
  if (!storeId || !/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) return;
  const captured = consumeCapturedAttribution();
  try {
    await setDoc(doc(db, 'platformAttribution', storeId), {
      storeId,
      utmSource: clampString(captured.utmSource || 'direct', 80),
      utmMedium: clampString(captured.utmMedium, 80),
      utmCampaign: clampString(captured.utmCampaign, 120),
      referralCode: clampString(captured.referralCode, 80),
      landingPath: clampString(captured.landingPath || '/', 160),
      initialTier,
      createdAt: serverTimestamp(),
    });
  } catch {
    // Attribution capture should never block first-time signup
  }
}

export async function fetchAllAttributionsForSuperAdmin(): Promise<
  Map<string, PlatformAttribution>
> {
  const path = 'platformAttribution';
  try {
    const snap = await getDocs(query(collection(db, 'platformAttribution'), limit(500)));
    const map = new Map<string, PlatformAttribution>();
    snap.forEach((d) => {
      map.set(d.id, {
        id: d.id,
        ...(d.data() as Omit<PlatformAttribution, 'id'>),
      });
    });
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function submitPaymentRequest(params: {
  storeId: string;
  storeName: string;
  ownerEmail: string;
  requestedTier: Exclude<PlanTier, 'starter'>;
  billingCycle: BillingCycle;
  currency: PricingCurrency;
  paymentMethod: PlatformPaymentMethod;
  referenceId: string;
  proofUrl?: string;
  payerNote?: string;
}): Promise<string> {
  if (!isValidPlanTier(params.requestedTier) || (params.requestedTier as string) === 'starter') {
    throw new Error('Select Growth or Pro plan to submit payment proof.');
  }
  if (!isValidBillingCycle(params.billingCycle)) {
    throw new Error('Invalid billing cycle.');
  }
  const referenceId = clampString(params.referenceId, 120);
  if (referenceId.length < 3) {
    throw new Error('Enter a valid transaction reference ID (at least 3 characters).');
  }
  const proofUrl = sanitizeSafeHttpUrl(params.proofUrl ?? '', 500);
  if ((params.proofUrl ?? '').trim() && !proofUrl) {
    throw new Error('Receipt URL must start with https:// or http://');
  }
  const amount = getPlanAmount(params.requestedTier, params.billingCycle, params.currency);
  if (amount <= 0) {
    throw new Error('Invalid plan amount.');
  }

  const path = 'platformPaymentRequests';
  try {
    const ref = doc(collection(db, 'platformPaymentRequests'));
    await setDoc(ref, {
      storeId: params.storeId,
      storeName: clampString(params.storeName || 'My Shop', 80),
      ownerEmail: clampString(params.ownerEmail, 160).toLowerCase(),
      requestedTier: params.requestedTier,
      billingCycle: params.billingCycle,
      amount,
      currency: params.currency,
      paymentMethod: params.paymentMethod,
      referenceId,
      ...(proofUrl ? { proofUrl } : {}),
      payerNote: clampString(params.payerNote ?? '', 400),
      status: 'pending',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchStorePaymentRequests(
  storeId: string
): Promise<PlatformPaymentRequest[]> {
  const path = 'platformPaymentRequests';
  try {
    const snap = await getDocs(
      query(
        collection(db, 'platformPaymentRequests'),
        where('storeId', '==', storeId),
        limit(50)
      )
    );
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformPaymentRequest, 'id'>),
    }));
    list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllPaymentRequestsForSuperAdmin(): Promise<
  PlatformPaymentRequest[]
> {
  const path = 'platformPaymentRequests';
  try {
    const snap = await getDocs(query(collection(db, 'platformPaymentRequests'), limit(250)));
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformPaymentRequest, 'id'>),
    }));
    list.sort((a, b) => {
      if (a.status === 'pending' && b.status !== 'pending') return -1;
      if (a.status !== 'pending' && b.status === 'pending') return 1;
      return (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0);
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchStoreInvoices(storeId: string): Promise<PlatformInvoice[]> {
  const path = 'platformInvoices';
  try {
    const snap = await getDocs(
      query(collection(db, 'platformInvoices'), where('storeId', '==', storeId), limit(100))
    );
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformInvoice, 'id'>),
    }));
    list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllInvoicesForSuperAdmin(): Promise<PlatformInvoice[]> {
  const path = 'platformInvoices';
  try {
    const snap = await getDocs(query(collection(db, 'platformInvoices'), limit(300)));
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformInvoice, 'id'>),
    }));
    list.sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function approvePaymentRequest(params: {
  request: PlatformPaymentRequest;
  currentPlanExpiresAt?: unknown;
  nprPerUsd: number;
  adminEmail: string;
  adminNote?: string;
}): Promise<{ invoiceId: string; invoiceNumber: string; periodEnd: Date }> {
  const { request, nprPerUsd } = params;
  if (request.status !== 'pending') {
    throw new Error('Only pending requests can be approved.');
  }

  const now = new Date();
  const existingExpMs = timestampToMillis(params.currentPlanExpiresAt);
  const baseMs = existingExpMs && existingExpMs > now.getTime() ? existingExpMs : now.getTime();
  const periodStart = new Date(baseMs);
  const daysToAdd = request.billingCycle === 'annual' ? 365 : 30;
  const periodEnd = new Date(baseMs + daysToAdd * 24 * 60 * 60 * 1000);

  const safeFx = Math.min(500, Math.max(50, Number(nprPerUsd) || DEFAULT_NPR_PER_USD));
  const amountUsdSnapshot =
    request.currency === 'USD'
      ? Math.round(request.amount * 100) / 100
      : Math.round((request.amount / safeFx) * 100) / 100;

  const invoiceRef = doc(collection(db, 'platformInvoices'));
  const ym = getCurrentUsageMonthKey(now).replace('-', '');
  const shortSuffix = invoiceRef.id.slice(-4).toUpperCase();
  const invoiceNumber = `SD-${ym}-${shortSuffix}`;

  const path = `platformPaymentRequests/${request.id}`;
  try {
    const batch = writeBatch(db);
    batch.set(invoiceRef, {
      invoiceNumber,
      storeId: request.storeId,
      storeName: clampString(request.storeName, 80),
      ownerEmail: clampString(request.ownerEmail, 160).toLowerCase(),
      requestId: request.id,
      planTier: request.requestedTier,
      billingCycle: request.billingCycle,
      amount: request.amount,
      currency: request.currency,
      amountUsdSnapshot: Math.max(0.01, amountUsdSnapshot),
      nprPerUsdSnapshot: Math.round(safeFx * 100) / 100,
      paymentMethod: request.paymentMethod,
      referenceId: clampString(request.referenceId, 120),
      periodStart: Timestamp.fromDate(periodStart),
      periodEnd: Timestamp.fromDate(periodEnd),
      issuedByEmail: clampString(params.adminEmail, 160).toLowerCase(),
      createdAt: serverTimestamp(),
    });

    batch.update(doc(db, 'platformPaymentRequests', request.id), {
      status: 'approved',
      adminNote: clampString(params.adminNote ?? 'Verified & activated.', 400),
      invoiceId: invoiceRef.id,
      reviewedByEmail: clampString(params.adminEmail, 160).toLowerCase(),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.update(doc(db, 'stores', request.storeId), {
      planTier: request.requestedTier,
      planStatus: 'active',
      trialEndsAt: null,
      planExpiresAt: Timestamp.fromDate(periodEnd),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { invoiceId: invoiceRef.id, invoiceNumber, periodEnd };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function rejectPaymentRequest(params: {
  requestId: string;
  adminEmail: string;
  adminNote: string;
}): Promise<void> {
  const note = clampString(params.adminNote, 400);
  if (!note) {
    throw new Error('Provide a short reason when rejecting a payment request.');
  }
  const path = `platformPaymentRequests/${params.requestId}`;
  try {
    await updateDoc(doc(db, 'platformPaymentRequests', params.requestId), {
      status: 'rejected',
      adminNote: note,
      reviewedByEmail: clampString(params.adminEmail, 160).toLowerCase(),
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}
