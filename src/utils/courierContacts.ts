import type { StoreProfile } from '../types/socialdesk';

export function getCourierContact(
  store: Pick<StoreProfile, 'courierContacts' | 'dispatcherPhone'>,
  courierName?: string | null
): string {
  const target = (courierName ?? '').trim().toLowerCase();
  const map = store.courierContacts;
  if (map && typeof map === 'object' && target) {
    for (const [key, value] of Object.entries(map)) {
      if (key.trim().toLowerCase() === target && typeof value === 'string' && value.trim()) {
        return value.trim();
      }
    }
  }
  return (store.dispatcherPhone ?? '').trim();
}

export function setCourierContactEntry(
  prev: Record<string, string>,
  courierName: string,
  value: string
): Record<string, string> {
  const cleanName = courierName.trim().slice(0, 80);
  if (!cleanName) return prev;
  const targetLower = cleanName.toLowerCase();
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries(prev)) {
    if (k.trim().toLowerCase() === targetLower) continue;
    next[k] = v;
  }
  if (value.length > 0) {
    next[cleanName] = value.slice(0, 400);
  }
  return next;
}

export function getCourierContactDraft(
  map: Record<string, string>,
  courierName: string,
  legacyFallback?: string
): string {
  const targetLower = courierName.trim().toLowerCase();
  for (const [k, v] of Object.entries(map)) {
    if (k.trim().toLowerCase() === targetLower) {
      return v;
    }
  }
  return legacyFallback ?? '';
}
