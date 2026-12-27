import crypto from 'crypto';
import { getServerSealingKey } from './metaOAuth.ts';
import {
  bindStorePathao,
  bookConsignmentWithPathao,
  getPathaoAccessToken,
  getPathaoConsignmentTracking,
  getStorePathao,
  listPathaoPickupStores,
  progressPathaoSimulationStep,
  sealConnectedPathao,
  unbindStorePathao,
  unsealConnectedPathao,
} from './pathaoCourier.ts';
import type { ConnectedPathaoConfig } from './pathaoCourier.ts';
import { sanitizeCourierError } from './utils/courierSmartPaste.ts';
import type { CourierProviderId } from './utils/courierSmartPaste.ts';

export type CourierConnectionMode = 'byo_merchant' | 'platform_managed';
export type CourierEnv = 'sandbox' | 'live';

export interface CourierLocation {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

export interface CourierStatusSummary {
  provider: CourierProviderId;
  configured: boolean;
  env: CourierEnv;
  connectionMode: CourierConnectionMode;
  accountLabel: string;
  locationId: string;
  locationName: string;
  clientId?: string;
  username?: string;
  authMode?: 'token' | 'oauth';
  hasRefreshToken?: boolean;
}

export interface CourierConnectInput {
  env: CourierEnv;
  connectionMode?: CourierConnectionMode;
  // Pathao V2 token fields or guided OAuth fields
  authMode?: 'token' | 'oauth';
  accessToken?: string;
  apiKey?: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  username?: string;
  password?: string;
  pathaoStoreId?: string;
  // NCM / Upaya 1-field token/key
  apiToken?: string;
  // Preferred branch/store after lookup
  locationId?: string;
  locationName?: string;
}

export interface CourierConnectResult {
  ok: boolean;
  provider: CourierProviderId;
  env: CourierEnv;
  connectionMode: CourierConnectionMode;
  accountLabel: string;
  locationId: string;
  locationName: string;
  locations: CourierLocation[];
  sealedToken: string;
  message: string;
  clientId?: string;
  username?: string;
  error?: string;
}

export interface CourierBookParams {
  storeId: string;
  orderId: string;
  orderNumber: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  deliveryZone?: 'inside_valley' | 'outside_valley' | 'pickup';
  destinationBranch?: string;
  amountToCollect: number;
  itemQuantity?: number;
  itemDescription?: string;
  specialInstruction?: string;
}

export interface CourierBookResult {
  success: boolean;
  provider: CourierProviderId;
  consignmentId: string;
  trackingNumber: string;
  deliveryFee: number;
  orderStatus: string;
  trackingUrl: string;
  isSandbox: boolean;
  message: string;
  error?: string;
}

export interface CourierTrackingEvent {
  status: string;
  time: string;
  description: string;
}

export interface CourierTrackingInfo {
  consignmentId: string;
  orderNumber: string;
  courier: string;
  status: string;
  deliveryFee: number;
  trackingUrl: string;
  isSandbox: boolean;
  timeline: CourierTrackingEvent[];
  error?: string;
}

interface StoredTokenConfig {
  env: CourierEnv;
  connectionMode: CourierConnectionMode;
  apiToken: string;
  locationId: string;
  locationName: string;
  accountLabel: string;
}

interface SimulatedCourierOrder {
  storeId: string;
  provider: Exclude<CourierProviderId, 'pathao'>;
  consignmentId: string;
  orderNumber: string;
  recipientName: string;
  recipientAddress: string;
  amountToCollect: number;
  deliveryFee: number;
  createdAt: number;
  stageIndex: number;
  status: string;
  stageTimestamps: Record<number, number>;
}

// Hardcoded official HTTPS courier API hosts (never derived from user input)
const NCM_LIVE_BASE = 'https://portal.nepalcanmove.com';
const NCM_SANDBOX_BASE = 'https://demo.nepalcanmove.com';
const UPAYA_LIVE_BASE = 'https://delivery.upaya.com.np';
const COURIER_FETCH_TIMEOUT_MS = 10000;

const NCM_SIM_STAGES = [
  'Order Created',
  'Pickup Scheduled',
  'Received at Origin Branch',
  'In Transit to Destination Branch',
  'Out for Delivery',
  'Delivered',
] as const;

const UPAYA_SIM_STAGES = [
  'Booking Created',
  'Driver Assigned',
  'Picked Up',
  'In Transit',
  'Arriving Shortly',
  'Delivered',
] as const;

const SEAL_PREFIXES: Record<Exclude<CourierProviderId, 'pathao'>, string> = {
  ncm: 'ncm:v1:',
  upaya: 'upy:v1:',
};

const globalCourierStore = globalThis as typeof globalThis & {
  __ncmConfigsByStore?: Map<string, StoredTokenConfig>;
  __upayaConfigsByStore?: Map<string, StoredTokenConfig>;
  __otherCourierSimOrders?: Map<string, SimulatedCourierOrder>;
};

const ncmConfigsByStore = (globalCourierStore.__ncmConfigsByStore ??= new Map());
const upayaConfigsByStore = (globalCourierStore.__upayaConfigsByStore ??= new Map());
const simOrders = (globalCourierStore.__otherCourierSimOrders ??= new Map());

function getTokenMap(provider: Exclude<CourierProviderId, 'pathao'>): Map<string, StoredTokenConfig> {
  return provider === 'ncm' ? ncmConfigsByStore : upayaConfigsByStore;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function maskLabel(prefix: string, env: CourierEnv, token: string): string {
  if (env === 'sandbox' && (!token || token.startsWith('sandbox-'))) {
    return `${prefix} Sandbox`;
  }
  const suffix = token.length >= 4 ? `••••${token.slice(-4)}` : 'Connected';
  return `${prefix} (${suffix})`;
}

export function sealCourierTokenConfig(
  provider: Exclude<CourierProviderId, 'pathao'>,
  cfg: StoredTokenConfig
): string {
  if (!cfg?.apiToken) return '';
  const key = getServerSealingKey();
  if (!key) return '';
  const payload = JSON.stringify({
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    connectionMode: cfg.connectionMode === 'platform_managed' ? 'platform_managed' : 'byo_merchant',
    apiToken: cfg.apiToken.trim().slice(0, 1000),
    locationId: (cfg.locationId || '').trim().slice(0, 80),
    locationName: (cfg.locationName || '').trim().slice(0, 120),
    accountLabel: (cfg.accountLabel || '').trim().slice(0, 120),
  });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${SEAL_PREFIXES[provider]}${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function unsealCourierTokenConfig(
  provider: Exclude<CourierProviderId, 'pathao'>,
  sealed: string
): StoredTokenConfig | null {
  const prefix = SEAL_PREFIXES[provider];
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith(prefix)) {
    return null;
  }
  const key = getServerSealingKey();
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
    const parsed = JSON.parse(plaintext) as Partial<StoredTokenConfig>;
    if (!parsed?.apiToken) return null;
    return {
      env: parsed.env === 'live' ? 'live' : 'sandbox',
      connectionMode: parsed.connectionMode === 'platform_managed' ? 'platform_managed' : 'byo_merchant',
      apiToken: String(parsed.apiToken).trim().slice(0, 1000),
      locationId: String(parsed.locationId || '').trim().slice(0, 80),
      locationName: String(parsed.locationName || '').trim().slice(0, 120),
      accountLabel: String(parsed.accountLabel || '').trim().slice(0, 120),
    };
  } catch {
    return null;
  }
}

export function getCourierStatus(storeId: string, provider: CourierProviderId): CourierStatusSummary {
  if (provider === 'pathao') {
    const cfg = getStorePathao(storeId);
    const label =
      cfg?.username ||
      (cfg?.authMode === 'token'
        ? cfg.env === 'live'
          ? 'Pathao API Key'
          : 'Pathao Sandbox'
        : cfg
          ? 'Pathao Sandbox'
          : '');
    return {
      provider: 'pathao',
      configured: Boolean(cfg),
      env: cfg?.env ?? 'sandbox',
      connectionMode: 'byo_merchant',
      accountLabel: label,
      locationId: cfg?.pathaoStoreId ?? '',
      locationName: cfg?.pathaoStoreId ? `Store #${cfg.pathaoStoreId}` : '',
      clientId: cfg?.clientId ?? '',
      username: cfg?.username ?? '',
      authMode: cfg?.authMode ?? 'oauth',
      hasRefreshToken: Boolean(cfg?.refreshToken),
    };
  }

  const cfg = getTokenMap(provider).get(storeId);
  return {
    provider,
    configured: Boolean(cfg),
    env: cfg?.env ?? 'sandbox',
    connectionMode: cfg?.connectionMode ?? 'byo_merchant',
    accountLabel: cfg?.accountLabel ?? '',
    locationId: cfg?.locationId ?? '',
    locationName: cfg?.locationName ?? '',
  };
}

function parseNcmBranchList(raw: unknown): CourierLocation[] {
  const candidates: unknown[] = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { data?: unknown }).data)
      ? ((raw as { data: unknown[] }).data)
      : raw && typeof raw === 'object' && Array.isArray((raw as { branches?: unknown }).branches)
        ? ((raw as { branches: unknown[] }).branches)
        : [];

