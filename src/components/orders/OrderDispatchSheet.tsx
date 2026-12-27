import React, { useEffect, useState } from 'react';
import { Check, Copy, FileText, Loader2, Printer, Truck } from 'lucide-react';
import { COURIER_PRESETS, getCourierProviderIdByName } from '../../config/couriers';
import {
  Conversation,
  CourierProviderId,
  Order,
  StoreProfile,
} from '../../types/socialdesk';
import { getCourierContact } from '../../utils/courierContacts';
import { channelLabel, deliveryZoneLabel, formatMoney } from '../../utils/formatters';
import { ResponsiveSheet } from '../ui/ResponsiveSheet';

export interface CourierBookingMeta {
  consignmentId: string;
  deliveryFee: number;
  isSandbox: boolean;
  message: string;
}

interface OrderDispatchSheetProps {
  order: Order | null;
  store: StoreProfile;
  isOwner: boolean;
  isDemo?: boolean;
  defaultCourierName: string;
  courierOptions: string[];
  courierPartner: string;
  isCustomCourier: boolean;
  trackingNumber: string;
  notifyChat: boolean;
  matchedConversation: Conversation | null;
  copiedParcelDetails: boolean;
  booking: boolean;
  dispatching: boolean;
  bookingMeta: CourierBookingMeta | null;
  bookingError: string | null;
  labelPrinted: boolean;
  isProviderConnected: (providerId: CourierProviderId | null) => boolean;
  getProviderEnv: (providerId: CourierProviderId | null) => 'sandbox' | 'live';
  onClose: () => void;
  onSelectCourier: (name: string) => void;
  onSelectCustomCourier: () => void;
  onCustomCourierChange: (name: string) => void;
  onTrackingNumberChange: (val: string) => void;
  onNotifyChatChange: (val: boolean) => void;
  onCopyParcelDetails: (order: Order) => void;
  onCopyContact: (contact: string) => void;
  onConnectProvider: (providerId: CourierProviderId) => void;
  onBookCourier: (providerId: CourierProviderId) => void;
  onPrintLabel: () => void;
  onPrintBill: () => void;
  onManualShip: (e: React.FormEvent) => void;
  getCollectAmount: (order: Order) => number;
}

function shortProviderName(providerId: CourierProviderId): string {
  if (providerId === 'pathao') return 'Pathao';
  if (providerId === 'ncm') return 'NCM';
  return 'Upaya';
}

