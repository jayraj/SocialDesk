import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  Download,
  Inbox,
  Package,
  TrendingUp,
} from 'lucide-react';
import {
  Conversation,
  Order,
  OrderStatus,
  PlatformUsageMonth,
  Product,
  SalespersonOption,
  StoreProfile,
} from '../types/socialdesk';
import {
  buildOrdersReportCsv,
  computeChannelPerformance,
  computeConversionFunnel,
  computeHeroProduct,
  computeHeroSalesRep,
  computeLiveInboxQueueMetrics,
  computeRepPerformance,
  computeRepeatBuyerMetrics,
  parseDashboardDate,
} from '../utils/dashboardMetrics';
import { formatMoney } from '../utils/formatters';
import { computeMerchantMonthlyRoi } from '../utils/planLimits';
import { formatBillingAmount } from '../config/plans';

export type DashboardRangePreset = 'today' | '7d' | '30d' | 'custom';

interface AdminDashboardViewProps {
  store: StoreProfile;
  currentUserUid: string;
  teamRoster: SalespersonOption[];
  orders: Order[];
  products: Product[];
  conversations?: Conversation[];
  usage?: PlatformUsageMonth | null;
  onInspectRepOrders?: (repUid: string) => void;
  onOpenOrdersTab: (statusFilter?: 'all' | 'cod_pending' | OrderStatus) => void;
  onOpenCatalogTab?: () => void;
  onOpenInboxTab?: () => void;
  onOpenBillingTab?: () => void;
}

interface ChartBucket {
  key: string;
  label: string;
  shortLabel: string;
  totalOrders: number;
  confirmedOrders: number;
  shippedOrders: number;
  sales: number;
}

function toLocalDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function isOrderConfirmedOrPaid(o: Order): boolean {
  if (o.status === 'cancelled') return false;
  return (
    o.status === 'confirmed' ||
    o.status === 'paid' ||
    o.status === 'shipped' ||
    o.paymentStatus === 'paid'
  );
}

function isOrderPaid(o: Order): boolean {
  return o.paymentStatus === 'paid' || o.status === 'paid';
}

function getOrderConfirmationDate(o: Order): Date | null {
  return (
    parseDashboardDate(o.confirmedAt) ||
    parseDashboardDate(o.paidAt) ||
    parseDashboardDate(o.updatedAt) ||
    parseDashboardDate(o.createdAt)
  );
}