  const out: CourierLocation[] = [];
  for (let i = 0; i < candidates.length && out.length < 150; i++) {
    const entry = candidates[i];
    if (typeof entry === 'string' && entry.trim()) {
      const name = entry.trim().slice(0, 80);
      out.push({ id: name, name, address: 'NCM Branch', isDefault: i === 0 });
      continue;
    }
    if (Array.isArray(entry) && typeof entry[0] === 'string') {
      const name = entry[0].trim().slice(0, 80);
      const area = typeof entry[1] === 'string' ? entry[1].trim().slice(0, 120) : 'NCM Branch';
      if (name) out.push({ id: name, name, address: area, isDefault: i === 0 });
      continue;
    }
    if (entry && typeof entry === 'object') {
      const rec = entry as Record<string, unknown>;
      const rawName = rec.name || rec.branch_name || rec.branch || rec.title || rec.code;
      const rawId = rec.code || rec.id || rawName;
      const name = typeof rawName === 'string' ? rawName.trim().slice(0, 80) : '';
      const id = rawId !== undefined && rawId !== null ? String(rawId).trim().slice(0, 80) : name;
      const address =
        typeof rec.address === 'string'
          ? rec.address.trim().slice(0, 160)
          : typeof rec.municipality === 'string'
            ? rec.municipality.trim().slice(0, 160)
            : 'NCM Branch';
      if (name && id) {
        out.push({ id, name, address, isDefault: Boolean(rec.is_default || i === 0) });
      }
    }
  }
  return out;
}

