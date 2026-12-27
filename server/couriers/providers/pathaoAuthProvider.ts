import { connectCourierAccount } from '../../courierAdapters.ts';
import { getPathaoAccessToken } from '../../pathaoCourier.ts';
import { resolvePathaoPlatformCreds } from '../platformCredentials.ts';
import type {
  CourierAuthProviderAdapter,
  CourierBatchConnectItemResult,
  CourierProviderCapability,
  CourierShopProfile,
} from '../types.ts';

const PATHAO_LIVE_BASE = 'https://api-hermes.pathao.com';

async function tryCreateOrFindPathaoPickupStore(
  storeId: string,
  fallbackStoreId: string,
  shopProfile?: CourierShopProfile
): Promise<{ id: string; name: string }> {
  const shopName = (shopProfile?.shopName || '').trim().slice(0, 50);
  const shopPhone = (shopProfile?.shopPhone || '').replace(/[^\d+]/g, '').slice(0, 15);
  const shopAddress = (shopProfile?.shopAddress || '').trim().slice(0, 120);

  if (!shopName || !shopPhone || !shopAddress) {
    return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
  }

  const tokenRes = await getPathaoAccessToken(storeId);
  if (!tokenRes.token) {
    return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
  }

  // Attempt Pathao pickup store provisioning under platform master account.
  // If Pathao rejects creation (e.g. missing city/zone mapping or duplicate),
  // gracefully fall back to the platform default pickup store ID.
  try {
    const res = await fetch(`${PATHAO_LIVE_BASE}/aladdin/api/v1/stores`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${tokenRes.token}`,
      },
      signal: AbortSignal.timeout(15000),
      body: JSON.stringify({
        name: shopName,
        contact_name: shopName,
        contact_number: shopPhone,
        address: shopAddress,
        city_id: 1,
        zone_id: 1,
        area_id: 1,
      }),
    });
    if (res.ok) {
      const body = (await res.json().catch(() => ({}))) as {
        data?: { store_id?: string | number; store_name?: string };
      };
      if (body?.data?.store_id !== undefined && body?.data?.store_id !== null) {
        return {
          id: String(body.data.store_id),
          name: String(body.data.store_name || shopName).slice(0, 80),
        };
      }
    }
  } catch {
    // Non-fatal: fall back to master default pickup store
  }

  return { id: fallbackStoreId, name: `Store #${fallbackStoreId}` };
}

export const pathaoAuthProvider: CourierAuthProviderAdapter = {
  provider: 'pathao',
  displayName: 'Pathao Parcel',

  getCapability(): CourierProviderCapability {
    const liveReady = Boolean(resolvePathaoPlatformCreds());
    return {
      provider: 'pathao',
      displayName: 'Pathao Parcel',
      platformLiveReady: liveReady,
      supportsOneClick: true,
      authStrategies: liveReady
        ? ['platform_managed_live', 'byo_merchant_live', 'sandbox']
        : ['byo_merchant_live', 'sandbox'],
    };
  },

  async oneClickConnect(storeId, options): Promise<CourierBatchConnectItemResult> {
    const master = options.preferLiveIfAvailable ? resolvePathaoPlatformCreds() : null;

    if (master) {
      const liveRes = await connectCourierAccount(storeId, 'pathao', {
        env: 'live',
        connectionMode: 'platform_managed',
        clientId: master.clientId,
        clientSecret: master.clientSecret,
        username: master.username,
        password: master.password,
        pathaoStoreId: master.defaultStoreId,
      });

      if (!liveRes.ok) {
        return {
          provider: 'pathao',
          ok: false,
          strategy: 'platform_managed_live',
          env: 'live',
          connectionMode: 'platform_managed',
          accountLabel: '',
          locationId: '',
          locationName: '',
          locations: [],
          sealedToken: '',
          message: '',
          error: liveRes.error || 'Could not authenticate Pathao platform account.',
        };
      }

      const provisioned = await tryCreateOrFindPathaoPickupStore(
        storeId,
        liveRes.locationId || master.defaultStoreId,
        options.shopProfile
      );

      return {
        provider: 'pathao',
        ok: true,
        strategy: 'platform_managed_live',
        env: 'live',
        connectionMode: 'platform_managed',
        accountLabel: 'Pathao Partner (Managed)',
        locationId: provisioned.id,
        locationName: provisioned.name,
        locations: liveRes.locations,
        sealedToken: liveRes.sealedToken,
        message: `Connected to Pathao Parcel Live · ${provisioned.name}.`,
      };
    }

    // Instant zero-key fallback so shop owners can click Connect and start right away
    const sbxRes = await connectCourierAccount(storeId, 'pathao', {
      env: 'sandbox',
      connectionMode: 'platform_managed',
    });

    return {
      provider: 'pathao',
      ok: sbxRes.ok,
      strategy: 'sandbox',
      env: 'sandbox',
      connectionMode: 'platform_managed',
      accountLabel: 'Pathao One-Click (Test Mode)',
      locationId: sbxRes.locationId,
      locationName: sbxRes.locationName,
      locations: sbxRes.locations,
      sealedToken: sbxRes.sealedToken,
      message: sbxRes.ok
        ? 'Pathao connected in test mode. Live auto-booking activates once your account or partner keys are linked.'
        : '',
      error: sbxRes.error,
    };
  },
};
