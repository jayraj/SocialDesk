import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  limit,
  onSnapshot,
  query,
  where,
} from 'firebase/firestore';
import {
  Sparkles,
  Send,
  Search,
  CheckCircle2,
  Plus,
  ShoppingBag,
  UserCheck,
  Hand,
  Eye,
  QrCode,
  ExternalLink,
  BadgeCheck,
  RefreshCw,
  Lock,
  ArrowLeft,
  SlidersHorizontal,
  ChevronDown,
  X,
  Link2,
  Check,
  Phone,
  Maximize2,
  Minimize2,
  Minus,
} from 'lucide-react';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  assignConversation,
  claimConversationAtomically,
  clearConversationPendingComment,
  clearConversationPresence,
  confirmCodOrder,
  confirmOrderPayment,
  confirmWebCheckoutSubmission,
  createOrderFromChat,
  declineWebCheckoutSubmission,
  loadStoreSealedEsewaConnection,
  loadStoreSealedKhaltiConnection,
  markConversationRead,
  sendSellerReply,
  syncPublicStorefront,
  updateConversationState,
  updateCustomerProfile,
  upsertConversationPresence,
} from '../services/storeService';
import {
  AiDraftResponse,
  CheckoutSubmission,
  Conversation,
  ConversationIntent,
  ConversationPresence,
  ConversationStatus,
  Customer,
  DeliveryZone,
  Message,
  Order,
  OrderPaymentMethod,
  Product,
  ReplyLanguage,
  SalespersonOption,
  SocialChannel,
  StoreProfile,
} from '../types/socialdesk';
import { generateDemoAiDraft } from '../data/demoWorkspace';
import {
  channelLabel,
  conversationStatusLabel,
  deliveryZoneLabel,
  formatMoney,
  formatTimeClock,
  formatTimestamp,
  intentLabel,
  orderStatusMeta,
  paymentMethodLabel,
} from '../utils/formatters';
import { parseDashboardDate } from '../utils/dashboardMetrics';
import {
  buildEffectiveQrPayload,
  buildHostedPayPageUrl,
  buildProductCheckoutUrl,
  buildQrPngEndpointUrl,
  sanitizeSafeHttpUrl,
} from '../utils/paymentQr';
import { isHighSeverityCancelReason } from '../utils/codRisk';
import {
  buildCheckoutDeclineNotificationText,
  notifyCustomerInChat,
} from '../utils/orderNotifications';
import { PlatformUsageMonth } from '../types/socialdesk';
import { getEffectivePlanState } from '../config/plans';
import { countOrdersInMonth } from '../utils/planLimits';
import { QrCodePreview } from './QrCodePreview';

export interface InboxDemoActions {
  messagesByConvId: Record<string, Message[]>;
  onMarkRead: (conversationId: string) => void;
  onUpdateStatus: (
    conversationId: string,
    status: ConversationStatus,
    intent?: ConversationIntent
  ) => void;
  onClaimOrAssign: (conversationId: string, uid: string, name: string) => void;
  onSendMessage: (params: {
    conversationId: string;
    text: string;
    aiAssisted: boolean;
    nextStatus: ConversationStatus;
    senderName?: string;
    clearPendingComment?: boolean;
    paymentUrl?: string;
    paymentQrData?: string;
    orderNumber?: string;
    orderIdToMarkSent?: string;
  }) => void;
  onCreateOrder: (params: {
    conversationId: string;
    customerId: string;
    customerName: string;
    customerPhone: string;
    channel: SocialChannel;
    product: Product;
    variant: string;
    qty: number;
    shippingFee: number;
    deliveryZone: DeliveryZone;
    shippingAddress: string;
    paymentMethod: OrderPaymentMethod;
  }) => string;
  onConfirmCod: (orderId: string) => string[];
  onConfirmPayment: (orderId: string, ref: string) => string[];
  onConfirmWebCheckout: (
    sub: CheckoutSubmission,
    refOverride?: string
  ) => { orderNumber: string; deductedSummary: string[] };
  onDeclineWebCheckout: (sub: CheckoutSubmission) => void;
  onUpdateCustomer: (
    customerId: string,
    patch: { name: string; phone: string; address: string; notes: string }
  ) => void;
}

const THREAD_LIST_WIDTH_STORAGE_KEY = 'socialdesk_inbox_thread_list_width';
const THREAD_LIST_DEFAULT_WIDTH = 280;
const THREAD_LIST_MIN_WIDTH = 220;
const THREAD_LIST_MAX_WIDTH = 440;

const INSPECTOR_WIDTH_STORAGE_KEY = 'socialdesk_inbox_inspector_width';
const INSPECTOR_DEFAULT_WIDTH = 320;
const INSPECTOR_MIN_WIDTH = 260;
const INSPECTOR_MAX_WIDTH = 520;

interface InboxViewProps {
  storeId: string;
  currentUserUid: string;
  currentUserName: string;
  isOwner: boolean;
  isDemo?: boolean;
  demoActions?: InboxDemoActions;
  store: StoreProfile;
  teamRoster: SalespersonOption[];
  conversations: Conversation[];
  customers: Customer[];
  products: Product[];
  orders: Order[];
  checkoutSubmissions?: CheckoutSubmission[];
  selectedConversationId: string | null;
  onSelectConversation: (id: string) => void;
  mobileThreadOpen?: boolean;
  onCloseMobileThread?: () => void;
  onSyncComments?: () => void;
  syncingComments?: boolean;
  commentSyncNotice?: { type: 'warning' | 'error' | 'info'; message: string } | null;
  onOpenChannelsSetup?: () => void;
  onOpenSimulator?: () => void;
  onOpenPaymentSetup?: () => void;
  onOpenBillingTab?: () => void;
  usage?: PlatformUsageMonth | null;
  onShowToast: (msg: string) => void;
}

