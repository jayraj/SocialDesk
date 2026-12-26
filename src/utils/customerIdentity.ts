import type { Customer, SocialChannel } from '../types/socialdesk';

const PLACEHOLDER_NAME_RE =
  /^(Facebook Shopper|Instagram Shopper|Social Shopper|New Shopper|Web Customer|Customer|Shopper)\b/i;

const PHONE_ONLY_NAME_RE = /^[+\d\s()-]{6,}$/;

export function normalizeCustomerPhone(raw?: string): string {
  const digits = (raw ?? '').replace(/[^0-9]/g, '');
  if (digits.length < 7) return '';
  return digits.length > 10 ? digits.slice(-10) : digits;
}

export function extractPhoneFromHandle(handle?: string): string {
  const trimmed = (handle ?? '').trim();
  const match = trimmed.match(/^(?:wa|web):(.+)$/i);
  if (!match) return '';
  return normalizeCustomerPhone(match[1]);
}

export function getCustomerNormalizedPhone(
  customer: Pick<Customer, 'phone' | 'handle'>
): string {
  return normalizeCustomerPhone(customer.phone) || extractPhoneFromHandle(customer.handle);
}

export function isPlaceholderCustomerName(name?: string): boolean {
  const trimmed = (name ?? '').trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_NAME_RE.test(trimmed)) return true;
  if (PHONE_ONLY_NAME_RE.test(trimmed)) return true;
  return false;
}

