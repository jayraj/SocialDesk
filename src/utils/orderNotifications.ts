import { auth } from '../firebase';
import {
  clearConversationPendingComment,
  sendSellerReply,
} from '../services/storeService';
import {
  CheckoutSubmission,
  Conversation,
  ConversationStatus,
  CurrencyCode,
  Order,
  SettlementStatus,
} from '../types/socialdesk';
import { formatMoney } from './formatters';

function normalizeTailPhone(phone?: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  return digits.length >= 7 ? digits.slice(-10) : '';
}

export function resolveConversationForOrderOrCheckout(
  conversations: Conversation[],
  target: {
    conversationId?: string;
    customerId?: string;
    customerPhone?: string;
  }
): Conversation | null {
  const explicitId = (target.conversationId ?? '').trim();
  if (explicitId) {
    const exact = conversations.find((c) => c.id === explicitId);
    if (exact) return exact;
  }

  const custId = (target.customerId ?? '').trim();
  if (custId) {
    const byCustomer = conversations.find((c) => c.customerId === custId);
    if (byCustomer) return byCustomer;
  }

  const phoneTail = normalizeTailPhone(target.customerPhone);
  if (phoneTail) {
    const byWaHandle = conversations.find((c) => {
      if (!c.customerHandle?.startsWith('wa:')) return false;
      const handleTail = normalizeTailPhone(c.customerHandle.slice(3));
      return Boolean(handleTail && handleTail === phoneTail);
    });
    if (byWaHandle) return byWaHandle;
  }

  return null;
}

export function buildOrderCancelNotificationText(params: {
  order: Order;
  currency: CurrencyCode;
  reason?: string;
  isPaid: boolean;
  settlementStatus?: SettlementStatus;
  settlementAmount?: number;
  settlementReference?: string;
}): string {
  const firstName = (params.order.customerName || 'Customer').trim().split(/\s+/)[0] || 'there';
  const itemSummary = params.order.items
    .map(
      (i) =>
        `${i.qty}× ${i.productName}${i.variant ? ` (${i.variant})` : ''}`
    )
    .join(', ');
  const cleanReason = (params.reason ?? '').trim();

  let settlementNote = '';
  if (params.isPaid) {
    const amt = formatMoney(
      params.settlementAmount ?? params.order.total,
      params.currency
    );
    const refPart = params.settlementReference?.trim()
      ? ` (Ref: ${params.settlementReference.trim()})`
      : '';
    if (params.settlementStatus === 'refunded') {
      settlementNote = ` A refund of ${amt}${refPart} has been processed.`;
    } else if (params.settlementStatus === 'store_credit') {
      settlementNote = ` Store credit of ${amt}${refPart} has been issued for your next order.`;
    } else if (params.settlementStatus === 'pending_settlement') {
      settlementNote = ' Our team will follow up shortly regarding your payment refund.';
    }
  }

  const reasonPart = cleanReason ? ` Reason: ${cleanReason}.` : '';
  return `Hi ${firstName}, your order ${params.order.orderNumber}${
    itemSummary ? ` (${itemSummary})` : ''
  } has been cancelled.${reasonPart}${settlementNote} Please reply here if you have any questions or would like to place a new order.`;
}

export function buildCheckoutDeclineNotificationText(params: {
  submission: CheckoutSubmission;
  currency: CurrencyCode;
  reason?: string;
}): string {
  const firstName =
    (params.submission.customerName || 'Customer').trim().split(/\s+/)[0] || 'there';
  const itemLabel = `${params.submission.qty}× ${params.submission.productName}${
    params.submission.selectedVariant ? ` (${params.submission.selectedVariant})` : ''
  }`;
  const cleanReason = (params.reason ?? '').trim();
  const reasonPart = cleanReason ? ` Reason: ${cleanReason}.` : '';
  return `Hi ${firstName}, we could not confirm your checkout request ${params.submission.submissionCode} for ${itemLabel} (${formatMoney(
    params.submission.total,
    params.submission.currency || params.currency
  )}).${reasonPart} Please reply here if you need help updating your payment or order details.`;
}

export function buildOrderShippedNotificationText(params: {
  order: Order;
  courierPartner: string;
  trackingNumber?: string;
  currency: CurrencyCode;
  isCod: boolean;
  collectAmount: number;
}): string {
  const firstName = (params.order.customerName || 'Customer').trim().split(/\s+/)[0] || 'there';
  const cleanCourier = params.courierPartner.trim() || 'Local Courier';
  const cleanTracking = (params.trackingNumber ?? '').trim();
  const isPathao = cleanCourier.toLowerCase().includes('pathao');
  const amtText = formatMoney(Math.max(0, params.collectAmount), params.currency);

  const lines = [
    `Hi ${firstName}, your order ${params.order.orderNumber} has been shipped!`,
    `Courier: ${cleanCourier}`,
  ];
  if (cleanTracking) {
    lines.push(`Tracking / Waybill ID: ${cleanTracking}`);
    if (isPathao) {
      lines.push(`Track parcel: https://pathao.com/track?consignment=${encodeURIComponent(cleanTracking)}`);
    }
  }
  if (params.isCod) {
    lines.push(`Amount to pay on delivery (COD): ${amtText}`);
  } else if (params.collectAmount > 0) {
    lines.push(`Shipping fee payable on delivery: ${amtText}`);
  }
  lines.push('Thank you for shopping with us! Reply here if you have any questions.');
  return lines.join('\n');
}

