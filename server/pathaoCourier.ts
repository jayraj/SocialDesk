import crypto from 'crypto';
import { getServerSealingKey } from './metaOAuth.ts';

export type PathaoAuthMode = 'token' | 'oauth';

export interface ConnectedPathaoConfig {
  env: 'sandbox' | 'live';
  authMode?: PathaoAuthMode;
  clientId: string;
  clientSecret: string;
  username: string;
  password?: string;
  accessToken?: string;
  refreshToken?: string;
  pathaoStoreId?: string;
  cachedToken?: string;
  tokenExpiresAt?: number;
}

export interface PathaoBookingParams {
  storeId: string;
  orderId: string;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  deliveryZone?: string;
  amountToCollect: number;
  itemDescription?: string;
  itemQuantity?: number;
  specialInstruction?: string;
}

export interface PathaoBookingResult {
  success: boolean;
  consignmentId: string;
  trackingNumber: string;
  deliveryFee: number;
  orderStatus: string;
  trackingUrl: string;
  isSandbox: boolean;
  message: string;
  error?: string;
}

export interface PathaoTrackingEvent {
  status: string;
  time: string;
  description: string;
}

export interface PathaoTrackingInfo {
  consignmentId: string;
  orderNumber: string;
  courier: string;
  status: string;
  deliveryFee: number;
  trackingUrl: string;
  isSandbox: boolean;
  timeline: PathaoTrackingEvent[];
  error?: string;
}

const PATHAO_SANDBOX_BASE = 'https://courier-api-sandbox.pathao.com';
const PATHAO_LIVE_BASE = 'https://api-hermes.pathao.com';
const PATHAO_SANDBOX_TIMEOUT_MS = 35000;
const PATHAO_LIVE_TIMEOUT_MS = 15000;

function getPathaoTimeoutMs(envOrUrl: 'sandbox' | 'live' | string): number {
  if (envOrUrl === 'live') return PATHAO_LIVE_TIMEOUT_MS;
  if (envOrUrl === 'sandbox') return PATHAO_SANDBOX_TIMEOUT_MS;
  return envOrUrl.startsWith(PATHAO_SANDBOX_BASE)
    ? PATHAO_SANDBOX_TIMEOUT_MS
    : PATHAO_LIVE_TIMEOUT_MS;
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    /aborted due to timeout|timed? ?out/i.test(err.message)
  );
}

function formatPathaoError(
  err: unknown,
  env: 'sandbox' | 'live',
  fallback: string
): string {
  if (isTimeoutError(err)) {
    return env === 'sandbox'
      ? 'Pathao Sandbox API took too long to respond. Please try again in a moment, or switch to local demo mode.'
      : 'Pathao Live API timed out. Please try again in a moment.';
  }
  return err instanceof Error && err.message ? err.message : fallback;
}

export const PATHAO_SIMULATION_STAGES = [
  'Pickup Pending',
  'Rider Assigned',
  'Picked Up by Rider',
  'In Transit - Central Sorting Hub',
  'Out for Delivery',
  'Delivered',
] as const;

interface SimulatedOrderRecord {
  storeId: string;
  consignmentId: string;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  amountToCollect: number;
  deliveryFee: number;
  createdAt: number;
  stageIndex: number;
  status: string;
  riderName: string;
  riderPhone: string;
  stageTimestamps: Record<number, number>;
}

const globalStore = globalThis as typeof globalThis & {
  __pathaoConfigsByStore?: Map<string, ConnectedPathaoConfig>;
  __pathaoSimulatedOrders?: Map<string, SimulatedOrderRecord>;
};

const pathaoConfigsByStore = (globalStore.__pathaoConfigsByStore ??= new Map());
const pathaoSimulatedOrders = (globalStore.__pathaoSimulatedOrders ??= new Map());

function getSealingKey(): Buffer | null {
  return getServerSealingKey();
}

