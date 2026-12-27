import type { Express, Request, Response } from 'express';
import {
  isValidDraftId,
  listAbandonedDrafts,
  normalizeDraftPhoneDigits,
  removeAbandonedDraft,
  upsertAbandonedDraft,
} from '../abandonedCheckouts.ts';
import type { VerifyStoreAccessFn } from './pathaoRoutes.ts';

const DRAFT_RATE_WINDOW_MS = 60_000;
const DRAFT_MAX_PER_IP = 25;
const draftRateMap = new Map<string, { windowStart: number; count: number }>();

function allowDraftWrite(ip: string): boolean {
  const now = Date.now();
  const entry = draftRateMap.get(ip) ?? { windowStart: now, count: 0 };
  if (now - entry.windowStart >= DRAFT_RATE_WINDOW_MS) {
    entry.windowStart = now;
    entry.count = 0;
  }
  if (entry.count >= DRAFT_MAX_PER_IP) {
    draftRateMap.set(ip, entry);
    return false;
  }
  entry.count += 1;
  draftRateMap.set(ip, entry);
  return true;
}

const VALID_ID = /^[a-zA-Z0-9_-]{1,128}$/;
const VALID_ZONES = new Set(['inside_valley', 'outside_valley', 'pickup']);
const VALID_CHANNELS = new Set(['facebook', 'instagram', 'whatsapp', 'web']);
const VALID_CURRENCIES = new Set(['USD', 'EUR', 'GBP', 'INR', 'NPR', 'PHP', 'SGD', 'AUD']);

export function registerCheckoutDraftRoutes(
  app: Express,
  deps: { verifyStoreAccess: VerifyStoreAccessFn }
): void {
  const { verifyStoreAccess } = deps;

  // Public beacon: records partial checkout progress once shopper types a valid phone number
  app.post('/api/checkout-drafts', (req: Request, res: Response) => {
    const clientIp = req.ip || 'unknown';
    if (!allowDraftWrite(clientIp)) {
      res.status(429).json({ ok: false, error: 'Too many updates. Please slow down.' });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
    const rawDraftId = typeof body?.draftId === 'string' ? body.draftId.trim() : '';
    const customerPhone =
      typeof body?.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 32) : '';

    if (!VALID_ID.test(storeId) || !VALID_ID.test(productId) || !isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: 'Invalid checkout draft identifiers.' });
      return;
    }
    if (normalizeDraftPhoneDigits(customerPhone).length < 7) {
      res.json({ ok: true, skipped: true });
      return;
    }

    const rawZone = typeof body?.deliveryZone === 'string' ? body.deliveryZone : 'inside_valley';
    const deliveryZone = VALID_ZONES.has(rawZone)
      ? (rawZone as 'inside_valley' | 'outside_valley' | 'pickup')
      : 'inside_valley';
    const rawChannel = typeof body?.channel === 'string' ? body.channel : 'web';
    const channel = VALID_CHANNELS.has(rawChannel)
      ? (rawChannel as 'facebook' | 'instagram' | 'whatsapp' | 'web')
      : 'web';
    const rawCurrency = typeof body?.currency === 'string' ? body.currency : 'NPR';
    const currency = VALID_CURRENCIES.has(rawCurrency) ? rawCurrency : 'NPR';

    upsertAbandonedDraft({
      draftId: rawDraftId,
      storeId,
      productId,
      productName: typeof body?.productName === 'string' ? body.productName : 'Product',
      selectedVariant:
        typeof body?.selectedVariant === 'string' ? body.selectedVariant : undefined,
      qty: Number(body?.qty) || 1,
      total: Number(body?.total) || 0,
      currency,
      deliveryZone,
      customerName: typeof body?.customerName === 'string' ? body.customerName : '',
      customerPhone,
      shippingAddress:
        typeof body?.shippingAddress === 'string' ? body.shippingAddress : '',
      channel,
    });

    res.json({ ok: true });
  });

  // Public completion ping: clears recovered draft as soon as buyer submits order
  app.post('/api/checkout-drafts/complete', (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const rawDraftId = typeof body?.draftId === 'string' ? body.draftId.trim() : '';
    if (!VALID_ID.test(storeId) || !isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: 'Invalid draft reference.' });
      return;
    }
    removeAbandonedDraft(storeId, rawDraftId);
    res.json({ ok: true });
  });

  // Authenticated staff read: list abandoned drafts for one-tap follow-up in OrdersView
  app.get('/api/checkout-drafts', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error, drafts: [] });
      return;
    }
    const drafts = listAbandonedDrafts(access.storeId);
    res.json({ ok: true, drafts });
  });

  // Authenticated staff dismiss
  app.post('/api/checkout-drafts/dismiss', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const rawDraftId = typeof body?.draftId === 'string' ? body.draftId.trim() : '';
    if (!isValidDraftId(rawDraftId)) {
      res.status(400).json({ ok: false, error: 'Invalid draftId.' });
      return;
    }
    removeAbandonedDraft(access.storeId, rawDraftId);
    res.json({ ok: true });
  });
}
