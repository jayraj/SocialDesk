import { generateVAPIDKeys, sendNotification, setVapidDetails } from 'web-push';

export interface StoredPushSubscriptionKeys {
  p256dh: string;
  auth: string;
}

export interface WebPushSubscriptionRecord {
  endpoint: string;
  keys: StoredPushSubscriptionKeys;
  uid: string;
  storeId: string;
  userAgent: string;
  createdAt: string;
  updatedAt: string;
}

export interface PushNotificationPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
}

interface VapidState {
  publicKey: string;
  privateKey: string;
  subject: string;
  persistent: boolean;
}

const MAX_SUBSCRIPTIONS_PER_STORE = 100;
const subscriptionStore = new Map<string, Map<string, WebPushSubscriptionRecord>>();

let cachedVapidState: VapidState | null = null;
let vapidConfigured = false;

function isPlaceholderSecret(val: string | undefined): boolean {
  if (!val) return true;
  const trimmed = val.trim();
  return !trimmed || trimmed.startsWith('MY_');
}

export function resolveVapidState(): VapidState {
  if (cachedVapidState) return cachedVapidState;

  const envPub = process.env['VAPID_PUBLIC_KEY']?.trim();
  const envPriv = process.env['VAPID_PRIVATE_KEY']?.trim();
  const rawSubject = process.env['VAPID_SUBJECT']?.trim();
  const subject =
    rawSubject && (rawSubject.startsWith('mailto:') || rawSubject.startsWith('https://'))
      ? rawSubject
      : 'mailto:support@socialdesk.app';

  if (!isPlaceholderSecret(envPub) && !isPlaceholderSecret(envPriv) && envPub && envPriv) {
    cachedVapidState = {
      publicKey: envPub,
      privateKey: envPriv,
      subject,
      persistent: true,
    };
  } else {
    const generated = generateVAPIDKeys();
    cachedVapidState = {
      publicKey: generated.publicKey,
      privateKey: generated.privateKey,
      subject,
      persistent: false,
    };
  }

  return cachedVapidState;
}

function ensureWebPushConfigured(): VapidState {
  const state = resolveVapidState();
  if (!vapidConfigured) {
    setVapidDetails(state.subject, state.publicKey, state.privateKey);
    vapidConfigured = true;
  }
  return state;
}

export function sanitizePushUrl(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string') return '/';
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/';
  return trimmed.slice(0, 240);
}

export function normalizePushSubscriptionInput(raw: unknown): {
  endpoint: string;
  keys: StoredPushSubscriptionKeys;
} | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  };
  if (typeof obj.endpoint !== 'string') return null;
  const trimmedEndpoint = obj.endpoint.trim();
  if (!trimmedEndpoint || trimmedEndpoint.length > 2048) return null;
  try {
    const parsed = new URL(trimmedEndpoint);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const p256dh = typeof obj.keys?.p256dh === 'string' ? obj.keys.p256dh.trim() : '';
  const auth = typeof obj.keys?.auth === 'string' ? obj.keys.auth.trim() : '';
  if (!p256dh || !auth || p256dh.length > 512 || auth.length > 512) return null;

  return {
    endpoint: trimmedEndpoint,
    keys: { p256dh, auth },
  };
}