function normalizePathaoToken(raw: string | undefined): string {
  if (!raw) return '';
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  cleaned = cleaned.replace(/^bearer\s+/i, '').trim();
  return cleaned.slice(0, 4000);
}

function hasPathaoDirectToken(cfg: ConnectedPathaoConfig | null | undefined): boolean {
  return Boolean(normalizePathaoToken(cfg?.accessToken) || normalizePathaoToken(cfg?.refreshToken));
}

function hasPathaoOAuthCreds(cfg: ConnectedPathaoConfig | null | undefined): boolean {
  return Boolean(
    cfg?.clientId &&
      cfg.clientId !== 'sandbox-merchant-client' &&
      cfg?.clientSecret &&
      cfg.clientSecret !== 'sandbox-client-secret' &&
      cfg?.password
  );
}

function hasPathaoRefreshCreds(cfg: ConnectedPathaoConfig | null | undefined): boolean {
  return Boolean(
    normalizePathaoToken(cfg?.refreshToken) &&
      !normalizePathaoToken(cfg?.refreshToken).startsWith('sandbox-') &&
      cfg?.clientId &&
      cfg.clientId !== 'sandbox-merchant-client' &&
      cfg?.clientSecret &&
      cfg.clientSecret !== 'sandbox-client-secret'
  );
}

function shouldUseRealPathaoApi(cfg: ConnectedPathaoConfig | null | undefined): boolean {
  if (!cfg) return false;
  if (cfg.env === 'live') return true;
  const at = normalizePathaoToken(cfg.accessToken);
  const rt = normalizePathaoToken(cfg.refreshToken);
  if (at && !at.startsWith('sandbox-')) return true;
  if (rt && !rt.startsWith('sandbox-')) return true;
  return hasPathaoOAuthCreds(cfg);
}

