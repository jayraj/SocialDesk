import type { Express, Request, Response } from 'express';
import {
  buildNewOrderPushPayload,
  getStorePushSubscriberCount,
  hasUidPushSubscription,
  normalizePushSubscriptionInput,
  registerStorePushSubscription,
  resolveVapidState,
  sendStorePushNotification,
  unregisterStorePushSubscription,
} from '../pushNotifications.ts';
import type { VerifyStoreAccessFn } from './pathaoRoutes.ts';

const CHECKOUT_NOTIFY_RATE_WINDOW_MS = 60_000;
const CHECKOUT_NOTIFY_MAX_PER_IP = 15;
const checkoutRateMap = new Map<string, { windowStart: number; count: number }>();
const recentCheckoutCodes = new Map<string, number>();

function checkCheckoutNotifyRateLimit(ip: string, dedupKey: string): boolean {
  const now = Date.now();
  if (recentCheckoutCodes.size > 500) {
    for (const [k, ts] of recentCheckoutCodes.entries()) {
      if (now - ts > 10 * 60_000) recentCheckoutCodes.delete(k);
    }
  }
  const existingCodeTs = recentCheckoutCodes.get(dedupKey);
  if (existingCodeTs && now - existingCodeTs < 10 * 60_000) {
    return false;
  }

  const entry = checkoutRateMap.get(ip) ?? { windowStart: now, count: 0 };
  if (now - entry.windowStart >= CHECKOUT_NOTIFY_RATE_WINDOW_MS) {
    entry.windowStart = now;
    entry.count = 0;
  }
  if (entry.count >= CHECKOUT_NOTIFY_MAX_PER_IP) {
    checkoutRateMap.set(ip, entry);
    return false;
  }
  entry.count += 1;
  checkoutRateMap.set(ip, entry);
  recentCheckoutCodes.set(dedupKey, now);
  return true;
}

export function registerPushRoutes(
  app: Express,
  deps: { verifyStoreAccess: VerifyStoreAccessFn }
): void {
  const { verifyStoreAccess } = deps;

  app.get('/api/push/vapid-key', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const vapid = resolveVapidState();
    res.json({
      ok: true,
      publicKey: vapid.publicKey,
      persistent: vapid.persistent,
      subscribed: hasUidPushSubscription(access.storeId, access.uid),
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId),
    });
  });

  app.post('/api/push/subscribe', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      subscription?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const normalized = normalizePushSubscriptionInput(body?.subscription);
    if (!normalized) {
      res.status(400).json({ ok: false, error: 'Invalid Web Push subscription payload.' });
      return;
    }

    registerStorePushSubscription({
      storeId: access.storeId,
      uid: access.uid,
      userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : '',
      subscription: normalized,
    });

    res.json({
      ok: true,
      subscribed: true,
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId),
    });
  });

  app.post('/api/push/unsubscribe', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      endpoint?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : undefined;
    const removed = unregisterStorePushSubscription({
      storeId: access.storeId,
      uid: access.uid,
      endpoint,
    });

    res.json({
      ok: true,
      removed,
      subscribed: hasUidPushSubscription(access.storeId, access.uid),
      storeSubscriberCount: getStorePushSubscriberCount(access.storeId),
    });
  });

  app.post('/api/push/test', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const result = await sendStorePushNotification(
      access.storeId,
      {
        title: 'SocialDesk AI · Alerts Ready',
        body: 'You will receive instant alerts here when new DMs, comments, or checkout orders arrive.',
        url: '/?tab=inbox',
        tag: 'socialdesk-test-alert',
      },
      { onlyUid: access.uid }
    );

    res.json({ ok: true, ...result });
  });

  // Public storefront checkout ping (non-blocking, bounded & deduped per submission code)
  app.post('/api/push/notify-checkout', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      customerName?: unknown;
      productName?: unknown;
      submissionCode?: unknown;
      paymentMethod?: unknown;
      qty?: unknown;
    };

    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const submissionCode =
      typeof body?.submissionCode === 'string' ? body.submissionCode.trim() : '';

    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) {
      res.status(400).json({ ok: false, error: 'Invalid storeId.' });
      return;
    }
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(submissionCode)) {
      res.status(400).json({ ok: false, error: 'Invalid submissionCode.' });
      return;
    }

    const clientIp = req.ip || 'unknown';
    if (!checkCheckoutNotifyRateLimit(clientIp, `${storeId}:${submissionCode}`)) {
      res.json({ ok: true, skipped: true });
      return;
    }

    const customerName =
      typeof body?.customerName === 'string' ? body.customerName.trim().slice(0, 48) : 'Customer';
    const productName =
      typeof body?.productName === 'string' ? body.productName.trim().slice(0, 64) : 'Product';
    const paymentMethod =
      typeof body?.paymentMethod === 'string' ? body.paymentMethod.trim().slice(0, 24) : 'cod';
    const qty = Math.max(1, Math.min(999, Math.round(Number(body?.qty) || 1)));

    const payload = buildNewOrderPushPayload({
      customerName,
      productName,
      submissionCode,
      paymentMethod,
      qty,
    });

    const result = await sendStorePushNotification(storeId, payload);
    res.json({ ok: true, ...result });
  });
}