function getOrderShippedDate(o: Order): Date | null {
  return (
    parseDashboardDate(o.shippedAt) ||
    parseDashboardDate(o.updatedAt) ||
    parseDashboardDate(o.createdAt)
  );
}

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({
  store,
  currentUserUid,
  teamRoster,
  orders,
  products,
  conversations = [],
  usage = null,
  onInspectRepOrders,
  onOpenOrdersTab,
  onOpenCatalogTab,
  onOpenInboxTab,
  onOpenBillingTab,
}) => {
  const monthlyRoi = useMemo(
    () => computeMerchantMonthlyRoi({ store, orders, usage }),
    [store, orders, usage]
  );
  const [rangePreset, setRangePreset] = useState<DashboardRangePreset>('today');
  const [customDate, setCustomDate] = useState<string>(() =>
    toLocalDateInputValue(new Date())
  );
  const [chartMetric, setChartMetric] = useState<'sales' | 'orders'>('sales');
  const [hoveredBucketKey, setHoveredBucketKey] = useState<string | null>(null);

  const windowBounds = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
    const todayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);

    if (rangePreset === 'today') {
      return {
        start: todayStart,
        end: todayEnd,
        isSingleDay: true,
        label: 'Today',
      };
    }
    if (rangePreset === 'custom') {
      const [yy, mm, dd] = customDate.split('-').map((n) => Number.parseInt(n, 10));
      const base =
        Number.isFinite(yy) && Number.isFinite(mm) && Number.isFinite(dd)
          ? new Date(yy, mm - 1, dd)
          : todayStart;
      const start = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 0, 0, 0, 0);
      const end = new Date(base.getFullYear(), base.getMonth(), base.getDate(), 23, 59, 59, 999);
      return {
        start,
        end,
        isSingleDay: true,
        label: start.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
      };
    }

    const days = rangePreset === '7d' ? 7 : 30;
    const start = new Date(todayStart);
    start.setDate(start.getDate() - (days - 1));
    return {
      start,
      end: todayEnd,
      isSingleDay: false,
      label: rangePreset === '7d' ? 'Last 7 Days' : 'Last 30 Days',
    };
  }, [rangePreset, customDate]);

  const inRange = (d: Date | null) =>
    Boolean(
      d &&
        d.getTime() >= windowBounds.start.getTime() &&
        d.getTime() <= windowBounds.end.getTime()
    );

  const report = useMemo(() => {
    const createdInRange: Order[] = [];
    const confirmedInRange: Order[] = [];
    const shippedInRange: Order[] = [];
    const cancelledInRange: Order[] = [];

    const yStart = new Date(windowBounds.start);
    yStart.setDate(yStart.getDate() - 1);
    const yEnd = new Date(windowBounds.end);
    yEnd.setDate(yEnd.getDate() - 1);
    let yesterdaySales = 0;

    for (const o of orders) {
      const createdAt = parseDashboardDate(o.createdAt);
      if (inRange(createdAt)) {
        createdInRange.push(o);
        if (o.status === 'cancelled') {
          cancelledInRange.push(o);
        }
      }

      if (isOrderConfirmedOrPaid(o)) {
        const cDate = getOrderConfirmationDate(o);
        if (inRange(cDate)) {
          confirmedInRange.push(o);
        }
        if (
          rangePreset === 'today' &&
          cDate &&
          cDate.getTime() >= yStart.getTime() &&
          cDate.getTime() <= yEnd.getTime()
        ) {
          yesterdaySales += Number(o.total) || 0;
        }
      }

      if (o.status === 'shipped') {
        const sDate = getOrderShippedDate(o);
        if (inRange(sDate)) {
          shippedInRange.push(o);
        }
      }
    }

    const pendingInRange = createdInRange.filter(
      (o) => o.status === 'pending' && o.paymentStatus !== 'paid'
    );

    const qrPaidOrders = confirmedInRange.filter((o) => isOrderPaid(o));
    const codConfirmedOrders = confirmedInRange.filter((o) => !isOrderPaid(o));

    const qrSales = qrPaidOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const codSales = codConfirmedOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
    const totalSales = qrSales + codSales;

    const pendingLeakageRevenue = pendingInRange.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    const cancelledLeakageRevenue = cancelledInRange.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    const totalMissedRevenue = pendingLeakageRevenue + cancelledLeakageRevenue;
    const overallOrderConversionRate =
      createdInRange.length > 0
        ? Math.min(100, Math.round((confirmedInRange.length / createdInRange.length) * 100))
        : 0;

    // Live Store Queues
    const livePendingCount = orders.filter(
      (o) => o.status === 'pending' && o.paymentStatus !== 'paid'
    ).length;
    const liveReadyToShipCount = orders.filter(
      (o) =>
        o.status !== 'shipped' &&
        o.status !== 'cancelled' &&
        (o.status === 'confirmed' || o.status === 'paid' || o.paymentStatus === 'paid')
    ).length;
    const liveCodUncollected = orders.filter(
      (o) => o.status === 'shipped' && !isOrderPaid(o)
    );
    const liveCodUncollectedTotal = liveCodUncollected.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    const livePendingSettlementCount = orders.filter(
      (o) =>
        o.status === 'cancelled' &&
        isOrderPaid(o) &&
        (!o.settlementStatus || o.settlementStatus === 'pending_settlement')
    ).length;

    const liveInbox = computeLiveInboxQueueMetrics(conversations);

    const conversationsInRange = conversations.filter((c) => {
      const d = parseDashboardDate(c.createdAt) || parseDashboardDate(c.updatedAt);
      return inRange(d);
    });

    const channelRows = computeChannelPerformance({
      conversationsInRange,
      createdInRange,
      confirmedInRange,
      totalSales,
      isOrderPaid,
    });

    const repeatBuyers = computeRepeatBuyerMetrics({
      allOrders: orders,
      confirmedInRange,
      isOrderConfirmedOrPaid,
    });

    const heroProduct = computeHeroProduct(confirmedInRange, products);
    const heroSalesRep = computeHeroSalesRep(confirmedInRange, teamRoster);
    const conversionFunnel = computeConversionFunnel({
      conversationsInRange,
      createdInRange,
      confirmedInRange,
      shippedInRange,
    });
    const repPerformance = computeRepPerformance({
      ordersInRange: createdInRange,
      allConversations: conversations,
      teamRoster,
      isOrderConfirmedOrPaid,
    });

    // Trend Buckets
    const buckets: ChartBucket[] = [];
    const bucketMap = new Map<string, ChartBucket>();

    if (windowBounds.isSingleDay) {
      for (let h = 0; h < 24; h++) {
        const key = String(h).padStart(2, '0');
        const label =
          h === 0
            ? '12 AM'
            : h < 12
              ? `${h} AM`
              : h === 12
                ? '12 PM'
                : `${h - 12} PM`;
        const shortLabel = h % 4 === 0 ? `${String(h).padStart(2, '0')}h` : '';
        const bucket: ChartBucket = {
          key,
          label,
          shortLabel,
          totalOrders: 0,
          confirmedOrders: 0,
          shippedOrders: 0,
          sales: 0,
        };
        buckets.push(bucket);
        bucketMap.set(key, bucket);
      }
      for (const o of createdInRange) {
        const d = parseDashboardDate(o.createdAt);
        const b = d ? bucketMap.get(String(d.getHours()).padStart(2, '0')) : undefined;
        if (b) b.totalOrders += 1;
      }
      for (const o of confirmedInRange) {
        const d = getOrderConfirmationDate(o);
        const b = d ? bucketMap.get(String(d.getHours()).padStart(2, '0')) : undefined;
        if (b) {
          b.confirmedOrders += 1;
          b.sales += Number(o.total) || 0;
        }
      }
      for (const o of shippedInRange) {
        const d = getOrderShippedDate(o);
        const b = d ? bucketMap.get(String(d.getHours()).padStart(2, '0')) : undefined;
        if (b) b.shippedOrders += 1;
      }
    } else {
      const cursor = new Date(windowBounds.start);
      while (cursor <= windowBounds.end) {
        const key = toLocalDateInputValue(cursor);
        const label = cursor.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        const shortLabel =
          rangePreset === '7d'
            ? cursor.toLocaleDateString(undefined, { weekday: 'short' })
            : cursor.getDate() === 1 || cursor.getDate() % 5 === 0
              ? String(cursor.getDate())
              : '';
        const bucket: ChartBucket = {
          key,
          label,
          shortLabel,
          totalOrders: 0,
          confirmedOrders: 0,
          shippedOrders: 0,
          sales: 0,
        };
        buckets.push(bucket);
        bucketMap.set(key, bucket);
        cursor.setDate(cursor.getDate() + 1);
      }

      for (const o of createdInRange) {
        const d = parseDashboardDate(o.createdAt);
        const b = d ? bucketMap.get(toLocalDateInputValue(d)) : undefined;
        if (b) b.totalOrders += 1;
      }
      for (const o of confirmedInRange) {
        const d = getOrderConfirmationDate(o);
        const b = d ? bucketMap.get(toLocalDateInputValue(d)) : undefined;
        if (b) {
          b.confirmedOrders += 1;
          b.sales += Number(o.total) || 0;
        }
      }
      for (const o of shippedInRange) {
        const d = getOrderShippedDate(o);
        const b = d ? bucketMap.get(toLocalDateInputValue(d)) : undefined;
        if (b) b.shippedOrders += 1;
      }
    }

    return {
      createdInRange,
      confirmedCount: confirmedInRange.length,
      shippedCount: shippedInRange.length,
      pendingCount: pendingInRange.length,
      cancelledCount: cancelledInRange.length,
      totalSales,
      qrSales,
      codSales,
      yesterdaySales,
      totalMissedRevenue,
      overallOrderConversionRate,
      livePendingCount,
      liveReadyToShipCount,
      liveCodUncollectedCount: liveCodUncollected.length,
      liveCodUncollectedTotal,
      livePendingSettlementCount,
      liveInbox,
      channelRows,
      repeatBuyers,
      heroProduct,
      heroSalesRep,
      conversionFunnel,
      repPerformance,
      buckets,
    };
  }, [orders, products, teamRoster, conversations, windowBounds, rangePreset]);

  const maxBucketValue = useMemo(() => {
    const maxVal = report.buckets.reduce((max, b) => {
      const v = chartMetric === 'sales' ? b.sales : Math.max(b.totalOrders, b.confirmedOrders);
      return Math.max(max, v);
    }, 0);
    return maxVal > 0 ? maxVal : 1;
  }, [report.buckets, chartMetric]);

  const inspectedBucket = useMemo(() => {
    if (hoveredBucketKey) {
      return report.buckets.find((b) => b.key === hoveredBucketKey) ?? null;
    }
    const nonEmpty = [...report.buckets]
      .reverse()
      .find((b) => b.confirmedOrders > 0 || b.totalOrders > 0);
    return nonEmpty ?? null;
  }, [hoveredBucketKey, report.buckets]);

  const handleExportCsv = () => {
    const csv = buildOrdersReportCsv(report.createdInRange);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `socialdesk-orders-${rangePreset === 'custom' ? customDate : rangePreset}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-4 sm:space-y-5">
      {/* Lean Header & Period Controls */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight text-[#0F172A] flex items-center gap-2">
            <BarChart3 className="w-4 h-4 text-[#2563EB]" />
            <span>Store Overview</span>
          </h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            <strong className="text-[#0F172A] font-semibold">{windowBounds.label}</strong>
            {' · '}Revenue, order queues, and social channels at a glance
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto max-w-full">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7d', label: '7 Days' },
                { id: '30d', label: '30 Days' },
                { id: 'custom', label: 'Date' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setRangePreset(item.id);
                  setHoveredBucketKey(null);
                }}
                className={`min-h-[34px] px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  rangePreset === item.id
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {rangePreset === 'custom' && (
            <label className="inline-flex items-center gap-1.5 min-h-[36px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]">
              <Calendar className="w-3.5 h-3.5 text-[#64748B]" />
              <input
                type="date"
                value={customDate}
                max={toLocalDateInputValue(new Date())}
                onChange={(e) => {
                  if (e.target.value) {
                    setCustomDate(e.target.value);
                    setHoveredBucketKey(null);
                  }
                }}
                aria-label="Select report date"
                className="bg-transparent font-mono text-xs text-[#0F172A] focus:outline-none"
              />
            </label>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={report.createdInRange.length === 0}
            title="Export orders in this period as CSV"
            className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#64748B]" />
            <span>Export CSV</span>
          </button>
        </div>
      </section>

      {/* 4 Essential KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Confirmed Revenue</span>
            <TrendingUp className="w-3.5 h-3.5 text-[#16A34A]" />
          </div>
          <div className="mt-1 text-xl sm:text-2xl font-mono tabular-nums font-bold text-[#0F172A]">
            {formatMoney(report.totalSales, store.currency)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] font-mono tabular-nums leading-snug">
            Prepaid {formatMoney(report.qrSales, store.currency)} · COD{' '}
            {formatMoney(report.codSales, store.currency)}
            {rangePreset === 'today' && report.yesterdaySales > 0
              ? ` · Yest ${formatMoney(report.yesterdaySales, store.currency)}`
              : ''}
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Confirmed Orders</span>
            <CheckCircle2 className="w-3.5 h-3.5 text-[#2563EB]" />
          </div>
          <div className="mt-1 text-xl sm:text-2xl font-mono tabular-nums font-bold text-[#0F172A]">
            {report.confirmedCount}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] font-mono tabular-nums leading-snug">
            {report.shippedCount} shipped · {report.overallOrderConversionRate}% conv ·{' '}
            {report.repeatBuyers.repeatOrderRate}% repeat
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Live Inbox Queue</span>
            <Inbox className="w-3.5 h-3.5 text-[#2563EB]" />
          </div>
          <div
            className={`mt-1 text-xl sm:text-2xl font-mono tabular-nums font-bold ${
              report.liveInbox.waitingOver30mCount > 0 ? 'text-[#D97706]' : 'text-[#0F172A]'
            }`}
          >
            {report.liveInbox.unreadCount} unread
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] font-mono tabular-nums leading-snug">
            {report.liveInbox.unassignedUnreadCount} unassigned ·{' '}
            {report.liveInbox.waitingOver30mCount} &gt;30m wait
          </div>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4">
          <div className="flex items-center justify-between text-xs text-[#64748B]">
            <span>Missed Revenue</span>
            <AlertCircle className="w-3.5 h-3.5 text-[#DC2626]" />
          </div>
          <div className="mt-1 text-xl sm:text-2xl font-mono tabular-nums font-bold text-[#DC2626]">
            {formatMoney(report.totalMissedRevenue, store.currency)}
          </div>
          <div className="mt-1 text-[11px] text-[#64748B] font-mono tabular-nums leading-snug">
            {report.pendingCount} stalled · {report.cancelledCount} cancelled
          </div>
        </div>
      </div>

      {/* 4-Stage Conversion Funnel */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Conversion Funnel ({windowBounds.label})
          </h2>
          <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
            Inquiries → Orders → Confirmed → Shipped
          </span>
        </div>

        {(() => {
          const maxStage = Math.max(
            1,
            report.conversionFunnel.inquiries,
            report.conversionFunnel.ordersCreated,
            report.conversionFunnel.confirmedOrders,
            report.conversionFunnel.shippedOrders
          );
          const stages = [
            {
              label: 'Inquiries',
              count: report.conversionFunnel.inquiries,
              sub: 'Customer chats started',
              barClass: 'bg-[#64748B]',
            },
            {
              label: 'Orders',
              count: report.conversionFunnel.ordersCreated,
              sub:
                report.conversionFunnel.inquiries > 0
                  ? `${report.conversionFunnel.inquiryToOrderRate}% of inquiries`
                  : 'Orders created',
              barClass: 'bg-[#2563EB]',
            },
            {
              label: 'Confirmed',
              count: report.conversionFunnel.confirmedOrders,
              sub:
                report.conversionFunnel.ordersCreated > 0
                  ? `${report.conversionFunnel.orderToConfirmRate}% confirmed`
                  : 'Paid or COD verified',
              barClass: 'bg-[#16A34A]',
            },
            {
              label: 'Shipped',
              count: report.conversionFunnel.shippedOrders,
              sub:
                report.conversionFunnel.confirmedOrders > 0
                  ? `${report.conversionFunnel.confirmToShipRate}% dispatched`
                  : 'Handed to courier',
              barClass: 'bg-[#0F172A]',
            },
          ];
          return (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {stages.map((st) => {
                const widthPct =
                  st.count > 0 ? Math.max(8, Math.round((st.count / maxStage) * 100)) : 0;
                return (
                  <div
                    key={st.label}
                    className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-xs font-semibold text-[#334155]">{st.label}</span>
                      <span className="text-base font-mono tabular-nums font-bold text-[#0F172A]">
                        {st.count}
                      </span>
                    </div>
                    <div className="h-1.5 w-full bg-[#E2E8F0] rounded-sm overflow-hidden">
                      <div
                        style={{ width: `${widthPct}%` }}
                        className={`h-full ${st.barClass} transition-all`}
                      />
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {st.sub}
                    </div>
                  </div>
                );
              })}
            </div>
          );
        })()}
      </section>

      {/* Action Queue + Channel Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 space-y-3">
          <h2 className="font-display text-sm font-bold text-[#0F172A]">
            Needs Attention Now
          </h2>

          <div className="divide-y divide-[#F1F5F9] text-xs">
            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[#0F172A]">
                  Unread &amp; Waiting DMs
                </div>
                <div className="text-[11px] text-[#64748B] font-mono tabular-nums">
                  {report.liveInbox.unassignedUnreadCount} unassigned ·{' '}
                  {report.liveInbox.waitingOver30mCount} waiting &gt;30m
                </div>
              </div>
              {onOpenInboxTab ? (
                <button
                  type="button"
                  onClick={onOpenInboxTab}
                  className="font-mono tabular-nums font-semibold text-[#2563EB] hover:underline shrink-0 cursor-pointer"
                >
                  {report.liveInbox.unreadCount} unread →
                </button>
              ) : (
                <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                  {report.liveInbox.unreadCount} unread
                </span>
              )}
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[#0F172A]">Ready to Dispatch</div>
                <div className="text-[11px] text-[#64748B]">
                  Confirmed orders awaiting packaging &amp; courier handoff
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenOrdersTab('confirmed')}
                className="font-mono tabular-nums font-semibold text-[#2563EB] hover:underline shrink-0 cursor-pointer"
              >
                {report.liveReadyToShipCount} orders →
              </button>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[#0F172A]">
                  COD Cash With Courier
                </div>
                <div className="text-[11px] text-[#64748B]">
                  {report.liveCodUncollectedCount} shipped parcels awaiting cash settlement
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenOrdersTab('cod_pending')}
                className="font-mono tabular-nums font-semibold text-[#D97706] hover:underline shrink-0 cursor-pointer"
              >
                {formatMoney(report.liveCodUncollectedTotal, store.currency)} →
              </button>
            </div>

            <div className="py-2.5 flex items-center justify-between gap-3">
              <div>
                <div className="font-semibold text-[#0F172A]">
                  Stalled Pending Orders
                </div>
                <div className="text-[11px] text-[#64748B]">
                  Unconfirmed proposals awaiting buyer reply or payment
                </div>
              </div>
              <button
                type="button"
                onClick={() => onOpenOrdersTab('pending')}
                className="font-mono tabular-nums font-semibold text-[#DC2626] hover:underline shrink-0 cursor-pointer"
              >
                {report.livePendingCount} stalled →
              </button>
            </div>

            {report.livePendingSettlementCount > 0 && (
              <div className="py-2.5 flex items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-[#0F172A]">
                    Cancelled Prepaid Refunds
                  </div>
                  <div className="text-[11px] text-[#64748B]">
                    Cancelled paid orders awaiting refund or store credit
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenOrdersTab('cancelled')}
                  className="font-mono tabular-nums font-semibold text-[#DC2626] hover:underline shrink-0 cursor-pointer"
                >
                  {report.livePendingSettlementCount} to settle →
                </button>
              </div>
            )}
          </div>
        </section>

        <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              Channel Performance
            </h2>
            <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
              {report.repeatBuyers.repeatOrderRate}% repeat buyers
            </span>
          </div>

          <div className="divide-y divide-[#F1F5F9] text-xs">
            {report.channelRows.map((ch) => (
              <div
                key={ch.channel}
                className="py-2.5 flex items-center justify-between gap-3"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-[#0F172A]">{ch.label}</div>
                  <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                    {ch.channel === 'web'
                      ? `${ch.ordersCreated} checkouts`
                      : `${ch.inquiries} DMs`}
                    {' · '}
                    {ch.confirmedCount} confirmed ({ch.conversionRate}% conv)
                    {' · '}
                    {ch.prepaidRate}% prepaid
                    {ch.cancelledCount > 0 ? ` · ${ch.cancelledCount} cancelled` : ''}
                  </div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="font-bold text-[#0F172A]">
                    {formatMoney(ch.sales, store.currency)}
                  </div>
                  <div className="text-[11px] text-[#2563EB] font-semibold">
                    {ch.revenueShare}% share
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Hourly / Daily Trend Chart */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              {windowBounds.isSingleDay
                ? 'Hourly Orders & Sales'
                : `Daily Orders & Sales (${windowBounds.label})`}
            </h2>
            {inspectedBucket ? (
              <p className="text-xs text-[#475569] mt-0.5 font-mono tabular-nums">
                {inspectedBucket.label}: {formatMoney(inspectedBucket.sales, store.currency)}
                {' · '}
                {inspectedBucket.confirmedOrders} confirmed · {inspectedBucket.shippedOrders}{' '}
                shipped
              </p>
            ) : (
              <p className="text-xs text-[#64748B] mt-0.5">
                Hover or tap bars to inspect sales breakdown.
              </p>
            )}
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg self-start sm:self-auto">
            {(
              [
                { id: 'sales', label: 'Revenue' },
                { id: 'orders', label: 'Orders' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setChartMetric(m.id)}
                className={`min-h-[28px] px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                  chartMetric === m.id
                    ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto pb-1">
          <div
            className={`h-40 flex items-end gap-1 pt-3 border-b border-[#E2E8F0] ${
              report.buckets.length > 16 ? 'min-w-[520px]' : 'w-full'
            }`}
          >
            {report.buckets.map((bucket) => {
              const primaryVal =
                chartMetric === 'sales' ? bucket.sales : bucket.confirmedOrders;
              const secondaryVal = chartMetric === 'sales' ? 0 : bucket.totalOrders;
              const primaryPct =
                primaryVal > 0
                  ? Math.max(6, Math.round((primaryVal / maxBucketValue) * 100))
                  : 0;
              const secondaryPct =
                secondaryVal > 0
                  ? Math.max(4, Math.round((secondaryVal / maxBucketValue) * 100))
                  : 0;
              const isSelected = inspectedBucket?.key === bucket.key;

              return (
                <button
                  key={bucket.key}
                  type="button"
                  onMouseEnter={() => setHoveredBucketKey(bucket.key)}
                  onFocus={() => setHoveredBucketKey(bucket.key)}
                  onClick={() => setHoveredBucketKey(bucket.key)}
                  aria-label={`${bucket.label}: ${formatMoney(bucket.sales, store.currency)}`}
                  className="flex-1 h-full flex flex-col justify-end items-center group focus:outline-none"
                >
                  <div className="w-full h-full flex items-end justify-center gap-0.5 px-0.5">
                    {chartMetric === 'orders' && secondaryPct > 0 && (
                      <div
                        style={{ height: `${secondaryPct}%` }}
                        className="w-1/2 max-w-[10px] rounded-t-sm bg-[#CBD5E1]"
                      />
                    )}
                    <div
                      style={{ height: primaryPct > 0 ? `${primaryPct}%` : '2px' }}
                      className={`${
                        chartMetric === 'orders' && secondaryPct > 0
                          ? 'w-1/2 max-w-[12px]'
                          : 'w-full max-w-[20px]'
                      } rounded-t-sm transition-colors ${
                        primaryPct === 0
                          ? 'bg-[#F1F5F9]'
                          : isSelected
                            ? 'bg-[#1D4ED8]'
                            : 'bg-[#2563EB] group-hover:bg-[#1D4ED8]'
                      }`}
                    />
                  </div>
                </button>
              );
            })}
          </div>
          <div
            className={`flex items-center gap-1 pt-1.5 ${
              report.buckets.length > 16 ? 'min-w-[520px]' : 'w-full'
            }`}
          >
            {report.buckets.map((bucket) => (
              <div
                key={bucket.key}
                className="flex-1 text-center text-[10px] font-mono tabular-nums text-[#64748B] truncate"
              >
                {bucket.shortLabel}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Hero Product & Hero Sales Rep */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 sm:gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
              <Package className="w-3.5 h-3.5 text-[#2563EB] shrink-0" />
              <span>Hero Product</span>
              <span className="text-[#CBD5E1]">·</span>
              <span className="text-[11px] text-[#64748B]">Most sold</span>
            </div>
            {report.heroProduct ? (
              <>
                <div className="mt-1 text-base font-display font-bold text-[#0F172A] truncate">
                  {report.heroProduct.name}
                </div>
                <div className="mt-0.5 text-[11px] text-[#475569] font-mono tabular-nums truncate">
                  {report.heroProduct.unitsSold} {report.heroProduct.unitsSold === 1 ? 'unit' : 'units'} sold
                  {' · '}
                  {report.heroProduct.ordersCount}{' '}
                  {report.heroProduct.ordersCount === 1 ? 'order' : 'orders'}
                  {' · '}
                  {formatMoney(report.heroProduct.revenue, store.currency)}
                  {report.heroProduct.stock !== undefined
                    ? ` · ${report.heroProduct.stock} left`
                    : ''}
                </div>
              </>
            ) : (
              <div className="mt-1 text-xs text-[#64748B]">
                No confirmed product sales in {windowBounds.label.toLowerCase()}.
              </div>
            )}
          </div>
          {onOpenCatalogTab && report.heroProduct && (
            <button
              type="button"
              onClick={onOpenCatalogTab}
              className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Catalog →
            </button>
          )}
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 text-xs text-[#64748B]">
              <Award className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
              <span>Hero Sales Rep</span>
              <span className="text-[#CBD5E1]">·</span>
              <span className="text-[11px] text-[#64748B]">Most closed</span>
            </div>
            {report.heroSalesRep ? (
              <>
                <div className="mt-1 text-base font-display font-bold text-[#0F172A] truncate">
                  {report.heroSalesRep.uid === currentUserUid
                    ? `${report.heroSalesRep.name} (You)`
                    : report.heroSalesRep.name}
                </div>
                <div className="mt-0.5 text-[11px] text-[#475569] font-mono tabular-nums truncate">
                  {report.heroSalesRep.closedOrders}{' '}
                  {report.heroSalesRep.closedOrders === 1 ? 'closed order' : 'closed orders'}
                  {' · '}
                  {formatMoney(report.heroSalesRep.sales, store.currency)} sales
                  {report.heroSalesRep.shippedCount > 0
                    ? ` · ${report.heroSalesRep.shippedCount} shipped`
                    : ''}
                </div>
              </>
            ) : (
              <div className="mt-1 text-xs text-[#64748B]">
                No closed orders attributed in {windowBounds.label.toLowerCase()}.
              </div>
            )}
          </div>
          {onInspectRepOrders && report.heroSalesRep?.uid && (
            <button
              type="button"
              onClick={() => onInspectRepOrders(report.heroSalesRep!.uid)}
              className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Orders →
            </button>
          )}
        </div>
      </div>

      {/* Sales Rep Performance Leaderboard */}
      {report.repPerformance.length > 0 && (
        <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-sm font-bold text-[#0F172A]">
              Sales Rep Performance ({windowBounds.label})
            </h2>
            <span className="text-[11px] text-[#64748B]">
              Tap any rep to inspect their orders
            </span>
          </div>

          <div className="divide-y divide-[#F1F5F9] sm:hidden">
            {report.repPerformance.map((rep) => {
              const displayName =
                rep.uid === currentUserUid ? `${rep.name} (You)` : rep.name;
              return (
                <button
                  key={`${rep.uid}-${rep.name}`}
                  type="button"
                  disabled={!rep.uid || !onInspectRepOrders}
                  onClick={() => rep.uid && onInspectRepOrders?.(rep.uid)}
                  className="w-full p-3.5 text-left flex items-center justify-between gap-3 hover:bg-[#F8FAFC] disabled:cursor-default"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-xs text-[#0F172A] truncate">
                      {displayName}
                    </div>
                    <div className="mt-0.5 text-[11px] font-mono tabular-nums text-[#64748B]">
                      {rep.activeChats} active chats · {rep.closedOrders} closed ·{' '}
                      <span className={rep.cancelRate >= 25 ? 'text-[#DC2626] font-semibold' : ''}>
                        {rep.cancelRate}% cancel
                      </span>
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums shrink-0">
                    <div className="text-xs font-bold text-[#0F172A]">
                      {formatMoney(rep.revenue, store.currency)}
                    </div>
                    {rep.uid && onInspectRepOrders && (
                      <div className="text-[11px] font-sans font-semibold text-[#2563EB]">
                        Orders →
                      </div>
                    )}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="hidden sm:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-2.5 px-5">Salesperson</th>
                  <th className="py-2.5 px-4 text-right">Active Chats</th>
                  <th className="py-2.5 px-4 text-right">Closed Orders</th>
                  <th className="py-2.5 px-4 text-right">Cancel Rate</th>
                  <th className="py-2.5 px-5 text-right">Revenue</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {report.repPerformance.map((rep) => {
                  const displayName =
                    rep.uid === currentUserUid ? `${rep.name} (You)` : rep.name;
                  return (
                    <tr
                      key={`${rep.uid}-${rep.name}`}
                      onClick={() => rep.uid && onInspectRepOrders?.(rep.uid)}
                      className={
                        rep.uid && onInspectRepOrders
                          ? 'hover:bg-[#F8FAFC] cursor-pointer'
                          : undefined
                      }
                    >
                      <td className="py-2.5 px-5 font-semibold text-[#0F172A]">
                        <span>{displayName}</span>
                        {rep.role === 'owner' && (
                          <span className="ml-1.5 text-[10px] font-normal text-[#64748B]">
                            Owner
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#334155]">
                        {rep.activeChats}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-medium text-[#0F172A]">
                        {rep.closedOrders}
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono tabular-nums ${
                          rep.cancelRate >= 25 ? 'text-[#DC2626] font-semibold' : 'text-[#64748B]'
                        }`}
                      >
                        {rep.cancelRate}%
                      </td>
                      <td className="py-2.5 px-5 text-right font-mono tabular-nums font-bold text-[#0F172A]">
                        {formatMoney(rep.revenue, store.currency)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Monthly Value & ROI */}
      <section
        aria-label="Monthly value and return on investment"
        className="bg-white border border-[#E2E8F0] rounded-xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#64748B]">
            <TrendingUp className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
            <span className="font-semibold text-[#0F172A]">Monthly Value &amp; ROI</span>
            <span className="text-[#CBD5E1]">·</span>
            <span className="font-mono tabular-nums">{monthlyRoi.monthKey}</span>
            <span className="text-[#CBD5E1]">·</span>
            <span>
              {monthlyRoi.planName}
              {monthlyRoi.isTrial
                ? monthlyRoi.daysLeft !== null
                  ? ` Trial (${monthlyRoi.daysLeft}d left)`
                  : ' Trial'
                : monthlyRoi.isFallbackToStarter
                  ? ' Fallback'
                  : ' Plan'}
            </span>
          </div>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 font-mono tabular-nums">
            <span className="text-base sm:text-lg font-display font-bold text-[#0F172A]">
              {formatMoney(monthlyRoi.confirmedRevenue, store.currency)}
            </span>
            <span className="text-xs text-[#475569]">
              {monthlyRoi.confirmedOrders}{' '}
              {monthlyRoi.confirmedOrders === 1 ? 'confirmed order' : 'confirmed orders'}
            </span>
            <span className="text-xs text-[#475569]">
              {monthlyRoi.aiDraftsUsed} AI {monthlyRoi.aiDraftsUsed === 1 ? 'draft' : 'drafts'} used
            </span>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-4 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0 border-[#F1F5F9]">
          <div className="sm:text-right">
            <div className="text-[11px] text-[#64748B]">
              {monthlyRoi.roiMultiple !== null
                ? 'Estimated ROI Multiple'
                : monthlyRoi.isTrial
                  ? 'Monthly Plan Ref.'
                  : 'Plan Value Status'}
            </div>
            <div className="text-sm font-mono tabular-nums font-bold text-[#0F172A]">
              {monthlyRoi.roiMultiple !== null ? (
                <span className="text-[#16A34A]">{monthlyRoi.roiMultiple.toFixed(1)}×</span>
              ) : monthlyRoi.isTrial ? (
                <span>
                  {formatBillingAmount(monthlyRoi.monthlyPlanFee, monthlyRoi.billingCurrency)}/mo
                </span>
              ) : monthlyRoi.confirmedRevenue > 0 ? (
                <span>Active</span>
              ) : (
                <span className="text-[#64748B]">Awaiting sales</span>
              )}
            </div>
          </div>

          {onOpenBillingTab && (
            <button
              type="button"
              onClick={onOpenBillingTab}
              className="text-xs font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              Billing &amp; Plan →
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
