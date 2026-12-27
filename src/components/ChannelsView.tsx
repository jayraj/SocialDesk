import React, { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import {
  QrCode,
  Radio,
  Send,
  Store,
  Truck,
} from 'lucide-react';
import { ShippingSetupTab } from './settings/ShippingSetupTab';
import { ShopBasicsTab } from './settings/ShopBasicsTab';
import { SocialChannelsTab } from './settings/SocialChannelsTab';
import { PaymentSetupTab } from './settings/PaymentSetupTab';
import type { SocialWhatsAppOption } from './settings/SocialConnector';
import { getEffectivePlanState } from '../config/plans';
import { countConnectedSocialChannels } from '../utils/planLimits';
import { auth } from '../firebase';
import {
  clearStoreSealedEsewaConnection,
  clearStoreSealedKhaltiConnection,
  clearStoreSealedMetaConnection,
  clearStoreSealedPathaoConnection,
  clearStoreSealedWhatsAppConnection,
  loadStoreSealedCourierConnection,
  loadStoreSealedEsewaConnection,
  loadStoreSealedKhaltiConnection,
  loadStoreSealedMetaConnection,
  loadStoreSealedPathaoConnection,
  loadStoreSealedWhatsAppConnection,
  saveStoreSealedEsewaConnection,
  saveStoreSealedKhaltiConnection,
  saveStoreSealedMetaConnection,
  saveStoreSealedPathaoConnection,
  saveStoreSealedWhatsAppConnection,
  updateStoreEsewaSettings,
  updateStoreKhaltiSettings,
  updateStoreMetaConnection,
  updateStorePathaoSettings,
  updateStoreSettings,
  updateStoreWhatsAppConnection,
} from '../services/storeService';
import {
  AiTone,
  CurrencyCode,
  Conversation,
  Customer,
  EsewaEnv,
  ReplyLanguage,
  SocialChannel,
  StoreProfile,
} from '../types/socialdesk';
import { setCourierContactEntry } from '../utils/courierContacts';
import {
  CommentReplyMode,
  DEFAULT_DELIVERY_KEYWORDS,
  DEFAULT_DELIVERY_TEMPLATE,
  DEFAULT_GENERAL_KEYWORDS,
  DEFAULT_GENERAL_TEMPLATE,
  DEFAULT_LOCATION_KEYWORDS,
  DEFAULT_LOCATION_TEMPLATE,
  DEFAULT_PRICE_KEYWORDS,
  DEFAULT_PRICE_TEMPLATE,
} from '../utils/commentAutoReply';
import { ChannelSimulatorModal } from './ChannelSimulatorModal';
import { clampString } from '../utils/string';

export type ChannelsSectionId =
  | 'basics'
  | 'shipping'
  | 'meta'
  | 'whatsapp'
  | 'triggers'
  | 'payment'
  | 'khalti'
  | 'simulator';

type SetupTabId = 'basics' | 'channels' | 'shipping' | 'payment';

function sectionToTab(sectionId?: ChannelsSectionId | null): SetupTabId {
  if (sectionId === 'meta' || sectionId === 'whatsapp' || sectionId === 'triggers') {
    return 'channels';
  }
  if (sectionId === 'shipping') {
    return 'shipping';
  }
  if (sectionId === 'payment' || sectionId === 'khalti') {
    return 'payment';
  }
  return 'basics';
}

interface ChannelsViewProps {
  storeId: string;
  store: StoreProfile;
  customers: Customer[];
  conversations: Conversation[];
  ordersCount?: number;
  checkoutSubmissionsCount?: number;
  getAutoAssignee?: () => { uid: string; name: string } | undefined;
  onboardingMode?: boolean;
  isDemo?: boolean;
  onDemoUpdateStore?: (patch: Partial<StoreProfile>) => void;
  onDemoSimulate?: (payload: {
    simType: 'dm' | 'comment';
    channel: SocialChannel;
    customerName: string;
    customerHandle: string;
    messageText: string;
    existingCustomerId?: string;
    existingConversationId?: string;
    autoReplyText?: string;
  }) => string;
  requestedSection?: { id: ChannelsSectionId; key: number } | null;
  onOpenSetupGuide?: () => void;
  onOpenBillingPage?: () => void;
  onSetupCompleted?: () => void;
  onChatsCleared?: () => void;
  onMessageSimulated: (conversationId: string) => void;
  onShowToast: (msg: string) => void;
}

interface WebhookStatus {
  metaVerifyTokenConfigured: boolean;
  metaAppSecretConfigured: boolean;
  metaPageTokenConfigured: boolean;
  metaOAuthConfigured?: boolean;
  whatsappConfigured?: boolean;
  whatsappPhoneNumberId?: string;
  whatsappDisplayPhone?: string;
  whatsappWebhookPath?: string;
  connectedStorePage?: {
    pageId: string;
    pageName: string;
    igUsername: string;
  } | null;
  webhookPath: string;
  recentEvents?: Array<{
    id: string;
    channel: SocialChannel;
    sourceType?: 'dm' | 'comment';
    senderId: string;
    senderName: string;
    text: string;
    receivedAt: string;
    autoReplied?: boolean;
    autoReplyText?: string;
    autoReplyError?: string;
  }>;
  lastDiagnostic?: {
    at: string;
    status: string;
    detail: string;
  } | null;
}

interface MetaOAuthPageOption {
  pageId: string;
  pageName: string;
  igUsername: string;
}

interface MetaOAuthStatus {
  configured: boolean;
  metaOAuthConfigured?: boolean;
  redirectUri?: string;
  sessionConnected: boolean;
  facebook?: {
    connected: boolean;
    pageId: string;
    pageName: string;
    pageCount?: number;
    connectedPageIds?: string[];
    connectedPages?: MetaOAuthPageOption[];
  } | null;
  instagram?: { connected: boolean; username: string; linkedPageName: string } | null;
  whatsapp?: {
    connected: boolean;
    phoneNumberId: string;
    wabaId: string;
    displayPhone: string;
    verifiedName: string;
  } | null;
  availablePages: MetaOAuthPageOption[];
  connectedPageIds?: string[];
  connectedPages?: MetaOAuthPageOption[];
  availablePhones?: SocialWhatsAppOption[];
  connectedStorePage: MetaOAuthPageOption | null;
  sealedMetaConnection?: string | null;
  sealedConnection?: string | null;
  sealedWaConnection?: string | null;
  lastDiagnostic?: {
    at: string;
    status: string;
    detail: string;
  } | null;
}

const OAUTH_PENDING_TTL_MS = 5 * 60 * 1000;

interface StoredPendingOAuth {
  state: string;
  exchangeSecret: string;
  startedAt: number;
}

function getPendingOAuthStorageKey(flow: 'meta' | 'wa', storeId: string): string {
  return `socialdesk_pending_${flow}_oauth_${storeId}`;
}

function savePendingOAuthToSession(
  flow: 'meta' | 'wa',
  storeId: string,
  payload: StoredPendingOAuth | null
): void {
  if (typeof window === 'undefined') return;
  const key = getPendingOAuthStorageKey(flow, storeId);
  try {
    if (!payload) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(payload));
    }
  } catch {
    // Ignore storage quota / private mode errors
  }
}

function loadPendingOAuthFromSession(
  flow: 'meta' | 'wa',
  storeId: string
): StoredPendingOAuth | null {
  if (typeof window === 'undefined') return null;
  const key = getPendingOAuthStorageKey(flow, storeId);
  try {
    const raw = window.sessionStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredPendingOAuth>;
    if (
      !parsed?.state ||
      !parsed?.exchangeSecret ||
      typeof parsed.startedAt !== 'number' ||
      Date.now() - parsed.startedAt > OAUTH_PENDING_TTL_MS
    ) {
      window.sessionStorage.removeItem(key);
      return null;
    }
    return {
      state: parsed.state,
      exchangeSecret: parsed.exchangeSecret,
      startedAt: parsed.startedAt,
    };
  } catch {
    return null;
  }
}

interface WhatsAppPhoneOption {
  phoneNumberId: string;
  wabaId: string;
  wabaName: string;
  displayPhone: string;
  verifiedName: string;
}

interface WhatsAppStatus {
  connected: boolean;
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string;
  verifiedName: string;
  availablePhones?: WhatsAppPhoneOption[];
  sealedConnection?: string | null;
}

const NEPAL_FAQ_PRESET =
  'Inside Kathmandu Valley delivery 1-2 days. Outside Valley courier 2-4 days. Cash on Delivery (COD) and eSewa / Fonepay QR accepted.';

