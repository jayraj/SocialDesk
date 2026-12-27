import type { CurrencyCode, DeliveryZone } from '../types/socialdesk.ts';

const THRESHOLD_CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  NPR: 'Rs ',
  PHP: '₱',
  SGD: 'S$',
  AUD: 'A$',
};

function formatThresholdMoney(amount: number, currency: CurrencyCode = 'USD'): string {
  const sym = THRESHOLD_CURRENCY_SYMBOLS[currency] ?? '$';
  return `${sym}${amount.toFixed(2)}`;
}

export interface ShippingFeeInput {
  deliveryZone: DeliveryZone;
  insideFee: number;
  outsideFee: number;
  subtotal: number;
  freeShippingThreshold?: number;
}

export interface ShippingFeeResult {
  baseFee: number;
  effectiveFee: number;
  freeByThreshold: boolean;
  threshold: number;
  remainingForFree: number;
  progressPct: number;
}

export function normalizeFreeShippingThreshold(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.min(1_000_000, Math.round(num * 100) / 100);
}

export function computeEffectiveShippingFee(input: ShippingFeeInput): ShippingFeeResult {
  const insideFee = Math.max(0, Number(input.insideFee) || 0);
  const outsideFee = Math.max(0, Number(input.outsideFee) || 0);
  const subtotal = Math.max(0, Number(input.subtotal) || 0);
  const threshold = normalizeFreeShippingThreshold(input.freeShippingThreshold);

  const baseFee =
    input.deliveryZone === 'pickup'
      ? 0
      : input.deliveryZone === 'outside_valley'
        ? outsideFee
        : insideFee;

  if (input.deliveryZone === 'pickup') {
    return {
      baseFee: 0,
      effectiveFee: 0,
      freeByThreshold: false,
      threshold,
      remainingForFree: 0,
      progressPct: 100,
    };
  }

  const freeByThreshold = threshold > 0 && baseFee > 0 && subtotal >= threshold;
  const remainingForFree = threshold > 0 ? Math.max(0, threshold - subtotal) : 0;
  const progressPct =
    threshold > 0 ? Math.max(0, Math.min(100, Math.round((subtotal / threshold) * 100))) : 0;

  return {
    baseFee,
    effectiveFee: freeByThreshold ? 0 : baseFee,
    freeByThreshold,
    threshold,
    remainingForFree,
    progressPct,
  };
}

export function computeFreeShippingNudge(params: {
  deliveryZone: DeliveryZone;
  insideFee: number;
  outsideFee: number;
  unitPrice: number;
  qty: number;
  maxQty: number;
  freeShippingThreshold?: number;
  currency: CurrencyCode;
}): {
  show: boolean;
  unlocked: boolean;
  progressPct: number;
  label: string;
  addQtyNeeded: number;
  canAddOneTap: boolean;
} {
  const subtotal = Math.max(0, Number(params.unitPrice) || 0) * Math.max(1, Number(params.qty) || 1);
  const result = computeEffectiveShippingFee({
    deliveryZone: params.deliveryZone,
    insideFee: params.insideFee,
    outsideFee: params.outsideFee,
    subtotal,
    freeShippingThreshold: params.freeShippingThreshold,
  });

  if (params.deliveryZone === 'pickup' || result.threshold <= 0 || result.baseFee <= 0) {
    return {
      show: false,
      unlocked: false,
      progressPct: 0,
      label: '',
      addQtyNeeded: 0,
      canAddOneTap: false,
    };
  }

  if (result.freeByThreshold) {
    return {
      show: true,
      unlocked: true,
      progressPct: 100,
      label: `Free delivery unlocked (saved ${formatThresholdMoney(result.baseFee, params.currency)})`,
      addQtyNeeded: 0,
      canAddOneTap: false,
    };
  }

  const unitPrice = Math.max(0, Number(params.unitPrice) || 0);
  const addQtyNeeded = unitPrice > 0 ? Math.ceil(result.remainingForFree / unitPrice) : 0;
  const canAddOneTap = addQtyNeeded > 0 && params.qty + addQtyNeeded <= params.maxQty;

  const label =
    addQtyNeeded > 0 && canAddOneTap
      ? `Add ${addQtyNeeded} more (${formatThresholdMoney(result.remainingForFree, params.currency)}) for FREE delivery`
      : `Add ${formatThresholdMoney(result.remainingForFree, params.currency)} more for FREE delivery`;

  return {
    show: true,
    unlocked: false,
    progressPct: result.progressPct,
    label,
    addQtyNeeded,
    canAddOneTap,
  };
}