export interface ChatNotificationResult {
  savedInInbox: boolean;
  deliveredLive: boolean;
  channelName: string;
  notice?: string;
}

export async function notifyCustomerInChat(params: {
  storeId: string;
  conversation: Conversation;
  customerPhone?: string;
  text: string;
  actorUid: string;
  actorName: string;
  nextStatus?: ConversationStatus;
}): Promise<ChatNotificationResult> {
  const cleanText = params.text.trim();
  const channelName =
    params.conversation.channel === 'whatsapp'
      ? 'WhatsApp'
      : params.conversation.channel === 'instagram'
        ? 'Instagram'
        : 'Facebook Messenger';

  if (!cleanText) {
    return { savedInInbox: false, deliveredLive: false, channelName };
  }

  await sendSellerReply(
    params.storeId,
    params.conversation.id,
    cleanText,
    false,
    params.nextStatus ?? 'needs_reply',
    {
      uid: params.actorUid,
      name: params.actorName,
    }
  );

  const handle = params.conversation.customerHandle ?? '';
  const token = await auth.currentUser?.getIdToken().catch(() => null);
  if (!token) {
    return {
      savedInInbox: true,
      deliveredLive: false,
      channelName,
      notice: 'Saved in Inbox (sign-in token unavailable for live channel push)',
    };
  }

  try {
    if (params.conversation.channel === 'whatsapp' || handle.startsWith('wa:')) {
      const recipientPhone = handle.startsWith('wa:')
        ? handle.slice(3)
        : (params.customerPhone ?? '').trim();
      const digits = recipientPhone.replace(/\D/g, '');
      if (digits.length < 7) {
        return {
          savedInInbox: true,
          deliveredLive: false,
          channelName,
          notice: 'Saved in Inbox (missing WhatsApp phone number)',
        };
      }
      const waRes = await fetch('/api/channels/send-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId: params.storeId,
          recipientPhone: digits,
          text: cleanText,
        }),
      });
      const waJson = (await waRes.json().catch(() => ({}))) as {
        deliveredToMeta?: boolean;
        error?: string;
        reason?: string;
      };
      if (waRes.ok && waJson.deliveredToMeta) {
        return { savedInInbox: true, deliveredLive: true, channelName };
      }
      return {
        savedInInbox: true,
        deliveredLive: false,
        channelName,
        notice: waJson.error || waJson.reason || 'WhatsApp did not deliver live message',
      };
    }

    if (handle.startsWith('meta-fb:') || handle.startsWith('meta-ig:')) {
      const recipientId = handle.replace(/^meta-(?:fb|ig):/i, '').trim();
      if (!recipientId) {
        return { savedInInbox: true, deliveredLive: false, channelName };
      }
      if (!params.conversation.pendingCommentId && !/^\d{5,32}$/.test(recipientId)) {
        return {
          savedInInbox: true,
          deliveredLive: false,
          channelName,
          notice: 'No valid Meta messaging ID for this contact yet.',
        };
      }
      const metaRes = await fetch('/api/channels/send-meta', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId: params.storeId,
          channel: params.conversation.channel,
          sourcePageId: params.conversation.sourcePageId || undefined,
          recipientId,
          commentId: params.conversation.pendingCommentId || undefined,
          text: cleanText,
        }),
      });
      const metaJson = (await metaRes.json().catch(() => ({}))) as {
        deliveredToMeta?: boolean;
        usedCommentPrivateReply?: boolean;
        commentAlreadyReplied?: boolean;
        error?: string;
        reason?: string;
      };
      if (
        params.conversation.pendingCommentId &&
        (metaJson.commentAlreadyReplied || (metaRes.ok && metaJson.deliveredToMeta))
      ) {
        await clearConversationPendingComment(
          params.storeId,
          params.conversation.id
        ).catch(() => {});
      }
      if (metaRes.ok && metaJson.deliveredToMeta) {
        return { savedInInbox: true, deliveredLive: true, channelName };
      }
      return {
        savedInInbox: true,
        deliveredLive: false,
        channelName,
        notice: metaJson.error || metaJson.reason || 'Meta did not deliver live message',
      };
    }
  } catch (err: unknown) {
    return {
      savedInInbox: true,
      deliveredLive: false,
      channelName,
      notice:
        err instanceof Error
          ? err.message
          : 'Network error delivering live chat message',
    };
  }

  return { savedInInbox: true, deliveredLive: false, channelName };
}
