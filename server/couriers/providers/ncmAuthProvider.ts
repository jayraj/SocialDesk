import { connectCourierAccount } from '../../courierAdapters.ts';
import { resolveNcmPlatformCreds } from '../platformCredentials.ts';
import type {
  CourierAuthProviderAdapter,
  CourierBatchConnectItemResult,
  CourierProviderCapability,
} from '../types.ts';

export const ncmAuthProvider: CourierAuthProviderAdapter = {
  provider: 'ncm',
  displayName: 'Nepal Can Move (NCM)',

  getCapability(): CourierProviderCapability {
    const liveReady = Boolean(resolveNcmPlatformCreds());
    return {
      provider: 'ncm',
      displayName: 'Nepal Can Move (NCM)',
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady
        ? ['platform_managed_live', 'byo_merchant_live', 'sandbox']
        : ['byo_merchant_live', 'sandbox'],
    };
  },

  async oneClickConnect(storeId, options): Promise<CourierBatchConnectItemResult> {
    const master = options.preferLiveIfAvailable ? resolveNcmPlatformCreds() : null;

    if (master) {
      const liveRes = await connectCourierAccount(storeId, 'ncm', {
        env: 'live',
        connectionMode: 'platform_managed',
        apiToken: master.apiToken,
        locationId: master.defaultLocationId,
        locationName: master.defaultLocationName,
      });

      return {
        provider: 'ncm',
        ok: liveRes.ok,
        strategy: 'platform_managed_live',
        env: 'live',
        connectionMode: 'platform_managed',
        accountLabel: 'NCM Partner (Managed)',
        locationId: liveRes.locationId || master.defaultLocationId,
        locationName: liveRes.locationName || master.defaultLocationName,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: liveRes.ok
          ? `Connected to Nepal Can Move (NCM) Live · ${liveRes.locationName || master.defaultLocationName}.`
          : '',
        error: liveRes.error,
      };
    }

    const sbxRes = await connectCourierAccount(storeId, 'ncm', {
      env: 'sandbox',
      connectionMode: 'platform_managed',
    });

    return {
      provider: 'ncm',
      ok: sbxRes.ok,
      strategy: 'sandbox',
      env: 'sandbox',
      connectionMode: 'platform_managed',
      accountLabel: 'NCM One-Click (Test Mode)',
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok
        ? 'NCM connected in test mode. Live auto-booking activates once your token or partner account is linked.'
        : '',
      error: sbxRes.error,
    };
  },
};
