export type PlanTier = 'starter' | 'growth' | 'pro';
export type PlanStatus = 'active' | 'trialing' | 'past_due' | 'suspended';
export type PricingCurrency = 'NPR' | 'USD';
export type BillingCycle = 'monthly' | 'annual';

export const SUPER_ADMIN_EMAIL = 'jayraj.bhatta@gmail.com';
export const DEFAULT_SIGNUP_TRIAL_TIER: PlanTier = 'growth';
export const DEFAULT_SIGNUP_TRIAL_DAYS = 15;
export const ANNUAL_BILLING_MONTHS_CHARGED = 10;
export const DEFAULT_NPR_PER_USD = 135;

const PENDING_PLAN_STORAGE_KEY = 'socialdesk_launch_plan';

export interface PlanEntitlements {
  maxChannels: number;
  maxMonthlyOrders: number | null; // null = unlimited
  maxTeamSeats: number; // includes owner seat
  monthlyAiDraftLimit: number;
  commentAutoReply: boolean;
  onlinePayments: boolean;
  roundRobin: boolean;
  teamAnalytics: boolean;
}

export interface PlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  recommended?: boolean;
  priceNpr: number;
  priceUsd: number;
  trialDays: number;
  ctaLabel: string;
  limits: {
    channels: string;
    monthlyOrders: string;
    teamSeats: string;
  };
  entitlements: PlanEntitlements;
  features: string[];
}

export const PLAN_CATALOG: Record<PlanTier, PlanDefinition> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    tagline: 'Solo social sellers getting organized on Messenger or Instagram.',
    priceNpr: 0,
    priceUsd: 0,
    trialDays: 0,
    ctaLabel: 'Start Free on Starter',
    limits: {
      channels: '1 social channel',
      monthlyOrders: 'Up to 60 orders / mo',
      teamSeats: '1 owner seat',
    },
    entitlements: {
      maxChannels: 1,
      maxMonthlyOrders: 60,
      maxTeamSeats: 1,
      monthlyAiDraftLimit: 30,
      commentAutoReply: false,
      onlinePayments: false,
      roundRobin: false,
      teamAnalytics: false,
    },
    features: [
      'Unified DM & post-comment inbox',
      'Product catalog + mini shop link',
      'Manual QR, COD & order tracking',
      '30 catalog-grounded AI reply drafts / mo',
    ],
  },
  growth: {
    id: 'growth',
    name: 'Growth',
    tagline: 'Active shops converting FB, IG & WhatsApp DMs every day.',
    recommended: true,
    priceNpr: 1499,
    priceUsd: 15,
    trialDays: DEFAULT_SIGNUP_TRIAL_DAYS,
    ctaLabel: 'Start 15-Day Free Trial',
    limits: {
      channels: 'FB + IG + WhatsApp (3 channels)',
      monthlyOrders: 'Up to 500 orders / mo',
      teamSeats: 'Up to 3 seats (owner + 2 reps)',
    },
    entitlements: {
      maxChannels: 3,
      maxMonthlyOrders: 500,
      maxTeamSeats: 3,
      monthlyAiDraftLimit: 500,
      commentAutoReply: true,
      onlinePayments: true,
      roundRobin: true,
      teamAnalytics: false,
    },
    features: [
      '500 catalog-grounded AI reply drafts / mo',
      'Auto-DM & public comment keyword replies',
      'eSewa & Khalti checkout + PAN packing slips',
      'Round-robin routing & COD/RTO risk flags (save 2 mo on annual)',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'High-volume brands with larger sales teams and priority support.',
    priceNpr: 3499,
    priceUsd: 35,
    trialDays: DEFAULT_SIGNUP_TRIAL_DAYS,
    ctaLabel: 'Start 15-Day Pro Trial',
    limits: {
      channels: 'All channels + multi-post sync',
      monthlyOrders: 'Unlimited monthly orders',
      teamSeats: 'Up to 15 seats',
    },
    entitlements: {
      maxChannels: 99,
      maxMonthlyOrders: null,
      maxTeamSeats: 15,
      monthlyAiDraftLimit: 2500,
      commentAutoReply: true,
      onlinePayments: true,
      roundRobin: true,
      teamAnalytics: true,
    },
    features: [
      '2,500 AI reply drafts / mo & unlimited orders',
      'Full team performance & leakage analytics',
      'Priority WhatsApp & Meta onboarding help',
      'Custom rollout & multi-rep collision guard (save 2 mo on annual)',
    ],
  },
};

