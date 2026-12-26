import type { Express, Request, Response } from 'express';
import QRCode from 'qrcode';
import { getLocalMediaFilePath, handleProductImageUpload } from '../mediaUpload.ts';
import type { VerifyStoreAccessFn } from './pathaoRoutes.ts';

export function registerMediaAndQrRoutes(
  app: Express,
  deps: {
    verifyStoreAccess: VerifyStoreAccessFn;
    getAppUrl: () => string;
  }
): void {
  const { verifyStoreAccess, getAppUrl } = deps;

  // Generate scannable QR code PNG for payment links and Meta chat image attachments
  const qrRateBuckets = new Map<string, { count: number; resetAt: number }>();
  app.get('/api/pay/qr.png', async (req: Request, res: Response) => {
    const ip = (req.ip || req.socket.remoteAddress || 'unknown').slice(0, 64);
    const now = Date.now();
    const bucket = qrRateBuckets.get(ip);
    if (!bucket || now > bucket.resetAt) {
      if (qrRateBuckets.size > 2000) qrRateBuckets.clear();
      qrRateBuckets.set(ip, { count: 1, resetAt: now + 60_000 });
    } else if (bucket.count >= 60) {
      res.status(429).send('Too many QR requests. Please retry shortly.');
      return;
    } else {
      bucket.count += 1;
    }
    const rawData = req.query.data;
    if (typeof rawData !== 'string' || !rawData.trim() || rawData.length > 600) {
      res.status(400).send('Invalid QR payload');
      return;
    }

    try {
      const pngBuffer = await QRCode.toBuffer(rawData.trim(), {
        type: 'png',
        width: 420,
        margin: 2,
        errorCorrectionLevel: 'M',
      }).catch(() =>
        QRCode.toBuffer(rawData.trim(), {
          type: 'png',
          width: 420,
          margin: 2,
          errorCorrectionLevel: 'L',
        })
      );
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(pngBuffer);
    } catch {
      res.status(500).send('Failed to generate QR image');
    }
  });

  // Persist uploaded product photo to Cloudinary free tier (when configured) or local server disk
  app.post('/api/media/upload', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; imageDataUrl?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }

    const rawDataUrl = typeof body?.imageDataUrl === 'string' ? body.imageDataUrl.trim() : '';
    const appBase = getAppUrl();
    const reqHost = (req.get('x-forwarded-host') || req.get('host') || '').split(',')[0].trim();
    const baseOrigin =
      appBase && appBase.startsWith('https://') && !appBase.includes('localhost')
        ? appBase
        : reqHost
          ? `https://${reqHost}`
          : appBase;

    const result = await handleProductImageUpload({
      storeId: access.storeId,
      imageDataUrl: rawDataUrl,
      baseOrigin,
    });
    if (!result.ok) {
      res.status(result.status).json({ ok: false, error: result.error });
      return;
    }
    res.json({
      ok: true,
      filename: result.filename,
      url: result.url,
      provider: result.provider,
    });
  });

  app.get('/api/media/:filename', (req: Request, res: Response) => {
    const rawName = typeof req.params.filename === 'string' ? req.params.filename.trim() : '';
    const file = getLocalMediaFilePath(rawName);
    if (!file) {
      res.status(404).send('Not found');
      return;
    }
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(file.path);
  });
}