export function sealConnectedPathao(cfg: ConnectedPathaoConfig): string {
  const hasOAuth = Boolean(cfg?.clientId && cfg?.clientSecret);
  const hasToken = hasPathaoDirectToken(cfg);
  if (!hasOAuth && !hasToken) return '';
  const key = getSealingKey();
  if (!key) return '';
  const authMode: PathaoAuthMode = cfg.authMode === 'token' || (!hasOAuth && hasToken) ? 'token' : 'oauth';
  const payload = JSON.stringify({
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    authMode,
    clientId: (cfg.clientId || '').trim().slice(0, 80),
    clientSecret: (cfg.clientSecret || '').trim(),
    username: (cfg.username || '').trim().slice(0, 160),
    password: (cfg.password || '').trim(),
    accessToken: normalizePathaoToken(cfg.accessToken),
    refreshToken: normalizePathaoToken(cfg.refreshToken),
    pathaoStoreId: (cfg.pathaoStoreId || '').trim().slice(0, 80),
  });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `pth:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function unsealConnectedPathao(sealed: string): ConnectedPathaoConfig | null {
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('pth:v1:')) {
    return null;
  }
  const key = getSealingKey();
  if (!key) return null;
  const parts = sealed.split(':');
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const ciphertext = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<ConnectedPathaoConfig>;
    const accessToken = String(parsed?.accessToken || '').trim().slice(0, 4000);
    const refreshToken = String(parsed?.refreshToken || '').trim().slice(0, 4000);
    const clientId = String(parsed?.clientId || '').trim().slice(0, 80);
    const clientSecret = String(parsed?.clientSecret || '').trim();
    const hasOAuth = Boolean(clientId && clientSecret);
    const hasToken = Boolean(accessToken || refreshToken);
    if (!hasOAuth && !hasToken) return null;
    const authMode: PathaoAuthMode =
      parsed.authMode === 'token' || (!hasOAuth && hasToken) ? 'token' : 'oauth';
    return {
      env: parsed.env === 'live' ? 'live' : 'sandbox',
      authMode,
      clientId,
      clientSecret,
      username: String(parsed.username || '').trim().slice(0, 160),
      password: String(parsed.password || '').trim(),
      accessToken: accessToken || undefined,
      refreshToken: refreshToken || undefined,
      pathaoStoreId: String(parsed.pathaoStoreId || '').trim().slice(0, 80),
      cachedToken: accessToken || undefined,
    };
  } catch {
    return null;
  }
}

export function bindStorePathao(storeId: string, cfg: ConnectedPathaoConfig): void {
  const accessToken = normalizePathaoToken(cfg.accessToken);
  const refreshToken = normalizePathaoToken(cfg.refreshToken);
  const cachedToken = normalizePathaoToken(cfg.cachedToken) || accessToken;
  const clientId = (cfg.clientId || '').trim().slice(0, 80);
  const clientSecret = (cfg.clientSecret || '').trim();
  const hasOAuth = Boolean(clientId && clientSecret);
  const authMode: PathaoAuthMode =
    cfg.authMode === 'token' || (!hasOAuth && (accessToken || refreshToken)) ? 'token' : 'oauth';
  pathaoConfigsByStore.set(storeId, {
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    authMode,
    clientId,
    clientSecret,
    username: (cfg.username || '').trim().slice(0, 160),
    password: (cfg.password || '').trim(),
    accessToken: accessToken || undefined,
    refreshToken: refreshToken || undefined,
    pathaoStoreId: (cfg.pathaoStoreId || '').trim().slice(0, 80),
    cachedToken: cachedToken || undefined,
    tokenExpiresAt: cfg.tokenExpiresAt,
  });
}

export function unbindStorePathao(storeId: string): void {
  pathaoConfigsByStore.delete(storeId);
}

export function getStorePathao(storeId: string | undefined): ConnectedPathaoConfig | null {
  if (!storeId) return null;
  return pathaoConfigsByStore.get(storeId) ?? null;
}

export async function getPathaoAccessToken(
  storeId: string,
  options?: { forceRefresh?: boolean }
): Promise<{ token: string | null; refreshed?: boolean; error?: string }> {
  const config = getStorePathao(storeId);
  if (!config) {
    return { token: null, error: 'Pathao credentials are not configured.' };
  }

  const forceRefresh = Boolean(options?.forceRefresh);
  const isExpired = Boolean(config.tokenExpiresAt && config.tokenExpiresAt <= Date.now() + 60000);

  // 1. Return valid cached/provided access token unless a forced refresh or expiry occurred
  if (!forceRefresh && !isExpired) {
    if (config.cachedToken) return { token: config.cachedToken };
    if (config.accessToken) return { token: config.accessToken };
  }

  const baseUrl = config.env === 'live' ? PATHAO_LIVE_BASE : PATHAO_SANDBOX_BASE;

  // 2. Pathao V2 Refresh Token grant (uses refresh_token + real client_id + client_secret)
  if (hasPathaoRefreshCreds(config)) {
    try {
      const res = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(getPathaoTimeoutMs(config.env)),
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          refresh_token: config.refreshToken,
          grant_type: 'refresh_token',
        }),
      });

      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as {
          access_token?: string;
          refresh_token?: string;
          expires_in?: number;
        };
        if (data.access_token) {
          config.cachedToken = data.access_token;
          config.accessToken = data.access_token;
          if (data.refresh_token) config.refreshToken = data.refresh_token;
          config.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
          return { token: data.access_token, refreshed: true };
        }
      } else if (!config.username || !config.password) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        return {
          token: null,
          error:
            errBody?.message ||
            `Pathao refresh token failed (${res.status}). Paste a fresh API Key and Refresh Token.`,
        };
      }
    } catch (err: unknown) {
      if (!config.username || !config.password) {
        return {
          token: null,
          error: formatPathaoError(err, config.env, 'Unable to reach Pathao token refresh API.'),
        };
      }
    }
  }

  // 3. OAuth password grant (legacy 4-field flow; saves returned refresh_token for future renewals)
  if (
    config.clientId &&
    config.clientId !== 'sandbox-merchant-client' &&
    config.clientSecret &&
    config.clientSecret !== 'sandbox-client-secret' &&
    config.username &&
    config.password
  ) {
    try {
      const res = await fetch(`${baseUrl}/aladdin/api/v1/issue-token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(getPathaoTimeoutMs(config.env)),
        body: JSON.stringify({
          client_id: config.clientId,
          client_secret: config.clientSecret,
          username: config.username,
          password: config.password,
          grant_type: 'password',
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { message?: string };
        return {
          token: null,
          error: errBody?.message || `Pathao token request failed (${res.status}).`,
        };
      }

      const data = (await res.json()) as {
        access_token?: string;
        refresh_token?: string;
        expires_in?: number;
      };
      if (data.access_token) {
        config.cachedToken = data.access_token;
        config.accessToken = data.access_token;
        if (data.refresh_token) config.refreshToken = data.refresh_token;
        config.tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;
        return { token: data.access_token, refreshed: true };
      }
      return { token: null, error: 'Pathao did not return an access token.' };
    } catch (err: unknown) {
      return {
        token: null,
        error: formatPathaoError(err, config.env, 'Unable to reach Pathao API.'),
      };
    }
  }

  // 4. Direct API Key / Access Token mode without Client ID & Secret
  if (forceRefresh) {
    return {
      token: null,
      error:
        'Your Pathao API Key was rejected or expired. Paste a fresh API Key, or add Client ID & Secret for automatic refresh.',
    };
  }
  if (config.accessToken) {
    return { token: config.accessToken };
  }
  return {
    token: null,
    error: 'Pathao API Key (or Client ID, Client Secret & Refresh Token) is required.',
  };
}

