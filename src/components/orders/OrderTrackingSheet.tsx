import React from 'react';
import { ExternalLink, PackageCheck, Printer, RefreshCw } from 'lucide-react';
import { Order } from '../../types/socialdesk';
import { ResponsiveSheet } from '../ui/ResponsiveSheet';

export interface OrderTrackingInfo {
  consignmentId: string;
  orderNumber: string;
  courier: string;
  status: string;
  deliveryFee: number;
  trackingUrl: string;
  isSandbox: boolean;
  timeline: Array<{ status: string; time: string; description: string }>;
  error?: string;
}

interface OrderTrackingSheetProps {
  order: Order | null;
  loading: boolean;
  advancing: boolean;
  trackingInfo: OrderTrackingInfo | null;
  onClose: () => void;
  onRefresh: (order: Order) => void;
  onAdvanceSimulation: () => void;
  onCopyTrackingLink: (url: string) => void;
  onPrintLabel?: (order: Order) => void;
}

export const OrderTrackingSheet: React.FC<OrderTrackingSheetProps> = ({
  order,
  loading,
  advancing,
  trackingInfo,
  onClose,
  onRefresh,
  onAdvanceSimulation,
  onCopyTrackingLink,
  onPrintLabel,
}) => {
  const subtitle = order
    ? [order.courierPartner || 'Courier', order.trackingNumber || ''].filter(Boolean).join(' · ')
    : undefined;

  return (
    <ResponsiveSheet
      open={Boolean(order)}
      onClose={onClose}
      title={order ? `Track ${order.orderNumber}` : 'Track Parcel'}
      subtitle={subtitle}
      maxWidthClass="sm:max-w-md"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2 w-full">
          {trackingInfo?.isSandbox && trackingInfo.status !== 'Delivered' ? (
            <button
              type="button"
              disabled={advancing}
              onClick={onAdvanceSimulation}
              className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
            >
              <PackageCheck className="w-3.5 h-3.5" />
              <span>{advancing ? 'Updating...' : 'Simulate next step'}</span>
            </button>
          ) : (
            <div />
          )}
          <div className="flex items-center gap-2">
            {order && onPrintLabel && (
              <button
                type="button"
                onClick={() => onPrintLabel(order)}
                className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Label</span>
              </button>
            )}
            {order?.trackingNumber && (
              <button
                type="button"
                disabled={loading}
                onClick={() => onRefresh(order)}
                className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] whitespace-nowrap"
            >
              Done
            </button>
          </div>
        </div>
      }
    >
      {loading && !trackingInfo ? (
        <div className="py-10 text-center text-xs text-[#64748B]">
          Loading tracking updates...
        </div>
      ) : trackingInfo ? (
        <div className="divide-y divide-[#F1F5F9] -my-1">
          {/* Status summary — clean unboxed typography */}
          <div className="pb-4 flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] text-[#64748B]">
                Current status
                {trackingInfo.isSandbox ? ' · Test mode' : ''}
              </div>
              <div className="text-base font-semibold text-[#0F172A] mt-0.5">
                {trackingInfo.status}
              </div>
            </div>
            {trackingInfo.trackingUrl && (
              <button
                type="button"
                onClick={() => onCopyTrackingLink(trackingInfo.trackingUrl)}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[12px] font-medium text-[#334155] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Copy link</span>
              </button>
            )}
          </div>

          {trackingInfo.error && (
            <div className="py-3">
              <div className="px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[12px] text-[#B91C1C]">
                {trackingInfo.error}
              </div>
            </div>
          )}

          {/* Clean vertical timeline */}
          <div className="pt-4 relative pl-5 space-y-4">
            <div className="absolute left-[6px] top-6 bottom-2 w-px bg-[#E2E8F0]" />
            {trackingInfo.timeline.map((event, idx) => {
              const isLatest = idx === trackingInfo.timeline.length - 1;
              return (
                <div key={`${event.status}-${idx}`} className="relative">
                  <span
                    className={`absolute -left-5 top-1 w-3 h-3 rounded-full border-2 ${
                      isLatest
                        ? 'bg-[#2563EB] border-[#DBEAFE]'
                        : 'bg-[#16A34A] border-[#DCFCE7]'
                    }`}
                  />
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px] font-medium text-[#0F172A]">
                      {event.status}
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#64748B] shrink-0">
                      {event.time}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#64748B] mt-0.5 leading-relaxed">
                    {event.description}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="py-8 text-center text-xs text-[#64748B]">
          No tracking updates yet for this order.
        </div>
      )}
    </ResponsiveSheet>
  );
};
