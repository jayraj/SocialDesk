import {
  getCurrentUsageMonthKey,
  getEffectivePlanState,
  getPlanAmount,
  PLAN_CATALOG,
  PricingCurrency,
} from '../config/plans';
import {
  Order,
  PlatformUsageMonth,
  SalespersonOption,
  StoreProfile,
  TeamInvite,
} from '../types/socialdesk';
import { parseDashboardDate } from './dashboardMetrics';

export type QuotaState = 'ok' | 'warning' | 'blocked';

export interface QuotaMetric {
  key: 'ai_drafts' | 'orders' | 'seats' | 'channels';
  label: string;
  used: number;
  limit: number | null; // null = unlimited
  pct: number;
  state: QuotaState;
  helper: string;
}

export interface StoreQuotaSummary {
  monthKey: string;
  effective: ReturnType<typeof getEffectivePlanState>;
  aiDrafts: QuotaMetric;
  orders: QuotaMetric;
  seats: QuotaMetric;
  channels: QuotaMetric;
  hasWarning: boolean;
  hasBlocked: boolean;
}

function makeMetric(
  key: QuotaMetric['key'],
  label: string,
  used: number,
  limit: number | null,
  helper: string
): QuotaMetric {
  if (limit === null) {
    return { key, label, used, limit: null, pct: 0, state: 'ok', helper };
  }
  const safeLimit = Math.max(1, limit);
  const pct = Math.min(100, Math.round((used / safeLimit) * 100));
  const state: QuotaState = used >= safeLimit ? 'blocked' : pct >= 80 ? 'warning' : 'ok';
  return { key, label, used, limit: safeLimit, pct, state, helper };
}

export function countConnectedSocialChannels(store: StoreProfile): number {
  let count = 0;
  if (store.metaPageId || store.metaPageName) count += 1;
  if (store.metaIgUsername) count += 1;
  if (store.waPhoneNumberId || store.waDisplayPhone) count += 1;
  return count;
}

export function countOrdersInMonth(
  orders: Order[],
  monthKey = getCurrentUsageMonthKey()
): number {
  let count = 0;
  for (const o of orders) {
    if (o.status === 'cancelled') continue;
    const d = parseDashboardDate(o.createdAt);
    if (!d) continue;
    if (getCurrentUsageMonthKey(d) === monthKey) {
      count += 1;
    }
  }
  return count;
}

export function countOccupiedTeamSeats(
  teamRoster: SalespersonOption[],
  invites: TeamInvite[]
): number {
  const activeCount = Math.max(1, teamRoster.length);
  const pendingCount = invites.filter((i) => i.status === 'pending').length;
  return activeCount + pendingCount;
}

export function getStoreQuotaSummary(params: {
  store: StoreProfile;
  usage: PlatformUsageMonth | null;
  orders: Order[];
  teamRoster: SalespersonOption[];
  invites: TeamInvite[];
  monthKey?: string;
}): StoreQuotaSummary {
  const monthKey = params.monthKey ?? getCurrentUsageMonthKey();
  const effective = getEffectivePlanState(params.store);
  const { entitlements, isFallbackToStarter, effectivePlan } = effective;

  const aiUsed = Math.max(0, Math.round(params.usage?.aiDraftsCount ?? 0));
  const ordersFromList = countOrdersInMonth(params.orders, monthKey);
  const ordersUsed = Math.max(ordersFromList, Math.round(params.usage?.ordersCreated ?? 0));
  const seatsUsed = countOccupiedTeamSeats(params.teamRoster, params.invites);
  const channelsUsed = countConnectedSocialChannels(params.store);

  const aiDrafts = makeMetric(
    'ai_drafts',
    'AI Reply Drafts',
    aiUsed,
    entitlements.monthlyAiDraftLimit,
    isFallbackToStarter
      ? `Trial ended · capped at Starter (${entitlements.monthlyAiDraftLimit}/mo)`
      : `Resets monthly · ${effectivePlan.name} allowance`
  );

  const orders = makeMetric(
    'orders',
    'Monthly Orders',
    ordersUsed,
    entitlements.maxMonthlyOrders,
    entitlements.maxMonthlyOrders === null
      ? 'Unlimited orders on Pro'
      : `Non-cancelled orders created in ${monthKey}`
  );

  const seats = makeMetric(
    'seats',
    'Team Seats',
    seatsUsed,
    entitlements.maxTeamSeats,
    'Includes owner, active reps & pending invites'
  );

  const channels = makeMetric(
    'channels',
    'Connected Channels',
    channelsUsed,
    entitlements.maxChannels >= 99 ? null : entitlements.maxChannels,
    entitlements.maxChannels >= 99
      ? 'All social channels included on Pro'
      : 'Facebook Page, Instagram & WhatsApp Cloud'
  );

  const all = [aiDrafts, orders, seats, channels];
  return {
    monthKey,
    effective,
    aiDrafts,
    orders,
    seats,
    channels,
    hasWarning: all.some((m) => m.state === 'warning'),
    hasBlocked: all.some((m) => m.state === 'blocked'),
  };
}