async function pathaoAuthorizedFetch(
  storeId: string,
  url: string,
  init: RequestInit = {}
): Promise<{ res: Response | null; error?: string }> {
  const firstToken = await getPathaoAccessToken(storeId);
  if (!firstToken.token) {
    return { res: null, error: firstToken.error || 'Could not authenticate with Pathao API.' };
  }

  const doRequest = (token: string) =>
    fetch(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(getPathaoTimeoutMs(url)),
      headers: {
        Accept: 'application/json',
        ...(init.headers as Record<string, string> | undefined),
        Authorization: `Bearer ${token}`,
      },
    });

  let res = await doRequest(firstToken.token);
  if (res.status === 401) {
    const refreshed = await getPathaoAccessToken(storeId, { forceRefresh: true });
    if (refreshed.token) {
      res = await doRequest(refreshed.token);
    } else if (refreshed.error) {
      return { res, error: refreshed.error };
    }
  }
  return { res };
}

export async function bookConsignmentWithPathao(
  params: PathaoBookingParams
): Promise<PathaoBookingResult> {
  const {
    storeId,
    orderNumber,
    recipientName,
    recipientPhone,
    recipientAddress,
    deliveryZone,
    amountToCollect,
    itemDescription,
    itemQuantity,
    specialInstruction,
  } = params;

  const config = getStorePathao(storeId);
  const isLive = config?.env === 'live';

  // When configured in Live mode, strictly call Pathao's real Merchant API and report real errors
  if (isLive && config) {
    try {
      const { res, error: authErr } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_LIVE_BASE}/aladdin/api/v1/orders`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            store_id: Number(config.pathaoStoreId) || 1,
            merchant_order_id: orderNumber,
            recipient_name: recipientName.trim().slice(0, 100),
            recipient_phone: recipientPhone.trim().slice(0, 32),
            recipient_address: recipientAddress.trim().slice(0, 220),
            recipient_city: 1,
            recipient_zone: deliveryZone === 'outside_valley' ? 2 : 1,
            delivery_type: 48,
            item_type: 2,
            special_instruction: (specialInstruction || 'Please call customer before delivery').slice(0, 200),
            item_quantity: Math.max(1, Math.round(Number(itemQuantity) || 1)),
            item_weight: 0.5,
            amount_to_collect: Math.max(0, Math.round(amountToCollect)),
            item_description: (itemDescription || 'Social Shop Order').slice(0, 200),
          }),
        }
      );

      if (!res) {
        return {
          success: false,
          consignmentId: '',
          trackingNumber: '',
          deliveryFee: 0,
          orderStatus: 'Error',
          trackingUrl: '',
          isSandbox: false,
          message: '',
          error: authErr || 'Could not authenticate with Pathao Live API. Check credentials.',
        };
      }

      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        data?: { consignment_id?: string; delivery_fee?: number };
      };

      if (!res.ok) {
        return {
          success: false,
          consignmentId: '',
          trackingNumber: '',
          deliveryFee: 0,
          orderStatus: 'Error',
          trackingUrl: '',
          isSandbox: false,
          message: '',
          error: body?.message || `Pathao API rejected booking (${res.status}).`,
        };
      }

      const consignmentId = body.data?.consignment_id || '';
      if (!consignmentId) {
        return {
          success: false,
          consignmentId: '',
          trackingNumber: '',
          deliveryFee: 0,
          orderStatus: 'Error',
          trackingUrl: '',
          isSandbox: false,
          message: '',
          error: 'Pathao Live API succeeded but did not return a consignment ID.',
        };
      }

      return {
        success: true,
        consignmentId,
        trackingNumber: consignmentId,
        deliveryFee: Number(body.data?.delivery_fee) || (deliveryZone === 'outside_valley' ? 150 : 100),
        orderStatus: 'Pickup Pending',
        trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
        isSandbox: false,
        message: 'Pathao consignment created successfully via Live Merchant API.',
      };
    } catch (err: unknown) {
      return {
        success: false,
        consignmentId: '',
        trackingNumber: '',
        deliveryFee: 0,
        orderStatus: 'Error',
        trackingUrl: '',
        isSandbox: false,
        message: '',
        error: formatPathaoError(err, 'live', 'Failed to connect to Pathao Live API.'),
      };
    }
  }

  // If Sandbox credentials were explicitly entered and not using default placeholder, attempt real Pathao Sandbox API first
  if (shouldUseRealPathaoApi(config) && config) {
    try {
      const { res } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_SANDBOX_BASE}/aladdin/api/v1/orders`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            store_id: Number(config.pathaoStoreId) || 1,
            merchant_order_id: orderNumber,
            recipient_name: recipientName.trim().slice(0, 100),
            recipient_phone: recipientPhone.trim().slice(0, 32),
            recipient_address: recipientAddress.trim().slice(0, 220),
            recipient_city: 1,
            recipient_zone: deliveryZone === 'outside_valley' ? 2 : 1,
            delivery_type: 48,
            item_type: 2,
            special_instruction: (specialInstruction || 'Please call customer before delivery').slice(0, 200),
            item_quantity: Math.max(1, Math.round(Number(itemQuantity) || 1)),
            item_weight: 0.5,
            amount_to_collect: Math.max(0, Math.round(amountToCollect)),
            item_description: (itemDescription || 'Social Shop Order').slice(0, 200),
          }),
        }
      );
      if (res?.ok) {
        const body = (await res.json()) as {
          data?: { consignment_id?: string; delivery_fee?: number };
        };
        if (body.data?.consignment_id) {
          const cid = body.data.consignment_id;
          return {
            success: true,
            consignmentId: cid,
            trackingNumber: cid,
            deliveryFee: Number(body.data.delivery_fee) || (deliveryZone === 'outside_valley' ? 150 : 100),
            orderStatus: 'Pickup Pending',
            trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(cid)}`,
            isSandbox: true,
            message: 'Consignment booked via Pathao Sandbox Merchant API.',
          };
        }
      }
    } catch {
      // Fall through to built-in local sandbox emulator
    }
  }

  // Built-in local Pathao Sandbox emulator (instant testing without merchant API keys)
  const randomSuffix = Math.floor(100000 + Math.random() * 900000);
  const consignmentId = `PTH-SBX-${randomSuffix}`;
  const deliveryFee = deliveryZone === 'outside_valley' ? 150 : 100;
  const now = Date.now();

  pathaoSimulatedOrders.set(consignmentId, {
    storeId,
    consignmentId,
    orderNumber,
    recipientName,
    recipientPhone,
    recipientAddress,
    amountToCollect,
    deliveryFee,
    createdAt: now,
    stageIndex: 0,
    status: PATHAO_SIMULATION_STAGES[0],
    riderName: 'Bikash Tamang',
    riderPhone: '+977-9818554210',
    stageTimestamps: { 0: now },
  });

  return {
    success: true,
    consignmentId,
    trackingNumber: consignmentId,
    deliveryFee,
    orderStatus: PATHAO_SIMULATION_STAGES[0],
    trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    message: 'Consignment booked in Pathao Sandbox Mode. Waybill generated.',
  };
}

function formatEventTime(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export async function getPathaoConsignmentTracking(
  storeId: string,
  consignmentId: string,
  orderNumber = ''
): Promise<PathaoTrackingInfo> {
  const config = getStorePathao(storeId);
  const isSimulated = consignmentId.startsWith('PTH-SBX-') || pathaoSimulatedOrders.has(consignmentId);

  if (config?.env === 'live' && !isSimulated) {
    try {
      const { res } = await pathaoAuthorizedFetch(
        storeId,
        `${PATHAO_LIVE_BASE}/aladdin/api/v1/orders/${encodeURIComponent(consignmentId)}/info`,
        { method: 'GET' }
      );
      if (res?.ok) {
        const body = (await res.json()) as {
          data?: {
            consignment_id?: string;
            merchant_order_id?: string;
            order_status?: string;
            delivery_fee?: number;
            updated_at?: string;
          };
        };
        const status = body.data?.order_status || 'In Transit';
        return {
          consignmentId: body.data?.consignment_id || consignmentId,
          orderNumber: body.data?.merchant_order_id || orderNumber,
          courier: 'Pathao Parcel',
          status,
          deliveryFee: Number(body.data?.delivery_fee) || 0,
          trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
          isSandbox: false,
          timeline: [
            {
              status,
              time: body.data?.updated_at
                ? formatEventTime(Date.parse(body.data.updated_at) || Date.now())
                : formatEventTime(Date.now()),
              description: `Live status fetched from Pathao Merchant API for ${consignmentId}.`,
            },
          ],
        };
      }
    } catch (err: unknown) {
      return {
        consignmentId,
        orderNumber,
        courier: 'Pathao Parcel',
        status: 'Unavailable',
        deliveryFee: 0,
        trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
        isSandbox: false,
        timeline: [],
        error: formatPathaoError(err, 'live', 'Unable to fetch live Pathao tracking info.'),
      };
    }
  }

  // Ensure a sandbox record exists even if server restarted for a previously-booked PTH-SBX consignment
  let record = pathaoSimulatedOrders.get(consignmentId);
  if (record && record.storeId && record.storeId !== storeId) {
    return {
      consignmentId,
      orderNumber,
      courier: 'Pathao Parcel',
      status: 'Unavailable',
      deliveryFee: 0,
      trackingUrl: '',
      isSandbox: true,
      timeline: [],
      error: 'You do not have permission to view this consignment.',
    };
  }
  if (!record) {
    const now = Date.now();
    record = {
      storeId,
      consignmentId,
      orderNumber,
      recipientName: 'Customer',
      recipientPhone: '',
      recipientAddress: 'Delivery Address',
      amountToCollect: 0,
      deliveryFee: 100,
      createdAt: now,
      stageIndex: 0,
      status: PATHAO_SIMULATION_STAGES[0],
      riderName: 'Bikash Tamang',
      riderPhone: '+977-9818554210',
      stageTimestamps: { 0: now },
    };
    pathaoSimulatedOrders.set(consignmentId, record);
  }

  const descriptions = [
    `Waybill ${consignmentId} generated by store merchant.`,
    `Pathao Rider ${record.riderName} (${record.riderPhone}) assigned for shop pickup.`,
    'Rider collected the parcel from seller pickup location.',
    'Parcel scanned at Pathao Kathmandu Central Sorting Hub.',
    `Rider out for delivery to ${record.recipientAddress}. COD to collect: ${record.amountToCollect > 0 ? record.amountToCollect : '0 (Prepaid)'}.`,
    'Parcel handed over to customer. Proof of delivery confirmed.',
  ];

  const timeline: PathaoTrackingEvent[] = [];
  for (let i = 0; i <= record.stageIndex && i < PATHAO_SIMULATION_STAGES.length; i++) {
    timeline.push({
      status: PATHAO_SIMULATION_STAGES[i],
      time: formatEventTime(record.stageTimestamps[i] || record.createdAt),
      description: descriptions[i],
    });
  }

  return {
    consignmentId,
    orderNumber: record.orderNumber || orderNumber,
    courier: 'Pathao Parcel',
    status: record.status,
    deliveryFee: record.deliveryFee,
    trackingUrl: `https://pathao.com/track?consignment=${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    timeline,
  };
}