export const PLAN_LIST: PlanDefinition[] = [
  PLAN_CATALOG.starter,
  PLAN_CATALOG.growth,
  PLAN_CATALOG.pro,
];

export function isValidPlanTier(value: unknown): value is PlanTier {
  return value === 'starter' || value === 'growth' || value === 'pro';
}

export function isValidPlanStatus(value: unknown): value is PlanStatus {
  return (
    value === 'active' ||
    value === 'trialing' ||
    value === 'past_due' ||
    value === 'suspended'
  );
}

export function isValidBillingCycle(value: unknown): value is BillingCycle {
  return value === 'monthly' || value === 'annual';
}

export function getPlanDefinition(tier?: string | null): PlanDefinition {
  if (isValidPlanTier(tier)) {
    return PLAN_CATALOG[tier];
  }
  return PLAN_CATALOG.starter;
}

export function getPlanAmount(
  tier: PlanTier,
  cycle: BillingCycle,
  currency: PricingCurrency
): number {
  const plan = PLAN_CATALOG[tier];
  const monthly = currency === 'NPR' ? plan.priceNpr : plan.priceUsd;
  if (monthly <= 0) return 0;
  return cycle === 'annual' ? monthly * ANNUAL_BILLING_MONTHS_CHARGED : monthly;
}

export function getPlanMonthlyEquivalent(
  tier: PlanTier,
  cycle: BillingCycle,
  currency: PricingCurrency
): number {
  const total = getPlanAmount(tier, cycle, currency);
  return cycle === 'annual' ? Math.round((total / 12) * 100) / 100 : total;
}

export function formatPlanPrice(
  tier: PlanTier,
  currency: PricingCurrency,
  cycle: BillingCycle = 'monthly'
): string {
  const amount = getPlanAmount(tier, cycle, currency);
  if (currency === 'NPR') {
    return `Rs ${amount.toLocaleString('en-US')}`;
  }
  return `$${amount.toLocaleString('en-US')}`;
}

