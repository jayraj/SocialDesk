import { Timestamp } from 'firebase/firestore';
import {
  ConversationIntent,
  ConversationStatus,
  CurrencyCode,
  DeliveryZone,
  OrderPaymentMethod,
  OrderStatus,
  SettlementStatus,
  SocialChannel,
} from '../types/socialdesk';

const CURRENCY_SYMBOLS: Record<CurrencyCode, string> = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  INR: '₹',
  NPR: 'Rs ',
  PHP: '₱',
  SGD: 'S$',
  AUD: 'A$',
};

export function formatMoney(amount: number, currency: CurrencyCode = 'USD'): string {
  const sym = CURRENCY_SYMBOLS[currency] ?? '$';
  return `${sym}${amount.toFixed(2)}`;
}

export function formatTimestamp(ts?: Timestamp): string {
  if (!ts) return 'Just now';
  const date = ts.toDate();
  const diffSec = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatTimeClock(ts?: Timestamp): string {
  if (!ts) return 'Now';
  return ts.toDate().toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function channelLabel(channel: SocialChannel | 'web'): string {
  if (channel === 'instagram') return 'Instagram';
  if (channel === 'whatsapp') return 'WhatsApp';
  if (channel === 'web') return 'Web Checkout';
  return 'Facebook';
}

export function deliveryZoneLabel(zone?: DeliveryZone): string {
  switch (zone) {
    case 'outside_valley':
      return 'Outside Valley';
    case 'pickup':
      return 'Store Pickup';
    case 'inside_valley':
    default:
      return 'Inside Valley';
  }
}

export function paymentMethodLabel(method?: OrderPaymentMethod): string {
  if (method === 'esewa') return 'eSewa';
  if (method === 'khalti') return 'Khalti';
  if (method === 'cod') return 'COD';
  return 'QR Prepaid';
}

export function intentLabel(intent: ConversationIntent): string {
  switch (intent) {
    case 'price_inquiry':
      return 'Price Inquiry';
    case 'order_intent':
      return 'Ready to Order';
    case 'shipping':
      return 'Shipping Question';
    case 'support':
      return 'Support';
    default:
      return 'General Inquiry';
  }
}

export function conversationStatusLabel(status: ConversationStatus): string {
  switch (status) {
    case 'needs_reply':
      return 'Needs Reply';
    case 'order_pending':
      return 'Order Pending';
    case 'resolved':
      return 'Resolved';
  }
}

export function orderStatusMeta(
  status: OrderStatus,
  paymentStatus?: 'unpaid' | 'qr_sent' | 'paid',
  settlementStatus?: SettlementStatus,
  paymentMethod?: OrderPaymentMethod
): {
  label: string;
  textClass: string;
} {
  if (status === 'cancelled' && paymentStatus === 'paid') {
    if (settlementStatus === 'refunded') {
      return { label: '✕ Cancelled · Refunded', textClass: 'text-[#64748B]' };
    }
    if (settlementStatus === 'store_credit') {
      return { label: '✕ Cancelled · Store Credit', textClass: 'text-[#2563EB]' };
    }
    if (settlementStatus === 'retained') {
      return { label: '✕ Cancelled · Retained', textClass: 'text-[#475569]' };
    }
    return { label: '▲ Cancelled · Settle Payment', textClass: 'text-[#DC2626]' };
  }
  if (status === 'shipped') {
    if (paymentStatus === 'paid') {
      return { label: '✓ Shipped · Paid', textClass: 'text-[#0F766E]' };
    }
    if (paymentMethod === 'cod') {
      return { label: '✓ Shipped · COD Collect', textClass: 'text-[#D97706]' };
    }
    return { label: '✓ Shipped', textClass: 'text-[#0F766E]' };
  }
  if (status === 'pending' && paymentStatus === 'qr_sent') {
    return { label: '▲ QR Sent · Awaiting Pay', textClass: 'text-[#D97706]' };
  }
  if (status === 'pending' && paymentMethod === 'cod' && paymentStatus !== 'paid') {
    return { label: '● COD · Ready to Ship', textClass: 'text-[#2563EB]' };
  }
  if (status === 'confirmed' && paymentStatus === 'paid') {
    return { label: '● Paid · Order Confirmed', textClass: 'text-[#16A34A]' };
  }
  switch (status) {
    case 'pending':
      return { label: '▲ Pending Payment', textClass: 'text-[#D97706]' };
    case 'confirmed':
      return { label: '● Confirmed', textClass: 'text-[#2563EB]' };
    case 'paid':
      return { label: '● Paid · Order Confirmed', textClass: 'text-[#16A34A]' };
    case 'cancelled':
      return { label: '✕ Cancelled', textClass: 'text-[#DC2626]' };
  }
}