export function progressPathaoSimulationStep(
  storeId: string,
  consignmentId: string,
  nextStatus?: string
): { ok: boolean; status: string; stageIndex: number; error?: string; httpStatus?: number } {
  let record = pathaoSimulatedOrders.get(consignmentId);
  if (record && record.storeId && record.storeId !== storeId) {
    return {
      ok: false,
      status: 'Forbidden',
      stageIndex: -1,
      error: 'You do not have permission to update this consignment.',
      httpStatus: 403,
    };
  }
  if (!record) {
    if (!consignmentId.startsWith('PTH-SBX-')) {
      return {
        ok: false,
        status: 'Not Found',
        stageIndex: -1,
        error: 'Sandbox consignment not found for this store.',
        httpStatus: 404,
      };
    }
    const now = Date.now();
    record = {
      storeId,
      consignmentId,
      orderNumber: '',
      recipientName: 'Customer',
      recipientPhone: '',
      recipientAddress: 'Delivery Address',
      amountToCollect: 0,
      deliveryFee: 100,
      createdAt: now,
      stageIndex: 0,
      status: PATHAO_SIMULATION_STAGES[0],
      riderName: 'Bikash Tamang',
      riderPhone: '+977-9818554210',
      stageTimestamps: { 0: now },
    };
    pathaoSimulatedOrders.set(consignmentId, record);
  }

  let targetIndex = record.stageIndex + 1;
  if (nextStatus) {
    const idx = PATHAO_SIMULATION_STAGES.indexOf(
      nextStatus as (typeof PATHAO_SIMULATION_STAGES)[number]
    );
    if (idx !== -1) targetIndex = idx;
  }
  if (targetIndex >= PATHAO_SIMULATION_STAGES.length) {
    targetIndex = PATHAO_SIMULATION_STAGES.length - 1;
  }

  const now = Date.now();
  for (let i = record.stageIndex + 1; i <= targetIndex; i++) {
    record.stageTimestamps[i] = now;
  }
  record.stageIndex = targetIndex;
  record.status = PATHAO_SIMULATION_STAGES[targetIndex];
  return { ok: true, status: record.status, stageIndex: record.stageIndex };
}