export function upsertPushSubscription(
  targetMap: Map<string, Map<string, WebPushSubscriptionRecord>>,
  input: {
    storeId: string;
    uid: string;
    userAgent?: string;
    subscription: { endpoint: string; keys: StoredPushSubscriptionKeys };
  }
): WebPushSubscriptionRecord {
  let storeSubs = targetMap.get(input.storeId);
  if (!storeSubs) {
    storeSubs = new Map<string, WebPushSubscriptionRecord>();
    targetMap.set(input.storeId, storeSubs);
  }
  const existing = storeSubs.get(input.subscription.endpoint);
  const now = new Date().toISOString();

  if (!existing && storeSubs.size >= MAX_SUBSCRIPTIONS_PER_STORE) {
    const oldestKey = storeSubs.keys().next().value;
    if (oldestKey) storeSubs.delete(oldestKey);
  }

  const record: WebPushSubscriptionRecord = {
    endpoint: input.subscription.endpoint,
    keys: input.subscription.keys,
    uid: input.uid,
    storeId: input.storeId,
    userAgent: (input.userAgent || '').trim().slice(0, 180),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  storeSubs.set(record.endpoint, record);
  return record;
}

export function removePushSubscription(
  targetMap: Map<string, Map<string, WebPushSubscriptionRecord>>,
  params: { storeId: string; uid: string; endpoint?: string }
): number {
  const storeSubs = targetMap.get(params.storeId);
  if (!storeSubs) return 0;
  let removed = 0;
  if (params.endpoint) {
    const record = storeSubs.get(params.endpoint);
    if (record && record.uid === params.uid) {
      storeSubs.delete(params.endpoint);
      removed = 1;
    }
  } else {
    for (const [endpoint, record] of storeSubs.entries()) {
      if (record.uid === params.uid) {
        storeSubs.delete(endpoint);
        removed += 1;
      }
    }
  }
  if (storeSubs.size === 0) {
    targetMap.delete(params.storeId);
  }
  return removed;
}

export function buildIncomingMessagePushPayload(event: {
  channel: 'facebook' | 'instagram' | 'whatsapp';
  sourceType: 'dm' | 'comment';
  senderName: string;
  text: string;
  conversationId?: string;
}): PushNotificationPayload {
  const channelLabel =
    event.channel === 'instagram'
      ? 'Instagram'
      : event.channel === 'whatsapp'
        ? 'WhatsApp'
        : 'Facebook';
  const kindLabel = event.sourceType === 'comment' ? 'comment' : 'message';
  const cleanSender = event.senderName.trim().slice(0, 48) || 'Customer';
  const cleanSnippet = event.text.replace(/\s+/g, ' ').trim().slice(0, 110);

  return {
    title: `${channelLabel} ${kindLabel} · ${cleanSender}`,
    body: cleanSnippet || 'Sent a new inquiry in your inbox.',
    url: sanitizePushUrl(
      event.conversationId
        ? `/?tab=inbox&conv=${encodeURIComponent(event.conversationId)}`
        : '/?tab=inbox'
    ),
    tag: `msg-${event.channel}-${cleanSender.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 18) || 'chat'}`,
  };
}

export function buildNewOrderPushPayload(input: {
  customerName: string;
  productName: string;
  submissionCode?: string;
  paymentMethod?: string;
  qty?: number;
}): PushNotificationPayload {
  const cleanCustomer = input.customerName.trim().slice(0, 48) || 'A customer';
  const cleanProduct = input.productName.trim().slice(0, 64) || 'an item';
  const qty = Math.max(1, Math.min(999, Math.round(Number(input.qty) || 1)));
  const cleanCode = input.submissionCode?.trim().slice(0, 24);
  const paymentNote =
    input.paymentMethod === 'esewa'
      ? ' · eSewa paid'
      : input.paymentMethod === 'khalti'
        ? ' · Khalti paid'
        : input.paymentMethod === 'qr_prepaid'
          ? ' · QR Pay'
          : ' · COD';

  return {
    title: `New Checkout Order${cleanCode ? ` (${cleanCode})` : ''}`,
    body: `${cleanCustomer} ordered ${qty} × ${cleanProduct}${paymentNote}`,
    url: sanitizePushUrl('/?tab=orders'),
    tag: cleanCode ? `order-${cleanCode}` : 'order-new-checkout',
  };
}

export function getStorePushSubscriberCount(storeId: string): number {
  return subscriptionStore.get(storeId)?.size ?? 0;
}

export function hasUidPushSubscription(storeId: string, uid: string): boolean {
  const subs = subscriptionStore.get(storeId);
  if (!subs) return false;
  for (const rec of subs.values()) {
    if (rec.uid === uid) return true;
  }
  return false;
}

export function registerStorePushSubscription(input: {
  storeId: string;
  uid: string;
  userAgent?: string;
  subscription: { endpoint: string; keys: StoredPushSubscriptionKeys };
}): WebPushSubscriptionRecord {
  return upsertPushSubscription(subscriptionStore, input);
}

export function unregisterStorePushSubscription(params: {
  storeId: string;
  uid: string;
  endpoint?: string;
}): number {
  return removePushSubscription(subscriptionStore, params);
}

export async function sendStorePushNotification(
  storeId: string,
  payload: PushNotificationPayload,
  options?: { onlyUid?: string }
): Promise<{ sent: number; failed: number; pruned: number }> {
  const subsMap = subscriptionStore.get(storeId);
  if (!subsMap || subsMap.size === 0) {
    return { sent: 0, failed: 0, pruned: 0 };
  }

  ensureWebPushConfigured();
  const bodyStr = JSON.stringify({
    title: payload.title.slice(0, 100),
    body: payload.body.slice(0, 220),
    url: sanitizePushUrl(payload.url),
    tag: payload.tag.slice(0, 80),
  });

  let sent = 0;
  let failed = 0;
  let pruned = 0;

  const targets = Array.from(subsMap.values()).filter(
    (rec) => !options?.onlyUid || rec.uid === options.onlyUid
  );

  await Promise.all(
    targets.map(async (record) => {
      try {
        await sendNotification(
          {
            endpoint: record.endpoint,
            keys: record.keys,
          },
          bodyStr,
          { TTL: 3600 }
        );
        sent += 1;
      } catch (err: unknown) {
        const statusCode =
          typeof err === 'object' && err !== null && 'statusCode' in err
            ? Number((err as { statusCode?: unknown }).statusCode)
            : 0;
        if (statusCode === 404 || statusCode === 410) {
          subsMap.delete(record.endpoint);
          pruned += 1;
        } else {
          failed += 1;
        }
      }
    })
  );

  if (subsMap.size === 0) {
    subscriptionStore.delete(storeId);
  }

  return { sent, failed, pruned };
}
