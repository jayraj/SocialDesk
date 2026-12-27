import {
  Conversation,
  Order,
  Product,
  SalespersonOption,
  SocialChannel,
  TeamRole,
} from '../types/socialdesk';
import { channelLabel } from './formatters';

export interface ChannelPerformanceRow {
  channel: SocialChannel | 'web';
  label: string;
  inquiries: number;
  ordersCreated: number;
  confirmedCount: number;
  cancelledCount: number;
  prepaidCount: number;
  sales: number;
  conversionRate: number;
  prepaidRate: number;
  revenueShare: number;
}

export interface LiveInboxQueueMetrics {
  unreadCount: number;
  unassignedUnreadCount: number;
  waitingOver30mCount: number;
  perRepOpenCounts: Record<string, { open: number; unread: number }>;
}

export interface RepeatBuyerMetrics {
  repeatOrdersCount: number;
  newBuyerOrdersCount: number;
  repeatOrderRate: number;
  repeatRevenue: number;
}

export interface HeroProductMetric {
  productId: string;
  name: string;
  sku?: string;
  unitsSold: number;
  ordersCount: number;
  revenue: number;
  stock?: number;
}

export interface HeroSalesRepMetric {
  uid: string;
  name: string;
  role?: TeamRole;
  closedOrders: number;
  shippedCount: number;
  sales: number;
}

export interface ConversionFunnelMetrics {
  inquiries: number;
  ordersCreated: number;
  confirmedOrders: number;
  shippedOrders: number;
  inquiryToOrderRate: number;
  orderToConfirmRate: number;
  confirmToShipRate: number;
}

export interface RepPerformanceRow {
  uid: string;
  name: string;
  role?: TeamRole;
  activeChats: number;
  closedOrders: number;
  cancelledOrders: number;
  revenue: number;
  cancelRate: number;
}

