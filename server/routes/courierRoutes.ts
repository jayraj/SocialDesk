import type { Express, Request, Response } from 'express';
import {
  advanceCourierSimulation,
  bookCourierConsignment,
  connectCourierAccount,
  disconnectCourierAccount,
  getCourierStatus,
  getCourierTracking,
  hydrateCourierConnection,
  listCourierLocations,
} from '../courierAdapters.ts';
import { connectSelectedCouriers } from '../couriers/connectService.ts';
import { listCourierCapabilities } from '../couriers/registry.ts';
import { isCourierProviderId } from '../utils/courierSmartPaste.ts';
import type { CourierProviderId } from '../utils/courierSmartPaste.ts';
import type { VerifyStoreAccessFn } from './pathaoRoutes.ts';

export function registerCourierRoutes(
  app: Express,
  deps: { verifyStoreAccess: VerifyStoreAccessFn }
): void {
  const { verifyStoreAccess } = deps;

  app.get('/api/couriers/capabilities', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json({ ok: true, providers: listCourierCapabilities() });
  });

  app.post('/api/couriers/connect-batch', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      providers?: unknown;
      preferLiveIfAvailable?: unknown;
      shopName?: unknown;
      shopPhone?: unknown;
      shopAddress?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error, results: [] });
      return;
    }

    const rawList = Array.isArray(body?.providers) ? body.providers : [];
    const validProviders: CourierProviderId[] = [];
    for (const item of rawList) {
      if (isCourierProviderId(item) && !validProviders.includes(item)) {
        validProviders.push(item);
      }
    }

    if (validProviders.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Select at least one supported shipping provider to connect.',
        results: [],
      });
      return;
    }

    if (validProviders.length > 6) {
      res.status(400).json({
        ok: false,
        error: 'Too many shipping providers selected at once.',
        results: [],
      });
      return;
    }

    const result = await connectSelectedCouriers({
      storeId: access.storeId,
      providers: validProviders,
      preferLiveIfAvailable: body?.preferLiveIfAvailable !== false,
      shopProfile: {
        shopName: typeof body?.shopName === 'string' ? body.shopName.trim().slice(0, 80) : '',
        shopPhone: typeof body?.shopPhone === 'string' ? body.shopPhone.trim().slice(0, 32) : '',
        shopAddress:
          typeof body?.shopAddress === 'string' ? body.shopAddress.trim().slice(0, 220) : '',
      },
    });

    if (result.connectedCount === 0) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/couriers/:provider/status', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ error: 'Unsupported courier provider.' });
      return;
    }
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json(getCourierStatus(access.storeId, provider));
  });

  app.post('/api/couriers/:provider/connect', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: 'Unsupported courier provider.' });
      return;
    }
    const body = req.body as {
      storeId?: unknown;
      env?: unknown;
      authMode?: unknown;
      accessToken?: unknown;
      apiKey?: unknown;
      refreshToken?: unknown;
      clientId?: unknown;
      clientSecret?: unknown;
      username?: unknown;
      password?: unknown;
      pathaoStoreId?: unknown;
      apiToken?: unknown;
      locationId?: unknown;
      locationName?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await connectCourierAccount(access.storeId, provider, {
      env: body?.env === 'live' ? 'live' : 'sandbox',
      authMode: body?.authMode === 'token' || body?.authMode === 'oauth' ? body.authMode : undefined,
      accessToken: typeof body?.accessToken === 'string' ? body.accessToken : '',
      apiKey: typeof body?.apiKey === 'string' ? body.apiKey : '',
      refreshToken: typeof body?.refreshToken === 'string' ? body.refreshToken : '',
      clientId: typeof body?.clientId === 'string' ? body.clientId : '',
      clientSecret: typeof body?.clientSecret === 'string' ? body.clientSecret : '',
      username: typeof body?.username === 'string' ? body.username : '',
      password: typeof body?.password === 'string' ? body.password : '',
      pathaoStoreId: typeof body?.pathaoStoreId === 'string' ? body.pathaoStoreId : '',
      apiToken: typeof body?.apiToken === 'string' ? body.apiToken : '',
      locationId: typeof body?.locationId === 'string' ? body.locationId : '',
      locationName: typeof body?.locationName === 'string' ? body.locationName : '',
    });

    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/couriers/:provider/hydrate', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: 'Unsupported courier provider.' });
      return;
    }
    const body = req.body as { storeId?: unknown; sealedToken?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealed = typeof body?.sealedToken === 'string' ? body.sealedToken : '';
    if (!sealed) {
      res.status(400).json({ ok: false, error: 'Missing sealed credentials.' });
      return;
    }
    const summary = hydrateCourierConnection(access.storeId, provider, sealed);
    if (!summary) {
      res.status(400).json({
        ok: false,
        error: 'Could not restore saved courier credentials. Please reconnect.',
        keyMismatch: true,
      });
      return;
    }
    res.json({ ok: true, ...summary });
  });

  app.get('/api/couriers/:provider/locations', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: 'Unsupported courier provider.' });
      return;
    }
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const result = await listCourierLocations(access.storeId, provider);
    if (!result.ok) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  app.post('/api/couriers/:provider/book', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ success: false, error: 'Unsupported courier provider.' });
      return;
    }
    const body = req.body as {
      storeId?: unknown;
      orderId?: unknown;
      orderNumber?: unknown;
      recipientName?: unknown;
      recipientPhone?: unknown;
      recipientAddress?: unknown;
      deliveryZone?: unknown;
      destinationBranch?: unknown;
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

    const rawAmount =
      body?.amountToCollect === undefined ||
      body?.amountToCollect === null ||
      body?.amountToCollect === ''
        ? 0
        : Number(body.amountToCollect);
    if (!Number.isFinite(rawAmount) || rawAmount < 0 || rawAmount > 10000000) {
      res.status(400).json({
        success: false,
        error: 'COD amount must be a valid non-negative number.',
      });
      return;
    }

    const rawZone =
      typeof body?.deliveryZone === 'string' ? body.deliveryZone.trim() : 'inside_valley';
    const deliveryZone =
      rawZone === 'outside_valley' || rawZone === 'pickup' ? rawZone : 'inside_valley';
    const rawQty = Number(body?.itemQuantity);
    const itemQuantity = Number.isFinite(rawQty)
      ? Math.min(1000, Math.max(1, Math.round(rawQty)))
      : 1;

    const result = await bookCourierConsignment(provider, {
      storeId: access.storeId,
      orderId: typeof body?.orderId === 'string' ? body.orderId.trim().slice(0, 128) : '',
      orderNumber:
        typeof body?.orderNumber === 'string' ? body.orderNumber.trim().slice(0, 40) : 'ORD-1001',
      recipientName:
        typeof body?.recipientName === 'string' ? body.recipientName.trim().slice(0, 100) : 'Customer',
      recipientPhone:
        typeof body?.recipientPhone === 'string' ? body.recipientPhone.trim().slice(0, 32) : '',
      recipientAddress:
        typeof body?.recipientAddress === 'string'
          ? body.recipientAddress.trim().slice(0, 220)
          : 'Kathmandu',
      deliveryZone,
      destinationBranch:
        typeof body?.destinationBranch === 'string'
          ? body.destinationBranch.trim().slice(0, 80)
          : '',
      amountToCollect: Math.round(rawAmount * 100) / 100,
      itemQuantity,
      itemDescription:
        typeof body?.itemDescription === 'string'
          ? body.itemDescription.trim().slice(0, 200)
          : 'Social Store Parcel',
      specialInstruction:
        typeof body?.specialInstruction === 'string'
          ? body.specialInstruction.trim().slice(0, 200)
          : '',
    });

    if (!result.success) {
      res.status(502).json(result);
      return;
    }
    res.json(result);
  });

  app.get('/api/couriers/:provider/track', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ error: 'Unsupported courier provider.' });
      return;
    }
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
      res.status(400).json({ error: 'Missing consignmentId.' });
      return;
    }
    const info = await getCourierTracking(access.storeId, provider, consignmentId, orderNumber);
    if (info.isSandbox && info.status === 'Unavailable' && info.error) {
      res.status(403).json(info);
      return;
    }
    res.json(info);
  });

  app.post('/api/couriers/:provider/simulate-step', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: 'Unsupported courier provider.' });
      return;
    }
    const body = req.body as { storeId?: unknown; consignmentId?: unknown; nextStatus?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const consignmentId =
      typeof body?.consignmentId === 'string' ? body.consignmentId.trim().slice(0, 120) : '';
    const nextStatus =
      typeof body?.nextStatus === 'string' ? body.nextStatus.trim().slice(0, 80) : undefined;
    if (!consignmentId) {
      res.status(400).json({ ok: false, error: 'Missing consignmentId.' });
      return;
    }
    const progressed = advanceCourierSimulation(access.storeId, provider, consignmentId, nextStatus);
    if (!progressed.ok) {
      res.status(progressed.httpStatus ?? 403).json({
        ok: false,
        error: progressed.error || 'Could not update consignment.',
      });
      return;
    }
    const info = await getCourierTracking(access.storeId, provider, consignmentId);
    res.json({ ok: true, tracking: info });
  });

  app.post('/api/couriers/:provider/disconnect', async (req: Request, res: Response) => {
    const provider = req.params.provider;
    if (!isCourierProviderId(provider)) {
      res.status(404).json({ ok: false, error: 'Unsupported courier provider.' });
      return;
    }
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    disconnectCourierAccount(access.storeId, provider);
    res.json({ ok: true });
  });
}