export const OrderDispatchSheet: React.FC<OrderDispatchSheetProps> = ({
  order,
  store,
  isOwner,
  isDemo = false,
  defaultCourierName,
  courierOptions,
  courierPartner,
  isCustomCourier,
  trackingNumber,
  notifyChat,
  matchedConversation,
  copiedParcelDetails,
  booking,
  dispatching,
  bookingMeta,
  bookingError,
  labelPrinted,
  isProviderConnected,
  getProviderEnv,
  onClose,
  onSelectCourier,
  onSelectCustomCourier,
  onCustomCourierChange,
  onTrackingNumberChange,
  onNotifyChatChange,
  onCopyParcelDetails,
  onCopyContact,
  onConnectProvider,
  onBookCourier,
  onPrintLabel,
  onPrintBill,
  onManualShip,
  getCollectAmount,
}) => {
  const [manualOverride, setManualOverride] = useState(false);

  useEffect(() => {
    setManualOverride(false);
  }, [order?.id, courierPartner, isCustomCourier]);

  const selectedProviderId = isCustomCourier ? null : getCourierProviderIdByName(courierPartner);
  const isConnectedApi = Boolean(selectedProviderId && isProviderConnected(selectedProviderId));
  const selectedEnv = selectedProviderId ? getProviderEnv(selectedProviderId) : 'sandbox';
  const selectedPreset = COURIER_PRESETS.find(
    (c) => c.name.toLowerCase() === courierPartner.trim().toLowerCase()
  );

  // Order already has a booked waybill (either just booked or saved earlier while unshipped)
  const hasBookedWaybill = Boolean(bookingMeta?.consignmentId || order?.trackingNumber?.trim());
  const activeStep: 1 | 2 | 3 = !hasBookedWaybill ? 1 : labelPrinted ? 3 : 2;
  const useOneClickBook = isConnectedApi && !manualOverride && !hasBookedWaybill;
  const busy = booking || dispatching;

  const activeCourierName = isCustomCourier
    ? courierPartner.trim()
    : courierPartner.trim() || defaultCourierName;
  const contactText = order && activeCourierName ? getCourierContact(store, activeCourierName) : '';
  const activeWaybill = (bookingMeta?.consignmentId || trackingNumber || order?.trackingNumber || '').trim();

  const isCodOrder = order?.paymentMethod === 'cod';
  const shippingFee = Math.max(0, Number(order?.shippingFee) || 0);
  const subtotal = Math.max(0, Number(order?.subtotal) || 0);
  const collectAmount = order ? getCollectAmount(order) : 0;

  const subtitle = order
    ? [
        order.customerName,
        order.customerPhone || '',
        order.shippingAddress,
        order.deliveryZone ? deliveryZoneLabel(order.deliveryZone) : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!order || busy) return;
    if (useOneClickBook && selectedProviderId) {
      onBookCourier(selectedProviderId);
      return;
    }
    onManualShip(e);
  };

  const steps: Array<{ num: 1 | 2 | 3; label: string }> = [
    { num: 1, label: 'Select & book' },
    { num: 2, label: 'Print label' },
    { num: 3, label: 'Dispatch' },
  ];

  return (
    <ResponsiveSheet
      open={Boolean(order)}
      onClose={onClose}
      onSubmit={handleSubmit}
      title={order ? `Dispatch ${order.orderNumber}` : 'Dispatch Order'}
      subtitle={subtitle}
      maxWidthClass="sm:max-w-md"
      footer={
        <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
          {/* Left action — always Print / Reprint label regardless of courier or step */}
          <button
            type="button"
            disabled={busy}
            onClick={onPrintLabel}
            className={`w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-lg border text-xs font-medium disabled:opacity-50 whitespace-nowrap transition-colors ${
              hasBookedWaybill && !labelPrinted
                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE]'
                : 'border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC]'
            }`}
          >
            <Printer className="w-3.5 h-3.5" />
            <span>{labelPrinted ? 'Reprint label' : 'Print label'}</span>
          </button>

          {/* Right action — always Book or Mark Shipped */}
          <button
            type="submit"
            disabled={busy || (isCustomCourier && !courierPartner.trim())}
            className={`w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg text-white text-xs font-semibold disabled:opacity-50 whitespace-nowrap transition-colors ${
              useOneClickBook
                ? 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                : hasBookedWaybill && labelPrinted
                  ? 'bg-[#16A34A] hover:bg-[#15803D]'
                  : 'bg-[#0F172A] hover:bg-[#1E293B]'
            }`}
          >
            {busy ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>
                  {booking
                    ? `Booking ${selectedProviderId ? shortProviderName(selectedProviderId) : 'courier'}...`
                    : 'Marking shipped...'}
                </span>
              </>
            ) : useOneClickBook && selectedProviderId ? (
              <>
                <Truck className="w-3.5 h-3.5" />
                <span>Book with {shortProviderName(selectedProviderId)}</span>
              </>
            ) : (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Mark Shipped</span>
              </>
            )}
          </button>
        </div>
      }
    >
      {order && (
        <div className="divide-y divide-[#F1F5F9] -my-1">
          {/* Minimal 3-step sequence bar */}
          <div className="pb-3.5 flex items-center justify-between gap-2 text-[11px]">
            {steps.map((step, idx) => {
              const completed =
                step.num < activeStep || (step.num === 2 && labelPrinted);
              const current = step.num === activeStep && !completed;
              return (
                <React.Fragment key={step.num}>
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-bold shrink-0 ${
                        completed
                          ? 'bg-[#DCFCE7] text-[#15803D]'
                          : current
                            ? 'bg-[#0F172A] text-white'
                            : 'bg-[#F1F5F9] text-[#94A3B8]'
                      }`}
                    >
                      {completed ? <Check className="w-3 h-3" /> : step.num}
                    </span>
                    <span
                      className={`truncate ${
                        current
                          ? 'font-semibold text-[#0F172A]'
                          : completed
                            ? 'font-medium text-[#15803D]'
                            : 'text-[#94A3B8]'
                      }`}
                    >
                      {step.label}
                    </span>
                  </div>
                  {idx < steps.length - 1 && (
                    <span className="h-px flex-1 bg-[#E2E8F0] min-w-[12px]" aria-hidden="true" />
                  )}
                </React.Fragment>
              );
            })}
          </div>

          {/* 1. Payment Summary */}
          <div className="py-3.5 flex items-baseline justify-between gap-4">
            <div className="min-w-0">
              <div className="text-[12px] font-medium text-[#475569]">
                {isCodOrder ? 'Collect on delivery (COD)' : 'Shipping fee'}
              </div>
              <div className="text-[11px] text-[#64748B] mt-0.5 tabular-nums">
                {isCodOrder
                  ? `Items ${formatMoney(subtotal, store.currency)} + Shipping ${formatMoney(shippingFee, store.currency)}`
                  : 'Already paid · shipping fee only'}
              </div>
            </div>
            <div className="font-mono tabular-nums text-base font-semibold text-[#0F172A] shrink-0">
              {formatMoney(collectAmount, store.currency)}
            </div>
          </div>

          {/* 2. Booked confirmation + quick print actions OR courier picker */}
          {hasBookedWaybill ? (
            <div className="py-4 space-y-3">
              <div className="px-3.5 py-2.5 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[12px] text-[#065F46] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-[#047857]">
                    Booked with {activeCourierName}
                    {bookingMeta?.isSandbox ? ' · Test mode' : ''}
                  </div>
                  <div className="font-mono font-semibold tabular-nums text-[#064E3B] truncate mt-0.5">
                    {activeWaybill}
                  </div>
                </div>
                {bookingMeta && bookingMeta.deliveryFee > 0 && (
                  <span className="font-mono text-[11px] font-medium tabular-nums shrink-0 text-[#047857]">
                    {formatMoney(bookingMeta.deliveryFee, store.currency)}
                  </span>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[12px]">
                <button
                  type="button"
                  onClick={onPrintLabel}
                  className="inline-flex items-center gap-1.5 font-medium text-[#2563EB] hover:underline"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{labelPrinted ? 'Reprint label (4×6")' : 'Print shipping label (4×6")'}</span>
                </button>
                <button
                  type="button"
                  onClick={onPrintBill}
                  className="inline-flex items-center gap-1.5 font-medium text-[#475569] hover:text-[#0F172A] hover:underline"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Bill / Invoice</span>
                </button>
              </div>
              <p className="text-[11px] text-[#64748B]">
                {labelPrinted
                  ? 'Label ready. Hand the parcel to the rider and click Mark Shipped to notify the buyer.'
                  : 'Print the label and attach it to the parcel, then mark the order shipped.'}
              </p>
            </div>
          ) : (
            <div className="py-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-medium text-[#0F172A]">Delivery partner</span>
                <button
                  type="button"
                  onClick={() => onCopyParcelDetails(order)}
                  className="inline-flex items-center gap-1 text-[11px] font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
                >
                  {copiedParcelDetails ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span className="text-[#15803D]">Copied details</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy details</span>
                    </>
                  )}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {courierOptions.map((name) => {
                  const pid = getCourierProviderIdByName(name);
                  const active =
                    !isCustomCourier && courierPartner.toLowerCase() === name.toLowerCase();
                  const apiReady = Boolean(pid && isProviderConnected(pid));
                  return (
                    <button
                      key={name}
                      type="button"
                      onClick={() => onSelectCourier(name)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-[#0F172A] border-[#0F172A] text-white'
                          : 'bg-white border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] hover:border-[#CBD5E1]'
                      }`}
                    >
                      {name}
                      {apiReady && !active ? ' · API' : ''}
                    </button>
                  );
                })}

                <button
                  type="button"
                  onClick={onSelectCustomCourier}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-[12px] font-medium transition-colors whitespace-nowrap ${
                    isCustomCourier
                      ? 'bg-[#0F172A] border-[#0F172A] text-white'
                      : 'bg-white border-[#E2E8F0] text-[#334155] hover:bg-[#F8FAFC] hover:border-[#CBD5E1]'
                  }`}
                >
                  Other
                </button>
              </div>

              {isCustomCourier && (
                <input
                  type="text"
                  maxLength={80}
                  value={courierPartner}
                  onChange={(e) => onCustomCourierChange(e.target.value)}
                  placeholder="Enter rider or courier name"
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[12px] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                />
              )}

              {isConnectedApi && selectedProviderId ? (
                <p className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-x-1.5">
                  <span className="font-medium text-[#15803D]">
                    Auto-booking ready ({selectedEnv === 'live' ? 'Live' : 'Test mode'})
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>Creates the waybill first so you can print the label before shipping.</span>
                </p>
              ) : selectedProviderId && (isOwner || isDemo) ? (
                <p className="text-[11px] text-[#64748B] flex flex-wrap items-center gap-x-1.5">
                  <span>Manual dispatch</span>
                  <span aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => onConnectProvider(selectedProviderId)}
                    className="font-medium text-[#2563EB] hover:underline"
                  >
                    Connect {shortProviderName(selectedProviderId)} for one-click booking
                  </button>
                </p>
              ) : contactText ? (
                <div className="flex items-center justify-between gap-2 text-[11px] text-[#64748B]">
                  <span className="truncate font-mono tabular-nums">{contactText}</span>
                  <button
                    type="button"
                    onClick={() => onCopyContact(contactText)}
                    className="text-[#2563EB] font-medium hover:underline shrink-0"
                  >
                    Copy
                  </button>
                </div>
              ) : null}

              {bookingError && (
                <div className="pt-1 px-3 py-2 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#B91C1C] flex items-center justify-between gap-2">
                  <span className="min-w-0 leading-snug">{bookingError}</span>
                  {selectedProviderId && isOwner && (
                    <button
                      type="button"
                      onClick={() => onConnectProvider(selectedProviderId)}
                      className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap shrink-0"
                    >
                      Reconnect
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 3. Tracking override (Step 1 only) + Customer Notification Toggle */}
          <div className="py-3.5 space-y-2.5">
            {!hasBookedWaybill &&
              (useOneClickBook ? (
                <button
                  type="button"
                  onClick={() => setManualOverride(true)}
                  className="text-[12px] font-medium text-[#475569] hover:text-[#0F172A] hover:underline"
                >
                  Already have a tracking ID? Enter it manually
                </button>
              ) : (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="dispatch-tracking-input"
                      className="text-[12px] font-medium text-[#0F172A]"
                    >
                      Tracking / waybill ID{' '}
                      <span className="font-normal text-[#64748B]">(optional)</span>
                    </label>
                    {isConnectedApi && (
                      <button
                        type="button"
                        onClick={() => setManualOverride(false)}
                        className="text-[11px] font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                      >
                        Use auto-booking
                      </button>
                    )}
                  </div>
                  <input
                    id="dispatch-tracking-input"
                    type="text"
                    maxLength={120}
                    value={trackingNumber}
                    onChange={(e) => onTrackingNumberChange(e.target.value)}
                    placeholder={selectedPreset?.trackingPlaceholder || 'e.g. TRK-123456'}
                    className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[12px] text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20 focus:border-[#2563EB]"
                  />
                </div>
              ))}

            <label
              className={`flex items-center gap-2.5 text-[12px] ${
                matchedConversation ? 'text-[#334155] cursor-pointer' : 'text-[#94A3B8]'
              }`}
            >
              <input
                type="checkbox"
                checked={Boolean(matchedConversation) && notifyChat}
                disabled={!matchedConversation}
                onChange={(e) => onNotifyChatChange(e.target.checked)}
                className="w-4 h-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]/30"
              />
              <span className="leading-snug">
                {matchedConversation ? (
                  <>
                    Send tracking update to{' '}
                    <span className="font-medium text-[#0F172A]">
                      {matchedConversation.customerName}
                    </span>{' '}
                    on {channelLabel(matchedConversation.channel)}{' '}
                    {!hasBookedWaybill && <span className="text-[#64748B]">when shipped</span>}
                  </>
                ) : (
                  'No linked customer chat for auto-notification'
                )}
              </span>
            </label>
          </div>
        </div>
      )}
    </ResponsiveSheet>
  );
};