export const InboxView: React.FC<InboxViewProps> = ({
  storeId,
  currentUserUid,
  currentUserName,
  isOwner,
  isDemo = false,
  demoActions,
  store,
  teamRoster,
  conversations,
  customers,
  products,
  orders,
  checkoutSubmissions = [],
  selectedConversationId,
  onSelectConversation,
  mobileThreadOpen = false,
  onCloseMobileThread,
  onSyncComments,
  syncingComments = false,
  commentSyncNotice = null,
  onOpenChannelsSetup,
  onOpenSimulator,
  onOpenPaymentSetup,
  onOpenBillingTab,
  usage = null,
  onShowToast,
}) => {
  const [assignmentFilter, setAssignmentFilter] = useState<'all' | 'unassigned' | 'mine'>('all');
  const [channelFilter, setChannelFilter] = useState<'all' | SocialChannel>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'needs_reply' | 'order_pending'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [mobileDetailTab, setMobileDetailTab] = useState<'chat' | 'order'>('chat');
  const [mobileMetaExpanded, setMobileMetaExpanded] = useState(false);
  const [mobileOrderDrawerExpanded, setMobileOrderDrawerExpanded] = useState(false);
  const [threadListWidth, setThreadListWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return THREAD_LIST_DEFAULT_WIDTH;
    try {
      const raw = Number(window.localStorage.getItem(THREAD_LIST_WIDTH_STORAGE_KEY));
      if (
        Number.isFinite(raw) &&
        raw >= THREAD_LIST_MIN_WIDTH &&
        raw <= THREAD_LIST_MAX_WIDTH
      ) {
        return raw;
      }
    } catch {
      // ignore storage errors
    }
    return THREAD_LIST_DEFAULT_WIDTH;
  });
  const [isResizingThreadList, setIsResizingThreadList] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => {
    if (typeof window === 'undefined') return INSPECTOR_DEFAULT_WIDTH;
    try {
      const raw = Number(window.localStorage.getItem(INSPECTOR_WIDTH_STORAGE_KEY));
      if (Number.isFinite(raw) && raw >= INSPECTOR_MIN_WIDTH && raw <= INSPECTOR_MAX_WIDTH) {
        return raw;
      }
    } catch {
      // ignore storage errors
    }
    return INSPECTOR_DEFAULT_WIDTH;
  });
  const [isResizingInspector, setIsResizingInspector] = useState(false);
  const inboxLayoutRef = useRef<HTMLDivElement | null>(null);
  const [customerProfileExpanded, setCustomerProfileExpanded] = useState(false);
  const [recentlyCreatedOrderNumber, setRecentlyCreatedOrderNumber] = useState<string | null>(null);

  const [messages, setMessages] = useState<Message[]>([]);
  const [messagesLoading, setMessagesLoading] = useState(false);
  const messageListRef = useRef<HTMLDivElement | null>(null);

  const [presenceList, setPresenceList] = useState<ConversationPresence[]>([]);
  const [presenceNowMs, setPresenceNowMs] = useState(() => Date.now());

  const [composerText, setComposerText] = useState('');
  const [composerAiAssisted, setComposerAiAssisted] = useState(false);
  const [aiDraftMeta, setAiDraftMeta] = useState<AiDraftResponse | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiLimitHit, setAiLimitHit] = useState(false);
  const [replyLanguage, setReplyLanguage] = useState<ReplyLanguage>(store.replyLanguage ?? 'auto');
  const [sending, setSending] = useState(false);
  const [sendingPublicReply, setSendingPublicReply] = useState(false);
  const [metaSendError, setMetaSendError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);

  useEffect(() => {
    setReplyLanguage(store.replyLanguage ?? 'auto');
  }, [store.replyLanguage]);

  // Customer inline editor state
  const [custName, setCustName] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custAddress, setCustAddress] = useState('');
  const [custNotes, setCustNotes] = useState('');
  const [savingCustomer, setSavingCustomer] = useState(false);

  // Quick Order creator state
  const [showOrderForm, setShowOrderForm] = useState(false);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [selectedVariant, setSelectedVariant] = useState('');
  const manualProductOverrideRef = useRef<string | null>(null);
  const [orderQty, setOrderQty] = useState(1);
  const [orderZone, setOrderZone] = useState<DeliveryZone>('inside_valley');
  const [orderShippingFee, setOrderShippingFee] = useState<number>(store.shippingFee ?? 0);
  const [orderPhone, setOrderPhone] = useState('');
  const [orderAddress, setOrderAddress] = useState('');
  const [orderPaymentMethod, setOrderPaymentMethod] = useState<OrderPaymentMethod>(
    store.codEnabled !== false ? 'cod' : 'qr_prepaid'
  );
  const [creatingOrder, setCreatingOrder] = useState(false);

  // Payment QR & Order Confirmation state
  const [sendingQr, setSendingQr] = useState(false);
  const [qrNotice, setQrNotice] = useState<string | null>(null);
  const [confirmingOrderId, setConfirmingOrderId] = useState<string | null>(null);
  const [confirmingCodOrderId, setConfirmingCodOrderId] = useState<string | null>(null);
  const [paymentRefInput, setPaymentRefInput] = useState('');
  const [notifyBuyerOnConfirm, setNotifyBuyerOnConfirm] = useState(true);
  const [savingPaymentConfirm, setSavingPaymentConfirm] = useState(false);

  // Single-product checkout link sharing & inline web checkout review state
  const [replyToolsOpen, setReplyToolsOpen] = useState(false);
  const [showShareProductBar, setShowShareProductBar] = useState(false);
  const [sendingProductLink, setSendingProductLink] = useState(false);
  const [copiedProductLink, setCopiedProductLink] = useState(false);
  const [webRefInputs, setWebRefInputs] = useState<Record<string, string>>({});
  const [confirmingWebSubId, setConfirmingWebSubId] = useState<string | null>(null);
  const [decliningWebSubId, setDecliningWebSubId] = useState<string | null>(null);

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (assignmentFilter === 'unassigned' && c.assignedToUid) return false;
      if (assignmentFilter === 'mine' && c.assignedToUid !== currentUserUid) return false;
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (statusFilter === 'needs_reply' && !(c.unread || c.status === 'needs_reply')) return false;
      if (statusFilter === 'order_pending' && c.status !== 'order_pending') return false;
      if (
        q &&
        !c.customerName.toLowerCase().includes(q) &&
        !c.customerHandle.toLowerCase().includes(q) &&
        !c.lastMessage.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [conversations, assignmentFilter, channelFilter, statusFilter, currentUserUid, searchQuery]);

  const needsReplyCount = useMemo(
    () => conversations.filter((c) => c.unread || c.status === 'needs_reply').length,
    [conversations]
  );
  const orderPendingCount = useMemo(
    () => conversations.filter((c) => c.status === 'order_pending').length,
    [conversations]
  );

  const activeConversation = useMemo(
    () =>
      conversations.find((c) => c.id === selectedConversationId) ??
      filteredConversations[0] ??
      null,
    [conversations, filteredConversations, selectedConversationId]
  );

  const activeCustomer = useMemo(
    () =>
      activeConversation
        ? customers.find((c) => c.id === activeConversation.customerId) ?? null
        : null,
    [customers, activeConversation]
  );

  const customerOrders = useMemo(
    () =>
      activeCustomer
        ? orders
            .filter((o) => o.customerId === activeCustomer.id)
            .sort(
              (a, b) =>
                (b.createdAt?.toMillis() ?? Date.now()) -
                (a.createdAt?.toMillis() ?? Date.now())
            )
        : [],
    [orders, activeCustomer]
  );

  const openCustomerOrders = useMemo(
    () =>
      customerOrders.filter(
        (o) => o.status !== 'shipped' && o.status !== 'cancelled'
      ),
    [customerOrders]
  );

  const completedCustomerOrdersCount =
    customerOrders.length - openCustomerOrders.length;

  const matchingPendingCheckouts = useMemo(() => {
    if (!activeConversation) return [];
    const custDigits = (activeCustomer?.phone ?? '').replace(/[^0-9]/g, '');
    return checkoutSubmissions.filter((s) => {
      if (s.status !== 'pending_review') return false;
      if (s.conversationId && s.conversationId === activeConversation.id) return true;
      const subDigits = (s.customerPhone ?? '').replace(/[^0-9]/g, '');
      return custDigits.length >= 6 && subDigits.length >= 6 && custDigits === subDigits;
    });
  }, [checkoutSubmissions, activeConversation, activeCustomer?.phone]);

  const unassignedCount = useMemo(
    () => conversations.filter((c) => !c.assignedToUid).length,
    [conversations]
  );
  const mineCount = useMemo(
    () => conversations.filter((c) => c.assignedToUid === currentUserUid).length,
    [conversations, currentUserUid]
  );

  const ownedByOther = Boolean(
    activeConversation?.assignedToUid && activeConversation.assignedToUid !== currentUserUid
  );
  const ownedByMe = Boolean(
    activeConversation?.assignedToUid && activeConversation.assignedToUid === currentUserUid
  );

  // Sync customer & detected order context when switching conversation
  useEffect(() => {
    if (activeCustomer) {
      setCustName(activeCustomer.name);
      setCustPhone(activeCustomer.phone);
      setCustAddress(activeCustomer.address);
      setCustNotes(activeCustomer.notes);
      setOrderPhone(activeCustomer.phone);
      setOrderAddress(activeCustomer.address);
    } else {
      setCustName('');
      setCustPhone('');
      setCustAddress('');
      setCustNotes('');
      setOrderPhone('');
      setOrderAddress('');
    }
    manualProductOverrideRef.current = null;
    setAiDraftMeta(null);
    setAiError(null);
    setMetaSendError(null);
    setQrNotice(null);
    setComposerText('');
    setComposerAiAssisted(false);
    setShowOrderForm(false);
    setRecentlyCreatedOrderNumber(null);
    setCustomerProfileExpanded(false);
    setMobileDetailTab('chat');
    setMobileMetaExpanded(false);
    setMobileOrderDrawerExpanded(false);
    setOrderZone('inside_valley');
    setOrderPaymentMethod(store.codEnabled !== false ? 'cod' : 'qr_prepaid');
    setOrderShippingFee(Math.max(0, Number(store.shippingFee) || 0));
    setConfirmingOrderId(null);
    setPaymentRefInput('');
    setShowShareProductBar(false);
    setCopiedProductLink(false);
  }, [activeConversation?.id, activeCustomer, store.shippingFee, store.codEnabled]);

  useEffect(() => {
    if (!activeConversation) {
      setSelectedVariant('');
      return;
    }
    if (manualProductOverrideRef.current !== null) return;

    const detectedProd = activeConversation.detectedProductId
      ? products.find((p) => p.id === activeConversation.detectedProductId)
      : undefined;
    if (detectedProd) {
      setSelectedProductId(detectedProd.id);
    }
    setSelectedVariant(activeConversation.detectedVariant || '');
  }, [
    activeConversation?.id,
    activeConversation?.detectedProductId,
    activeConversation?.detectedVariant,
    products,
  ]);

  const applyDeliveryZone = (nextZone: DeliveryZone) => {
    setOrderZone(nextZone);
    if (nextZone === 'pickup') {
      setOrderShippingFee(0);
    } else if (nextZone === 'outside_valley') {
      setOrderShippingFee(
        Math.max(0, Number(store.outsideValleyShippingFee ?? store.shippingFee) || 0)
      );
    } else {
      setOrderShippingFee(Math.max(0, Number(store.shippingFee) || 0));
    }
  };

  // Default product selection for quick order (also recovers if selected product was removed)
  useEffect(() => {
    if (products.length === 0) {
      if (selectedProductId) setSelectedProductId('');
      return;
    }
    const stillExists = products.some((p) => p.id === selectedProductId);
    if (!selectedProductId || !stillExists) {
      const detectedProd = activeConversation?.detectedProductId
        ? products.find((p) => p.id === activeConversation.detectedProductId)
        : undefined;
      const firstActive =
        detectedProd ?? products.find((p) => p.active && p.stock > 0) ?? products[0];
      setSelectedProductId(firstActive.id);
    }
  }, [products, selectedProductId, activeConversation?.detectedProductId]);

  // Drag-to-resize left participant thread list on desktop
  const handleStartResizeThreadList = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = threadListWidth;
    setIsResizingThreadList(true);

    const handleMove = (moveEvent: PointerEvent) => {
      const deltaX = moveEvent.clientX - startX;
      const containerWidth = inboxLayoutRef.current?.clientWidth ?? 1280;
      const reservedRight = inspectorWidth + 12;
      const maxForViewport = Math.max(
        THREAD_LIST_MIN_WIDTH,
        Math.min(THREAD_LIST_MAX_WIDTH, containerWidth - reservedRight - 320 - 12)
      );
      const next = Math.min(
        maxForViewport,
        Math.max(THREAD_LIST_MIN_WIDTH, Math.round(startWidth + deltaX))
      );
      setThreadListWidth(next);
    };

    const handleUp = () => {
      setIsResizingThreadList(false);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(THREAD_LIST_WIDTH_STORAGE_KEY, String(threadListWidth));
    } catch {
      // ignore storage errors
    }
  }, [threadListWidth]);

  // Drag-to-resize right inspector pane on desktop
  const handleStartResizeInspector = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const startWidth = inspectorWidth;
    setIsResizingInspector(true);

    const handleMove = (moveEvent: PointerEvent) => {
      const deltaX = startX - moveEvent.clientX;
      const containerWidth = inboxLayoutRef.current?.clientWidth ?? 1280;
      const maxForViewport = Math.max(
        INSPECTOR_MIN_WIDTH,
        Math.min(INSPECTOR_MAX_WIDTH, containerWidth - threadListWidth - 12 - 320 - 12)
      );
      const next = Math.min(
        maxForViewport,
        Math.max(INSPECTOR_MIN_WIDTH, Math.round(startWidth + deltaX))
      );
      setInspectorWidth(next);
    };

    const handleUp = () => {
      setIsResizingInspector(false);
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(INSPECTOR_WIDTH_STORAGE_KEY, String(inspectorWidth));
    } catch {
      // ignore storage errors
    }
  }, [inspectorWidth]);

  // Subscribe to messages for the active conversation (or read from demo state)
  useEffect(() => {
    if (!activeConversation) {
      setMessages([]);
      return;
    }

    if (isDemo && demoActions) {
      setMessages(demoActions.messagesByConvId[activeConversation.id] ?? []);
      setMessagesLoading(false);
      if (activeConversation.unread) {
        demoActions.onMarkRead(activeConversation.id);
      }
      return;
    }

    setMessagesLoading(true);
    const msgPath = `stores/${storeId}/conversations/${activeConversation.id}/messages`;
    const q = query(
      collection(db, 'stores', storeId, 'conversations', activeConversation.id, 'messages'),
      where('ownerId', '==', storeId),
      limit(100)
    );

    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Message, 'id'>),
          }))
          .sort((a, b) => (a.createdAt?.toMillis() ?? 0) - (b.createdAt?.toMillis() ?? 0));
        setMessages(list);
        setMessagesLoading(false);
      },
      (err) => {
        setMessagesLoading(false);
        handleFirestoreError(err, OperationType.LIST, msgPath);
      }
    );

    if (activeConversation.unread) {
      void markConversationRead(storeId, activeConversation.id);
    }

    return unsubscribe;
  }, [storeId, activeConversation?.id, isDemo, demoActions?.messagesByConvId]);

  // Keep the latest message visible inside the scrollable middle chat pane
  useEffect(() => {
    const el = messageListRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [activeConversation?.id, messages.length]);

  // Subscribe to live presence on active conversation & publish own heartbeat
  const isDraftingRef = useRef(false);
  const activeConvId = activeConversation?.id ?? null;

  useEffect(() => {
    isDraftingRef.current = composerText.trim().length > 0;
  }, [composerText]);

  useEffect(() => {
    if (!activeConvId || isDemo) {
      setPresenceList([]);
      return;
    }

    const presPath = `stores/${storeId}/conversations/${activeConvId}/presence`;
    const q = query(
      collection(db, 'stores', storeId, 'conversations', activeConvId, 'presence'),
      where('ownerId', '==', storeId),
      limit(20)
    );

    const unsubPresence = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({
          id: d.id,
          ...(d.data() as Omit<ConversationPresence, 'id'>),
        }));
        setPresenceList(list);
        setPresenceNowMs(Date.now());
      },
      (err) => handleFirestoreError(err, OperationType.LIST, presPath)
    );

    void upsertConversationPresence(
      storeId,
      activeConvId,
      currentUserUid,
      currentUserName,
      isDraftingRef.current ? 'drafting' : 'viewing'
    );

    const heartbeatTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      setPresenceNowMs(Date.now());
      void upsertConversationPresence(
        storeId,
        activeConvId,
        currentUserUid,
        currentUserName,
        isDraftingRef.current ? 'drafting' : 'viewing'
      );
    }, 60000);

    return () => {
      unsubPresence();
      window.clearInterval(heartbeatTimer);
      void clearConversationPresence(storeId, activeConvId, currentUserUid);
    };
  }, [storeId, activeConvId, currentUserUid, currentUserName, isDemo]);

  // Immediately update presence state only when transitioning between viewing and drafting
  const hasDraftText = composerText.trim().length > 0;
  useEffect(() => {
    if (!activeConvId || isDemo) return;
    void upsertConversationPresence(
      storeId,
      activeConvId,
      currentUserUid,
      currentUserName,
      hasDraftText ? 'drafting' : 'viewing'
    );
  }, [hasDraftText, storeId, activeConvId, currentUserUid, currentUserName, isDemo]);

  const otherActiveViewers = useMemo(() => {
    return presenceList.filter((p) => {
      if (p.viewerUid === currentUserUid) return false;
      const seenMs = p.lastSeenAt?.toMillis() ?? presenceNowMs;
      return presenceNowMs - seenMs < 50000;
    });
  }, [presenceList, currentUserUid, presenceNowMs]);

  const handleClaimThread = async (forceTakeover = false) => {
    if (!activeConversation || claiming) return;
    if (forceTakeover && !isOwner) {
      onShowToast('Only the store admin can take over an owned conversation.');
      return;
    }
    if (isDemo && demoActions) {
      demoActions.onClaimOrAssign(activeConversation.id, currentUserUid, currentUserName);
      onShowToast(
        forceTakeover
          ? `Ownership transferred to ${currentUserName}.`
          : `Conversation claimed by ${currentUserName}.`
      );
      return;
    }
    setClaiming(true);
    try {
      const result = await claimConversationAtomically(
        storeId,
        activeConversation.id,
        currentUserUid,
        currentUserName,
        { forceTakeover }
      );
      if (!result.ok) {
        onShowToast(
          isOwner
            ? `Already claimed by ${result.claimedByName}. Click "Take Over" if you need to reassign.`
            : `Already claimed by ${result.claimedByName}.`
        );
      } else {
        onShowToast(
          forceTakeover
            ? `Ownership transferred to ${currentUserName}.`
            : `Conversation claimed by ${currentUserName}.`
        );
      }
    } finally {
      setClaiming(false);
    }
  };

  const handleAssignSelect = async (nextUid: string) => {
    if (!activeConversation) return;
    if (!isOwner) {
      if (ownedByOther) {
        onShowToast('Only the store admin can reassign another salesperson’s chat.');
        return;
      }
      if (nextUid && nextUid !== currentUserUid) {
        onShowToast('Only the store admin can assign chats to other team members.');
        return;
      }
      if (!nextUid && !ownedByMe) {
        onShowToast('You can only release chats that you own.');
        return;
      }
    }
    const target = nextUid ? teamRoster.find((m) => m.uid === nextUid) : undefined;
    if (isDemo && demoActions) {
      demoActions.onClaimOrAssign(
        activeConversation.id,
        nextUid,
        nextUid ? target?.displayName ?? 'Sales Rep' : ''
      );
      onShowToast(
        nextUid
          ? `Assigned to ${target?.displayName ?? 'teammate'}.`
          : 'Conversation released back to Unassigned.'
      );
      return;
    }
    if (!nextUid) {
      await assignConversation(storeId, activeConversation.id, '', '');
      onShowToast('Conversation released back to Unassigned.');
      return;
    }
    await assignConversation(
      storeId,
      activeConversation.id,
      nextUid,
      target?.displayName ?? 'Sales Rep'
    );
    onShowToast(`Assigned to ${target?.displayName ?? 'teammate'}.`);
  };

  const applyAiDraftToComposer = async (data: AiDraftResponse) => {
    setComposerText(data.draftText);
    setComposerAiAssisted(true);
    setAiDraftMeta(data);

    if (data.extractedPhone) {
      setOrderPhone((prev) => prev || data.extractedPhone || '');
      setCustPhone((prev) => prev || data.extractedPhone || '');
    }
    if (data.extractedAddress) {
      setOrderAddress((prev) => prev || data.extractedAddress || '');
      setCustAddress((prev) => prev || data.extractedAddress || '');
    }
    if (
      data.extractedZone === 'inside_valley' ||
      data.extractedZone === 'outside_valley' ||
      data.extractedZone === 'pickup'
    ) {
      applyDeliveryZone(data.extractedZone);
    }
    if (data.suggestedProductIds?.length > 0) {
      const matched = products.find((p) => data.suggestedProductIds.includes(p.id));
      if (matched) {
        manualProductOverrideRef.current = matched.id;
        setSelectedProductId(matched.id);
      }
    }
    if (data.extractedVariant) {
      setSelectedVariant(data.extractedVariant);
    }

    if (activeConversation && data.detectedIntent && data.detectedIntent !== activeConversation.intent) {
      if (isDemo && demoActions) {
        demoActions.onUpdateStatus(
          activeConversation.id,
          activeConversation.status,
          data.detectedIntent
        );
      } else {
        await updateConversationState(
          storeId,
          activeConversation.id,
          activeConversation.status,
          data.detectedIntent
        );
      }
    }
  };

  const handleGenerateDraft = async () => {
    if (!activeConversation || aiLoading) return;
    if (isDemo) {
      setAiLoading(true);
      setAiError(null);
      try {
        const draft = generateDemoAiDraft({
          store,
          conversation: activeConversation,
          products,
          messages,
          replyLanguage,
        });
        await applyAiDraftToComposer(draft);
      } finally {
        setAiLoading(false);
      }
      return;
    }

    const effective = getEffectivePlanState(store);
    const aiUsed = Math.max(0, Math.round(usage?.aiDraftsCount ?? 0));
    if (aiUsed >= effective.entitlements.monthlyAiDraftLimit) {
      setAiLimitHit(true);
      setAiError(
        effective.isFallbackToStarter
          ? `Your trial ended and this shop is on Starter limits (${aiUsed}/${effective.entitlements.monthlyAiDraftLimit} AI drafts used this month).`
          : `Monthly AI draft limit reached for ${effective.effectivePlan.name} (${aiUsed}/${effective.entitlements.monthlyAiDraftLimit}).`
      );
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setAiLoading(true);
    setAiError(null);
    setAiLimitHit(false);

    try {
      const idToken = await currentUser.getIdToken();
      const response = await fetch('/api/ai/draft-reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          storeId,
          channel: activeConversation.channel,
          customerName: activeConversation.customerName,
          customerNotes: activeCustomer?.notes ?? '',
          store: {
            storeName: store.storeName,
            currency: store.currency,
            shippingFee: store.shippingFee,
            outsideValleyShippingFee: store.outsideValleyShippingFee,
            codEnabled: store.codEnabled !== false,
            shippingPolicy: store.shippingPolicy,
            shopLocation: store.shopLocation,
            shopMapUrl: store.shopMapUrl,
            aiTone: store.aiTone,
            replyLanguage,
            paymentLabel: store.paymentLabel,
            paymentConfigured: Boolean(
              store.paymentQrPayload?.trim() || store.paymentLinkUrl?.trim()
            ),
          },
          postContext:
            activeConversation.lastPostId ||
            activeConversation.detectedProductId ||
            activeConversation.detectedSku ||
            activeConversation.detectedVariant
              ? {
                  lastPostId: activeConversation.lastPostId,
                  detectedProductId: activeConversation.detectedProductId,
                  detectedSku: activeConversation.detectedSku,
                  detectedVariant: activeConversation.detectedVariant,
                }
              : undefined,
          products: products.map((p) => ({
            id: p.id,
            sku: p.sku,
            name: p.name,
            price: p.price,
            stock: p.stock,
            variants: p.variants,
            colors: p.colors ?? [],
            description: p.description,
            active: p.active,
          })),
          messages: messages.map((m) => ({
            sender: m.sender,
            text: m.text,
          })),
        }),
      });

      const data = (await response.json()) as AiDraftResponse & {
        error?: string;
        code?: string;
      };
      if (!response.ok) {
        if (response.status === 402 || data.code === 'PLAN_LIMIT_REACHED') {
          setAiLimitHit(true);
        }
        let errText = data.error || 'Could not generate AI reply.';
        try {
          const parsed = JSON.parse(errText) as { error?: { message?: string } };
          if (parsed?.error?.message) errText = parsed.error.message;
        } catch {
          // Plain string error
        }
        throw new Error(errText);
      }

      await applyAiDraftToComposer(data);
    } catch (err: unknown) {
      setAiError(err instanceof Error ? err.message : 'AI draft request failed.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !composerText.trim() || sending || sendingPublicReply) return;
    if (ownedByOther) {
      onShowToast(
        isOwner
          ? `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Click Take Over first.`
          : `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Only the admin can transfer ownership.`
      );
      return;
    }
    const nextStatus: ConversationStatus =
      activeConversation.status === 'order_pending' ? 'order_pending' : 'resolved';
    const replyText = composerText.trim();

    if (isDemo && demoActions) {
      demoActions.onSendMessage({
        conversationId: activeConversation.id,
        text: replyText,
        aiAssisted: composerAiAssisted,
        nextStatus,
        clearPendingComment: Boolean(activeConversation.pendingCommentId),
      });
      setComposerText('');
      setComposerAiAssisted(false);
      setAiDraftMeta(null);
      onShowToast(
        activeConversation.pendingCommentId
          ? 'Private DM sent in Demo Inbox!'
          : 'Reply sent in Demo Inbox.'
      );
      return;
    }

    setSending(true);
    setMetaSendError(null);
    try {
      try {
        await sendSellerReply(
          storeId,
          activeConversation.id,
          replyText,
          composerAiAssisted,
          nextStatus,
          {
            uid: currentUserUid,
            name: currentUserName,
            autoClaimIfUnassigned: true,
            currentAssignedUid: activeConversation.assignedToUid,
          }
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:')) {
          const ownerName = err.message.split(':')[1] || 'another teammate';
          onShowToast(`Just claimed by ${ownerName} — reply cancelled to avoid double-messaging.`);
          return;
        }
        throw err;
      }

      let toastMsg = 'Reply sent and saved to conversation.';
      const handle = activeConversation.customerHandle;
      if (handle.startsWith('wa:') || activeConversation.channel === 'whatsapp') {
        const token = await auth.currentUser?.getIdToken();
        if (token) {
          const waRes = await fetch('/api/channels/send-whatsapp', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              recipientPhone: handle,
              text: replyText,
            }),
          });
          const waJson = (await waRes.json()) as {
            deliveredToMeta?: boolean;
            error?: string;
            reason?: string;
          };
          if (waRes.ok && waJson.deliveredToMeta) {
            toastMsg = 'Reply delivered on WhatsApp and saved in Inbox.';
          } else if (waJson.error) {
            setMetaSendError(waJson.error);
            toastMsg = `Saved in Inbox, but WhatsApp rejected delivery: ${waJson.error}`;
          } else if (waJson.reason) {
            toastMsg = `Saved in Inbox (${waJson.reason})`;
          }
        }
      } else if (handle.startsWith('meta-fb:') || handle.startsWith('meta-ig:')) {
        const recipientId = handle.replace(/^meta-(?:fb|ig):/i, '').trim();
        const hasValidMetaId = /^\d{5,32}$/.test(recipientId);
        const token = await auth.currentUser?.getIdToken();
        if (!activeConversation.pendingCommentId && !hasValidMetaId) {
          toastMsg =
            'Saved in Inbox (no valid Meta messaging ID for this contact yet — ask them to message your Page first).';
        } else if (recipientId && token) {
          const metaRes = await fetch('/api/channels/send-meta', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              channel: activeConversation.channel,
              sourcePageId: activeConversation.sourcePageId || undefined,
              recipientId,
              commentId: activeConversation.pendingCommentId || undefined,
              text: replyText,
            }),
          });
          const metaJson = (await metaRes.json()) as {
            deliveredToMeta?: boolean;
            usedCommentPrivateReply?: boolean;
            commentAlreadyReplied?: boolean;
            error?: string;
            reason?: string;
          };
          if (
            metaJson.commentAlreadyReplied &&
            activeConversation.pendingCommentId
          ) {
            await clearConversationPendingComment(storeId, activeConversation.id);
          }
          if (metaRes.ok && metaJson.deliveredToMeta) {
            if (activeConversation.pendingCommentId || metaJson.usedCommentPrivateReply) {
              await clearConversationPendingComment(storeId, activeConversation.id);
              toastMsg = metaJson.commentAlreadyReplied
                ? 'Reply delivered via Meta DM and saved in Inbox.'
                : 'Private Reply DM delivered to commenter on Meta!';
            } else {
              toastMsg = 'Reply delivered to Meta and saved in Inbox.';
            }
          } else if (metaJson.error) {
            setMetaSendError(metaJson.error);
            toastMsg = `Saved in Inbox, but Meta rejected delivery: ${metaJson.error}`;
          } else if (metaJson.reason) {
            toastMsg = `Saved in Inbox (${metaJson.reason})`;
          }
        }
      }

      setComposerText('');
      setComposerAiAssisted(false);
      setAiDraftMeta(null);
      onShowToast(toastMsg);
    } finally {
      setSending(false);
    }
  };

  const handleSendPublicCommentReply = async () => {
    if (
      !activeConversation?.pendingCommentId ||
      !composerText.trim() ||
      sending ||
      sendingPublicReply
    ) {
      return;
    }
    if (ownedByOther) {
      onShowToast(
        isOwner
          ? `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Click Take Over first.`
          : `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Only the admin can transfer ownership.`
      );
      return;
    }
    if (isDemo && demoActions) {
      demoActions.onSendMessage({
        conversationId: activeConversation.id,
        text: `[Public Comment Reply] ${composerText.trim()}`,
        aiAssisted: composerAiAssisted,
        nextStatus:
          activeConversation.status === 'order_pending' ? 'order_pending' : 'resolved',
      });
      setComposerText('');
      setComposerAiAssisted(false);
      setAiDraftMeta(null);
      onShowToast('Public comment reply simulated in Demo Inbox!');
      return;
    }
    const token = await auth.currentUser?.getIdToken();
    if (!token) return;

    setSendingPublicReply(true);
    setMetaSendError(null);
    try {
      if (!activeConversation.assignedToUid) {
        const claimRes = await claimConversationAtomically(
          storeId,
          activeConversation.id,
          currentUserUid,
          currentUserName
        );
        if (!claimRes.ok) {
          onShowToast(
            `Just claimed by ${claimRes.claimedByName} — public reply cancelled to avoid double-messaging.`
          );
          return;
        }
      }

      const replyText = composerText.trim();
      const recipientId = activeConversation.customerHandle
        .replace(/^meta-(?:fb|ig):/i, '')
        .trim();
      const metaRes = await fetch('/api/channels/send-meta', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          channel: activeConversation.channel,
          sourcePageId: activeConversation.sourcePageId || undefined,
          recipientId: recipientId || undefined,
          commentId: activeConversation.pendingCommentId,
          replyMode: 'public_comment',
          text: replyText,
        }),
      });
      const metaJson = (await metaRes.json()) as {
        deliveredToMeta?: boolean;
        error?: string;
      };
      if (!metaRes.ok || !metaJson.deliveredToMeta) {
        const errMsg = metaJson.error || 'Could not post public comment reply on Meta.';
        setMetaSendError(errMsg);
        onShowToast(errMsg);
        return;
      }

      try {
        await sendSellerReply(
          storeId,
          activeConversation.id,
          `[Public Comment Reply] ${replyText}`,
          composerAiAssisted,
          activeConversation.status === 'order_pending' ? 'order_pending' : 'resolved',
          {
            uid: currentUserUid,
            name: currentUserName,
            autoClaimIfUnassigned: true,
            currentAssignedUid: currentUserUid,
          }
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:')) {
          const ownerName = err.message.split(':')[1] || 'another teammate';
          onShowToast(`Public reply posted, though ${ownerName} just took ownership of this chat.`);
          return;
        }
        throw err;
      }

      setComposerText('');
      setComposerAiAssisted(false);
      setAiDraftMeta(null);
      onShowToast('Public reply posted under the Meta comment!');
    } finally {
      setSendingPublicReply(false);
    }
  };

  const hasPaymentConfigured = Boolean(
    store.paymentQrPayload?.trim() || store.paymentLinkUrl?.trim()
  );

  const deliverMetaMessage = async (
    recipientHandle: string,
    text: string,
    imageUrl?: string,
    pendingCommentId?: string,
    conversationId?: string
  ): Promise<{ delivered: boolean; imageAttached?: boolean; notice?: string }> => {
    const token = await auth.currentUser?.getIdToken();
    if (!token) return { delivered: false };

    if (recipientHandle.startsWith('wa:')) {
      const waRes = await fetch('/api/channels/send-whatsapp', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          recipientPhone: recipientHandle,
          text,
          imageUrl,
        }),
      });
      const waJson = (await waRes.json().catch(() => ({}))) as {
        deliveredToMeta?: boolean;
        imageAttached?: boolean;
        imageNotice?: string;
        error?: string;
      };
      if (waJson.error) {
        setMetaSendError(waJson.error);
      }
      return {
        delivered: Boolean(waRes.ok && waJson.deliveredToMeta),
        imageAttached: waJson.imageAttached,
        notice: waJson.error || waJson.imageNotice,
      };
    }

    if (!recipientHandle.startsWith('meta-fb:') && !recipientHandle.startsWith('meta-ig:')) {
      return { delivered: false };
    }
    const recipientId = recipientHandle.replace(/^meta-(?:fb|ig):/i, '').trim();
    if (!recipientId) return { delivered: false };
    if (!pendingCommentId && !/^\d{5,32}$/.test(recipientId)) {
      return {
        delivered: false,
        notice:
          'No valid Meta messaging ID for this contact yet. Ask them to message your Page first.',
      };
    }

    const metaRes = await fetch('/api/channels/send-meta', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        storeId,
        channel: recipientHandle.startsWith('meta-ig:') ? 'instagram' : 'facebook',
        sourcePageId:
          conversations.find((c) => c.id === conversationId)?.sourcePageId ||
          activeConversation?.sourcePageId ||
          undefined,
        recipientId,
        commentId: pendingCommentId || undefined,
        text,
        imageUrl,
      }),
    });
    const metaJson = (await metaRes.json().catch(() => ({}))) as {
      deliveredToMeta?: boolean;
      imageAttached?: boolean;
      imageNotice?: string;
      usedCommentPrivateReply?: boolean;
      commentAlreadyReplied?: boolean;
      error?: string;
    };
    if (
      conversationId &&
      pendingCommentId &&
      ((metaRes.ok && metaJson.deliveredToMeta) || metaJson.commentAlreadyReplied)
    ) {
      await clearConversationPendingComment(storeId, conversationId);
    }
    if (metaJson.error) {
      setMetaSendError(metaJson.error);
    }
    return {
      delivered: Boolean(metaRes.ok && metaJson.deliveredToMeta),
      imageAttached: metaJson.imageAttached,
      notice: metaJson.error || metaJson.imageNotice,
    };
  };

  const handleSendPaymentQr = async (targetOrder?: Order) => {
    if (!activeConversation || sendingQr) return;
    if (ownedByOther) {
      onShowToast(
        isOwner
          ? `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Click Take Over first.`
          : `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Only the admin can transfer ownership.`
      );
      return;
    }
    if (!hasPaymentConfigured) {
      const msg = isOwner
        ? 'No Payment QR or Checkout Link saved yet. Add one in Store Setup & Channels → Payment QR & Checkout Link.'
        : 'The shop owner has not configured a Payment QR or Checkout Link in Store Setup & Channels yet.';
      setQrNotice(msg);
      onShowToast(msg);
      return;
    }
    setQrNotice(null);
    setMetaSendError(null);

    const orderToPay =
      targetOrder ??
      customerOrders.find(
        (o) => o.status === 'pending' || (o.status === 'confirmed' && o.paymentStatus !== 'paid')
      ) ??
      null;

    const fallbackProduct = products.find((p) => p.id === selectedProductId);
    const fallbackAmount = fallbackProduct
      ? fallbackProduct.price * orderQty + Math.max(0, Number(store.shippingFee) || 0)
      : 0;

    const orderNumber = orderToPay?.orderNumber ?? 'ORDER';
    const amount = orderToPay ? orderToPay.total : fallbackAmount;
    const origin =
      typeof window !== 'undefined' ? window.location.origin : '';

    const hostedPayUrl = buildHostedPayPageUrl({
      origin,
      storeName: store.storeName,
      orderNumber,
      amount,
      currency: store.currency,
      paymentLabel: store.paymentLabel,
      paymentLinkUrl: store.paymentLinkUrl,
      paymentQrPayload: store.paymentQrPayload,
      paymentInstructions: store.paymentInstructions,
    });

    const effectiveQrData = buildEffectiveQrPayload({
      paymentQrPayload: store.paymentQrPayload,
      paymentLinkUrl: store.paymentLinkUrl,
      fallbackPayPageUrl: hostedPayUrl,
      amount,
      currency: store.currency,
      orderNumber,
      storeName: store.storeName,
    });

    const qrPngUrl = buildQrPngEndpointUrl(origin, effectiveQrData);
    const amountLine =
      amount > 0 ? ` for ${formatMoney(amount, store.currency)}` : '';
    const orderLabel = orderToPay ? ` (${orderToPay.orderNumber})` : '';
    const instructions =
      store.paymentInstructions?.trim() ||
      'Once paid, please send your payment screenshot or transaction reference here to confirm your order.';

    const messageText = `Here is your payment QR & link${orderLabel}${amountLine}:\n${hostedPayUrl}\n\n${instructions}`;
    const orderIdToMarkSent =
      orderToPay &&
      orderToPay.status !== 'shipped' &&
      orderToPay.status !== 'cancelled' &&
      orderToPay.paymentStatus !== 'paid'
        ? orderToPay.id
        : undefined;

    if (isDemo && demoActions) {
      demoActions.onSendMessage({
        conversationId: activeConversation.id,
        text: messageText,
        aiAssisted: false,
        nextStatus: 'order_pending',
        paymentUrl: hostedPayUrl,
        paymentQrData: effectiveQrData,
        orderNumber: orderToPay?.orderNumber,
        orderIdToMarkSent,
      });
      onShowToast('Payment QR & checkout link sent in Demo Inbox.');
      return;
    }

    setSendingQr(true);
    try {
      try {
        await sendSellerReply(
          storeId,
          activeConversation.id,
          messageText,
          false,
          'order_pending',
          {
            uid: currentUserUid,
            name: currentUserName,
            autoClaimIfUnassigned: true,
            currentAssignedUid: activeConversation.assignedToUid,
          },
          {
            paymentUrl: hostedPayUrl,
            paymentQrData: effectiveQrData,
            orderNumber: orderToPay?.orderNumber,
            orderIdToMarkSent,
          }
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:')) {
          const ownerName = err.message.split(':')[1] || 'another teammate';
          onShowToast(`Just claimed by ${ownerName} — Payment QR send cancelled.`);
          return;
        }
        throw err;
      }

      const metaResult = await deliverMetaMessage(
        activeConversation.customerHandle,
        messageText,
        qrPngUrl,
        activeConversation.pendingCommentId,
        activeConversation.id
      );

      if (metaResult.delivered) {
        onShowToast(
          metaResult.imageAttached
            ? 'Payment QR image & link delivered to buyer.'
            : 'Payment link delivered and QR saved in Inbox.'
        );
      } else if (metaResult.notice) {
        onShowToast(`Payment QR saved in Inbox (${metaResult.notice})`);
      } else {
        onShowToast('Payment QR & link sent in conversation.');
      }
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Could not send Payment QR. Please try again.';
      setQrNotice(msg);
      onShowToast(msg);
    } finally {
      setSendingQr(false);
    }
  };

  const handleConfirmCodOrder = async (order: Order) => {
    if (confirmingCodOrderId) return;
    if (isDemo && demoActions) {
      const deductedSummary = demoActions.onConfirmCod(order.id);
      onShowToast(
        deductedSummary.length > 0
          ? `COD confirmed (${order.orderNumber}). Stock updated: ${deductedSummary.join(', ')}.`
          : `COD confirmed — ${order.orderNumber} is ready to pack.`
      );
      return;
    }
    setConfirmingCodOrderId(order.id);
    try {
      const { deductedSummary } = await confirmCodOrder(storeId, {
        orderId: order.id,
        actorUid: currentUserUid,
        actorName: currentUserName,
      });
      onShowToast(
        deductedSummary.length > 0
          ? `COD confirmed (${order.orderNumber}). Stock updated: ${deductedSummary.join(', ')}.`
          : `COD confirmed — ${order.orderNumber} is ready to pack.`
      );
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not confirm COD order.');
    } finally {
      setConfirmingCodOrderId(null);
    }
  };

  const handleConfirmPayment = async (order: Order) => {
    if (!activeConversation || savingPaymentConfirm) return;
    const refText = paymentRefInput.trim() || 'Verified';
    if (isDemo && demoActions) {
      const deductedSummary = demoActions.onConfirmPayment(order.id, refText);
      if (notifyBuyerOnConfirm && !ownedByOther) {
        const confirmText = `Payment confirmed (Ref: ${refText})! Your order ${order.orderNumber} for ${formatMoney(
          order.total,
          store.currency
        )} is now confirmed and we will ship it shortly. Thank you!`;
        demoActions.onSendMessage({
          conversationId: activeConversation.id,
          text: confirmText,
          aiAssisted: false,
          nextStatus: 'resolved',
        });
      }
      setConfirmingOrderId(null);
      setPaymentRefInput('');
      onShowToast(
        deductedSummary.length > 0
          ? `Payment confirmed (${order.orderNumber}). Stock updated: ${deductedSummary.join(', ')}.`
          : `Payment confirmed — ${order.orderNumber} is now confirmed.`
      );
      return;
    }
    setSavingPaymentConfirm(true);
    try {
      const { deductedSummary } = await confirmOrderPayment(storeId, {
        orderId: order.id,
        conversationId: activeConversation.id,
        paymentReference: refText,
        actorUid: currentUserUid,
        actorName: currentUserName,
      });

      if (notifyBuyerOnConfirm && !ownedByOther) {
        const confirmText = `Payment confirmed (Ref: ${refText})! Your order ${order.orderNumber} for ${formatMoney(
          order.total,
          store.currency
        )} is now confirmed and we will ship it shortly. Thank you!`;

        try {
          await sendSellerReply(
            storeId,
            activeConversation.id,
            confirmText,
            false,
            'resolved',
            {
              uid: currentUserUid,
              name: currentUserName,
              autoClaimIfUnassigned: true,
              currentAssignedUid: activeConversation.assignedToUid,
            }
          );

          await deliverMetaMessage(
            activeConversation.customerHandle,
            confirmText,
            undefined,
            activeConversation.pendingCommentId,
            activeConversation.id
          );
        } catch (err: unknown) {
          if (!(err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:'))) {
            throw err;
          }
        }
      }

      setConfirmingOrderId(null);
      setPaymentRefInput('');
      onShowToast(
        deductedSummary.length > 0
          ? `Payment confirmed (${order.orderNumber}). Stock updated: ${deductedSummary.join(', ')}.`
          : `Payment confirmed — ${order.orderNumber} is now confirmed.`
      );
    } finally {
      setSavingPaymentConfirm(false);
    }
  };

  const buildActiveShareProductUrl = () => {
    const product = products.find((p) => p.id === selectedProductId) ?? products[0];
    if (!product || !activeConversation) return null;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const url = buildProductCheckoutUrl({
      origin,
      storeId,
      productId: product.id,
      variant: selectedVariant.trim() || undefined,
      conversationId: activeConversation.id,
      channel: activeConversation.channel,
    });
    return { product, url };
  };

  const handleCopyProductLink = () => {
    const built = buildActiveShareProductUrl();
    if (!built) {
      onShowToast('Add a product in Catalog first to share a checkout link.');
      return;
    }
    if (isOwner) void syncPublicStorefront(storeId, store);
    void navigator.clipboard.writeText(built.url);
    setCopiedProductLink(true);
    onShowToast(`Copied checkout link for ${built.product.name}`);
    window.setTimeout(() => setCopiedProductLink(false), 1800);
  };

  const handleInsertProductLink = () => {
    const built = buildActiveShareProductUrl();
    if (!built) {
      onShowToast('Add a product in Catalog first to share a checkout link.');
      return;
    }
    if (isOwner) void syncPublicStorefront(storeId, store);
    const variantPart = selectedVariant.trim() ? ` (${selectedVariant.trim()})` : '';
    const snippet = `${built.product.name}${variantPart} — ${formatMoney(
      built.product.price,
      store.currency
    )}\nView details & order directly (QR or COD): ${built.url}`;
    setComposerText((prev) => (prev.trim() ? `${prev.trim()}\n\n${snippet}` : snippet));
    setShowShareProductBar(false);
  };

  const handleSendProductCheckoutLink = async () => {
    if (!activeConversation || sendingProductLink) return;
    if (ownedByOther) {
      onShowToast(
        isOwner
          ? `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Click Take Over first.`
          : `This chat is owned by ${activeConversation.assignedToName || 'another rep'}. Only the admin can transfer ownership.`
      );
      return;
    }
    const built = buildActiveShareProductUrl();
    if (!built) {
      onShowToast('Add a product in Catalog first to share a checkout link.');
      return;
    }
    if (isOwner) void syncPublicStorefront(storeId, store);

    const variantPart = selectedVariant.trim() ? ` (${selectedVariant.trim()})` : '';
    const messageText = `Here is the direct order & checkout link for ${built.product.name}${variantPart} (${formatMoney(
      built.product.price,
      store.currency
    )}):\n${built.url}\n\nYou can select your option, delivery zone, and pay via QR or Cash on Delivery right on that page.`;

    if (isDemo && demoActions) {
      demoActions.onSendMessage({
        conversationId: activeConversation.id,
        text: messageText,
        aiAssisted: false,
        nextStatus: 'order_pending',
      });
      setShowShareProductBar(false);
      onShowToast(`Product checkout link sent for ${built.product.name}.`);
      return;
    }

    setSendingProductLink(true);
    setMetaSendError(null);
    try {
      try {
        await sendSellerReply(
          storeId,
          activeConversation.id,
          messageText,
          false,
          'order_pending',
          {
            uid: currentUserUid,
            name: currentUserName,
            autoClaimIfUnassigned: true,
            currentAssignedUid: activeConversation.assignedToUid,
          }
        );
      } catch (err: unknown) {
        if (err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:')) {
          const ownerName = err.message.split(':')[1] || 'another teammate';
          onShowToast(`Just claimed by ${ownerName} — send cancelled.`);
          return;
        }
        throw err;
      }

      const safeImage = sanitizeSafeHttpUrl(built.product.imageUrl, 1200);
      const metaResult = await deliverMetaMessage(
        activeConversation.customerHandle,
        messageText,
        safeImage || undefined,
        activeConversation.pendingCommentId,
        activeConversation.id
      );

      setShowShareProductBar(false);
      if (metaResult.delivered) {
        onShowToast(`Product checkout link delivered to ${activeConversation.customerName}.`);
      } else if (metaResult.notice) {
        onShowToast(`Product link saved in Inbox (${metaResult.notice})`);
      } else {
        onShowToast(`Product checkout link sent for ${built.product.name}.`);
      }
    } finally {
      setSendingProductLink(false);
    }
  };

  const handleConfirmInboxWebCheckout = async (sub: CheckoutSubmission) => {
    if (confirmingWebSubId || decliningWebSubId) return;
    if (isDemo && demoActions) {
      const refOverride = webRefInputs[sub.id];
      const { orderNumber, deductedSummary } = demoActions.onConfirmWebCheckout(
        sub,
        refOverride !== undefined ? refOverride : sub.paymentReference
      );
      onShowToast(
        deductedSummary.length > 0
          ? `Order ${orderNumber} confirmed & stock updated (${deductedSummary.join(', ')}).`
          : `Order ${orderNumber} confirmed.`
      );
      return;
    }
    setConfirmingWebSubId(sub.id);
    try {
      let verifiedRef: string | undefined;
      if (sub.paymentMethod === 'esewa') {
        if (!sub.gatewayTransactionUuid) {
          throw new Error('Missing eSewa transaction reference on this submission.');
        }
        const token = await auth.currentUser?.getIdToken();
        if (!token) {
          throw new Error('Please sign in again to verify eSewa payment.');
        }
        const callCheckStatus = () =>
          fetch('/api/esewa/check-status', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              transactionUuid: sub.gatewayTransactionUuid,
              total: sub.total,
              productCode: store.esewaProductCode,
            }),
          });

        let checkRes = await callCheckStatus();
        if (checkRes.status === 400) {
          const saved = await loadStoreSealedEsewaConnection(storeId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/esewa/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                storeId,
                sealedToken: saved.sealedToken,
                productCode: saved.productCode || store.esewaProductCode || '',
                env: store.esewaEnv ?? 'sandbox',
              }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              error?: string;
            } | null;
            if (!hydrateRes.ok || !hydrateData?.ok) {
              throw new Error(
                hydrateData?.error ||
                  'Saved eSewa credentials could not be unlocked. Re-save your eSewa settings.'
              );
            }
            checkRes = await callCheckStatus();
          }
        }

        const checkData = (await checkRes.json()) as {
          verified?: boolean;
          refId?: string;
          error?: string;
        };
        if (!checkRes.ok || !checkData.verified) {
          throw new Error(
            checkData.error || 'eSewa has not confirmed this payment as COMPLETE yet.'
          );
        }
        verifiedRef = checkData.refId ? `eSewa ${checkData.refId}` : sub.paymentReference;
      } else if (sub.paymentMethod === 'khalti') {
        if (!sub.gatewayTransactionUuid) {
          throw new Error('Missing Khalti payment reference (pidx) on this submission.');
        }
        const token = await auth.currentUser?.getIdToken();
        if (!token) {
          throw new Error('Please sign in again to verify Khalti payment.');
        }
        const callCheckStatus = () =>
          fetch('/api/khalti/check-status', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              storeId,
              pidx: sub.gatewayTransactionUuid,
              total: sub.total,
            }),
          });

        let checkRes = await callCheckStatus();
        if (checkRes.status === 400) {
          const saved = await loadStoreSealedKhaltiConnection(storeId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/khalti/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({ storeId, sealedToken: saved.sealedToken }),
            });
            const hydrateData = (await hydrateRes.json().catch(() => null)) as {
              ok?: boolean;
              error?: string;
            } | null;
            if (!hydrateRes.ok || !hydrateData?.ok) {
              throw new Error(
                hydrateData?.error ||
                  'Saved Khalti credentials could not be unlocked. Re-save your Khalti settings.'
              );
            }
            checkRes = await callCheckStatus();
          }
        }

        const checkData = (await checkRes.json()) as {
          verified?: boolean;
          transactionId?: string;
          error?: string;
        };
        if (!checkRes.ok || !checkData.verified) {
          throw new Error(
            checkData.error || 'Khalti has not confirmed this payment as Completed yet.'
          );
        }
        verifiedRef = checkData.transactionId ? `Khalti ${checkData.transactionId}` : sub.paymentReference;
      }

      const refOverride = webRefInputs[sub.id];
      const { orderNumber, deductedSummary } = await confirmWebCheckoutSubmission(storeId, {
        submission: sub,
        actorUid: currentUserUid,
        actorName: currentUserName,
        paymentReferenceOverride:
          verifiedRef ?? (refOverride !== undefined ? refOverride : sub.paymentReference),
      });
      onShowToast(
        deductedSummary.length > 0
          ? `Order ${orderNumber} confirmed & stock updated (${deductedSummary.join(', ')}).`
          : `Order ${orderNumber} confirmed.`
      );
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not confirm web checkout.');
    } finally {
      setConfirmingWebSubId(null);
    }
  };

  const handleDeclineInboxWebCheckout = async (sub: CheckoutSubmission) => {
    if (confirmingWebSubId || decliningWebSubId) return;
    if (isDemo && demoActions) {
      demoActions.onDeclineWebCheckout(sub);
      onShowToast(`Declined checkout ${sub.submissionCode}.`);
      return;
    }
    setDecliningWebSubId(sub.id);
    try {
      await declineWebCheckoutSubmission(storeId, sub.id);
      let chatStatusMsg = '';
      const targetConv =
        (sub.conversationId
          ? conversations.find((c) => c.id === sub.conversationId)
          : null) ?? activeConversation;
      if (targetConv) {
        try {
          const text = buildCheckoutDeclineNotificationText({
            submission: sub,
            currency: store.currency,
          });
          const notifyRes = await notifyCustomerInChat({
            storeId,
            conversation: targetConv,
            customerPhone: sub.customerPhone,
            text,
            actorUid: currentUserUid,
            actorName: currentUserName,
            nextStatus: 'needs_reply',
          });
          if (notifyRes.deliveredLive) {
            chatStatusMsg = ` · Customer notified on ${notifyRes.channelName}`;
          } else if (notifyRes.savedInInbox) {
            chatStatusMsg = notifyRes.notice
              ? ` · Message saved in Inbox (${notifyRes.notice})`
              : ' · Message saved in Inbox';
          }
        } catch {
          chatStatusMsg = ' · Checkout declined, but chat notification failed';
        }
      }
      onShowToast(`Declined checkout ${sub.submissionCode}${chatStatusMsg}.`);
    } catch (err: unknown) {
      onShowToast(err instanceof Error ? err.message : 'Could not decline checkout.');
    } finally {
      setDecliningWebSubId(null);
    }
  };

  const handleSaveCustomer = async () => {
    if (!activeCustomer || savingCustomer) return;
    if (isDemo && demoActions) {
      demoActions.onUpdateCustomer(activeCustomer.id, {
        name: custName.trim() || activeCustomer.name,
        phone: custPhone,
        address: custAddress,
        notes: custNotes,
      });
      onShowToast('Customer details updated in demo.');
      return;
    }
    setSavingCustomer(true);
    try {
      await updateCustomerProfile(storeId, activeCustomer.id, {
        name: custName.trim() || activeCustomer.name,
        handle: activeCustomer.handle,
        phone: custPhone,
        address: custAddress,
        notes: custNotes,
        conversationId: activeConversation?.id,
      });
      onShowToast('Customer details updated.');
    } finally {
      setSavingCustomer(false);
    }
  };

  const handleCreateOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeConversation || !activeCustomer || creatingOrder) return;
    const product = products.find((p) => p.id === selectedProductId) ?? products[0];
    if (!product) {
      onShowToast('Please select a product before saving the order.');
      return;
    }

    const qty = Math.max(1, Math.min(1000, Math.round(Number(orderQty) || 1)));
    const shipping = Math.max(0, Number(orderShippingFee) || 0);
    const cleanPhone = (orderPhone || custPhone || activeCustomer.phone || '').trim();
    const cleanAddress = (orderAddress || custAddress || activeCustomer.address || '').trim();
    const cleanVariant = selectedVariant.trim().slice(0, 80);

    if (isDemo && demoActions) {
      const orderNum = demoActions.onCreateOrder({
        conversationId: activeConversation.id,
        customerId: activeCustomer.id,
        customerName: activeCustomer.name,
        customerPhone: cleanPhone,
        channel: activeConversation.channel,
        product,
        variant: cleanVariant,
        qty,
        shippingFee: shipping,
        deliveryZone: orderZone,
        shippingAddress: cleanAddress || 'To be confirmed',
        paymentMethod: orderPaymentMethod,
      });
      if (cleanPhone && !custPhone) setCustPhone(cleanPhone);
      if (cleanAddress && !custAddress) setCustAddress(cleanAddress);
      setShowOrderForm(false);
      setRecentlyCreatedOrderNumber(orderNum);
      onShowToast(
        `${orderPaymentMethod === 'cod' ? 'COD ' : ''}Order ${orderNum} created for ${activeCustomer.name}.`
      );
      return;
    }

    const effective = getEffectivePlanState(store);
    const maxOrders = effective.entitlements.maxMonthlyOrders;
    const usedOrders = Math.max(countOrdersInMonth(orders), Math.round(usage?.ordersCreated ?? 0));
    if (maxOrders !== null && usedOrders >= maxOrders) {
      onShowToast(
        `Monthly order limit reached (${usedOrders}/${maxOrders}) on ${effective.effectivePlan.name}. Upgrade in Billing & Plan to create more orders.`
      );
      if (isOwner && onOpenBillingTab) {
        onOpenBillingTab();
      }
      return;
    }

    setCreatingOrder(true);
    try {
      const orderNum = await createOrderFromChat(storeId, {
        customerId: activeCustomer.id,
        customerName: activeCustomer.name,
        customerPhone: cleanPhone,
        conversationId: activeConversation.id,
        channel: activeConversation.channel,
        items: [
          {
            productId: product.id,
            productName: product.name,
            sku: product.sku,
            ...(cleanVariant ? { variant: cleanVariant } : {}),
            qty,
            unitPrice: product.price,
          },
        ],
        shippingFee: shipping,
        deliveryZone: orderZone,
        shippingAddress: cleanAddress || 'To be confirmed',
        paymentMethod: orderPaymentMethod,
        createdByUid: currentUserUid,
        createdByName: currentUserName,
        assignedToUid: activeConversation.assignedToUid || currentUserUid,
        assignedToName: activeConversation.assignedToName || currentUserName,
      });
      if (cleanPhone && !custPhone) setCustPhone(cleanPhone);
      if (cleanAddress && !custAddress) setCustAddress(cleanAddress);
      setShowOrderForm(false);
      setRecentlyCreatedOrderNumber(orderNum);
      onShowToast(
        `${orderPaymentMethod === 'cod' ? 'COD ' : ''}Order ${orderNum} created for ${activeCustomer.name}.`
      );
    } catch (err: unknown) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not create order. Please try again.'
      );
    } finally {
      setCreatingOrder(false);
    }
  };

  const detectedPostProduct = useMemo(() => {
    if (!activeConversation?.detectedProductId) return null;
    return products.find((p) => p.id === activeConversation.detectedProductId) ?? null;
  }, [activeConversation?.detectedProductId, products]);

  const selectedQuickOrderProduct = useMemo(
    () => products.find((p) => p.id === selectedProductId) ?? null,
    [products, selectedProductId]
  );

  const suggestedProducts = useMemo(() => {
    if (!aiDraftMeta?.suggestedProductIds?.length) return [];
    return products.filter((p) => aiDraftMeta.suggestedProductIds.includes(p.id));
  }, [aiDraftMeta, products]);

  return (
    <div
      ref={inboxLayoutRef}
      className={`flex flex-col gap-3 lg:flex-row lg:gap-0 lg:h-[calc(100vh-88px)] lg:min-h-[520px] lg:overflow-hidden ${
        isResizingThreadList || isResizingInspector ? 'lg:select-none' : ''
      } ${mobileThreadOpen ? 'h-[100dvh]' : ''}`}
    >
      {/* Column 1: Shared Thread List */}
      <aside
        style={{ ['--thread-list-w' as string]: `${threadListWidth}px` } as React.CSSProperties}
        className={`bg-white border border-[#E2E8F0] rounded-xl flex-col overflow-hidden min-h-0 min-w-0 lg:w-[var(--thread-list-w)] lg:shrink-0 ${
          mobileThreadOpen
            ? 'hidden lg:flex lg:h-full'
            : 'flex min-h-[calc(100dvh-148px)] lg:min-h-0 lg:h-full'
        }`}
      >
        <div className="p-3 border-b border-[#E2E8F0] space-y-2 shrink-0">
          {/* Search + Owner Scope + Sync */}
          <div className="flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer or chat..."
                aria-label="Search conversations"
                className="w-full min-h-[40px] lg:min-h-[34px] pl-8 pr-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] placeholder:text-[#94A3B8] focus-visible:outline-2 focus-visible:outline-[#2563EB]"
              />
            </div>

            <select
              value={assignmentFilter}
              onChange={(e) =>
                setAssignmentFilter(e.target.value as 'all' | 'unassigned' | 'mine')
              }
              aria-label="Filter by assignee"
              className="min-h-[40px] lg:min-h-[34px] max-w-[96px] px-2 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[11px] font-medium text-[#334155] focus-visible:outline-2 focus-visible:outline-[#2563EB] shrink-0"
            >
              <option value="all">All ({conversations.length})</option>
              <option value="unassigned">Unclaimed ({unassignedCount})</option>
              <option value="mine">Mine ({mineCount})</option>
            </select>

            {onSyncComments && (
              <button
                type="button"
                onClick={onSyncComments}
                disabled={syncingComments}
                title="Sync Facebook & Instagram messages and comments"
                aria-label="Sync Messages & Comments"
                className="inline-flex items-center justify-center min-h-[40px] min-w-[40px] lg:min-h-[34px] lg:min-w-[34px] px-2 py-1 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingComments ? 'animate-spin' : ''}`} />
              </button>
            )}
          </div>

          {/* Single Unified Channel Filter Bar */}
          <div
            className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg"
            role="group"
            aria-label="Filter by channel"
          >
            {(
              [
                { id: 'all', label: `All (${conversations.length})` },
                { id: 'facebook', label: 'Facebook' },
                { id: 'instagram', label: 'Instagram' },
                { id: 'whatsapp', label: 'WhatsApp' },
              ] as const
            ).map((ch) => (
              <button
                key={ch.id}
                type="button"
                onClick={() => setChannelFilter(ch.id)}
                className={`flex-1 min-h-[34px] lg:min-h-[28px] py-1 px-1.5 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap truncate ${
                  channelFilter === ch.id
                    ? 'bg-white text-[#0F172A] shadow-xs'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {ch.label}
              </button>
            ))}
          </div>

          {/* Urgency & Stage Quick Filters */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5" role="group" aria-label="Filter by status">
            {(
              [
                { id: 'all', label: 'All Stages' },
                { id: 'needs_reply', label: `Needs Reply (${needsReplyCount})` },
                { id: 'order_pending', label: `Order Pending (${orderPendingCount})` },
              ] as const
            ).map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => setStatusFilter(st.id)}
                className={`min-h-[30px] lg:min-h-[26px] px-2.5 py-1 rounded-md border text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  statusFilter === st.id
                    ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8] font-semibold'
                    : 'bg-white border-[#E2E8F0] text-[#475569] hover:text-[#0F172A]'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          {commentSyncNotice && (
            <div
              role="status"
              className={`p-2.5 rounded-lg border text-[11px] space-y-1.5 ${
                commentSyncNotice.type === 'error'
                  ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                  : commentSyncNotice.type === 'warning'
                    ? 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
                    : 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1E40AF]'
              }`}
            >
              <div>{commentSyncNotice.message}</div>
              {(commentSyncNotice.type === 'warning' || commentSyncNotice.type === 'error') &&
                isOwner &&
                onOpenChannelsSetup && (
                <button
                  type="button"
                  onClick={onOpenChannelsSetup}
                  className="font-semibold underline hover:opacity-80"
                >
                  Open Store Setup &amp; Channels
                </button>
              )}
            </div>
          )}
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#F1F5F9]">
          {filteredConversations.length === 0 ? (
            <div className="p-6 text-center space-y-3">
              <p className="text-xs text-[#64748B]">
                No conversations match your current filter.
              </p>
              {onSyncComments && (
                <button
                  type="button"
                  onClick={onSyncComments}
                  disabled={syncingComments}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
                >
                  {syncingComments ? 'Syncing Messages & Comments...' : 'Sync Messages & Comments'}
                </button>
              )}
              {isDemo && onOpenSimulator && (
                <button
                  type="button"
                  onClick={onOpenSimulator}
                  className="min-h-[40px] px-3.5 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B] transition-colors"
                >
                  Simulate Incoming DM
                </button>
              )}
            </div>
          ) : (
            filteredConversations.map((conv) => {
              const isSelected = activeConversation?.id === conv.id;
              const assigneeLabel = conv.assignedToUid
                ? conv.assignedToUid === currentUserUid
                  ? 'Yours'
                  : `${conv.assignedToName || 'Rep'}`
                : 'Unclaimed';

              const channelIconContainerStyles =
                conv.channel === 'whatsapp'
                  ? 'bg-transparent text-[#16A34A] border border-[#E2E8F0]'
                  : conv.channel === 'instagram'
                    ? 'bg-transparent text-[#DB2777] border border-[#E2E8F0]'
                    : 'bg-transparent text-[#1877F2] border border-[#E2E8F0]';

              const updatedDate = parseDashboardDate(conv.updatedAt) ?? parseDashboardDate(conv.createdAt);
              const waitMinutes =
                (conv.unread || conv.status === 'needs_reply') && updatedDate
                  ? Math.max(0, Math.floor((presenceNowMs - updatedDate.getTime()) / 60000))
                  : 0;
              const waitLabel =
                waitMinutes >= 60
                  ? `${Math.floor(waitMinutes / 60)}h wait`
                  : waitMinutes >= 15
                    ? `${waitMinutes}m wait`
                    : '';

              return (
                <div
                  key={conv.id}
                  className={`relative w-full transition-colors flex items-stretch ${
                    isSelected
                      ? 'bg-[#EFF6FF]/90'
                      : 'bg-white hover:bg-[#F8FAFC]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => onSelectConversation(conv.id)}
                    className="flex-1 min-w-0 min-h-[60px] text-left px-3.5 py-2.5 flex items-start gap-2.5"
                  >
                    {/* Channel Platform Icon */}
                    <div className="relative shrink-0 mt-0.5">
                      <div
                        title={channelLabel(conv.channel)}
                        aria-label={channelLabel(conv.channel)}
                        className={`w-7 h-7 rounded-lg flex items-center justify-center select-none transition-colors ${channelIconContainerStyles} ${
                          isSelected ? 'ring-2 ring-[#2563EB]/20' : ''
                        }`}
                      >
                        {conv.channel === 'whatsapp' ? (
                          <svg
                            viewBox="0 0 24 24"
                            className="w-3.5 h-3.5 fill-none stroke-current"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M21 11.5a8.5 8.5 0 0 1-12.5 7.5L3 20.5l1.6-5.2A8.5 8.5 0 1 1 21 11.5Z" />
                            <path d="M9.5 9.2c.2-.4.5-.4.7-.4h.4c.2 0 .4.1.5.4l.6 1.4c.1.2.1.4-.1.6l-.4.4a6.4 6.4 0 0 0 2.6 2.6l.4-.4c.2-.2.4-.2.6-.1l1.4.6c.3.1.4.3.4.5v.4c0 .2 0 .5-.4.7-.4.3-1.2.5-2.1.2-1.9-.6-4.2-2.9-4.8-4.8-.3-.9-.1-1.7.2-2.1Z" />
                          </svg>
                        ) : conv.channel === 'instagram' ? (
                          <svg
                            viewBox="0 0 24 24"
                            className="w-3.5 h-3.5 fill-none stroke-current"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <rect x="3" y="3" width="18" height="18" rx="5" />
                            <circle cx="12" cy="12" r="3.8" />
                            <circle cx="17.3" cy="6.7" r="0.8" className="fill-current stroke-none" />
                          </svg>
                        ) : (
                          <svg
                            viewBox="0 0 24 24"
                            className="w-3.5 h-3.5 fill-none stroke-current"
                            strokeWidth="1.75"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M16 4h-2.5A3.5 3.5 0 0 0 10 7.5V10H7.5v3.2H10V20h3.3v-6.8h2.6l.5-3.2h-3.1V7.7c0-.7.4-1.2 1.2-1.2H16V4Z" />
                          </svg>
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm truncate min-w-0 ${
                            isSelected
                              ? 'font-semibold text-[#1D4ED8]'
                              : conv.unread
                                ? 'font-semibold text-[#0F172A]'
                                : 'font-medium text-[#0F172A]'
                          }`}
                        >
                          {conv.unread && (
                            <span className="text-[#2563EB] mr-1" aria-label="Unread">
                              •
                            </span>
                          )}
                          {conv.customerName}
                        </span>
                        <span
                          className={`text-[11px] font-mono tabular-nums shrink-0 ${
                            waitMinutes >= 60
                              ? 'text-[#DC2626] font-semibold'
                              : waitMinutes >= 15
                                ? 'text-[#D97706] font-semibold'
                                : isSelected
                                  ? 'text-[#1D4ED8] font-medium'
                                  : 'text-[#64748B]'
                          }`}
                        >
                          {waitLabel ? `${waitLabel}` : formatTimestamp(conv.updatedAt)}
                        </span>
                      </div>

                      <div className="mt-0.5 text-[11px] text-[#64748B] truncate flex items-center gap-1.5 min-w-0">
                        <span className="shrink-0">{channelLabel(conv.channel)}</span>
                        {conv.pendingCommentId && (
                          <>
                            <span aria-hidden="true" className="shrink-0">·</span>
                            <span className="shrink-0 font-medium text-[#7C3AED]">Comment</span>
                          </>
                        )}
                        {(() => {
                          const sourceLabel =
                            conv.channel === 'instagram'
                              ? conv.sourceIgUsername || conv.sourcePageName || ''
                              : conv.sourcePageName || '';
                          if (!sourceLabel) return null;
                          return (
                            <>
                              <span aria-hidden="true" className="shrink-0">·</span>
                              <span className="truncate font-medium text-[#475569]" title={sourceLabel}>
                                {sourceLabel}
                              </span>
                            </>
                          );
                        })()}
                        <span aria-hidden="true" className="shrink-0">·</span>
                        <span
                          className={`shrink-0 ${
                            !conv.assignedToUid
                              ? 'text-[#D97706] font-semibold'
                              : conv.assignedToUid === currentUserUid
                                ? 'text-[#16A34A] font-semibold'
                                : 'text-[#475569] font-semibold'
                          }`}
                        >
                          {assigneeLabel}
                        </span>
                      </div>

                      <p
                        className={`mt-1 text-xs truncate ${
                          isSelected
                            ? 'text-[#1E293B] font-medium'
                            : conv.unread
                              ? 'text-[#0F172A] font-medium'
                              : 'text-[#64748B]'
                        }`}
                      >
                        {conv.lastMessage}
                      </p>
                    </div>
                  </button>

                  {!conv.assignedToUid && (
                    <div className="flex items-center pr-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={async (e) => {
                          e.stopPropagation();
                          if (isDemo && demoActions) {
                            demoActions.onClaimOrAssign(conv.id, currentUserUid, currentUserName);
                            onShowToast(`Claimed ${conv.customerName}.`);
                          } else {
                            const res = await claimConversationAtomically(
                              storeId,
                              conv.id,
                              currentUserUid,
                              currentUserName,
                              { forceTakeover: false }
                            );
                            if (res.ok) {
                              onShowToast(`Claimed ${conv.customerName}.`);
                            } else {
                              onShowToast(
                                `Already claimed by ${res.claimedByName || 'another salesperson'}.`
                              );
                            }
                          }
                          onSelectConversation(conv.id);
                        }}
                        className="min-h-[36px] px-2.5 py-1 rounded-lg border border-[#CBD5E1] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#0F172A] hover:text-white transition-colors whitespace-nowrap"
                      >
                        Claim
                      </button>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Desktop Drag-Pane Resizer Between Participant List & Chat Section */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize chat participants list and chat section"
        aria-valuemin={THREAD_LIST_MIN_WIDTH}
        aria-valuemax={THREAD_LIST_MAX_WIDTH}
        aria-valuenow={threadListWidth}
        tabIndex={0}
        title="Drag to resize panel (double-click to reset)"
        onPointerDown={handleStartResizeThreadList}
        onDoubleClick={() => setThreadListWidth(THREAD_LIST_DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') {
            e.preventDefault();
            setThreadListWidth((w) => Math.min(THREAD_LIST_MAX_WIDTH, w + 20));
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setThreadListWidth((w) => Math.max(THREAD_LIST_MIN_WIDTH, w - 20));
          }
        }}
        className="hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center group select-none focus:outline-none"
      >
        <div
          className={`w-1 h-12 rounded-full transition-colors ${
            isResizingThreadList
              ? 'bg-[#2563EB]'
              : 'bg-[#CBD5E1] group-hover:bg-[#2563EB] group-focus-visible:bg-[#2563EB]'
          }`}
        />
      </div>

      {/* Column 2: Active Chat, Assignment & AI Copilot Composer */}
      <section
        className={`bg-white flex-col overflow-hidden min-h-0 min-w-0 lg:flex-1 lg:min-w-[320px] ${
          mobileThreadOpen
            ? 'flex h-[100dvh] border-0 rounded-none lg:border lg:border-[#E2E8F0] lg:rounded-xl lg:h-full'
            : 'hidden lg:flex lg:border lg:border-[#E2E8F0] lg:rounded-xl lg:h-full'
        }`}
      >
        {!activeConversation ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <h2 className="font-display text-base font-semibold text-[#0F172A]">
              No Conversation Selected
            </h2>
            <p className="text-xs text-[#64748B] max-w-xs">
              {isDemo
                ? 'Select a thread on the left, or click Test DM to simulate an incoming message or comment.'
                : 'Select a Facebook, Instagram, or WhatsApp thread on the left to reply and create orders.'}
            </p>
            {isDemo && onOpenSimulator && (
              <button
                type="button"
                onClick={onOpenSimulator}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors"
              >
                Simulate Incoming DM
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Mobile Sticky Thread Drill-Down Bar */}
            <div className="lg:hidden h-[52px] px-2 border-b border-[#E2E8F0] bg-white flex items-center justify-between gap-1.5 shrink-0">
              <div className="flex items-center gap-1 min-w-0">
                <button
                  type="button"
                  onClick={() => onCloseMobileThread?.()}
                  aria-label="Back to conversations"
                  className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-lg text-[#0F172A] hover:bg-[#F8FAFC] shrink-0"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-[#0F172A] truncate leading-tight">
                    {activeConversation.customerName}
                  </div>
                  <div className="text-[11px] text-[#64748B] truncate leading-tight">
                    {channelLabel(activeConversation.channel)}
                    {' · '}
                    {intentLabel(activeConversation.intent)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {activeCustomer?.phone?.trim() && (
                  <a
                    href={`tel:${activeCustomer.phone.replace(/[^+\d]/g, '')}`}
                    aria-label={`Call ${activeCustomer.name}`}
                    className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9] shrink-0"
                  >
                    <Phone className="w-4 h-4 text-[#16A34A]" />
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => setMobileMetaExpanded((prev) => !prev)}
                  aria-expanded={mobileMetaExpanded}
                  aria-label="Thread status and assignment options"
                  className={`min-h-[40px] min-w-[38px] inline-flex items-center justify-center rounded-lg border transition-colors shrink-0 ${
                    mobileMetaExpanded
                      ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                  }`}
                >
                  <SlidersHorizontal className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (mobileDetailTab === 'order') {
                      setMobileDetailTab('chat');
                    } else {
                      if (openCustomerOrders.length === 0 && matchingPendingCheckouts.length === 0) {
                        setShowOrderForm(true);
                      }
                      setMobileDetailTab('order');
                    }
                  }}
                  className={`min-h-[40px] px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    mobileDetailTab === 'order'
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                  }`}
                >
                  {openCustomerOrders.length + matchingPendingCheckouts.length > 0
                    ? `Order (${openCustomerOrders.length + matchingPendingCheckouts.length})`
                    : '+ Order'}
                </button>
              </div>
            </div>

            {/* Thread Header with Claim & Rep Assignee Controls (always expanded on lg, compact toggle on mobile) */}
            <div
              className={`px-3.5 py-2.5 lg:px-4 lg:py-3.5 border-b border-[#E2E8F0] space-y-2 shrink-0 ${
                mobileMetaExpanded ||
                ownedByOther ||
                otherActiveViewers.length > 0 ||
                !activeConversation.assignedToUid ||
                detectedPostProduct
                  ? 'block'
                  : 'hidden lg:block'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 hidden lg:block">
                  <h2 className="text-sm font-semibold text-[#0F172A] truncate">
                    {activeConversation.customerName}
                  </h2>
                  <div className="text-xs text-[#64748B] truncate">
                    {channelLabel(activeConversation.channel)}
                    {(() => {
                      const sourceLabel =
                        activeConversation.channel === 'instagram'
                          ? activeConversation.sourceIgUsername || activeConversation.sourcePageName || ''
                          : activeConversation.sourcePageName || '';
                      if (!sourceLabel) return null;
                      return (
                        <>
                          <span aria-hidden="true" className="mx-1.5">·</span>
                          <span className="font-medium text-[#475569]">{sourceLabel}</span>
                        </>
                      );
                    })()}
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    <span className="font-mono">{activeConversation.customerHandle}</span>
                    <span aria-hidden="true" className="mx-1.5">·</span>
                    {intentLabel(activeConversation.intent)}
                  </div>
                </div>
                {(detectedPostProduct ||
                  activeConversation.detectedSku ||
                  activeConversation.detectedVariant) && (
                  <div className="w-full lg:w-auto flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-[#475569]">
                    <span className="font-medium text-[#0F172A]">
                      Post Match{detectedPostProduct ? `: ${detectedPostProduct.name}` : ''}
                    </span>
                    {(activeConversation.detectedSku || detectedPostProduct?.sku) && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span className="font-mono text-[#0F172A]">
                          SKU: {activeConversation.detectedSku || detectedPostProduct?.sku}
                        </span>
                      </>
                    )}
                    {activeConversation.detectedVariant && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <span className="font-semibold text-[#2563EB]">
                          Option: {activeConversation.detectedVariant}
                        </span>
                      </>
                    )}
                    {detectedPostProduct && (
                      <>
                        <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                        <button
                          type="button"
                          onClick={() => {
                            manualProductOverrideRef.current = detectedPostProduct.id;
                            setSelectedProductId(detectedPostProduct.id);
                            setSelectedVariant(activeConversation.detectedVariant || '');
                            setShowOrderForm(true);
                            setMobileDetailTab('order');
                          }}
                          className="font-semibold text-[#2563EB] hover:underline whitespace-nowrap"
                        >
                          Quick Order →
                        </button>
                      </>
                    )}
                  </div>
                )}

                <div className="flex items-center gap-1.5 shrink-0">
                  <select
                    value={activeConversation.status}
                    onChange={(e) => {
                      const nextStatus = e.target.value as ConversationStatus;
                      if (isDemo && demoActions) {
                        demoActions.onUpdateStatus(activeConversation.id, nextStatus);
                      } else {
                        void updateConversationState(
                          storeId,
                          activeConversation.id,
                          nextStatus
                        );
                      }
                    }}
                    aria-label="Conversation status"
                    className="min-h-[36px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A]"
                  >
                    <option value="needs_reply">{conversationStatusLabel('needs_reply')}</option>
                    <option value="order_pending">{conversationStatusLabel('order_pending')}</option>
                    <option value="resolved">{conversationStatusLabel('resolved')}</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="text-[#64748B] whitespace-nowrap">Owner:</span>
                  {isOwner ? (
                    <select
                      value={activeConversation.assignedToUid ?? ''}
                      onChange={(e) => void handleAssignSelect(e.target.value)}
                      aria-label="Assign conversation to salesperson"
                      className="min-h-[32px] px-2 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] max-w-[190px]"
                    >
                      <option value="">Unclaimed</option>
                      {teamRoster.map((rep) => (
                        <option key={rep.uid} value={rep.uid}>
                          {rep.uid === currentUserUid ? `${rep.displayName} (You)` : rep.displayName}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="min-h-[28px] inline-flex items-center px-2.5 py-0.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A]">
                      {!activeConversation.assignedToUid
                        ? 'Unclaimed'
                        : ownedByMe
                          ? `${currentUserName} (You)`
                          : activeConversation.assignedToName || 'Assigned Rep'}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1.5">
                  {ownedByMe && (
                    <button
                      type="button"
                      onClick={() => void handleAssignSelect('')}
                      className="min-h-[32px] px-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                    >
                      Release
                    </button>
                  )}

                  {activeConversation.assignedToUid !== currentUserUid && (!ownedByOther || isOwner) && (
                    <button
                      type="button"
                      onClick={() => void handleClaimThread(ownedByOther)}
                      disabled={claiming}
                      className={`inline-flex items-center gap-1.5 min-h-[32px] px-3 py-1 rounded-lg text-xs font-medium disabled:opacity-50 whitespace-nowrap ${
                        ownedByOther
                          ? 'border border-[#F59E0B] bg-[#FFFBEB] text-[#92400E] hover:bg-[#FEF3C7]'
                          : 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                      }`}
                    >
                      <Hand className="w-3.5 h-3.5" />
                      <span>
                        {claiming
                          ? 'Updating...'
                          : ownedByOther
                            ? 'Take Over'
                            : 'Claim Chat'}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Explicit Ownership Lock Notice when another rep owns this thread */}
              {ownedByOther && (
                <div
                  role="status"
                  className="px-3 py-2 rounded-lg bg-[#F1F5F9] border border-[#CBD5E1] flex items-center justify-between gap-2 text-[11px] text-[#334155]"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Lock className="w-3.5 h-3.5 text-[#475569] shrink-0" />
                    <span className="truncate">
                      Owned by <span className="font-semibold text-[#0F172A]">{activeConversation.assignedToName || 'another rep'}</span> — {isOwner ? 'replying is locked to prevent double responses.' : 'replying is locked (only admin can take over).'}
                    </span>
                  </span>
                  {isOwner && (
                    <button
                      type="button"
                      onClick={() => void handleClaimThread(true)}
                      disabled={claiming}
                      className="font-semibold text-[#1D4ED8] hover:underline whitespace-nowrap shrink-0"
                    >
                      Take Over
                    </button>
                  )}
                </div>
              )}

              {/* Live Teammate Presence Collision Warning */}
              {otherActiveViewers.length > 0 && (
                <div
                  role="status"
                  className="px-3 py-2 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-between gap-2 text-[11px] text-[#92400E]"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <Eye className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {otherActiveViewers
                        .map((v) =>
                          v.state === 'drafting'
                            ? `${v.viewerName} is drafting a reply`
                            : `${v.viewerName} is viewing this chat`
                        )
                        .join(' · ')}
                    </span>
                  </span>
                  {activeConversation.assignedToUid !== currentUserUid && (!ownedByOther || isOwner) && (
                    <button
                      type="button"
                      onClick={() => void handleClaimThread(ownedByOther)}
                      className="font-semibold underline whitespace-nowrap shrink-0"
                    >
                      {ownedByOther ? 'Take over' : 'Claim chat'}
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Message Feed */}
            <div ref={messageListRef} className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 bg-[#F8FAFC]">
              {messagesLoading ? (
                <div className="space-y-3">
                  <div className="h-12 w-3/4 rounded-lg bg-[#E2E8F0]/60 animate-pulse" />
                  <div className="h-12 w-2/3 ml-auto rounded-lg bg-[#CBD5E1]/50 animate-pulse" />
                </div>
              ) : messages.length === 0 ? (
                <p className="text-xs text-[#64748B] text-center py-8">
                  No messages in this thread yet.
                </p>
              ) : (
                messages.map((msg) => {
                  const isSeller = msg.sender === 'seller';
                  const authorLabel = isSeller
                    ? msg.senderUid === currentUserUid
                      ? 'You'
                      : msg.senderName || 'Team'
                    : activeConversation.customerName;

                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isSeller ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[85%] rounded-xl px-3.5 py-2.5 text-sm leading-relaxed border whitespace-pre-wrap break-words ${
                          isSeller
                            ? 'bg-[#0F172A] text-white border-[#0F172A]'
                            : 'bg-white text-[#0F172A] border-[#E2E8F0]'
                        }`}
                      >
                        <div>{msg.text}</div>
                        {(msg.paymentQrData || msg.paymentUrl) && (
                          <div className="mt-2.5 p-2.5 rounded-lg bg-white text-[#0F172A] border border-[#E2E8F0] flex items-center gap-3">
                            <QrCodePreview
                              value={msg.paymentQrData || msg.paymentUrl || ''}
                              size={88}
                            />
                            <div className="min-w-0 space-y-1 text-xs">
                              <div className="font-semibold">
                                {msg.orderNumber ? `Payment QR · ${msg.orderNumber}` : 'Payment QR'}
                              </div>
                              {sanitizeSafeHttpUrl(msg.paymentUrl, 1400) && (
                                <a
                                  href={sanitizeSafeHttpUrl(msg.paymentUrl, 1400)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-[#2563EB] hover:underline font-medium"
                                >
                                  <span>Open payment page</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                      <span className="mt-1 text-[11px] font-mono tabular-nums text-[#64748B]">
                        {authorLabel}
                        {msg.aiAssisted ? ' · AI Drafted' : ''}
                        <span aria-hidden="true" className="mx-1.5">·</span>
                        {formatTimeClock(msg.createdAt)}
                      </span>
                    </div>
                  );
                })
              )}
            </div>

            {/* AI Reply Copilot Composer */}
            <form
              onSubmit={handleSendReply}
              className="p-3 sm:p-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-3.5 border-t border-[#E2E8F0] bg-white space-y-2.5 shrink-0"
            >
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={handleGenerateDraft}
                    disabled={aiLoading}
                    className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{aiLoading ? 'Drafting...' : 'AI Reply'}</span>
                  </button>

                  {products.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowShareProductBar((prev) => !prev)}
                      disabled={ownedByOther || sendingProductLink}
                      aria-expanded={showShareProductBar}
                      title="Share a hosted single-product checkout link with QR & COD"
                      className={`inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                        showShareProductBar
                          ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1D4ED8]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#0F172A] hover:bg-[#F1F5F9]'
                      }`}
                    >
                      <Link2 className="w-3.5 h-3.5 text-[#2563EB]" />
                      <span className="sm:hidden">Product</span>
                      <span className="hidden sm:inline">Share Product Link</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleSendPaymentQr()}
                    disabled={ownedByOther || sendingQr}
                    title={
                      ownedByOther
                        ? isOwner
                          ? `Owned by ${activeConversation.assignedToName || 'another rep'} — click Take Over first`
                          : `Owned by ${activeConversation.assignedToName || 'another rep'} — admin takeover required`
                        : hasPaymentConfigured
                          ? 'Send scannable QR & payment link in chat'
                          : 'Configure Payment QR in Store Setup & Channels first'
                    }
                    className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                  >
                    <QrCode className="w-3.5 h-3.5 text-[#2563EB]" />
                    <span className="sm:hidden">{sendingQr ? 'Sending...' : 'QR'}</span>
                    <span className="hidden sm:inline">{sendingQr ? 'Sending QR...' : 'Share Payment QR'}</span>
                  </button>

                  <select
                    value={replyLanguage}
                    onChange={(e) => setReplyLanguage(e.target.value as ReplyLanguage)}
                    aria-label="AI reply language"
                    title="AI reply language"
                    className="min-h-[40px] sm:min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#334155] shrink-0"
                  >
                    <option value="auto">Lang: Auto</option>
                    <option value="roman_nepali">Romanized Nepali</option>
                    <option value="hinglish">Hinglish</option>
                    <option value="nepali_devanagari">नेपाली (Nepali)</option>
                    <option value="english">English</option>
                  </select>
                </div>

                {aiDraftMeta && (
                  <div className="text-[11px] text-[#475569] truncate">
                    {aiDraftMeta.summaryNote}
                  </div>
                )}
              </div>

              {aiError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C] flex flex-wrap items-center justify-between gap-2"
                >
                  <span>{aiError}</span>
                  {aiLimitHit && isOwner && onOpenBillingTab && (
                    <button
                      type="button"
                      onClick={onOpenBillingTab}
                      className="font-semibold underline whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Upgrade in Billing &amp; Plan →
                    </button>
                  )}
                </div>
              )}

              {metaSendError && (
                <div
                  role="alert"
                  className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-xs text-[#B91C1C]"
                >
                  <span className="font-semibold">Meta delivery failed: </span>
                  {metaSendError}
                </div>
              )}

              {activeConversation.pendingCommentId && (
                <div
                  role="status"
                  className="px-2.5 py-2 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-[11px] text-[#1E40AF]"
                >
                  Un-replied post comment linked — <span className="font-semibold">Send Reply</span> sends a 1-time Meta Private Reply DM, or use <span className="font-semibold">Reply Publicly</span> to comment back on the post.
                </div>
              )}

              {qrNotice && (
                <div
                  role="status"
                  className="p-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] flex items-center justify-between gap-2 text-xs text-[#92400E]"
                >
                  <span>{qrNotice}</span>
                  {isOwner && onOpenPaymentSetup && (
                    <button
                      type="button"
                      onClick={onOpenPaymentSetup}
                      className="font-semibold underline whitespace-nowrap shrink-0"
                    >
                      Set up Payment QR
                    </button>
                  )}
                </div>
              )}

              {suggestedProducts.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#475569]">
                  <span>Referenced items:</span>
                  {suggestedProducts.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        setSelectedProductId(p.id);
                        setShowOrderForm(true);
                        setMobileDetailTab('order');
                      }}
                      className="underline decoration-[#94A3B8] hover:text-[#0F172A] font-medium"
                    >
                      {p.name} ({formatMoney(p.price, store.currency)})
                    </button>
                  ))}
                </div>
              )}

              {showShareProductBar && products.length > 0 && (
                <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#0F172A]">
                      Share Product Checkout Page
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowShareProductBar(false)}
                      aria-label="Close product link picker"
                      className="text-[#64748B] hover:text-[#0F172A] p-0.5"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={selectedProductId}
                      onChange={(e) => {
                        manualProductOverrideRef.current = e.target.value;
                        setSelectedProductId(e.target.value);
                      }}
                      aria-label="Select product to share"
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                    >
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} — {formatMoney(p.price, store.currency)} ({p.stock} left)
                        </option>
                      ))}
                    </select>

                    <input
                      type="text"
                      value={selectedVariant}
                      onChange={(e) => setSelectedVariant(e.target.value)}
                      list="share-link-variant-options"
                      placeholder={
                        selectedQuickOrderProduct && selectedQuickOrderProduct.variants.length > 0
                          ? `Variant (${selectedQuickOrderProduct.variants.join(', ')})`
                          : 'Variant / color (optional)'
                      }
                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                    />
                    {selectedQuickOrderProduct && selectedQuickOrderProduct.variants.length > 0 && (
                      <datalist id="share-link-variant-options">
                        {selectedQuickOrderProduct.variants.map((v) => (
                          <option key={v} value={v} />
                        ))}
                      </datalist>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSendProductCheckoutLink()}
                      disabled={sendingProductLink || ownedByOther}
                      className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-md bg-[#2563EB] text-white text-[11px] font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                    >
                      <Send className="w-3 h-3" />
                      <span>{sendingProductLink ? 'Sending...' : 'Send Link Now'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleInsertProductLink}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#0F172A] hover:bg-[#F1F5F9]"
                    >
                      <span>Insert in Reply</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleCopyProductLink}
                      className="inline-flex items-center gap-1 min-h-[34px] px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
                    >
                      {copiedProductLink ? (
                        <Check className="w-3 h-3 text-[#16A34A]" />
                      ) : (
                        <Link2 className="w-3 h-3" />
                      )}
                      <span>{copiedProductLink ? 'Copied' : 'Copy Link'}</span>
                    </button>
                    {selectedQuickOrderProduct && selectedQuickOrderProduct.stock <= 3 && (
                      <span
                        className={`ml-auto text-[10px] font-semibold px-2 py-0.5 rounded border ${
                          selectedQuickOrderProduct.stock <= 0
                            ? 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
                            : 'bg-[#FFFBEB] border-[#FDE68A] text-[#B45309]'
                        }`}
                      >
                        {selectedQuickOrderProduct.stock <= 0
                          ? 'Out of stock'
                          : `Low stock: ${selectedQuickOrderProduct.stock} left`}
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* 1-Tap Quick Replies grounded in catalog & store fees */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                <span className="text-[10px] font-medium text-[#94A3B8] shrink-0">Quick:</span>
                <button
                  type="button"
                  disabled={ownedByOther}
                  onClick={() => {
                    const p = selectedQuickOrderProduct;
                    const text = p
                      ? `Namaste! ${p.name} price is ${formatMoney(p.price, store.currency)}${p.stock > 0 ? ` (${p.stock} in stock)` : ' (currently out of stock)'}. Kun size/color chahiyo?`
                      : `Namaste! Price detail ko lagi kun product ko barema janna chahanuhuncha?`;
                    setComposerText(text);
                  }}
                  className="px-2 py-1 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] hover:text-[#1D4ED8] text-[10px] font-medium text-[#475569] whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Price?
                </button>
                <button
                  type="button"
                  disabled={ownedByOther}
                  onClick={() => {
                    const insideFee = formatMoney(store.shippingFee || 0, store.currency);
                    const outsideFee = formatMoney(
                      store.outsideValleyShippingFee ?? store.shippingFee ?? 0,
                      store.currency
                    );
                    setComposerText(
                      `Delivery charge: Inside Valley ${insideFee}, Outside Valley ${outsideFee}.${store.codEnabled !== false ? ' Cash on Delivery (COD) available!' : ''} Tapaiko area ra phone number pathaunuhos hai.`
                    );
                  }}
                  className="px-2 py-1 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] hover:text-[#1D4ED8] text-[10px] font-medium text-[#475569] whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Delivery Fee
                </button>
                <button
                  type="button"
                  disabled={ownedByOther}
                  onClick={() => {
                    const options = [
                      store.esewaEnabled ? 'eSewa' : '',
                      store.khaltiEnabled ? 'Khalti' : '',
                      store.paymentQrPayload ? 'QR' : '',
                      store.codEnabled !== false ? 'COD' : '',
                    ].filter(Boolean);
                    setComposerText(
                      `Payment options: ${options.length > 0 ? options.join(' / ') : 'QR / COD'}. Order confirm garna full name, phone number ra full delivery address pathaunuhos!`
                    );
                  }}
                  className="px-2 py-1 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] hover:text-[#1D4ED8] text-[10px] font-medium text-[#475569] whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Payment / COD
                </button>
                <button
                  type="button"
                  disabled={ownedByOther}
                  onClick={() => {
                    const loc = (store.shopLocation ?? '').trim();
                    const map = (store.shopMapUrl ?? '').trim();
                    const isOnlineOnly = !loc || loc.toLowerCase() === 'online only';
                    if (isOnlineOnly) {
                      setComposerText(
                        'Namaste! Hamro physical walk-in store chaina, online-only delivery ho. Tapai ko delivery address ra phone number pathaunu bhaye dispatch gardinchau!'
                      );
                    } else {
                      const mapPart = map ? ` · Google Map: ${map}` : '';
                      setComposerText(
                        `Namaste! Hamro shop location: ${loc}${mapPart}. Tapai visit garna saknuhuncha wa home delivery ko lagi address pathauna saknuhuncha!`
                      );
                    }
                  }}
                  className="px-2 py-1 rounded-md bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] hover:text-[#1D4ED8] text-[10px] font-medium text-[#475569] whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  Location / Map
                </button>
                {selectedQuickOrderProduct && selectedQuickOrderProduct.stock <= 0 && (
                  <span className="ml-auto text-[10px] font-semibold text-[#B91C1C] whitespace-nowrap shrink-0">
                    Out of stock
                  </span>
                )}
              </div>

              <textarea
                rows={2}
                disabled={ownedByOther}
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                    e.preventDefault();
                    if (!ownedByOther && composerText.trim() && !sending && !sendingPublicReply) {
                      e.currentTarget.form?.requestSubmit();
                    }
                  }
                }}
                placeholder={
                  ownedByOther
                    ? isOwner
                      ? `Owned by ${activeConversation.assignedToName || 'another rep'} — click Take Over above to reply...`
                      : `Owned by ${activeConversation.assignedToName || 'another rep'} — only admin can take over...`
                    : 'Write a reply or click Draft AI Reply to auto-fill from your catalog...'
                }
                className="w-full rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] p-2.5 text-sm text-[#0F172A] placeholder:text-[#94A3B8] focus-visible:outline-2 focus-visible:outline-[#2563EB] resize-none disabled:opacity-60 disabled:cursor-not-allowed"
              />

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] text-[#64748B]">
                  {ownedByOther
                    ? `Locked by ${activeConversation.assignedToName || 'teammate'}`
                    : composerAiAssisted
                      ? 'Review and edit the AI draft before sending. Ctrl/⌘+Enter to send.'
                      : ownedByMe
                        ? `Owned by you (${currentUserName}) · Ctrl/⌘+Enter to send`
                        : 'Sending auto-claims this chat · Ctrl/⌘+Enter to send.'}
                </span>

                <div className="flex items-center gap-2 shrink-0">
                  {activeConversation.pendingCommentId && (
                    <button
                      type="button"
                      onClick={() => void handleSendPublicCommentReply()}
                      disabled={ownedByOther || !composerText.trim() || sending || sendingPublicReply}
                      className="inline-flex items-center gap-1.5 min-h-[42px] lg:min-h-[38px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-45 transition-colors whitespace-nowrap"
                    >
                      <span>{sendingPublicReply ? 'Posting...' : 'Reply Publicly'}</span>
                    </button>
                  )}

                  <button
                    type="submit"
                    disabled={ownedByOther || !composerText.trim() || sending || sendingPublicReply}
                    className="inline-flex items-center gap-1.5 min-h-[42px] lg:min-h-[38px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-45 transition-colors whitespace-nowrap shrink-0"
                  >
                    {composerAiAssisted ? (
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {sending
                        ? 'Sending...'
                        : composerAiAssisted
                          ? 'Approve & Send'
                          : activeConversation.pendingCommentId
                            ? 'Send Private DM'
                            : 'Send Reply'}
                    </span>
                  </button>
                </div>
              </div>
            </form>
          </>
        )}
      </section>

      {/* Desktop Drag-Pane Resizer Between Chat & Right Sidebar */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Drag to resize orders and customer sidebar"
        aria-valuemin={INSPECTOR_MIN_WIDTH}
        aria-valuemax={INSPECTOR_MAX_WIDTH}
        aria-valuenow={inspectorWidth}
        tabIndex={0}
        title="Drag to resize panel (double-click to reset)"
        onPointerDown={handleStartResizeInspector}
        onDoubleClick={() => setInspectorWidth(INSPECTOR_DEFAULT_WIDTH)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') {
            e.preventDefault();
            setInspectorWidth((w) => Math.min(INSPECTOR_MAX_WIDTH, w + 20));
          } else if (e.key === 'ArrowRight') {
            e.preventDefault();
            setInspectorWidth((w) => Math.max(INSPECTOR_MIN_WIDTH, w - 20));
          }
        }}
        className="hidden lg:flex w-3 shrink-0 cursor-col-resize items-center justify-center group select-none focus:outline-none"
      >
        <div
          className={`w-1 h-12 rounded-full transition-colors ${
            isResizingInspector
              ? 'bg-[#2563EB]'
              : 'bg-[#CBD5E1] group-hover:bg-[#2563EB] group-focus-visible:bg-[#2563EB]'
          }`}
        />
      </div>

      {/* Mobile Slide-Up Backdrop for Quick Order & Customer Inspector */}
      {mobileThreadOpen && mobileDetailTab === 'order' && (
        <div
          aria-hidden="true"
          onClick={() => setMobileDetailTab('chat')}
          className="lg:hidden fixed inset-0 z-30 bg-[#0F172A]/35 backdrop-blur-[1px]"
        />
      )}

      {/* Column 3: Open Orders, Quick Order & Customer Inspector (Half-height bottom sheet on mobile so chat stays visible) */}
      <aside
        style={{ ['--inspector-w' as string]: `${inspectorWidth}px` } as React.CSSProperties}
        className={`bg-white flex-col overflow-hidden min-h-0 min-w-0 ${
          mobileThreadOpen && mobileDetailTab === 'order'
            ? `flex fixed inset-x-0 bottom-0 z-40 border-t border-[#E2E8F0] rounded-t-2xl shadow-[0_-12px_32px_rgba(15,23,42,0.16)] lg:static lg:z-auto lg:shadow-none lg:border lg:border-[#E2E8F0] lg:rounded-xl lg:h-full lg:w-[var(--inspector-w)] lg:shrink-0 ${
                mobileOrderDrawerExpanded ? 'h-[100dvh] rounded-none' : 'h-[64dvh]'
              }`
            : 'hidden lg:flex lg:border lg:border-[#E2E8F0] lg:rounded-xl lg:h-full lg:w-[var(--inspector-w)] lg:shrink-0'
        }`}
      >
        {!activeCustomer || !activeConversation ? (
          <div className="p-6 text-xs text-[#64748B]">
            Customer profile and open orders appear here once a conversation is selected.
          </div>
        ) : (
          <>
            {/* Mobile Slide-Up Sheet Header (Keeps recent chat visible above sheet) */}
            <div className="lg:hidden px-3 py-2 border-b border-[#E2E8F0] bg-white flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-[#0F172A] truncate leading-tight">
                  {activeConversation.customerName}
                </div>
                <div className="text-[11px] text-[#64748B] truncate leading-tight">
                  Orders &amp; Customer Info
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setMobileOrderDrawerExpanded((prev) => !prev)}
                  aria-label={mobileOrderDrawerExpanded ? 'Collapse sheet to half height' : 'Expand sheet full screen'}
                  className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:text-[#0F172A]"
                >
                  {mobileOrderDrawerExpanded ? (
                    <Minimize2 className="w-4 h-4" />
                  ) : (
                    <Maximize2 className="w-4 h-4" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMobileDetailTab('chat')}
                  aria-label="Back to chat"
                  className="min-h-[38px] px-3 py-1 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B]"
                >
                  Done
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-[#E2E8F0]">
              {matchingPendingCheckouts.length > 0 && (
                <div className="p-3.5 space-y-2.5 bg-[#EFF6FF]/40">
                  <div className="flex items-baseline justify-between gap-2">
                    <h3 className="text-xs font-semibold text-[#1D4ED8]">
                      Incoming Web Checkout ({matchingPendingCheckouts.length})
                    </h3>
                    <span className="text-[11px] text-[#475569]">Needs confirmation</span>
                  </div>

                  <div className="space-y-2">
                    {matchingPendingCheckouts.map((sub) => {
                      const isEsewa = sub.paymentMethod === 'esewa';
                      const isKhalti = sub.paymentMethod === 'khalti';
                      const isQr = sub.paymentMethod === 'qr_prepaid';
                      const refVal =
                        webRefInputs[sub.id] !== undefined
                          ? webRefInputs[sub.id]
                          : sub.paymentReference ?? '';
                      const busy =
                        confirmingWebSubId === sub.id || decliningWebSubId === sub.id;

                      return (
                        <div
                          key={sub.id}
                          className="p-2.5 rounded-lg bg-white border border-[#BFDBFE] space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 truncate">
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {sub.submissionCode}
                              </span>
                              <span className="mx-1 text-[#94A3B8]">·</span>
                              <span
                                className={`font-medium ${
                                  isEsewa
                                    ? 'text-[#15803D]'
                                    : isKhalti
                                      ? 'text-[#5C2D91]'
                                      : 'text-[#1D4ED8]'
                                }`}
                              >
                                {isEsewa ? 'eSewa' : isKhalti ? 'Khalti' : isQr ? 'QR Prepaid' : 'COD'}
                              </span>
                            </div>
                            <span className="font-mono tabular-nums font-semibold text-[#0F172A] shrink-0">
                              {formatMoney(sub.total, sub.currency)}
                            </span>
                          </div>

                          <div className="text-[11px] text-[#334155]">
                            {sub.qty}× {sub.productName}
                            {sub.selectedVariant ? ` (${sub.selectedVariant})` : ''}
                          </div>

                          <div className="text-[11px] text-[#64748B] space-y-0.5">
                            <div className="font-mono text-[#0F172A]">{sub.customerPhone}</div>
                            {sub.shippingAddress && (
                              <div className="truncate">
                                {deliveryZoneLabel(sub.deliveryZone)} · {sub.shippingAddress}
                              </div>
                            )}
                          </div>

                          {isEsewa && sub.paymentReference && (
                            <div className="px-2 py-1 rounded bg-[#F0FDF4] border border-[#BBF7D0] font-mono text-[11px] text-[#15803D] truncate">
                              {sub.paymentReference}
                            </div>
                          )}

                          {isQr && (
                            <input
                              type="text"
                              value={refVal}
                              onChange={(e) =>
                                setWebRefInputs((prev) => ({ ...prev, [sub.id]: e.target.value }))
                              }
                              placeholder="Payment ref / txn ID..."
                              className="w-full min-h-[34px] lg:min-h-[30px] px-2.5 py-1 rounded bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#0F172A]"
                            />
                          )}

                          <div className="flex items-center gap-1.5 pt-0.5">
                            <button
                              type="button"
                              onClick={() => void handleConfirmInboxWebCheckout(sub)}
                              disabled={busy}
                              className="flex-1 inline-flex items-center justify-center gap-1 min-h-[36px] lg:min-h-[30px] px-2.5 py-1 rounded-md bg-[#16A34A] text-white text-[11px] font-semibold hover:bg-[#15803D] disabled:opacity-50 whitespace-nowrap"
                            >
                              <BadgeCheck className="w-3 h-3" />
                              <span>
                                {confirmingWebSubId === sub.id
                                  ? isEsewa
                                    ? 'Verifying...'
                                    : 'Confirming...'
                                  : isEsewa
                                    ? 'Verify eSewa & Confirm'
                                    : isQr
                                      ? 'Confirm Payment'
                                      : 'Confirm COD'}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeclineInboxWebCheckout(sub)}
                              disabled={busy}
                              className="min-h-[36px] lg:min-h-[30px] px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-white text-[11px] font-medium text-[#64748B] hover:text-[#DC2626] disabled:opacity-50"
                            >
                              Decline
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Priority 1: Open Recent Orders on top (no shipped/completed), New Order button & form at bottom */}
              <div className="p-3.5 space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#0F172A]">
                    Recent Orders
                  </h3>
                  <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                    {openCustomerOrders.length > 0
                      ? `${openCustomerOrders.length} open`
                      : completedCustomerOrdersCount > 0
                        ? `${completedCustomerOrdersCount} completed`
                        : 'No open orders'}
                  </span>
                </div>

                {/* Compact Open Orders for this Customer */}
                {openCustomerOrders.length > 0 && (
                  <div className="space-y-1.5">
                    {openCustomerOrders.map((ord) => {
                      const modeShort = paymentMethodLabel(ord.paymentMethod);
                      const canConfirmCod =
                        ord.status === 'pending' && ord.paymentMethod === 'cod';
                      const needsPaymentConfirm =
                        ord.status === 'pending' ||
                        (ord.status === 'confirmed' && ord.paymentStatus !== 'paid');
                      const isConfirmingThis = confirmingOrderId === ord.id;

                      return (
                        <div
                          key={ord.id}
                          className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0 truncate text-xs">
                              <span className="font-mono font-semibold text-[#0F172A]">
                                {ord.orderNumber}
                              </span>
                              <span className="mx-1 text-[#94A3B8]">·</span>
                              <span className="font-medium text-[#475569]">{modeShort}</span>
                            </div>
                            <span className="text-xs font-mono tabular-nums font-semibold text-[#0F172A] shrink-0">
                              {formatMoney(ord.total, store.currency)}
                            </span>
                          </div>

                          {!needsPaymentConfirm && (
                            <div className="text-[11px] font-medium text-[#16A34A]">
                              {ord.paymentStatus === 'paid' ? 'Paid · Ready to ship' : 'Confirmed'}
                            </div>
                          )}

                          {needsPaymentConfirm && !isConfirmingThis && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-[#E2E8F0]">
                              {canConfirmCod && (
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmCodOrder(ord)}
                                  disabled={confirmingCodOrderId === ord.id}
                                  className="inline-flex items-center gap-1 min-h-[36px] lg:min-h-[28px] px-2.5 py-1 rounded-md bg-[#16A34A] text-white text-[11px] font-semibold hover:bg-[#15803D] disabled:opacity-50 whitespace-nowrap"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>
                                    {confirmingCodOrderId === ord.id ? 'Confirming...' : 'Confirm COD'}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setConfirmingOrderId(ord.id);
                                  setPaymentRefInput('');
                                }}
                                className={`inline-flex items-center gap-1 min-h-[36px] lg:min-h-[28px] px-2.5 py-1 rounded-md text-[11px] font-semibold whitespace-nowrap ${
                                  canConfirmCod
                                    ? 'border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F1F5F9]'
                                    : 'bg-[#16A34A] text-white hover:bg-[#15803D]'
                                }`}
                              >
                                <BadgeCheck className="w-3 h-3" />
                                <span>Confirm Payment</span>
                              </button>
                            </div>
                          )}

                          {isConfirmingThis && (
                            <div className="pt-2 border-t border-[#E2E8F0] space-y-2 text-[11px]">
                              <input
                                type="text"
                                value={paymentRefInput}
                                onChange={(e) => setPaymentRefInput(e.target.value)}
                                placeholder="Payment ref / txn ID (optional)..."
                                className="w-full min-h-[36px] lg:min-h-[30px] px-2.5 py-1 rounded bg-white border border-[#E2E8F0] font-mono text-[11px] text-[#0F172A]"
                              />
                              <label className="flex items-center gap-1.5 text-[#334155]">
                                <input
                                  type="checkbox"
                                  checked={notifyBuyerOnConfirm}
                                  onChange={(e) => setNotifyBuyerOnConfirm(e.target.checked)}
                                  className="rounded border-[#CBD5E1]"
                                />
                                <span>Send confirmation reply to customer</span>
                              </label>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleConfirmPayment(ord)}
                                  disabled={savingPaymentConfirm}
                                  className="flex-1 min-h-[36px] lg:min-h-[30px] py-1 px-2.5 rounded-md bg-[#16A34A] text-white font-semibold hover:bg-[#15803D] disabled:opacity-50"
                                >
                                  {savingPaymentConfirm ? 'Confirming...' : 'Confirm Paid'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmingOrderId(null)}
                                  className="min-h-[36px] lg:min-h-[30px] py-1 px-2.5 rounded-md border border-[#E2E8F0] bg-white text-[#475569]"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {recentlyCreatedOrderNumber && !showOrderForm && (
                  <div className="p-3 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] space-y-2 text-xs">
                    <div className="font-semibold text-[#15803D]">
                      Order {recentlyCreatedOrderNumber} created!
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          void handleSendPaymentQr();
                          setRecentlyCreatedOrderNumber(null);
                          setMobileDetailTab('chat');
                        }}
                        disabled={ownedByOther || sendingQr}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                      >
                        <QrCode className="w-3.5 h-3.5" />
                        <span>{sendingQr ? 'Sending...' : 'Send Payment QR in Chat'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setMobileDetailTab('chat')}
                        className="lg:hidden min-h-[38px] px-3 py-1.5 rounded-lg border border-[#BBF7D0] bg-white font-medium text-[#15803D]"
                      >
                        Back to Chat
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Quick Order Form & New Order Button */}
                {showOrderForm && (
                  <form
                    onSubmit={handleCreateOrder}
                    className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
                  >
                    {products.length === 0 ? (
                      <p className="text-xs text-[#64748B]">
                        The shop owner needs to add at least one product in the Catalog tab before creating orders.
                      </p>
                    ) : (
                      <>
                        <div>
                          <label className="block text-[11px] font-medium text-[#475569] mb-1">
                            Product
                          </label>
                          <select
                            value={selectedProductId}
                            onChange={(e) => {
                              const nextId = e.target.value;
                              manualProductOverrideRef.current = nextId;
                              setSelectedProductId(nextId);
                              setSelectedVariant(
                                nextId === activeConversation.detectedProductId
                                  ? activeConversation.detectedVariant || ''
                                  : ''
                              );
                            }}
                            className="w-full min-h-[40px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                          >
                            {products.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.name} ({p.sku}) — {formatMoney(p.price, store.currency)} ({p.stock} left)
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[#475569] mb-1">
                            Color / Variant (optional)
                          </label>
                          <input
                            type="text"
                            list="quick-order-variant-options"
                            maxLength={80}
                            value={selectedVariant}
                            onChange={(e) => setSelectedVariant(e.target.value)}
                            placeholder={
                              selectedQuickOrderProduct && selectedQuickOrderProduct.variants.length > 0
                                ? selectedQuickOrderProduct.variants.join(', ')
                                : 'e.g. Black, Red / M'
                            }
                            className="w-full min-h-[40px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                          />
                          {selectedQuickOrderProduct && selectedQuickOrderProduct.variants.length > 0 && (
                            <>
                              <datalist id="quick-order-variant-options">
                                {selectedQuickOrderProduct.variants.map((v) => (
                                  <option key={v} value={v} />
                                ))}
                              </datalist>
                              <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-[#64748B]">
                                <span>Tap option:</span>
                                {selectedQuickOrderProduct.variants.map((v) => (
                                  <button
                                    key={v}
                                    type="button"
                                    onClick={() => setSelectedVariant(v)}
                                    className={`px-2 py-0.5 rounded border transition-colors ${
                                      selectedVariant.toLowerCase() === v.toLowerCase()
                                        ? 'bg-[#EFF6FF] border-[#2563EB] font-semibold text-[#1D4ED8]'
                                        : 'bg-white border-[#E2E8F0] text-[#334155] hover:text-[#0F172A]'
                                    }`}
                                  >
                                    {v}
                                  </button>
                                ))}
                              </div>
                            </>
                          )}
                        </div>

                        <div className="space-y-2">
                          <div>
                            <label className="block text-[11px] font-medium text-[#475569] mb-1">
                              Delivery Zone
                            </label>
                            <div className="grid grid-cols-3 gap-1.5">
                              {(
                                [
                                  { id: 'inside_valley', label: 'Inside' },
                                  { id: 'outside_valley', label: 'Outside' },
                                  { id: 'pickup', label: 'Pickup' },
                                ] as const
                              ).map((z) => (
                                <button
                                  key={z.id}
                                  type="button"
                                  onClick={() => applyDeliveryZone(z.id)}
                                  className={`min-h-[38px] lg:min-h-[32px] px-2 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                    orderZone === z.id
                                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-semibold'
                                      : 'bg-white border-[#E2E8F0] text-[#475569]'
                                  }`}
                                >
                                  {z.label}
                                </button>
                              ))}
                            </div>
                          </div>

                          <div>
                            <label className="block text-[11px] font-medium text-[#475569] mb-1">
                              Payment Mode
                            </label>
                            <div className="grid grid-cols-2 gap-1.5">
                              {store.codEnabled !== false && (
                                <button
                                  type="button"
                                  onClick={() => setOrderPaymentMethod('cod')}
                                  className={`min-h-[38px] lg:min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                    orderPaymentMethod === 'cod'
                                      ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-semibold'
                                      : 'bg-white border-[#E2E8F0] text-[#475569]'
                                  }`}
                                >
                                  Cash on Delivery
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setOrderPaymentMethod('qr_prepaid')}
                                className={`min-h-[38px] lg:min-h-[32px] px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                                  orderPaymentMethod === 'qr_prepaid'
                                    ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8] font-semibold'
                                    : 'bg-white border-[#E2E8F0] text-[#475569]'
                                } ${store.codEnabled === false ? 'col-span-2' : ''}`}
                              >
                                QR / Prepaid
                              </button>
                            </div>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] font-medium text-[#475569] mb-1">
                              Quantity
                            </label>
                            <div className="flex items-center border border-[#E2E8F0] rounded-lg bg-white overflow-hidden">
                              <button
                                type="button"
                                onClick={() => setOrderQty((q) => Math.max(1, q - 1))}
                                aria-label="Decrease quantity"
                                className="min-h-[40px] lg:min-h-[34px] w-10 flex items-center justify-center text-[#0F172A] hover:bg-[#F8FAFC] border-r border-[#E2E8F0]"
                              >
                                <Minus className="w-3.5 h-3.5" />
                              </button>
                              <input
                                type="number"
                                min={1}
                                max={100}
                                value={orderQty}
                                onChange={(e) => setOrderQty(Math.max(1, Number(e.target.value)))}
                                className="w-full min-h-[40px] lg:min-h-[34px] px-1 py-1 text-center bg-transparent text-xs font-mono tabular-nums text-[#0F172A]"
                              />
                              <button
                                type="button"
                                onClick={() => setOrderQty((q) => Math.min(100, q + 1))}
                                aria-label="Increase quantity"
                                className="min-h-[40px] lg:min-h-[34px] w-10 flex items-center justify-center text-[#0F172A] hover:bg-[#F8FAFC] border-l border-[#E2E8F0]"
                              >
                                <Plus className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <div>
                            <label className="block text-[11px] font-medium text-[#475569] mb-1">
                              Shipping Fee ({store.currency})
                            </label>
                            <input
                              type="number"
                              min={0}
                              step="any"
                              value={orderShippingFee}
                              onChange={(e) =>
                                setOrderShippingFee(Math.max(0, Number(e.target.value) || 0))
                              }
                              className="w-full min-h-[40px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs font-mono tabular-nums text-[#0F172A]"
                            />
                          </div>
                        </div>

                        <div className="flex items-center justify-between px-2.5 py-2 rounded-lg bg-white border border-[#E2E8F0] text-xs">
                          <span className="text-[#475569] font-medium">
                            {orderPaymentMethod === 'cod' ? 'COD Collect Total' : 'Order Total'}
                          </span>
                          <span className="font-mono tabular-nums font-semibold text-[#0F172A]">
                            {(() => {
                              const p = products.find((x) => x.id === selectedProductId);
                              if (!p) return formatMoney(0, store.currency);
                              const sub = p.price * orderQty;
                              const fee = Math.max(0, Number(orderShippingFee) || 0);
                              return formatMoney(sub + fee, store.currency);
                            })()}
                          </span>
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[#475569] mb-1">
                            Customer Phone (for Courier)
                          </label>
                          <input
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            value={orderPhone}
                            onChange={(e) => setOrderPhone(e.target.value)}
                            placeholder="e.g. 9841XXXXXX"
                            className="w-full min-h-[40px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs font-mono text-[#0F172A]"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] font-medium text-[#475569] mb-1">
                            Shipping Address
                          </label>
                          <input
                            type="text"
                            autoComplete="street-address"
                            value={orderAddress}
                            onChange={(e) => setOrderAddress(e.target.value)}
                            placeholder="Street, city, landmark..."
                            className="w-full min-h-[40px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                          />
                        </div>

                        <button
                          type="submit"
                          disabled={creatingOrder}
                          className="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] lg:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors"
                        >
                          <ShoppingBag className="w-3.5 h-3.5" />
                          <span>
                            {creatingOrder
                              ? 'Creating Order...'
                              : orderPaymentMethod === 'cod'
                                ? 'Save COD Order'
                                : 'Save Prepaid Order'}
                          </span>
                        </button>
                      </>
                    )}
                  </form>
                )}

                <div className="hidden lg:block pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setRecentlyCreatedOrderNumber(null);
                      setShowOrderForm((prev) => !prev);
                    }}
                    className={`w-full inline-flex items-center justify-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      showOrderForm
                        ? 'border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A]'
                        : 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                    }`}
                  >
                    {showOrderForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                    <span>{showOrderForm ? 'Close Order Form' : 'New Order'}</span>
                  </button>
                </div>
              </div>

              {/* Priority 2: Compact Expandable Customer Profile & Delivery Trust */}
              <div className="p-4 space-y-2.5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-semibold text-[#0F172A] truncate">
                      {activeCustomer.name}
                    </h3>
                    <div className="text-xs font-mono text-[#64748B] truncate mt-0.5">
                      {activeCustomer.handle}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="text-sm font-mono tabular-nums font-semibold text-[#0F172A]">
                      {formatMoney(activeCustomer.totalSpend, store.currency)}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {Math.max(activeCustomer.orderCount ?? 0, customerOrders.length)} orders
                    </div>
                  </div>
                </div>

                {(() => {
                  const delivered = customerOrders.filter((o) => o.status === 'shipped').length;
                  const cancelled = customerOrders.filter((o) => o.status === 'cancelled').length;
                  const rtoCount = customerOrders.filter(
                    (o) => o.status === 'cancelled' && isHighSeverityCancelReason(o.cancelReason)
                  ).length;
                  const highRisk =
                    rtoCount >= 1 || cancelled >= 2 || (cancelled > 0 && cancelled > delivered);
                  return (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#475569]">
                      <span className="font-medium text-[#0F172A]">Delivery Trust:</span>
                      <span className="font-mono tabular-nums text-[#16A34A]">
                        {delivered} delivered
                      </span>
                      <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                      <span
                        className={`font-mono tabular-nums ${
                          cancelled > 0 ? 'text-[#DC2626] font-medium' : 'text-[#64748B]'
                        }`}
                      >
                        {cancelled} cancelled
                      </span>
                      {highRisk ? (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                          <span className="font-semibold text-[#DC2626]">
                            {rtoCount >= 1
                              ? `High RTO Risk (${rtoCount} flagged — prefer QR)`
                              : 'High COD risk (prefer QR)'}
                          </span>
                        </>
                      ) : delivered >= 2 && cancelled === 0 ? (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                          <span className="font-medium text-[#16A34A]">Repeat buyer</span>
                        </>
                      ) : customerOrders.length === 0 ? (
                        <>
                          <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                          <span className="text-[#64748B]">First-time buyer</span>
                        </>
                      ) : null}
                    </div>
                  );
                })()}

                {/* At-a-glance Phone / Address + Expandable Edit Toggle */}
                <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-1 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[#0F172A] truncate">
                      {custPhone || 'No phone saved'}
                    </span>
                    <div className="flex items-center gap-2.5 shrink-0">
                      {custPhone.trim() && (
                        <a
                          href={`tel:${custPhone.replace(/[^+\d]/g, '')}`}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#16A34A] hover:underline"
                        >
                          <Phone className="w-3 h-3" />
                          <span>Call</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setCustomerProfileExpanded((prev) => !prev)}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline shrink-0"
                      >
                        <span>{customerProfileExpanded ? 'Hide Edit' : 'Edit Info'}</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 transition-transform ${
                            customerProfileExpanded ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                    </div>
                  </div>
                  {custAddress && (
                    <div className="text-[11px] text-[#64748B] truncate">{custAddress}</div>
                  )}
                  {custNotes && (
                    <div className="text-[11px] text-[#475569] line-clamp-2">
                      Note: {custNotes}
                    </div>
                  )}
                </div>

                {customerProfileExpanded && (
                  <div className="space-y-2.5 pt-1">
                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Customer Name
                      </label>
                      <input
                        type="text"
                        value={custName}
                        onChange={(e) => setCustName(e.target.value)}
                        placeholder="Customer display name..."
                        className="w-full min-h-[38px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Phone Number
                      </label>
                      <input
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        value={custPhone}
                        onChange={(e) => setCustPhone(e.target.value)}
                        placeholder="Add phone number..."
                        className="w-full min-h-[38px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-mono text-[#0F172A]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Delivery Address
                      </label>
                      <input
                        type="text"
                        autoComplete="street-address"
                        value={custAddress}
                        onChange={(e) => setCustAddress(e.target.value)}
                        placeholder="Street, city, postal code..."
                        className="w-full min-h-[38px] lg:min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A]"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-medium text-[#475569] mb-1">
                        Seller Notes
                      </label>
                      <textarea
                        rows={2}
                        value={custNotes}
                        onChange={(e) => setCustNotes(e.target.value)}
                        placeholder="Size preferences, delivery window..."
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] resize-none"
                      />
                    </div>

                    <button
                      type="button"
                      onClick={handleSaveCustomer}
                      disabled={savingCustomer}
                      className="w-full lg:w-auto inline-flex items-center justify-center gap-1.5 min-h-[40px] lg:min-h-[34px] px-3 py-1.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] hover:bg-[#E2E8F0] transition-colors"
                    >
                      <UserCheck className="w-3.5 h-3.5" />
                      <span>{savingCustomer ? 'Saving...' : 'Save Customer Profile'}</span>
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Mobile Sticky Thumb-Zone New Order Bar */}
            <div className="lg:hidden px-3.5 py-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[#E2E8F0] bg-white shrink-0">
              <button
                type="button"
                onClick={() => {
                  setRecentlyCreatedOrderNumber(null);
                  setShowOrderForm((prev) => !prev);
                }}
                className={`w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold transition-colors ${
                  showOrderForm
                    ? 'border border-[#E2E8F0] bg-[#F8FAFC] text-[#475569]'
                    : 'bg-[#0F172A] text-white hover:bg-[#1E293B]'
                }`}
              >
                {showOrderForm ? <X className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
                <span>{showOrderForm ? 'Close Order Form' : 'Create New Order'}</span>
              </button>
            </div>
          </>
        )}
      </aside>
    </div>
  );
};
