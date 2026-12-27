import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BadgeCheck,
  Banknote,
  Check,
  CheckCircle2,
  Copy,
  Download,
  MapPin,
  MessageSquare,
  MoreHorizontal,
  Phone,
  Printer,
  Search,
  SlidersHorizontal,
  Truck,
  X,
} from 'lucide-react';
import { COURIER_PRESETS, getCourierProviderIdByName } from '../config/couriers';
import { auth } from '../firebase';
import { OrderDispatchSheet } from './orders/OrderDispatchSheet';
import type { CourierBookingMeta } from './orders/OrderDispatchSheet';
import { OrderTrackingSheet } from './orders/OrderTrackingSheet';
import type { OrderTrackingInfo } from './orders/OrderTrackingSheet';
import { PackingPrintMode, PackingSlipModal } from './orders/PackingSlipModal';
import { CourierQuickConnectModal } from './settings/CourierQuickConnectModal';
import { CollapsibleSection } from './ui/CollapsibleSection';
import { ResponsiveSheet } from './ui/ResponsiveSheet';
import {
  cancelOrderWithSettlement,
  confirmCodOrder,
  confirmOrderPayment,
  confirmWebCheckoutSubmission,
  declineWebCheckoutSubmission,
  loadStoreSealedEsewaConnection,
  loadStoreSealedKhaltiConnection,
  settleCancelledOrderPayment,
  updateOrderStatus,
} from '../services/storeService';
import {
  CheckoutSubmission,
  Conversation,
  CourierProviderId,
  Order,
  OrderStatus,
  Product,
  SalespersonOption,
  SettlementStatus,
  StoreProfile,
} from '../types/socialdesk';
import {
  channelLabel,
  deliveryZoneLabel,
  formatMoney,
  formatTimestamp,
  orderStatusMeta,
  paymentMethodLabel,
} from '../utils/formatters';
import {
  CANCEL_REASON_PRESETS,
  buildCodRiskMap,
  getCodRiskForPhone,
} from '../utils/codRisk';
import {
  buildCheckoutDeclineNotificationText,
  buildOrderCancelNotificationText,
  buildOrderShippedNotificationText,
  notifyCustomerInChat,
  resolveConversationForOrderOrCheckout,
} from '../utils/orderNotifications';
import { resolveColorSwatchFromOption } from '../utils/productColors';
import { buildProductCheckoutUrl } from '../utils/paymentQr';

interface AbandonedDraftItem {
  draftId: string;
  storeId: string;
  productId: string;
  productName: string;
  selectedVariant?: string;
  qty: number;
  total: number;
  currency: string;
  deliveryZone: 'inside_valley' | 'outside_valley' | 'pickup';
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  channel: 'facebook' | 'instagram' | 'whatsapp' | 'web';
  createdAt: number;
  updatedAt: number;
}

function formatRelativeDraftAge(timestampMs: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return 'just now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function digitsOnlyPhone(raw: string): string {
  return String(raw || '').replace(/\D/g, '');
}

export interface OrdersDemoHandlers {
  onConfirmCod: (orderId: string) => string[];
  onConfirmPayment: (orderId: string, ref: string) => string[];
  onDispatchOrder: (
    orderId: string,
    courierPartner: string,
    trackingNumber: string
  ) => string[];
  onCancelOrder: (params: {
    orderId: string;
    cancelReason: string;
    restoreStock: boolean;
    settlementStatus?: SettlementStatus;
    settlementAmount?: number;
    settlementReference?: string;
    settlementNote?: string;
  }) => string[];
  onSettleCancelledOrder: (params: {
    orderId: string;
    settlementStatus: SettlementStatus;
    settlementAmount: number;
    settlementReference: string;
    settlementNote: string;
  }) => void;
  onConfirmWebCheckout: (
    sub: CheckoutSubmission,
    refOverride?: string
  ) => { orderNumber: string; deductedSummary: string[] };
  onDeclineWebCheckout: (sub: CheckoutSubmission) => void;
}

interface OrdersViewProps {
  storeId: string;
  currentUserUid: string;
  currentUserName: string;
  isOwner: boolean;
  isDemo?: boolean;
  demoHandlers?: OrdersDemoHandlers;
  onDemoUpdateStore?: (patch: Partial<StoreProfile>) => void;
  store: StoreProfile;
  teamRoster: SalespersonOption[];
  orders: Order[];
  products?: Product[];
  checkoutSubmissions?: CheckoutSubmission[];
  conversations?: Conversation[];
  initialRepFilter?: { uid: string; key: number } | null;
  initialStatusFilter?: { status: 'all' | 'cod_pending' | OrderStatus; key: number } | null;
  onOpenCustomerChat?: (customerId: string) => void;
  onShowToast: (msg: string) => void;
}