export function parseDashboardDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'object' && ts !== null) {
    const maybe = ts as { toDate?: () => Date; seconds?: number };
    if (typeof maybe.toDate === 'function') {
      const d = maybe.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof maybe.seconds === 'number') {
      const d = new Date(maybe.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function computeLiveInboxQueueMetrics(
  conversations: Conversation[],
  nowMs = Date.now()
): LiveInboxQueueMetrics {
  const THIRTY_MIN_MS = 30 * 60 * 1000;
  let unreadCount = 0;
  let unassignedUnreadCount = 0;
  let waitingOver30mCount = 0;
  const perRepOpenCounts: Record<string, { open: number; unread: number }> = {};

  for (const conv of conversations) {
    if (conv.unread) {
      unreadCount += 1;
      if (!conv.assignedToUid) {
        unassignedUnreadCount += 1;
      }
    }

    if (conv.status !== 'resolved') {
      if (conv.unread || conv.status === 'needs_reply') {
        const updatedAt = parseDashboardDate(conv.updatedAt) ?? parseDashboardDate(conv.createdAt);
        if (updatedAt && nowMs - updatedAt.getTime() >= THIRTY_MIN_MS) {
          waitingOver30mCount += 1;
        }
      }

      const repKey = conv.assignedToUid || '__unassigned__';
      if (!perRepOpenCounts[repKey]) {
        perRepOpenCounts[repKey] = { open: 0, unread: 0 };
      }
      perRepOpenCounts[repKey].open += 1;
      if (conv.unread) {
        perRepOpenCounts[repKey].unread += 1;
      }
    }
  }

  return {
    unreadCount,
    unassignedUnreadCount,
    waitingOver30mCount,
    perRepOpenCounts,
  };
}

export function computeChannelPerformance(params: {
  conversationsInRange: Conversation[];
  createdInRange: Order[];
  confirmedInRange: Order[];
  totalSales: number;
  isOrderPaid: (o: Order) => boolean;
}): ChannelPerformanceRow[] {
  const channels: Array<SocialChannel | 'web'> = ['facebook', 'instagram', 'whatsapp', 'web'];
  const map = new Map<SocialChannel | 'web', ChannelPerformanceRow>();

  for (const ch of channels) {
    map.set(ch, {
      channel: ch,
      label: channelLabel(ch),
      inquiries: 0,
      ordersCreated: 0,
      confirmedCount: 0,
      cancelledCount: 0,
      prepaidCount: 0,
      sales: 0,
      conversionRate: 0,
      prepaidRate: 0,
      revenueShare: 0,
    });
  }

  for (const conv of params.conversationsInRange) {
    const row = map.get(conv.channel);
    if (row) row.inquiries += 1;
  }

  for (const o of params.createdInRange) {
    const ch: SocialChannel | 'web' = o.channel || 'facebook';
    const row = map.get(ch);
    if (row) {
      row.ordersCreated += 1;
      if (o.status === 'cancelled') row.cancelledCount += 1;
    }
  }

  for (const o of params.confirmedInRange) {
    const ch: SocialChannel | 'web' = o.channel || 'facebook';
    const row = map.get(ch);
    if (row) {
      row.confirmedCount += 1;
      row.sales += Number(o.total) || 0;
      if (params.isOrderPaid(o)) row.prepaidCount += 1;
    }
  }

  return channels
    .map((ch) => {
      const row = map.get(ch)!;
      const denom = Math.max(row.inquiries, row.ordersCreated);
      return {
        ...row,
        conversionRate:
          denom > 0 ? Math.min(100, Math.round((row.confirmedCount / denom) * 100)) : 0,
        prepaidRate:
          row.confirmedCount > 0
            ? Math.round((row.prepaidCount / row.confirmedCount) * 100)
            : 0,
        revenueShare:
          params.totalSales > 0 ? Math.round((row.sales / params.totalSales) * 100) : 0,
      };
    })
    .filter((row) => row.channel !== 'web' || row.ordersCreated > 0 || row.confirmedCount > 0);
}

export function computeRepeatBuyerMetrics(params: {
  allOrders: Order[];
  confirmedInRange: Order[];
  isOrderConfirmedOrPaid: (o: Order) => boolean;
}): RepeatBuyerMetrics {
  const firstOrderIdByCustomer = new Map<string, { id: string; timeMs: number }>();

  for (const o of params.allOrders) {
    if (!params.isOrderConfirmedOrPaid(o) || !o.customerId) continue;
    const t =
      parseDashboardDate(o.confirmedAt)?.getTime() ??
      parseDashboardDate(o.paidAt)?.getTime() ??
      parseDashboardDate(o.createdAt)?.getTime() ??
      0;
    const existing = firstOrderIdByCustomer.get(o.customerId);
    if (!existing || t < existing.timeMs || (t === existing.timeMs && o.id < existing.id)) {
      firstOrderIdByCustomer.set(o.customerId, { id: o.id, timeMs: t });
    }
  }

  let repeatOrdersCount = 0;
  let newBuyerOrdersCount = 0;
  let repeatRevenue = 0;

  for (const o of params.confirmedInRange) {
    const first = o.customerId ? firstOrderIdByCustomer.get(o.customerId) : undefined;
    const isRepeat = Boolean(first && first.id !== o.id);
    if (isRepeat) {
      repeatOrdersCount += 1;
      repeatRevenue += Number(o.total) || 0;
    } else {
      newBuyerOrdersCount += 1;
    }
  }

  const total = repeatOrdersCount + newBuyerOrdersCount;
  return {
    repeatOrdersCount,
    newBuyerOrdersCount,
    repeatOrderRate: total > 0 ? Math.round((repeatOrdersCount / total) * 100) : 0,
    repeatRevenue,
  };
}

export function computeHeroProduct(
  confirmedInRange: Order[],
  products: Product[]
): HeroProductMetric | null {
  const byProduct = new Map<
    string,
    {
      productId: string;
      name: string;
      sku?: string;
      unitsSold: number;
      orderIds: Set<string>;
      revenue: number;
    }
  >();

  for (const order of confirmedInRange) {
    if (!Array.isArray(order.items)) continue;
    for (const item of order.items) {
      const rawId = (item.productId || '').trim();
      const rawName = (item.productName || '').trim();
      if (!rawId && !rawName) continue;
      const key = rawId || rawName.toLowerCase();
      const qty = Math.max(1, Number(item.qty) || 1);
      const lineTotal = qty * (Number(item.unitPrice) || 0);

      let entry = byProduct.get(key);
      if (!entry) {
        entry = {
          productId: rawId,
          name: rawName || 'Product',
          sku: item.sku,
          unitsSold: 0,
          orderIds: new Set<string>(),
          revenue: 0,
        };
        byProduct.set(key, entry);
      }
      entry.unitsSold += qty;
      entry.orderIds.add(order.id);
      entry.revenue += lineTotal;
      if (!entry.sku && item.sku) entry.sku = item.sku;
    }
  }

  let best: HeroProductMetric | null = null;
  for (const entry of byProduct.values()) {
    const matched =
      products.find((p) => p.id === entry.productId) ??
      products.find(
        (p) =>
          (entry.sku && p.sku.toLowerCase() === entry.sku.toLowerCase()) ||
          p.name.toLowerCase() === entry.name.toLowerCase()
      );
    const candidate: HeroProductMetric = {
      productId: matched?.id ?? entry.productId,
      name: matched?.name || entry.name,
      sku: matched?.sku || entry.sku,
      unitsSold: entry.unitsSold,
      ordersCount: entry.orderIds.size,
      revenue: entry.revenue,
      stock: matched ? matched.stock : undefined,
    };

    if (
      !best ||
      candidate.unitsSold > best.unitsSold ||
      (candidate.unitsSold === best.unitsSold && candidate.revenue > best.revenue) ||
      (candidate.unitsSold === best.unitsSold &&
        candidate.revenue === best.revenue &&
        candidate.ordersCount > best.ordersCount)
    ) {
      best = candidate;
    }
  }

  return best;
}

export function computeHeroSalesRep(
  confirmedInRange: Order[],
  teamRoster: SalespersonOption[]
): HeroSalesRepMetric | null {
  const byRep = new Map<string, HeroSalesRepMetric>();

  for (const order of confirmedInRange) {
    const repUid = (
      order.confirmedByUid ||
      order.assignedToUid ||
      order.createdByUid ||
      ''
    ).trim();
    const rosterMatch = repUid ? teamRoster.find((r) => r.uid === repUid) : undefined;
    const repName = (
      rosterMatch?.displayName ||
      order.confirmedByName ||
      order.assignedToName ||
      order.createdByName ||
      ''
    ).trim();

    if (!repUid && !repName) continue;
    const key = repUid || `name:${repName.toLowerCase()}`;
    let entry = byRep.get(key);
    if (!entry) {
      entry = {
        uid: repUid,
        name: repName || 'Team Member',
        role: rosterMatch?.role,
        closedOrders: 0,
        shippedCount: 0,
        sales: 0,
      };
      byRep.set(key, entry);
    }
    entry.closedOrders += 1;
    if (order.status === 'shipped') entry.shippedCount += 1;
    entry.sales += Number(order.total) || 0;
  }

  let best: HeroSalesRepMetric | null = null;
  for (const candidate of byRep.values()) {
    if (
      !best ||
      candidate.closedOrders > best.closedOrders ||
      (candidate.closedOrders === best.closedOrders && candidate.sales > best.sales)
    ) {
      best = candidate;
    }
  }

  return best;
}

export function computeConversionFunnel(params: {
  conversationsInRange: Conversation[];
  createdInRange: Order[];
  confirmedInRange: Order[];
  shippedInRange: Order[];
}): ConversionFunnelMetrics {
  const inquiries = params.conversationsInRange.length;
  const ordersCreated = params.createdInRange.length;
  const confirmedOrders = params.confirmedInRange.length;
  const shippedOrders = params.shippedInRange.length;

  return {
    inquiries,
    ordersCreated,
    confirmedOrders,
    shippedOrders,
    inquiryToOrderRate:
      inquiries > 0 ? Math.min(100, Math.round((ordersCreated / inquiries) * 100)) : 0,
    orderToConfirmRate:
      ordersCreated > 0
        ? Math.min(100, Math.round((confirmedOrders / ordersCreated) * 100))
        : 0,
    confirmToShipRate:
      confirmedOrders > 0
        ? Math.min(100, Math.round((shippedOrders / confirmedOrders) * 100))
        : 0,
  };
}

export function computeRepPerformance(params: {
  ordersInRange: Order[];
  allConversations: Conversation[];
  teamRoster: SalespersonOption[];
  isOrderConfirmedOrPaid: (o: Order) => boolean;
}): RepPerformanceRow[] {
  const map = new Map<string, RepPerformanceRow>();

  for (const rep of params.teamRoster) {
    if (!rep.uid) continue;
    map.set(rep.uid, {
      uid: rep.uid,
      name: rep.displayName || rep.email || 'Team Member',
      role: rep.role,
      activeChats: 0,
      closedOrders: 0,
      cancelledOrders: 0,
      revenue: 0,
      cancelRate: 0,
    });
  }

  for (const conv of params.allConversations) {
    if (conv.status === 'resolved') continue;
    const uid = (conv.assignedToUid || '').trim();
    if (!uid) continue;
    let entry = map.get(uid);
    if (!entry) {
      entry = {
        uid,
        name: conv.assignedToName || 'Team Member',
        activeChats: 0,
        closedOrders: 0,
        cancelledOrders: 0,
        revenue: 0,
        cancelRate: 0,
      };
      map.set(uid, entry);
    }
    entry.activeChats += 1;
  }

  for (const order of params.ordersInRange) {
    const uid = (
      order.confirmedByUid ||
      order.assignedToUid ||
      order.createdByUid ||
      ''
    ).trim();
    const rosterMatch = uid ? params.teamRoster.find((r) => r.uid === uid) : undefined;
    const name = (
      rosterMatch?.displayName ||
      order.confirmedByName ||
      order.assignedToName ||
      order.createdByName ||
      ''
    ).trim();

    if (!uid && !name) continue;
    const key = uid || `name:${name.toLowerCase()}`;
    let entry = map.get(key);
    if (!entry) {
      entry = {
        uid,
        name: name || 'Team Member',
        role: rosterMatch?.role,
        activeChats: 0,
        closedOrders: 0,
        cancelledOrders: 0,
        revenue: 0,
        cancelRate: 0,
      };
      map.set(key, entry);
    }
    if (order.status === 'cancelled') {
      entry.cancelledOrders += 1;
    } else if (params.isOrderConfirmedOrPaid(order)) {
      entry.closedOrders += 1;
      entry.revenue += Number(order.total) || 0;
    }
  }

  return Array.from(map.values())
    .filter(
      (r) => r.activeChats > 0 || r.closedOrders > 0 || r.cancelledOrders > 0 || Boolean(r.role)
    )
    .map((r) => {
      const denom = r.closedOrders + r.cancelledOrders;
      return {
        ...r,
        cancelRate: denom > 0 ? Math.round((r.cancelledOrders / denom) * 100) : 0,
      };
    })
    .sort((a, b) => {
      if (b.revenue !== a.revenue) return b.revenue - a.revenue;
      if (b.closedOrders !== a.closedOrders) return b.closedOrders - a.closedOrders;
      return b.activeChats - a.activeChats;
    });
}

function escapeCsvCell(val: string | number): string {
  const str = String(val ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function buildOrdersReportCsv(orders: Order[]): string {
  const headers = [
    'Order Number',
    'Created At',
    'Customer Name',
    'Customer Phone',
    'Channel',
    'Confirmed By',
    'Payment Method',
    'Payment Status',
    'Order Status',
    'Total',
  ];

  const rows = orders.map((o) => {
    const created = parseDashboardDate(o.createdAt);
    return [
      o.orderNumber,
      created ? created.toISOString() : '',
      o.customerName,
      o.customerPhone ?? '',
      channelLabel(o.channel || 'facebook'),
      o.confirmedByName || o.createdByName || o.assignedToName || 'Unassigned',
      o.paymentMethod || 'qr_prepaid',
      o.paymentStatus || 'unpaid',
      o.status,
      Number(o.total || 0).toFixed(2),
    ]
      .map(escapeCsvCell)
      .join(',');
  });

  return [headers.map(escapeCsvCell).join(','), ...rows].join('\n');
}
