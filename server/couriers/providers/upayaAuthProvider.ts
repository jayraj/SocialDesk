import { connectCourierAccount } from '../../courierAdapters.ts';
import { resolveUpayaPlatformCreds } from '../platformCredentials.ts';
import type {
  CourierAuthProviderAdapter,
  CourierBatchConnectItemResult,
  CourierProviderCapability,
} from '../types.ts';

export const upayaAuthProvider: CourierAuthProviderAdapter = {
  provider: 'upaya',
  displayName: 'Upaya',

  getCapability(): CourierProviderCapability {
    const liveReady = Boolean(resolveUpayaPlatformCreds());
    return {
      provider: 'upaya',
      displayName: 'Upaya',
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady
        ? ['platform_managed_live', 'byo_merchant_live', 'sandbox']
        : ['byo_merchant_live', 'sandbox'],
    };
  },

  async oneClickConnect(storeId, options): Promise<CourierBatchConnectItemResult> {
    const master = options.preferLiveIfAvailable ? resolveUpayaPlatformCreds() : null;

    if (master) {
      const liveRes = await connectCourierAccount(storeId, 'upaya', {
        env: 'live',
        connectionMode: 'platform_managed',
        apiToken: master.apiToken,
        locationId: master.defaultLocationId,
        locationName: master.defaultLocationName,
      });

      return {
        provider: 'upaya',
        ok: liveRes.ok,
        strategy: 'platform_managed_live',
        env: 'live',
        connectionMode: 'platform_managed',
        accountLabel: 'Upaya Partner (Managed)',
        locationId: liveRes.locationId || master.defaultLocationId,
        locationName: liveRes.locationName || master.defaultLocationName,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: liveRes.ok
          ? `Connected to Upaya Live · ${liveRes.locationName || master.defaultLocationName}.`
          : '',
        error: liveRes.error,
      };
    }

    const sbxRes = await connectCourierAccount(storeId, 'upaya', {
      env: 'sandbox',
      connectionMode: 'platform_managed',
    });

    return {
      provider: 'upaya',
      ok: sbxRes.ok,
      strategy: 'sandbox',
      env: 'sandbox',
      connectionMode: 'platform_managed',
      accountLabel: 'Upaya One-Click (Test Mode)',
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok
        ? 'Upaya connected in test mode. Live auto-booking activates once your API key or partner account is linked.'
        : '',
      error: sbxRes.error,
    };
  },
};