function escapeCsvCell(value: string | number): string {
  const str = String(value ?? '');
  const formulaSafe = /^[=+\-@]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(formulaSafe)) {
    return `"${formulaSafe.replace(/"/g, '""')}"`;
  }
  return formulaSafe;
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  storeId,
  currentUserUid,
  currentUserName,
  isOwner,
  isDemo = false,
  demoHandlers,
  onDemoUpdateStore,
  store,
  teamRoster,
  orders,
  products = [],
  checkoutSubmissions = [],
  conversations = [],
  initialRepFilter = null,
  initialStatusFilter = null,
  onOpenCustomerChat,
  onShowToast,
}) => {
  const productColorsById = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of products) {
      if (p.colors && p.colors.length > 0) {
        map.set(p.id, p.colors);
      }
    }
    return map;
  }, [products]);
  const [statusFilter, setStatusFilter] = useState<'all' | 'urgent' | 'cod_pending' | OrderStatus>('all');
  const [ownerFilterUid, setOwnerFilterUid] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [openRowActionId, setOpenRowActionId] = useState<string | null>(null);

  useEffect(() => {
    if (!openRowActionId) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const activeContainer = target?.closest?.('[data-order-row-action-id]');
      if (activeContainer?.getAttribute('data-order-row-action-id') === openRowActionId) {
        return;
      }
      setOpenRowActionId(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenRowActionId(null);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openRowActionId]);

  useEffect(() => {
    if (!isOwner) {
      setOwnerFilterUid('all');
      return;
    }
    if (!initialRepFilter) return;
    setOwnerFilterUid(initialRepFilter.uid || 'all');
    setStatusFilter('all');
  }, [initialRepFilter, isOwner]);

  useEffect(() => {
    if (!initialStatusFilter) return;
    setStatusFilter(initialStatusFilter.status);
  }, [initialStatusFilter]);

  const [confirmTarget, setConfirmTarget] = useState<Order | null>(null);
  const [paymentRefInput, setPaymentRefInput] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [confirmingCodOrderId, setConfirmingCodOrderId] = useState<string | null>(null);
  const [codGuardOrder, setCodGuardOrder] = useState<Order | null>(null);
  const [mobileToolsSheetOpen, setMobileToolsSheetOpen] = useState(false);
  const [mobileActionOrder, setMobileActionOrder] = useState<Order | null>(null);
  const webCheckoutsSectionRef = React.useRef<HTMLDivElement | null>(null);

  const [dispatchTarget, setDispatchTarget] = useState<Order | null>(null);
  const [courierPartner, setCourierPartner] = useState(store.defaultCourier || 'Pathao Parcel');
  const [isCustomCourier, setIsCustomCourier] = useState(false);
  const [trackingNumber, setTrackingNumber] = useState('');
  const [dispatchNotifyChat, setDispatchNotifyChat] = useState(true);
  const [copiedParcelDetails, setCopiedParcelDetails] = useState(false);
  const [dispatching, setDispatching] = useState(false);
  const [bookingPathao, setBookingPathao] = useState(false);
  const [pathaoBookingMeta, setPathaoBookingMeta] = useState<CourierBookingMeta | null>(null);
  const [pathaoBookingError, setPathaoBookingError] = useState<string | null>(null);
  const [dispatchLabelPrinted, setDispatchLabelPrinted] = useState(false);
  const [quickConnectProvider, setQuickConnectProvider] = useState<CourierProviderId | null>(null);
  const [localCourierPatch, setLocalCourierPatch] = useState<Partial<StoreProfile>>({});

  const [trackTarget, setTrackTarget] = useState<Order | null>(null);
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [trackingAdvancing, setTrackingAdvancing] = useState(false);
  const [trackingInfo, setTrackingInfo] = useState<OrderTrackingInfo | null>(null);

  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelRestoreStock, setCancelRestoreStock] = useState(true);
  const [cancelSettlementStatus, setCancelSettlementStatus] =
    useState<SettlementStatus>('refunded');
  const [settlementAmountInput, setSettlementAmountInput] = useState('');
  const [settlementRefInput, setSettlementRefInput] = useState('');
  const [settlementNoteInput, setSettlementNoteInput] = useState('');
  const [cancelNotifyChat, setCancelNotifyChat] = useState(true);
  const [cancelNotifyMessage, setCancelNotifyMessage] = useState('');
  const [cancelMessageEdited, setCancelMessageEdited] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const [settleTarget, setSettleTarget] = useState<Order | null>(null);
  const [settling, setSettling] = useState(false);
  const [copiedPhoneOrderId, setCopiedPhoneOrderId] = useState<string | null>(null);
  const [selectedOrderIds, setSelectedOrderIds] = useState<string[]>([]);
  const [bulkConfirming, setBulkConfirming] = useState(false);
  const [packingSlipOrders, setPackingSlipOrders] = useState<Order[]>([]);
  const [packingSlipMode, setPackingSlipMode] = useState<PackingPrintMode>('slip');

  const [subRefInputs, setSubRefInputs] = useState<Record<string, string>>({});
  const [confirmingSubId, setConfirmingSubId] = useState<string | null>(null);
  const [decliningSubId, setDecliningSubId] = useState<string | null>(null);
  const [declineTarget, setDeclineTarget] = useState<CheckoutSubmission | null>(null);
  const [declineReason, setDeclineReason] = useState('');
  const [declineNotifyChat, setDeclineNotifyChat] = useState(true);
  const [declineNotifyMessage, setDeclineNotifyMessage] = useState('');
  const [declineMessageEdited, setDeclineMessageEdited] = useState(false);
  const [abandonedDrafts, setAbandonedDrafts] = useState<AbandonedDraftItem[]>([]);
  const [dismissingDraftId, setDismissingDraftId] = useState<string | null>(null);

  useEffect(() => {
    if (isDemo || !storeId) {
      setAbandonedDrafts([]);
      return;
    }
    let cancelled = false;
    const loadDrafts = async () => {
      try {
        const user = auth.currentUser;
        if (!user) return;
        const token = await user.getIdToken();
        if (!token || cancelled) return;
        const res = await fetch(
          `/api/checkout-drafts?storeId=${encodeURIComponent(storeId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as { ok?: boolean; drafts?: AbandonedDraftItem[] };
        if (!cancelled && data.ok && Array.isArray(data.drafts)) {
          setAbandonedDrafts(data.drafts);
        }
      } catch {
        // non-blocking when offline
      }
    };
    void loadDrafts();
    const interval = window.setInterval(() => {
      void loadDrafts();
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
    };
  }, [isDemo, storeId, checkoutSubmissions.length]);

  const handleDismissAbandonedDraft = async (draftId: string) => {
    if (dismissingDraftId) return;
    setDismissingDraftId(draftId);
    const previous = abandonedDrafts;
    setAbandonedDrafts((prev) => prev.filter((d) => d.draftId !== draftId));
    try {
      const token = await auth.currentUser?.getIdToken();
      if (!token) throw new Error('Sign in required');
      const res = await fetch('/api/checkout-drafts/dismiss', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId, draftId }),
      });
      if (!res.ok) {
        setAbandonedDrafts(previous);
        onShowToast('Could not dismiss draft right now.');
        return;
      }
      onShowToast('Abandoned checkout dismissed.');
    } catch {
      setAbandonedDrafts(previous);
      onShowToast('Could not dismiss draft right now.');
    } finally {
      setDismissingDraftId(null);
    }
  };
  const defaultCourierName = (
    store.defaultCourier ||
    (Array.isArray(store.enabledCouriers) ? store.enabledCouriers[0] : 'Pathao Parcel') ||
    ''
  ).trim();
  const effectiveStore = useMemo<StoreProfile>(
    () => ({ ...store, ...localCourierPatch }),
    [store, localCourierPatch]
  );
  const isCourierProviderConnected = (providerId: CourierProviderId | null): boolean => {
    if (providerId === 'pathao') return Boolean(effectiveStore.pathaoEnabled);
    if (providerId === 'ncm') return Boolean(effectiveStore.ncmEnabled);
    if (providerId === 'upaya') return Boolean(effectiveStore.upayaEnabled);
    return false;
  };
  const getCourierProviderEnv = (providerId: CourierProviderId | null): 'sandbox' | 'live' => {
    if (providerId === 'pathao') return effectiveStore.pathaoEnv === 'live' ? 'live' : 'sandbox';
    if (providerId === 'ncm') return effectiveStore.ncmEnv === 'live' ? 'live' : 'sandbox';
    if (providerId === 'upaya') return effectiveStore.upayaEnv === 'live' ? 'live' : 'sandbox';
    return 'sandbox';
  };

  const courierOptions = useMemo(() => {
    const enabled = Array.isArray(store.enabledCouriers)
      ? store.enabledCouriers
      : COURIER_PRESETS.map((c) => c.name);
    const seen = new Set<string>();
    const list: string[] = [];
    for (const raw of [defaultCourierName, ...enabled]) {
      const clean = (raw || '').trim();
      if (!clean) continue;
      const key = clean.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      list.push(clean);
    }
    return list;
  }, [defaultCourierName, store.enabledCouriers]);

  const getCourierCollectAmount = (order: Order): number => {
    const shippingFee = Math.max(0, Number(order.shippingFee) || 0);
    const subtotal = Math.max(0, Number(order.subtotal) || 0);
    if (order.paymentMethod === 'cod') {
      return Math.max(0, Number(order.total) || subtotal + shippingFee);
    }
    return shippingFee;
  };

  const openDispatch = (order: Order) => {
    setDispatchTarget(order);
    setCourierPartner(order.courierPartner || store.defaultCourier || 'Pathao Parcel');
    setIsCustomCourier(false);
    setTrackingNumber(order.trackingNumber || '');
    setDispatchNotifyChat(true);
    setCopiedParcelDetails(false);
    setPathaoBookingMeta(null);
    setPathaoBookingError(null);
    setDispatchLabelPrinted(false);
  };

  const dispatchMatchedConversation = useMemo(
    () =>
      dispatchTarget
        ? resolveConversationForOrderOrCheckout(conversations, {
            conversationId: dispatchTarget.conversationId,
            customerId: dispatchTarget.customerId,
            customerPhone: dispatchTarget.customerPhone,
          })
        : null,
    [dispatchTarget, conversations]
  );

  const handleCopyParcelDetails = (order: Order) => {
    const itemsText = order.items
      .map((i) => `${i.productName}${i.variant ? ` (${i.variant})` : ''} x${i.qty}`)
      .join(', ');
    const isCodOrder = order.paymentMethod === 'cod';
    const collectAmount = getCourierCollectAmount(order);
    const codText = isCodOrder
      ? `${formatMoney(collectAmount, store.currency)} (COD incl. shipping)`
      : `${formatMoney(collectAmount, store.currency)} (Shipping fee only)`;
    const lines = [
      `Order: ${order.orderNumber}`,
      `Customer: ${order.customerName}`,
      `Phone: ${order.customerPhone || 'N/A'}`,
      `Address: ${order.shippingAddress}`,
      ...(order.deliveryZone ? [`Zone: ${deliveryZoneLabel(order.deliveryZone)}`] : []),
      `Items: ${itemsText || 'Order items'}`,
      `COD / Collect: ${codText}`,
      ...(courierPartner.trim() ? [`Courier: ${courierPartner.trim()}`] : []),
    ];
    navigator.clipboard?.writeText(lines.join('\n')).catch(() => undefined);
    setCopiedParcelDetails(true);
    onShowToast('Parcel details copied — paste into courier portal to create shipment.');
    window.setTimeout(() => setCopiedParcelDetails(false), 2000);
  };

  const pendingWebCheckouts = useMemo(
    () => checkoutSubmissions.filter((s) => s.status === 'pending_review'),
    [checkoutSubmissions]
  );

  const handleConfirmWebCheckout = async (sub: CheckoutSubmission) => {
    if (confirmingSubId || decliningSubId) return;
    if (isDemo && demoHandlers) {
      const refOverride = subRefInputs[sub.id];
      const { orderNumber, deductedSummary } = demoHandlers.onConfirmWebCheckout(
        sub,
        refOverride !== undefined ? refOverride : sub.paymentReference
      );
      onShowToast(
        deductedSummary.length > 0
          ? `Order ${orderNumber} confirmed & stock updated (${deductedSummary.join(', ')}).`
          : `Order ${orderNumber} confirmed in Demo.`
      );
      return;
    }
    setConfirmingSubId(sub.id);
    try {
      let verifiedRef: string | undefined;
      if (sub.paymentMethod === 'esewa') {
        if (!sub.gatewayTransactionUuid) {
          throw new Error('Missing eSewa transaction reference on this submission.');
        }
        const token = await auth.currentUser?.getIdToken();
        if (!token) {
          throw new Error('Please sign in again to verify eSewa payment.');
        }
        const callCheckStatus = () =>
          fetch('/api/esewa/check-status', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              transactionUuid: sub.gatewayTransactionUuid,
              total: sub.total,
              productCode: store.esewaProductCode,
            }),
          });

        let checkRes = await callCheckStatus();
        if (checkRes.status === 400) {
          const saved = await loadStoreSealedEsewaConnection(storeId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/esewa/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                storeId,
                sealedToken: saved.sealedToken,
                productCode: saved.productCode || store.esewaProductCode || '',
                env: store.esewaEnv ?? 'sandbox',
              }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              error?: string;
            } | null;
            if (!hydrateRes.ok || !hydrateData?.ok) {
              throw new Error(
                hydrateData?.error ||
                  'Saved eSewa credentials could not be unlocked. Re-save your eSewa settings.'
              );
            }
            checkRes = await callCheckStatus();
          }
        }

        const checkData = (await checkRes.json()) as {
          verified?: boolean;
          refId?: string;
          error?: string;
        };
        if (!checkRes.ok || !checkData.verified) {
          throw new Error(
            checkData.error || 'eSewa has not confirmed this payment as COMPLETE yet.'
          );
        }
        verifiedRef = checkData.refId ? `eSewa ${checkData.refId}` : sub.paymentReference;
      } else if (sub.paymentMethod === 'khalti') {
        if (!sub.gatewayTransactionUuid) {
          throw new Error('Missing Khalti payment reference (pidx) on this submission.');
        }
        const token = await auth.currentUser?.getIdToken();
        if (!token) {
          throw new Error('Please sign in again to verify Khalti payment.');
        }
        const callCheckStatus = () =>
          fetch('/api/khalti/check-status', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              pidx: sub.gatewayTransactionUuid,
              total: sub.total,
            }),
          });

        let checkRes = await callCheckStatus();
        if (checkRes.status === 400) {
          const saved = await loadStoreSealedKhaltiConnection(storeId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/khalti/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              error?: string;
            } | null;
            if (!hydrateRes.ok || !hydrateData?.ok) {
              throw new Error(
                hydrateData?.error ||
                  'Saved Khalti credentials could not be unlocked. Re-save your Khalti settings.'
              );
            }
            checkRes = await callCheckStatus();
          }
        }

        const checkData = (await checkRes.json()) as {
          verified?: boolean;
          transactionId?: string;
          error?: string;
        };
        if (!checkRes.ok || !checkData.verified) {
          throw new Error(
            checkData.error || 'Khalti has not confirmed this payment as Completed yet.'
          );
        }
        verifiedRef = checkData.transactionId ? `Khalti ${checkData.transactionId}` : sub.paymentReference;
      }

      const refOverride = subRefInputs[sub.id];
      const { orderNumber, deductedSummary } = await confirmWebCheckoutSubmission(storeId, {
        submission: sub,
        actorUid: currentUserUid,
        actorName: currentUserName,
        paymentReferenceOverride:
          verifiedRef ?? (refOverride !== undefined ? refOverride : sub.paymentReference),
      });
      onShowToast(
        deductedSummary.length > 0
          ? `Order ${orderNumber} confirmed & stock updated (${deductedSummary.join(', ')}).`
          : `Order ${orderNumber} confirmed & created.`
      );
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not confirm web checkout.');
    } finally {
      setConfirmingSubId(null);
    }
  };

  const cancelMatchedConversation = useMemo(
    () =>
      cancelTarget
        ? resolveConversationForOrderOrCheckout(conversations, {
            conversationId: cancelTarget.conversationId,
            customerId: cancelTarget.customerId,
            customerPhone: cancelTarget.customerPhone,
          })
        : null,
    [cancelTarget, conversations]
  );

  const declineMatchedConversation = useMemo(
    () =>
      declineTarget
        ? resolveConversationForOrderOrCheckout(conversations, {
            conversationId: declineTarget.conversationId,
            customerPhone: declineTarget.customerPhone,
          })
        : null,
    [declineTarget, conversations]
  );

  const openDeclineCheckoutDialog = (sub: CheckoutSubmission) => {
    const matched = resolveConversationForOrderOrCheckout(conversations, {
      conversationId: sub.conversationId,
      customerPhone: sub.customerPhone,
    });
    setDeclineTarget(sub);
    setDeclineReason('');
    setDeclineNotifyChat(Boolean(matched));
    setDeclineMessageEdited(false);
    setDeclineNotifyMessage(
      buildCheckoutDeclineNotificationText({
        submission: sub,
        currency: store.currency,
        reason: '',
      })
    );
  };

  useEffect(() => {
    if (!declineTarget || declineMessageEdited) return;
    setDeclineNotifyMessage(
      buildCheckoutDeclineNotificationText({
        submission: declineTarget,
        currency: store.currency,
        reason: declineReason,
      })
    );
  }, [declineTarget, declineReason, declineMessageEdited, store.currency]);

  const handleDeclineWebCheckoutSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!declineTarget || confirmingSubId || decliningSubId) return;
    const targetSub = declineTarget;
    if (isDemo && demoHandlers) {
      demoHandlers.onDeclineWebCheckout(targetSub);
      onShowToast(`Declined checkout ${targetSub.submissionCode} in Demo.`);
      setDeclineTarget(null);
      return;
    }
    setDecliningSubId(targetSub.id);
    try {
      await declineWebCheckoutSubmission(storeId, targetSub.id);
      let chatStatusMsg = '';
      if (declineNotifyChat && declineMatchedConversation && declineNotifyMessage.trim()) {
        try {
          const notifyRes = await notifyCustomerInChat({
            storeId,
            conversation: declineMatchedConversation,
            customerPhone: targetSub.customerPhone,
            text: declineNotifyMessage,
            actorUid: currentUserUid,
            actorName: currentUserName,
            nextStatus: 'needs_reply',
          });
          if (notifyRes.deliveredLive) {
            chatStatusMsg = ` · Customer notified on ${notifyRes.channelName}`;
          } else if (notifyRes.savedInInbox) {
            chatStatusMsg = notifyRes.notice
              ? ` · Message saved in Inbox (${notifyRes.notice})`
              : ' · Message saved in Inbox';
          }
        } catch {
          chatStatusMsg = ' · Checkout declined, but could not post chat notification';
        }
      }
      onShowToast(`Declined checkout ${targetSub.submissionCode}${chatStatusMsg}.`);
      setDeclineTarget(null);
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not decline web checkout.');
    } finally {
      setDecliningSubId(null);
    }
  };

  const handleCopyPhone = (orderId: string, phone: string) => {
    void navigator.clipboard.writeText(phone);
    setCopiedPhoneOrderId(orderId);
    onShowToast(`Copied ${phone}`);
    window.setTimeout(() => {
      setCopiedPhoneOrderId((prev) => (prev === orderId ? null : prev));
    }, 1800);
  };

  const getOrderOwnerUid = (o: Order) => o.assignedToUid || o.createdByUid || '';
  const getOrderOwnerName = (o: Order) => o.assignedToName || o.createdByName || '';
  const isOrderAlreadyPaid = (o: Order) => o.paymentStatus === 'paid' || o.status === 'paid';

  const visibleOrders = useMemo(() => {
    if (isOwner) return orders;
    return orders.filter(
      (o) =>
        o.createdByUid === currentUserUid ||
        o.assignedToUid === currentUserUid ||
        o.confirmedByUid === currentUserUid
    );
  }, [orders, isOwner, currentUserUid]);

  const codRiskMap = useMemo(() => buildCodRiskMap(orders), [orders]);

  const isUrgentOrder = (o: Order): boolean => {
    const paid = isOrderAlreadyPaid(o);
    if (o.status === 'pending') return true;
    if (o.status === 'confirmed' && o.paymentMethod !== 'cod' && !paid) return true;
    if (o.status === 'shipped' && o.paymentMethod === 'cod' && !paid) return true;
    if (
      o.status === 'cancelled' &&
      paid &&
      (!o.settlementStatus || o.settlementStatus === 'pending_settlement')
    ) {
      return true;
    }
    return false;
  };

  const urgentCount = useMemo(
    () => visibleOrders.filter((o) => isUrgentOrder(o)).length,
    [visibleOrders]
  );

  const filteredOrders = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleOrders.filter((o) => {
      if (statusFilter !== 'all') {
        if (statusFilter === 'urgent') {
          if (!isUrgentOrder(o)) return false;
        } else if (statusFilter === 'cod_pending') {
          if (o.status === 'cancelled' || o.paymentMethod !== 'cod' || isOrderAlreadyPaid(o)) {
            return false;
          }
        } else if (statusFilter === 'paid') {
          if (o.status === 'cancelled' || !isOrderAlreadyPaid(o)) return false;
        } else if (statusFilter === 'confirmed') {
          if (o.status !== 'confirmed' && o.status !== 'paid') return false;
        } else if (o.status !== statusFilter) {
          return false;
        }
      }
      if (isOwner && ownerFilterUid !== 'all') {
        const effectiveOwnerUid = getOrderOwnerUid(o);
        if (ownerFilterUid === 'unassigned') {
          if (effectiveOwnerUid) return false;
        } else if (effectiveOwnerUid !== ownerFilterUid && o.confirmedByUid !== ownerFilterUid) {
          return false;
        }
      }
      if (
        q &&
        !o.orderNumber.toLowerCase().includes(q) &&
        !o.customerName.toLowerCase().includes(q) &&
        !(o.customerPhone ?? '').toLowerCase().includes(q) &&
        !o.shippingAddress.toLowerCase().includes(q) &&
        !getOrderOwnerName(o).toLowerCase().includes(q) &&
        !(o.confirmedByName ?? '').toLowerCase().includes(q) &&
        !(o.paymentReference ?? '').toLowerCase().includes(q) &&
        !(o.settlementReference ?? '').toLowerCase().includes(q) &&
        !(o.courierPartner ?? '').toLowerCase().includes(q) &&
        !(o.trackingNumber ?? '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [visibleOrders, statusFilter, isOwner, ownerFilterUid, searchQuery]);

  const metrics = useMemo(() => {
    const confirmedPaidOrders = visibleOrders.filter(
      (o) =>
        o.status !== 'cancelled' &&
        (o.status === 'confirmed' ||
          o.status === 'paid' ||
          o.paymentStatus === 'paid')
    );
    const activeRevenue = confirmedPaidOrders.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );

    const cancelledPaidOrders = visibleOrders.filter(
      (o) => o.status === 'cancelled' && isOrderAlreadyPaid(o)
    );
    const retainedRevenue = cancelledPaidOrders
      .filter((o) => o.settlementStatus === 'retained')
      .reduce((sum, o) => sum + (Number(o.settlementAmount ?? o.total) || 0), 0);
    const refundedTotal = cancelledPaidOrders
      .filter((o) => o.settlementStatus === 'refunded')
      .reduce((sum, o) => sum + (Number(o.settlementAmount ?? o.total) || 0), 0);
    const pendingSettlementCount = cancelledPaidOrders.filter(
      (o) => !o.settlementStatus || o.settlementStatus === 'pending_settlement'
    ).length;

    const codShippedUnpaid = visibleOrders.filter(
      (o) => o.status === 'shipped' && !isOrderAlreadyPaid(o)
    );
    const codShippedUnpaidTotal = codShippedUnpaid.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );

    const unpaidPendingOrders = visibleOrders.filter(
      (o) => o.status === 'pending' && o.paymentStatus !== 'paid'
    );
    const unpaidPendingTotal = unpaidPendingOrders.reduce(
      (sum, o) => sum + (Number(o.total) || 0),
      0
    );
    const pendingCount = visibleOrders.filter(
      (o) =>
        o.status === 'confirmed' ||
        o.status === 'paid' ||
        (o.status === 'pending' && o.paymentMethod === 'cod')
    ).length;
    return {
      totalCount: visibleOrders.length,
      pendingCount,
      activeRevenue: activeRevenue + retainedRevenue,
      confirmedPaidCount: confirmedPaidOrders.length,
      codShippedUnpaidCount: codShippedUnpaid.length,
      codShippedUnpaidTotal,
      unpaidPendingCount: unpaidPendingOrders.length,
      unpaidPendingTotal,
      refundedTotal,
      pendingSettlementCount,
    };
  }, [visibleOrders]);

  const openCancelDialog = (order: Order) => {
    const matched = resolveConversationForOrderOrCheckout(conversations, {
      conversationId: order.conversationId,
      customerId: order.customerId,
      customerPhone: order.customerPhone,
    });
    const paid = isOrderAlreadyPaid(order);
    setCancelTarget(order);
    setCancelReason('');
    setCancelRestoreStock(Boolean(order.stockDeducted));
    setCancelSettlementStatus('refunded');
    setSettlementAmountInput(String(order.total));
    setSettlementRefInput('');
    setSettlementNoteInput('');
    setCancelNotifyChat(Boolean(matched));
    setCancelMessageEdited(false);
    setCancelNotifyMessage(
      buildOrderCancelNotificationText({
        order,
        currency: store.currency,
        reason: '',
        isPaid: paid,
        settlementStatus: paid ? 'refunded' : undefined,
        settlementAmount: order.total,
        settlementReference: '',
      })
    );
  };

  useEffect(() => {
    if (!cancelTarget || cancelMessageEdited) return;
    const paid = isOrderAlreadyPaid(cancelTarget);
    const parsedAmount = Math.max(
      0,
      Math.min(cancelTarget.total, Number(settlementAmountInput) || 0)
    );
    setCancelNotifyMessage(
      buildOrderCancelNotificationText({
        order: cancelTarget,
        currency: store.currency,
        reason: cancelReason,
        isPaid: paid,
        settlementStatus: paid ? cancelSettlementStatus : undefined,
        settlementAmount:
          paid && cancelSettlementStatus !== 'pending_settlement' ? parsedAmount : cancelTarget.total,
        settlementReference: settlementRefInput,
      })
    );
  }, [
    cancelTarget,
    cancelReason,
    cancelSettlementStatus,
    settlementAmountInput,
    settlementRefInput,
    cancelMessageEdited,
    store.currency,
  ]);

  const openSettleDialog = (order: Order) => {
    setSettleTarget(order);
    setCancelSettlementStatus('refunded');
    setSettlementAmountInput(String(order.total));
    setSettlementRefInput('');
    setSettlementNoteInput('');
  };

  const handleCancelOrderSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || cancelling) return;
    const paid = isOrderAlreadyPaid(cancelTarget);
    const parsedAmount = Math.max(
      0,
      Math.min(cancelTarget.total, Number(settlementAmountInput) || 0)
    );
    if (isDemo && demoHandlers) {
      const restored = demoHandlers.onCancelOrder({
        orderId: cancelTarget.id,
        cancelReason,
        restoreStock: cancelRestoreStock,
        ...(paid
          ? {
              settlementStatus: cancelSettlementStatus,
              settlementAmount:
                cancelSettlementStatus === 'pending_settlement' ? undefined : parsedAmount,
              settlementReference: settlementRefInput,
              settlementNote: settlementNoteInput,
            }
          : {}),
      });
      onShowToast(
        `${cancelTarget.orderNumber} cancelled in Demo${
          restored.length > 0 ? ` · Stock restored (${restored.join(', ')})` : ''
        }.`
      );
      setCancelTarget(null);
      return;
    }
    setCancelling(true);
    try {
      const result = await cancelOrderWithSettlement(storeId, {
        orderId: cancelTarget.id,
        cancelReason,
        restoreStock: cancelRestoreStock,
        actorUid: currentUserUid,
        actorName: currentUserName,
        ...(paid
          ? {
              settlementStatus: cancelSettlementStatus,
              settlementAmount:
                cancelSettlementStatus === 'pending_settlement' ? undefined : parsedAmount,
              settlementReference: settlementRefInput,
              settlementNote: settlementNoteInput,
            }
          : {}),
      });

      let chatStatusMsg = '';
      if (cancelNotifyChat && cancelMatchedConversation && cancelNotifyMessage.trim()) {
        try {
          const notifyRes = await notifyCustomerInChat({
            storeId,
            conversation: cancelMatchedConversation,
            customerPhone: cancelTarget.customerPhone,
            text: cancelNotifyMessage,
            actorUid: currentUserUid,
            actorName: currentUserName,
            nextStatus: 'needs_reply',
          });
          if (notifyRes.deliveredLive) {
            chatStatusMsg = ` · Buyer notified on ${notifyRes.channelName}`;
          } else if (notifyRes.savedInInbox) {
            chatStatusMsg = notifyRes.notice
              ? ` · Chat notice saved in Inbox (${notifyRes.notice})`
              : ' · Chat notice saved in Inbox';
          }
        } catch {
          chatStatusMsg = ' · Order cancelled, but chat notification failed';
        }
      }

      const stockMsg =
        result.restoredSummary.length > 0
          ? ` · Stock restored (${result.restoredSummary.join(', ')})`
          : '';
      const settleMsg = paid
        ? cancelSettlementStatus === 'pending_settlement'
          ? ' · Payment settlement marked pending'
          : ` · Payment settled (${cancelSettlementStatus.replace('_', ' ')})`
        : '';
      onShowToast(`${cancelTarget.orderNumber} cancelled${settleMsg}${stockMsg}${chatStatusMsg}.`);
      setCancelTarget(null);
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not cancel order.');
    } finally {
      setCancelling(false);
    }
  };

  const handleSettleCancelledSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settleTarget || settling) return;
    if (cancelSettlementStatus === 'pending_settlement') {
      onShowToast('Select a settlement outcome (Refunded, Store Credit, or Retained).');
      return;
    }
    const parsedAmount = Math.max(
      0,
      Math.min(settleTarget.total, Number(settlementAmountInput) || 0)
    );
    if (isDemo && demoHandlers) {
      demoHandlers.onSettleCancelledOrder({
        orderId: settleTarget.id,
        settlementStatus: cancelSettlementStatus,
        settlementAmount: parsedAmount,
        settlementReference: settlementRefInput,
        settlementNote: settlementNoteInput,
      });
      onShowToast(
        `${settleTarget.orderNumber} settled (${cancelSettlementStatus.replace('_', ' ')}) in Demo.`
      );
      setSettleTarget(null);
      return;
    }
    setSettling(true);
    try {
      await settleCancelledOrderPayment(storeId, {
        orderId: settleTarget.id,
        settlementStatus: cancelSettlementStatus,
        settlementAmount: parsedAmount,
        settlementReference: settlementRefInput,
        settlementNote: settlementNoteInput,
        actorUid: currentUserUid,
        actorName: currentUserName,
      });
      onShowToast(
        `${settleTarget.orderNumber} settled (${cancelSettlementStatus.replace('_', ' ')}).`
      );
      setSettleTarget(null);
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not save payment settlement.');
    } finally {
      setSettling(false);
    }
  };


  const completeDispatch = async (
    target: Order,
    resolvedCourier: string,
    resolvedTracking: string,
    isSandboxBooking = false,
    openLabelAfter = false
  ) => {
    const shippedSnapshot: Order = {
      ...target,
      status: 'shipped',
      courierPartner: resolvedCourier,
      trackingNumber: resolvedTracking,
    };

    if (isDemo && demoHandlers) {
      const deducted = demoHandlers.onDispatchOrder(
        target.id,
        resolvedCourier,
        resolvedTracking
      );
      onShowToast(
        `${target.orderNumber} marked shipped via ${resolvedCourier}${
          isSandboxBooking ? ' (Test mode)' : ''
        }${deducted.length > 0 ? ` · Stock deducted (${deducted.join(', ')})` : ''}.`
      );
      setDispatchTarget(null);
      setTrackingNumber('');
      setDispatchNotifyChat(true);
      setPathaoBookingMeta(null);
      setPathaoBookingError(null);
      setDispatchLabelPrinted(false);
      if (openLabelAfter) {
        setPackingSlipMode('label');
        setPackingSlipOrders([shippedSnapshot]);
      }
      return;
    }

    setDispatching(true);
    try {
      const result = await updateOrderStatus(storeId, target.id, 'shipped', {
        courierPartner: resolvedCourier,
        trackingNumber: resolvedTracking,
      });

      let chatStatusMsg = '';
      if (dispatchNotifyChat && dispatchMatchedConversation) {
        try {
          const isCodOrder = target.paymentMethod === 'cod';
          const shippedMsg = buildOrderShippedNotificationText({
            order: target,
            courierPartner: resolvedCourier,
            trackingNumber: resolvedTracking,
            currency: store.currency,
            isCod: isCodOrder,
            collectAmount: getCourierCollectAmount(target),
          });
          const notifyRes = await notifyCustomerInChat({
            storeId,
            conversation: dispatchMatchedConversation,
            customerPhone: target.customerPhone,
            text: shippedMsg,
            actorUid: currentUserUid,
            actorName: currentUserName,
            nextStatus: 'resolved',
          });
          if (notifyRes.deliveredLive) {
            chatStatusMsg = ` · Tracking sent on ${notifyRes.channelName}`;
          } else if (notifyRes.savedInInbox) {
            chatStatusMsg = notifyRes.notice
              ? ` · Tracking saved in Inbox (${notifyRes.notice})`
              : ' · Tracking saved in Inbox';
          }
        } catch {
          chatStatusMsg = ' · Marked shipped, but chat notification failed';
        }
      }

      const stockMsg =
        result.deductedSummary.length > 0
          ? ` · Stock deducted (${result.deductedSummary.join(', ')})`
          : '';
      onShowToast(
        `${target.orderNumber} marked shipped via ${resolvedCourier}${
          isSandboxBooking ? ' (Test mode)' : ''
        }${stockMsg}${chatStatusMsg}.`
      );
      setDispatchTarget(null);
      setTrackingNumber('');
      setDispatchNotifyChat(true);
      setPathaoBookingMeta(null);
      setPathaoBookingError(null);
      setDispatchLabelPrinted(false);
      if (openLabelAfter) {
        setPackingSlipMode('label');
        setPackingSlipOrders([shippedSnapshot]);
      }
    } catch (err: unknown) {
      let msg = 'Could not mark order as shipped.';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          msg = parsed.error || err.message;
        } catch {
          msg = err.message;
        }
      }
      onShowToast(msg);
    } finally {
      setDispatching(false);
    }
  };

  const handleBookCourier = async (providerId: CourierProviderId) => {
    if (!dispatchTarget || bookingPathao || dispatching) return;
    const target = dispatchTarget;
    const providerLabel =
      providerId === 'pathao'
        ? 'Pathao Parcel'
        : providerId === 'ncm'
          ? 'Nepal Can Move (NCM)'
          : 'Upaya';

    if (isDemo) {
      const prefix = providerId === 'pathao' ? 'PT' : providerId === 'ncm' ? 'NCM' : 'UPY';
      const demoCid = `${prefix}-DEMO-${target.orderNumber.replace(/[^A-Z0-9]/gi, '').slice(-4)}-${Math.floor(100 + Math.random() * 900)}`;
      setCourierPartner(providerLabel);
      setTrackingNumber(demoCid);
      setDispatchLabelPrinted(false);
      setPathaoBookingMeta({
        consignmentId: demoCid,
        deliveryFee: Math.max(0, Number(target.shippingFee) || 100),
        isSandbox: true,
        message: `Demo waybill created with ${providerLabel}.`,
      });
      onShowToast(`Booked with ${providerLabel} (${demoCid}). Print the label, then mark shipped.`);
      return;
    }

    const user = auth.currentUser;
    if (!user) {
      onShowToast('Please sign in again to book a consignment.');
      return;
    }
    setPathaoBookingError(null);
    setBookingPathao(true);
    try {
      const token = await user.getIdToken();
      const totalQty = target.items.reduce((sum, item) => sum + (Number(item.qty) || 1), 0);
      const itemSummary = target.items
        .map((i) => `${i.productName}${i.variant ? ` (${i.variant})` : ''} x${i.qty}`)
        .join(', ');
      const endpoint =
        providerId === 'pathao'
          ? '/api/pathao/book-consignment'
          : `/api/couriers/${providerId}/book`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          orderId: target.id,
          orderNumber: target.orderNumber,
          recipientName: target.customerName,
          recipientPhone: target.customerPhone || '',
          recipientAddress: target.shippingAddress || 'Kathmandu',
          deliveryZone: target.deliveryZone || 'inside_valley',
          amountToCollect: getCourierCollectAmount(target),
          itemQuantity: Math.max(1, totalQty),
          itemDescription: itemSummary || 'Social Shop Order',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        success?: boolean;
        consignmentId?: string;
        deliveryFee?: number;
        isSandbox?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.success || !data.consignmentId) {
        const msg = data.error || `Could not book consignment with ${providerLabel}.`;
        setPathaoBookingError(msg);
        onShowToast(msg);
        return;
      }

      // Persist waybill on the order while keeping current status until seller prints label & dispatches
      await updateOrderStatus(storeId, target.id, target.status, {
        courierPartner: providerLabel,
        trackingNumber: data.consignmentId,
      });

      setCourierPartner(providerLabel);
      setTrackingNumber(data.consignmentId);
      setDispatchLabelPrinted(false);
      setPathaoBookingMeta({
        consignmentId: data.consignmentId,
        deliveryFee: Number(data.deliveryFee) || 0,
        isSandbox: Boolean(data.isSandbox),
        message: data.message || `Consignment booked with ${providerLabel}.`,
      });
      onShowToast(
        `Booked with ${providerLabel} (${data.consignmentId}). Print the label, then mark shipped.`
      );
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : `Network error booking consignment with ${providerLabel}.`;
      setPathaoBookingError(msg);
      onShowToast(msg);
    } finally {
      setBookingPathao(false);
    }
  };

  const openDispatchPrintPreview = (mode: PackingPrintMode) => {
    if (!dispatchTarget) return;
    const resolvedCourier = courierPartner.trim() || defaultCourierName || 'Local Courier';
    const resolvedTracking = (pathaoBookingMeta?.consignmentId || trackingNumber || dispatchTarget.trackingNumber || '').trim();
    const previewOrder: Order = {
      ...dispatchTarget,
      courierPartner: resolvedCourier,
      trackingNumber: resolvedTracking,
    };
    setPackingSlipMode(mode);
    setPackingSlipOrders([previewOrder]);
    if (mode === 'label') {
      setDispatchLabelPrinted(true);
    }
  };

  const resolveTrackingProvider = (order: Order): CourierProviderId => {
    const cid = (order.trackingNumber || '').toUpperCase();
    if (cid.startsWith('NCM-')) return 'ncm';
    if (cid.startsWith('UPY-')) return 'upaya';
    return getCourierProviderIdByName(order.courierPartner || '') || 'pathao';
  };

  const openTrackingSheet = async (order: Order) => {
    setTrackTarget(order);
    setTrackingInfo(null);
    const cid = order.trackingNumber?.trim() || '';
    if (!cid) return;

    if (isDemo) {
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setTrackingInfo({
        consignmentId: cid,
        orderNumber: order.orderNumber,
        courier: order.courierPartner || 'Courier',
        status: 'Pickup Pending',
        deliveryFee: order.shippingFee || 100,
        trackingUrl: '',
        isSandbox: true,
        timeline: [
          {
            status: 'Pickup Pending',
            time: nowLabel,
            description: `Waybill ${cid} created for ${order.customerName} (${order.shippingAddress}).`,
          },
        ],
      });
      return;
    }

    const user = auth.currentUser;
    if (!user) return;
    const providerId = resolveTrackingProvider(order);
    setTrackingLoading(true);
    try {
      const token = await user.getIdToken();
      const qs = new URLSearchParams({
        storeId,
        consignmentId: cid,
        orderNumber: order.orderNumber,
      });
      const trackUrl =
        providerId === 'pathao'
          ? `/api/pathao/track?${qs.toString()}`
          : `/api/couriers/${providerId}/track?${qs.toString()}`;
      const res = await fetch(trackUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as OrderTrackingInfo;
        setTrackingInfo(data);
      } else {
        const errData = (await res.json().catch(() => ({}))) as { error?: string };
        onShowToast(errData.error || 'Unable to fetch parcel tracking info.');
      }
    } catch {
      onShowToast('Network error fetching parcel tracking.');
    } finally {
      setTrackingLoading(false);
    }
  };

  const handleAdvanceTrackingSimulation = async () => {
    if (!trackingInfo || trackingAdvancing || !trackTarget) return;
    if (isDemo) {
      const demoStages = ['Pickup Pending', 'Rider Assigned', 'Picked Up', 'Out for Delivery', 'Delivered'];
      const currentIdx = demoStages.indexOf(trackingInfo.status);
      const nextStatus = demoStages[Math.min(demoStages.length - 1, currentIdx + 1)];
      if (nextStatus === trackingInfo.status) return;
      const nowLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setTrackingInfo({
        ...trackingInfo,
        status: nextStatus,
        timeline: [
          ...trackingInfo.timeline,
          {
            status: nextStatus,
            time: nowLabel,
            description: `${trackingInfo.courier} updated parcel status to ${nextStatus}.`,
          },
        ],
      });
      onShowToast(`Parcel status updated: ${nextStatus}`);
      return;
    }

    const user = auth.currentUser;
    if (!user) return;
    const providerId = resolveTrackingProvider(trackTarget);
    setTrackingAdvancing(true);
    try {
      const token = await user.getIdToken();
      const stepUrl =
        providerId === 'pathao'
          ? '/api/pathao/simulate-step'
          : `/api/couriers/${providerId}/simulate-step`;
      const res = await fetch(stepUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          consignmentId: trackingInfo.consignmentId,
        }),
      });
      const data = (await res.json()) as { ok?: boolean; tracking?: OrderTrackingInfo };
      if (res.ok && data.tracking) {
        setTrackingInfo(data.tracking);
        onShowToast(`Parcel status updated: ${data.tracking.status}`);
      }
    } catch {
      onShowToast('Could not advance simulated delivery step.');
    } finally {
      setTrackingAdvancing(false);
    }
  };

  const handleDispatchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchTarget || dispatching || bookingPathao) return;
    const resolvedCourier = courierPartner.trim() || defaultCourierName || 'Local Courier';
    const resolvedTracking = (pathaoBookingMeta?.consignmentId || trackingNumber).trim();
    await completeDispatch(
      dispatchTarget,
      resolvedCourier,
      resolvedTracking,
      Boolean(pathaoBookingMeta?.isSandbox)
    );
  };

  const handleConfirmCodOrder = async (order: Order) => {
    if (confirmingCodOrderId) return;
    if (isDemo && demoHandlers) {
      const deducted = demoHandlers.onConfirmCod(order.id);
      onShowToast(
        `${order.orderNumber} COD confirmed${
          deducted.length > 0 ? ` · Stock updated (${deducted.join(', ')})` : ''
        }.`
      );
      return;
    }
    setConfirmingCodOrderId(order.id);
    try {
      const result = await confirmCodOrder(storeId, {
        orderId: order.id,
        actorUid: currentUserUid,
        actorName: currentUserName,
      });
      const stockMsg =
        result.deductedSummary.length > 0
          ? ` · Stock updated (${result.deductedSummary.join(', ')})`
          : '';
      onShowToast(`${order.orderNumber} COD confirmed${stockMsg}.`);
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not confirm COD order.');
    } finally {
      setConfirmingCodOrderId(null);
    }
  };

  const requestConfirmCodOrder = (order: Order) => {
    const risk = getCodRiskForPhone(codRiskMap, order.customerPhone);
    if (risk && (risk.riskLevel === 'watch' || risk.riskLevel === 'high')) {
      setCodGuardOrder(order);
      return;
    }
    void handleConfirmCodOrder(order);
  };

  const toggleOrderSelected = (orderId: string) => {
    setSelectedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const selectedOrdersList = useMemo(
    () => orders.filter((o) => selectedOrderIds.includes(o.id)),
    [orders, selectedOrderIds]
  );

  const selectablePendingCodOrders = useMemo(
    () => selectedOrdersList.filter((o) => o.status === 'pending' && o.paymentMethod === 'cod'),
    [selectedOrdersList]
  );

  const handleBulkConfirmCod = async () => {
    if (bulkConfirming || selectablePendingCodOrders.length === 0) return;
    if (isDemo && demoHandlers) {
      for (const order of selectablePendingCodOrders) {
        demoHandlers.onConfirmCod(order.id);
      }
      onShowToast(
        `Confirmed ${selectablePendingCodOrders.length} COD order${selectablePendingCodOrders.length === 1 ? '' : 's'} in Demo.`
      );
      setSelectedOrderIds([]);
      return;
    }
    setBulkConfirming(true);
    let confirmedCount = 0;
    try {
      for (const order of selectablePendingCodOrders) {
        await confirmCodOrder(storeId, {
          orderId: order.id,
          actorUid: currentUserUid,
          actorName: currentUserName,
        });
        confirmedCount += 1;
      }
      onShowToast(`Confirmed ${confirmedCount} COD order${confirmedCount === 1 ? '' : 's'}.`);
      setSelectedOrderIds([]);
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error
          ? `Confirmed ${confirmedCount} orders before error: ${err.message}`
          : `Confirmed ${confirmedCount} orders.`
      );
    } finally {
      setBulkConfirming(false);
    }
  };

  const handleConfirmPaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget || confirming) return;
    if (isDemo && demoHandlers) {
      const deducted = demoHandlers.onConfirmPayment(
        confirmTarget.id,
        paymentRefInput.trim() || 'Verified'
      );
      onShowToast(
        `${confirmTarget.orderNumber} payment confirmed${
          deducted.length > 0 ? ` · Stock updated (${deducted.join(', ')})` : ''
        }.`
      );
      setConfirmTarget(null);
      setPaymentRefInput('');
      return;
    }
    setConfirming(true);
    try {
      const result = await confirmOrderPayment(storeId, {
        orderId: confirmTarget.id,
        conversationId: confirmTarget.conversationId,
        paymentReference: paymentRefInput.trim() || 'Verified',
        actorUid: currentUserUid,
        actorName: currentUserName,
      });
      const stockMsg =
        result.deductedSummary.length > 0
          ? ` · Stock updated (${result.deductedSummary.join(', ')})`
          : '';
      onShowToast(`${confirmTarget.orderNumber} payment confirmed${stockMsg}.`);
      setConfirmTarget(null);
      setPaymentRefInput('');
    } catch (err: unknown) {
      let msg = 'Could not confirm order payment.';
      if (err instanceof Error) {
        try {
          const parsed = JSON.parse(err.message) as { error?: string };
          msg = parsed.error || err.message;
        } catch {
          msg = err.message;
        }
      }
      onShowToast(msg);
    } finally {
      setConfirming(false);
    }
  };

  const handleExportCourierCsv = () => {
    const exportList = filteredOrders.filter((o) => o.status !== 'cancelled');
    if (exportList.length === 0) {
      onShowToast('No active orders to export.');
      return;
    }

    const headers = [
      'Order Number',
      'Customer Name',
      'Customer Phone',
      'Delivery Zone',
      'Channel',
      'Items',
      'Currency',
      'Total Amount',
      'Payment Method',
      'COD Collect Amount',
      'Payment Status',
      'Payment Ref',
      'Delivery Address',
      'Courier Partner',
      'Tracking Number',
      'Confirmed By',
      'Order Status',
    ];

    const rows = exportList.map((o) => {
      const paid = isOrderAlreadyPaid(o);
      return [
        o.orderNumber,
        o.customerName,
        o.customerPhone ?? '',
        deliveryZoneLabel(o.deliveryZone),
        channelLabel(o.channel),
        o.items
          .map(
            (i) =>
              `${i.qty}x ${i.productName}${i.variant ? ` (${i.variant})` : ''}${
                i.sku ? ` [${i.sku}]` : ''
              }`
          )
          .join('; '),
        store.currency,
        o.total.toFixed(2),
        paymentMethodLabel(o.paymentMethod),
        paid ? '0.00' : o.total.toFixed(2),
        paid ? 'PREPAID' : `COLLECT ${store.currency} ${o.total.toFixed(2)}`,
        o.paymentReference ?? '',
        o.shippingAddress,
        o.courierPartner ?? '',
        o.trackingNumber ?? '',
        o.confirmedByName ?? '',
        o.status.toUpperCase(),
      ];
    });

    const csvContent = [
      headers.map(escapeCsvCell).join(','),
      ...rows.map((r) => r.map(escapeCsvCell).join(',')),
    ].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `courier-dispatch-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    onShowToast(`Exported ${exportList.length} orders for courier dispatch.`);
  };

  return (
    <div className="space-y-4 sm:space-y-5">
      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-4">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-[#64748B]">Total Orders</div>
          <div className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-mono tabular-nums font-semibold text-[#0F172A]">
            {metrics.totalCount}
          </div>
          {metrics.pendingSettlementCount > 0 && (
            <div className="mt-0.5 text-[11px] font-medium text-[#DC2626]">
              {metrics.pendingSettlementCount} awaiting settlement
            </div>
          )}
        </div>
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-[#64748B]">Ready to Ship</div>
          <div className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-mono tabular-nums font-semibold text-[#D97706]">
            {metrics.pendingCount}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B] line-clamp-2">
            Waiting courier handoff
            {metrics.codShippedUnpaidCount > 0
              ? ` · ${metrics.codShippedUnpaidCount} shipped COD (${formatMoney(
                  metrics.codShippedUnpaidTotal,
                  store.currency
                )})`
              : ''}
          </div>
        </div>
        <div className="col-span-2 sm:col-span-1 bg-white border border-[#E2E8F0] rounded-xl p-3 sm:p-4">
          <div className="text-[11px] sm:text-xs text-[#64748B]">Collected Revenue</div>
          <div className="mt-0.5 sm:mt-1 text-lg sm:text-2xl font-mono tabular-nums font-semibold text-[#16A34A]">
            {formatMoney(metrics.activeRevenue, store.currency)}
          </div>
          <div className="mt-0.5 text-[11px] text-[#64748B]">
            From {metrics.confirmedPaidCount} paid order
            {metrics.confirmedPaidCount === 1 ? '' : 's'}
            {metrics.unpaidPendingCount > 0
              ? ` · ${formatMoney(metrics.unpaidPendingTotal, store.currency)} unpaid pending`
              : ''}
            {metrics.refundedTotal > 0
              ? ` · ${formatMoney(metrics.refundedTotal, store.currency)} refunded`
              : ''}
          </div>
        </div>
      </div>

      {/* Incoming Guest Web Checkouts awaiting owner payment/order confirmation */}
      {pendingWebCheckouts.length > 0 && (
        <div ref={webCheckoutsSectionRef}>
        <CollapsibleSection
          defaultOpen={true}
          title={`Incoming Web Checkouts (${pendingWebCheckouts.length})`}
          summary="Submitted from shared product links · Confirm payment or COD to create an official order"
          badgeText={`${pendingWebCheckouts.length} pending`}
          className="border-[#BFDBFE]"
        >
          <div className="divide-y divide-[#E2E8F0] -m-4 sm:-m-5">
            {pendingWebCheckouts.map((sub) => {
              const isEsewa = sub.paymentMethod === 'esewa';
              const isKhalti = sub.paymentMethod === 'khalti';
              const isQr = sub.paymentMethod === 'qr_prepaid';
              const refVal =
                subRefInputs[sub.id] !== undefined
                  ? subRefInputs[sub.id]
                  : sub.paymentReference ?? '';
              const busy = confirmingSubId === sub.id || decliningSubId === sub.id;

              return (
                <div
                  key={sub.id}
                  className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-mono font-semibold text-[#0F172A]">
                        {sub.submissionCode}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span
                        className={`font-semibold ${
                          isEsewa
                            ? 'text-[#15803D]'
                            : isKhalti
                              ? 'text-[#5C2D91]'
                              : 'text-[#1D4ED8]'
                        }`}
                      >
                        {isEsewa
                          ? 'eSewa (Auto-verify)'
                          : isKhalti
                            ? 'Khalti (Auto-verify)'
                            : isQr
                              ? 'QR Prepaid'
                              : 'Cash on Delivery (COD)'}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="text-[#475569]">
                        {!sub.channel || sub.channel === 'web' ? 'Web Link' : channelLabel(sub.channel)}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="font-mono tabular-nums text-[#64748B]">
                        {formatTimestamp(sub.createdAt)}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-[#0F172A] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>{sub.qty}× {sub.productName}</span>
                      {sub.selectedVariant && (() => {
                        const swatch = resolveColorSwatchFromOption(
                          sub.selectedVariant,
                          productColorsById.get(sub.productId)
                        );
                        return (
                          <span className="inline-flex items-center gap-1 font-medium text-[#334155]">
                            <span>(</span>
                            {swatch && (
                              <span
                                className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                                style={{ backgroundColor: swatch.hex }}
                              />
                            )}
                            <span>{sub.selectedVariant})</span>
                          </span>
                        );
                      })()}
                      <span className="mx-0.5 text-[#CBD5E1]">·</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(sub.total, sub.currency)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#475569]">
                      <span className="font-medium text-[#0F172A]">{sub.customerName}</span>
                      <span>·</span>
                      <button
                        type="button"
                        onClick={() => handleCopyPhone(`sub-${sub.id}`, sub.customerPhone)}
                        className="inline-flex items-center gap-1 min-h-[32px] font-mono text-[#0F172A] underline decoration-[#CBD5E1]"
                      >
                        <span>{sub.customerPhone}</span>
                        {copiedPhoneOrderId === `sub-${sub.id}` ? (
                          <Check className="w-3 h-3 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3 h-3 text-[#64748B]" />
                        )}
                      </button>
                      <span>·</span>
                      <span>{deliveryZoneLabel(sub.deliveryZone)}</span>
                      {sub.shippingAddress && (
                        <>
                          <span>·</span>
                          <span className="text-[#64748B] truncate max-w-md">
                            {sub.shippingAddress}
                          </span>
                        </>
                      )}
                      {(() => {
                        const risk = getCodRiskForPhone(codRiskMap, sub.customerPhone);
                        if (!risk) return null;
                        return (
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              risk.riskLevel === 'high' ? 'text-[#B91C1C]' : 'text-[#B45309]'
                            }`}
                          >
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{risk.cancelledCodCount} prior cancelled COD</span>
                          </span>
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 shrink-0 w-full lg:w-auto">
                    {isEsewa && sub.paymentReference && (
                      <span className="inline-flex items-center min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] font-mono text-[11px] text-[#15803D]">
                        {sub.paymentReference}
                      </span>
                    )}
                    {isQr && (
                      <input
                        type="text"
                        value={refVal}
                        onChange={(e) =>
                          setSubRefInputs((prev) => ({ ...prev, [sub.id]: e.target.value }))
                        }
                        placeholder="Txn ref / screenshot note..."
                        aria-label={`Payment reference for ${sub.submissionCode}`}
                        className="w-full sm:w-44 min-h-[42px] sm:min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-xs text-[#0F172A]"
                      />
                    )}
                    <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                      {sub.customerPhone && (
                        <a
                          href={`tel:${sub.customerPhone.replace(/[^+\d]/g, '')}`}
                          className="min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] inline-flex items-center justify-center gap-1.5 hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
                          <span>Call</span>
                        </a>
                      )}
                      {(() => {
                        const matchedSubConv = resolveConversationForOrderOrCheckout(conversations, {
                          conversationId: sub.conversationId,
                          customerPhone: sub.customerPhone,
                        });
                        if (!onOpenCustomerChat || !matchedSubConv?.customerId) return null;
                        return (
                          <button
                            type="button"
                            onClick={() => onOpenCustomerChat(matchedSubConv.customerId)}
                            className="min-h-[44px] sm:min-h-[34px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#2563EB] inline-flex items-center justify-center gap-1.5 hover:bg-[#EFF6FF] whitespace-nowrap shrink-0"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Chat</span>
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => void handleConfirmWebCheckout(sub)}
                        disabled={busy}
                        className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] disabled:opacity-50 whitespace-nowrap"
                      >
                        {isQr || isEsewa ? (
                          <BadgeCheck className="w-3.5 h-3.5" />
                        ) : (
                          <CheckCircle2 className="w-3.5 h-3.5" />
                        )}
                        <span>
                          {confirmingSubId === sub.id
                            ? isEsewa
                              ? 'Verifying...'
                              : 'Confirming...'
                            : isEsewa
                              ? 'Verify eSewa & Confirm'
                              : isQr
                                ? 'Confirm Payment & Order'
                                : 'Confirm COD Order'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openDeclineCheckoutDialog(sub)}
                        disabled={busy}
                        className="min-h-[44px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#64748B] hover:text-[#DC2626] disabled:opacity-50"
                      >
                        {decliningSubId === sub.id ? '...' : 'Decline'}
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </CollapsibleSection>
        </div>
      )}

      {/* Abandoned Checkouts awaiting one-tap WhatsApp / Call recovery */}
      {abandonedDrafts.length > 0 && (
        <CollapsibleSection
          defaultOpen={true}
          title={`Abandoned Checkouts (${abandonedDrafts.length})`}
          summary="Shoppers who entered their phone on a product link but didn't finish paying"
          badgeText={`${abandonedDrafts.length} to recover`}
          className="border-[#FDE68A]"
        >
          <div className="divide-y divide-[#E2E8F0] -m-4 sm:-m-5">
            {abandonedDrafts.map((draft) => {
              const phoneDigits = digitsOnlyPhone(draft.customerPhone);
              const origin = typeof window !== 'undefined' ? window.location.origin : '';
              const buyUrl = origin
                ? buildProductCheckoutUrl({
                    origin,
                    storeId: draft.storeId,
                    productId: draft.productId,
                    variant: draft.selectedVariant,
                    channel: draft.channel === 'web' ? undefined : draft.channel,
                  })
                : '';
              const greetingName = draft.customerName.trim() || 'there';
              const waMessage = [
                `Hi ${greetingName}, we saw you were checking out ${draft.productName}${draft.selectedVariant ? ` (${draft.selectedVariant})` : ''} at ${store.storeName || 'our shop'}.`,
                `Need help finishing your order? Tap here to complete it in one step: ${buyUrl}`,
              ]
                .filter(Boolean)
                .join(' ');
              const waHref =
                phoneDigits.length >= 7
                  ? `https://wa.me/${phoneDigits}?text=${encodeURIComponent(waMessage)}`
                  : '';
              const telHref = phoneDigits.length >= 7 ? `tel:${phoneDigits}` : '';
              const currencyCode = (draft.currency || store.currency) as StoreProfile['currency'];

              return (
                <div
                  key={draft.draftId}
                  className="p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span className="font-semibold text-[#0F172A]">
                        {draft.customerName.trim() || 'Shopper'}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="font-mono tabular-nums text-[#334155]">
                        {draft.customerPhone}
                      </span>
                      <span className="text-[#CBD5E1]">·</span>
                      <span className="font-mono tabular-nums text-[#64748B]">
                        {formatRelativeDraftAge(draft.updatedAt)}
                      </span>
                    </div>

                    <div className="text-sm font-semibold text-[#0F172A] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span>
                        {draft.qty}× {draft.productName}
                      </span>
                      {draft.selectedVariant && (
                        <span className="font-medium text-[#475569]">
                          ({draft.selectedVariant})
                        </span>
                      )}
                      <span className="mx-0.5 text-[#CBD5E1]">·</span>
                      <span className="font-mono tabular-nums">
                        {formatMoney(draft.total, currencyCode)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748B]">
                      <span>{deliveryZoneLabel(draft.deliveryZone)}</span>
                      {draft.shippingAddress.trim() && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-xs">{draft.shippingAddress}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 flex-wrap">
                    {waHref && (
                      <a
                        href={waHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white text-xs font-semibold whitespace-nowrap transition-colors"
                      >
                        <MessageSquare className="w-3.5 h-3.5" />
                        <span>WhatsApp</span>
                      </a>
                    )}
                    {telHref && (
                      <a
                        href={telHref}
                        className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] whitespace-nowrap transition-colors"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Call</span>
                      </a>
                    )}
                    <button
                      type="button"
                      disabled={dismissingDraftId === draft.draftId}
                      onClick={() => void handleDismissAbandonedDraft(draft.draftId)}
                      className="min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#FEF2F2] text-xs font-medium text-[#64748B] hover:text-[#DC2626] disabled:opacity-50 whitespace-nowrap transition-colors"
                    >
                      {dismissingDraftId === draft.draftId ? '...' : 'Dismiss'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </CollapsibleSection>
      )}

      {/* Filter Toolbar & Orders List / Table */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-[#E2E8F0] space-y-2.5">
          {pendingWebCheckouts.length > 0 && (
            <div className="md:hidden flex items-center justify-between gap-2 pb-0.5">
              <button
                type="button"
                onClick={() =>
                  webCheckoutsSectionRef.current?.scrollIntoView({
                    behavior: 'smooth',
                    block: 'start',
                  })
                }
                className="inline-flex items-center gap-1.5 min-h-[34px] px-2.5 py-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[11px] font-semibold text-[#1D4ED8] whitespace-nowrap"
              >
                <BadgeCheck className="w-3.5 h-3.5" />
                <span className="tabular-nums">
                  {pendingWebCheckouts.length} Web Checkout{pendingWebCheckouts.length === 1 ? '' : 's'} Pending
                </span>
              </button>
            </div>
          )}
          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'urgent', label: urgentCount > 0 ? `Urgent (${urgentCount})` : 'Urgent' },
                { id: 'pending', label: 'Pending' },
                { id: 'cod_pending', label: 'COD Collect' },
                { id: 'confirmed', label: 'Confirmed' },
                { id: 'paid', label: 'Paid' },
                { id: 'shipped', label: 'Shipped' },
                { id: 'cancelled', label: 'Cancelled' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`min-h-[38px] sm:min-h-[30px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                  statusFilter === tab.id
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            {isOwner && (
              <div className="hidden sm:flex items-center gap-1.5">
                <select
                  value={ownerFilterUid}
                  onChange={(e) => setOwnerFilterUid(e.target.value)}
                  aria-label="Filter by owner"
                  className={`min-h-[36px] px-2.5 py-1 rounded-lg border text-xs ${
                    ownerFilterUid !== 'all'
                      ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-semibold'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#334155]'
                  }`}
                >
                  <option value="all">Filter by owner: All</option>
                  <option value="unassigned">Unassigned</option>
                  {teamRoster.map((rep) => (
                    <option key={rep.uid} value={rep.uid}>
                      {rep.uid === currentUserUid ? `${rep.displayName} (You)` : rep.displayName}
                    </option>
                  ))}
                </select>
                {ownerFilterUid !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setOwnerFilterUid('all')}
                    aria-label="Clear owner filter"
                    title="Clear owner filter"
                    className="min-h-[36px] px-2 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search order #, ref, courier..."
                aria-label="Search orders"
                className="w-full min-h-[42px] sm:min-h-[36px] pl-8 pr-3 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
              />
            </div>

            <button
              type="button"
              onClick={() => setMobileToolsSheetOpen(true)}
              aria-label="Filters and Export"
              className={`sm:hidden inline-flex items-center gap-1.5 min-h-[42px] px-3 py-1.5 rounded-lg border text-xs font-medium shrink-0 ${
                ownerFilterUid !== 'all'
                  ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                  : 'bg-white border-[#E2E8F0] text-[#0F172A]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              <span>Tools</span>
            </button>

            <button
              type="button"
              onClick={handleExportCourierCsv}
              className="hidden sm:inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Export CSV</span>
            </button>
          </div>

          {selectedOrdersList.length > 0 && (
            <div className="mt-2.5 p-2.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#1E3A8A]">
                <span>{selectedOrdersList.length} selected</span>
                <button
                  type="button"
                  onClick={() => setSelectedOrderIds([])}
                  className="text-[11px] font-medium text-[#2563EB] hover:underline"
                >
                  Clear
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {selectablePendingCodOrders.length > 0 && (
                  <button
                    type="button"
                    disabled={bulkConfirming}
                    onClick={() => void handleBulkConfirmCod()}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-[#16A34A] text-white text-[11px] font-semibold hover:bg-[#15803D] disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>
                      {bulkConfirming
                        ? 'Confirming...'
                        : `Confirm ${selectablePendingCodOrders.length} COD`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setPackingSlipMode('slip');
                    setPackingSlipOrders(selectedOrdersList);
                  }}
                  className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-[#0F172A] text-white text-[11px] font-semibold hover:bg-[#1E293B]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Print {selectedOrdersList.length} Bill{selectedOrdersList.length === 1 ? '' : 's'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        {filteredOrders.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#64748B]">
            No orders match the current filter. Create an order directly inside any Inbox conversation.
          </div>
        ) : (
          <>
            {/* Mobile Tap Cards */}
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {filteredOrders.map((order) => {
                const meta = orderStatusMeta(
                  order.status,
                  order.paymentStatus,
                  order.settlementStatus,
                  order.paymentMethod
                );
                const ownerUid = getOrderOwnerUid(order);
                const isClosedOrder = order.status === 'shipped' || order.status === 'cancelled';
                const paid = isOrderAlreadyPaid(order);
                const canConfirmCod = order.status === 'pending' && order.paymentMethod === 'cod';
                const needsPaymentConfirm =
                  order.status !== 'cancelled' &&
                  (order.status === 'pending' ||
                    (order.status === 'confirmed' && order.paymentStatus !== 'paid') ||
                    (order.status === 'shipped' && order.paymentStatus !== 'paid'));
                const readyToShip =
                  !isClosedOrder &&
                  ((order.status === 'confirmed' && order.paymentStatus === 'paid') ||
                    order.status === 'paid' ||
                    (order.paymentMethod === 'cod' &&
                      (order.status === 'pending' || order.status === 'confirmed')));
                const needsCancelledSettlement =
                  order.status === 'cancelled' &&
                  paid &&
                  (!order.settlementStatus || order.settlementStatus === 'pending_settlement');

                return (
                  <div key={order.id} className="p-4 space-y-3 text-xs bg-white">
                    {/* Top header: Checkbox gutter + aligned Content & Amount */}
                    <div className="flex items-start gap-3">
                      <label className="pt-0.5 -m-1.5 p-1.5 inline-flex items-center justify-center shrink-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={selectedOrderIds.includes(order.id)}
                          onChange={() => toggleOrderSelected(order.id)}
                          aria-label={`Select order ${order.orderNumber}`}
                          className="w-4 h-4 rounded border-[#CBD5E1] text-[#2563EB] focus:ring-[#2563EB]/30"
                        />
                      </label>

                      <div className="flex-1 min-w-0 space-y-1">
                        {/* Primary row: Customer Name + Amount */}
                        <div className="flex items-baseline justify-between gap-2.5">
                          <div className="font-semibold text-[14px] leading-snug text-[#0F172A] truncate">
                            {order.customerName}
                          </div>
                          <div className="text-[14px] font-mono tabular-nums font-semibold text-[#0F172A] shrink-0 whitespace-nowrap">
                            {formatMoney(order.total, store.currency)}
                          </div>
                        </div>

                        {/* Secondary row: Order # · Payment · Status */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 min-w-0 text-[11px] text-[#64748B]">
                            <span className="font-mono font-medium text-[#334155] whitespace-nowrap">
                              {order.orderNumber}
                            </span>
                            <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                            <span className="whitespace-nowrap">
                              {paymentMethodLabel(order.paymentMethod)}
                            </span>
                          </div>
                          <span className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${meta.textClass}`}>
                            {meta.label}
                          </span>
                        </div>

                        {order.paymentMethod === 'cod' && (() => {
                          const risk = getCodRiskForPhone(codRiskMap, order.customerPhone);
                          if (!risk) return null;
                          return (
                            <span
                              className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                risk.riskLevel === 'high'
                                  ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                  : 'bg-[#FFFBEB] text-[#B45309]'
                              }`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>{risk.badgeLabel}</span>
                            </span>
                          );
                        })()}
                      </div>
                    </div>

                    {/* Items & Delivery Details (indented cleanly to match content column) */}
                    <div className="pl-7 space-y-2">
                      <div className="text-[12px] text-[#1E293B] space-y-0.5">
                        {order.items.map((item, idx) => {
                          const swatch = item.variant
                            ? resolveColorSwatchFromOption(
                                item.variant,
                                productColorsById.get(item.productId)
                              )
                            : null;
                          return (
                            <div
                              key={`${order.id}-mi-${idx}`}
                              className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 leading-snug"
                            >
                              <span className="font-mono tabular-nums text-[#64748B]">
                                {item.qty}×
                              </span>
                              <span className="font-medium text-[#0F172A]">{item.productName}</span>
                              {item.variant && (
                                <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                                  {swatch && (
                                    <span
                                      className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                                      style={{ backgroundColor: swatch.hex }}
                                    />
                                  )}
                                  <span>{item.variant}</span>
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#64748B]">
                        <span>{channelLabel(order.channel)}</span>
                        {order.deliveryZone && (
                          <>
                            <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                            <span>{deliveryZoneLabel(order.deliveryZone)}</span>
                          </>
                        )}
                        {order.customerPhone && (
                          <>
                            <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => handleCopyPhone(order.id, order.customerPhone!)}
                              className="inline-flex items-center gap-1 font-mono text-[#0F172A] underline decoration-[#CBD5E1] whitespace-nowrap"
                            >
                              <span>{order.customerPhone}</span>
                              {copiedPhoneOrderId === order.id ? (
                                <Check className="w-3 h-3 text-[#16A34A]" />
                              ) : (
                                <Copy className="w-3 h-3 text-[#64748B]" />
                              )}
                            </button>
                          </>
                        )}
                        <span className="text-[#CBD5E1]" aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums whitespace-nowrap">
                          {formatTimestamp(order.createdAt)}
                        </span>
                      </div>

                      {order.shippingAddress && (
                        <div className="text-[11px] text-[#64748B] leading-snug line-clamp-2">
                          {order.shippingAddress}
                        </div>
                      )}

                      {order.confirmedByName && (
                        <div className="text-[11px] font-medium text-[#15803D]">
                          Confirmed by{' '}
                          {order.confirmedByUid === currentUserUid ? 'You' : order.confirmedByName}
                          {order.confirmedAt ? ` · ${formatTimestamp(order.confirmedAt)}` : ''}
                        </div>
                      )}

                      {(order.courierPartner || order.paymentReference) && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#F1F5F9] text-[11px] font-mono text-[#475569] flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          {order.courierPartner && (
                            <span className="min-w-0 truncate">
                              <span className="font-sans font-medium text-[#334155]">
                                {order.courierPartner}
                              </span>
                              {order.trackingNumber ? ` · ${order.trackingNumber}` : ''}
                            </span>
                          )}
                          {order.paymentReference && (
                            <span className="text-[#15803D] whitespace-nowrap">
                              Ref: {order.paymentReference}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Footer: Owner + Call/Chat + Primary Action + More */}
                    <div className="pl-7 pt-2 border-t border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] text-[#64748B] truncate min-w-0">
                        {ownerUid === currentUserUid
                          ? 'Handled by You'
                          : `By ${getOrderOwnerName(order) || 'Unassigned'}`}
                      </span>

                      <div className="flex items-center gap-1.5 shrink-0 ml-auto flex-wrap justify-end">
                        {order.customerPhone && (
                          <a
                            href={`tel:${order.customerPhone.replace(/[^+\d]/g, '')}`}
                            aria-label={`Call ${order.customerName}`}
                            className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] text-xs font-medium hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                          >
                            <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
                            <span>Call</span>
                          </a>
                        )}
                        {(() => {
                          const matchedConv = resolveConversationForOrderOrCheckout(conversations, {
                            conversationId: order.conversationId,
                            customerId: order.customerId,
                            customerPhone: order.customerPhone,
                          });
                          const targetCustomerId = matchedConv?.customerId || order.customerId;
                          if (!onOpenCustomerChat || !targetCustomerId) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => onOpenCustomerChat(targetCustomerId)}
                              aria-label={`Open chat for ${order.customerName}`}
                              className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[#2563EB] text-xs font-medium hover:bg-[#EFF6FF] whitespace-nowrap shrink-0"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Chat</span>
                            </button>
                          );
                        })()}
                        {canConfirmCod ? (
                          <button
                            type="button"
                            onClick={() => requestConfirmCodOrder(order)}
                            disabled={confirmingCodOrderId === order.id}
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] disabled:opacity-50 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>
                              {confirmingCodOrderId === order.id ? 'Confirming...' : 'Confirm COD'}
                            </span>
                          </button>
                        ) : readyToShip ? (
                          <button
                            type="button"
                            onClick={() => openDispatch(order)}
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] whitespace-nowrap"
                          >
                            <Truck className="w-3.5 h-3.5" />
                            <span>Dispatch</span>
                          </button>
                        ) : needsPaymentConfirm ? (
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmTarget(order);
                              setPaymentRefInput(
                                order.status === 'shipped' && order.paymentMethod === 'cod'
                                  ? 'COD Collected'
                                  : ''
                              );
                            }}
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] whitespace-nowrap"
                          >
                            <BadgeCheck className="w-3.5 h-3.5" />
                            <span>
                              {order.status === 'shipped' && order.paymentMethod === 'cod'
                                ? 'COD Paid'
                                : 'Confirm Paid'}
                            </span>
                          </button>
                        ) : needsCancelledSettlement ? (
                          <button
                            type="button"
                            onClick={() => openSettleDialog(order)}
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3.5 py-1.5 rounded-lg bg-[#DC2626] text-white text-xs font-semibold whitespace-nowrap"
                          >
                            <Banknote className="w-3.5 h-3.5" />
                            <span>Settle</span>
                          </button>
                        ) : order.status === 'shipped' && order.trackingNumber ? (
                          <button
                            type="button"
                            onClick={() => void openTrackingSheet(order)}
                            className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] text-xs font-semibold hover:bg-[#DBEAFE] whitespace-nowrap"
                          >
                            <MapPin className="w-3.5 h-3.5" />
                            <span>Track</span>
                          </button>
                        ) : null}

                        <button
                          type="button"
                          onClick={() => setMobileActionOrder(order)}
                          aria-label={`More actions for ${order.orderNumber}`}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#334155] hover:text-[#0F172A]"
                        >
                          <MoreHorizontal className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Data Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                  <th className="py-2.5 pl-4 pr-2 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all visible orders"
                      checked={
                        filteredOrders.length > 0 &&
                        filteredOrders.every((o) => selectedOrderIds.includes(o.id))
                      }
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedOrderIds(filteredOrders.map((o) => o.id));
                        } else {
                          setSelectedOrderIds([]);
                        }
                      }}
                      className="rounded border-[#CBD5E1]"
                    />
                  </th>
                  <th className="py-2.5 px-4">Order</th>
                  <th className="py-2.5 px-4">Customer</th>
                  <th className="py-2.5 px-4">Handled By</th>
                  <th className="py-2.5 px-4">Items</th>
                  <th className="py-2.5 px-4 text-right">Total</th>
                  <th className="py-2.5 px-4">Status</th>
                  <th className="py-2.5 px-4">Remarks</th>
                  <th className="py-2.5 px-4">Created</th>
                  <th className="py-2.5 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9] text-xs">
                {filteredOrders.map((order) => {
                  const meta = orderStatusMeta(
                    order.status,
                    order.paymentStatus,
                    order.settlementStatus,
                    order.paymentMethod
                  );
                  const ownerUid = getOrderOwnerUid(order);
                  const isClosedOrder = order.status === 'shipped' || order.status === 'cancelled';
                  const paid = isOrderAlreadyPaid(order);
                  const canConfirmCod = order.status === 'pending' && order.paymentMethod === 'cod';
                  const needsPaymentConfirm =
                    order.status !== 'cancelled' &&
                    (order.status === 'pending' ||
                      (order.status === 'confirmed' && order.paymentStatus !== 'paid') ||
                      (order.status === 'shipped' && order.paymentStatus !== 'paid'));
                  const readyToShip =
                    !isClosedOrder &&
                    ((order.status === 'confirmed' && order.paymentStatus === 'paid') ||
                      order.status === 'paid' ||
                      (order.paymentMethod === 'cod' &&
                        (order.status === 'pending' || order.status === 'confirmed')));
                  const needsCancelledSettlement =
                    order.status === 'cancelled' &&
                    paid &&
                    (!order.settlementStatus || order.settlementStatus === 'pending_settlement');

                  return (
                    <tr key={order.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 pl-4 pr-2 align-top">
                        <input
                          type="checkbox"
                          checked={selectedOrderIds.includes(order.id)}
                          onChange={() => toggleOrderSelected(order.id)}
                          aria-label={`Select order ${order.orderNumber}`}
                          className="rounded border-[#CBD5E1] mt-0.5"
                        />
                      </td>
                      <td className="py-3 px-4 font-mono font-semibold text-[#0F172A] whitespace-nowrap">
                        <div>{order.orderNumber}</div>
                        <div className="text-[10px] font-sans font-medium text-[#475569]">
                          {paymentMethodLabel(order.paymentMethod)}
                        </div>
                        {order.stockDeducted && (
                          <div className="text-[10px] font-sans font-normal text-[#16A34A]">
                            Stock deducted
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 max-w-[220px]">
                        <div className="font-medium text-[#0F172A] truncate">{order.customerName}</div>
                        <div className="text-[11px] text-[#64748B] flex items-center gap-1.5 truncate mt-0.5">
                          <span>{channelLabel(order.channel)}</span>
                          {order.deliveryZone ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span>{deliveryZoneLabel(order.deliveryZone)}</span>
                            </>
                          ) : null}
                          {order.customerPhone ? (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{order.customerPhone}</span>
                            </>
                          ) : null}
                        </div>
                        {order.paymentMethod === 'cod' && (() => {
                          const risk = getCodRiskForPhone(codRiskMap, order.customerPhone);
                          if (!risk) return null;
                          return (
                            <span
                              className={`mt-1 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                risk.riskLevel === 'high'
                                  ? 'bg-[#FEF2F2] text-[#B91C1C]'
                                  : 'bg-[#FFFBEB] text-[#B45309]'
                              }`}
                            >
                              <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                              <span>{risk.badgeLabel}</span>
                            </span>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="text-xs font-medium text-[#334155]">
                          {ownerUid === currentUserUid
                            ? 'You'
                            : getOrderOwnerName(order) || 'Unassigned'}
                        </div>
                        {order.confirmedByName && (
                          <div className="mt-0.5 text-[10px] font-medium text-[#16A34A]">
                            Confirmed by{' '}
                            {order.confirmedByUid === currentUserUid ? 'You' : order.confirmedByName}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#334155] max-w-xs">
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 truncate">
                          {order.items.map((item, idx) => {
                            const swatch = item.variant
                              ? resolveColorSwatchFromOption(
                                  item.variant,
                                  productColorsById.get(item.productId)
                                )
                              : null;
                            return (
                              <span
                                key={`${order.id}-di-${idx}`}
                                className="inline-flex items-center gap-1 max-w-full"
                              >
                                <span className="truncate">
                                  {item.qty}× {item.productName}
                                </span>
                                {item.variant && (
                                  <span className="inline-flex items-center gap-1 text-[#475569] shrink-0">
                                    <span>(</span>
                                    {swatch && (
                                      <span
                                        className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                                        style={{ backgroundColor: swatch.hex }}
                                      />
                                    )}
                                    <span>{item.variant})</span>
                                  </span>
                                )}
                                {idx < order.items.length - 1 ? <span>,</span> : null}
                              </span>
                            );
                          })}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                        {formatMoney(order.total, store.currency)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className={`font-medium ${meta.textClass}`}>{meta.label}</div>
                      </td>
                      <td className="py-3 px-4 max-w-[240px]">
                        {(() => {
                          const hasCancelReason = Boolean(
                            order.status === 'cancelled' && order.cancelReason
                          );
                          const hasSettlement = Boolean(
                            order.status === 'cancelled' &&
                              order.settlementStatus &&
                              order.settlementStatus !== 'pending_settlement'
                          );
                          const hasCourier = Boolean(order.courierPartner);
                          const hasPayRef = Boolean(order.paymentReference);
                          const hasAnyRemark =
                            hasCancelReason || hasSettlement || hasCourier || hasPayRef;

                          if (!hasAnyRemark) {
                            return <span className="text-[#94A3B8]">—</span>;
                          }

                          return (
                            <div className="space-y-0.5 text-[11px]">
                              {hasCancelReason && (
                                <div
                                  className="text-[#334155] font-medium line-clamp-2"
                                  title={order.cancelReason}
                                >
                                  {order.cancelReason}
                                </div>
                              )}
                              {hasSettlement && (
                                <div className="text-[#475569]">
                                  {order.settlementStatus === 'refunded'
                                    ? 'Refunded'
                                    : order.settlementStatus === 'store_credit'
                                      ? 'Store Credit'
                                      : 'Retained'}{' '}
                                  <span className="font-mono">
                                    {formatMoney(
                                      Number(order.settlementAmount ?? order.total) || 0,
                                      store.currency
                                    )}
                                  </span>
                                  {order.settlementReference ? (
                                    <span className="font-mono"> · {order.settlementReference}</span>
                                  ) : null}
                                </div>
                              )}
                              {hasCourier && (
                                <div className="text-[#475569] truncate" title={order.trackingNumber || order.courierPartner}>
                                  {order.courierPartner}
                                  {order.trackingNumber ? (
                                    <span className="font-mono"> · {order.trackingNumber}</span>
                                  ) : null}
                                </div>
                              )}
                              {hasPayRef && (
                                <div className="font-mono text-[#64748B] truncate" title={order.paymentReference}>
                                  Ref: {order.paymentReference}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </td>
                      <td className="py-3 px-4 font-mono tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatTimestamp(order.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap relative">
                        <div className="inline-flex items-center gap-2" data-order-row-action-id={order.id}>
                          {canConfirmCod ? (
                            <button
                              type="button"
                              onClick={() => requestConfirmCodOrder(order)}
                              disabled={confirmingCodOrderId === order.id}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] disabled:opacity-50 transition-colors shadow-xs cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                {confirmingCodOrderId === order.id ? 'Confirming...' : 'Confirm COD'}
                              </span>
                            </button>
                          ) : needsPaymentConfirm ? (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirmTarget(order);
                                setPaymentRefInput(
                                  order.status === 'shipped' && order.paymentMethod === 'cod'
                                    ? 'COD Collected'
                                    : ''
                                );
                              }}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] transition-colors shadow-xs cursor-pointer"
                            >
                              <BadgeCheck className="w-3.5 h-3.5" />
                              <span>
                                {order.status === 'shipped' && order.paymentMethod === 'cod'
                                  ? 'Mark COD Collected'
                                  : 'Confirm Payment'}
                              </span>
                            </button>
                          ) : readyToShip ? (
                            <button
                              type="button"
                              onClick={() => openDispatch(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B] transition-colors shadow-xs cursor-pointer"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>Dispatch</span>
                            </button>
                          ) : needsCancelledSettlement ? (
                            <button
                              type="button"
                              onClick={() => openSettleDialog(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] transition-colors shadow-xs cursor-pointer"
                            >
                              <Banknote className="w-3.5 h-3.5" />
                              <span>Settle Payment</span>
                            </button>
                          ) : order.status === 'shipped' && order.trackingNumber ? (
                            <button
                              type="button"
                              onClick={() => void openTrackingSheet(order)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] text-xs font-semibold transition-colors cursor-pointer"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              <span>Track</span>
                            </button>
                          ) : null}

                          {(() => {
                            const showTrackInMenu =
                              order.status === 'shipped' &&
                              Boolean(order.trackingNumber) &&
                              (canConfirmCod ||
                                needsPaymentConfirm ||
                                readyToShip ||
                                needsCancelledSettlement);
                            const showSlipInMenu = order.status !== 'cancelled';
                            const showCopyPhoneInMenu = Boolean(order.customerPhone);
                            const showCancelInMenu = !isClosedOrder;
                            const hasAnyMenuAction =
                              showTrackInMenu ||
                              showSlipInMenu ||
                              showCopyPhoneInMenu ||
                              showCancelInMenu;

                            if (!hasAnyMenuAction) {
                              if (
                                !canConfirmCod &&
                                !needsPaymentConfirm &&
                                !readyToShip &&
                                !needsCancelledSettlement &&
                                !(order.status === 'shipped' && order.trackingNumber)
                              ) {
                                return <span className="text-xs text-[#94A3B8]">—</span>;
                              }
                              return null;
                            }

                            return (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenRowActionId(openRowActionId === order.id ? null : order.id)
                                  }
                                  aria-label={`More actions for order ${order.orderNumber}`}
                                  aria-haspopup="menu"
                                  aria-expanded={openRowActionId === order.id}
                                  className="inline-flex items-center justify-center min-h-[32px] min-w-[32px] rounded-lg border border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer"
                                >
                                  <MoreHorizontal className="w-4 h-4" />
                                </button>

                                {openRowActionId === order.id && (
                                  <div
                                    role="menu"
                                    className="absolute right-4 top-12 w-48 rounded-xl border border-[#E2E8F0] bg-white py-1 shadow-lg z-20 text-xs text-left"
                                  >
                                    {showTrackInMenu && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenRowActionId(null);
                                          void openTrackingSheet(order);
                                        }}
                                        className="w-full px-3 py-2 text-left text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2 font-medium cursor-pointer"
                                      >
                                        <MapPin className="w-3.5 h-3.5 text-[#2563EB]" />
                                        <span>Track Parcel</span>
                                      </button>
                                    )}
                                    {showSlipInMenu && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenRowActionId(null);
                                          setPackingSlipMode('slip');
                                          setPackingSlipOrders([order]);
                                        }}
                                        className="w-full px-3 py-2 text-left text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2 font-medium cursor-pointer"
                                      >
                                        <Printer className="w-3.5 h-3.5 text-[#64748B]" />
                                        <span>Print Bill / Invoice</span>
                                      </button>
                                    )}
                                    {showCopyPhoneInMenu && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenRowActionId(null);
                                          handleCopyPhone(order.id, order.customerPhone!);
                                        }}
                                        className="w-full px-3 py-2 text-left text-[#0F172A] hover:bg-[#F8FAFC] flex items-center gap-2 font-medium cursor-pointer"
                                      >
                                        <Copy className="w-3.5 h-3.5 text-[#64748B]" />
                                        <span>Copy Phone</span>
                                      </button>
                                    )}
                                    {showCancelInMenu && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenRowActionId(null);
                                          openCancelDialog(order);
                                        }}
                                        className="w-full px-3 py-2 text-left text-[#DC2626] hover:bg-[#FEF2F2] flex items-center gap-2 font-medium border-t border-[#F1F5F9] cursor-pointer"
                                      >
                                        <X className="w-3.5 h-3.5" />
                                        <span>Cancel Order</span>
                                      </button>
                                    )}
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Mobile Orders Filters & Export Sheet */}
      <ResponsiveSheet
        open={mobileToolsSheetOpen}
        onClose={() => setMobileToolsSheetOpen(false)}
        title="Orders Filters & Export"
        subtitle="Filter by assigned team member or download a courier dispatch sheet."
      >
        {isOwner && (
          <div className="space-y-1.5">
            <label className="block font-medium text-[#475569]">Handled By</label>
            <select
              value={ownerFilterUid}
              onChange={(e) => setOwnerFilterUid(e.target.value)}
              aria-label="Filter orders by salesperson"
              className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
            >
              <option value="all">All team members</option>
              <option value="unassigned">Unassigned</option>
              {teamRoster.map((rep) => (
                <option key={rep.uid} value={rep.uid}>
                  {rep.uid === currentUserUid ? `${rep.displayName} (You)` : rep.displayName}
                </option>
              ))}
            </select>
          </div>
        )}

        <button
          type="button"
          onClick={() => {
            handleExportCourierCsv();
            setMobileToolsSheetOpen(false);
          }}
          className="w-full min-h-[46px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] flex items-center justify-center gap-2 hover:bg-[#F1F5F9]"
        >
          <Download className="w-4 h-4 text-[#2563EB]" />
          <span>Export Active Orders CSV</span>
        </button>

        {ownerFilterUid !== 'all' && (
          <button
            type="button"
            onClick={() => {
              setOwnerFilterUid('all');
              setMobileToolsSheetOpen(false);
            }}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-medium text-[#64748B]"
          >
            Reset Owner Filter
          </button>
        )}
      </ResponsiveSheet>

      {/* Mobile Per-Order Action Sheet */}
      <ResponsiveSheet
        open={Boolean(mobileActionOrder)}
        onClose={() => setMobileActionOrder(null)}
        title={mobileActionOrder ? `Order ${mobileActionOrder.orderNumber}` : 'Order Actions'}
        subtitle={
          mobileActionOrder
            ? `${mobileActionOrder.customerName} · ${formatMoney(mobileActionOrder.total, store.currency)}`
            : undefined
        }
      >
        {mobileActionOrder && (() => {
          const order = mobileActionOrder;
          const isClosedOrder = order.status === 'shipped' || order.status === 'cancelled';
          const paid = isOrderAlreadyPaid(order);
          const canConfirmCod = order.status === 'pending' && order.paymentMethod === 'cod';
          const needsPaymentConfirm =
            order.status !== 'cancelled' &&
            (order.status === 'pending' ||
              (order.status === 'confirmed' && order.paymentStatus !== 'paid') ||
              (order.status === 'shipped' && order.paymentStatus !== 'paid'));
          const readyToShip =
            !isClosedOrder &&
            ((order.status === 'confirmed' && order.paymentStatus === 'paid') ||
              order.status === 'paid' ||
              (order.paymentMethod === 'cod' &&
                (order.status === 'pending' || order.status === 'confirmed')));
          const needsCancelledSettlement =
            order.status === 'cancelled' &&
            paid &&
            (!order.settlementStatus || order.settlementStatus === 'pending_settlement');

          return (
            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl overflow-hidden">
              {order.customerPhone && (
                <button
                  type="button"
                  onClick={() => {
                    handleCopyPhone(order.id, order.customerPhone!);
                    setMobileActionOrder(null);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC]"
                >
                  <Copy className="w-4 h-4 text-[#64748B]" />
                  <span>Copy Phone ({order.customerPhone})</span>
                </button>
              )}
              {canConfirmCod && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    requestConfirmCodOrder(order);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#15803D] bg-white hover:bg-[#F8FAFC]"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Confirm COD Order</span>
                </button>
              )}
              {needsPaymentConfirm && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    setConfirmTarget(order);
                    setPaymentRefInput(
                      order.status === 'shipped' && order.paymentMethod === 'cod'
                        ? 'COD Collected'
                        : ''
                    );
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#15803D] bg-white hover:bg-[#F8FAFC]"
                >
                  <BadgeCheck className="w-4 h-4" />
                  <span>
                    {order.status === 'shipped' && order.paymentMethod === 'cod'
                      ? 'Mark COD Collected'
                      : 'Confirm Payment Received'}
                  </span>
                </button>
              )}
              {readyToShip && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    openDispatch(order);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#0F172A] bg-white hover:bg-[#F8FAFC]"
                >
                  <Truck className="w-4 h-4 text-[#2563EB]" />
                  <span>Dispatch Courier</span>
                </button>
              )}
              {order.status !== 'cancelled' && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    setPackingSlipMode('slip');
                    setPackingSlipOrders([order]);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-medium text-[#0F172A] bg-white hover:bg-[#F8FAFC]"
                >
                  <Printer className="w-4 h-4 text-[#64748B]" />
                  <span>Print Bill / Invoice</span>
                </button>
              )}
              {order.status === 'shipped' && order.trackingNumber && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    void openTrackingSheet(order);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#1D4ED8] bg-white hover:bg-[#EFF6FF]"
                >
                  <MapPin className="w-4 h-4" />
                  <span>Track Parcel ({order.trackingNumber})</span>
                </button>
              )}
              {needsCancelledSettlement && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    openSettleDialog(order);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#DC2626] bg-white hover:bg-[#F8FAFC]"
                >
                  <Banknote className="w-4 h-4" />
                  <span>Settle Refund / Credit</span>
                </button>
              )}
              {!isClosedOrder && (
                <button
                  type="button"
                  onClick={() => {
                    setMobileActionOrder(null);
                    openCancelDialog(order);
                  }}
                  className="w-full min-h-[48px] px-4 py-3 flex items-center gap-3 text-left font-semibold text-[#DC2626] bg-white hover:bg-[#FEF2F2]"
                >
                  <X className="w-4 h-4" />
                  <span>Cancel Order &amp; Notify Buyer</span>
                </button>
              )}
            </div>
          );
        })()}
      </ResponsiveSheet>

      <ResponsiveSheet
        open={Boolean(confirmTarget)}
        onClose={() => setConfirmTarget(null)}
        onSubmit={handleConfirmPaymentSubmit}
        title={confirmTarget ? `Confirm Payment · ${confirmTarget.orderNumber}` : 'Confirm Payment'}
        subtitle={
          confirmTarget
            ? `Verify receipt of ${formatMoney(confirmTarget.total, store.currency)} from ${confirmTarget.customerName}. Stock deducts automatically.`
            : undefined
        }
        maxWidthClass="sm:max-w-sm"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setConfirmTarget(null)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white font-medium text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={confirming}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#16A34A] text-white font-semibold hover:bg-[#15803D] disabled:opacity-50"
            >
              {confirming ? 'Confirming...' : 'Confirm Payment & Deduct Stock'}
            </button>
          </div>
        }
      >
        <div>
          <label className="block font-medium text-[#475569] mb-1">
            Payment Reference / Transaction ID
          </label>
          <input
            type="text"
            value={paymentRefInput}
            onChange={(e) => setPaymentRefInput(e.target.value)}
            placeholder="e.g. TXN-8841 or Screenshot verified"
            className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
          />
        </div>
      </ResponsiveSheet>

      <OrderDispatchSheet
        order={dispatchTarget}
        store={effectiveStore}
        isOwner={isOwner}
        isDemo={isDemo}
        defaultCourierName={defaultCourierName}
        courierOptions={courierOptions}
        courierPartner={courierPartner}
        isCustomCourier={isCustomCourier}
        trackingNumber={trackingNumber}
        notifyChat={dispatchNotifyChat}
        matchedConversation={dispatchMatchedConversation}
        copiedParcelDetails={copiedParcelDetails}
        booking={bookingPathao}
        dispatching={dispatching}
        bookingMeta={pathaoBookingMeta}
        bookingError={pathaoBookingError}
        labelPrinted={dispatchLabelPrinted}
        isProviderConnected={isCourierProviderConnected}
        getProviderEnv={getCourierProviderEnv}
        onClose={() => {
          if (dispatching || bookingPathao) return;
          setDispatchTarget(null);
          setPathaoBookingMeta(null);
          setPathaoBookingError(null);
          setDispatchLabelPrinted(false);
        }}
        onSelectCourier={(name) => {
          setIsCustomCourier(false);
          setCourierPartner(name);
          setPathaoBookingMeta(null);
          setPathaoBookingError(null);
        }}
        onSelectCustomCourier={() => {
          setIsCustomCourier(true);
          setPathaoBookingMeta(null);
          setPathaoBookingError(null);
          if (courierOptions.some((c) => c.toLowerCase() === courierPartner.trim().toLowerCase())) {
            setCourierPartner('');
          }
        }}
        onCustomCourierChange={setCourierPartner}
        onTrackingNumberChange={setTrackingNumber}
        onNotifyChatChange={setDispatchNotifyChat}
        onCopyParcelDetails={handleCopyParcelDetails}
        onCopyContact={(contact) => {
          void navigator.clipboard?.writeText(contact);
          onShowToast('Dispatcher contact copied.');
        }}
        onConnectProvider={(pid) => setQuickConnectProvider(pid)}
        onBookCourier={(pid) => void handleBookCourier(pid)}
        onPrintLabel={() => openDispatchPrintPreview('label')}
        onPrintBill={() => openDispatchPrintPreview('slip')}
        onManualShip={handleDispatchSubmit}
        getCollectAmount={getCourierCollectAmount}
      />

      <OrderTrackingSheet
        order={trackTarget}
        loading={trackingLoading}
        advancing={trackingAdvancing}
        trackingInfo={trackingInfo}
        onClose={() => {
          setTrackTarget(null);
          setTrackingInfo(null);
        }}
        onRefresh={(order) => void openTrackingSheet(order)}
        onAdvanceSimulation={() => void handleAdvanceTrackingSimulation()}
        onCopyTrackingLink={(url) => {
          void navigator.clipboard?.writeText(url);
          onShowToast('Tracking link copied to clipboard.');
        }}
        onPrintLabel={(order) => {
          setPackingSlipMode('label');
          setPackingSlipOrders([order]);
        }}
      />

      <ResponsiveSheet
        open={Boolean(cancelTarget)}
        onClose={() => setCancelTarget(null)}
        onSubmit={handleCancelOrderSubmit}
        title={cancelTarget ? `Cancel Order · ${cancelTarget.orderNumber}` : 'Cancel Order'}
        subtitle={
          cancelTarget
            ? `${cancelTarget.customerName} · Total ${formatMoney(cancelTarget.total, store.currency)}`
            : undefined
        }
        footer={
          cancelTarget && (
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white font-medium text-[#475569]"
              >
                Keep Order
              </button>
              <button
                type="submit"
                disabled={cancelling}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#DC2626] text-white font-semibold hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {cancelling
                  ? 'Cancelling...'
                  : isOrderAlreadyPaid(cancelTarget)
                    ? cancelSettlementStatus === 'pending_settlement'
                      ? 'Cancel Order (Settle Later)'
                      : 'Cancel Order & Settle Payment'
                    : cancelNotifyChat && cancelMatchedConversation
                      ? 'Cancel & Notify Customer'
                      : 'Confirm Cancel Order'}
              </button>
            </div>
          )
        }
      >
        {cancelTarget && (
          <>
            {isOrderAlreadyPaid(cancelTarget) && (
              <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] space-y-3">
                <div className="font-semibold text-[#92400E]">
                  This order is already paid ({formatMoney(cancelTarget.total, store.currency)}
                  {cancelTarget.paymentReference ? ` · Ref: ${cancelTarget.paymentReference}` : ''}).
                  Choose how to settle the payment:
                </div>

                <div className="grid grid-cols-2 gap-1.5">
                  {(
                    [
                      { id: 'refunded', label: 'Refund to Buyer' },
                      { id: 'store_credit', label: 'Store Credit' },
                      { id: 'retained', label: 'Retained / Fee' },
                      { id: 'pending_settlement', label: 'Settle Later' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setCancelSettlementStatus(opt.id)}
                      className={`min-h-[40px] sm:min-h-[34px] px-2.5 py-2 rounded-lg border text-[11px] font-medium text-left transition-colors ${
                        cancelSettlementStatus === opt.id
                          ? 'bg-white border-[#2563EB] text-[#1D4ED8]'
                          : 'bg-[#FFFBEB] border-[#FDE68A] text-[#78350F] hover:bg-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {cancelSettlementStatus !== 'pending_settlement' && (
                  <div className="space-y-2.5 pt-1">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label className="block font-medium text-[#78350F] mb-1">
                          Settlement Amount ({store.currency})
                        </label>
                        <input
                          type="number"
                          min={0}
                          max={cancelTarget.total}
                          step="any"
                          required
                          value={settlementAmountInput}
                          onChange={(e) => setSettlementAmountInput(e.target.value)}
                          className="w-full min-h-[40px] sm:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#FDE68A] font-mono text-[#0F172A]"
                        />
                      </div>
                      <div>
                        <label className="block font-medium text-[#78350F] mb-1">
                          Refund / Settlement Ref
                        </label>
                        <input
                          type="text"
                          maxLength={120}
                          value={settlementRefInput}
                          onChange={(e) => setSettlementRefInput(e.target.value)}
                          placeholder="e.g. eSewa / Bank Ref"
                          className="w-full min-h-[40px] sm:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#FDE68A] font-mono text-[#0F172A]"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block font-medium text-[#78350F] mb-1">
                        Settlement Note (optional)
                      </label>
                      <input
                        type="text"
                        maxLength={300}
                        value={settlementNoteInput}
                        onChange={(e) => setSettlementNoteInput(e.target.value)}
                        placeholder="e.g. Full refund sent to buyer wallet"
                        className="w-full min-h-[40px] sm:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#FDE68A] text-[#0F172A]"
                      />
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <label className="block font-medium text-[#475569]">
                Cancel / Return (RTO) Reason
              </label>
              <div className="flex flex-wrap gap-1.5">
                {CANCEL_REASON_PRESETS.map((preset) => {
                  const active = cancelReason === preset;
                  const isRto =
                    preset.includes('Fake') ||
                    preset.includes('Unreachable') ||
                    preset.includes('Refused');
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setCancelReason(preset)}
                      className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                        active
                          ? isRto
                            ? 'bg-[#FEF2F2] border-[#DC2626] text-[#B91C1C]'
                            : 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                          : 'bg-white border-[#E2E8F0] text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>
              <input
                type="text"
                maxLength={300}
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                placeholder="Or enter a custom note (e.g. buyer unreachable twice)"
                className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
              <p className="text-[10px] text-[#64748B]">
                Fake, unreachable, and refused reasons automatically flag the phone number as High RTO Risk for future COD orders.
              </p>
            </div>

            {cancelTarget.stockDeducted && (
              <label className="flex items-center gap-2.5 min-h-[36px] text-[#334155] cursor-pointer">
                <input
                  type="checkbox"
                  checked={cancelRestoreStock}
                  onChange={(e) => setCancelRestoreStock(e.target.checked)}
                  className="rounded border-[#CBD5E1]"
                />
                <span>Restore deducted item stock back to Catalog</span>
              </label>
            )}

            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-medium text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={cancelNotifyChat}
                    disabled={!cancelMatchedConversation}
                    onChange={(e) => setCancelNotifyChat(e.target.checked)}
                    className="rounded border-[#CBD5E1] disabled:opacity-50"
                  />
                  <span>Notify customer in chat</span>
                </label>
                {cancelMatchedConversation ? (
                  <span className="text-[11px] font-medium text-[#2563EB]">
                    Via {channelLabel(cancelMatchedConversation.channel)}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#64748B]">No linked chat found</span>
                )}
              </div>

              {cancelMatchedConversation ? (
                cancelNotifyChat && (
                  <textarea
                    rows={3}
                    maxLength={1000}
                    aria-label="Cancellation chat message to customer"
                    value={cancelNotifyMessage}
                    onChange={(e) => {
                      setCancelMessageEdited(true);
                      setCancelNotifyMessage(e.target.value);
                    }}
                    className="w-full p-2.5 rounded-md bg-white border border-[#E2E8F0] text-[#0F172A] leading-relaxed resize-none"
                  />
                )
              ) : (
                <p className="text-[11px] text-[#64748B]">
                  This order has no linked Messenger, Instagram, or WhatsApp thread. Cancellation will be saved in Orders only.
                </p>
              )}
            </div>
          </>
        )}
      </ResponsiveSheet>

      <ResponsiveSheet
        open={Boolean(declineTarget)}
        onClose={() => setDeclineTarget(null)}
        onSubmit={handleDeclineWebCheckoutSubmit}
        title={declineTarget ? `Decline Checkout · ${declineTarget.submissionCode}` : 'Decline Checkout'}
        subtitle={
          declineTarget
            ? `${declineTarget.customerName} · ${declineTarget.qty}× ${declineTarget.productName} · ${formatMoney(declineTarget.total, declineTarget.currency || store.currency)}`
            : undefined
        }
        footer={
          declineTarget && (
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeclineTarget(null)}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white font-medium text-[#475569]"
              >
                Keep Pending
              </button>
              <button
                type="submit"
                disabled={decliningSubId === declineTarget.id}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#DC2626] text-white font-semibold hover:bg-[#B91C1C] disabled:opacity-50"
              >
                {decliningSubId === declineTarget.id
                  ? 'Declining...'
                  : declineNotifyChat && declineMatchedConversation
                    ? 'Decline & Notify Customer'
                    : 'Confirm Decline'}
              </button>
            </div>
          )
        }
      >
        {declineTarget && (
          <>
            <div className="space-y-2">
              <label className="block font-medium text-[#475569]">
                Decline Reason (optional)
              </label>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Payment not verified',
                  'Item out of stock',
                  'Unreachable phone / address',
                  'Duplicate order',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setDeclineReason(preset)}
                    className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-[11px] transition-colors ${
                      declineReason === preset
                        ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-medium'
                        : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569] hover:bg-white'
                    }`}
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <input
                type="text"
                maxLength={200}
                value={declineReason}
                onChange={(e) => setDeclineReason(e.target.value)}
                placeholder="Or enter a reason for the buyer..."
                className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
            </div>

            <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 font-medium text-[#0F172A] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={declineNotifyChat}
                    disabled={!declineMatchedConversation}
                    onChange={(e) => setDeclineNotifyChat(e.target.checked)}
                    className="rounded border-[#CBD5E1] disabled:opacity-50"
                  />
                  <span>Notify customer in chat</span>
                </label>
                {declineMatchedConversation ? (
                  <span className="text-[11px] font-medium text-[#2563EB]">
                    Via {channelLabel(declineMatchedConversation.channel)}
                  </span>
                ) : (
                  <span className="text-[11px] text-[#64748B]">No linked chat found</span>
                )}
              </div>

              {declineMatchedConversation ? (
                declineNotifyChat && (
                  <textarea
                    rows={3}
                    maxLength={1000}
                    aria-label="Decline chat message to customer"
                    value={declineNotifyMessage}
                    onChange={(e) => {
                      setDeclineMessageEdited(true);
                      setDeclineNotifyMessage(e.target.value);
                    }}
                    className="w-full p-2.5 rounded-md bg-white border border-[#E2E8F0] text-[#0F172A] leading-relaxed resize-none"
                  />
                )
              ) : (
                <p className="text-[11px] text-[#64748B]">
                  No social chat thread is linked to this direct checkout submission. Declining will mark it declined in Orders only.
                </p>
              )}
            </div>
          </>
        )}
      </ResponsiveSheet>

      <ResponsiveSheet
        open={Boolean(settleTarget)}
        onClose={() => setSettleTarget(null)}
        onSubmit={handleSettleCancelledSubmit}
        title={settleTarget ? `Settle Payment · ${settleTarget.orderNumber}` : 'Settle Payment'}
        subtitle={
          settleTarget
            ? `Record refund or credit for ${settleTarget.customerName}'s cancelled paid order (${formatMoney(settleTarget.total, store.currency)}).`
            : undefined
        }
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setSettleTarget(null)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white font-medium text-[#475569]"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={settling}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {settling ? 'Saving...' : 'Save Settlement'}
            </button>
          </div>
        }
      >
        {settleTarget && (
          <>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'refunded', label: 'Refunded' },
                  { id: 'store_credit', label: 'Store Credit' },
                  { id: 'retained', label: 'Retained' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setCancelSettlementStatus(opt.id)}
                  className={`min-h-[40px] sm:min-h-[34px] px-2.5 py-2 rounded-lg border text-[11px] font-medium transition-colors ${
                    cancelSettlementStatus === opt.id
                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block font-medium text-[#475569] mb-1">
                  Amount ({store.currency})
                </label>
                <input
                  type="number"
                  min={0}
                  max={settleTarget.total}
                  step="any"
                  required
                  value={settlementAmountInput}
                  onChange={(e) => setSettlementAmountInput(e.target.value)}
                  className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                />
              </div>
              <div>
                <label className="block font-medium text-[#475569] mb-1">
                  Refund / Settlement Ref
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={settlementRefInput}
                  onChange={(e) => setSettlementRefInput(e.target.value)}
                  placeholder="e.g. TXN-REF-201"
                  className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                />
              </div>
            </div>

            <div>
              <label className="block font-medium text-[#475569] mb-1">
                Settlement Note (optional)
              </label>
              <input
                type="text"
                maxLength={300}
                value={settlementNoteInput}
                onChange={(e) => setSettlementNoteInput(e.target.value)}
                placeholder="e.g. Refunded via bank transfer"
                className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              />
            </div>
          </>
        )}
      </ResponsiveSheet>

      <PackingSlipModal
        open={packingSlipOrders.length > 0}
        orders={packingSlipOrders}
        products={products}
        store={store}
        initialMode={packingSlipMode}
        onClose={() => setPackingSlipOrders([])}
      />

      <CourierQuickConnectModal
        open={Boolean(quickConnectProvider)}
        providerId={quickConnectProvider}
        storeId={storeId}
        store={effectiveStore}
        isDemo={isDemo}
        onClose={() => setQuickConnectProvider(null)}
        onConnected={(_summary, patch) => {
          setLocalCourierPatch((prev) => ({ ...prev, ...patch }));
          if (isDemo) onDemoUpdateStore?.(patch);
        }}
        onDisconnected={(_provider, patch) => {
          setLocalCourierPatch((prev) => ({ ...prev, ...patch }));
          if (isDemo) onDemoUpdateStore?.(patch);
        }}
        onShowToast={onShowToast}
      />

      {/* Flagged COD Call-First Guard Modal */}
      <ResponsiveSheet
        open={Boolean(codGuardOrder)}
        onClose={() => setCodGuardOrder(null)}
        title={codGuardOrder ? `Verify COD · ${codGuardOrder.orderNumber}` : 'Verify Flagged COD Order'}
        subtitle={
          codGuardOrder
            ? `${codGuardOrder.customerName} · ${formatMoney(codGuardOrder.total, store.currency)}`
            : undefined
        }
        maxWidthClass="sm:max-w-md"
        footer={
          codGuardOrder && (
            <div className="flex flex-col-reverse sm:flex-row sm:justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  const target = codGuardOrder;
                  setCodGuardOrder(null);
                  openCancelDialog(target);
                }}
                className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#DC2626] hover:bg-[#FEE2E2]"
              >
                Cancel Order
              </button>
              <div className="flex flex-col-reverse sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={() => setCodGuardOrder(null)}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569]"
                >
                  Hold
                </button>
                <button
                  type="button"
                  disabled={confirmingCodOrderId === codGuardOrder.id}
                  onClick={() => {
                    const target = codGuardOrder;
                    setCodGuardOrder(null);
                    void handleConfirmCodOrder(target);
                  }}
                  className="w-full sm:w-auto min-h-[44px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#16A34A] text-white text-xs font-semibold hover:bg-[#15803D] disabled:opacity-50"
                >
                  Confirmed by Phone — Confirm COD
                </button>
              </div>
            </div>
          )
        }
      >
        {codGuardOrder && (() => {
          const risk = getCodRiskForPhone(codRiskMap, codGuardOrder.customerPhone);
          return (
            <div className="space-y-3 text-xs">
              <div className="p-3 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] flex items-start gap-2.5">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#D97706]" />
                <div className="space-y-1">
                  <div className="font-semibold">
                    {risk?.badgeLabel || 'Prior COD cancellations detected on this phone number'}
                  </div>
                  <p className="text-[11px] text-[#78350F] leading-relaxed">
                    Call the buyer first to confirm their delivery address and availability before deducting stock or handing the parcel to a courier.
                  </p>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[#64748B]">Buyer</span>
                  <span className="font-semibold text-[#0F172A]">{codGuardOrder.customerName}</span>
                </div>
                {codGuardOrder.customerPhone && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#64748B]">Phone</span>
                    <span className="font-mono font-semibold text-[#0F172A]">
                      {codGuardOrder.customerPhone}
                    </span>
                  </div>
                )}
                {codGuardOrder.shippingAddress && (
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-[#64748B] shrink-0">Address</span>
                    <span className="text-right text-[#334155]">{codGuardOrder.shippingAddress}</span>
                  </div>
                )}
              </div>

              {codGuardOrder.customerPhone && (
                <a
                  href={`tel:${codGuardOrder.customerPhone.replace(/[^+\d]/g, '')}`}
                  className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-semibold flex items-center justify-center gap-2 hover:bg-[#1E293B]"
                >
                  <Phone className="w-4 h-4 text-[#4ADE80]" />
                  <span>Call {codGuardOrder.customerPhone}</span>
                </a>
              )}
            </div>
          );
        })()}
      </ResponsiveSheet>
    </div>
  );
};