export function formatBillingAmount(amount: number, currency: PricingCurrency): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  if (currency === 'NPR') {
    return `Rs ${Math.round(safe).toLocaleString('en-US')}`;
  }
  return `$${safe.toLocaleString('en-US', {
    minimumFractionDigits: safe % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

export function getCurrentUsageMonthKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function estimateAiDraftCostUsd(
  model: string,
  inputTokens: number,
  outputTokens: number
): number {
  const inTok = Math.max(0, Number.isFinite(inputTokens) ? inputTokens : 0);
  const outTok = Math.max(0, Number.isFinite(outputTokens) ? outputTokens : 0);
  const isLite = model.toLowerCase().includes('flash-lite');
  const inputRatePerM = isLite ? 0.1 : 0.3;
  const outputRatePerM = isLite ? 0.4 : 2.5;
  const cost = (inTok / 1_000_000) * inputRatePerM + (outTok / 1_000_000) * outputRatePerM;
  return Math.round(cost * 1_000_000) / 1_000_000;
}

export function isSuperAdminEmail(email?: string | null): boolean {
  return (email ?? '').trim().toLowerCase() === SUPER_ADMIN_EMAIL;
}

export function computeTrialEndDate(days: number, fromMs = Date.now()): Date {
  const safeDays = Math.max(1, Math.min(365, Math.floor(days)));
  return new Date(fromMs + safeDays * 24 * 60 * 60 * 1000);
}

export function timestampToMillis(ts: unknown): number | null {
  if (!ts) return null;
  if (typeof ts === 'number' && Number.isFinite(ts)) return ts;
  if (ts instanceof Date) return ts.getTime();
  if (typeof ts === 'object') {
    const candidate = ts as { toMillis?: () => number; seconds?: number };
    if (typeof candidate.toMillis === 'function') {
      return candidate.toMillis();
    }
    if (typeof candidate.seconds === 'number') {
      return candidate.seconds * 1000;
    }
  }
  return null;
}

export function getTrialDaysRemaining(
  trialEndsAt: unknown,
  nowMs = Date.now()
): number | null {
  const endMs = timestampToMillis(trialEndsAt);
  if (endMs === null) return null;
  const diff = endMs - nowMs;
  if (diff <= 0) return 0;
  return Math.ceil(diff / (24 * 60 * 60 * 1000));
}

export function formatPlanStatusLabel(status?: string | null): string {
  switch (status) {
    case 'trialing':
      return 'Trial';
    case 'past_due':
      return 'Past Due';
    case 'suspended':
      return 'Suspended';
    case 'active':
    default:
      return 'Active';
  }
}

export type SubscriptionHealth =
  | 'healthy'
  | 'expiring_soon'
  | 'expired'
  | 'past_due'
  | 'suspended';

export interface SubscriptionHealthSummary {
  health: SubscriptionHealth;
  daysLeft: number | null;
  expiresAtMs: number | null;
  label: string;
}

export function getSubscriptionHealth(
  source: {
    planStatus?: string | null;
    trialEndsAt?: unknown;
    planExpiresAt?: unknown;
  },
  nowMs = Date.now()
): SubscriptionHealthSummary {
  const status = source.planStatus ?? 'active';
  if (status === 'suspended') {
    return {
      health: 'suspended',
      daysLeft: null,
      expiresAtMs: null,
      label: 'Suspended',
    };
  }
  if (status === 'past_due') {
    return {
      health: 'past_due',
      daysLeft: null,
      expiresAtMs: timestampToMillis(source.planExpiresAt ?? source.trialEndsAt),
      label: 'Past Due · Needs Renewal',
    };
  }

  const targetMs =
    status === 'trialing'
      ? timestampToMillis(source.trialEndsAt)
      : timestampToMillis(source.planExpiresAt);

  if (targetMs === null) {
    return {
      health: 'healthy',
      daysLeft: null,
      expiresAtMs: null,
      label: status === 'trialing' ? 'Trial Active' : 'Active',
    };
  }

  const diff = targetMs - nowMs;
  if (diff <= 0) {
    return {
      health: 'expired',
      daysLeft: 0,
      expiresAtMs: targetMs,
      label:
        status === 'trialing'
          ? 'Trial Expired · Using Starter Limits'
          : 'Expired · Using Starter Limits',
    };
  }

  const daysLeft = Math.ceil(diff / (24 * 60 * 60 * 1000));
  if (daysLeft <= 5) {
    return {
      health: 'expiring_soon',
      daysLeft,
      expiresAtMs: targetMs,
      label: status === 'trialing' ? `Trial ends in ${daysLeft}d` : `Renews in ${daysLeft}d`,
    };
  }

  return {
    health: 'healthy',
    daysLeft,
    expiresAtMs: targetMs,
    label: status === 'trialing' ? `Trial · ${daysLeft}d left` : `Active · ${daysLeft}d left`,
  };
}

export interface EffectivePlanState {
  rawTier: PlanTier;
  effectiveTier: PlanTier;
  effectivePlan: PlanDefinition;
  entitlements: PlanEntitlements;
  isFallbackToStarter: boolean;
  health: SubscriptionHealthSummary;
}

export function getEffectivePlanState(
  source: {
    planTier?: string | null;
    planStatus?: string | null;
    trialEndsAt?: unknown;
    planExpiresAt?: unknown;
  },
  nowMs = Date.now()
): EffectivePlanState {
  const rawTier: PlanTier = isValidPlanTier(source.planTier) ? source.planTier : 'starter';
  const health = getSubscriptionHealth(source, nowMs);
  const shouldFallback =
    rawTier !== 'starter' &&
    (health.health === 'expired' ||
      health.health === 'past_due' ||
      health.health === 'suspended');
  const effectiveTier: PlanTier = shouldFallback ? 'starter' : rawTier;
  const effectivePlan = PLAN_CATALOG[effectiveTier];
  return {
    rawTier,
    effectiveTier,
    effectivePlan,
    entitlements: effectivePlan.entitlements,
    isFallbackToStarter: shouldFallback,
    health,
  };
}

export function savePendingLaunchPlan(tier: PlanTier): void {
  if (typeof window === 'undefined') return;
  try {
    window.sessionStorage.setItem(PENDING_PLAN_STORAGE_KEY, tier);
  } catch {
    // Ignore storage unavailability
  }
}

export function peekPendingLaunchPlan(): PlanTier | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_PLAN_STORAGE_KEY);
    return isValidPlanTier(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function consumePendingLaunchPlan(): PlanTier | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(PENDING_PLAN_STORAGE_KEY);
    window.sessionStorage.removeItem(PENDING_PLAN_STORAGE_KEY);
    return isValidPlanTier(raw) ? raw : null;
  } catch {
    return null;
  }
}
