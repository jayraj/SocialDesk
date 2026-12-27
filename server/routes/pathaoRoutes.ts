import type { Express, Request, Response } from 'express';
import {
  bindStorePathao,
  bookConsignmentWithPathao,
  getPathaoConsignmentTracking,
  getStorePathao,
  listPathaoPickupStores,
  progressPathaoSimulationStep,
  sealConnectedPathao,
  unbindStorePathao,
  unsealConnectedPathao,
} from '../pathaoCourier.ts';
import type { ConnectedPathaoConfig } from '../pathaoCourier.ts';

export type VerifyStoreAccessFn = (
  req: Request,
  rawStoreId: unknown,
  requireOwner?: boolean
) => Promise<
  | { ok: true; uid: string; storeId: string; role: 'owner' | 'sales_rep'; email?: string }
  | { ok: false; status: number; error: string }
>;

export function registerPathaoRoutes(
  app: Express,
  deps: { verifyStoreAccess: VerifyStoreAccessFn }
): void {
  const { verifyStoreAccess } = deps;

  app.get('/api/pathao/status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStorePathao(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? 'sandbox',
      authMode: cfg?.authMode ?? 'oauth',
      hasRefreshToken: Boolean(cfg?.refreshToken),
      clientId: cfg?.clientId ?? '',
      username: cfg?.username ?? '',
      pathaoStoreId: cfg?.pathaoStoreId ?? '',
    });
  });

  app.post('/api/pathao/connect', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      env?: unknown;
      authMode?: unknown;
      apiKey?: unknown;
      accessToken?: unknown;
      refreshToken?: unknown;
      clientId?: unknown;
      clientSecret?: unknown;
      username?: unknown;
      password?: unknown;
      pathaoStoreId?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const env: 'sandbox' | 'live' = body?.env === 'live' ? 'live' : 'sandbox';
    const existing = getStorePathao(storeId);
    const rawAccess =
      typeof body?.accessToken === 'string' && body.accessToken.trim()
        ? body.accessToken.trim().slice(0, 4000)
        : typeof body?.apiKey === 'string' && body.apiKey.trim()
          ? body.apiKey.trim().slice(0, 4000)
          : '';
    const rawRefresh =
      typeof body?.refreshToken === 'string' && body.refreshToken.trim()
        ? body.refreshToken.trim().slice(0, 4000)
        : '';
    const clientId = typeof body?.clientId === 'string' ? body.clientId.trim().slice(0, 80) : '';
    const clientSecret =
      typeof body?.clientSecret === 'string' && body.clientSecret.trim()
        ? body.clientSecret.trim()
        : existing?.clientSecret || '';
    const username = typeof body?.username === 'string' ? body.username.trim().slice(0, 160) : '';
    const password =
      typeof body?.password === 'string' && body.password.trim()
        ? body.password.trim()
        : existing?.password || '';
    const pathaoStoreId =
      typeof body?.pathaoStoreId === 'string' ? body.pathaoStoreId.trim().slice(0, 80) : '';

    const wantsTokenMode =
      body?.authMode === 'token' || Boolean(rawAccess || rawRefresh);
    const accessToken = rawAccess || (wantsTokenMode ? existing?.accessToken || '' : '');
    const refreshToken = rawRefresh || (wantsTokenMode ? existing?.refreshToken || '' : '');

    if (env === 'live') {
      if (wantsTokenMode) {
        if (!accessToken && !(refreshToken && clientId && clientSecret)) {
          res.status(400).json({
            ok: false,
            error:
              'Pathao API Key (or Refresh Token with Client ID & Secret) is required for Live mode.',
          });
          return;
        }
      } else if (!clientId || !clientSecret || !username || !password) {
        res.status(400).json({
          ok: false,
          error:
            'API Key & Refresh Token (or Client ID, Client Secret, Account Email & Password) are required for Pathao Live mode.',
        });
        return;
      }
    }

    const cfg: ConnectedPathaoConfig = wantsTokenMode
      ? {
          env,
          authMode: 'token',
          clientId,
          clientSecret,
          username,
          password,
          accessToken: accessToken || (env === 'sandbox' ? 'sandbox-pathao-token' : undefined),
          refreshToken: refreshToken || undefined,
          pathaoStoreId: pathaoStoreId || '1',
          cachedToken: accessToken || undefined,
        }
      : {
          env,
          authMode: 'oauth',
          clientId: clientId || 'sandbox-merchant-client',
          clientSecret: clientSecret || 'sandbox-client-secret',
          username: username || 'merchant@socialdesk.store',
          password,
          pathaoStoreId: pathaoStoreId || '1',
        };

    bindStorePathao(storeId, cfg);
    const sealedToken = sealConnectedPathao(cfg);

    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      authMode: cfg.authMode,
      hasRefreshToken: Boolean(cfg.refreshToken),
      clientId: cfg.clientId,
      username: cfg.username,
      pathaoStoreId: cfg.pathaoStoreId,
      sealedToken,
    });
  });

  app.post('/api/pathao/hydrate', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; sealedToken?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const sealed = typeof body?.sealedToken === 'string' ? body.sealedToken : '';
    if (!sealed) {
      res.status(400).json({ error: 'Missing sealedToken' });
      return;
    }
    const unsealed = unsealConnectedPathao(sealed);
    if (!unsealed) {
      res.status(400).json({
        error: 'Could not decrypt Pathao sealed credentials.',
        keyMismatch: true,
      });
      return;
    }
    bindStorePathao(storeId, unsealed);
    res.json({
      ok: true,
      env: unsealed.env,
      clientId: unsealed.clientId,
      username: unsealed.username,
      pathaoStoreId: unsealed.pathaoStoreId,
    });
  });

  app.post('/api/pathao/disconnect', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStorePathao(access.storeId);
    res.json({ ok: true });
  });

  app.get('/api/pathao/stores', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await listPathaoPickupStores(access.storeId);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/pathao/book-consignment', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      orderId?: unknown;
      orderNumber?: unknown;
      recipientName?: unknown;
      recipientPhone?: unknown;
      recipientAddress?: unknown;
      deliveryZone?: unknown;
      amountToCollect?: unknown;
      itemQuantity?: unknown;
      itemDescription?: unknown;
      specialInstruction?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ success: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const orderId = typeof body?.orderId === 'string' ? body.orderId.trim().slice(0, 128) : '';
    const orderNumber =
      typeof body?.orderNumber === 'string' ? body.orderNumber.trim().slice(0, 40) : 'ORD-1001';
    const recipientName =
      typeof body?.recipientName === 'string' ? body.recipientName.trim().slice(0, 100) : 'Customer';
    const recipientPhone =
      typeof body?.recipientPhone === 'string' ? body.recipientPhone.trim().slice(0, 32) : '';
    const recipientAddress =
      typeof body?.recipientAddress === 'string'
        ? body.recipientAddress.trim().slice(0, 220)
        : 'Kathmandu';
    const rawZone =
      typeof body?.deliveryZone === 'string' ? body.deliveryZone.trim() : 'inside_valley';
    const deliveryZone =
      rawZone === 'outside_valley' || rawZone === 'pickup' ? rawZone : 'inside_valley';
    const rawAmount =
      body?.amountToCollect === undefined ||
      body?.amountToCollect === null ||
      body?.amountToCollect === ''
        ? 0
        : Number(body.amountToCollect);
    if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 10000000) {
      res.status(400).json({
        success: false,
        error: 'amountToCollect must be a valid non-negative number.',
      });
      return;
    }
    const amountToCollect = Math.round(rawAmount * 100) / 100;
    const rawQty = Number(body?.itemQuantity);
    const itemQuantity = Number.isFinite(rawQty)
      ? Math.min(1000, Math.max(1, Math.round(rawQty)))
      : 1;
    const itemDescription =
      typeof body?.itemDescription === 'string'
        ? body.itemDescription.trim().slice(0, 200)
        : 'Social Store Parcel';
    const specialInstruction =
      typeof body?.specialInstruction === 'string'
        ? body.specialInstruction.trim().slice(0, 200)
        : '';

    const result = await bookConsignmentWithPathao({
      storeId,
      orderId,
      orderNumber,
      recipientName,
      recipientPhone,
      recipientAddress,
      deliveryZone,
      amountToCollect,
      itemQuantity,
      itemDescription,
      specialInstruction,
    });

    if (!result.success) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/pathao/track', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const consignmentId =
      typeof req.query.consignmentId === 'string' ? req.query.consignmentId.trim().slice(0, 120) : '';
    const orderNumber =
      typeof req.query.orderNumber === 'string' ? req.query.orderNumber.trim().slice(0, 40) : '';

    if (!consignmentId) {
      res.status(400).json({ error: 'Missing consignmentId query parameter.' });
      return;
    }

    const info = await getPathaoConsignmentTracking(access.storeId, consignmentId, orderNumber);
    if (info.isSandbox && info.status === 'Unavailable' && info.error) {
      res.status(403).json(info);
      return;
    }
    res.json(info);
  });

  app.post('/api/pathao/simulate-step', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; consignmentId?: unknown; nextStatus?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const consignmentId =
      typeof body?.consignmentId === 'string' ? body.consignmentId.trim().slice(0, 120) : '';
    const nextStatus =
      typeof body?.nextStatus === 'string' ? body.nextStatus.trim().slice(0, 80) : undefined;
    if (!consignmentId) {
      res.status(400).json({ error: 'Missing consignmentId.' });
      return;
    }
    const progressed = progressPathaoSimulationStep(access.storeId, consignmentId, nextStatus);
    if (!progressed.ok) {
      res.status(progressed.httpStatus ?? 403).json({
        ok: false,
        error: progressed.error || 'Could not update consignment.',
      });
      return;
    }
    const info = await getPathaoConsignmentTracking(access.storeId, consignmentId);
    res.json({ ok: progressed.ok, tracking: info });
  });
}
