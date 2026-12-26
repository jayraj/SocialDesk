import type { Order } from '../types/socialdesk.ts';

export const CANCEL_REASON_PRESETS = [
  'Fake / Prank Order',
  'Unreachable / Phone Off',
  'Refused Delivery (RTO)',
  'Customer Changed Mind',
  'Out of Stock',
  'Duplicate Order',
] as const;

const HIGH_SEVERITY_REASON_REGEX = /\b(fake|prank|refused|unreachable|phone\s*off|rto|no\s*answer|didn't\s*pick|not\s*picking|rejected|fraud)\b/i;

export interface CodRiskSummary {
  normalizedPhone: string;
  totalOrders: number;
  cancelledCodCount: number;
  rtoCount: number;
  shippedCount: number;
  riskLevel: 'none' | 'watch' | 'high';
  reliabilityTier: 'trusted' | 'new' | 'watch' | 'high';
  badgeLabel: string;
}

export function isHighSeverityCancelReason(reason?: string): boolean {
  return Boolean(reason && HIGH_SEVERITY_REASON_REGEX.test(reason));
}

export function normalizeRiskPhone(raw?: string): string {
  const digits = (raw ?? '').replace(/\D+/g, '');
  if (digits.length < 6) return '';
  // Compare last 10 digits so +977 98... and 98... match cleanly
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function buildCodRiskMap(orders: Order[]): Map<string, CodRiskSummary> {
  const map = new Map<string, CodRiskSummary>();
  for (const order of orders) {
    const key = normalizeRiskPhone(order.customerPhone);
    if (!key) continue;
    const entry = map.get(key) ?? {
      normalizedPhone: key,
      totalOrders: 0,
      cancelledCodCount: 0,
      rtoCount: 0,
      shippedCount: 0,
      riskLevel: 'none' as const,
      reliabilityTier: 'new' as const,
      badgeLabel: 'New Buyer',
    };
    entry.totalOrders += 1;
    if (order.status === 'shipped') {
      entry.shippedCount += 1;
    }
    if (order.status === 'cancelled') {
      const isCod = order.paymentMethod === 'cod';
      const severe = isHighSeverityCancelReason(order.cancelReason);
      if (isCod) {
        entry.cancelledCodCount += 1;
      }
      if (severe) {
        entry.rtoCount += 1;
      }
    }

    if (entry.cancelledCodCount >= 2 || entry.rtoCount >= 1) {
      entry.riskLevel = 'high';
      entry.reliabilityTier = 'high';
      entry.badgeLabel =
        entry.rtoCount >= 1
          ? `High RTO Risk (${entry.rtoCount} flagged)`
          : `High Risk (${entry.cancelledCodCount} cancelled COD)`;
    } else if (entry.cancelledCodCount === 1) {
      entry.riskLevel = 'watch';
      entry.reliabilityTier = 'watch';
      entry.badgeLabel = 'Watch · 1 cancelled COD';
    } else if (entry.shippedCount >= 1) {
      entry.riskLevel = 'none';
      entry.reliabilityTier = 'trusted';
      entry.badgeLabel = `Trusted · ${entry.shippedCount} shipped`;
    } else {
      entry.riskLevel = 'none';
      entry.reliabilityTier = 'new';
      entry.badgeLabel = 'New Buyer';
    }
    map.set(key, entry);
  }
  return map;
}

export function getCodRiskForPhone(
  map: Map<string, CodRiskSummary>,
  rawPhone?: string
): CodRiskSummary | null {
  const key = normalizeRiskPhone(rawPhone);
  if (!key) return null;
  const entry = map.get(key);
  if (!entry || (entry.cancelledCodCount === 0 && entry.rtoCount === 0)) return null;
  return entry;
}

export function getCodReliabilityForPhone(
  map: Map<string, CodRiskSummary>,
  rawPhone?: string
): CodRiskSummary | null {
  const key = normalizeRiskPhone(rawPhone);
  if (!key) return null;
  return map.get(key) ?? null;
}
