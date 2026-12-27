import type { CourierProviderId } from '../utils/courierSmartPaste.ts';
import { ncmAuthProvider } from './providers/ncmAuthProvider.ts';
import { pathaoAuthProvider } from './providers/pathaoAuthProvider.ts';
import { upayaAuthProvider } from './providers/upayaAuthProvider.ts';
import type { CourierAuthProviderAdapter, CourierProviderCapability } from './types.ts';

const COURIER_AUTH_REGISTRY: Record<CourierProviderId, CourierAuthProviderAdapter> = {
  pathao: pathaoAuthProvider,
  ncm: ncmAuthProvider,
  upaya: upayaAuthProvider,
};

export function getCourierAuthProvider(provider: CourierProviderId): CourierAuthProviderAdapter {
  return COURIER_AUTH_REGISTRY[provider];
}

export function listCourierCapabilities(): CourierProviderCapability[] {
  return (Object.values(COURIER_AUTH_REGISTRY) as CourierAuthProviderAdapter[]).map((adapter) =>
    adapter.getCapability()
  );
}