export const ChannelsView: React.FC<ChannelsViewProps> = ({
  storeId,
  store,
  customers,
  conversations,
  ordersCount = 0,
  checkoutSubmissionsCount = 0,
  getAutoAssignee,
  onboardingMode = false,
  isDemo = false,
  onDemoUpdateStore,
  onDemoSimulate,
  requestedSection = null,
  onOpenSetupGuide,
  onOpenBillingPage,
  onSetupCompleted,
  onChatsCleared,
  onMessageSimulated,
  onShowToast,
}) => {
  const [activeTab, setActiveTab] = useState<SetupTabId>(() =>
    onboardingMode ? 'basics' : sectionToTab(requestedSection?.id)
  );
  const [simulatorOpen, setSimulatorOpen] = useState<boolean>(
    () => Boolean(isDemo && requestedSection?.id === 'simulator')
  );
  const autoReplyCardRef = useRef<HTMLElement | null>(null);

  // Store Basics, Language & Comment-to-DM Configuration
  const [storeName, setStoreName] = useState(store.storeName);
  const [storeNameError, setStoreNameError] = useState('');
  const [currency, setCurrency] = useState<CurrencyCode>(store.currency || 'NPR');
  const [shippingFee, setShippingFee] = useState<number>(() =>
    Number.isFinite(Number(store.shippingFee)) ? Number(store.shippingFee) : 0
  );
  const [outsideValleyShippingFee, setOutsideValleyShippingFee] = useState<number>(() =>
    Number.isFinite(Number(store.outsideValleyShippingFee ?? store.shippingFee))
      ? Number(store.outsideValleyShippingFee ?? store.shippingFee)
      : 0
  );
  const [freeShippingThreshold, setFreeShippingThreshold] = useState<number>(() =>
    Number.isFinite(Number(store.freeShippingThreshold))
      ? Math.max(0, Number(store.freeShippingThreshold))
      : 0
  );
  const [codEnabled, setCodEnabled] = useState<boolean>(store.codEnabled !== false);
  const [shippingPolicy, setShippingPolicy] = useState<string>(store.shippingPolicy ?? '');
  const [shopLocation, setShopLocation] = useState(store.shopLocation ?? '');
  const [shopMapUrl, setShopMapUrl] = useState(store.shopMapUrl ?? '');
  const [panVatNumber, setPanVatNumber] = useState(store.panVatNumber ?? '');
  const [defaultCourier, setDefaultCourier] = useState<string>(
    store.defaultCourier !== undefined ? store.defaultCourier : 'Pathao Parcel'
  );
  const [courierContacts, setCourierContacts] = useState<Record<string, string>>(
    () => store.courierContacts ?? {}
  );
  const deriveEnabledCouriers = (s: StoreProfile): string[] => {
    if (Array.isArray(s.enabledCouriers)) {
      return s.enabledCouriers;
    }
    const list: string[] = [];
    const primary = (s.defaultCourier || 'Pathao Parcel').trim();
    if (primary) list.push(primary);
    if (s.pathaoEnabled && !list.some((c) => c.toLowerCase() === 'pathao parcel')) {
      list.push('Pathao Parcel');
    }
    return list;
  };
  const [enabledCouriers, setEnabledCouriers] = useState<string[]>(() =>
    deriveEnabledCouriers(store)
  );
  const [aiTone, setAiTone] = useState<AiTone>(store.aiTone || 'friendly');
  const [replyLanguage, setReplyLanguage] = useState<ReplyLanguage>(store.replyLanguage ?? 'auto');

  const [commentTriggerEnabled, setCommentTriggerEnabled] = useState<boolean>(
    store.commentTriggerEnabled !== false
  );
  const [commentReplyMode, setCommentReplyMode] = useState<CommentReplyMode>(
    store.commentReplyMode ?? 'private_dm'
  );
  const [commentKeywordsText, setCommentKeywordsText] = useState<string>(
    (store.commentKeywords ?? DEFAULT_GENERAL_KEYWORDS).join(', ')
  );
  const [commentAutoReplyTemplate, setCommentAutoReplyTemplate] = useState<string>(
    store.commentAutoReplyTemplate ?? DEFAULT_GENERAL_TEMPLATE
  );

  const [commentPriceKeywordsText, setCommentPriceKeywordsText] = useState<string>(
    (store.commentPriceKeywords ?? DEFAULT_PRICE_KEYWORDS).join(', ')
  );
  const [commentPriceTemplate, setCommentPriceTemplate] = useState<string>(
    store.commentPriceTemplate ?? DEFAULT_PRICE_TEMPLATE
  );

  const [commentDeliveryKeywordsText, setCommentDeliveryKeywordsText] = useState<string>(
    (store.commentDeliveryKeywords ?? DEFAULT_DELIVERY_KEYWORDS).join(', ')
  );
  const [commentDeliveryTemplate, setCommentDeliveryTemplate] = useState<string>(
    store.commentDeliveryTemplate ?? DEFAULT_DELIVERY_TEMPLATE
  );

  const [commentLocationKeywordsText, setCommentLocationKeywordsText] = useState<string>(
    (store.commentLocationKeywords ?? DEFAULT_LOCATION_KEYWORDS).join(', ')
  );
  const [commentLocationTemplate, setCommentLocationTemplate] = useState<string>(
    store.commentLocationTemplate ?? DEFAULT_LOCATION_TEMPLATE
  );

  const [paymentLabel, setPaymentLabel] = useState(store.paymentLabel ?? '');
  const [paymentLinkUrl, setPaymentLinkUrl] = useState(store.paymentLinkUrl ?? '');
  const [paymentQrPayload, setPaymentQrPayload] = useState(store.paymentQrPayload ?? '');
  const [paymentInstructions, setPaymentInstructions] = useState(
    store.paymentInstructions ?? ''
  );
  const [decodingQr, setDecodingQr] = useState(false);
  const [savingStore, setSavingStore] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // eSewa ePay v2 Automated Checkout State (secretKey stays write-only & server-side)
  const [esewaEnv, setEsewaEnv] = useState<EsewaEnv>(store.esewaEnv === 'live' ? 'live' : 'sandbox');
  const [esewaProductCode, setEsewaProductCode] = useState(store.esewaProductCode ?? '');
  const [esewaSecretInput, setEsewaSecretInput] = useState('');
  const [esewaStatus, setEsewaStatus] = useState<{
    configured: boolean;
    env: EsewaEnv;
    productCode: string;
  } | null>(null);
  const [savingEsewa, setSavingEsewa] = useState(false);
  const [esewaErrorNotice, setEsewaErrorNotice] = useState<string | null>(null);

  // Khalti ePayment v2 Automated Checkout State (secretKey stays write-only & server-side)
  const [khaltiEnv, setKhaltiEnv] = useState<EsewaEnv>(store.khaltiEnv === 'live' ? 'live' : 'sandbox');
  const [khaltiPublicKey, setKhaltiPublicKey] = useState(store.khaltiPublicKey ?? '');
  const [khaltiMerchantId, setKhaltiMerchantId] = useState(store.khaltiMerchantId ?? '');
  const [khaltiSecretInput, setKhaltiSecretInput] = useState('');
  const [khaltiStatus, setKhaltiStatus] = useState<{
    configured: boolean;
    env: EsewaEnv;
    publicKey: string;
    merchantId: string;
  } | null>(null);
  const [savingKhalti, setSavingKhalti] = useState(false);
  const [khaltiErrorNotice, setKhaltiErrorNotice] = useState<string | null>(null);
  const [highlightKhaltiCard, setHighlightKhaltiCard] = useState(false);
  const khaltiCardRef = useRef<HTMLElement | null>(null);

  // Pathao Parcel Courier API State (clientSecret & password stay write-only & server-side)
  const [pathaoEnv, setPathaoEnv] = useState<'sandbox' | 'live'>(
    store.pathaoEnv === 'live' ? 'live' : 'sandbox'
  );
  const [pathaoClientId, setPathaoClientId] = useState(store.pathaoClientId ?? '');
  const [pathaoClientSecret, setPathaoClientSecret] = useState('');
  const [pathaoUsername, setPathaoUsername] = useState(store.pathaoUsername ?? '');
  const [pathaoPassword, setPathaoPassword] = useState('');
  const [pathaoStoreId, setPathaoStoreId] = useState(store.pathaoStoreId ?? '');
  const [pathaoStatus, setPathaoStatus] = useState<{
    configured: boolean;
    env: 'sandbox' | 'live';
    clientId: string;
    username: string;
    pathaoStoreId: string;
  } | null>(null);
  const [savingPathao, setSavingPathao] = useState(false);
  const [pathaoErrorNotice, setPathaoErrorNotice] = useState<string | null>(null);

  const storeNameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setStoreName(store.storeName);
    setCurrency(store.currency || 'NPR');
    setShippingFee(Number.isFinite(Number(store.shippingFee)) ? Number(store.shippingFee) : 0);
    setOutsideValleyShippingFee(
      Number.isFinite(Number(store.outsideValleyShippingFee ?? store.shippingFee))
        ? Number(store.outsideValleyShippingFee ?? store.shippingFee)
        : 0
    );
    setFreeShippingThreshold(
      Number.isFinite(Number(store.freeShippingThreshold))
        ? Math.max(0, Number(store.freeShippingThreshold))
        : 0
    );
    setCodEnabled(store.codEnabled !== false);
    setShippingPolicy(store.shippingPolicy ?? '');
    setShopLocation(store.shopLocation ?? '');
    setShopMapUrl(store.shopMapUrl ?? '');
    setPanVatNumber(store.panVatNumber ?? '');
    setDefaultCourier(store.defaultCourier !== undefined ? store.defaultCourier : 'Pathao Parcel');
    setCourierContacts(store.courierContacts ?? {});
    setEnabledCouriers(deriveEnabledCouriers(store));
    setAiTone(store.aiTone || 'friendly');
    setReplyLanguage(store.replyLanguage ?? 'auto');
    setCommentTriggerEnabled(store.commentTriggerEnabled !== false);
    setCommentReplyMode(store.commentReplyMode ?? 'private_dm');
    setCommentKeywordsText(
      (store.commentKeywords ?? DEFAULT_GENERAL_KEYWORDS).join(', ')
    );
    setCommentAutoReplyTemplate(store.commentAutoReplyTemplate ?? DEFAULT_GENERAL_TEMPLATE);
    setCommentPriceKeywordsText(
      (store.commentPriceKeywords ?? DEFAULT_PRICE_KEYWORDS).join(', ')
    );
    setCommentPriceTemplate(store.commentPriceTemplate ?? DEFAULT_PRICE_TEMPLATE);
    setCommentDeliveryKeywordsText(
      (store.commentDeliveryKeywords ?? DEFAULT_DELIVERY_KEYWORDS).join(', ')
    );
    setCommentDeliveryTemplate(store.commentDeliveryTemplate ?? DEFAULT_DELIVERY_TEMPLATE);
    setCommentLocationKeywordsText(
      (store.commentLocationKeywords ?? DEFAULT_LOCATION_KEYWORDS).join(', ')
    );
    setCommentLocationTemplate(store.commentLocationTemplate ?? DEFAULT_LOCATION_TEMPLATE);
    setPaymentLabel(store.paymentLabel ?? '');
    setPaymentLinkUrl(store.paymentLinkUrl ?? '');
    setPaymentQrPayload(store.paymentQrPayload ?? '');
    setPaymentInstructions(store.paymentInstructions ?? '');
    setEsewaEnv(store.esewaEnv === 'live' ? 'live' : 'sandbox');
    setEsewaProductCode(store.esewaProductCode ?? '');
    setKhaltiEnv(store.khaltiEnv === 'live' ? 'live' : 'sandbox');
    setKhaltiPublicKey(store.khaltiPublicKey ?? '');
    setKhaltiMerchantId(store.khaltiMerchantId ?? '');
    setPathaoEnv(store.pathaoEnv === 'live' ? 'live' : 'sandbox');
    setPathaoClientId(store.pathaoClientId ?? '');
    setPathaoUsername(store.pathaoUsername ?? '');
    setPathaoStoreId(store.pathaoStoreId ?? '');
    setStoreNameError('');
  }, [
    store.id,
    store.storeName,
    store.currency,
    store.shippingFee,
    store.outsideValleyShippingFee,
    store.freeShippingThreshold,
    store.codEnabled,
    store.shippingPolicy,
    store.shopLocation,
    store.shopMapUrl,
    store.aiTone,
    store.replyLanguage,
    store.commentTriggerEnabled,
    store.commentReplyMode,
    store.commentKeywords,
    store.commentAutoReplyTemplate,
    store.commentPriceKeywords,
    store.commentPriceTemplate,
    store.commentDeliveryKeywords,
    store.commentDeliveryTemplate,
    store.commentLocationKeywords,
    store.commentLocationTemplate,
    store.paymentLabel,
    store.paymentLinkUrl,
    store.paymentQrPayload,
    store.paymentInstructions,
    store.esewaEnabled,
    store.esewaEnv,
    store.esewaProductCode,
    store.khaltiEnabled,
    store.khaltiEnv,
    store.khaltiPublicKey,
    store.khaltiMerchantId,
    store.pathaoEnv,
    store.pathaoClientId,
    store.pathaoUsername,
    store.pathaoStoreId,
    store.defaultCourier,
    store.enabledCouriers,
    store.courierContacts,
  ]);

  useEffect(() => {
    if (!requestedSection) return;
    if (requestedSection.id === 'simulator') {
      if (isDemo) {
        setSimulatorOpen(true);
      }
      return;
    }
    setActiveTab(sectionToTab(requestedSection.id));
    if (requestedSection.id === 'triggers') {
      const scrollTimer = window.setTimeout(() => {
        autoReplyCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      return () => window.clearTimeout(scrollTimer);
    }
    if (requestedSection.id === 'khalti') {
      setHighlightKhaltiCard(true);
      const scrollTimer = window.setTimeout(() => {
        khaltiCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 100);
      const clearTimer = window.setTimeout(() => {
        setHighlightKhaltiCard(false);
      }, 2400);
      return () => {
        window.clearTimeout(scrollTimer);
        window.clearTimeout(clearTimer);
      };
    }
  }, [requestedSection]);

  // Meta OAuth & Webhook State
  const [oauthStatus, setOauthStatus] = useState<MetaOAuthStatus | null>(null);
  const [connectedPageIds, setConnectedPageIds] = useState<string[]>([]);
  const [selectedPageId, setSelectedPageId] = useState('');
  const [connectingOAuth, setConnectingOAuth] = useState(false);
  const [bindingPage, setBindingPage] = useState(false);
  const [disconnectingOAuth, setDisconnectingOAuth] = useState(false);
  const [oauthErrorNotice, setOauthErrorNotice] = useState<string | null>(null);

  // WhatsApp Business Cloud API State
  const [waStatus, setWaStatus] = useState<WhatsAppStatus | null>(null);
  const [connectingWaOAuth, setConnectingWaOAuth] = useState(false);
  const [selectedWaPhoneId, setSelectedWaPhoneId] = useState('');
  const [bindingWaPhone, setBindingWaPhone] = useState(false);
  const [waErrorNotice, setWaErrorNotice] = useState<string | null>(null);
  const waPopupRef = useRef<Window | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pendingOAuthRef = useRef<{ state: string; exchangeSecret: string } | null>(null);
  const pendingWaOAuthRef = useRef<{ state: string; exchangeSecret: string } | null>(null);
  const exchangingOAuthRef = useRef<boolean>(false);
  const exchangingWaOAuthRef = useRef<boolean>(false);
  const metaPollTimerRef = useRef<number | null>(null);
  const waPollTimerRef = useRef<number | null>(null);

  const [webhookStatus, setWebhookStatus] = useState<WebhookStatus | null>(null);

  const oauthCallbackUrl =
    oauthStatus?.redirectUri ||
    (typeof window !== 'undefined' ? `${window.location.origin}/auth/callback` : '/auth/callback');

  const lastSavedSealedRef = useRef<string>('');
  const attemptedHydrateRef = useRef<boolean>(false);
  const lastSavedWaSealedRef = useRef<string>('');
  const attemptedWaHydrateRef = useRef<boolean>(false);
  const attemptedEsewaHydrateRef = useRef<boolean>(false);
  const attemptedKhaltiHydrateRef = useRef<boolean>(false);
  const attemptedPathaoHydrateRef = useRef<boolean>(false);

  useEffect(() => {
    attemptedHydrateRef.current = false;
    attemptedWaHydrateRef.current = false;
    attemptedEsewaHydrateRef.current = false;
    attemptedKhaltiHydrateRef.current = false;
    attemptedPathaoHydrateRef.current = false;
  }, [storeId]);

  const fetchStatus = useCallback(async () => {
    if (isDemo) return;
    try {
      const user = auth.currentUser;
      if (!user) return;
      const token = await user.getIdToken();
      const qs = `?storeId=${encodeURIComponent(storeId)}`;

      const [whRes, oauthRes, waRes, esewaRes, khaltiRes, pathaoRes] = await Promise.all([
        fetch(`/api/channels/webhook-status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/social-connect/meta/status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'include',
        }),
        fetch(`/api/whatsapp/status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/esewa/status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/khalti/status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
        fetch(`/api/pathao/status${qs}`, {
          headers: { Authorization: `Bearer ${token}` },
        }),
      ]);

      let hydratedWhUpdated = false;
      let oauthData: MetaOAuthStatus | null = null;
      if (oauthRes.ok) {
        oauthData = (await oauthRes.json()) as MetaOAuthStatus;

        if (!oauthData.connectedStorePage && store.metaPageId && !attemptedHydrateRef.current) {
          attemptedHydrateRef.current = true;
          const saved = await loadStoreSealedMetaConnection(storeId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/social-connect/meta/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
            });
            if (hydrateRes.ok) {
              const refreshedOAuth = await fetch(`/api/social-connect/meta/status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
                credentials: 'include',
              });
              if (refreshedOAuth.ok) {
                oauthData = (await refreshedOAuth.json()) as MetaOAuthStatus;
              }
              const refreshedWh = await fetch(`/api/channels/webhook-status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (refreshedWh.ok) {
                setWebhookStatus((await refreshedWh.json()) as WebhookStatus);
                hydratedWhUpdated = true;
              }
            } else {
              const hydrateErr = (await hydrateRes.json().catch(() => ({}))) as {
                keyMismatch?: boolean;
                resetRequired?: boolean;
                error?: string;
              };
              if (hydrateErr.resetRequired) {
                lastSavedSealedRef.current = '';
                await clearStoreSealedMetaConnection(storeId);
                await updateStoreMetaConnection(storeId, {
                  metaPageId: '',
                  metaPageName: '',
                  metaIgUsername: '',
                });
              } else if (hydrateErr.keyMismatch && hydrateErr.error) {
                setOauthErrorNotice(hydrateErr.error);
              }
            }
          }
        }
      }

      let waData: WhatsAppStatus | null = null;
      if (waRes.ok) {
        waData = (await waRes.json()) as WhatsAppStatus;
        if (!waData.connected && store.waPhoneNumberId && !attemptedWaHydrateRef.current) {
          attemptedWaHydrateRef.current = true;
          const savedWa = await loadStoreSealedWhatsAppConnection(storeId);
          if (savedWa?.sealedToken) {
            const hydrateWaRes = await fetch('/api/whatsapp/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: savedWa.sealedToken }),
            });
            if (hydrateWaRes.ok) {
              const refreshedWa = await fetch(`/api/whatsapp/status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (refreshedWa.ok) {
                waData = (await refreshedWa.json()) as WhatsAppStatus;
              }
            }
          }
        }
      }

      if (whRes.ok && !hydratedWhUpdated) {
        setWebhookStatus((await whRes.json()) as WebhookStatus);
      }

      if (oauthData) {
        setOauthStatus(oauthData);
        const activeIds =
          oauthData.connectedPageIds && oauthData.connectedPageIds.length > 0
            ? oauthData.connectedPageIds
            : oauthData.connectedStorePage?.pageId
              ? [oauthData.connectedStorePage.pageId]
              : store.metaPageId
                ? [store.metaPageId]
                : [];
        setConnectedPageIds(activeIds);
        const sealedMeta = oauthData.sealedMetaConnection || oauthData.sealedConnection || '';
        if (
          oauthData.connectedStorePage?.pageId &&
          sealedMeta &&
          sealedMeta !== lastSavedSealedRef.current
        ) {
          lastSavedSealedRef.current = sealedMeta;
          void saveStoreSealedMetaConnection(
            storeId,
            oauthData.connectedStorePage.pageId,
            sealedMeta
          );
        }
        if (
          oauthData.whatsapp?.phoneNumberId &&
          oauthData.sealedWaConnection &&
          oauthData.sealedWaConnection !== lastSavedWaSealedRef.current
        ) {
          lastSavedWaSealedRef.current = oauthData.sealedWaConnection;
          void saveStoreSealedWhatsAppConnection(
            storeId,
            oauthData.whatsapp.phoneNumberId,
            oauthData.sealedWaConnection
          );
        }
        if (oauthData.availablePages.length > 0) {
          setSelectedPageId((prev) =>
            prev && oauthData.availablePages.some((p) => p.pageId === prev)
              ? prev
              : oauthData.connectedStorePage?.pageId || oauthData.availablePages[0].pageId
          );
        }
        if (
          oauthData.connectedStorePage &&
          (oauthData.connectedStorePage.pageId !== (store.metaPageId ?? '') ||
            oauthData.connectedStorePage.pageName !== (store.metaPageName ?? '') ||
            oauthData.connectedStorePage.igUsername !== (store.metaIgUsername ?? ''))
        ) {
          void updateStoreMetaConnection(storeId, {
            metaPageId: oauthData.connectedStorePage.pageId,
            metaPageName: oauthData.connectedStorePage.pageName,
            metaIgUsername: oauthData.connectedStorePage.igUsername,
          });
        }
      }

      if (waData) {
        setWaStatus(waData);
        if (waData.availablePhones && waData.availablePhones.length > 0) {
          setSelectedWaPhoneId((prev) =>
            prev && waData!.availablePhones!.some((p) => p.phoneNumberId === prev)
              ? prev
              : waData!.phoneNumberId || waData!.availablePhones![0].phoneNumberId
          );
        }
        if (
          waData.connected &&
          waData.phoneNumberId &&
          waData.sealedConnection &&
          waData.sealedConnection !== lastSavedWaSealedRef.current
        ) {
          lastSavedWaSealedRef.current = waData.sealedConnection;
          void saveStoreSealedWhatsAppConnection(
            storeId,
            waData.phoneNumberId,
            waData.sealedConnection
          );
        }
        if (
          waData.connected &&
          (waData.phoneNumberId !== (store.waPhoneNumberId ?? '') ||
            waData.displayPhone !== (store.waDisplayPhone ?? ''))
        ) {
          void updateStoreWhatsAppConnection(storeId, {
            waPhoneNumberId: waData.phoneNumberId,
            waDisplayPhone: waData.displayPhone,
          });
        }
      }

      if (esewaRes.ok) {
        let esewaData = (await esewaRes.json()) as {
          configured: boolean;
          env: EsewaEnv;
          productCode: string;
        };
        if (!esewaData.configured && store.esewaEnabled && !attemptedEsewaHydrateRef.current) {
          attemptedEsewaHydrateRef.current = true;
          const savedEsewa = await loadStoreSealedEsewaConnection(storeId);
          if (savedEsewa?.sealedToken) {
            const hydrateRes = await fetch('/api/esewa/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                storeId,
                sealedToken: savedEsewa.sealedToken,
                productCode: savedEsewa.productCode || store.esewaProductCode || '',
                env: store.esewaEnv ?? 'sandbox',
              }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              keyMismatch?: boolean;
              error?: string;
              sealedConnection?: string;
              productCode?: string;
            } | null;
            if (hydrateRes.ok && hydrateData?.ok) {
              if (hydrateData.sealedConnection) {
                void saveStoreSealedEsewaConnection(
                  storeId,
                  hydrateData.productCode || savedEsewa.productCode || 'EPAYTEST',
                  hydrateData.sealedConnection
                );
              }
              const refreshedEsewa = await fetch(`/api/esewa/status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (refreshedEsewa.ok) {
                esewaData = (await refreshedEsewa.json()) as {
                  configured: boolean;
                  env: EsewaEnv;
                  productCode: string;
                };
              }
            } else if (hydrateData?.keyMismatch && hydrateData.error) {
              setEsewaErrorNotice(hydrateData.error);
            }
          }
        }
        setEsewaStatus(esewaData);
      }
      if (khaltiRes.ok) {
        let khaltiData = (await khaltiRes.json()) as {
          configured: boolean;
          env: EsewaEnv;
          publicKey: string;
          merchantId: string;
        };
        if (!khaltiData.configured && store.khaltiEnabled && !attemptedKhaltiHydrateRef.current) {
          attemptedKhaltiHydrateRef.current = true;
          const savedKhalti = await loadStoreSealedKhaltiConnection(storeId);
          if (savedKhalti?.sealedToken) {
            const hydrateRes = await fetch('/api/khalti/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: savedKhalti.sealedToken }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              keyMismatch?: boolean;
              error?: string;
            } | null;
            if (hydrateRes.ok && hydrateData?.ok) {
              const refreshedKhalti = await fetch(`/api/khalti/status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (refreshedKhalti.ok) {
                khaltiData = (await refreshedKhalti.json()) as {
                  configured: boolean;
                  env: EsewaEnv;
                  publicKey: string;
                  merchantId: string;
                };
              }
            } else if (hydrateData?.keyMismatch && hydrateData.error) {
              setKhaltiErrorNotice(hydrateData.error);
            }
          }
        }
        setKhaltiStatus(khaltiData);
      }
      if (pathaoRes.ok) {
        let pathaoData = (await pathaoRes.json()) as {
          configured: boolean;
          env: 'sandbox' | 'live';
          clientId: string;
          username: string;
          pathaoStoreId: string;
        };
        if (!pathaoData.configured && store.pathaoEnabled && !attemptedPathaoHydrateRef.current) {
          attemptedPathaoHydrateRef.current = true;
          const savedPathao = await loadStoreSealedPathaoConnection(storeId);
          if (savedPathao?.sealedToken) {
            const hydrateRes = await fetch('/api/pathao/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: savedPathao.sealedToken }),
            });
            if (hydrateRes.ok) {
              const refreshedPathao = await fetch(`/api/pathao/status${qs}`, {
                headers: { Authorization: `Bearer ${token}` },
              });
              if (refreshedPathao.ok) {
                pathaoData = (await refreshedPathao.json()) as {
                  configured: boolean;
                  env: 'sandbox' | 'live';
                  clientId: string;
                  username: string;
                  pathaoStoreId: string;
                };
              }
            }
          }
        }
        setPathaoStatus(pathaoData);
      }

      // Best-effort hydration for NCM and Upaya sealed connections on server restart
      for (const providerId of ['ncm', 'upaya'] as const) {
        const isEnabled =
          providerId === 'ncm' ? Boolean(store.ncmEnabled) : Boolean(store.upayaEnabled);
        if (!isEnabled) continue;
        try {
          const stRes = await fetch(`/api/couriers/${providerId}/status${qs}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (!stRes.ok) continue;
          const stData = (await stRes.json()) as { configured?: boolean };
          if (!stData.configured) {
            const saved = await loadStoreSealedCourierConnection(storeId, providerId);
            if (saved?.sealedToken) {
              await fetch(`/api/couriers/${providerId}/hydrate`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
              });
            }
          }
        } catch {
          // Non-fatal hydration retry on next open
        }
      }
      return { oauthData, waData };
    } catch {
      // ignore transient fetch errors
      return null;
    }
  }, [
    isDemo,
    storeId,
    store.metaPageId,
    store.metaPageName,
    store.metaIgUsername,
    store.waPhoneNumberId,
    store.waDisplayPhone,
    store.esewaEnabled,
    store.khaltiEnabled,
    store.pathaoEnabled,
    store.ncmEnabled,
    store.upayaEnabled,
  ]);

  useEffect(() => {
    void fetchStatus();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void fetchStatus();
    }, 15000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void fetchStatus();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchStatus]);

  const attemptMetaExchange = useCallback(
    async (
      directCode?: string,
      directState?: string
    ): Promise<'done' | 'pending' | 'error' | 'busy' | 'noop'> => {
      const pending = pendingOAuthRef.current;
      const state = directState || pending?.state || '';
      const exchangeSecret = pending?.exchangeSecret || '';
      if (!state || !exchangeSecret) return 'noop';
      if (directState && pending && directState !== pending.state) return 'noop';
      if (exchangingOAuthRef.current) return 'busy';

      const user = auth.currentUser;
      if (!user) {
        setConnectingOAuth(false);
        setOauthErrorNotice('Please sign in first to finish connecting Meta.');
        pendingOAuthRef.current = null;
        savePendingOAuthToSession('meta', storeId, null);
        return 'error';
      }

      exchangingOAuthRef.current = true;
      setConnectingOAuth(true);
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/social-connect/meta/complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
          body: JSON.stringify({
            storeId,
            state,
            exchangeSecret,
            ...(directCode ? { code: directCode } : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pending?: boolean;
          alreadyCompleted?: boolean;
          availablePages?: MetaOAuthPageOption[];
          connectedPageIds?: string[];
          availablePhones?: SocialWhatsAppOption[];
          connectedStorePage?: MetaOAuthPageOption | null;
          connectedWa?: {
            phoneNumberId: string;
            wabaId: string;
            displayPhone: string;
            verifiedName: string;
          } | null;
          sealedMetaConnection?: string | null;
          sealedWaConnection?: string | null;
          sealedConnection?: string | null;
          error?: string;
        };

        if (res.ok && data.pending) {
          return 'pending';
        }

        pendingOAuthRef.current = null;
        savePendingOAuthToSession('meta', storeId, null);

        if (res.ok && data.alreadyCompleted) {
          setOauthErrorNotice(null);
          const refreshed = await fetchStatus();
          const meta = refreshed?.oauthData;
          if (meta?.connectedStorePage) {
            onShowToast(
              `Connected ${meta.connectedStorePage.pageName}${
                meta.connectedStorePage.igUsername ? ` (${meta.connectedStorePage.igUsername})` : ''
              }!`
            );
          } else {
            onShowToast('Meta Apps connected!');
          }
          setConnectingOAuth(false);
          return 'done';
        }

        if (!res.ok || !data.ok) {
          const errMsg = data.error || 'Could not complete Meta sign-in.';
          setOauthErrorNotice(errMsg);
          onShowToast(errMsg);
          setConnectingOAuth(false);
          void fetchStatus();
          return 'error';
        }

        setOauthErrorNotice(null);
        if (data.connectedPageIds && data.connectedPageIds.length > 0) {
          setConnectedPageIds(data.connectedPageIds);
        } else if (data.connectedStorePage?.pageId) {
          setConnectedPageIds([data.connectedStorePage.pageId]);
        }
        const sealedMeta = data.sealedMetaConnection || data.sealedConnection || '';
        if (data.connectedStorePage?.pageId) {
          if (sealedMeta) {
            lastSavedSealedRef.current = sealedMeta;
            await saveStoreSealedMetaConnection(
              storeId,
              data.connectedStorePage.pageId,
              sealedMeta
            );
          }
          await updateStoreMetaConnection(storeId, {
            metaPageId: data.connectedStorePage.pageId,
            metaPageName: data.connectedStorePage.pageName,
            metaIgUsername: data.connectedStorePage.igUsername,
          });
        }
        if (data.connectedWa?.phoneNumberId) {
          if (data.sealedWaConnection) {
            lastSavedWaSealedRef.current = data.sealedWaConnection;
            await saveStoreSealedWhatsAppConnection(
              storeId,
              data.connectedWa.phoneNumberId,
              data.sealedWaConnection
            );
          }
          await updateStoreWhatsAppConnection(storeId, {
            waPhoneNumberId: data.connectedWa.phoneNumberId,
            waDisplayPhone: data.connectedWa.displayPhone || data.connectedWa.phoneNumberId,
          });
        }
        const connectedParts: string[] = [];
        if (data.connectedStorePage?.pageName) {
          connectedParts.push(
            data.connectedStorePage.igUsername
              ? `${data.connectedStorePage.pageName} (${data.connectedStorePage.igUsername})`
              : data.connectedStorePage.pageName
          );
        }
        if (data.connectedWa?.displayPhone) {
          connectedParts.push(`WhatsApp ${data.connectedWa.displayPhone}`);
        }
        if (connectedParts.length > 0) {
          onShowToast(`Connected ${connectedParts.join(' & ')}!`);
        } else if ((data.availablePages?.length ?? 0) > 1) {
          onShowToast(
            `Found ${data.availablePages!.length} Facebook Pages — pick which one to use for this shop.`
          );
        } else if ((data.availablePhones?.length ?? 0) > 1) {
          onShowToast(
            `Found ${data.availablePhones!.length} WhatsApp numbers — pick which one to use.`
          );
        } else {
          onShowToast('Meta signed in — finish selecting your Page or WhatsApp number if listed.');
        }
        await fetchStatus();
        setConnectingOAuth(false);
        return 'done';
      } catch {
        return directCode ? 'error' : 'pending';
      } finally {
        exchangingOAuthRef.current = false;
      }
    },
    [fetchStatus, onShowToast, storeId]
  );

  const attemptWaExchange = useCallback(
    async (
      directCode?: string,
      directState?: string
    ): Promise<'done' | 'pending' | 'error' | 'busy' | 'noop'> => {
      const pending = pendingWaOAuthRef.current;
      const state = directState || pending?.state || '';
      const exchangeSecret = pending?.exchangeSecret || '';
      if (!state || !exchangeSecret) return 'noop';
      if (directState && pending && directState !== pending.state) return 'noop';
      if (exchangingWaOAuthRef.current) return 'busy';

      const user = auth.currentUser;
      if (!user) {
        setConnectingWaOAuth(false);
        setWaErrorNotice('Please sign in first to finish connecting WhatsApp.');
        pendingWaOAuthRef.current = null;
        return 'error';
      }

      exchangingWaOAuthRef.current = true;
      setConnectingWaOAuth(true);
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/social-connect/meta/complete', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
          body: JSON.stringify({
            storeId,
            state,
            exchangeSecret,
            ...(directCode ? { code: directCode } : {}),
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          pending?: boolean;
          alreadyCompleted?: boolean;
          availablePhones?: WhatsAppPhoneOption[];
          connectedPhone?: {
            phoneNumberId: string;
            wabaId: string;
            displayPhone: string;
            verifiedName: string;
          } | null;
          sealedConnection?: string | null;
          error?: string;
        };

        if (res.ok && data.pending) {
          return 'pending';
        }

        pendingWaOAuthRef.current = null;

        if (res.ok && data.alreadyCompleted) {
          setWaErrorNotice(null);
          onShowToast('WhatsApp Business authorized!');
          await fetchStatus();
          setConnectingWaOAuth(false);
          return 'done';
        }

        if (!res.ok || !data.ok) {
          const errMsg = data.error || 'Could not complete WhatsApp authorization.';
          setWaErrorNotice(errMsg);
          onShowToast(errMsg);
          setConnectingWaOAuth(false);
          return 'error';
        }

        setWaErrorNotice(null);
        if (data.connectedPhone?.phoneNumberId) {
          if (data.sealedConnection) {
            lastSavedWaSealedRef.current = data.sealedConnection;
            await saveStoreSealedWhatsAppConnection(
              storeId,
              data.connectedPhone.phoneNumberId,
              data.sealedConnection
            );
          }
          await updateStoreWhatsAppConnection(storeId, {
            waPhoneNumberId: data.connectedPhone.phoneNumberId,
            waDisplayPhone: data.connectedPhone.displayPhone || data.connectedPhone.phoneNumberId,
          });
          onShowToast(
            `Connected WhatsApp (${data.connectedPhone.displayPhone || data.connectedPhone.phoneNumberId})!`
          );
        } else if ((data.availablePhones?.length ?? 0) > 1) {
          onShowToast(
            `Found ${data.availablePhones!.length} WhatsApp numbers — select one below.`
          );
        } else {
          onShowToast('WhatsApp Business authorized!');
        }
        await fetchStatus();
        setConnectingWaOAuth(false);
        return 'done';
      } catch {
        return directCode ? 'error' : 'pending';
      } finally {
        exchangingWaOAuthRef.current = false;
      }
    },
    [fetchStatus, onShowToast, storeId]
  );

  useEffect(() => {
    return () => {
      if (metaPollTimerRef.current !== null) {
        window.clearInterval(metaPollTimerRef.current);
        metaPollTimerRef.current = null;
      }
      if (waPollTimerRef.current !== null) {
        window.clearInterval(waPollTimerRef.current);
        waPollTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const payload = event.data as {
        type?: string;
        error?: string;
        code?: string;
        state?: string;
      } | null;
      if (!payload) return;

      if (
        payload.type === 'WA_OAUTH_AUTH_SUCCESS' ||
        payload.type === 'WA_OAUTH_AUTH_ERROR' ||
        payload.type === 'WA_OAUTH_AUTH_EXCHANGE'
      ) {
        if (waPopupRef.current && event.source !== waPopupRef.current) return;
        waPopupRef.current = null;
        if (payload.type === 'WA_OAUTH_AUTH_EXCHANGE') {
          if (typeof payload.code === 'string' && typeof payload.state === 'string') {
            void attemptWaExchange(payload.code, payload.state);
          }
          return;
        }
        pendingWaOAuthRef.current = null;
        if (waPollTimerRef.current !== null) {
          window.clearInterval(waPollTimerRef.current);
          waPollTimerRef.current = null;
        }
        setConnectingWaOAuth(false);
        pendingWaOAuthRef.current = null;
        savePendingOAuthToSession('wa', storeId, null);
        if (payload.type === 'WA_OAUTH_AUTH_SUCCESS') {
          setWaErrorNotice(null);
          onShowToast('WhatsApp Business authorized! Checking connected phone numbers...');
          void fetchStatus();
        } else {
          const errMsg = payload.error || 'WhatsApp authorization was cancelled or declined.';
          setWaErrorNotice(errMsg);
          onShowToast(errMsg);
        }
        return;
      }

      if (popupRef.current && event.source && event.source !== popupRef.current) return;

      if (payload.type === 'OAUTH_AUTH_EXCHANGE') {
        popupRef.current = null;
        if (typeof payload.code === 'string' && typeof payload.state === 'string') {
          void attemptMetaExchange(payload.code, payload.state);
        }
      } else if (payload.type === 'OAUTH_AUTH_SUCCESS') {
        pendingOAuthRef.current = null;
        savePendingOAuthToSession('meta', storeId, null);
        if (metaPollTimerRef.current !== null) {
          window.clearInterval(metaPollTimerRef.current);
          metaPollTimerRef.current = null;
        }
        setConnectingOAuth(false);
        setOauthErrorNotice(null);
        popupRef.current = null;
        void (async () => {
          const refreshed = await fetchStatus();
          const meta = refreshed?.oauthData;
          if (meta?.connectedStorePage) {
            onShowToast(
              `Connected ${meta.connectedStorePage.pageName}${
                meta.connectedStorePage.igUsername ? ` (${meta.connectedStorePage.igUsername})` : ''
              }!`
            );
          } else if ((meta?.availablePages?.length ?? 0) > 1) {
            onShowToast(
              `Found ${meta!.availablePages.length} Facebook Pages — choose which Page to connect below.`
            );
          } else if (meta?.sessionConnected && meta.availablePages.length === 0) {
            onShowToast(
              'Facebook login succeeded, but 0 Pages were returned. Tick your Page in the popup permissions and try again.'
            );
          } else {
            onShowToast('Meta account authorized! Checking connected Facebook & Instagram Pages...');
          }
        })();
      } else if (payload.type === 'OAUTH_AUTH_ERROR') {
        pendingOAuthRef.current = null;
        savePendingOAuthToSession('meta', storeId, null);
        if (metaPollTimerRef.current !== null) {
          window.clearInterval(metaPollTimerRef.current);
          metaPollTimerRef.current = null;
        }
        setConnectingOAuth(false);
        popupRef.current = null;
        const errMsg = payload.error || 'Meta authorization was cancelled or declined.';
        setOauthErrorNotice(errMsg);
        onShowToast(errMsg);
      }
    };

    window.addEventListener('message', handleMessage);
    let bc: BroadcastChannel | null = null;
    try {
      if (typeof BroadcastChannel !== 'undefined') {
        bc = new BroadcastChannel('socialdesk_oauth');
        bc.onmessage = (ev) => {
          const payload = ev.data as {
            type?: string;
            code?: string;
            state?: string;
            error?: string;
          } | null;
          if (!payload) return;
          if (
            payload.type === 'OAUTH_AUTH_EXCHANGE' &&
            typeof payload.code === 'string' &&
            typeof payload.state === 'string'
          ) {
            void attemptMetaExchange(payload.code, payload.state);
          } else if (payload.type === 'OAUTH_AUTH_ERROR') {
            pendingOAuthRef.current = null;
            savePendingOAuthToSession('meta', storeId, null);
            if (metaPollTimerRef.current !== null) {
              window.clearInterval(metaPollTimerRef.current);
              metaPollTimerRef.current = null;
            }
            popupRef.current = null;
            setConnectingOAuth(false);
            if (payload.error) {
              setOauthErrorNotice(payload.error);
            }
          } else if (
            payload.type === 'WA_OAUTH_AUTH_EXCHANGE' &&
            typeof payload.code === 'string' &&
            typeof payload.state === 'string'
          ) {
            void attemptWaExchange(payload.code, payload.state);
          }
        };
      }
    } catch {
      bc = null;
    }
    return () => {
      window.removeEventListener('message', handleMessage);
      bc?.close();
    };
  }, [attemptMetaExchange, attemptWaExchange, fetchStatus, onShowToast, storeId]);

  const startMetaPolling = useCallback(
    (startedAt: number) => {
      if (metaPollTimerRef.current !== null) {
        window.clearInterval(metaPollTimerRef.current);
      }
      let closedTicks = 0;
      metaPollTimerRef.current = window.setInterval(() => {
        if (!pendingOAuthRef.current) {
          if (metaPollTimerRef.current !== null) {
            window.clearInterval(metaPollTimerRef.current);
            metaPollTimerRef.current = null;
          }
          return;
        }
        let popupClosed = false;
        try {
          popupClosed = Boolean(popupRef.current && popupRef.current.closed);
        } catch {
          popupClosed = false;
        }
        if (Date.now() - startedAt > OAUTH_PENDING_TTL_MS && !exchangingOAuthRef.current) {
          pendingOAuthRef.current = null;
          savePendingOAuthToSession('meta', storeId, null);
          if (metaPollTimerRef.current !== null) {
            window.clearInterval(metaPollTimerRef.current);
            metaPollTimerRef.current = null;
          }
          popupRef.current = null;
          setConnectingOAuth(false);
          setOauthErrorNotice(
            'Timed out waiting for Meta sign-in. Click Connect Meta Apps to try again.'
          );
          void fetchStatus();
          return;
        }
        void (async () => {
          const outcome = await attemptMetaExchange();
          if (outcome === 'done' || outcome === 'error' || outcome === 'noop') {
            if (metaPollTimerRef.current !== null) {
              window.clearInterval(metaPollTimerRef.current);
              metaPollTimerRef.current = null;
            }
            popupRef.current = null;
            return;
          }
          if (popupClosed && outcome === 'pending' && !exchangingOAuthRef.current) {
            closedTicks += 1;
            if (closedTicks >= 2) {
              pendingOAuthRef.current = null;
              savePendingOAuthToSession('meta', storeId, null);
              if (metaPollTimerRef.current !== null) {
                window.clearInterval(metaPollTimerRef.current);
                metaPollTimerRef.current = null;
              }
              popupRef.current = null;
              setConnectingOAuth(false);
              void fetchStatus();
            }
          }
        })();
      }, 900);
    },
    [attemptMetaExchange, fetchStatus, storeId]
  );

  const startWaPolling = useCallback(
    (startedAt: number) => {
      if (waPollTimerRef.current !== null) {
        window.clearInterval(waPollTimerRef.current);
      }
      waPollTimerRef.current = window.setInterval(() => {
        if (!pendingWaOAuthRef.current) {
          if (waPollTimerRef.current !== null) {
            window.clearInterval(waPollTimerRef.current);
            waPollTimerRef.current = null;
          }
          return;
        }
        if (Date.now() - startedAt > OAUTH_PENDING_TTL_MS && !exchangingWaOAuthRef.current) {
          pendingWaOAuthRef.current = null;
          savePendingOAuthToSession('wa', storeId, null);
          if (waPollTimerRef.current !== null) {
            window.clearInterval(waPollTimerRef.current);
            waPollTimerRef.current = null;
          }
          setConnectingWaOAuth(false);
          setWaErrorNotice(
            'Timed out waiting for WhatsApp login to finish. Click Connect WhatsApp Business to try again.'
          );
          void fetchStatus();
          return;
        }
        void (async () => {
          const outcome = await attemptWaExchange();
          if (outcome === 'done' || outcome === 'error' || outcome === 'noop') {
            if (waPollTimerRef.current !== null) {
              window.clearInterval(waPollTimerRef.current);
              waPollTimerRef.current = null;
            }
          }
        })();
      }, 1200);
    },
    [attemptWaExchange, fetchStatus, storeId]
  );

  useEffect(() => {
    const savedMeta = loadPendingOAuthFromSession('meta', storeId);
    if (savedMeta && !pendingOAuthRef.current) {
      pendingOAuthRef.current = {
        state: savedMeta.state,
        exchangeSecret: savedMeta.exchangeSecret,
      };
      setConnectingOAuth(true);
      startMetaPolling(savedMeta.startedAt);
    }
    const savedWa = loadPendingOAuthFromSession('wa', storeId);
    if (savedWa && !pendingWaOAuthRef.current) {
      pendingWaOAuthRef.current = {
        state: savedWa.state,
        exchangeSecret: savedWa.exchangeSecret,
      };
      setConnectingWaOAuth(true);
      startWaPolling(savedWa.startedAt);
    }
  }, [storeId, startMetaPolling, startWaPolling]);

  const handleCancelMetaOAuth = () => {
    pendingOAuthRef.current = null;
    savePendingOAuthToSession('meta', storeId, null);
    if (metaPollTimerRef.current !== null) {
      window.clearInterval(metaPollTimerRef.current);
      metaPollTimerRef.current = null;
    }
    try {
      popupRef.current?.close();
    } catch {
      // ignore cross-origin close restrictions
    }
    popupRef.current = null;
    setConnectingOAuth(false);
    void fetchStatus();
  };

  const handleCancelWaOAuth = () => {
    pendingWaOAuthRef.current = null;
    savePendingOAuthToSession('wa', storeId, null);
    if (waPollTimerRef.current !== null) {
      window.clearInterval(waPollTimerRef.current);
      waPollTimerRef.current = null;
    }
    try {
      waPopupRef.current?.close();
    } catch {
      // ignore cross-origin close restrictions
    }
    waPopupRef.current = null;
    setConnectingWaOAuth(false);
    void fetchStatus();
  };

  const handleConnectMetaOAuth = async (opts?: { manage?: boolean }) => {
    if (isDemo) {
      onShowToast('Demo store uses sample channels. Sign in with Google to connect your Meta Apps.');
      return;
    }
    const effectivePlan = getEffectivePlanState(store);
    const alreadyHasMeta = Boolean(store.metaPageId || oauthStatus?.connectedStorePage);
    if (!alreadyHasMeta && countConnectedSocialChannels(store) >= effectivePlan.entitlements.maxChannels) {
      setOauthErrorNotice(
        `Channel limit reached on ${effectivePlan.effectivePlan.name} (${effectivePlan.entitlements.maxChannels} channel max). Upgrade in Plan & Billing (Profile → Upgrade) to connect more.`
      );
      onOpenBillingPage?.();
      return;
    }
    const user = auth.currentUser;
    if (!user || connectingOAuth) return;
    setConnectingOAuth(true);
    setOauthErrorNotice(null);

    try {
      const token = await user.getIdToken();
      const res = await fetch(
        `/api/social-connect/meta/start?storeId=${encodeURIComponent(storeId)}${
          opts?.manage ? '&manage=true' : ''
        }`,
        {
          headers: { Authorization: `Bearer ${token}` },
          credentials: 'include',
        }
      );
      const data = (await res.json()) as {
        url?: string;
        state?: string;
        exchangeSecret?: string;
        error?: string;
      };
      if (!res.ok || !data.url || !data.state || !data.exchangeSecret) {
        setConnectingOAuth(false);
        const msg =
          data.error || 'Meta Apps connection is not configured on this server yet.';
        setOauthErrorNotice(msg);
        onShowToast(msg);
        return;
      }

      const startedAt = Date.now();
      pendingOAuthRef.current = { state: data.state, exchangeSecret: data.exchangeSecret };
      savePendingOAuthToSession('meta', storeId, {
        state: data.state,
        exchangeSecret: data.exchangeSecret,
        startedAt,
      });

      const popup = window.open(
        data.url,
        'meta_oauth_popup',
        'width=620,height=720,scrollbars=yes,resizable=yes'
      );

      if (!popup) {
        pendingOAuthRef.current = null;
        savePendingOAuthToSession('meta', storeId, null);
        setConnectingOAuth(false);
        setOauthErrorNotice('Pop-up blocked. Please allow pop-ups for this site and try again.');
        onShowToast('Pop-up blocked. Please allow pop-ups for this site and try again.');
        return;
      }

      popupRef.current = popup;
      startMetaPolling(startedAt);
    } catch {
      pendingOAuthRef.current = null;
      savePendingOAuthToSession('meta', storeId, null);
      setConnectingOAuth(false);
      setOauthErrorNotice('Network error starting Meta connection.');
      onShowToast('Network error starting Meta connection.');
    }
  };

  const handleBindSelectedPage = async (pageIdOverride?: string) => {
    const targetPageId = pageIdOverride ?? selectedPageId;
    const user = auth.currentUser;
    if (!user || !targetPageId || bindingPage) return;
    setSelectedPageId(targetPageId);
    setBindingPage(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/social-connect/meta/select-page', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ storeId, pageId: targetPageId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        pageId?: string;
        pageName?: string;
        igUsername?: string;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.pageId) {
        onShowToast(data.error || 'Could not bind selected Facebook Page.');
        return;
      }

      if (data.sealedConnection) {
        lastSavedSealedRef.current = data.sealedConnection;
        await saveStoreSealedMetaConnection(storeId, data.pageId, data.sealedConnection);
      }

      await updateStoreMetaConnection(storeId, {
        metaPageId: data.pageId,
        metaPageName: data.pageName || 'Facebook Page',
        metaIgUsername: data.igUsername || '',
      });
      setConnectedPageIds([data.pageId]);
      onShowToast(`Connected ${data.pageName}${data.igUsername ? ` (${data.igUsername})` : ''}!`);
      await fetchStatus();
    } finally {
      setBindingPage(false);
    }
  };

  const handleTogglePage = async (pageId: string) => {
    if (isDemo) {
      onShowToast('Demo store channels cannot be modified in preview mode.');
      return;
    }
    const user = auth.currentUser;
    if (!user || bindingPage) return;

    const currentIds =
      connectedPageIds.length > 0
        ? connectedPageIds
        : store.metaPageId
          ? [store.metaPageId]
          : [];

    const nextIds = currentIds.includes(pageId)
      ? currentIds.filter((id) => id !== pageId)
      : [...currentIds, pageId];

    setBindingPage(true);
    try {
      const token = await user.getIdToken();
      if (nextIds.length === 0) {
        await fetch('/api/social-connect/meta/disconnect', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          credentials: 'include',
          body: JSON.stringify({ storeId, scope: 'page' }),
        });
        setConnectedPageIds([]);
        lastSavedSealedRef.current = '';
        await clearStoreSealedMetaConnection(storeId);
        await updateStoreMetaConnection(storeId, {
          metaPageId: '',
          metaPageName: '',
          metaIgUsername: '',
        });
        onShowToast('All Facebook Pages unselected.');
        await fetchStatus();
        return;
      }

      const res = await fetch('/api/social-connect/meta/select-pages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ storeId, pageIds: nextIds }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        connectedPageIds?: string[];
        connectedPages?: Array<{ pageId: string; pageName: string; igUsername: string }>;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        onShowToast(data.error || 'Could not update selected Facebook Pages.');
        return;
      }

      const updatedIds = data.connectedPageIds || nextIds;
      setConnectedPageIds(updatedIds);

      if (data.sealedConnection) {
        lastSavedSealedRef.current = data.sealedConnection;
        await saveStoreSealedMetaConnection(
          storeId,
          updatedIds[0] || pageId,
          data.sealedConnection
        );
      }

      const primary = data.connectedPages?.[0];
      if (primary) {
        await updateStoreMetaConnection(storeId, {
          metaPageId: primary.pageId,
          metaPageName:
            data.connectedPages && data.connectedPages.length > 1
              ? `${data.connectedPages.length} Pages active (${data.connectedPages.map((p) => p.pageName).join(', ')})`
              : primary.pageName,
          metaIgUsername: data.connectedPages
            ? data.connectedPages.map((p) => p.igUsername).filter(Boolean).join(', ')
            : primary.igUsername,
        });
      }

      onShowToast(
        updatedIds.length === 1
          ? `Connected ${primary?.pageName || 'Facebook Page'}!`
          : `Connected ${updatedIds.length} Facebook Pages!`
      );
      await fetchStatus();
    } finally {
      setBindingPage(false);
    }
  };

  const handleDisconnectMeta = async (scope: 'all' | 'page' | 'whatsapp' = 'all') => {
    if (isDemo) {
      onShowToast('Demo store channels cannot be disconnected in preview mode.');
      return;
    }
    const user = auth.currentUser;
    if (!user || disconnectingOAuth) return;
    setDisconnectingOAuth(true);
    try {
      const token = await user.getIdToken();
      await fetch('/api/social-connect/meta/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ storeId, scope }),
      });
      if (scope === 'all' || scope === 'page') {
        setConnectedPageIds([]);
        lastSavedSealedRef.current = '';
        await clearStoreSealedMetaConnection(storeId);
        await updateStoreMetaConnection(storeId, {
          metaPageId: '',
          metaPageName: '',
          metaIgUsername: '',
        });
      }
      if (scope === 'all' || scope === 'whatsapp') {
        lastSavedWaSealedRef.current = '';
        await clearStoreSealedWhatsAppConnection(storeId);
        await updateStoreWhatsAppConnection(storeId, {
          waPhoneNumberId: '',
          waDisplayPhone: '',
        });
        setWaStatus((prev) =>
          prev
            ? {
                ...prev,
                connected: false,
                phoneNumberId: '',
                wabaId: '',
                displayPhone: '',
                verifiedName: '',
                availablePhones: [],
                sealedConnection: null,
              }
            : null
        );
      }
      if (scope === 'all') {
        setOauthStatus((prev) =>
          prev
            ? {
                ...prev,
                sessionConnected: false,
                facebook: null,
                instagram: null,
                whatsapp: null,
                availablePages: [],
                availablePhones: [],
                connectedStorePage: null,
                sealedMetaConnection: null,
                sealedConnection: null,
                sealedWaConnection: null,
              }
            : null
        );
      }
      onShowToast(
        scope === 'page'
          ? 'Disconnected Facebook Page & Instagram.'
          : scope === 'whatsapp'
            ? 'Disconnected WhatsApp Business.'
            : 'Disconnected all Meta Apps from this shop.'
      );
      await fetchStatus();
    } finally {
      setDisconnectingOAuth(false);
    }
  };

  const handleBindSelectedWaPhone = async (phoneIdOverride?: string) => {
    const targetPhoneId = phoneIdOverride ?? selectedWaPhoneId;
    const user = auth.currentUser;
    if (!user || !targetPhoneId || bindingWaPhone) return;
    setSelectedWaPhoneId(targetPhoneId);
    setBindingWaPhone(true);
    setWaErrorNotice(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/social-connect/meta/select-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        credentials: 'include',
        body: JSON.stringify({ storeId, phoneNumberId: targetPhoneId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        phoneNumberId?: string;
        displayPhone?: string;
        verifiedName?: string;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.phoneNumberId) {
        const errMsg = data.error || 'Could not bind selected WhatsApp phone number.';
        setWaErrorNotice(errMsg);
        onShowToast(errMsg);
        return;
      }
      if (data.sealedConnection) {
        lastSavedWaSealedRef.current = data.sealedConnection;
        await saveStoreSealedWhatsAppConnection(storeId, data.phoneNumberId, data.sealedConnection);
      }
      await updateStoreWhatsAppConnection(storeId, {
        waPhoneNumberId: data.phoneNumberId,
        waDisplayPhone: data.displayPhone || data.phoneNumberId,
      });
      onShowToast(`Connected WhatsApp (${data.displayPhone || data.phoneNumberId})!`);
      await fetchStatus();
    } finally {
      setBindingWaPhone(false);
    }
  };

  const handleSaveEsewaConfig = async (useSandboxPreset = false) => {
    const user = auth.currentUser;
    if (!user || savingEsewa) return;
    setEsewaErrorNotice(null);
    setSavingEsewa(true);
    try {
      const targetEnv: EsewaEnv = useSandboxPreset ? 'sandbox' : esewaEnv;
      const targetCode = useSandboxPreset ? 'EPAYTEST' : esewaProductCode.trim();
      const token = await user.getIdToken();
      const res = await fetch('/api/esewa/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          env: targetEnv,
          productCode: targetCode,
          secretKey: useSandboxPreset ? '' : esewaSecretInput.trim(),
          useSandboxPreset,
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        env?: EsewaEnv;
        productCode?: string;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.productCode) {
        const msg = data.error || 'Could not save eSewa credentials.';
        setEsewaErrorNotice(msg);
        onShowToast(msg);
        return;
      }

      if (data.sealedConnection) {
        await saveStoreSealedEsewaConnection(storeId, data.productCode, data.sealedConnection);
      }
      await updateStoreEsewaSettings(storeId, {
        esewaEnabled: true,
        esewaEnv: data.env === 'live' ? 'live' : 'sandbox',
        esewaProductCode: data.productCode,
      });

      setEsewaEnv(data.env === 'live' ? 'live' : 'sandbox');
      setEsewaProductCode(data.productCode);
      setEsewaSecretInput('');
      setEsewaStatus({
        configured: true,
        env: data.env === 'live' ? 'live' : 'sandbox',
        productCode: data.productCode,
      });
      onShowToast(
        data.env === 'sandbox'
          ? 'eSewa Sandbox (EPAYTEST) activated on your checkout links!'
          : `eSewa Live (${data.productCode}) activated on your checkout links!`
      );
      await fetchStatus();
    } catch {
      setEsewaErrorNotice('Network error saving eSewa gateway settings.');
    } finally {
      setSavingEsewa(false);
    }
  };

  const handleDisableEsewa = async () => {
    const user = auth.currentUser;
    if (!user || savingEsewa) return;
    setEsewaErrorNotice(null);
    setSavingEsewa(true);
    try {
      const token = await user.getIdToken();
      await fetch('/api/esewa/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId }),
      });
      await clearStoreSealedEsewaConnection(storeId);
      await updateStoreEsewaSettings(storeId, {
        esewaEnabled: false,
        esewaEnv: store.esewaEnv === 'live' ? 'live' : 'sandbox',
        esewaProductCode: '',
      });
      setEsewaSecretInput('');
      setEsewaProductCode('');
      setEsewaStatus({ configured: false, env: 'sandbox', productCode: '' });
      onShowToast('Disabled eSewa checkout.');
      await fetchStatus();
    } finally {
      setSavingEsewa(false);
    }
  };

  const handleSaveKhaltiConfig = async () => {
    const user = auth.currentUser;
    if (!user || savingKhalti) return;
    setKhaltiErrorNotice(null);
    setSavingKhalti(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/khalti/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          env: khaltiEnv,
          publicKey: khaltiPublicKey.trim(),
          merchantId: khaltiMerchantId.trim(),
          secretKey: khaltiSecretInput.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        env?: EsewaEnv;
        publicKey?: string;
        merchantId?: string;
        sealedConnection?: string | null;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg = data.error || 'Could not save Khalti credentials.';
        setKhaltiErrorNotice(msg);
        onShowToast(msg);
        return;
      }

      const resolvedEnv: EsewaEnv = data.env === 'live' ? 'live' : 'sandbox';
      if (data.sealedConnection) {
        await saveStoreSealedKhaltiConnection(
          storeId,
          data.merchantId || resolvedEnv,
          data.sealedConnection
        );
      }
      const { synced } = await updateStoreKhaltiSettings(storeId, {
        khaltiEnabled: true,
        khaltiEnv: resolvedEnv,
        khaltiPublicKey: data.publicKey ?? khaltiPublicKey.trim(),
        khaltiMerchantId: data.merchantId ?? khaltiMerchantId.trim(),
      });

      setKhaltiEnv(resolvedEnv);
      setKhaltiPublicKey(data.publicKey ?? khaltiPublicKey.trim());
      setKhaltiMerchantId(data.merchantId ?? khaltiMerchantId.trim());
      setKhaltiSecretInput('');
      setKhaltiStatus({
        configured: true,
        env: resolvedEnv,
        publicKey: data.publicKey ?? khaltiPublicKey.trim(),
        merchantId: data.merchantId ?? khaltiMerchantId.trim(),
      });
      if (!synced) {
        const warnMsg =
          'Khalti credentials saved, but syncing to your public checkout page failed. Refresh and click Update Khalti Settings again.';
        setKhaltiErrorNotice(warnMsg);
        onShowToast(warnMsg);
      } else {
        onShowToast(
          resolvedEnv === 'sandbox'
            ? 'Khalti Sandbox activated on your checkout links!'
            : 'Khalti Live activated on your checkout links!'
        );
      }
      await fetchStatus();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Network error saving Khalti gateway settings.';
      setKhaltiErrorNotice(msg);
      onShowToast(msg);
    } finally {
      setSavingKhalti(false);
    }
  };

  const handleSavePathaoConfig = async (mode?: 'sandbox' | 'live') => {
    const user = auth.currentUser;
    if (!user || savingPathao) return;
    const targetEnv = mode ?? pathaoEnv;
    setPathaoErrorNotice(null);
    setSavingPathao(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/pathao/connect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          env: targetEnv,
          clientId: pathaoClientId.trim(),
          clientSecret: pathaoClientSecret.trim(),
          username: pathaoUsername.trim(),
          password: pathaoPassword.trim(),
          pathaoStoreId: pathaoStoreId.trim(),
        }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        env?: 'sandbox' | 'live';
        clientId?: string;
        username?: string;
        pathaoStoreId?: string;
        sealedToken?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        const msg = data.error || 'Could not save Pathao Parcel settings.';
        setPathaoErrorNotice(msg);
        onShowToast(msg);
        return;
      }

      const resolvedEnv: 'sandbox' | 'live' = data.env === 'live' ? 'live' : 'sandbox';
      if (data.sealedToken) {
        await saveStoreSealedPathaoConnection(
          storeId,
          data.clientId || resolvedEnv,
          data.sealedToken
        );
      }
      await updateStorePathaoSettings(storeId, {
        pathaoEnabled: true,
        pathaoEnv: resolvedEnv,
        pathaoClientId: data.clientId ?? pathaoClientId.trim(),
        pathaoUsername: data.username ?? pathaoUsername.trim(),
        pathaoStoreId: data.pathaoStoreId ?? pathaoStoreId.trim(),
      });

      setPathaoEnv(resolvedEnv);
      setPathaoClientId(data.clientId ?? pathaoClientId.trim());
      setPathaoUsername(data.username ?? pathaoUsername.trim());
      setPathaoStoreId(data.pathaoStoreId ?? pathaoStoreId.trim());
      setPathaoClientSecret('');
      setPathaoPassword('');
      setPathaoStatus({
        configured: true,
        env: resolvedEnv,
        clientId: data.clientId ?? pathaoClientId.trim(),
        username: data.username ?? pathaoUsername.trim(),
        pathaoStoreId: data.pathaoStoreId ?? pathaoStoreId.trim(),
      });
      onShowToast(
        resolvedEnv === 'sandbox'
          ? 'Pathao Sandbox API connected! You can now book test consignments.'
          : 'Pathao Live Merchant API connected!'
      );
      await fetchStatus();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Network error saving Pathao Parcel API settings.';
      setPathaoErrorNotice(msg);
      onShowToast(msg);
    } finally {
      setSavingPathao(false);
    }
  };

  const handleDisablePathao = async () => {
    const user = auth.currentUser;
    if (!user || savingPathao) return;
    setPathaoErrorNotice(null);
    setSavingPathao(true);
    try {
      const token = await user.getIdToken();
      await fetch('/api/pathao/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId }),
      });
      await clearStoreSealedPathaoConnection(storeId);
      await updateStorePathaoSettings(storeId, {
        pathaoEnabled: false,
        pathaoEnv: pathaoEnv,
        pathaoClientId: '',
        pathaoUsername: '',
        pathaoStoreId: '',
      });
      setPathaoStatus({
        configured: false,
        env: 'sandbox',
        clientId: '',
        username: '',
        pathaoStoreId: '',
      });
      setPathaoClientSecret('');
      setPathaoPassword('');
      onShowToast('Pathao Parcel API disconnected.');
      await fetchStatus();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.message ? err.message : 'Could not disconnect Pathao API.';
      setPathaoErrorNotice(msg);
      onShowToast(msg);
    } finally {
      setSavingPathao(false);
    }
  };

  const handleDisableKhalti = async () => {
    const user = auth.currentUser;
    if (!user || savingKhalti) return;
    setKhaltiErrorNotice(null);
    setSavingKhalti(true);
    try {
      const token = await user.getIdToken();
      await fetch('/api/khalti/disconnect', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId }),
      });
      await clearStoreSealedKhaltiConnection(storeId);
      await updateStoreKhaltiSettings(storeId, {
        khaltiEnabled: false,
        khaltiEnv: store.khaltiEnv === 'live' ? 'live' : 'sandbox',
        khaltiPublicKey: '',
        khaltiMerchantId: '',
      });
      setKhaltiSecretInput('');
      setKhaltiPublicKey('');
      setKhaltiMerchantId('');
      setKhaltiStatus({ configured: false, env: 'sandbox', publicKey: '', merchantId: '' });
      onShowToast('Disabled Khalti checkout.');
      await fetchStatus();
    } finally {
      setSavingKhalti(false);
    }
  };

  const handleUploadQrImage = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setDecodingQr(true);
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 1400;
          const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * scale));
          const height = Math.max(1, Math.round(img.height * scale));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            setDecodingQr(false);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
          const imageData = ctx.getImageData(0, 0, width, height);
          const decoded = jsQR(imageData.data, width, height, {
            inversionAttempts: 'attemptBoth',
          });
          if (decoded?.data) {
            setPaymentQrPayload(decoded.data.slice(0, 600));
            onShowToast('Merchant QR decoded! Click Save to apply.');
          } else {
            onShowToast(
              'Could not read a QR code from that image. Paste the QR text or payment link instead.'
            );
          }
        } finally {
          setDecodingQr(false);
        }
      };
      img.onerror = () => {
        setDecodingQr(false);
        onShowToast('Invalid image file selected.');
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  };

  const parsedCommentKeywords = () =>
    commentKeywordsText
      .split(',')
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean);

  const saveConfiguration = async (options?: {
    nextTab?: SetupTabId;
    finishOnboarding?: boolean;
    keepOnboardingOpen?: boolean;
  }): Promise<boolean> => {
    const trimmedName = storeName.trim();
    if (!trimmedName) {
      setActiveTab('basics');
      setStoreNameError('Please enter your store name to continue.');
      window.setTimeout(() => storeNameInputRef.current?.focus(), 0);
      return false;
    }
    if (savingStore) return false;

    setStoreNameError('');
    setSaveError(null);
    setSavingStore(true);
    try {
      const cleanList = (text: string) =>
        text
          .split(',')
          .map((k) => clampString(k.toLowerCase(), 40))
          .filter(Boolean)
          .slice(0, 20);

      const cleanGeneralKeywords = parsedCommentKeywords();
      const cleanPriceKeywords = cleanList(commentPriceKeywordsText);
      const cleanDeliveryKeywords = cleanList(commentDeliveryKeywordsText);
      const cleanLocationKeywords = cleanList(commentLocationKeywordsText);

      const arraysEqual = (a: string[], b: string[]) =>
        a.length === b.length && a.every((v, idx) => v === b[idx]);
      const contactsDirty =
        JSON.stringify(courierContacts) !== JSON.stringify(store.courierContacts ?? {});
      const hasCourierContacts =
        Object.keys(courierContacts).length > 0 ||
        Boolean(store.courierContacts && Object.keys(store.courierContacts).length > 0);

      const basicsDirty =
        trimmedName !== (store.storeName ?? '') ||
        currency !== (store.currency || 'NPR') ||
        shopLocation.trim() !== (store.shopLocation ?? '') ||
        shopMapUrl.trim() !== (store.shopMapUrl ?? '') ||
        panVatNumber.trim() !== (store.panVatNumber ?? '');

      const channelsDirty =
        aiTone !== (store.aiTone || 'friendly') ||
        replyLanguage !== (store.replyLanguage ?? 'auto') ||
        commentTriggerEnabled !== (store.commentTriggerEnabled !== false) ||
        commentReplyMode !== (store.commentReplyMode ?? 'private_dm') ||
        !arraysEqual(cleanGeneralKeywords, store.commentKeywords ?? DEFAULT_GENERAL_KEYWORDS) ||
        commentAutoReplyTemplate !== (store.commentAutoReplyTemplate ?? DEFAULT_GENERAL_TEMPLATE) ||
        !arraysEqual(cleanPriceKeywords, store.commentPriceKeywords ?? DEFAULT_PRICE_KEYWORDS) ||
        commentPriceTemplate !== (store.commentPriceTemplate ?? DEFAULT_PRICE_TEMPLATE) ||
        !arraysEqual(
          cleanDeliveryKeywords,
          store.commentDeliveryKeywords ?? DEFAULT_DELIVERY_KEYWORDS
        ) ||
        commentDeliveryTemplate !==
          (store.commentDeliveryTemplate ?? DEFAULT_DELIVERY_TEMPLATE) ||
        !arraysEqual(
          cleanLocationKeywords,
          store.commentLocationKeywords ?? DEFAULT_LOCATION_KEYWORDS
        ) ||
        commentLocationTemplate !==
          (store.commentLocationTemplate ?? DEFAULT_LOCATION_TEMPLATE);

      const shippingDirty =
        codEnabled !== (store.codEnabled !== false) ||
        shippingFee !==
          (Number.isFinite(Number(store.shippingFee)) ? Number(store.shippingFee) : 0) ||
        outsideValleyShippingFee !==
          (Number.isFinite(Number(store.outsideValleyShippingFee ?? store.shippingFee))
            ? Number(store.outsideValleyShippingFee ?? store.shippingFee)
            : 0) ||
        freeShippingThreshold !==
          (Number.isFinite(Number(store.freeShippingThreshold))
            ? Math.max(0, Number(store.freeShippingThreshold))
            : 0) ||
        shippingPolicy !== (store.shippingPolicy ?? '') ||
        defaultCourier.trim() !==
          (store.defaultCourier !== undefined ? store.defaultCourier : 'Pathao Parcel') ||
        !arraysEqual(enabledCouriers, deriveEnabledCouriers(store)) ||
        contactsDirty;

      const paymentDirty =
        codEnabled !== (store.codEnabled !== false) ||
        paymentLabel !== (store.paymentLabel ?? '') ||
        paymentLinkUrl !== (store.paymentLinkUrl ?? '') ||
        paymentQrPayload !== (store.paymentQrPayload ?? '') ||
        paymentInstructions !== (store.paymentInstructions ?? '');

      const settingsPayload: Parameters<typeof updateStoreSettings>[1] = {};

      if (activeTab === 'basics' || basicsDirty) {
        settingsPayload.storeName = trimmedName;
        settingsPayload.currency = currency;
        settingsPayload.shopLocation = shopLocation.trim();
        settingsPayload.shopMapUrl = shopMapUrl.trim();
        settingsPayload.panVatNumber = panVatNumber.trim();
      }
      if (activeTab === 'channels' || channelsDirty) {
        settingsPayload.aiTone = aiTone;
        settingsPayload.replyLanguage = replyLanguage;
        settingsPayload.commentTriggerEnabled = commentTriggerEnabled;
        settingsPayload.commentReplyMode = commentReplyMode;
        settingsPayload.commentKeywords = cleanGeneralKeywords;
        settingsPayload.commentAutoReplyTemplate = commentAutoReplyTemplate;
        settingsPayload.commentPriceKeywords = cleanPriceKeywords;
        settingsPayload.commentPriceTemplate = commentPriceTemplate;
        settingsPayload.commentDeliveryKeywords = cleanDeliveryKeywords;
        settingsPayload.commentDeliveryTemplate = commentDeliveryTemplate;
        settingsPayload.commentLocationKeywords = cleanLocationKeywords;
        settingsPayload.commentLocationTemplate = commentLocationTemplate;
      }
      if (activeTab === 'shipping' || shippingDirty) {
        settingsPayload.codEnabled = codEnabled;
        settingsPayload.shippingFee = shippingFee;
        settingsPayload.outsideValleyShippingFee = outsideValleyShippingFee;
        settingsPayload.freeShippingThreshold = freeShippingThreshold;
        settingsPayload.shippingPolicy = shippingPolicy;
        settingsPayload.defaultCourier = defaultCourier.trim();
        settingsPayload.enabledCouriers = enabledCouriers;
        if (hasCourierContacts || contactsDirty) {
          settingsPayload.courierContacts = courierContacts;
        }
      }
      if (activeTab === 'payment' || paymentDirty) {
        settingsPayload.codEnabled = codEnabled;
        settingsPayload.paymentLabel = paymentLabel;
        settingsPayload.paymentLinkUrl = paymentLinkUrl;
        settingsPayload.paymentQrPayload = paymentQrPayload;
        settingsPayload.paymentInstructions = paymentInstructions;
      }

      const nextSetupCompleted = options?.finishOnboarding
        ? true
        : onboardingMode || options?.keepOnboardingOpen
          ? Boolean(store.setupCompleted)
          : true;
      if (options?.finishOnboarding || nextSetupCompleted !== Boolean(store.setupCompleted)) {
        settingsPayload.setupCompleted = nextSetupCompleted;
      }

      if (isDemo) {
        onDemoUpdateStore?.(settingsPayload);
        onShowToast(
          options?.keepOnboardingOpen
            ? 'Shop basics saved in demo session.'
            : 'Saved in demo session. Sign in with Google to persist to your live store.'
        );
        if (options?.nextTab) {
          setActiveTab(options.nextTab);
        }
        if (options?.finishOnboarding) {
          onSetupCompleted?.();
        }
        return true;
      }

      await updateStoreSettings(storeId, settingsPayload);

      const currentUser = auth.currentUser;
      if (currentUser && (activeTab === 'channels' || channelsDirty || basicsDirty)) {
        try {
          const token = await currentUser.getIdToken();
          await fetch('/api/channels/trigger-config', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              enabled: commentTriggerEnabled,
              replyMode: commentReplyMode,
              storeName: trimmedName,
              currency,
              shippingFee,
              shippingPolicy,
              shopLocation: shopLocation.trim(),
              shopMapUrl: shopMapUrl.trim(),
              keywords: cleanGeneralKeywords,
              template: commentAutoReplyTemplate,
              priceKeywords: cleanPriceKeywords,
              priceTemplate: commentPriceTemplate,
              deliveryKeywords: cleanDeliveryKeywords,
              deliveryTemplate: commentDeliveryTemplate,
              locationKeywords: cleanLocationKeywords,
              locationTemplate: commentLocationTemplate,
            }),
          });
        } catch {
          // ignore transient sync errors
        }
      }

      if (options?.finishOnboarding) {
        onShowToast('Store configured! Opening your Inbox.');
        onSetupCompleted?.();
      } else if (options?.keepOnboardingOpen) {
        onShowToast('Shop basics saved. Now connect your channels.');
      } else if (options?.nextTab) {
        onShowToast('Shop details saved.');
        setActiveTab(options.nextTab);
      } else {
        onShowToast('Store configuration saved.');
      }
      return true;
    } catch (err) {
      console.error('[ChannelsView] saveConfiguration error:', err);
      const raw = err instanceof Error ? err.message : '';
      let parsedMessage = 'Could not save store details. Please try again.';
      try {
        const info = JSON.parse(raw) as {
          error?: string;
          path?: string | null;
          authInfo?: {
            userId?: string | null;
            email?: string | null;
            emailVerified?: boolean | null;
          };
        };
        if (
          info?.authInfo?.emailVerified === false ||
          info?.error?.includes('tokenVerified=false')
        ) {
          parsedMessage =
            'Your email address is not verified yet. Please verify your email or sign in with a verified Google account, then try saving again.';
        } else if (
          info?.authInfo?.userId &&
          info?.path &&
          info.path.startsWith('stores/') &&
          info.path !== `stores/${info.authInfo.userId}`
        ) {
          parsedMessage =
            'Permission check failed: only the shop owner account can modify store settings.';
        } else if (info?.error) {
          parsedMessage = `Could not save store details: ${info.error}${info.path ? ` (${info.path})` : ''}`;
        }
      } catch {
        if (raw.toLowerCase().includes('missing or insufficient permissions') || raw.toLowerCase().includes('permission')) {
          parsedMessage =
            'Could not save store details (permission check failed). Please sign in with a verified Google account or refresh and try again.';
        }
      }
      setSaveError(parsedMessage);
      onShowToast(parsedMessage);
      return false;
    } finally {
      setSavingStore(false);
    }
  };

  const isPathaoReady = Boolean(store.pathaoEnabled || pathaoStatus?.configured);
  const pathaoActiveEnv: 'sandbox' | 'live' =
    (pathaoStatus?.env ?? store.pathaoEnv) === 'live' ? 'live' : 'sandbox';

  const activeConnectedPage = oauthStatus?.connectedStorePage ?? (
    store.metaPageId
      ? {
          pageId: store.metaPageId,
          pageName: store.metaPageName || 'Connected Page',
          igUsername: store.metaIgUsername || '',
        }
      : null
  );

  const serverMissingPageToken = Boolean(
    activeConnectedPage &&
      oauthStatus &&
      !oauthStatus.connectedStorePage &&
      webhookStatus &&
      !webhookStatus.metaPageTokenConfigured
  );

  const metaReady = Boolean(activeConnectedPage && !serverMissingPageToken);
  const waReady = Boolean(waStatus?.connected);
  const connectedChannelCount = Number(metaReady) + Number(waReady);

  let expectedOrigin = '';
  try {
    expectedOrigin =
      typeof window !== 'undefined' && oauthCallbackUrl
        ? new URL(oauthCallbackUrl, window.location.origin).origin
        : '';
  } catch {
    expectedOrigin = '';
  }
  const hasOriginMismatch =
    typeof window !== 'undefined' &&
    Boolean(expectedOrigin) &&
    expectedOrigin !== window.location.origin;

  const hasQrReady = Boolean(paymentQrPayload.trim() || paymentLinkUrl.trim());
  const activePaymentMethodCount =
    Number(codEnabled) +
    Number(hasQrReady) +
    Number(Boolean(store.esewaEnabled)) +
    Number(Boolean(store.khaltiEnabled));

  const savedEnabledCouriers = deriveEnabledCouriers(store);
  const isShippingDirty =
    codEnabled !== (store.codEnabled !== false) ||
    shippingFee !== (Number.isFinite(Number(store.shippingFee)) ? Number(store.shippingFee) : 0) ||
    outsideValleyShippingFee !==
      (Number.isFinite(Number(store.outsideValleyShippingFee ?? store.shippingFee))
        ? Number(store.outsideValleyShippingFee ?? store.shippingFee)
        : 0) ||
    freeShippingThreshold !==
      (Number.isFinite(Number(store.freeShippingThreshold))
        ? Math.max(0, Number(store.freeShippingThreshold))
        : 0) ||
    shippingPolicy !== (store.shippingPolicy ?? '') ||
    defaultCourier.trim() !==
      (store.defaultCourier !== undefined ? store.defaultCourier : 'Pathao Parcel') ||
    enabledCouriers.length !== savedEnabledCouriers.length ||
    enabledCouriers.some((v, idx) => v !== savedEnabledCouriers[idx]) ||
    JSON.stringify(courierContacts) !== JSON.stringify(store.courierContacts ?? {});

  const isPaymentDirty =
    codEnabled !== (store.codEnabled !== false) ||
    paymentLabel !== (store.paymentLabel ?? '') ||
    paymentLinkUrl !== (store.paymentLinkUrl ?? '') ||
    paymentQrPayload !== (store.paymentQrPayload ?? '') ||
    paymentInstructions !== (store.paymentInstructions ?? '');

  const tabs: Array<{
    id: SetupTabId;
    step: string;
    label: string;
    shortLabel: string;
    statusLabel: string;
    statusClass: string;
    icon: typeof Store;
  }> = [
    {
      id: 'basics',
      step: '1',
      label: 'Shop Details',
      shortLabel: 'Shop',
      statusLabel: storeName.trim() ? 'Ready' : 'Required',
      statusClass: storeName.trim() ? 'text-[#16A34A]' : 'text-[#2563EB]',
      icon: Store,
    },
    {
      id: 'channels',
      step: '2',
      label: 'Social Channels',
      shortLabel: 'Social',
      statusLabel:
        connectedChannelCount > 0
          ? `${connectedChannelCount} connected`
          : 'Not connected',
      statusClass: connectedChannelCount > 0 ? 'text-[#16A34A]' : 'text-[#64748B]',
      icon: Radio,
    },
    {
      id: 'shipping',
      step: '3',
      label: 'Delivery',
      shortLabel: 'Delivery',
      statusLabel: isPathaoReady || defaultCourier.trim() ? 'Ready' : 'Optional',
      statusClass: isPathaoReady || defaultCourier.trim() ? 'text-[#16A34A]' : 'text-[#64748B]',
      icon: Truck,
    },
    {
      id: 'payment',
      step: '4',
      label: 'Payment',
      shortLabel: 'Payment',
      statusLabel:
        activePaymentMethodCount > 0
          ? `${activePaymentMethodCount} active`
          : 'Not set',
      statusClass: activePaymentMethodCount > 0 ? 'text-[#16A34A]' : 'text-[#64748B]',
      icon: QrCode,
    },
  ];

  const metaConnectorProps = {
    configured: Boolean(oauthStatus?.configured ?? oauthStatus?.metaOAuthConfigured ?? true),
    facebook:
      oauthStatus?.facebook ??
      (activeConnectedPage
        ? {
            connected: true,
            pageId: activeConnectedPage.pageId,
            pageName: activeConnectedPage.pageName,
            connectedPageIds,
          }
        : null),
    instagram:
      oauthStatus?.instagram ??
      (activeConnectedPage?.igUsername
        ? {
            connected: true,
            username: activeConnectedPage.igUsername,
            linkedPageName: activeConnectedPage.pageName,
          }
        : null),
    whatsapp: oauthStatus?.whatsapp?.connected
      ? oauthStatus.whatsapp
      : waStatus?.connected && waStatus.phoneNumberId
        ? {
            connected: true,
            phoneNumberId: waStatus.phoneNumberId,
            wabaId: waStatus.wabaId || '',
            displayPhone: waStatus.displayPhone || waStatus.phoneNumberId,
            verifiedName: waStatus.verifiedName || '',
          }
        : store.waPhoneNumberId
          ? {
              connected: true,
              phoneNumberId: store.waPhoneNumberId,
              wabaId: '',
              displayPhone: store.waDisplayPhone || store.waPhoneNumberId,
              verifiedName: '',
            }
          : null,
    availablePages: oauthStatus?.availablePages ?? [],
    connectedPageIds,
    availablePhones:
      oauthStatus?.availablePhones && oauthStatus.availablePhones.length > 0
        ? oauthStatus.availablePhones
        : waStatus?.availablePhones ?? [],
    connecting: connectingOAuth || connectingWaOAuth,
    bindingPage,
    bindingPhone: bindingWaPhone,
    disconnecting: disconnectingOAuth,
    errorNotice: oauthErrorNotice || waErrorNotice || null,
    onConnectMeta: (opts?: { manage?: boolean }) => void handleConnectMetaOAuth(opts),
    onCancelConnect: () => {
      handleCancelMetaOAuth();
      handleCancelWaOAuth();
    },
    onTogglePage: (pageId: string) => void handleTogglePage(pageId),
    onSelectPage: (pageId: string) => void handleBindSelectedPage(pageId),
    onSelectPhone: (phoneNumberId: string) => void handleBindSelectedWaPhone(phoneNumberId),
    onDisconnectAll: () => void handleDisconnectMeta('all'),
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          {onboardingMode && (
            <div className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
              Quick Setup · 4 Steps
            </div>
          )}
          <h1 className="font-display text-base sm:text-lg font-semibold text-[#0F172A]">
            {onboardingMode ? 'Set up your social shop' : 'Store Settings'}
          </h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {onboardingMode
              ? 'Complete these four quick steps to configure your shop, channels, delivery, and payments.'
              : `${storeName.trim() || 'Your Store'} · ${currency}`}
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {onboardingMode && (
            <button
              type="button"
              onClick={() => void saveConfiguration({ finishOnboarding: true })}
              disabled={savingStore || !storeName.trim()}
              className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-40 whitespace-nowrap"
            >
              Skip to Inbox
            </button>
          )}
          {isDemo && (
            <button
              type="button"
              onClick={() => setSimulatorOpen(true)}
              className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Test Simulator</span>
            </button>
          )}
          {!onboardingMode && onOpenSetupGuide && (
            <button
              type="button"
              onClick={onOpenSetupGuide}
              className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#2563EB] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              Setup Checklist
            </button>
          )}
        </div>
      </div>

      {/* Compact 4-Step / 4-Tab Responsive Switcher */}
      <nav
        aria-label="Store configuration sections"
        className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden grid grid-cols-2 sm:grid-cols-4 divide-x divide-y sm:divide-y-0 divide-[#E2E8F0]"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              aria-current={active ? 'step' : undefined}
              className={`min-h-[54px] px-3 sm:px-3.5 py-2.5 text-left transition-colors flex flex-col items-start justify-center gap-0.5 ${
                active ? 'bg-[#EFF6FF]/60' : 'hover:bg-[#F8FAFC]'
              }`}
            >
              <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 w-full">
                <span
                  className={`w-5 h-5 sm:w-6 sm:h-6 rounded-md font-mono text-[11px] sm:text-xs font-bold flex items-center justify-center shrink-0 ${
                    active
                      ? 'bg-[#2563EB] text-white'
                      : 'bg-[#F1F5F9] text-[#475569]'
                  }`}
                >
                  {tab.step}
                </span>
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-[11px] sm:text-xs font-semibold truncate flex items-center gap-1.5 ${
                      active ? 'text-[#1D4ED8]' : 'text-[#0F172A]'
                    }`}
                  >
                    <Icon className="hidden sm:inline w-3.5 h-3.5 shrink-0" />
                    <span className="sm:hidden truncate">{tab.shortLabel}</span>
                    <span className="hidden sm:inline truncate">{tab.label}</span>
                  </div>
                </div>
              </div>
              <span className={`text-[10px] sm:text-[11px] font-medium truncate max-w-full pl-[26px] sm:pl-8 ${tab.statusClass}`}>
                {tab.statusLabel}
              </span>
            </button>
          );
        })}
      </nav>

      {saveError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#991B1B] flex items-start justify-between gap-3"
        >
          <span className="leading-relaxed">{saveError}</span>
          <button
            type="button"
            onClick={() => setSaveError(null)}
            className="text-[11px] font-semibold text-[#B91C1C] hover:underline shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: SHOP DETAILS */}
      {activeTab === 'basics' && (
        <ShopBasicsTab
          storeId={storeId}
          storeName={storeName}
          storeNameError={storeNameError}
          storeNameInputRef={storeNameInputRef}
          onStoreNameChange={(v) => {
            setStoreName(v);
            if (storeNameError && v.trim()) setStoreNameError('');
          }}
          currency={currency}
          onCurrencyChange={setCurrency}
          shopLocation={shopLocation}
          onShopLocationChange={setShopLocation}
          shopMapUrl={shopMapUrl}
          onShopMapUrlChange={setShopMapUrl}
          panVatNumber={panVatNumber}
          onPanVatNumberChange={setPanVatNumber}
          onboardingMode={onboardingMode}
          savingStore={savingStore}
          ordersCount={ordersCount}
          checkoutSubmissionsCount={checkoutSubmissionsCount}
          conversationsCount={conversations.length}
          customersCount={customers.length}
          onChatsCleared={onChatsCleared}
          onSaveOnly={() => void saveConfiguration()}
          onFinishOnboarding={() => void saveConfiguration({ finishOnboarding: true })}
          onSaveAndNext={() => void saveConfiguration({ nextTab: 'channels' })}
          onShowToast={onShowToast}
        />
      )}

      {/* TAB 2: DELIVERY & COURIERS */}
      {activeTab === 'shipping' && (
        <ShippingSetupTab
          storeId={storeId}
          store={store}
          isDemo={isDemo}
          onCourierPatch={(patch) => {
            if (isDemo) onDemoUpdateStore?.(patch);
            void fetchStatus();
          }}
          currency={currency}
          codEnabled={codEnabled}
          onCodEnabledChange={setCodEnabled}
          shippingFee={shippingFee}
          onShippingFeeChange={setShippingFee}
          outsideValleyShippingFee={outsideValleyShippingFee}
          onOutsideValleyShippingFeeChange={setOutsideValleyShippingFee}
          freeShippingThreshold={freeShippingThreshold}
          onFreeShippingThresholdChange={setFreeShippingThreshold}
          shippingPolicy={shippingPolicy}
          onShippingPolicyChange={setShippingPolicy}
          defaultPolicyPreset={NEPAL_FAQ_PRESET}
          defaultCourier={defaultCourier}
          onDefaultCourierChange={setDefaultCourier}
          enabledCouriers={enabledCouriers}
          onEnabledCouriersChange={setEnabledCouriers}
          onPersistCouriers={async (nextCouriers, nextDefault, toastMsg) => {
            setEnabledCouriers(nextCouriers);
            setDefaultCourier(nextDefault);
            if (isDemo) {
              onDemoUpdateStore?.({
                enabledCouriers: nextCouriers,
                defaultCourier: nextDefault,
              });
              if (toastMsg) onShowToast(toastMsg);
              return;
            }
            try {
              await updateStoreSettings(storeId, {
                enabledCouriers: nextCouriers,
                defaultCourier: nextDefault,
              });
              if (toastMsg) onShowToast(toastMsg);
            } catch (err: unknown) {
              const msg = err instanceof Error ? err.message : 'Failed to update courier list.';
              onShowToast(msg);
            }
          }}
          courierContacts={courierContacts}
          onCourierContactChange={(courierName, val) =>
            setCourierContacts((prev) => setCourierContactEntry(prev, courierName, val))
          }
          pathaoEnabled={Boolean(store.pathaoEnabled)}
          pathaoConfigured={Boolean(pathaoStatus?.configured)}
          pathaoActiveEnv={pathaoActiveEnv}
          pathaoEnv={pathaoEnv}
          onPathaoEnvChange={setPathaoEnv}
          pathaoClientId={pathaoClientId}
          onPathaoClientIdChange={setPathaoClientId}
          pathaoClientSecret={pathaoClientSecret}
          onPathaoClientSecretChange={setPathaoClientSecret}
          pathaoUsername={pathaoUsername}
          onPathaoUsernameChange={setPathaoUsername}
          pathaoPassword={pathaoPassword}
          onPathaoPasswordChange={setPathaoPassword}
          pathaoStoreId={pathaoStoreId}
          onPathaoStoreIdChange={setPathaoStoreId}
          pathaoErrorNotice={pathaoErrorNotice}
          savingPathao={savingPathao}
          onSavePathao={(mode) => void handleSavePathaoConfig(mode)}
          onDisconnectPathao={() => void handleDisablePathao()}
          savingStore={savingStore}
          hasUnsavedChanges={isShippingDirty}
          onBack={() => setActiveTab('channels')}
          onSaveOnly={() => void saveConfiguration()}
          onSaveAndNext={() => void saveConfiguration({ nextTab: 'payment' })}
          onShowToast={onShowToast}
        />
      )}

      {/* TAB 2: SOCIAL CHANNELS & AUTO-REPLIES */}
      {activeTab === 'channels' && (
        <SocialChannelsTab
          storeId={storeId}
          storeName={storeName || store.storeName}
          currency={currency}
          shippingFee={shippingFee}
          shippingPolicy={shippingPolicy}
          shopLocation={shopLocation}
          shopMapUrl={shopMapUrl}
          connectorProps={metaConnectorProps}
          autoReplyCardRef={autoReplyCardRef}
          commentTriggerEnabled={commentTriggerEnabled}
          onCommentTriggerEnabledChange={setCommentTriggerEnabled}
          commentReplyMode={commentReplyMode}
          onCommentReplyModeChange={setCommentReplyMode}
          aiTone={aiTone}
          onAiToneChange={setAiTone}
          replyLanguage={replyLanguage}
          onReplyLanguageChange={setReplyLanguage}
          commentKeywordsText={commentKeywordsText}
          onCommentKeywordsTextChange={setCommentKeywordsText}
          commentAutoReplyTemplate={commentAutoReplyTemplate}
          onCommentAutoReplyTemplateChange={setCommentAutoReplyTemplate}
          commentPriceKeywordsText={commentPriceKeywordsText}
          onCommentPriceKeywordsTextChange={setCommentPriceKeywordsText}
          commentPriceTemplate={commentPriceTemplate}
          onCommentPriceTemplateChange={setCommentPriceTemplate}
          commentDeliveryKeywordsText={commentDeliveryKeywordsText}
          onCommentDeliveryKeywordsTextChange={setCommentDeliveryKeywordsText}
          commentDeliveryTemplate={commentDeliveryTemplate}
          onCommentDeliveryTemplateChange={setCommentDeliveryTemplate}
          commentLocationKeywordsText={commentLocationKeywordsText}
          onCommentLocationKeywordsTextChange={setCommentLocationKeywordsText}
          commentLocationTemplate={commentLocationTemplate}
          onCommentLocationTemplateChange={setCommentLocationTemplate}
          savingStore={savingStore}
          onBack={() => setActiveTab('basics')}
          onSaveOnly={() => void saveConfiguration()}
          onSaveAndNext={() => void saveConfiguration({ nextTab: 'shipping' })}
          onShowToast={onShowToast}
        />
      )}

      {/* TAB 4: PAYMENT */}
      {activeTab === 'payment' && (
        <PaymentSetupTab
          storeId={storeId}
          isDemo={isDemo}
          storeName={storeName || store.storeName}
          codEnabled={codEnabled}
          onCodEnabledChange={setCodEnabled}
          paymentLabel={paymentLabel}
          onPaymentLabelChange={setPaymentLabel}
          paymentInstructions={paymentInstructions}
          onPaymentInstructionsChange={setPaymentInstructions}
          paymentLinkUrl={paymentLinkUrl}
          onPaymentLinkUrlChange={setPaymentLinkUrl}
          paymentQrPayload={paymentQrPayload}
          onPaymentQrPayloadChange={setPaymentQrPayload}
          decodingQr={decodingQr}
          onUploadQrImage={handleUploadQrImage}
          hasQrReady={hasQrReady}
          esewaEnabled={Boolean(store.esewaEnabled)}
          esewaEnv={esewaEnv}
          onEsewaEnvChange={setEsewaEnv}
          esewaProductCode={esewaProductCode}
          onEsewaProductCodeChange={setEsewaProductCode}
          esewaSecretInput={esewaSecretInput}
          onEsewaSecretInputChange={setEsewaSecretInput}
          esewaStatus={esewaStatus}
          savingEsewa={savingEsewa}
          esewaErrorNotice={esewaErrorNotice}
          onSaveEsewa={(preset) => void handleSaveEsewaConfig(preset)}
          onDisableEsewa={() => void handleDisableEsewa()}
          khaltiCardRef={khaltiCardRef}
          highlightKhaltiCard={highlightKhaltiCard}
          khaltiEnabled={Boolean(store.khaltiEnabled)}
          khaltiEnv={khaltiEnv}
          onKhaltiEnvChange={setKhaltiEnv}
          khaltiPublicKey={khaltiPublicKey}
          onKhaltiPublicKeyChange={setKhaltiPublicKey}
          khaltiMerchantId={khaltiMerchantId}
          onKhaltiMerchantIdChange={setKhaltiMerchantId}
          khaltiSecretInput={khaltiSecretInput}
          onKhaltiSecretInputChange={setKhaltiSecretInput}
          khaltiStatus={khaltiStatus}
          savingKhalti={savingKhalti}
          khaltiErrorNotice={khaltiErrorNotice}
          onSaveKhalti={() => void handleSaveKhaltiConfig()}
          onDisableKhalti={() => void handleDisableKhalti()}
          onboardingMode={onboardingMode}
          savingStore={savingStore}
          hasUnsavedChanges={isPaymentDirty}
          onBack={() => setActiveTab('shipping')}
          onSave={() =>
            void saveConfiguration(onboardingMode ? { finishOnboarding: true } : undefined)
          }
        />
      )}

      {/* Focused Sandbox Simulator Modal (Demo Only) */}
      {isDemo && (
        <ChannelSimulatorModal
          open={simulatorOpen}
          onClose={() => setSimulatorOpen(false)}
          storeId={storeId}
          store={store}
          customers={customers}
          conversations={conversations}
          getAutoAssignee={getAutoAssignee}
          onboardingMode={onboardingMode}
          isDemo={isDemo}
          onDemoSimulate={onDemoSimulate}
          draftStoreSettings={{
            storeName,
            currency,
            shippingFee,
            shippingPolicy,
            aiTone,
            replyLanguage,
            commentTriggerEnabled,
            commentKeywords: parsedCommentKeywords(),
            commentAutoReplyTemplate,
            paymentLabel,
            paymentLinkUrl,
            paymentQrPayload,
            paymentInstructions,
          }}
          onMessageSimulated={onMessageSimulated}
          onShowToast={onShowToast}
        />
      )}
    </div>
  );
};