async function fetchNcmLocations(env: CourierEnv, apiToken: string): Promise<{
  ok: boolean;
  locations: CourierLocation[];
  error?: string;
}> {
  if (env === 'sandbox' && (!apiToken || apiToken.startsWith('sandbox-'))) {
    return {
      ok: true,
      locations: [
        { id: 'TINKUNE', name: 'Tinkune (Kathmandu Hub)', address: 'Kathmandu Valley', isDefault: true },
        { id: 'POKHARA', name: 'Pokhara Branch', address: 'Lakeside Road, Pokhara', isDefault: false },
        { id: 'BIRATNAGAR', name: 'Biratnagar Branch', address: 'Main Road, Biratnagar', isDefault: false },
      ],
    };
  }

  const baseUrl = env === 'live' ? NCM_LIVE_BASE : NCM_SANDBOX_BASE;
  const headers = {
    Accept: 'application/json',
    Authorization: `Token ${apiToken}`,
  };

  try {
    let res = await fetch(`${baseUrl}/api/v2/vendor/assigned-branches`, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
    });

    if (res.status === 404 || res.status === 405) {
      res = await fetch(`${baseUrl}/api/v2/branches`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
      });
    }

    const body = (await res.json().catch(() => ({}))) as { detail?: string; message?: string; error?: string };

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        locations: [],
        error: 'NCM rejected this API token. Copy a fresh token from your NCM Merchant Portal.',
      };
    }

    if (!res.ok) {
      return {
        ok: false,
        locations: [],
        error: sanitizeCourierError(
          body?.detail || body?.message || body?.error || '',
          `Could not verify your NCM token (status ${res.status}).`
        ),
      };
    }

    const parsed = parseNcmBranchList(body);
    return {
      ok: true,
      locations:
        parsed.length > 0
          ? parsed
          : [{ id: 'TINKUNE', name: 'Tinkune (Default)', address: 'NCM Assigned Branch', isDefault: true }],
    };
  } catch (err: unknown) {
    return {
      ok: false,
      locations: [],
      error: sanitizeCourierError(
        err instanceof Error ? err.message : '',
        'Could not reach Nepal Can Move right now. Please try again.'
      ),
    };
  }
}

