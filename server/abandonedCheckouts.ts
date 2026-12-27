export interface AbandonedCheckoutDraft {
  draftId: string;
  storeId: string;
  productId: string;
  productName: string;
  selectedVariant?: string;
  qty: number;
  total: number;
  currency: string;
  deliveryZone: 'inside_valley' | 'outside_valley' | 'pickup';
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  channel: 'facebook' | 'instagram' | 'whatsapp' | 'web';
  createdAt: number;
  updatedAt: number;
}

const DRAFT_TTL_MS = 48 * 60 * 60 * 1000;
const MAX_DRAFTS_PER_STORE = 80;
const draftStore = new Map<string, Map<string, AbandonedCheckoutDraft>>();

export function normalizeDraftPhoneDigits(phone: string): string {
  return phone.replace(/\D/g, '');
}

export function isValidDraftId(raw: unknown): raw is string {
  return typeof raw === 'string' && /^[a-zA-Z0-9_-]{8,80}$/.test(raw.trim());
}

export function pruneExpiredDrafts(
  storeMap: Map<string, Map<string, AbandonedCheckoutDraft>>,
  storeId: string,
  now = Date.now()
): void {
  const bucket = storeMap.get(storeId);
  if (!bucket) return;
  for (const [id, rec] of bucket.entries()) {
    if (now - rec.updatedAt > DRAFT_TTL_MS) {
      bucket.delete(id);
    }
  }
  if (bucket.size === 0) {
    storeMap.delete(storeId);
  }
}

export function upsertAbandonedDraftInMap(
  storeMap: Map<string, Map<string, AbandonedCheckoutDraft>>,
  input: Omit<AbandonedCheckoutDraft, 'createdAt' | 'updatedAt'>,
  now = Date.now()
): AbandonedCheckoutDraft | null {
  const digits = normalizeDraftPhoneDigits(input.customerPhone);
  if (digits.length < 7) return null;

  pruneExpiredDrafts(storeMap, input.storeId, now);
  let bucket = storeMap.get(input.storeId);
  if (!bucket) {
    bucket = new Map<string, AbandonedCheckoutDraft>();
    storeMap.set(input.storeId, bucket);
  }

  const existing = bucket.get(input.draftId);
  if (!existing && bucket.size >= MAX_DRAFTS_PER_STORE) {
    const oldestKey = bucket.keys().next().value;
    if (oldestKey) bucket.delete(oldestKey);
  }

  const record: AbandonedCheckoutDraft = {
    ...input,
    customerName: input.customerName.trim().slice(0, 80),
    customerPhone: input.customerPhone.trim().slice(0, 32),
    productName: input.productName.trim().slice(0, 120) || 'Product',
    selectedVariant: input.selectedVariant?.trim().slice(0, 80) || undefined,
    shippingAddress: input.shippingAddress.trim().slice(0, 240),
    qty: Math.max(1, Math.min(100, Math.round(Number(input.qty) || 1))),
    total: Math.max(0, Math.min(10_000_000, Math.round((Number(input.total) || 0) * 100) / 100)),
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  };
  bucket.set(record.draftId, record);
  return record;
}

export function removeAbandonedDraftInMap(
  storeMap: Map<string, Map<string, AbandonedCheckoutDraft>>,
  storeId: string,
  draftId: string
): boolean {
  const bucket = storeMap.get(storeId);
  if (!bucket) return false;
  const deleted = bucket.delete(draftId);
  if (bucket.size === 0) {
    storeMap.delete(storeId);
  }
  return deleted;
}

export function listAbandonedDraftsFromMap(
  storeMap: Map<string, Map<string, AbandonedCheckoutDraft>>,
  storeId: string,
  now = Date.now(),
  minAgeMs = 0
): AbandonedCheckoutDraft[] {
  pruneExpiredDrafts(storeMap, storeId, now);
  const bucket = storeMap.get(storeId);
  if (!bucket) return [];
  return Array.from(bucket.values())
    .filter((d) => now - d.updatedAt >= minAgeMs)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function upsertAbandonedDraft(
  input: Omit<AbandonedCheckoutDraft, 'createdAt' | 'updatedAt'>
): AbandonedCheckoutDraft | null {
  return upsertAbandonedDraftInMap(draftStore, input);
}

export function removeAbandonedDraft(storeId: string, draftId: string): boolean {
  return removeAbandonedDraftInMap(draftStore, storeId, draftId);
}

export function listAbandonedDrafts(storeId: string): AbandonedCheckoutDraft[] {
  // Show drafts immediately in staff view when created (buyers only save after entering a valid phone number)
  return listAbandonedDraftsFromMap(draftStore, storeId, Date.now(), 0);
}