export interface MerchantMonthlyRoiSummary {
  monthKey: string;
  confirmedOrders: number;
  confirmedRevenue: number;
  aiDraftsUsed: number;
  billingCurrency: PricingCurrency;
  monthlyPlanFee: number;
  roiMultiple: number | null;
  isTrial: boolean;
  isFallbackToStarter: boolean;
  planName: string;
  daysLeft: number | null;
}

export function computeMerchantMonthlyRoi(params: {
  store: StoreProfile;
  orders: Order[];
  usage: PlatformUsageMonth | null;
  monthKey?: string;
}): MerchantMonthlyRoiSummary {
  const monthKey = params.monthKey ?? getCurrentUsageMonthKey();
  const effective = getEffectivePlanState(params.store);
  const billingCurrency: PricingCurrency = params.store.currency === 'NPR' ? 'NPR' : 'USD';

  let confirmedOrders = 0;
  let confirmedRevenue = 0;
  for (const o of params.orders) {
    if (o.status === 'cancelled') continue;
    const isConfirmed =
      o.status === 'confirmed' ||
      o.status === 'paid' ||
      o.status === 'shipped' ||
      o.paymentStatus === 'paid';
    if (!isConfirmed) continue;
    const d =
      parseDashboardDate(o.confirmedAt) ||
      parseDashboardDate(o.paidAt) ||
      parseDashboardDate(o.updatedAt) ||
      parseDashboardDate(o.createdAt);
    if (!d || getCurrentUsageMonthKey(d) !== monthKey) continue;
    confirmedOrders += 1;
    confirmedRevenue += Number(o.total) || 0;
  }

  const isTrial = params.store.planStatus === 'trialing' && !effective.isFallbackToStarter;
  const isPaidActive =
    !isTrial && !effective.isFallbackToStarter && effective.effectiveTier !== 'starter';
  const monthlyPlanFee = isPaidActive
    ? getPlanAmount(effective.effectiveTier, 'monthly', billingCurrency)
    : getPlanAmount('growth', 'monthly', billingCurrency);

  const canComputeMultiple =
    isPaidActive &&
    monthlyPlanFee > 0 &&
    confirmedRevenue > 0 &&
    (params.store.currency === 'NPR' || params.store.currency === 'USD');

  const roiMultiple = canComputeMultiple
    ? Math.round((confirmedRevenue / monthlyPlanFee) * 10) / 10
    : null;

  return {
    monthKey,
    confirmedOrders,
    confirmedRevenue,
    aiDraftsUsed: Math.max(0, Math.round(params.usage?.aiDraftsCount ?? 0)),
    billingCurrency,
    monthlyPlanFee,
    roiMultiple,
    isTrial,
    isFallbackToStarter: effective.isFallbackToStarter,
    planName: PLAN_CATALOG[effective.effectiveTier].name,
    daysLeft: effective.health.daysLeft,
  };
}
