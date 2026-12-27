import { getCourierAuthProvider } from './registry.ts';
import type {
  CourierBatchConnectItemResult,
  CourierBatchConnectOptions,
  CourierBatchConnectResponse,
} from './types.ts';

/**
 * Orchestrates single or multi-provider one-click courier authentication.
 * Each provider authenticates independently through its registered adapter so
 * one upstream outage never blocks other selected shipping providers.
 */
export async function connectSelectedCouriers(
  options: CourierBatchConnectOptions
): Promise<CourierBatchConnectResponse> {
  const uniqueProviders = Array.from(new Set(options.providers));
  const preferLiveIfAvailable = options.preferLiveIfAvailable !== false;

  const results: CourierBatchConnectItemResult[] = await Promise.all(
    uniqueProviders.map(async (provider) => {
      const adapter = getCourierAuthProvider(provider);
      try {
        return await adapter.oneClickConnect(options.storeId, {
          preferLiveIfAvailable,
          shopProfile: options.shopProfile,
        });
      } catch {
        return {
          provider,
          ok: false,
          strategy: preferLiveIfAvailable ? 'platform_managed_live' : 'sandbox',
          env: preferLiveIfAvailable ? 'live' : 'sandbox',
          connectionMode: 'platform_managed',
          accountLabel: '',
          locationId: '',
          locationName: '',
          locations: [],
          sealedToken: '',
          message: '',
          error: `Could not connect ${adapter.displayName}. Please try again.`,
        };
      }
    })
  );

  const connectedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - connectedCount;

  return {
    ok: connectedCount > 0 && failedCount === 0,
    results,
    connectedCount,
    failedCount,
  };
}
