import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  Minus,
  Package,
  Plus,
  ShieldCheck,
  ShoppingBag,
  Truck,
} from 'lucide-react';
import { QrCodePreview } from './QrCodePreview';
import {
  CurrencyCode,
  DeliveryZone,
  OrderPaymentMethod,
  Product,
  PublicStorefront,
  SocialChannel,
} from '../types/socialdesk';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../firebase';
import {
  fetchPublicProductCheckoutData,
  submitGuestProductCheckout,
} from '../services/storeService';
import { deliveryZoneLabel, formatMoney } from '../utils/formatters';
import {
  buildEffectiveQrPayload,
  buildQrPngEndpointUrl,
  sanitizeSafeHttpUrl,
} from '../utils/paymentQr';
import {
  combineOptionSelection,
  parseColorToken,
  resolveColorSwatchFromOption,
  sanitizeColorsList,
  splitInitialOption,
} from '../utils/productColors';
import {
  computeEffectiveShippingFee,
  computeFreeShippingNudge,
} from '../utils/shippingThreshold';

const BUYER_PROFILE_STORAGE_KEY = 'socialdesk_buyer_profile_v1';

interface SavedBuyerProfile {
  customerPhone: string;
  customerName: string;
  shippingAddress: string;
  deliveryZone?: DeliveryZone;
  paymentMethod?: OrderPaymentMethod;
}

function getOrCreateCheckoutDraftId(storeId: string, productId: string): string {
  if (typeof window === 'undefined' || !storeId || !productId) return '';
  const storageKey = `socialdesk_draft_${storeId}_${productId}`;
  try {
    const existing = window.sessionStorage.getItem(storageKey);
    if (existing && /^[a-zA-Z0-9_-]{8,80}$/.test(existing)) {
      return existing;
    }
    const rawId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `dr_${crypto.randomUUID().replace(/-/g, '')}`
        : `dr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`;
    const safeId = rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
    window.sessionStorage.setItem(storageKey, safeId);
    return safeId;
  } catch {
    return '';
  }
}

function clearCheckoutDraftId(storeId: string, productId: string): void {
  if (typeof window === 'undefined' || !storeId || !productId) return;
  try {
    window.sessionStorage.removeItem(`socialdesk_draft_${storeId}_${productId}`);
  } catch {
    // ignore storage failures
  }
}

function markCheckoutDraftComplete(storeId: string, productId: string): void {
  if (typeof window === 'undefined' || !storeId || !productId) return;
  let draftId = '';
  try {
    draftId = window.sessionStorage.getItem(`socialdesk_draft_${storeId}_${productId}`) || '';
  } catch {
    draftId = '';
  }
  clearCheckoutDraftId(storeId, productId);
  if (!draftId || !/^[a-zA-Z0-9_-]{8,80}$/.test(draftId)) return;
  void fetch('/api/checkout-drafts/complete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ storeId, draftId }),
  }).catch(() => undefined);
}

function loadSavedBuyerProfile(): SavedBuyerProfile | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(BUYER_PROFILE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SavedBuyerProfile>;
    const customerPhone = typeof parsed.customerPhone === 'string' ? parsed.customerPhone.slice(0, 32) : '';
    const customerName = typeof parsed.customerName === 'string' ? parsed.customerName.slice(0, 100) : '';
    const shippingAddress = typeof parsed.shippingAddress === 'string' ? parsed.shippingAddress.slice(0, 300) : '';
    if (!customerPhone && !customerName && !shippingAddress) return null;
    const deliveryZone: DeliveryZone | undefined =
      parsed.deliveryZone === 'inside_valley' ||
      parsed.deliveryZone === 'outside_valley' ||
      parsed.deliveryZone === 'pickup'
        ? parsed.deliveryZone
        : undefined;
    const paymentMethod: OrderPaymentMethod | undefined =
      parsed.paymentMethod === 'esewa' ||
      parsed.paymentMethod === 'khalti' ||
      parsed.paymentMethod === 'qr_prepaid' ||
      parsed.paymentMethod === 'cod'
        ? parsed.paymentMethod
        : undefined;
    return { customerPhone, customerName, shippingAddress, deliveryZone, paymentMethod };
  } catch {
    return null;
  }
}

function saveBuyerProfile(profile: SavedBuyerProfile): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(BUYER_PROFILE_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore storage quota / privacy mode failures
  }
}

interface ParsedBuyRoute {
  storeId: string;
  productId: string;
  initialVariant: string;
  conversationId: string;
  channel: SocialChannel | 'web';
  esewaStatus: 'success' | 'failure' | '';
  esewaData: string;
  esewaFailedTx: string;
  khaltiReturn: boolean;
  khaltiPidx: string;
  khaltiStatus: string;
  khaltiTxId: string;
}

