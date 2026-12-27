import type { WorkspaceTab } from '../types/socialdesk';

export function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = atob(base64);
  const buffer = new ArrayBuffer(rawData.length);
  const outputArray = new Uint8Array(buffer);
  for (let i = 0; i < rawData.length; i += 1) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

const VALID_TABS: ReadonlySet<WorkspaceTab> = new Set([
  'dashboard',
  'inbox',
  'orders',
  'customers',
  'catalog',
  'channels',
  'billing',
  'team',
  'guide',
  'superadmin',
]);

export function parseNotificationTarget(rawUrl: string): {
  tab?: WorkspaceTab;
  conversationId?: string;
} | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;

  try {
    const parsed = new URL(trimmed, 'https://socialdesk.local');
    const rawTab = parsed.searchParams.get('tab') as WorkspaceTab | null;
    const rawConv = parsed.searchParams.get('conv');
    const tab = rawTab && VALID_TABS.has(rawTab) ? rawTab : undefined;
    const conversationId =
      rawConv && /^[a-zA-Z0-9_-]{1,128}$/.test(rawConv) ? rawConv : undefined;
    if (!tab && !conversationId) return null;
    return { tab, conversationId };
  } catch {
    return null;
  }
}
