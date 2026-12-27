import type { CourierConnectionMode, CourierConnectResult, CourierEnv, CourierLocation } from '../courierAdapters.ts';
import type { CourierProviderId } from '../utils/courierSmartPaste.ts';

export type CourierAuthStrategy = 'platform_managed_live' | 'byo_merchant_live' | 'sandbox';

export interface CourierShopProfile {
  shopName?: string;
  shopPhone?: string;
  shopAddress?: string;
}

export interface CourierProviderCapability {
  provider: CourierProviderId;
  displayName: string;
  platformLiveReady: boolean;
  supportsOneClick: boolean;
  authStrategies: CourierAuthStrategy[];
}

export interface CourierBatchConnectOptions {
  storeId: string;
  providers: CourierProviderId[];
  preferLiveIfAvailable?: boolean;
  shopProfile?: CourierShopProfile;
}

export interface CourierBatchConnectItemResult {
  provider: CourierProviderId;
  ok: boolean;
  strategy: CourierAuthStrategy;
  env: CourierEnv;
  connectionMode: CourierConnectionMode;
  accountLabel: string;
  locationId: string;
  locationName: string;
  locations: CourierLocation[];
  sealedToken: string;
  message: string;
  error?: string;
}

export interface CourierBatchConnectResponse {
  ok: boolean;
  results: CourierBatchConnectItemResult[];
  connectedCount: number;
  failedCount: number;
}

export interface CourierAuthProviderAdapter {
  readonly provider: CourierProviderId;
  readonly displayName: string;
  getCapability(): CourierProviderCapability;
  oneClickConnect(
    storeId: string,
    options: { preferLiveIfAvailable: boolean; shopProfile?: CourierShopProfile }
  ): Promise<CourierBatchConnectItemResult>;
  toBatchResult?(result: CourierConnectResult, strategy: CourierAuthStrategy): CourierBatchConnectItemResult;
}