function parseBuyRouteFromLocation(): ParsedBuyRoute {
  if (typeof window === 'undefined') {
    return {
      storeId: '',
      productId: '',
      initialVariant: '',
      conversationId: '',
      channel: 'web',
      esewaStatus: '',
      esewaData: '',
      esewaFailedTx: '',
      khaltiReturn: false,
      khaltiPidx: '',
      khaltiStatus: '',
      khaltiTxId: '',
    };
  }
  const pathname = window.location.pathname;
  const normalizedSearch = window.location.search.replace(/\?(data|tx|esewa|khalti|pidx)=/gi, '&$1=');
  const search = new URLSearchParams(normalizedSearch.startsWith('?') ? normalizedSearch : `?${normalizedSearch}`);

  let storeId = '';
  let productId = '';
  const pathMatch = pathname.match(/^\/buy\/([^/]+)\/([^/?#]+)\/?$/i);
  if (pathMatch) {
    try {
      storeId = decodeURIComponent(pathMatch[1]).trim();
      productId = decodeURIComponent(pathMatch[2]).trim();
    } catch {
      storeId = pathMatch[1].trim();
      productId = pathMatch[2].trim();
    }
  } else {
    storeId = (search.get('s') || search.get('storeId') || '').trim();
    productId = (search.get('p') || search.get('productId') || '').trim();
  }

  const rawCh = (search.get('ch') || '').trim().toLowerCase();
  const channel: SocialChannel | 'web' =
    rawCh === 'facebook' || rawCh === 'instagram' || rawCh === 'whatsapp'
      ? rawCh
      : 'web';

  const rawEsewa = (search.get('esewa') || '').trim().toLowerCase();
  const esewaStatus: 'success' | 'failure' | '' =
    rawEsewa === 'success' || rawEsewa === 'failure' ? rawEsewa : '';

  const rawKhalti = (search.get('khalti') || '').trim().toLowerCase();
  const khaltiPidx = (search.get('pidx') || '').trim();

  return {
    storeId,
    productId,
    initialVariant: (search.get('v') || '').trim().slice(0, 80),
    conversationId: (search.get('c') || '').trim().slice(0, 128),
    channel,
    esewaStatus,
    esewaData: (search.get('data') || '').trim(),
    esewaFailedTx: (search.get('tx') || '').trim(),
    khaltiReturn: rawKhalti === 'return' || Boolean(khaltiPidx),
    khaltiPidx,
    khaltiStatus: (search.get('status') || '').trim(),
    khaltiTxId: (search.get('transaction_id') || search.get('txnId') || '').trim(),
  };
}

interface ReceiptState {
  submissionCode: string;
  productName: string;
  productSku?: string;
  selectedVariant?: string;
  qty: number;
  unitPrice: number;
  shippingFee: number;
  total: number;
  currency: CurrencyCode;
  deliveryZone: DeliveryZone;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  paymentMethod: OrderPaymentMethod;
  paymentReference?: string;
}

interface SavedEsewaDraft {
  productId: string;
  productName: string;
  productSku?: string;
  selectedVariant?: string;
  qty: number;
  unitPrice: number;
  shippingFee: number;
  total: number;
  currency: CurrencyCode;
  deliveryZone: DeliveryZone;
  customerName: string;
  customerPhone: string;
  shippingAddress: string;
  conversationId?: string;
  channel: SocialChannel | 'web';
}

export const ProductCheckoutPage: React.FC = () => {
  const route = useMemo(() => parseBuyRouteFromLocation(), []);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [storefront, setStorefront] = useState<PublicStorefront | null>(null);
  const [product, setProduct] = useState<Product | null>(null);
  const [imageBroken, setImageBroken] = useState(false);

  const [selectedColor, setSelectedColor] = useState('');
  const [selectedVariant, setSelectedVariant] = useState('');
  const [qty, setQty] = useState(1);
  const [deliveryZone, setDeliveryZone] = useState<DeliveryZone>('inside_valley');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<OrderPaymentMethod>('qr_prepaid');
  const [paymentReference, setPaymentReference] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [verifyingEsewa, setVerifyingEsewa] = useState(false);
  const [verifyingKhalti, setVerifyingKhalti] = useState(false);
  const [khaltiRedirectUrl, setKhaltiRedirectUrl] = useState('');
  const [esewaRedirect, setEsewaRedirect] = useState<{
    formUrl: string;
    fields: Record<string, string>;
  } | null>(null);
  const [submitError, setSubmitError] = useState('');
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [receipt, setReceipt] = useState<ReceiptState | null>(null);
  const [isOwnerPreview, setIsOwnerPreview] = useState(false);
  const [restoredSavedProfile, setRestoredSavedProfile] = useState(false);
  const buyerProfileLoadedRef = React.useRef(false);
  const lastDraftSignatureRef = React.useRef('');
  const draftIdRef = React.useRef('');

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (currentUser) => {
      setIsOwnerPreview(Boolean(currentUser && route.storeId && currentUser.uid === route.storeId));
    });
    return () => unsubscribe();
  }, [route.storeId]);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      if (!route.storeId || !route.productId) {
        setLoadError('This checkout link is incomplete. Please request a fresh product link from the shop.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError('');
      try {
        const res = await fetchPublicProductCheckoutData(route.storeId, route.productId);
        if (cancelled) return;
        setStorefront(res.storefront);
        setProduct(res.product);
        if (!route.esewaStatus && !route.khaltiReturn) {
          const hasQr = Boolean(
            res.storefront?.paymentQrPayload?.trim() ||
              sanitizeSafeHttpUrl(res.storefront?.paymentLinkUrl ?? '')
          );
          const savedProfile = !buyerProfileLoadedRef.current ? loadSavedBuyerProfile() : null;
          if (!buyerProfileLoadedRef.current) {
            buyerProfileLoadedRef.current = true;
            if (savedProfile) {
              setCustomerPhone((prev) => prev || savedProfile.customerPhone);
              setCustomerName((prev) => prev || savedProfile.customerName);
              setShippingAddress((prev) => prev || savedProfile.shippingAddress);
              if (savedProfile.deliveryZone) {
                setDeliveryZone(savedProfile.deliveryZone);
              }
              setRestoredSavedProfile(true);
            }
          }

          const isPreferredEnabled = (method?: OrderPaymentMethod): method is OrderPaymentMethod => {
            if (method === 'esewa') return Boolean(res.storefront?.esewaEnabled);
            if (method === 'khalti') return Boolean(res.storefront?.khaltiEnabled);
            if (method === 'qr_prepaid') return hasQr;
            if (method === 'cod') return res.storefront?.codEnabled !== false;
            return false;
          };

          if (savedProfile?.paymentMethod && isPreferredEnabled(savedProfile.paymentMethod)) {
            setPaymentMethod(savedProfile.paymentMethod);
          } else if (res.storefront?.esewaEnabled) {
            setPaymentMethod('esewa');
          } else if (res.storefront?.khaltiEnabled) {
            setPaymentMethod('khalti');
          } else if (hasQr) {
            setPaymentMethod('qr_prepaid');
          } else if (res.storefront?.codEnabled !== false) {
            setPaymentMethod('cod');
          } else {
            setPaymentMethod('qr_prepaid');
          }
        }
        if (!res.product) {
          setLoadError('This product is no longer available.');
        } else {
          const colors = sanitizeColorsList(res.product.colors);
          const variants = (res.product.variants ?? []).filter(Boolean);
          const split = splitInitialOption(route.initialVariant, colors, variants);
          setSelectedColor(split.color);
          setSelectedVariant(split.variant);
        }
      } catch {
        if (!cancelled) {
          setLoadError('Unable to load product checkout details right now. Please refresh.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [route.storeId, route.productId, route.initialVariant, route.esewaStatus, route.khaltiReturn]);

  // Verify returning eSewa ePay v2 redirect
  useEffect(() => {
    if (loading || !route.storeId || (!route.esewaData && route.esewaStatus !== 'failure')) {
      return;
    }
    let cancelled = false;

    const cleanReturnQuery = () => {
      if (typeof window === 'undefined') return;
      const cleanUrl = `${window.location.origin}/buy/${encodeURIComponent(route.storeId)}/${encodeURIComponent(route.productId)}`;
      window.history.replaceState({}, '', cleanUrl);
    };

    if (route.esewaStatus === 'failure' && !route.esewaData) {
      if (route.esewaFailedTx && typeof window !== 'undefined') {
        try {
          const rawDraft = window.sessionStorage.getItem(`esewa_draft_${route.esewaFailedTx}`);
          if (rawDraft) {
            const d = JSON.parse(rawDraft) as Partial<SavedEsewaDraft>;
            if (d.selectedVariant) {
              const split = splitInitialOption(
                d.selectedVariant,
                sanitizeColorsList(product?.colors),
                (product?.variants ?? []).filter(Boolean)
              );
              setSelectedColor(split.color);
              setSelectedVariant(split.variant);
            }
            if (d.qty) setQty(Math.max(1, d.qty));
            if (d.deliveryZone) setDeliveryZone(d.deliveryZone);
            if (d.customerName) setCustomerName(d.customerName);
            if (d.customerPhone) setCustomerPhone(d.customerPhone);
            if (d.shippingAddress) setShippingAddress(d.shippingAddress);
          }
        } catch {
          // ignore restore failure
        }
      }
      setPaymentMethod('esewa');
      setSubmitError('eSewa payment was cancelled or failed. You can try again or choose another payment method.');
      cleanReturnQuery();
      return;
    }

    const verifyAndRecord = async () => {
      setVerifyingEsewa(true);
      setSubmitError('');
      try {
        let fallbackTx = '';
        try {
          fallbackTx = window.sessionStorage.getItem('esewa_last_tx') || '';
        } catch {
          fallbackTx = '';
        }

        const res = await fetch('/api/esewa/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: route.storeId,
            data: route.esewaData,
            transactionUuid: fallbackTx,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          verified?: boolean;
          transactionUuid?: string;
          transactionCode?: string;
          totalAmount?: number;
          draft?: SavedEsewaDraft | null;
          error?: string;
        };

        if (cancelled) return;

        if (!res.ok || !data.verified || !data.transactionUuid) {
          setPaymentMethod('esewa');
          setSubmitError(
            data.error || 'Could not verify eSewa payment. Please contact the shop if money was deducted.'
          );
          cleanReturnQuery();
          return;
        }

        const txUuid = data.transactionUuid;
        const txCode = data.transactionCode || txUuid;

        // Avoid duplicate submission if user already submitted this exact eSewa tx in this session
        try {
          const existingReceiptRaw = window.sessionStorage.getItem(`esewa_receipt_${txUuid}`);
          if (existingReceiptRaw) {
            setReceipt(JSON.parse(existingReceiptRaw) as ReceiptState);
            cleanReturnQuery();
            return;
          }
        } catch {
          // continue normally
        }

        let localDraft: SavedEsewaDraft | null = null;
        try {
          const rawDraft = window.sessionStorage.getItem(`esewa_draft_${txUuid}`);
          if (rawDraft) localDraft = JSON.parse(rawDraft) as SavedEsewaDraft;
        } catch {
          localDraft = null;
        }

        const draft = localDraft || data.draft;
        if (!draft) {
          setSubmitError(
            `Payment verified (${txCode}), but order details expired. Please contact the shop with Ref: ${txCode}.`
          );
          cleanReturnQuery();
          return;
        }

        const submission = await submitGuestProductCheckout(route.storeId, {
          productId: draft.productId || route.productId,
          productName: draft.productName || product?.name || 'Product',
          productSku: draft.productSku || product?.sku,
          selectedVariant: draft.selectedVariant,
          qty: draft.qty,
          unitPrice: draft.unitPrice,
          shippingFee: draft.shippingFee,
          total: draft.total,
          currency: (draft.currency as CurrencyCode) || storefront?.currency || 'NPR',
          deliveryZone: draft.deliveryZone,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          shippingAddress: draft.shippingAddress,
          paymentMethod: 'esewa',
          paymentReference: `eSewa ${txCode}`,
          gatewayTransactionUuid: txUuid,
          conversationId: draft.conversationId || route.conversationId || undefined,
          channel: draft.channel || route.channel,
        });

        void fetch('/api/push/notify-checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: route.storeId,
            submissionCode: submission.submissionCode,
            customerName: draft.customerName,
            productName: draft.productName || product?.name || 'Product',
            paymentMethod: 'esewa',
            qty: draft.qty,
          }),
        }).catch(() => undefined);

        markCheckoutDraftComplete(route.storeId, route.productId);

        if (cancelled) return;

        const nextReceipt: ReceiptState = {
          submissionCode: submission.submissionCode,
          productName: draft.productName || product?.name || 'Product',
          productSku: draft.productSku || product?.sku,
          selectedVariant: draft.selectedVariant,
          qty: draft.qty,
          unitPrice: draft.unitPrice,
          shippingFee: draft.shippingFee,
          total: draft.total,
          currency: (draft.currency as CurrencyCode) || storefront?.currency || 'NPR',
          deliveryZone: draft.deliveryZone,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          shippingAddress: draft.shippingAddress,
          paymentMethod: 'esewa',
          paymentReference: `eSewa ${txCode}`,
        };

        try {
          window.sessionStorage.setItem(`esewa_receipt_${txUuid}`, JSON.stringify(nextReceipt));
        } catch {
          // ignore storage quota errors
        }

        setReceipt(nextReceipt);
        cleanReturnQuery();
      } catch (err: unknown) {
        if (!cancelled) {
          setSubmitError(
            err instanceof Error
              ? err.message
              : 'Network error verifying eSewa payment.'
          );
          cleanReturnQuery();
        }
      } finally {
        if (!cancelled) setVerifyingEsewa(false);
      }
    };

    void verifyAndRecord();
    return () => {
      cancelled = true;
    };
  }, [
    loading,
    route.storeId,
    route.productId,
    route.esewaData,
    route.esewaStatus,
    route.esewaFailedTx,
    route.conversationId,
    route.channel,
    product?.name,
    product?.sku,
    storefront?.currency,
  ]);

  // Handle Khalti return callback (server-to-server lookup verification)
  useEffect(() => {
    if (!route.khaltiReturn || loading) return;
    let cancelled = false;

    const cleanKhaltiQuery = () => {
      try {
        const cleanUrl = new URL(window.location.href);
        ['khalti', 'pidx', 'transaction_id', 'tidx', 'txnId', 'amount', 'total_amount', 'mobile', 'status', 'purchase_order_id', 'purchase_order_name'].forEach((k) =>
          cleanUrl.searchParams.delete(k)
        );
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
      } catch {
        // ignore history API failures
      }
    };

    const restoreKhaltiDraft = (pidx: string) => {
      if (!pidx) return;
      try {
        const raw = window.sessionStorage.getItem(`khalti_draft_${pidx}`);
        if (raw) {
          const d = JSON.parse(raw) as SavedEsewaDraft;
          if (d.selectedVariant) {
            const split = splitInitialOption(
              d.selectedVariant,
              sanitizeColorsList(product?.colors),
              (product?.variants ?? []).filter(Boolean)
            );
            setSelectedColor(split.color);
            setSelectedVariant(split.variant);
          }
          if (d.qty) setQty(Math.max(1, d.qty));
          if (d.deliveryZone) setDeliveryZone(d.deliveryZone);
          if (d.customerName) setCustomerName(d.customerName);
          if (d.customerPhone) setCustomerPhone(d.customerPhone);
          if (d.shippingAddress) setShippingAddress(d.shippingAddress);
        }
      } catch {
        // ignore restore failure
      }
    };

    const verifyAndRecordKhalti = async () => {
      let pidx = route.khaltiPidx;
      if (!pidx) {
        try {
          pidx = window.sessionStorage.getItem('khalti_last_pidx') || '';
        } catch {
          pidx = '';
        }
      }
      if (!pidx) {
        setPaymentMethod('khalti');
        setSubmitError('Missing Khalti payment reference (pidx). You can try again or choose another payment method.');
        cleanKhaltiQuery();
        return;
      }

      const lowerStatus = route.khaltiStatus.toLowerCase();
      if (lowerStatus === 'user canceled' || lowerStatus === 'expired') {
        restoreKhaltiDraft(pidx);
        setPaymentMethod('khalti');
        setSubmitError('Khalti payment was cancelled or expired. You can try again or choose another payment method.');
        cleanKhaltiQuery();
        return;
      }

      setVerifyingKhalti(true);
      setSubmitError('');
      try {
        const res = await fetch('/api/khalti/verify', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ storeId: route.storeId, pidx }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          verified?: boolean;
          pidx?: string;
          transactionId?: string;
          totalAmount?: number;
          draft?: SavedEsewaDraft | null;
          error?: string;
        };

        if (cancelled) return;

        if (!res.ok || !data.verified || !data.pidx) {
          restoreKhaltiDraft(pidx);
          setPaymentMethod('khalti');
          setSubmitError(
            data.error || 'Could not verify Khalti payment. Please contact the shop if money was deducted.'
          );
          cleanKhaltiQuery();
          return;
        }

        const verifiedPidx = data.pidx;
        const txRef = data.transactionId || verifiedPidx;

        try {
          const existingReceiptRaw = window.sessionStorage.getItem(`khalti_receipt_${verifiedPidx}`);
          if (existingReceiptRaw) {
            setReceipt(JSON.parse(existingReceiptRaw) as ReceiptState);
            cleanKhaltiQuery();
            return;
          }
        } catch {
          // continue normally
        }

        let localDraft: SavedEsewaDraft | null = null;
        try {
          const rawDraft = window.sessionStorage.getItem(`khalti_draft_${verifiedPidx}`);
          if (rawDraft) localDraft = JSON.parse(rawDraft) as SavedEsewaDraft;
        } catch {
          localDraft = null;
        }

        const draft = localDraft || data.draft;
        if (!draft) {
          setSubmitError(
            `Khalti payment verified (${txRef}), but order details expired. Please contact the shop with Ref: ${txRef}.`
          );
          cleanKhaltiQuery();
          return;
        }

        const submission = await submitGuestProductCheckout(route.storeId, {
          productId: draft.productId || route.productId,
          productName: draft.productName || product?.name || 'Product',
          productSku: draft.productSku || product?.sku,
          selectedVariant: draft.selectedVariant,
          qty: draft.qty,
          unitPrice: draft.unitPrice,
          shippingFee: draft.shippingFee,
          total: draft.total,
          currency: (draft.currency as CurrencyCode) || storefront?.currency || 'NPR',
          deliveryZone: draft.deliveryZone,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          shippingAddress: draft.shippingAddress,
          paymentMethod: 'khalti',
          paymentReference: `Khalti ${txRef}`,
          gatewayTransactionUuid: verifiedPidx,
          conversationId: draft.conversationId || route.conversationId || undefined,
          channel: draft.channel || route.channel,
        });

        void fetch('/api/push/notify-checkout', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: route.storeId,
            submissionCode: submission.submissionCode,
            customerName: draft.customerName,
            productName: draft.productName || product?.name || 'Product',
            paymentMethod: 'khalti',
            qty: draft.qty,
          }),
        }).catch(() => undefined);

        markCheckoutDraftComplete(route.storeId, route.productId);

        if (cancelled) return;

        const nextReceipt: ReceiptState = {
          submissionCode: submission.submissionCode,
          productName: draft.productName || product?.name || 'Product',
          productSku: draft.productSku || product?.sku,
          selectedVariant: draft.selectedVariant,
          qty: draft.qty,
          unitPrice: draft.unitPrice,
          shippingFee: draft.shippingFee,
          total: draft.total,
          currency: (draft.currency as CurrencyCode) || storefront?.currency || 'NPR',
          deliveryZone: draft.deliveryZone,
          customerName: draft.customerName,
          customerPhone: draft.customerPhone,
          shippingAddress: draft.shippingAddress,
          paymentMethod: 'khalti',
          paymentReference: `Khalti ${txRef}`,
        };

        try {
          window.sessionStorage.setItem(`khalti_receipt_${verifiedPidx}`, JSON.stringify(nextReceipt));
        } catch {
          // ignore storage quota errors
        }

        setReceipt(nextReceipt);
        cleanKhaltiQuery();
      } catch (err: unknown) {
        if (!cancelled) {
          setSubmitError(
            err instanceof Error ? err.message : 'Network error verifying Khalti payment.'
          );
          cleanKhaltiQuery();
        }
      } finally {
        if (!cancelled) setVerifyingKhalti(false);
      }
    };

    void verifyAndRecordKhalti();
    return () => {
      cancelled = true;
    };
  }, [
    loading,
    route.storeId,
    route.productId,
    route.khaltiReturn,
    route.khaltiPidx,
    route.khaltiStatus,
    route.conversationId,
    route.channel,
    product?.name,
    product?.sku,
    storefront?.currency,
  ]);

  const currency: CurrencyCode = storefront?.currency ?? 'USD';
  const storeName = storefront?.storeName?.trim() || 'Online Store';
  const codEnabled = storefront?.codEnabled !== false;
  const esewaEnabled = Boolean(storefront?.esewaEnabled);
  const khaltiEnabled = Boolean(storefront?.khaltiEnabled);
  const insideFee = Math.max(0, Number(storefront?.shippingFee ?? 0));
  const outsideFee = Math.max(0, Number(storefront?.outsideValleyShippingFee ?? insideFee));

  const paymentMethodsList = useMemo(() => {
    const methods: string[] = [];
    if (storefront?.esewaEnabled) methods.push('eSewa');
    if (storefront?.khaltiEnabled) methods.push('Khalti');
    if (storefront?.paymentQrPayload?.trim() || storefront?.paymentLinkUrl?.trim()) {
      methods.push(storefront.paymentLabel?.trim() || 'QR Pay');
    }
    if (storefront?.codEnabled !== false) methods.push('Cash on Delivery');
    return methods;
  }, [storefront]);

  const freeShippingThreshold = Math.max(0, Number(storefront?.freeShippingThreshold ?? 0));
  const unitPrice = Math.max(0, Number(product?.price ?? 0));
  const subtotal = unitPrice * qty;
  const maxQty = product && product.stock > 0 ? Math.min(100, product.stock) : 1;

  const shippingCalc = useMemo(
    () =>
      computeEffectiveShippingFee({
        deliveryZone,
        insideFee,
        outsideFee,
        subtotal,
        freeShippingThreshold,
      }),
    [deliveryZone, insideFee, outsideFee, subtotal, freeShippingThreshold]
  );

  const effectiveShippingFee = shippingCalc.effectiveFee;
  const total = subtotal + effectiveShippingFee;

  const freeShippingNudge = useMemo(
    () =>
      computeFreeShippingNudge({
        deliveryZone,
        insideFee,
        outsideFee,
        unitPrice,
        qty,
        maxQty,
        freeShippingThreshold,
        currency,
      }),
    [deliveryZone, insideFee, outsideFee, unitPrice, qty, maxQty, freeShippingThreshold, currency]
  );

  const isOutOfStock = !product || product.stock <= 0;
  const isPaused = Boolean(product && product.stock > 0 && !product.active);
  const isAvailable = Boolean(product && product.active && product.stock > 0);

  // Persist buyer profile for frictionless repeat one-product checkouts
  useEffect(() => {
    if (!buyerProfileLoadedRef.current) return;
    if (!customerPhone.trim() && !customerName.trim() && !shippingAddress.trim()) return;
    const timer = window.setTimeout(() => {
      saveBuyerProfile({
        customerPhone: customerPhone.slice(0, 32),
        customerName: customerName.slice(0, 100),
        shippingAddress: shippingAddress.slice(0, 300),
        deliveryZone,
        paymentMethod,
      });
    }, 350);
    return () => window.clearTimeout(timer);
  }, [customerPhone, customerName, shippingAddress, deliveryZone, paymentMethod]);

  // Debounced abandoned checkout beacon (only fires once buyer enters >= 7 phone digits)
  useEffect(() => {
    if (
      loading ||
      verifyingEsewa ||
      verifyingKhalti ||
      receipt ||
      !isAvailable ||
      !product ||
      !route.storeId ||
      !route.productId
    ) {
      return;
    }
    const phoneDigits = customerPhone.replace(/\D/g, '');
    if (phoneDigits.length < 7) return;

    if (!draftIdRef.current) {
      draftIdRef.current = getOrCreateCheckoutDraftId(route.storeId, route.productId);
    }
    const draftId = draftIdRef.current;
    if (!draftId) return;

    const combinedOpt = combineOptionSelection(selectedColor, selectedVariant);
    const payload = {
      storeId: route.storeId,
      productId: route.productId,
      draftId,
      productName: product.name,
      selectedVariant: combinedOpt || undefined,
      qty,
      total,
      currency,
      deliveryZone,
      customerName: customerName.trim(),
      customerPhone: customerPhone.trim(),
      shippingAddress: shippingAddress.trim(),
      channel: route.channel,
    };
    const signature = JSON.stringify(payload);
    if (signature === lastDraftSignatureRef.current) return;

    const timer = window.setTimeout(() => {
      lastDraftSignatureRef.current = signature;
      void fetch('/api/checkout-drafts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: signature,
      }).catch(() => undefined);
    }, 2500);

    return () => window.clearTimeout(timer);
  }, [
    loading,
    verifyingEsewa,
    verifyingKhalti,
    receipt,
    isAvailable,
    product,
    route.storeId,
    route.productId,
    route.channel,
    selectedColor,
    selectedVariant,
    qty,
    total,
    currency,
    deliveryZone,
    customerName,
    customerPhone,
    shippingAddress,
  ]);

  const safePaymentLink = sanitizeSafeHttpUrl(storefront?.paymentLinkUrl ?? '');
  const qrValue = useMemo(() => {
    return buildEffectiveQrPayload({
      paymentQrPayload: storefront?.paymentQrPayload,
      paymentLinkUrl: safePaymentLink,
      fallbackPayPageUrl: typeof window !== 'undefined' ? window.location.href : '',
      amount: total,
      currency,
      orderNumber: product?.sku || product?.id?.slice(0, 8) || 'CHECKOUT',
      storeName,
    });
  }, [storefront?.paymentQrPayload, safePaymentLink, total, currency, product?.sku, product?.id, storeName]);

  const qrPngUrl = useMemo(() => {
    if (typeof window === 'undefined' || !qrValue) return '';
    return buildQrPngEndpointUrl(window.location.origin, qrValue);
  }, [qrValue]);

  const handleCopyQr = () => {
    const payload = storefront?.paymentQrPayload?.trim() || safePaymentLink || qrValue;
    if (!payload) return;
    void navigator.clipboard.writeText(payload);
    setCopiedPayload(true);
    window.setTimeout(() => setCopiedPayload(false), 1800);
  };

  const focusField = (fieldId: string) => {
    if (typeof document === 'undefined') return;
    const el = document.getElementById(fieldId);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (typeof (el as HTMLElement).focus === 'function') {
      (el as HTMLElement).focus({ preventScroll: true });
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!product || !isAvailable) return;

    const cleanName = customerName.trim();
    const cleanPhone = customerPhone.trim();
    const cleanAddress = shippingAddress.trim();
    const cleanRef = paymentReference.trim();

    if (!cleanName) {
      setSubmitError('Please enter your full name.');
      focusField('buyer-name');
      return;
    }
    if (cleanPhone.length < 3) {
      setSubmitError('Please enter a valid phone number.');
      focusField('buyer-phone');
      return;
    }
    if (deliveryZone !== 'pickup' && !cleanAddress) {
      setSubmitError('Please enter your delivery address.');
      focusField('buyer-address');
      return;
    }
    if (paymentMethod === 'qr_prepaid' && !cleanRef) {
      setSubmitError('Please enter your payment transaction reference or sender name after paying via QR.');
      focusField('payment-ref');
      return;
    }

    setSubmitError('');
    setSubmitting(true);

    const resolvedAddress =
      deliveryZone === 'pickup'
        ? cleanAddress || `Store Pickup (${storefront?.shopLocation?.trim() || 'Shop Counter'})`
        : cleanAddress;

    const combinedOption = combineOptionSelection(selectedColor, selectedVariant);

    if (paymentMethod === 'esewa') {
      try {
        setEsewaRedirect(null);
        const res = await fetch('/api/esewa/initiate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: route.storeId,
            productId: product.id,
            qty,
            deliveryZone,
            selectedVariant: combinedOption || '',
            customerName: cleanName,
            customerPhone: cleanPhone,
            shippingAddress: resolvedAddress,
            conversationId: route.conversationId || '',
            channel: route.channel,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          transactionUuid?: string;
          formUrl?: string;
          fields?: Record<string, string>;
          error?: string;
        };

        if (!res.ok || !data.ok || !data.formUrl || !data.fields || !data.transactionUuid) {
          setSubmitError(data.error || 'Could not start eSewa payment. Please try again.');
          setSubmitting(false);
          return;
        }

        let hostAllowed = false;
        try {
          const parsed = new URL(data.formUrl);
          const host = parsed.hostname.toLowerCase();
          hostAllowed =
            parsed.protocol === 'https:' && (host === 'esewa.com.np' || host.endsWith('.esewa.com.np'));
        } catch {
          hostAllowed = false;
        }
        if (!hostAllowed) {
          setSubmitError('Unexpected eSewa payment URL blocked for security.');
          setSubmitting(false);
          return;
        }

        const draft: SavedEsewaDraft = {
          productId: product.id,
          productName: product.name,
          productSku: product.sku,
          selectedVariant: combinedOption || undefined,
          qty,
          unitPrice,
          shippingFee: effectiveShippingFee,
          total,
          currency,
          deliveryZone,
          customerName: cleanName,
          customerPhone: cleanPhone,
          shippingAddress: resolvedAddress,
          conversationId: route.conversationId || undefined,
          channel: route.channel,
        };

        try {
          window.sessionStorage.setItem(
            `esewa_draft_${data.transactionUuid}`,
            JSON.stringify(draft)
          );
          window.sessionStorage.setItem('esewa_last_tx', data.transactionUuid);
        } catch {
          // Server session still backs up the draft if sessionStorage is unavailable
        }

        const redirectPayload = { formUrl: data.formUrl, fields: data.fields };
        setEsewaRedirect(redirectPayload);

        let inIframe = false;
        try {
          inIframe = window.self !== window.top;
        } catch {
          inIframe = true;
        }

        if (inIframe) {
          // eSewa blocks iframe embedding (X-Frame-Options); let the buyer open it in a new tab on direct click
          setSubmitting(false);
          return;
        }

        const form = document.createElement('form');
        form.method = 'POST';
        form.action = data.formUrl;
        form.style.display = 'none';
        for (const [key, value] of Object.entries(data.fields)) {
          const input = document.createElement('input');
          input.type = 'hidden';
          input.name = key;
          input.value = String(value);
          form.appendChild(input);
        }
        document.body.appendChild(form);
        form.submit();
        return;
      } catch (err) {
        setSubmitError(
          err instanceof Error ? err.message : 'Unable to reach eSewa gateway right now.'
        );
        setSubmitting(false);
        return;
      }
    }

    if (paymentMethod === 'khalti') {
      try {
        setKhaltiRedirectUrl('');
        const res = await fetch('/api/khalti/initiate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            storeId: route.storeId,
            productId: product.id,
            qty,
            deliveryZone,
            selectedVariant: combinedOption || '',
            customerName: cleanName,
            customerPhone: cleanPhone,
            shippingAddress: resolvedAddress,
            conversationId: route.conversationId || '',
            channel: route.channel,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pidx?: string;
          paymentUrl?: string;
          error?: string;
        };

        if (!res.ok || !data.ok || !data.paymentUrl || !data.pidx) {
          setSubmitError(data.error || 'Could not start Khalti payment. Please try again.');
          setSubmitting(false);
          return;
        }

        const safeUrl = sanitizeSafeHttpUrl(data.paymentUrl);
        if (!safeUrl) {
          setSubmitError('Khalti returned an invalid redirect URL.');
          setSubmitting(false);
          return;
        }

        let hostAllowed = false;
        try {
          const parsed = new URL(safeUrl);
          const host = parsed.hostname.toLowerCase();
          hostAllowed = parsed.protocol === 'https:' && (host === 'khalti.com' || host.endsWith('.khalti.com'));
        } catch {
          hostAllowed = false;
        }
        if (!hostAllowed) {
          setSubmitError('Unexpected Khalti payment URL blocked for security.');
          setSubmitting(false);
          return;
        }

        const draft: SavedEsewaDraft = {
          productId: product.id,
          productName: product.name,
          productSku: product.sku,
          selectedVariant: combinedOption || undefined,
          qty,
          unitPrice,
          shippingFee: effectiveShippingFee,
          total,
          currency,
          deliveryZone,
          customerName: cleanName,
          customerPhone: cleanPhone,
          shippingAddress: resolvedAddress,
          conversationId: route.conversationId || undefined,
          channel: route.channel,
        };

        try {
          window.sessionStorage.setItem(`khalti_draft_${data.pidx}`, JSON.stringify(draft));
          window.sessionStorage.setItem('khalti_last_pidx', data.pidx);
        } catch {
          // Server session still backs up the draft if sessionStorage is unavailable
        }

        setKhaltiRedirectUrl(safeUrl);
        window.location.assign(safeUrl);
        return;
      } catch (err) {
        setSubmitError(
          err instanceof Error ? err.message : 'Unable to reach Khalti gateway right now.'
        );
        setSubmitting(false);
        return;
      }
    }

    try {
      const result = await submitGuestProductCheckout(route.storeId, {
        productId: product.id,
        productName: product.name,
        productSku: product.sku,
        selectedVariant: combinedOption || undefined,
        qty,
        unitPrice,
        shippingFee: effectiveShippingFee,
        total,
        currency,
        deliveryZone,
        customerName: cleanName,
        customerPhone: cleanPhone,
        shippingAddress: resolvedAddress,
        paymentMethod,
        paymentReference: paymentMethod === 'qr_prepaid' ? cleanRef : undefined,
        conversationId: route.conversationId || undefined,
        channel: route.channel,
      });

      void fetch('/api/push/notify-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          storeId: route.storeId,
          submissionCode: result.submissionCode,
          customerName: cleanName,
          productName: product.name,
          paymentMethod,
          qty,
        }),
      }).catch(() => undefined);

      markCheckoutDraftComplete(route.storeId, route.productId);
      draftIdRef.current = '';
      lastDraftSignatureRef.current = '';

      setReceipt({
        submissionCode: result.submissionCode,
        productName: product.name,
        productSku: product.sku,
        selectedVariant: combinedOption || undefined,
        qty,
        unitPrice,
        shippingFee: effectiveShippingFee,
        total,
        currency,
        deliveryZone,
        customerName: cleanName,
        customerPhone: cleanPhone,
        shippingAddress: resolvedAddress,
        paymentMethod,
        paymentReference: paymentMethod === 'qr_prepaid' ? cleanRef : undefined,
      });
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to submit order right now. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const resetReceipt = () => {
    setReceipt(null);
    setPaymentReference('');
    setSubmitError('');
  };

  if (loading || verifyingEsewa || verifyingKhalti) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
        <header className="bg-white border-b border-[#E2E8F0]">
          <div className="max-w-6xl mx-auto px-4 sm:px-6 py-4 flex items-center justify-between gap-4">
            <div className="h-5 w-44 rounded bg-[#E2E8F0] animate-pulse" />
            <div className="h-4 w-48 rounded bg-[#E2E8F0] animate-pulse" />
          </div>
        </header>
        <main className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-10">
          {verifyingEsewa || verifyingKhalti ? (
            <div className="max-w-md mx-auto bg-white border border-[#E2E8F0] rounded-xl p-6 text-center space-y-2">
              <div
                className={`w-8 h-8 mx-auto rounded-full border-2 border-t-transparent animate-spin ${
                  verifyingKhalti ? 'border-[#5C2D91]' : 'border-[#16A34A]'
                }`}
              />
              <div className="font-display text-base font-bold text-[#0F172A]">
                {verifyingKhalti
                  ? 'Verifying your Khalti payment...'
                  : 'Verifying your eSewa payment...'}
              </div>
              <p className="text-xs text-[#64748B]">
                {verifyingKhalti
                  ? 'Confirming transaction status securely with Khalti. Please keep this page open.'
                  : 'Confirming transaction status securely with eSewa. Please keep this page open.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-7 space-y-4">
                <div className="aspect-[4/3] w-full rounded-xl bg-[#E2E8F0] animate-pulse" />
                <div className="h-8 w-2/3 rounded bg-[#E2E8F0] animate-pulse" />
                <div className="h-20 w-full rounded bg-[#E2E8F0] animate-pulse" />
              </div>
              <div className="lg:col-span-5">
                <div className="h-[480px] w-full rounded-xl bg-white border border-[#E2E8F0] animate-pulse" />
              </div>
            </div>
          )}
        </main>
      </div>
    );
  }

  if (loadError || !product) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col items-center justify-center p-4 sm:p-6">
        <main className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-6 text-center space-y-3">
          <div className="w-12 h-12 mx-auto rounded-lg bg-[#F1F5F9] flex items-center justify-center text-[#64748B]">
            <Package className="w-6 h-6" />
          </div>
          <h1 className="font-display text-lg font-bold text-[#0F172A]">
            Product Unavailable
          </h1>
          <p className="text-sm text-[#475569] leading-relaxed">
            {loadError || 'We could not find this product. Please ask the shop for a fresh checkout link.'}
          </p>
          {storefront?.shopLocation?.trim() && (
            <div className="pt-3 border-t border-[#E2E8F0] text-xs text-[#64748B]">
              Shop location: {storefront.shopLocation}
            </div>
          )}
        </main>
      </div>
    );
  }

  const safeProductImage = !imageBroken ? sanitizeSafeHttpUrl(product.imageUrl ?? '', 1000) : '';
  const productColors = sanitizeColorsList(product.colors).map(parseColorToken);
  const variants = (product.variants ?? []).filter(Boolean);
  const combinedSelectionLabel = combineOptionSelection(selectedColor, selectedVariant);
  const safeShopMapUrl = sanitizeSafeHttpUrl(storefront?.shopMapUrl ?? '');
  const hasConfiguredQr = Boolean(storefront?.paymentQrPayload?.trim() || safePaymentLink);
  const showQrPrepaidOption = hasConfiguredQr || (!esewaEnabled && !khaltiEnabled && !codEnabled);
  const paymentOptionCount =
    Number(showQrPrepaidOption) + Number(esewaEnabled) + Number(khaltiEnabled) + Number(codEnabled);

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A]">
      {/* Consolidated Shop Top Bar (non-sticky on mobile to preserve checkout viewport) */}
      <header className="bg-white border-b border-[#E2E8F0] lg:sticky lg:top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2 md:gap-6">
          <div className="flex items-start gap-2.5 min-w-0">
            <ShoppingBag className="w-4 h-4 text-[#2563EB] shrink-0 mt-1" />
            <div className="min-w-0">
              {route.storeId ? (
                <a
                  href={`/shop/${encodeURIComponent(route.storeId)}`}
                  className="font-display text-base sm:text-lg font-semibold text-[#0F172A] hover:text-[#2563EB] transition-colors truncate leading-snug block"
                >
                  {storeName}
                </a>
              ) : (
                <span className="font-display text-base sm:text-lg font-semibold text-[#0F172A] truncate leading-snug block">
                  {storeName}
                </span>
              )}
              {(storefront?.shopLocation?.trim() || safeShopMapUrl) && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#64748B] mt-0.5">
                  {storefront?.shopLocation?.trim() && (
                    <span className="inline-flex items-center gap-1 min-w-0">
                      <MapPin className="w-3 h-3 text-[#64748B] shrink-0" />
                      <span className="truncate">{storefront.shopLocation}</span>
                    </span>
                  )}
                  {safeShopMapUrl && (
                    <>
                      {storefront?.shopLocation?.trim() && (
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      )}
                      <a
                        href={safeShopMapUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="font-medium text-[#2563EB] hover:text-[#1D4ED8] hover:underline whitespace-nowrap"
                      >
                        Open Google Maps ↗
                      </a>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>

          {paymentMethodsList.length > 0 && (
            <div className="text-xs text-[#475569] md:text-right pl-6 md:pl-0 shrink-0">
              <span className="text-[#64748B]">Accepted payments: </span>
              <span className="font-medium text-[#0F172A]">
                {paymentMethodsList.join(' · ')}
              </span>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-5 sm:py-7">
        {receipt ? (
          <section className="max-w-xl mx-auto bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-8 space-y-6">
            <div className="flex items-start gap-3.5 pb-5 border-b border-[#E2E8F0]">
              <CheckCircle2 className="w-7 h-7 text-[#16A34A] shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#64748B]">
                  <span className="font-mono font-semibold text-[#0F172A]">
                    {receipt.submissionCode}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(receipt.submissionCode);
                      setCopiedCode(true);
                      window.setTimeout(() => setCopiedCode(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[#2563EB] hover:underline"
                  >
                    {copiedCode ? (
                      <>
                        <Check className="w-3 h-3 text-[#16A34A]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        <span>Copy code</span>
                      </>
                    )}
                  </button>
                  <span aria-hidden="true">·</span>
                  <span>{storeName}</span>
                </div>
                <h1 className="font-display text-xl font-bold text-[#0F172A] mt-1">
                  {receipt.paymentMethod === 'esewa'
                    ? 'Payment Verified via eSewa'
                    : receipt.paymentMethod === 'khalti'
                      ? 'Payment Verified via Khalti'
                      : receipt.paymentMethod === 'qr_prepaid'
                        ? 'Order & Payment Reference Submitted'
                        : 'Cash on Delivery Order Submitted'}
                </h1>
                <p className="text-sm text-[#475569] mt-1 leading-relaxed">
                  {receipt.paymentMethod === 'esewa'
                    ? 'Your eSewa payment is verified and your order is queued for immediate automatic dispatch confirmation.'
                    : receipt.paymentMethod === 'khalti'
                      ? 'Your Khalti payment is verified and your order is queued for immediate automatic dispatch confirmation.'
                      : receipt.paymentMethod === 'qr_prepaid'
                        ? 'The shop owner will verify your payment reference shortly and send your dispatch confirmation.'
                        : 'The shop owner will review your COD details shortly and confirm dispatch to your phone.'}
                </p>
              </div>
            </div>

            <div className="space-y-3 text-sm">
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#64748B]">Item</span>
                <span className="font-medium text-[#0F172A] text-right inline-flex items-center justify-end gap-1.5 flex-wrap">
                  <span>{receipt.productName}</span>
                  {receipt.selectedVariant && (() => {
                    const swatch = resolveColorSwatchFromOption(
                      receipt.selectedVariant,
                      product.colors
                    );
                    return (
                      <span className="inline-flex items-center gap-1.5">
                        <span aria-hidden="true">·</span>
                        {swatch && (
                          <span
                            className="w-2.5 h-2.5 rounded-full border border-[#CBD5E1] shrink-0"
                            style={{ backgroundColor: swatch.hex }}
                          />
                        )}
                        <span>{receipt.selectedVariant}</span>
                      </span>
                    );
                  })()}
                  <span>× {receipt.qty}</span>
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#64748B]">Customer</span>
                <span className="font-medium text-[#0F172A] text-right">
                  {receipt.customerName} · {receipt.customerPhone}
                </span>
              </div>
              <div className="flex items-start justify-between gap-4">
                <span className="text-[#64748B] shrink-0">Delivery</span>
                <span className="text-[#0F172A] text-right">
                  {deliveryZoneLabel(receipt.deliveryZone)}
                  <span aria-hidden="true" className="mx-1.5">·</span>
                  {receipt.shippingAddress}
                </span>
              </div>
              <div className="flex items-center justify-between gap-4">
                <span className="text-[#64748B]">Payment Method</span>
                <span className="font-medium text-[#0F172A] text-right">
                  {receipt.paymentMethod === 'esewa'
                    ? 'eSewa (Verified)'
                    : receipt.paymentMethod === 'khalti'
                      ? 'Khalti (Verified)'
                      : receipt.paymentMethod === 'qr_prepaid'
                        ? 'QR Prepaid'
                        : 'Cash on Delivery'}
                  {receipt.paymentReference ? ` · ${receipt.paymentReference}` : ''}
                </span>
              </div>
              <div className="pt-3 border-t border-[#E2E8F0] flex items-center justify-between">
                <span className="font-semibold text-[#0F172A]">Total Amount</span>
                <span className="text-lg font-mono tabular-nums font-bold text-[#0F172A]">
                  {formatMoney(receipt.total, receipt.currency)}
                </span>
              </div>
            </div>

            {(storefront?.shopLocation?.trim() || safeShopMapUrl) && (
              <div className="pt-4 border-t border-[#F1F5F9] text-xs text-[#475569] flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#64748B] shrink-0 mt-0.5" />
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {storefront?.shopLocation?.trim() && (
                    <span>
                      <span className="font-semibold text-[#0F172A]">Shop Location: </span>
                      {storefront.shopLocation}
                    </span>
                  )}
                  {safeShopMapUrl && (
                    <a
                      href={safeShopMapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#2563EB] hover:text-[#1D4ED8] hover:underline font-medium"
                    >
                      Open Google Maps ↗
                    </a>
                  )}
                </div>
              </div>
            )}

            <div className="pt-2 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const msg = [
                      `Order ${receipt.submissionCode} — ${storeName}`,
                      `Item: ${receipt.productName}${receipt.selectedVariant ? ` (${receipt.selectedVariant})` : ''} × ${receipt.qty}`,
                      `Total: ${formatMoney(receipt.total, receipt.currency)}`,
                      `Payment: ${
                        receipt.paymentMethod === 'esewa'
                          ? 'eSewa (Verified)'
                          : receipt.paymentMethod === 'khalti'
                            ? 'Khalti (Verified)'
                            : receipt.paymentMethod === 'qr_prepaid'
                              ? 'QR Prepaid'
                              : 'Cash on Delivery'
                      }${receipt.paymentReference ? ` (${receipt.paymentReference})` : ''}`,
                      `Customer: ${receipt.customerName} (${receipt.customerPhone})`,
                      `Delivery: ${deliveryZoneLabel(receipt.deliveryZone)} — ${receipt.shippingAddress}`,
                    ].join('\n');
                    void navigator.clipboard.writeText(msg);
                    setCopiedSummary(true);
                    window.setTimeout(() => setCopiedSummary(false), 1800);
                  }}
                  className="flex-1 min-h-[42px] px-3.5 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] hover:bg-[#F1F5F9] text-xs font-semibold text-[#0F172A] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {copiedSummary ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                      <span>Summary Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Order Summary</span>
                    </>
                  )}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    `Order ${receipt.submissionCode} (${storeName}): ${receipt.productName}${receipt.selectedVariant ? ` - ${receipt.selectedVariant}` : ''} x${receipt.qty} · Total ${formatMoney(receipt.total, receipt.currency)}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-3.5 py-2 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] hover:bg-[#DCFCE7] text-xs font-semibold text-[#15803D] inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <span>Share on WhatsApp</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                {route.storeId && (
                  <a
                    href={`/shop/${encodeURIComponent(route.storeId)}`}
                    className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-semibold inline-flex items-center justify-center transition-colors whitespace-nowrap"
                  >
                    Browse {storeName}
                  </a>
                )}
                <button
                  type="button"
                  onClick={resetReceipt}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] text-sm font-medium text-[#0F172A] transition-colors whitespace-nowrap"
                >
                  Order Another Option
                </button>
              </div>
            </div>
          </section>
        ) : (
          <div className="space-y-4">
            {route.storeId && (
              <div>
                <a
                  href={`/shop/${encodeURIComponent(route.storeId)}`}
                  aria-label={`Back to ${storeName} shop`}
                  title={`Back to ${storeName} catalog`}
                  className="min-h-[36px] px-2.5 -ml-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-white border border-transparent hover:border-[#E2E8F0] transition-colors whitespace-nowrap"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Catalog</span>
                </a>
              </div>
            )}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              {/* Left Column: Product Showcase & Shop Delivery Details */}
              <div className="lg:col-span-7 lg:sticky lg:top-20">
              <div className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
                {safeProductImage ? (
                  <div className="aspect-[4/3] w-full bg-[#F1F5F9] overflow-hidden">
                    <img
                      src={safeProductImage}
                      alt={product.name}
                      referrerPolicy="no-referrer"
                      onError={() => setImageBroken(true)}
                      className="w-full h-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="aspect-[4/3] w-full bg-gradient-to-br from-[#F8FAFC] to-[#E2E8F0]/60 flex flex-col items-center justify-center p-8 text-center">
                    <Package className="w-10 h-10 text-[#94A3B8] mb-3" />
                    <div className="text-xs font-mono text-[#64748B]">{product.sku || 'ITEM'}</div>
                    <div className="font-display text-xl font-semibold text-[#0F172A] mt-1 max-w-sm">
                      {product.name}
                    </div>
                  </div>
                )}

                <div className="p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-mono text-[#64748B]">
                        {product.sku || 'ITEM'}
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        <span
                          className={
                            isAvailable
                              ? product.stock <= 5
                                ? 'text-[#D97706] font-semibold'
                                : 'text-[#16A34A] font-medium'
                              : isPaused
                                ? 'text-[#D97706] font-medium'
                                : 'text-[#DC2626] font-medium'
                          }
                        >
                          {isAvailable
                            ? product.stock <= 5
                              ? `Only ${product.stock} left in stock`
                              : `In stock (${product.stock} available)`
                            : isPaused
                              ? 'Currently paused'
                              : 'Out of stock'}
                        </span>
                      </div>
                      <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] mt-1 leading-tight">
                        {product.name}
                      </h1>
                    </div>
                    <div className="text-xl sm:text-2xl font-mono tabular-nums font-bold text-[#0F172A] shrink-0">
                      {formatMoney(unitPrice, currency)}
                    </div>
                  </div>

                  {product.description?.trim() && (
                    <p className="text-sm text-[#475569] leading-relaxed">
                      {product.description}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#64748B] pt-1">
                    {codEnabled && (
                      <>
                        <span className="font-medium text-[#0F172A]">Cash on Delivery</span>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      </>
                    )}
                    {(esewaEnabled || khaltiEnabled) && (
                      <>
                        <span className="font-medium text-[#16A34A]">Instant Wallet Verify</span>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      </>
                    )}
                    <span>Guest Checkout · Direct Dispatch</span>
                  </div>

                  {storefront?.shippingPolicy?.trim() && (
                    <div className="pt-4 border-t border-[#F1F5F9] text-xs sm:text-sm text-[#475569]">
                      <div className="flex items-start gap-2.5">
                        <Truck className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
                        <span>{storefront.shippingPolicy}</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Right Column: Guided 3-Step Checkout Module */}
            <form
              id="product-checkout-form"
              onSubmit={handleSubmitOrder}
              noValidate
              className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-6 mb-24 lg:mb-0"
            >
              <div className="pb-4 border-b border-[#E2E8F0]">
                <h2 className="font-display text-lg font-bold text-[#0F172A]">
                  Complete Your Order
                </h2>
                <p className="text-xs text-[#64748B] mt-0.5">
                  Guest checkout · No account needed
                </p>
              </div>

              {!isAvailable && (
                <div
                  className={`p-3.5 rounded-lg border text-xs font-medium ${
                    isPaused
                      ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                      : 'bg-[#FEF2F2] border-[#FECACA] text-[#991B1B]'
                  }`}
                >
                  {isOutOfStock
                    ? `This item is currently out of stock. Please message ${storeName} for restock updates.`
                    : `This item is currently paused by ${storeName} and unavailable for checkout right now.`}
                </div>
              )}

              {/* Step 1: Product Options & Quantity */}
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#0F172A]">
                    01. Pick Size &amp; Color
                  </h3>
                  <span className="text-xs font-mono tabular-nums text-[#64748B]">
                    {formatMoney(subtotal, currency)}
                  </span>
                </div>

                {productColors.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#475569]">
                      Color
                      {selectedColor && (
                        <span className="ml-1.5 font-semibold text-[#0F172A]">
                          · {selectedColor}
                        </span>
                      )}
                    </label>
                    <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Choose color">
                      {productColors.map((c) => {
                        const active = selectedColor.toLowerCase() === c.label.toLowerCase();
                        return (
                          <button
                            key={c.raw}
                            type="button"
                            role="radio"
                            aria-checked={active}
                            onClick={() => setSelectedColor(c.label)}
                            className={`inline-flex items-center gap-2 min-h-[42px] px-3 py-2 rounded-lg text-xs border transition-colors whitespace-nowrap ${
                              active
                                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                                : 'border-[#E2E8F0] bg-white text-[#334155] font-medium hover:bg-[#F8FAFC] hover:border-[#CBD5E1]'
                            }`}
                          >
                            <span
                              className="w-3.5 h-3.5 rounded-full border border-[#CBD5E1] shrink-0"
                              style={{ backgroundColor: c.hex }}
                            />
                            <span>{c.label}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {variants.length > 0 && (
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-[#475569]">
                      {productColors.length > 0 ? 'Size / Option' : 'Select Option / Size / Color'}
                    </label>
                    <div className="flex flex-wrap gap-2">
                      {variants.map((v) => {
                        const active = selectedVariant === v;
                        return (
                          <button
                            key={v}
                            type="button"
                            onClick={() => setSelectedVariant(v)}
                            className={`min-h-[42px] px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors whitespace-nowrap ${
                              active
                                ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                                : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                            }`}
                          >
                            {v}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4">
                  <label className="text-xs font-medium text-[#475569]">Quantity</label>
                  <div className="inline-flex items-center border border-[#E2E8F0] rounded-lg bg-white">
                    <button
                      type="button"
                      aria-label="Decrease quantity"
                      disabled={!isAvailable || qty <= 1}
                      onClick={() => setQty((prev) => Math.max(1, prev - 1))}
                      className="w-11 h-11 flex items-center justify-center text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span className="w-10 text-center font-mono tabular-nums text-sm font-semibold text-[#0F172A]">
                      {qty}
                    </span>
                    <button
                      type="button"
                      aria-label="Increase quantity"
                      disabled={!isAvailable || qty >= maxQty}
                      onClick={() => setQty((prev) => Math.min(maxQty, prev + 1))}
                      className="w-11 h-11 flex items-center justify-center text-[#334155] hover:bg-[#F8FAFC] disabled:opacity-40"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {freeShippingNudge.show && (
                  <div
                    className={`p-3 rounded-lg border text-xs space-y-2 ${
                      freeShippingNudge.unlocked
                        ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                        : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 font-medium leading-snug">
                        <Truck className="w-3.5 h-3.5 shrink-0" />
                        <span>{freeShippingNudge.label}</span>
                      </span>
                      {freeShippingNudge.canAddOneTap && isAvailable && (
                        <button
                          type="button"
                          onClick={() =>
                            setQty((prev) =>
                              Math.min(maxQty, prev + freeShippingNudge.addQtyNeeded)
                            )
                          }
                          className="shrink-0 min-h-[34px] px-2.5 py-1 rounded-md bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-[11px] font-semibold whitespace-nowrap transition-colors"
                        >
                          +{freeShippingNudge.addQtyNeeded} for Free
                        </button>
                      )}
                    </div>
                    <div
                      className={`h-1.5 w-full rounded-full overflow-hidden ${
                        freeShippingNudge.unlocked ? 'bg-[#DCFCE7]' : 'bg-[#DBEAFE]'
                      }`}
                    >
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          freeShippingNudge.unlocked ? 'bg-[#16A34A]' : 'bg-[#2563EB]'
                        }`}
                        style={{ width: `${freeShippingNudge.progressPct}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Step 2: Delivery & Customer Details */}
              <div className="pt-5 border-t border-[#F1F5F9] space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#0F172A]">
                    02. Where to Deliver
                  </h3>
                  {restoredSavedProfile && (
                    <button
                      type="button"
                      onClick={() => {
                        setCustomerPhone('');
                        setCustomerName('');
                        setShippingAddress('');
                        setRestoredSavedProfile(false);
                        try {
                          window.localStorage.removeItem(BUYER_PROFILE_STORAGE_KEY);
                        } catch {
                          // ignore storage errors
                        }
                      }}
                      className="text-[11px] font-medium text-[#2563EB] hover:underline whitespace-nowrap"
                    >
                      Saved details · Clear
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'inside_valley' as DeliveryZone, label: 'Inside Valley' },
                      { id: 'outside_valley' as DeliveryZone, label: 'Outside Valley' },
                      { id: 'pickup' as DeliveryZone, label: 'Store Pickup' },
                    ]
                  ).map((opt) => {
                    const active = deliveryZone === opt.id;
                    const zoneCalc = computeEffectiveShippingFee({
                      deliveryZone: opt.id,
                      insideFee,
                      outsideFee,
                      subtotal,
                      freeShippingThreshold,
                    });
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setDeliveryZone(opt.id);
                          if (submitError) setSubmitError('');
                        }}
                        className={`min-h-[54px] px-2 py-2 rounded-lg border text-center transition-colors ${
                          active
                            ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                        }`}
                      >
                        <div className="text-[11px] font-semibold leading-tight">{opt.label}</div>
                        <div className="text-[11px] font-mono tabular-nums mt-0.5 flex items-center justify-center gap-1 flex-wrap">
                          {zoneCalc.freeByThreshold ? (
                            <>
                              <span className="line-through text-[#94A3B8]">
                                {formatMoney(zoneCalc.baseFee, currency)}
                              </span>
                              <span className="font-semibold text-[#16A34A]">Free</span>
                            </>
                          ) : (
                            <span className={zoneCalc.effectiveFee === 0 ? 'text-[#16A34A] font-medium' : 'text-[#64748B]'}>
                              {zoneCalc.effectiveFee > 0
                                ? formatMoney(zoneCalc.effectiveFee, currency)
                                : 'Free'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {deliveryZone === 'pickup' && (storefront?.shopLocation?.trim() || safeShopMapUrl) && (
                  <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex items-start gap-2">
                    <MapPin className="w-3.5 h-3.5 text-[#2563EB] shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <span className="font-medium text-[#0F172A]">Pickup counter: </span>
                      <span>{storefront?.shopLocation?.trim() || 'Shop Storefront'}</span>
                      {safeShopMapUrl && (
                        <a
                          href={safeShopMapUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-2 text-[#2563EB] hover:underline font-medium whitespace-nowrap"
                        >
                          Maps ↗
                        </a>
                      )}
                    </div>
                  </div>
                )}

                <div className="space-y-3">
                  <div>
                    <label htmlFor="buyer-phone" className="block text-xs font-medium text-[#475569] mb-1">
                      Phone / WhatsApp Number
                    </label>
                    <input
                      id="buyer-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      required
                      maxLength={32}
                      value={customerPhone}
                      onChange={(e) => {
                        setCustomerPhone(e.target.value);
                        if (submitError) setSubmitError('');
                      }}
                      placeholder="e.g. +977 9800000000"
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label htmlFor="buyer-name" className="block text-xs font-medium text-[#475569] mb-1">
                      Full Name
                    </label>
                    <input
                      id="buyer-name"
                      type="text"
                      autoComplete="name"
                      required
                      maxLength={100}
                      value={customerName}
                      onChange={(e) => {
                        setCustomerName(e.target.value);
                        if (submitError) setSubmitError('');
                      }}
                      placeholder="Your full name"
                      className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>

                  <div>
                    <label htmlFor="buyer-address" className="block text-xs font-medium text-[#475569] mb-1">
                      {deliveryZone === 'pickup' ? 'Pickup Note (optional)' : 'Delivery Address'}
                    </label>
                    <textarea
                      id="buyer-address"
                      rows={2}
                      autoComplete="street-address"
                      required={deliveryZone !== 'pickup'}
                      maxLength={300}
                      value={shippingAddress}
                      onChange={(e) => {
                        setShippingAddress(e.target.value);
                        if (submitError) setSubmitError('');
                      }}
                      placeholder={
                        deliveryZone === 'pickup'
                          ? 'Estimated pickup time or note'
                          : 'Street, city, landmark'
                      }
                      className="w-full px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                    />
                  </div>
                </div>
              </div>

              {/* Step 3: Payment Method */}
              <div className="pt-5 border-t border-[#F1F5F9] space-y-4">
                <h3 className="text-xs font-semibold text-[#0F172A]">
                  03. How You Want to Pay
                </h3>

                <div
                  className={`grid gap-2 ${
                    paymentOptionCount >= 2 ? 'grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {esewaEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('esewa');
                        if (submitError) setSubmitError('');
                      }}
                      className={`min-h-[56px] px-3 py-2 rounded-lg border text-left transition-colors ${
                        paymentMethod === 'esewa'
                          ? 'border-[#16A34A] bg-[#F0FDF4] text-[#15803D]'
                          : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {storefront?.esewaEnv === 'sandbox' ? 'eSewa (Test)' : 'eSewa Pay'}
                      </div>
                      <div className="text-[11px] opacity-80 mt-0.5">Instant verification</div>
                    </button>
                  )}

                  {khaltiEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('khalti');
                        if (submitError) setSubmitError('');
                      }}
                      className={`min-h-[56px] px-3 py-2 rounded-lg border text-left transition-colors ${
                        paymentMethod === 'khalti'
                          ? 'border-[#5C2D91] bg-[#F5F3FF] text-[#5C2D91]'
                          : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">
                        {storefront?.khaltiEnv === 'sandbox' ? 'Khalti (Test)' : 'Khalti Pay'}
                      </div>
                      <div className="text-[11px] opacity-80 mt-0.5">Wallet, bank or card</div>
                    </button>
                  )}

                  {showQrPrepaidOption && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('qr_prepaid');
                        if (submitError) setSubmitError('');
                      }}
                      className={`min-h-[56px] px-3 py-2 rounded-lg border text-left transition-colors ${
                        paymentMethod === 'qr_prepaid'
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">QR Prepaid</div>
                      <div className="text-[11px] opacity-80 mt-0.5">Scan &amp; enter ref ID</div>
                    </button>
                  )}

                  {codEnabled && (
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentMethod('cod');
                        if (submitError) setSubmitError('');
                      }}
                      className={`min-h-[56px] px-3 py-2 rounded-lg border text-left transition-colors ${
                        paymentMethod === 'cod'
                          ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8]'
                          : 'border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <div className="text-xs font-semibold">Cash on Delivery</div>
                      <div className="text-[11px] opacity-80 mt-0.5">Pay when delivered</div>
                    </button>
                  )}
                </div>

                {isOwnerPreview && !khaltiEnabled && (
                  <p className="text-[11px] text-[#5C2D91] bg-[#F5F3FF] border border-[#DDD6FE] rounded-lg px-3 py-2">
                    Owner preview: Khalti is hidden for buyers until you save your Secret Key in{' '}
                    <span className="font-semibold">Store Settings → Payment → Khalti</span>.
                  </p>
                )}

                {paymentMethod === 'esewa' && esewaEnabled && (
                  <div className="pt-3 border-t border-[#F1F5F9] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#15803D] inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Instant Automated Confirmation via eSewa</span>
                      </span>
                      <span className="font-mono tabular-nums font-bold text-[#0F172A]">
                        {formatMoney(total, currency)}
                      </span>
                    </div>
                    <p className="text-[#475569] leading-relaxed">
                      You will be redirected to eSewa to authorize payment securely. Your order verifies automatically right after payment.
                    </p>
                    {esewaRedirect && (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => {
                            const form = document.createElement('form');
                            form.method = 'POST';
                            form.action = esewaRedirect.formUrl;
                            form.target = '_blank';
                            form.rel = 'noopener noreferrer';
                            form.style.display = 'none';
                            for (const [key, value] of Object.entries(esewaRedirect.fields)) {
                              const input = document.createElement('input');
                              input.type = 'hidden';
                              input.name = key;
                              input.value = String(value);
                              form.appendChild(input);
                            }
                            document.body.appendChild(form);
                            form.submit();
                            document.body.removeChild(form);
                          }}
                          className="w-full min-h-[44px] px-4 py-2 rounded-lg bg-[#16A34A] hover:bg-[#15803D] text-white inline-flex items-center justify-center gap-2 text-xs font-semibold transition-colors"
                        >
                          <span>Open eSewa Payment Page</span>
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {paymentMethod === 'khalti' && khaltiEnabled && (
                  <div className="pt-3 border-t border-[#F1F5F9] space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#5C2D91] inline-flex items-center gap-1.5">
                        <ShieldCheck className="w-4 h-4 shrink-0" />
                        <span>Instant Automated Confirmation via Khalti</span>
                      </span>
                      <span className="font-mono tabular-nums font-bold text-[#0F172A]">
                        {formatMoney(total, currency)}
                      </span>
                    </div>
                    <p className="text-[#475569] leading-relaxed">
                      You will be redirected to Khalti to pay securely via wallet, mobile banking, or card. Your order verifies automatically.
                    </p>
                    {khaltiRedirectUrl && (
                      <a
                        href={khaltiRedirectUrl}
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 font-semibold text-[#5C2D91] underline hover:text-[#4C247A]"
                      >
                        <span>Continue to Khalti Payment</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}

                {paymentMethod === 'qr_prepaid' && (
                  <div className="pt-4 border-t border-[#F1F5F9] space-y-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-semibold text-[#0F172A]">
                        {storefront?.paymentLabel?.trim() || 'Scan QR to Pay'}
                      </div>
                      <div className="text-sm font-mono tabular-nums font-bold text-[#0F172A]">
                        {formatMoney(total, currency)}
                      </div>
                    </div>

                    <div className="flex flex-col items-center justify-center py-2 bg-[#F8FAFC] rounded-lg">
                      <QrCodePreview
                        value={qrValue}
                        size={176}
                        alt={`Payment QR for ${product.name}`}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {safePaymentLink && (
                        <a
                          href={safePaymentLink}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B] whitespace-nowrap"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Pay Link</span>
                        </a>
                      )}
                      {qrPngUrl && (
                        <a
                          href={qrPngUrl}
                          download={`${product.sku || 'product'}-qr.png`}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Save QR</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={handleCopyQr}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                      >
                        {copiedPayload ? (
                          <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>{copiedPayload ? 'Copied' : 'Copy'}</span>
                      </button>
                    </div>

                    {storefront?.paymentInstructions?.trim() && (
                      <p className="text-xs text-[#475569] leading-relaxed">
                        {storefront.paymentInstructions}
                      </p>
                    )}

                    <div>
                      <label
                        htmlFor="payment-ref"
                        className="block text-xs font-medium text-[#475569] mb-1"
                      >
                        Payment Reference / Transaction ID
                      </label>
                      <input
                        id="payment-ref"
                        type="text"
                        required
                        maxLength={120}
                        value={paymentReference}
                        onChange={(e) => {
                          setPaymentReference(e.target.value);
                          if (submitError) setSubmitError('');
                        }}
                        placeholder="e.g. TXN-88412 or Sender Name"
                        className="w-full min-h-[44px] px-3 py-2 rounded-lg border border-[#CBD5E1] bg-white text-sm text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#2563EB]"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Totals Summary */}
              <div className="pt-4 border-t border-[#E2E8F0] space-y-1.5 text-sm">
                <div className="flex items-center justify-between text-[#475569]">
                  <span>
                    Subtotal ({qty} × {formatMoney(unitPrice, currency)})
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(subtotal, currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[#475569]">
                  <span>Delivery ({deliveryZoneLabel(deliveryZone)})</span>
                  <span className="font-mono tabular-nums inline-flex items-center gap-1.5">
                    {shippingCalc.freeByThreshold ? (
                      <>
                        <span className="line-through text-[#94A3B8]">
                          {formatMoney(shippingCalc.baseFee, currency)}
                        </span>
                        <span className="font-semibold text-[#16A34A]">Free</span>
                      </>
                    ) : effectiveShippingFee > 0 ? (
                      formatMoney(effectiveShippingFee, currency)
                    ) : (
                      <span className="text-[#16A34A] font-medium">Free</span>
                    )}
                  </span>
                </div>
                <div className="pt-2.5 border-t border-[#E2E8F0] flex items-center justify-between text-base font-bold text-[#0F172A]">
                  <span>Total</span>
                  <span className="font-mono tabular-nums">
                    {formatMoney(total, currency)}
                  </span>
                </div>
              </div>

              {submitError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#DC2626] font-medium"
                >
                  {submitError}
                </div>
              )}

              <button
                type="submit"
                disabled={!isAvailable || submitting}
                className={`w-full min-h-[48px] px-4 py-3 rounded-lg disabled:opacity-50 text-white text-sm font-semibold transition-colors ${
                  paymentMethod === 'esewa'
                    ? 'bg-[#16A34A] hover:bg-[#15803D]'
                    : paymentMethod === 'khalti'
                      ? 'bg-[#5C2D91] hover:bg-[#4C247A]'
                      : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
                }`}
              >
                {submitting
                  ? paymentMethod === 'esewa'
                    ? 'Redirecting to eSewa...'
                    : paymentMethod === 'khalti'
                      ? 'Redirecting to Khalti...'
                      : 'Submitting Order...'
                  : paymentMethod === 'esewa'
                    ? `Pay with eSewa · ${formatMoney(total, currency)}`
                    : paymentMethod === 'khalti'
                      ? `Pay with Khalti · ${formatMoney(total, currency)}`
                      : paymentMethod === 'qr_prepaid'
                        ? `Submit Order & Reference · ${formatMoney(total, currency)}`
                        : `Place COD Order · ${formatMoney(total, currency)}`}
              </button>
            </form>
            </div>
          </div>
        )}
      </main>

      {!receipt && !loading && !loadError && product && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-[#E2E8F0] px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] shadow-[0_-4px_16px_rgba(15,23,42,0.06)] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-[11px] text-[#64748B] truncate">
              {qty} × {product.name}
              {combinedSelectionLabel ? ` · ${combinedSelectionLabel}` : ''}
            </div>
            <div className="font-mono tabular-nums text-base font-bold text-[#0F172A]">
              {formatMoney(total, currency)}
            </div>
          </div>
          <button
            type="submit"
            form="product-checkout-form"
            disabled={!isAvailable || submitting}
            className={`shrink-0 min-h-[44px] px-5 py-2 rounded-lg disabled:opacity-50 text-white text-xs font-semibold transition-colors whitespace-nowrap ${
              paymentMethod === 'esewa'
                ? 'bg-[#16A34A] hover:bg-[#15803D]'
                : paymentMethod === 'khalti'
                  ? 'bg-[#5C2D91] hover:bg-[#4C247A]'
                  : 'bg-[#2563EB] hover:bg-[#1D4ED8]'
            }`}
          >
            {submitting
              ? 'Processing...'
              : paymentMethod === 'esewa'
                ? 'Pay with eSewa'
                : paymentMethod === 'khalti'
                  ? 'Pay with Khalti'
                  : paymentMethod === 'qr_prepaid'
                    ? 'Submit Order'
                    : 'Place COD Order'}
          </button>
        </div>
      )}
    </div>
  );
};