async function verifyUpayaKey(env: CourierEnv, apiToken: string): Promise<{
  ok: boolean;
  locations: CourierLocation[];
  message: string;
  error?: string;
}> {
  if (env === 'sandbox' && (!apiToken || apiToken.startsWith('sandbox-'))) {
    return {
      ok: true,
      locations: [
        { id: 'KTM-HUB', name: 'Kathmandu Metro Hub (Sandbox)', address: 'Ring Road Pickup Zone', isDefault: true },
      ],
      message: 'Upaya test mode activated.',
    };
  }

  try {
    const res = await fetch(`${UPAYA_LIVE_BASE}/api/v1/profile`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${apiToken}`,
        'X-API-Key': apiToken,
      },
      signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
    });

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        locations: [],
        message: '',
        error: 'Upaya rejected this API key. Copy it again from your Upaya merchant profile.',
      };
    }

    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        data?: { business_name?: string; company_name?: string; name?: string; hub?: string };
        business_name?: string;
        name?: string;
      };
      const label =
        body?.data?.business_name ||
        body?.data?.company_name ||
        body?.data?.name ||
        body?.business_name ||
        body?.name ||
        'Upaya Merchant Hub';
      return {
        ok: true,
        locations: [{ id: 'UPAYA-MAIN', name: String(label).slice(0, 80), address: 'Verified Merchant Account', isDefault: true }],
        message: `Connected to Upaya as ${String(label).slice(0, 80)}.`,
      };
    }

    // Some Upaya merchant plans expose order/webhook endpoints without a /profile GET endpoint.
    // Accept non-auth status (e.g., 404/405) so sellers are not blocked from saving their key,
    // while surfacing a clear note that booking will confirm the key live.
    if (res.status === 404 || res.status === 405) {
      return {
        ok: true,
        locations: [{ id: 'UPAYA-MAIN', name: 'Upaya Default Pickup', address: 'Key saved · verified on first booking', isDefault: true }],
        message: 'Upaya API key saved securely. Live access will be confirmed on your first booking.',
      };
    }

    return {
      ok: false,
      locations: [],
      message: '',
      error: `Upaya returned status ${res.status}. Please check your API key and try again.`,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      locations: [],
      message: '',
      error: sanitizeCourierError(
        err instanceof Error ? err.message : '',
        'Could not reach Upaya right now. Please try again.'
      ),
    };
  }
}

export async function connectCourierAccount(
  storeId: string,
  provider: CourierProviderId,
  input: CourierConnectInput
): Promise<CourierConnectResult> {
  const env: CourierEnv = input.env === 'live' ? 'live' : 'sandbox';
  const connectionMode: CourierConnectionMode =
    input.connectionMode === 'platform_managed' ? 'platform_managed' : 'byo_merchant';

  if (provider === 'pathao') {
    const existing = getStorePathao(storeId);
    const cleanTokenInput = (val: string | undefined) => {
      let s = (val || '').trim();
      if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
        s = s.slice(1, -1).trim();
      }
      return s.replace(/^bearer\s+/i, '').trim().slice(0, 4000);
    };
    const existingClientId =
      existing?.clientId && existing.clientId !== 'sandbox-merchant-client'
        ? existing.clientId
        : '';
    const existingClientSecret =
      existing?.clientSecret && existing.clientSecret !== 'sandbox-client-secret'
        ? existing.clientSecret
        : '';
    const existingAccess =
      existing?.accessToken && !existing.accessToken.startsWith('sandbox-')
        ? existing.accessToken
        : '';
    const existingRefresh =
      existing?.refreshToken && !existing.refreshToken.startsWith('sandbox-')
        ? existing.refreshToken
        : '';

    const rawAccess = cleanTokenInput(input.accessToken || input.apiKey || input.apiToken);
    const rawRefresh = cleanTokenInput(input.refreshToken);
    const clientId =
      (input.clientId || '').trim().slice(0, 80) ||
      (input.authMode === 'token' ? existingClientId : '');
    const clientSecret = (input.clientSecret || '').trim() || existingClientSecret;
    const username = (input.username || '').trim().slice(0, 160);
    const password = (input.password || '').trim() || existing?.password || '';
    const requestedStoreId = (input.pathaoStoreId || input.locationId || '').trim().slice(0, 80);

    const wantsTokenMode =
      input.authMode === 'token' ||
      Boolean(rawAccess || rawRefresh) ||
      (existing?.authMode === 'token' && !username && !password);

    const accessToken = rawAccess || (wantsTokenMode ? existingAccess : '');
    const refreshToken = rawRefresh || (wantsTokenMode ? existingRefresh : '');

    if (env === 'live') {
      if (wantsTokenMode) {
        const canRefresh = Boolean(refreshToken && clientId && clientSecret);
        if (!accessToken && !canRefresh) {
          return {
            ok: false,
            provider,
            env,
            connectionMode,
            accountLabel: '',
            locationId: '',
            locationName: '',
            locations: [],
            sealedToken: '',
            message: '',
            error:
              'Paste your Pathao API Key (or Refresh Token together with Client ID & Secret).',
          };
        }
      } else if (!clientId || !clientSecret || !username || !password) {
        return {
          ok: false,
          provider,
          env,
          connectionMode,
          accountLabel: '',
          locationId: '',
          locationName: '',
          locations: [],
          sealedToken: '',
          message: '',
          error: 'Please fill in Client ID, Client Secret, Account Email, and Password.',
        };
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
          pathaoStoreId: requestedStoreId || '1',
          cachedToken: accessToken || undefined,
        }
      : {
          env,
          authMode: 'oauth',
          clientId: clientId || 'sandbox-merchant-client',
          clientSecret: clientSecret || 'sandbox-client-secret',
          username: username || 'merchant@socialdesk.store',
          password,
          pathaoStoreId: requestedStoreId || '1',
        };

    bindStorePathao(storeId, cfg);

    const hasRealCreds = wantsTokenMode
      ? Boolean(
          (accessToken && !accessToken.startsWith('sandbox-')) ||
            (refreshToken && !refreshToken.startsWith('sandbox-'))
        )
      : Boolean(clientId && clientId !== 'sandbox-merchant-client' && password);

    // Verify real credentials against Pathao Live (api-hermes) or Sandbox (courier-api-sandbox)
    let locations: CourierLocation[] = [];
    if (env === 'live' || hasRealCreds) {
      const storesRes = await listPathaoPickupStores(storeId);
      if (!storesRes.ok) {
        if (existing) bindStorePathao(storeId, existing);
        else unbindStorePathao(storeId);
        return {
          ok: false,
          provider,
          env,
          connectionMode,
          accountLabel: '',
          locationId: '',
          locationName: '',
          locations: [],
          sealedToken: '',
          message: '',
          error: sanitizeCourierError(
            storesRes.error || '',
            wantsTokenMode
              ? `Pathao ${env === 'live' ? 'Live' : 'Sandbox'} rejected this API Key / Refresh Token. Check your credentials and try again.`
              : `Pathao ${env === 'live' ? 'Live' : 'Sandbox'} rejected these credentials. Double-check your Client ID, Secret, Email, and Password.`
          ),
        };
      }
      locations = storesRes.stores.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        isDefault: s.isDefault,
      }));
    } else {
      locations = [
        { id: '1', name: 'Main Shop Pickup (Sandbox)', address: 'Kathmandu Valley Hub', isDefault: true },
        { id: '2', name: 'Branch Warehouse (Sandbox)', address: 'Lalitpur Dispatch Point', isDefault: false },
      ];
    }

    const latestCfg = getStorePathao(storeId) ?? cfg;
    const matchedStore =
      locations.find((s) => s.id === requestedStoreId) ||
      locations.find((s) => s.isDefault) ||
      locations[0];

    const finalStoreId = matchedStore?.id || latestCfg.pathaoStoreId || '1';
    const finalStoreName = matchedStore?.name || `Store #${finalStoreId}`;
    const finalCfg: ConnectedPathaoConfig = { ...latestCfg, pathaoStoreId: finalStoreId };
    bindStorePathao(storeId, finalCfg);
    const sealedToken = sealConnectedPathao(finalCfg);

    const accountLabel =
      env === 'live'
        ? wantsTokenMode
          ? `Pathao V2${finalCfg.refreshToken ? ' (Refresh Ready)' : ''}`
          : finalCfg.username
        : hasRealCreds
          ? `Pathao Sandbox API${finalCfg.refreshToken ? ' (Refresh Ready)' : ''}`
          : 'Pathao Sandbox';

    return {
      ok: true,
      provider,
      env,
      connectionMode,
      accountLabel,
      locationId: finalStoreId,
      locationName: finalStoreName,
      locations,
      sealedToken,
      clientId: finalCfg.clientId,
      username: finalCfg.username,
      message:
        env === 'live'
          ? `Connected to Pathao Parcel Live${matchedStore ? ` · ${finalStoreName}` : ''}.`
          : hasRealCreds
            ? `Connected to Pathao Sandbox API${matchedStore ? ` · ${finalStoreName}` : ''}.`
            : 'Pathao test mode is ready for instant booking trials.',
    };
  }

  // NCM or Upaya (1-field API Token / Key flow)
  const map = getTokenMap(provider);
  const existing = map.get(storeId);
  const rawToken = (input.apiToken || '').trim().slice(0, 1000);
  const apiToken = rawToken || (existing?.env === env ? existing.apiToken : '') || (env === 'sandbox' ? `sandbox-${provider}-token` : '');

  if (env === 'live' && !apiToken) {
    return {
      ok: false,
      provider,
      env,
      connectionMode,
      accountLabel: '',
      locationId: '',
      locationName: '',
      locations: [],
      sealedToken: '',
      message: '',
      error:
        provider === 'ncm'
          ? 'Paste your NCM API token to connect.'
          : 'Paste your Upaya API key to connect.',
    };
  }

  let locations: CourierLocation[] = [];
  let message = '';

  if (provider === 'ncm') {
    const check = await fetchNcmLocations(env, apiToken);
    if (!check.ok) {
      return {
        ok: false,
        provider,
        env,
        connectionMode,
        accountLabel: '',
        locationId: '',
        locationName: '',
        locations: [],
        sealedToken: '',
        message: '',
        error: check.error || 'Could not verify NCM API token.',
      };
    }
    locations = check.locations;
    message =
      env === 'live'
        ? `Connected to Nepal Can Move (${locations.length} branch${locations.length === 1 ? '' : 'es'} ready).`
        : 'NCM test mode is ready for instant booking trials.';
  } else {
    const check = await verifyUpayaKey(env, apiToken);
    if (!check.ok) {
      return {
        ok: false,
        provider,
        env,
        connectionMode,
        accountLabel: '',
        locationId: '',
        locationName: '',
        locations: [],
        sealedToken: '',
        message: '',
        error: check.error || 'Could not verify Upaya API key.',
      };
    }
    locations = check.locations;
    message = check.message;
  }

  const chosen =
    locations.find((l) => l.id === input.locationId) ||
    locations.find((l) => l.isDefault) ||
    locations[0];
  const locationId = chosen?.id || input.locationId || '';
  const locationName = chosen?.name || input.locationName || locationId;
  const accountLabel = maskLabel(provider === 'ncm' ? 'NCM' : 'Upaya', env, apiToken);

  const storedCfg: StoredTokenConfig = {
    env,
    connectionMode,
    apiToken,
    locationId,
    locationName,
    accountLabel,
  };
  map.set(storeId, storedCfg);
  const sealedToken = sealCourierTokenConfig(provider, storedCfg);

  return {
    ok: true,
    provider,
    env,
    connectionMode,
    accountLabel,
    locationId,
    locationName,
    locations,
    sealedToken,
    message,
  };
}

export function hydrateCourierConnection(
  storeId: string,
  provider: CourierProviderId,
  sealedToken: string
): CourierStatusSummary | null {
  if (provider === 'pathao') {
    const unsealed = unsealConnectedPathao(sealedToken);
    if (!unsealed) return null;
    bindStorePathao(storeId, unsealed);
    return getCourierStatus(storeId, 'pathao');
  }
  const unsealed = unsealCourierTokenConfig(provider, sealedToken);
  if (!unsealed) return null;
  getTokenMap(provider).set(storeId, unsealed);
  return getCourierStatus(storeId, provider);
}

export function disconnectCourierAccount(storeId: string, provider: CourierProviderId): void {
  if (provider === 'pathao') {
    unbindStorePathao(storeId);
    return;
  }
  getTokenMap(provider).delete(storeId);
}

export async function listCourierLocations(
  storeId: string,
  provider: CourierProviderId
): Promise<{ ok: boolean; isSandbox: boolean; locations: CourierLocation[]; message: string; error?: string }> {
  if (provider === 'pathao') {
    const res = await listPathaoPickupStores(storeId);
    return {
      ok: res.ok,
      isSandbox: res.isSandbox,
      locations: res.stores.map((s) => ({
        id: s.id,
        name: s.name,
        address: s.address,
        isDefault: s.isDefault,
      })),
      message: res.message,
      error: res.error,
    };
  }

  const cfg = getTokenMap(provider).get(storeId);
  if (!cfg) {
    return {
      ok: false,
      isSandbox: true,
      locations: [],
      message: '',
      error: `Connect ${provider === 'ncm' ? 'NCM' : 'Upaya'} first to check pickup branches.`,
    };
  }

  if (provider === 'ncm') {
    const res = await fetchNcmLocations(cfg.env, cfg.apiToken);
    return {
      ok: res.ok,
      isSandbox: cfg.env !== 'live',
      locations: res.locations,
      message: res.ok
        ? `Loaded ${res.locations.length} NCM branch${res.locations.length === 1 ? '' : 'es'}.`
        : '',
      error: res.error,
    };
  }

  return {
    ok: true,
    isSandbox: cfg.env !== 'live',
    locations: [
      {
        id: cfg.locationId || 'UPAYA-MAIN',
        name: cfg.locationName || 'Upaya Default Pickup',
        address: cfg.env === 'live' ? 'Verified Upaya account' : 'Test mode hub',
        isDefault: true,
      },
    ],
    message: 'Upaya pickup hub ready.',
  };
}

export async function bookCourierConsignment(
  provider: CourierProviderId,
  params: CourierBookParams
): Promise<CourierBookResult> {
  if (provider === 'pathao') {
    const res = await bookConsignmentWithPathao(params);
    return { ...res, provider: 'pathao' };
  }

  const { storeId, orderNumber, recipientName, recipientPhone, recipientAddress, deliveryZone, amountToCollect } = params;
  const cfg = getTokenMap(provider).get(storeId);
  const isLive = cfg?.env === 'live';

  if (provider === 'ncm') {
    if (isLive && cfg) {
      try {
        const destBranch =
          params.destinationBranch?.trim() ||
          (deliveryZone === 'outside_valley' ? 'POKHARA' : cfg.locationId || 'TINKUNE');
        const res = await fetch(`${NCM_LIVE_BASE}/api/v1/order/create`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            Authorization: `Token ${cfg.apiToken}`,
          },
          signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
          body: JSON.stringify({
            name: recipientName.slice(0, 100),
            phone: recipientPhone.slice(0, 32),
            phone2: '',
            cod_charge: String(Math.max(0, Math.round(amountToCollect))),
            address: recipientAddress.slice(0, 220),
            fbranch: cfg.locationId || 'TINKUNE',
            branch: destBranch,
            package: (params.itemDescription || orderNumber || 'Parcel').slice(0, 120),
            instruction: (params.specialInstruction || 'Please call before delivery').slice(0, 200),
            vref_id: orderNumber,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as {
          orderid?: string | number;
          id?: string | number;
          message?: string;
          detail?: string;
          Error?: string;
        };
        const cid = body?.orderid ?? body?.id;
        if (!res.ok || !cid) {
          return {
            success: false,
            provider: 'ncm',
            consignmentId: '',
            trackingNumber: '',
            deliveryFee: 0,
            orderStatus: 'Error',
            trackingUrl: '',
            isSandbox: false,
            message: '',
            error: sanitizeCourierError(
              body?.detail || body?.message || body?.Error || '',
              `NCM rejected booking (status ${res.status}). Check your token and destination branch.`
            ),
          };
        }
        const consignmentId = String(cid);
        return {
          success: true,
          provider: 'ncm',
          consignmentId,
          trackingNumber: consignmentId,
          deliveryFee: deliveryZone === 'outside_valley' ? 160 : 110,
          orderStatus: 'Order Created',
          trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}`,
          isSandbox: false,
          message: 'NCM consignment booked via Live API.',
        };
      } catch (err: unknown) {
        return {
          success: false,
          provider: 'ncm',
          consignmentId: '',
          trackingNumber: '',
          deliveryFee: 0,
          orderStatus: 'Error',
          trackingUrl: '',
          isSandbox: false,
          message: '',
          error: sanitizeCourierError(
            err instanceof Error ? err.message : '',
            'Failed to reach Nepal Can Move API.'
          ),
        };
      }
    }

    // NCM Sandbox emulator
    const suffix = Math.floor(100000 + Math.random() * 900000);
    const consignmentId = `NCM-SBX-${suffix}`;
    const deliveryFee = deliveryZone === 'outside_valley' ? 160 : 110;
    const now = Date.now();
    simOrders.set(consignmentId, {
      storeId,
      provider: 'ncm',
      consignmentId,
      orderNumber,
      recipientName,
      recipientAddress,
      amountToCollect,
      deliveryFee,
      createdAt: now,
      stageIndex: 0,
      status: NCM_SIM_STAGES[0],
      stageTimestamps: { 0: now },
    });
    return {
      success: true,
      provider: 'ncm',
      consignmentId,
      trackingNumber: consignmentId,
      deliveryFee,
      orderStatus: NCM_SIM_STAGES[0],
      trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}`,
      isSandbox: true,
      message: 'NCM consignment booked in test mode.',
    };
  }

  // Upaya booking
  if (isLive && cfg) {
    try {
      const res = await fetch(`${UPAYA_LIVE_BASE}/api/v1/orders`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${cfg.apiToken}`,
          'X-API-Key': cfg.apiToken,
        },
        signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
        body: JSON.stringify({
          merchant_order_id: orderNumber,
          recipient_name: recipientName.slice(0, 100),
          recipient_phone: recipientPhone.slice(0, 32),
          recipient_address: recipientAddress.slice(0, 220),
          cod_amount: Math.max(0, Math.round(amountToCollect)),
          item_quantity: Math.max(1, Math.round(Number(params.itemQuantity) || 1)),
          item_description: (params.itemDescription || 'Social Shop Parcel').slice(0, 200),
          note: (params.specialInstruction || 'Please call before delivery').slice(0, 200),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        tracking_id?: string;
        order_id?: string | number;
        data?: { tracking_id?: string; order_id?: string | number; delivery_fee?: number };
        message?: string;
        error?: string;
      };
      const cid =
        body?.data?.tracking_id || body?.data?.order_id || body?.tracking_id || body?.order_id;
      if (!res.ok || !cid) {
        return {
          success: false,
          provider: 'upaya',
          consignmentId: '',
          trackingNumber: '',
          deliveryFee: 0,
          orderStatus: 'Error',
          trackingUrl: '',
          isSandbox: false,
          message: '',
          error: sanitizeCourierError(
            body?.message || body?.error || '',
            `Upaya rejected booking (status ${res.status}). Check your API key or book manually.`
          ),
        };
      }
      const consignmentId = String(cid);
      return {
        success: true,
        provider: 'upaya',
        consignmentId,
        trackingNumber: consignmentId,
        deliveryFee: Number(body?.data?.delivery_fee) || (deliveryZone === 'outside_valley' ? 180 : 120),
        orderStatus: 'Booking Created',
        trackingUrl: `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId)}`,
        isSandbox: false,
        message: 'Upaya delivery booked via Live API.',
      };
    } catch (err: unknown) {
      return {
        success: false,
        provider: 'upaya',
        consignmentId: '',
        trackingNumber: '',
        deliveryFee: 0,
        orderStatus: 'Error',
        trackingUrl: '',
        isSandbox: false,
        message: '',
        error: sanitizeCourierError(
          err instanceof Error ? err.message : '',
          'Failed to reach Upaya API.'
        ),
      };
    }
  }

  // Upaya Sandbox emulator
  const suffix = Math.floor(100000 + Math.random() * 900000);
  const consignmentId = `UPY-SBX-${suffix}`;
  const deliveryFee = deliveryZone === 'outside_valley' ? 180 : 120;
  const now = Date.now();
  simOrders.set(consignmentId, {
    storeId,
    provider: 'upaya',
    consignmentId,
    orderNumber,
    recipientName,
    recipientAddress,
    amountToCollect,
    deliveryFee,
    createdAt: now,
    stageIndex: 0,
    status: UPAYA_SIM_STAGES[0],
    stageTimestamps: { 0: now },
  });
  return {
    success: true,
    provider: 'upaya',
    consignmentId,
    trackingNumber: consignmentId,
    deliveryFee,
    orderStatus: UPAYA_SIM_STAGES[0],
    trackingUrl: `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    message: 'Upaya delivery booked in test mode.',
  };
}

export async function getCourierTracking(
  storeId: string,
  provider: CourierProviderId,
  consignmentId: string,
  orderNumber = ''
): Promise<CourierTrackingInfo> {
  if (provider === 'pathao') {
    return getPathaoConsignmentTracking(storeId, consignmentId, orderNumber);
  }

  const label = provider === 'ncm' ? 'Nepal Can Move (NCM)' : 'Upaya';
  const stages = provider === 'ncm' ? NCM_SIM_STAGES : UPAYA_SIM_STAGES;
  const isSimulated =
    consignmentId.startsWith('NCM-SBX-') ||
    consignmentId.startsWith('UPY-SBX-') ||
    simOrders.has(consignmentId);

  const cfg = getTokenMap(provider).get(storeId);
  if (cfg?.env === 'live' && !isSimulated && provider === 'ncm') {
    try {
      const res = await fetch(
        `${NCM_LIVE_BASE}/api/v1/order/status?id=${encodeURIComponent(consignmentId)}`,
        {
          method: 'GET',
          headers: { Accept: 'application/json', Authorization: `Token ${cfg.apiToken}` },
          signal: AbortSignal.timeout(COURIER_FETCH_TIMEOUT_MS),
        }
      );
      if (res.ok) {
        const raw = (await res.json().catch(() => ([]))) as
          | Array<{ status?: string; added_time?: string }>
          | { status?: string; last_delivery_status?: string };
        const events = Array.isArray(raw) ? raw : [];
        const latest =
          events[events.length - 1]?.status ||
          (!Array.isArray(raw) ? raw?.last_delivery_status || raw?.status : '') ||
          'In Transit';
        return {
          consignmentId,
          orderNumber,
          courier: label,
          status: latest,
          deliveryFee: 0,
          trackingUrl: `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}`,
          isSandbox: false,
          timeline:
            events.length > 0
              ? events.map((ev) => ({
                  status: ev.status || 'Update',
                  time: ev.added_time ? formatTime(Date.parse(ev.added_time) || Date.now()) : formatTime(Date.now()),
                  description: `${label} status update`,
                }))
              : [{ status: latest, time: formatTime(Date.now()), description: `Live status from ${label}.` }],
        };
      }
    } catch {
      return {
        consignmentId,
        orderNumber,
        courier: label,
        status: 'Unavailable',
        deliveryFee: 0,
        trackingUrl: '',
        isSandbox: false,
        timeline: [],
        error: `Could not reach ${label} for live tracking right now.`,
      };
    }
  }

  let record = simOrders.get(consignmentId);
  if (record && record.storeId !== storeId) {
    return {
      consignmentId,
      orderNumber,
      courier: label,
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
      provider,
      consignmentId,
      orderNumber,
      recipientName: 'Customer',
      recipientAddress: 'Delivery Address',
      amountToCollect: 0,
      deliveryFee: provider === 'ncm' ? 110 : 120,
      createdAt: now,
      stageIndex: 0,
      status: stages[0],
      stageTimestamps: { 0: now },
    };
    simOrders.set(consignmentId, record);
  }

  const timeline: CourierTrackingEvent[] = [];
  for (let i = 0; i <= record.stageIndex && i < stages.length; i++) {
    timeline.push({
      status: stages[i],
      time: formatTime(record.stageTimestamps[i] || record.createdAt),
      description: `${label} · ${stages[i]} (${consignmentId})`,
    });
  }

  return {
    consignmentId,
    orderNumber: record.orderNumber || orderNumber,
    courier: label,
    status: record.status,
    deliveryFee: record.deliveryFee,
    trackingUrl:
      provider === 'ncm'
        ? `https://portal.nepalcanmove.com/order/track?id=${encodeURIComponent(consignmentId)}`
        : `https://delivery.upaya.com.np/track/${encodeURIComponent(consignmentId)}`,
    isSandbox: true,
    timeline,
  };
}

export function advanceCourierSimulation(
  storeId: string,
  provider: CourierProviderId,
  consignmentId: string,
  nextStatus?: string
): { ok: boolean; status: string; error?: string; httpStatus?: number } {
  if (provider === 'pathao') {
    const res = progressPathaoSimulationStep(storeId, consignmentId, nextStatus);
    return { ok: res.ok, status: res.status, error: res.error, httpStatus: res.httpStatus };
  }
  const stages = provider === 'ncm' ? NCM_SIM_STAGES : UPAYA_SIM_STAGES;
  const record = simOrders.get(consignmentId);
  if (record && record.storeId !== storeId) {
    return { ok: false, status: 'Forbidden', error: 'Permission denied.', httpStatus: 403 };
  }
  if (!record) {
    return { ok: false, status: 'Not Found', error: 'Test shipment not found.', httpStatus: 404 };
  }
  let targetIndex = record.stageIndex + 1;
  if (nextStatus) {
    const idx = stages.indexOf(nextStatus as never);
    if (idx !== -1) targetIndex = idx;
  }
  if (targetIndex >= stages.length) targetIndex = stages.length - 1;
  const now = Date.now();
  for (let i = record.stageIndex + 1; i <= targetIndex; i++) {
    record.stageTimestamps[i] = now;
  }
  record.stageIndex = targetIndex;
  record.status = stages[targetIndex];
  return { ok: true, status: record.status };
}
