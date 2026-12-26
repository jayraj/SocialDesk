import type { CurrencyCode } from '../types/socialdesk.ts';

export function sanitizeSafeHttpUrl(raw?: string, maxLen = 400): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, maxLen);
    }
  } catch {
    return '';
  }
  return '';
}

export function buildEffectiveQrPayload(params: {
  paymentQrPayload?: string;
  paymentLinkUrl?: string;
  fallbackPayPageUrl?: string;
  amount?: number;
  currency?: CurrencyCode;
  orderNumber?: string;
  storeName?: string;
}): string {
  const rawQr = (params.paymentQrPayload ?? '').trim();
  if (rawQr) {
    if (/^upi:\/\/pay/i.test(rawQr)) {
      try {
        const upiUrl = new URL(rawQr);
        if (!upiUrl.searchParams.get('am') && params.amount && params.amount > 0) {
          upiUrl.searchParams.set('am', params.amount.toFixed(2));
        }
        if (!upiUrl.searchParams.get('cu') && params.currency) {
          upiUrl.searchParams.set('cu', params.currency);
        }
        if (!upiUrl.searchParams.get('tn') && params.orderNumber) {
          upiUrl.searchParams.set('tn', params.orderNumber);
        }
        if (!upiUrl.searchParams.get('pn') && params.storeName) {
          upiUrl.searchParams.set('pn', params.storeName.slice(0, 40));
        }
        return upiUrl.toString().slice(0, 600);
      } catch {
        return rawQr.slice(0, 600);
      }
    }
    return rawQr.slice(0, 600);
  }

  const safeLink = sanitizeSafeHttpUrl(params.paymentLinkUrl);
  if (safeLink) return safeLink.slice(0, 600);

  return (params.fallbackPayPageUrl ?? '').trim().slice(0, 600);
}

export function buildHostedPayPageUrl(params: {
  origin: string;
  storeName: string;
  orderNumber: string;
  amount: number;
  currency: CurrencyCode;
  paymentLabel?: string;
  paymentLinkUrl?: string;
  paymentQrPayload?: string;
  paymentInstructions?: string;
}): string {
  const search = new URLSearchParams();
  search.set('store', params.storeName.slice(0, 60));
  search.set('order', params.orderNumber.slice(0, 32));
  search.set('amount', params.amount.toFixed(2));
  search.set('currency', params.currency);
  if (params.paymentLabel?.trim()) {
    search.set('label', params.paymentLabel.trim().slice(0, 60));
  }
  const safeLink = sanitizeSafeHttpUrl(params.paymentLinkUrl);
  if (safeLink) {
    search.set('link', safeLink);
  }
  if (params.paymentQrPayload?.trim()) {
    search.set('qr', params.paymentQrPayload.trim().slice(0, 600));
  }
  if (params.paymentInstructions?.trim()) {
    search.set('note', params.paymentInstructions.trim().slice(0, 200));
  }

  const base = params.origin.replace(/\/$/, '');
  return `${base}/pay?${search.toString()}`.slice(0, 1380);
}

export function buildQrPngEndpointUrl(origin: string, qrData: string): string {
  const clean = qrData.trim().slice(0, 600);
  if (!clean) return '';
  const base = origin.replace(/\/$/, '');
  return `${base}/api/pay/qr.png?data=${encodeURIComponent(clean)}`;
}

export function buildProductCheckoutUrl(params: {
  origin?: string;
  storeId: string;
  productId: string;
  variant?: string;
  conversationId?: string;
  channel?: string;
}): string {
  const cleanStoreId = params.storeId.trim();
  const cleanProductId = params.productId.trim();
  if (!cleanStoreId || !cleanProductId) return '';

  const base = (params.origin ?? '').replace(/\/$/, '');
  const search = new URLSearchParams();
  if (params.variant?.trim()) {
    search.set('v', params.variant.trim().slice(0, 80));
  }
  if (params.conversationId?.trim()) {
    search.set('c', params.conversationId.trim().slice(0, 128));
  }
  if (params.channel?.trim()) {
    search.set('ch', params.channel.trim().slice(0, 20));
  }
  const qs = search.toString();
  const path = `/buy/${encodeURIComponent(cleanStoreId)}/${encodeURIComponent(cleanProductId)}`;
  return `${base}${path}${qs ? `?${qs}` : ''}`;
}

export function buildShopStorefrontUrl(params: {
  origin?: string;
  storeId: string;
}): string {
  const cleanStoreId = params.storeId.trim();
  if (!cleanStoreId) return '';
  const base = (params.origin ?? '').replace(/\/$/, '');
  return `${base}/shop/${encodeURIComponent(cleanStoreId)}`;
}