export function normalizeCustomerNameKey(name?: string): string {
  if (isPlaceholderCustomerName(name)) return '';
  return (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

export function normalizeInstagramUsername(handle?: string): string {
  const raw = (handle ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('meta-ig:ig_')) {
    const u = raw.slice('meta-ig:ig_'.length).replace(/^@+/, '');
    return u && !/^\d+$/.test(u) ? u : '';
  }
  if (raw.startsWith('ig_')) {
    const u = raw.slice(3).replace(/^@+/, '');
    return u && !/^\d+$/.test(u) ? u : '';
  }
  if (raw.startsWith('@')) {
    const u = raw.slice(1);
    if (!u || u === 'shopper' || u.includes(':') || /\s/.test(u)) return '';
    return u;
  }
  return '';
}

export function normalizeSocialHandleKey(
  channel: SocialChannel,
  handle?: string
): string {
  const raw = (handle ?? '').trim().toLowerCase();
  if (!raw || raw === '@shopper' || raw === 'shopper') return '';

  if (channel === 'instagram') {
    const igUser = normalizeInstagramUsername(raw);
    if (igUser) return `instagram:ig_user:${igUser}`;
  }

  if (
    raw.startsWith('meta-fb:') ||
    raw.startsWith('meta-ig:') ||
    raw.startsWith('wa:') ||
    raw.startsWith('web:')
  ) {
    return `${channel}:${raw}`;
  }

  const stripped = raw.replace(/^@+/, '');
  return stripped ? `${channel}:@${stripped}` : '';
}

/**
 * Returns a strict platform user ID when the handle came from a verified Meta DM/WhatsApp sender ID
 * rather than a comment-ID fallback (`postId_commentId`), web handle, or manual `@username`.
 */
export function getStrictPlatformUserId(
  customer: Pick<Customer, 'channel' | 'handle'>
): string {
  const raw = (customer.handle ?? '').trim().toLowerCase();
  if (customer.channel === 'facebook' && raw.startsWith('meta-fb:')) {
    const suffix = raw.slice('meta-fb:'.length);
    // Facebook comment-ID fallbacks contain "_" (postId_commentId); real PSIDs are numeric
    if (/^\d{5,}$/.test(suffix)) {
      return `fb:${suffix}`;
    }
  }
  if (customer.channel === 'instagram' && raw.startsWith('meta-ig:')) {
    const suffix = raw.slice('meta-ig:'.length);
    // Real IGSIDs (and numeric IG comment user IDs) are numeric; ig_<username> is not
    if (/^\d{5,}$/.test(suffix)) {
      return `ig:${suffix}`;
    }
  }
  return '';
}

export function isFallbackOrNonMetaHandle(
  customer: Pick<Customer, 'channel' | 'handle'>
): boolean {
  const raw = (customer.handle ?? '').trim().toLowerCase();
  if (!raw || raw === '@shopper') return true;
  if (raw.startsWith('web:') || raw.startsWith('@') || raw.startsWith('meta-ig:ig_')) {
    return true;
  }
  if (raw.startsWith('meta-fb:')) {
    return !/^\d{5,}$/.test(raw.slice('meta-fb:'.length));
  }
  return false;
}

export function customersHaveIdentityConflict(
  a: Pick<Customer, 'channel' | 'handle' | 'phone'>,
  b: Pick<Customer, 'channel' | 'handle' | 'phone'>
): boolean {
  const phoneA = getCustomerNormalizedPhone(a);
  const phoneB = getCustomerNormalizedPhone(b);
  if (phoneA && phoneB && phoneA !== phoneB) {
    return true;
  }

  const strictA = getStrictPlatformUserId(a);
  const strictB = getStrictPlatformUserId(b);
  if (strictA && strictB && strictA !== strictB) {
    return true;
  }

  return false;
}

export function getCustomerMatchReason(
  a: Pick<Customer, 'name' | 'channel' | 'handle' | 'phone'>,
  b: Pick<Customer, 'name' | 'channel' | 'handle' | 'phone'>,
  options?: { allowSameChannelNameMatch?: boolean }
): string | null {
  if (customersHaveIdentityConflict(a, b)) return null;

  const phoneA = getCustomerNormalizedPhone(a);
  const phoneB = getCustomerNormalizedPhone(b);
  if (phoneA && phoneB && phoneA === phoneB) {
    return 'Same phone number';
  }

  if (a.channel === b.channel) {
    const handleKeyA = normalizeSocialHandleKey(a.channel, a.handle);
    const handleKeyB = normalizeSocialHandleKey(b.channel, b.handle);
    if (handleKeyA && handleKeyB && handleKeyA === handleKeyB) {
      return 'Same social handle';
    }
  } else {
    // Allow matching exact @username handle across channels only if IG username matches explicitly
    const igA = normalizeInstagramUsername(a.handle);
    const igB = normalizeInstagramUsername(b.handle);
    if (igA && igB && igA === igB) {
      return 'Same Instagram handle';
    }
  }

  const allowName = options?.allowSameChannelNameMatch ?? true;
  if (allowName && a.channel === b.channel) {
    const nameA = normalizeCustomerNameKey(a.name);
    const nameB = normalizeCustomerNameKey(b.name);
    if (
      nameA &&
      nameB &&
      nameA === nameB &&
      (isFallbackOrNonMetaHandle(a) || isFallbackOrNonMetaHandle(b))
    ) {
      return 'Same channel & name';
    }
  }

  return null;
}

export function findMatchingCustomer<
  T extends Pick<Customer, 'id' | 'name' | 'channel' | 'handle' | 'phone' | 'orderCount' | 'totalSpend'>
>(
  customers: T[],
  candidate: {
    name?: string;
    channel: SocialChannel;
    handle?: string;
    phone?: string;
  },
  options?: { allowSameChannelNameMatch?: boolean }
): { customer: T; reason: string } | null {
  const target: Pick<Customer, 'name' | 'channel' | 'handle' | 'phone'> = {
    name: candidate.name ?? '',
    channel: candidate.channel,
    handle: candidate.handle ?? '',
    phone: candidate.phone ?? '',
  };

  // Priority 1: Phone match
  const targetPhone = getCustomerNormalizedPhone(target);
  if (targetPhone) {
    const phoneMatch = customers.find(
      (c) =>
        !customersHaveIdentityConflict(c, target) &&
        getCustomerNormalizedPhone(c) === targetPhone
    );
    if (phoneMatch) return { customer: phoneMatch, reason: 'Same phone number' };
  }

  // Priority 2: Handle match
  const targetHandleKey = normalizeSocialHandleKey(target.channel, target.handle);
  if (targetHandleKey) {
    const handleMatch = customers.find(
      (c) =>
        c.channel === target.channel &&
        !customersHaveIdentityConflict(c, target) &&
        normalizeSocialHandleKey(c.channel, c.handle) === targetHandleKey
    );
    if (handleMatch) return { customer: handleMatch, reason: 'Same social handle' };
  }

  // Priority 3: Same channel + full name when at least one side uses a fallback/non-Meta handle
  const allowName = options?.allowSameChannelNameMatch ?? true;
  if (allowName) {
    const targetName = normalizeCustomerNameKey(target.name);
    if (targetName) {
      const nameMatch = customers.find((c) => {
        if (c.channel !== target.channel) return false;
        if (customersHaveIdentityConflict(c, target)) return false;
        if (normalizeCustomerNameKey(c.name) !== targetName) return false;
        return isFallbackOrNonMetaHandle(c) || isFallbackOrNonMetaHandle(target);
      });
      if (nameMatch) return { customer: nameMatch, reason: 'Same channel & name' };
    }
  }

  return null;
}

export interface DuplicateCustomerGroup {
  id: string;
  primary: Customer;
  duplicates: Customer[];
  reason: string;
}

function scorePrimaryCustomer(c: Customer): number {
  let score = 0;
  if ((c.orderCount ?? 0) > 0) score += 1000 + Math.min(500, c.orderCount * 10);
  if ((c.totalSpend ?? 0) > 0) score += Math.min(500, Math.round(c.totalSpend / 100));
  if (getStrictPlatformUserId(c)) score += 300;
  if ((c.handle ?? '').toLowerCase().startsWith('wa:')) score += 250;
  if (getCustomerNormalizedPhone(c)) score += 120;
  if (!isPlaceholderCustomerName(c.name)) score += 80;
  if (c.address && c.address !== 'To be confirmed') score += 40;
  if ((c.notes ?? '').trim()) score += 20;
  return score;
}

export function findDuplicateCustomerGroups(
  customers: Customer[]
): DuplicateCustomerGroup[] {
  if (customers.length < 2) return [];

  const parent = customers.map((_, idx) => idx);
  const componentMembers = new Map<number, number[]>();
  const componentReasons = new Map<number, Set<string>>();

  for (let i = 0; i < customers.length; i += 1) {
    componentMembers.set(i, [i]);
    componentReasons.set(i, new Set());
  }

  const findRoot = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]];
      cur = parent[cur];
    }
    return cur;
  };

  const tryUnion = (i: number, j: number, reason: string) => {
    const rA = findRoot(i);
    const rB = findRoot(j);
    if (rA === rB) {
      componentReasons.get(rA)?.add(reason);
      return;
    }
    const membersA = componentMembers.get(rA) ?? [];
    const membersB = componentMembers.get(rB) ?? [];
    // Never transitively merge if any pair across components conflicts
    for (const idxA of membersA) {
      for (const idxB of membersB) {
        if (customersHaveIdentityConflict(customers[idxA], customers[idxB])) {
          return;
        }
      }
    }
    parent[rB] = rA;
    componentMembers.set(rA, [...membersA, ...membersB]);
    componentMembers.delete(rB);
    const mergedReasons = componentReasons.get(rA) ?? new Set<string>();
    for (const r of componentReasons.get(rB) ?? []) mergedReasons.add(r);
    mergedReasons.add(reason);
    componentReasons.set(rA, mergedReasons);
    componentReasons.delete(rB);
  };

  // Pass 1: Phone matches (highest confidence)
  for (let i = 0; i < customers.length; i += 1) {
    for (let j = i + 1; j < customers.length; j += 1) {
      const reason = getCustomerMatchReason(customers[i], customers[j], {
        allowSameChannelNameMatch: false,
      });
      if (reason === 'Same phone number') {
        tryUnion(i, j, reason);
      }
    }
  }

  // Pass 2: Handle matches
  for (let i = 0; i < customers.length; i += 1) {
    for (let j = i + 1; j < customers.length; j += 1) {
      const reason = getCustomerMatchReason(customers[i], customers[j], {
        allowSameChannelNameMatch: false,
      });
      if (reason && reason !== 'Same phone number') {
        tryUnion(i, j, reason);
      }
    }
  }

  // Pass 3: Same-channel full name when at least one handle is fallback/non-Meta
  for (let i = 0; i < customers.length; i += 1) {
    for (let j = i + 1; j < customers.length; j += 1) {
      const reason = getCustomerMatchReason(customers[i], customers[j], {
        allowSameChannelNameMatch: true,
      });
      if (reason === 'Same channel & name') {
        tryUnion(i, j, reason);
      }
    }
  }

  const groups: DuplicateCustomerGroup[] = [];
  for (const [rootIdx, memberIndices] of componentMembers.entries()) {
    if (memberIndices.length < 2) continue;
    const members = memberIndices
      .map((idx) => customers[idx])
      .sort((a, b) => scorePrimaryCustomer(b) - scorePrimaryCustomer(a));
    const [primary, ...duplicates] = members;
    const reasons = Array.from(componentReasons.get(rootIdx) ?? []);
    groups.push({
      id: primary.id,
      primary,
      duplicates,
      reason: reasons.join(' · ') || 'Duplicate profile',
    });
  }

  return groups;
}