export interface PathaoPickupStore {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

export async function listPathaoPickupStores(storeId: string): Promise<{
  ok: boolean;
  isSandbox: boolean;
  stores: PathaoPickupStore[];
  message: string;
  error?: string;
}> {
  const config = getStorePathao(storeId);
  if (!config) {
    return {
      ok: false,
      isSandbox: true,
      stores: [],
      message: '',
      error: 'Connect Pathao credentials first, then test connection.',
    };
  }

  const useRealApi = shouldUseRealPathaoApi(config);

  if (useRealApi) {
    const baseUrl = config.env === 'live' ? PATHAO_LIVE_BASE : PATHAO_SANDBOX_BASE;
    try {
      const { res, error: authErr } = await pathaoAuthorizedFetch(
        storeId,
        `${baseUrl}/aladdin/api/v1/stores`,
        { method: 'GET' }
      );
      if (!res) {
        return {
          ok: false,
          isSandbox: config.env !== 'live',
          stores: [],
          message: '',
          error: authErr || 'Could not authenticate with Pathao API.',
        };
      }
      const body = (await res.json().catch(() => ({}))) as {
        message?: string;
        error?: string | { description?: string; source?: string };
        data?: {
          data?: Array<{
            store_id?: number | string;
            store_name?: string;
            store_address?: string;
            is_default_store?: boolean | number;
          }>;
        };
      };
      if (!res.ok) {
        const envName = config.env === 'live' ? 'Live' : 'Sandbox';
        const nestedErr =
          typeof body?.error === 'string'
            ? body.error
            : body?.error?.description || '';
        const upstreamMsg = [body?.message, nestedErr].filter(Boolean).join(' — ');
        if (res.status === 401) {
          const otherEnv = config.env === 'sandbox' ? 'Live' : 'Sandbox';
          const shortAuthErr =
            config.refreshToken && (!config.clientId || !config.clientSecret)
              ? 'Add Client ID & Secret to auto-refresh, or paste a fresh Access Token.'
              : authErr || `Use an active ${envName} Access Token (not ${otherEnv} or Client ID).`;
          return {
            ok: false,
            isSandbox: config.env !== 'live',
            stores: [],
            message: '',
            error: `Pathao ${envName} rejected token (401). ${shortAuthErr}${upstreamMsg ? ` [${upstreamMsg}]` : ''}`,
          };
        }
        return {
          ok: false,
          isSandbox: config.env !== 'live',
          stores: [],
          message: '',
          error: upstreamMsg || `Pathao rejected store lookup (${res.status}).`,
        };
      }
      const rawList = Array.isArray(body?.data?.data) ? body.data.data : [];
      const stores: PathaoPickupStore[] = rawList
        .filter((s) => s?.store_id !== undefined && s?.store_id !== null)
        .map((s) => ({
          id: String(s.store_id),
          name: String(s.store_name || `Store #${s.store_id}`).slice(0, 100),
          address: String(s.store_address || '').slice(0, 200),
          isDefault: Boolean(s.is_default_store),
        }));
      return {
        ok: true,
        isSandbox: config.env !== 'live',
        stores,
        message:
          stores.length > 0
            ? `Connection verified! Loaded ${stores.length} Pathao pickup store${stores.length === 1 ? '' : 's'}.`
            : 'Connection verified! No pickup stores found yet in your Pathao dashboard.',
      };
    } catch (err: unknown) {
      return {
        ok: false,
        isSandbox: config.env !== 'live',
        stores: [],
        message: '',
        error: formatPathaoError(err, config.env, 'Unable to reach Pathao API.'),
      };
    }
  }

  return {
    ok: true,
    isSandbox: true,
    stores: [
      { id: '1', name: 'Main Shop Pickup (Sandbox)', address: 'Kathmandu Valley Hub', isDefault: true },
      { id: '2', name: 'Branch Warehouse (Sandbox)', address: 'Lalitpur Dispatch Point', isDefault: false },
    ],
    message: 'Sandbox connection verified! Sample pickup stores loaded for testing.',
  };
}
