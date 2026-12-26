import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface MediaUploadResult {
  ok: true;
  filename: string;
  url: string;
  provider: 'cloudinary' | 'local_disk';
}

export interface MediaUploadError {
  ok: false;
  status: number;
  error: string;
}

const DEFAULT_MEDIA_DIR = path.resolve(process.cwd(), 'data', 'product-images');

export function getLocalMediaDir(): string {
  return DEFAULT_MEDIA_DIR;
}

export function getLocalMediaFilePath(rawName: string): { path: string; mime: string } | null {
  const clean = rawName.trim();
  if (!/^[a-f0-9]{32}\.(jpg|png|webp|gif)$/.test(clean)) {
    return null;
  }
  const filePath = path.join(DEFAULT_MEDIA_DIR, clean);
  if (!fs.existsSync(filePath)) {
    return null;
  }
  const ext = clean.split('.').pop() || 'jpg';
  const mime =
    ext === 'png'
      ? 'image/png'
      : ext === 'webp'
        ? 'image/webp'
        : ext === 'gif'
          ? 'image/gif'
          : 'image/jpeg';
  return { path: filePath, mime };
}

export function isCloudinaryConfigured(): boolean {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const preset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  return Boolean(cloudName && (preset || (apiKey && apiSecret)));
}

async function uploadToCloudinary(
  dataUrl: string,
  storeId: string
): Promise<{ ok: true; url: string; publicId: string } | { ok: false; error: string }> {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const preset = (process.env.CLOUDINARY_UPLOAD_PRESET || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const folder = `socialdesk/${storeId.replace(/[^a-zA-Z0-9_-]/g, '') || 'store'}`;

  const form = new FormData();
  form.set('file', dataUrl);
  form.set('folder', folder);

  if (preset) {
    form.set('upload_preset', preset);
  } else if (apiKey && apiSecret) {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const sigBase = `folder=${folder}&timestamp=${timestamp}${apiSecret}`;
    const signature = crypto.createHash('sha1').update(sigBase).digest('hex');
    form.set('api_key', apiKey);
    form.set('timestamp', timestamp);
    form.set('signature', signature);
  } else {
    return { ok: false, error: 'Cloudinary credentials incomplete.' };
  }

  const endpoint = `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`;
  const resp = await fetch(endpoint, { method: 'POST', body: form });
  const data = (await resp.json()) as {
    secure_url?: string;
    public_id?: string;
    error?: { message?: string };
  };
  if (!resp.ok || !data.secure_url) {
    return {
      ok: false,
      error: data.error?.message || `Cloudinary upload failed (HTTP ${resp.status}).`,
    };
  }
  return {
    ok: true,
    url: data.secure_url,
    publicId: data.public_id || `cld-${Date.now()}`,
  };
}

export async function handleProductImageUpload(params: {
  storeId: string;
  imageDataUrl: string;
  baseOrigin: string;
}): Promise<MediaUploadResult | MediaUploadError> {
  const rawDataUrl = params.imageDataUrl.trim();
  const match = rawDataUrl.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/
  );
  if (!match) {
    return {
      ok: false,
      status: 400,
      error: 'Unsupported image format. Please upload PNG, JPG, WEBP, or GIF.',
    };
  }

  const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const ext =
    mime === 'image/png'
      ? 'png'
      : mime === 'image/webp'
        ? 'webp'
        : mime === 'image/gif'
          ? 'gif'
          : 'jpg';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > 5 * 1024 * 1024) {
    return {
      ok: false,
      status: 400,
      error: 'Image file must be under 5 MB.',
    };
  }

  const matchesMagic =
    (ext === 'png' &&
      buf.length >= 8 &&
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47 &&
      buf[4] === 0x0d &&
      buf[5] === 0x0a &&
      buf[6] === 0x1a &&
      buf[7] === 0x0a) ||
    (ext === 'jpg' && buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ||
    (ext === 'gif' &&
      buf.length >= 6 &&
      buf.subarray(0, 4).toString('ascii') === 'GIF8' &&
      (buf[4] === 0x37 || buf[4] === 0x39) &&
      buf[5] === 0x61) ||
    (ext === 'webp' &&
      buf.length >= 12 &&
      buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buf.subarray(8, 12).toString('ascii') === 'WEBP');

  if (!matchesMagic) {
    return {
      ok: false,
      status: 400,
      error: 'Image content does not match the declared file type.',
    };
  }

  // Prefer permanent Cloudinary free-tier CDN storage whenever configured
  if (isCloudinaryConfigured()) {
    try {
      const cld = await uploadToCloudinary(rawDataUrl, params.storeId);
      if (cld.ok) {
        return {
          ok: true,
          filename: cld.publicId,
          url: cld.url,
          provider: 'cloudinary',
        };
      }
      console.warn('[mediaUpload] Cloudinary upload failed, falling back to local disk:', cld.error);
    } catch (err) {
      console.warn('[mediaUpload] Cloudinary request error, falling back to local disk:', err);
    }
  }

  try {
    fs.mkdirSync(DEFAULT_MEDIA_DIR, { recursive: true });
    const filename = `${crypto.randomBytes(16).toString('hex')}.${ext}`;
    fs.writeFileSync(path.join(DEFAULT_MEDIA_DIR, filename), buf);
    return {
      ok: true,
      filename,
      url: `${params.baseOrigin}/api/media/${filename}`,
      provider: 'local_disk',
    };
  } catch {
    return {
      ok: false,
      status: 500,
      error: 'Failed to save uploaded product image.',
    };
  }
}
