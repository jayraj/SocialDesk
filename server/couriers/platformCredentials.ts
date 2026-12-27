import type { CourierProviderId } from '../utils/courierSmartPaste.ts';

export interface PathaoPlatformCreds {
  clientId: string;
  clientSecret: string;
  username: string;
  password: string;
  defaultStoreId: string;
}

export interface TokenPlatformCreds {
  apiToken: string;
  defaultLocationId: string;
  defaultLocationName: string;
}

function readEnv(key: string): string {
  const raw = process.env[key];
  return typeof raw === 'string' ? raw.trim() : '';
}

/**
 * Resolves optional server-managed master credentials from environment variables only.
 * Never returns secrets to callers outside server-side auth adapters.
 */
export function resolvePathaoPlatformCreds(): PathaoPlatformCreds | null {
  const clientId = readEnv('PATHAO_MASTER_CLIENT_ID');
  const clientSecret = readEnv('PATHAO_MASTER_CLIENT_SECRET');
  const username = readEnv('PATHAO_MASTER_USERNAME');
  const password = readEnv('PATHAO_MASTER_PASSWORD');
  if (!clientId || !clientSecret || !username || !password) return null;
  return {
    clientId,
    clientSecret,
    username,
    password,
    defaultStoreId: readEnv('PATHAO_MASTER_DEFAULT_STORE_ID') || '1',
  };
}

export function resolveNcmPlatformCreds(): TokenPlatformCreds | null {
  const apiToken = readEnv('NCM_MASTER_API_TOKEN');
  if (!apiToken) return null;
  return {
    apiToken,
    defaultLocationId: readEnv('NCM_MASTER_BRANCH_CODE') || 'TINKUNE',
    defaultLocationName: readEnv('NCM_MASTER_BRANCH_NAME') || 'Tinkune',
  };
}

export function resolveUpayaPlatformCreds(): TokenPlatformCreds | null {
  const apiToken = readEnv('UPAYA_MASTER_API_KEY');
  if (!apiToken) return null;
  return {
    apiToken,
    defaultLocationId: readEnv('UPAYA_MASTER_HUB_ID') || 'UPAYA-MAIN',
    defaultLocationName: readEnv('UPAYA_MASTER_HUB_NAME') || 'Upaya Merchant Hub',
  };
}

export function isPlatformLiveReady(provider: CourierProviderId): boolean {
  if (provider === 'pathao') return Boolean(resolvePathaoPlatformCreds());
  if (provider === 'ncm') return Boolean(resolveNcmPlatformCreds());
  return Boolean(resolveUpayaPlatformCreds());
}
