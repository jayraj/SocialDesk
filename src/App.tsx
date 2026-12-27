import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  Timestamp,
  where,
} from 'firebase/firestore';
import {
  Inbox,
  ShoppingBag,
  Users,
  Package,
  Radio,
  UserPlus,
  LogOut,
  Plus,
  Database,
  MoreHorizontal,
  ChevronDown,
  Store,
  X,
  PanelLeftClose,
  PanelLeftOpen,
  BarChart3,
  Check,
  ShieldCheck,
  AlertTriangle,
  Bell,
  BellOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { OfflineIndicator } from './components/OfflineIndicator';
import { MobileInstallPromptBanner, PWAInstallButton } from './components/PWAInstallButton';
import { AuthPage } from './components/AuthPage';
import { LandingPageV1 } from './components/LandingPageV1';
import { AdminDashboardView } from './components/AdminDashboardView';
import { InboxDemoActions, InboxView } from './components/InboxView';
import { OrdersDemoHandlers, OrdersView } from './components/OrdersView';
import { CustomersView } from './components/CustomersView';
import { CatalogView } from './components/CatalogView';
import { ChannelsSectionId, ChannelsView } from './components/ChannelsView';
import { BillingSetupTab } from './components/settings/BillingSetupTab';
import { ChannelSimulatorModal } from './components/ChannelSimulatorModal';
import { TeamView } from './components/TeamView';
import { SetupGuideView } from './components/SetupGuideView';
import { SuperAdminView } from './components/SuperAdminView';
import { PayCheckoutPage } from './components/PayCheckoutPage';
import { ProductCheckoutPage } from './components/ProductCheckoutPage';
import { ShopStorefrontPage } from './components/ShopStorefrontPage';
import { LegalPage } from './components/LegalPages';
import { usePushAlerts } from './hooks/usePushAlerts';
import {
  createDemoWorkspaceState,
  DEMO_OWNER_EMAIL,
  DEMO_OWNER_NAME,
  DEMO_OWNER_UID,
  DEMO_STORE_ID,
  DemoWorkspaceState,
} from './data/demoWorkspace';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
  signOutSeller,
} from './firebase';
import {
  buildPublicCatalogSignature,
  checkIsSuperAdmin,
  clearConversationPendingComment,
  confirmWebCheckoutSubmission,
  ensurePublicStorefrontSynced,
  ensureStoreProfile,
  ingestMetaWebhookEvent,
  loadStoreSealedEsewaConnection,
  loadStoreSealedKhaltiConnection,
  loadStoreSealedMetaConnection,
  loadStoreSealedWhatsAppConnection,
  resolveUserWorkspaces,
  saveStoreSealedEsewaConnection,
  seedSampleStorefront,
  sendSellerReply,
  syncPublicCatalog,
} from './services/storeService';
import {
  formatPlanStatusLabel,
  getCurrentUsageMonthKey,
  getPlanDefinition,
  getSubscriptionHealth,
  getTrialDaysRemaining,
  savePendingLaunchPlan,
  SUPER_ADMIN_EMAIL,
} from './config/plans';
import { subscribeStoreUsageForMonth } from './services/platformBillingService';
import {
  CheckoutSubmission,
  Conversation,
  ConversationIntent,
  ConversationStatus,
  Customer,
  DeliveryZone,
  MediaAsset,
  Order,
  OrderPaymentMethod,
  OrderStatus,
  PlatformUsageMonth,
  Product,
  SalespersonOption,
  SettlementStatus,
  SocialChannel,
  StoreMember,
  StoreProfile,
  TeamInvite,
  WorkspaceAccess,
  WorkspaceTab,
} from './types/socialdesk';
import {
  CommentReplyMode,
  CommentTopic,
  CommentTriggerConfig,
  DEFAULT_DELIVERY_KEYWORDS,
  DEFAULT_DELIVERY_TEMPLATE,
  DEFAULT_GENERAL_KEYWORDS,
  DEFAULT_GENERAL_TEMPLATE,
  DEFAULT_LOCATION_KEYWORDS,
  DEFAULT_LOCATION_TEMPLATE,
  DEFAULT_PRICE_KEYWORDS,
  DEFAULT_PRICE_TEMPLATE,
  matchCommentAutoReply,
  resolveProductAndVariantFromComment,
} from './utils/commentAutoReply';

function topicToIntent(topic: CommentTopic): ConversationIntent {
  if (topic === 'delivery' || topic === 'location') return 'shipping';
  if (topic === 'price') return 'price_inquiry';
  return 'price_inquiry';
}

function topicAgentLabel(topics: CommentTopic[]): string {
  if (topics.length === 0 || (topics.length === 1 && topics[0] === 'general')) {
    return 'Comment Trigger';
  }
  const labels = topics.map((t) =>
    t === 'price' ? 'Price' : t === 'delivery' ? 'Delivery' : t === 'location' ? 'Location' : 'Comment'
  );
  return `Auto-Reply · ${labels.join(' & ')}`.slice(0, 80);
}

function isCommentRecentEnough(receivedAt?: string): boolean {
  if (!receivedAt) return true;
  const ms = Date.parse(receivedAt);
  if (Number.isNaN(ms)) return true;
  return Date.now() - ms <= 24 * 60 * 60 * 1000;
}

function buildTriggerConfigFromStore(store: StoreProfile | null): CommentTriggerConfig {
  return {
    enabled: store?.commentTriggerEnabled !== false,
    replyMode: store?.commentReplyMode ?? 'private_dm',
    storeId: store?.ownerId ?? '',
    appOrigin: typeof window !== 'undefined' ? window.location.origin : '',
    storeName: store?.storeName ?? 'Our Shop',
    currency: store?.currency ?? 'USD',
    shippingFee: Number(store?.shippingFee) || 0,
    shippingPolicy: store?.shippingPolicy ?? '',
    shopLocation: store?.shopLocation ?? '',
    shopMapUrl: store?.shopMapUrl ?? '',
    keywords: store?.commentKeywords ?? DEFAULT_GENERAL_KEYWORDS,
    template: store?.commentAutoReplyTemplate ?? DEFAULT_GENERAL_TEMPLATE,
    priceKeywords: store?.commentPriceKeywords ?? DEFAULT_PRICE_KEYWORDS,
    priceTemplate: store?.commentPriceTemplate ?? DEFAULT_PRICE_TEMPLATE,
    deliveryKeywords: store?.commentDeliveryKeywords ?? DEFAULT_DELIVERY_KEYWORDS,
    deliveryTemplate: store?.commentDeliveryTemplate ?? DEFAULT_DELIVERY_TEMPLATE,
    locationKeywords: store?.commentLocationKeywords ?? DEFAULT_LOCATION_KEYWORDS,
    locationTemplate: store?.commentLocationTemplate ?? DEFAULT_LOCATION_TEMPLATE,
  };
}

function WorkspaceApp() {
  const [authReady, setAuthReady] = useState(false);
  const [workspacesReady, setWorkspacesReady] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceAccess[]>([]);
  const [liveActiveStoreId, setLiveActiveStoreId] = useState<string | null>(null);
  const [liveStore, setLiveStore] = useState<StoreProfile | null>(null);
  const [isSuperAdmin, setIsSuperAdmin] = useState(false);
  const [demoState, setDemoState] = useState<DemoWorkspaceState | null>(null);
  const [demoSimulatorOpen, setDemoSimulatorOpen] = useState(false);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('inbox');
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [mobileInboxThreadOpen, setMobileInboxThreadOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [moreSheetOpen, setMoreSheetOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem('socialdesk_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('socialdesk_sidebar_collapsed', String(next));
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);
  const [requestedChannelsSection, setRequestedChannelsSection] = useState<{
    id: ChannelsSectionId;
    key: number;
  } | null>(null);
  const [ordersRepFilter, setOrdersRepFilter] = useState<{
    uid: string;
    key: number;
  } | null>(null);
  const [ordersStatusFilter, setOrdersStatusFilter] = useState<{
    status: 'all' | 'cod_pending' | OrderStatus;
    key: number;
  } | null>(null);

  const [liveProducts, setLiveProducts] = useState<Product[]>([]);
  const [productsLoaded, setProductsLoaded] = useState(false);
  const [liveCustomers, setLiveCustomers] = useState<Customer[]>([]);
  const [liveConversations, setLiveConversations] = useState<Conversation[]>([]);
  const [liveOrders, setLiveOrders] = useState<Order[]>([]);
  const [liveCheckoutSubmissions, setLiveCheckoutSubmissions] = useState<CheckoutSubmission[]>([]);
  const [liveMediaAssets, setLiveMediaAssets] = useState<MediaAsset[]>([]);
  const [liveMembers, setLiveMembers] = useState<StoreMember[]>([]);
  const [liveInvites, setLiveInvites] = useState<TeamInvite[]>([]);
  const [storeUsage, setStoreUsage] = useState<PlatformUsageMonth | null>(null);

  const isDemo = Boolean(!user && demoState);
  const activeStoreId = isDemo ? DEMO_STORE_ID : liveActiveStoreId;
  const store = isDemo && demoState ? demoState.store : liveStore;
  const products = isDemo && demoState ? demoState.products : liveProducts;
  const customers = isDemo && demoState ? demoState.customers : liveCustomers;
  const conversations = isDemo && demoState ? demoState.conversations : liveConversations;
  const orders = isDemo && demoState ? demoState.orders : liveOrders;
  const checkoutSubmissions =
    isDemo && demoState ? demoState.checkoutSubmissions : liveCheckoutSubmissions;
  const mediaAssets = isDemo && demoState ? demoState.mediaAssets : liveMediaAssets;
  const members = isDemo && demoState ? demoState.members : liveMembers;
  const invites = isDemo && demoState ? demoState.invites : liveInvites;

  const [seeding, setSeeding] = useState(false);
  const [syncingComments, setSyncingComments] = useState(false);
  const [commentSyncNotice, setCommentSyncNotice] = useState<{
    type: 'warning' | 'error' | 'info';
    message: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [routePath, setRoutePath] = useState<string>(() =>
    typeof window !== 'undefined' ? window.location.pathname : '/'
  );
  const roundRobinCursorRef = useRef(0);

  const navigatePath = useCallback((nextPath: string) => {
    if (typeof window !== 'undefined') {
      if (window.location.pathname !== nextPath) {
        window.history.pushState({}, '', nextPath);
      }
      window.scrollTo({ top: 0, behavior: 'auto' });
    }
    setRoutePath(nextPath);
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoutePath(window.location.pathname);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3400);
  }, []);

  const handleNotificationNavigate = useCallback(
    (target: { tab?: WorkspaceTab; conversationId?: string }) => {
      if (target.conversationId) {
        setActiveTab('inbox');
        setSelectedConversationId(target.conversationId);
        setMobileInboxThreadOpen(true);
        return;
      }
      if (target.tab) {
        setActiveTab(target.tab);
        setMobileInboxThreadOpen(false);
      }
    },
    []
  );

  const pushAlerts = usePushAlerts({
    user,
    activeStoreId,
    isDemo,
    isSuperAdmin,
    conversations,
    checkoutSubmissions,
    onNavigateTarget: handleNotificationNavigate,
    onShowToast: showToast,
  });

  // Auth listener & multi-shop workspace discovery
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setWorkspaceError(null);
      if (nextUser) {
        if (
          typeof window !== 'undefined' &&
          (window.location.pathname === '/login' || window.location.pathname === '/register')
        ) {
          window.history.replaceState({}, '', '/');
          setRoutePath('/');
        }
        setDemoState(null);
        setDemoSimulatorOpen(false);
        setWorkspacesReady(false);
        try {
          const superAdminFlag = await checkIsSuperAdmin(nextUser);
          setIsSuperAdmin(superAdminFlag);

          if (superAdminFlag) {
            setWorkspaces([]);
            setLiveActiveStoreId(null);
            setLiveStore(null);
            setLiveProducts([]);
            setProductsLoaded(false);
            setLiveCustomers([]);
            setLiveConversations([]);
            setLiveOrders([]);
            setLiveCheckoutSubmissions([]);
            setLiveMediaAssets([]);
            setLiveMembers([]);
            setLiveInvites([]);
            setActiveTab('superadmin');
            setWorkspacesReady(true);
            return;
          }

          const { workspaces: resolved, acceptedShopNames } =
            await resolveUserWorkspaces(nextUser);
          setWorkspaces(resolved);

          const savedKey = `socialdesk_store_${nextUser.uid}`;
          const savedId = window.localStorage.getItem(savedKey);
          const preferred =
            resolved.find((w) => w.storeId === savedId) ??
            resolved.find((w) => w.role === 'sales_rep') ??
            resolved[0];

          setLiveActiveStoreId(preferred ? preferred.storeId : nextUser.uid);
          setWorkspacesReady(true);

          if (acceptedShopNames.length > 0) {
            showToast(`Joined ${acceptedShopNames[0]} sales workspace.`);
          }
        } catch (err) {
          console.error('Failed to initialize workspace:', err);
          const raw = err instanceof Error ? err.message : '';
          let friendly = raw || 'Could not load your store workspace. Please try signing in again.';
          try {
            const parsed = JSON.parse(raw) as {
              error?: string;
              authInfo?: { emailVerified?: boolean | null; email?: string | null };
            };
            if (parsed?.authInfo?.emailVerified === false) {
              friendly = `Please verify your email address (${parsed.authInfo.email || 'check your inbox'}) or sign in with Google to activate your store workspace.`;
            } else if (parsed?.error) {
              friendly = parsed.error;
            }
          } catch {
            // Keep raw message if not JSON
          }
          setWorkspaceError(friendly);
          setWorkspacesReady(true);
        }
      } else {
        setIsSuperAdmin(false);
        setActiveTab('inbox');
        setWorkspaces([]);
        setLiveActiveStoreId(null);
        setLiveStore(null);
        setLiveProducts([]);
        setProductsLoaded(false);
        setLiveCustomers([]);
        setLiveConversations([]);
        setLiveOrders([]);
        setLiveCheckoutSubmissions([]);
        setLiveMediaAssets([]);
        setLiveMembers([]);
        setLiveInvites([]);
        setWorkspacesReady(true);
      }
    });
    return unsubscribe;
  }, [showToast]);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.storeId === activeStoreId) ?? null,
    [workspaces, activeStoreId]
  );

  const isOwner = isDemo
    ? true
    : Boolean(user && activeStoreId && (activeStoreId === user.uid || activeWorkspace?.role === 'owner'));

  // Guard owner-only and superadmin-only tabs
  useEffect(() => {
    if (isSuperAdmin) {
      if (activeTab !== 'superadmin') {
        setActiveTab('superadmin');
      }
      return;
    }
    if (
      (!isOwner &&
        (activeTab === 'dashboard' ||
          activeTab === 'team' ||
          activeTab === 'channels' ||
          activeTab === 'guide')) ||
      (!isSuperAdmin && activeTab === 'superadmin')
    ) {
      setActiveTab('inbox');
    }
  }, [isOwner, isSuperAdmin, activeTab]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setAccountMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [accountMenuOpen]);

  // Real-time store-scoped Firestore listeners (shared across owner & invited salespeople)
  useEffect(() => {
    if (!authReady || !user || !activeStoreId) return;

    const storePath = `stores/${activeStoreId}`;
    const unsubStore = onSnapshot(
      doc(db, 'stores', activeStoreId),
      (snap) => {
        if (snap.exists()) {
          setLiveStore({ id: snap.id, ...(snap.data() as Omit<StoreProfile, 'id'>) });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, storePath)
    );

    const membersPath = `stores/${activeStoreId}/members`;
    const unsubMembers = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'members'),
        where('ownerId', '==', activeStoreId),
        limit(50)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<StoreMember, 'id'>) }))
          .sort((a, b) => a.displayName.localeCompare(b.displayName));
        setLiveMembers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, membersPath)
    );

    const prodPath = `stores/${activeStoreId}/products`;
    const unsubProducts = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'products'),
        where('ownerId', '==', activeStoreId),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) }))
          .sort((a, b) => a.name.localeCompare(b.name));
        setLiveProducts(list);
        setProductsLoaded(true);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, prodPath)
    );

    const custPath = `stores/${activeStoreId}/customers`;
    const unsubCustomers = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'customers'),
        where('ownerId', '==', activeStoreId),
        limit(250)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) }))
          .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
        setLiveCustomers(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, custPath)
    );

    const convPath = `stores/${activeStoreId}/conversations`;
    const unsubConversations = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'conversations'),
        where('ownerId', '==', activeStoreId),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<Conversation, 'id'>),
          }))
          .sort((a, b) => (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0));
        setLiveConversations(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, convPath)
    );

    const orderPath = `stores/${activeStoreId}/orders`;
    const unsubOrders = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'orders'),
        where('ownerId', '==', activeStoreId),
        limit(250)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setLiveOrders(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, orderPath)
    );

    const subPath = `stores/${activeStoreId}/checkoutSubmissions`;
    const unsubCheckouts = onSnapshot(
      query(
        collection(db, 'stores', activeStoreId, 'checkoutSubmissions'),
        where('ownerId', '==', activeStoreId),
        limit(100)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<CheckoutSubmission, 'id'>) }))
          .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
        setLiveCheckoutSubmissions(list);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, subPath)
    );

    return () => {
      unsubStore();
      unsubMembers();
      unsubProducts();
      unsubCustomers();
      unsubConversations();
      unsubOrders();
      unsubCheckouts();
    };
  }, [authReady, user, activeStoreId, isOwner]);

  // Low-churn collections use one-time getDocs fetches instead of always-on listeners
  const refreshMediaAssets = useCallback(async () => {
    if (!authReady || !user || !activeStoreId) return;
    const mediaPath = `stores/${activeStoreId}/media`;
    try {
      const snap = await getDocs(
        query(
          collection(db, 'stores', activeStoreId, 'media'),
          where('ownerId', '==', activeStoreId),
          limit(60)
        )
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<MediaAsset, 'id'>) }))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      setLiveMediaAssets(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, mediaPath);
    }
  }, [authReady, user, activeStoreId]);

  const refreshInvites = useCallback(async () => {
    if (!authReady || !user || !activeStoreId || !isOwner) {
      setLiveInvites([]);
      return;
    }
    try {
      const snap = await getDocs(
        query(
          collection(db, 'invites'),
          where('storeId', '==', activeStoreId),
          limit(50)
        )
      );
      const list = snap.docs
        .map((d) => ({ id: d.id, ...(d.data() as Omit<TeamInvite, 'id'>) }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName));
      setLiveInvites(list);
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'invites');
    }
  }, [authReady, user, activeStoreId, isOwner]);

  useEffect(() => {
    void refreshMediaAssets();
    void refreshInvites();
  }, [refreshMediaAssets, refreshInvites]);

  useEffect(() => {
    if (!authReady || !user || !activeStoreId || isDemo) {
      setStoreUsage(null);
      return;
    }
    const monthKey = getCurrentUsageMonthKey();
    const unsub = subscribeStoreUsageForMonth(activeStoreId, monthKey, (usage) => {
      setStoreUsage(usage);
    });
    return () => unsub();
  }, [authReady, user, activeStoreId, isDemo]);

  const openBillingTab = useCallback(() => {
    setAccountMenuOpen(false);
    setMoreSheetOpen(false);
    setMobileInboxThreadOpen(false);
    setActiveTab('billing');
  }, []);

  // Keep public storefront doc synchronized for hosted single-product checkout links
  useEffect(() => {
    if (!authReady || !user || !isOwner || !store || store.id !== activeStoreId) return;
    void ensurePublicStorefrontSynced(store);
  }, [
    authReady,
    user,
    isOwner,
    activeStoreId,
    store?.id,
    store?.storeName,
    store?.currency,
    store?.shippingFee,
    store?.outsideValleyShippingFee,
    store?.freeShippingThreshold,
    store?.codEnabled,
    store?.shippingPolicy,
    store?.shopLocation,
    store?.shopMapUrl,
    store?.paymentLabel,
    store?.paymentQrPayload,
    store?.paymentLinkUrl,
    store?.paymentInstructions,
    store?.esewaEnabled,
    store?.esewaEnv,
    store?.esewaProductCode,
    store?.khaltiEnabled,
    store?.khaltiEnv,
    store?.khaltiPublicKey,
  ]);

  // Keep single-doc public catalog projection synchronized for /shop/:storeId (1 read per shopper!)
  const lastCatalogSigRef = useRef<string>('');
  useEffect(() => {
    if (!authReady || !user || !isOwner || !store || store.id !== activeStoreId || !productsLoaded) return;
    const sig = buildPublicCatalogSignature(store.storeName, store.currency, products);
    if (sig === lastCatalogSigRef.current) return;
    const timer = window.setTimeout(() => {
      if (lastCatalogSigRef.current === sig) return;
      lastCatalogSigRef.current = sig;
      void syncPublicCatalog(store.id, products, store.storeName, store.currency);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [authReady, user, isOwner, activeStoreId, productsLoaded, store?.id, store?.storeName, store?.currency, products]);

  // Silently re-hydrate WhatsApp Cloud API server credentials from sealed Firestore doc on restart
  const hydratedWaStoreRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !store?.waPhoneNumberId) return;
    if (hydratedWaStoreRef.current === `${activeStoreId}:${store.waPhoneNumberId}`) return;
    hydratedWaStoreRef.current = `${activeStoreId}:${store.waPhoneNumberId}`;

    let cancelled = false;
    const hydrateWa = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        const statusRes = await fetch(
          `/api/whatsapp/status?storeId=${encodeURIComponent(activeStoreId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!statusRes.ok || cancelled) return;
        const statusData = (await statusRes.json()) as { connected?: boolean };
        if (statusData.connected || cancelled) return;

        const saved = await loadStoreSealedWhatsAppConnection(activeStoreId);
        if (!saved?.sealedToken || cancelled) return;
        await fetch('/api/whatsapp/hydrate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ storeId: activeStoreId, sealedToken: saved.sealedToken }),
        });
      } catch {
        // Ignore transient hydration failures
      }
    };
    void hydrateWa();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, activeStoreId, store?.waPhoneNumberId]);

  const currentUserUid = isDemo ? DEMO_OWNER_UID : user?.uid ?? '';
  const currentUserEmail = isDemo ? DEMO_OWNER_EMAIL : user?.email ?? '';

  const currentUserName = useMemo(() => {
    if (isDemo) return DEMO_OWNER_NAME;
    if (!user) return 'Sales Rep';
    const memberMatch = members.find((m) => m.memberUid === user.uid);
    if (memberMatch?.displayName) return memberMatch.displayName;
    if (user.displayName?.trim()) return user.displayName.trim();
    return (user.email ?? 'Sales Rep').split('@')[0];
  }, [isDemo, user, members]);

  const userInitials = useMemo(() => {
    const raw = currentUserName || user?.displayName || user?.email || 'U';
    const parts = raw.trim().split(/\s+/);
    if (parts.length >= 2 && parts[0] && parts[1]) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return raw.slice(0, 2).toUpperCase();
  }, [currentUserName, user]);

  // Silently re-hydrate eSewa merchant credentials from sealed Firestore doc on server restart
  const hydratedEsewaStoreRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !store?.esewaEnabled) return;
    const key = `${activeStoreId}:${store.esewaEnv ?? 'sandbox'}:${store.esewaProductCode ?? ''}`;
    if (hydratedEsewaStoreRef.current === key) return;
    hydratedEsewaStoreRef.current = key;

    let cancelled = false;
    const hydrateEsewa = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        const statusRes = await fetch(
          `/api/esewa/status?storeId=${encodeURIComponent(activeStoreId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!statusRes.ok || cancelled) return;
        const statusData = (await statusRes.json()) as { configured?: boolean };
        if (statusData.configured || cancelled) return;

        const saved = await loadStoreSealedEsewaConnection(activeStoreId);
        if (!saved?.sealedToken || cancelled) return;
        const hydrateRes = await fetch('/api/esewa/hydrate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            storeId: activeStoreId,
            sealedToken: saved.sealedToken,
            productCode: saved.productCode || store.esewaProductCode || '',
            env: store.esewaEnv ?? 'sandbox',
          }),
        });
        if (hydrateRes.ok && !cancelled) {
          const hydrateData = (await hydrateRes.json().catch(() => null)) as {
            ok?: boolean;
            sealedConnection?: string;
            productCode?: string;
          } | null;
          if (hydrateData?.ok && hydrateData.sealedConnection) {
            void saveStoreSealedEsewaConnection(
              activeStoreId,
              hydrateData.productCode || saved.productCode || 'EPAYTEST',
              hydrateData.sealedConnection
            );
          }
        }
      } catch {
        // Ignore transient hydration failures
      }
    };
    void hydrateEsewa();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, activeStoreId, store?.esewaEnabled, store?.esewaEnv, store?.esewaProductCode]);

  // Auto-confirm incoming eSewa checkouts once server verifies COMPLETE status with eSewa
  const processedEsewaSubmissionsRef = useRef<Set<string>>(new Set());
  const inFlightEsewaRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    processedEsewaSubmissionsRef.current.clear();
    inFlightEsewaRef.current.clear();
  }, [activeStoreId]);

  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !store?.esewaEnabled) return;
    const pendingEsewa = checkoutSubmissions.filter(
      (sub) =>
        sub.status === 'pending_review' &&
        sub.paymentMethod === 'esewa' &&
        Boolean(sub.gatewayTransactionUuid) &&
        !processedEsewaSubmissionsRef.current.has(sub.id) &&
        !inFlightEsewaRef.current.has(sub.id)
    );
    if (pendingEsewa.length === 0) return;

    let cancelled = false;
    const runAutoConfirm = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        for (const sub of pendingEsewa) {
          if (cancelled) break;
          if (
            processedEsewaSubmissionsRef.current.has(sub.id) ||
            inFlightEsewaRef.current.has(sub.id)
          ) {
            continue;
          }
          inFlightEsewaRef.current.add(sub.id);
          try {
            const callCheck = () =>
              fetch('/api/esewa/check-status', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  storeId: activeStoreId,
                  transactionUuid: sub.gatewayTransactionUuid,
                  total: sub.total,
                  productCode: store.esewaProductCode,
                }),
              });

            let res = await callCheck();
            if (res.status === 400 && !cancelled) {
              const saved = await loadStoreSealedEsewaConnection(activeStoreId);
              if (saved?.sealedToken && !cancelled) {
                const hydrateRes = await fetch('/api/esewa/hydrate', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({
                    storeId: activeStoreId,
                    sealedToken: saved.sealedToken,
                    productCode: saved.productCode || store.esewaProductCode || '',
                    env: store.esewaEnv ?? 'sandbox',
                  }),
                });
                const hydrateData = (await hydrateRes.json().catch(() => null)) as {
                  ok?: boolean;
                } | null;
                if (hydrateRes.ok && hydrateData?.ok && !cancelled) {
                  res = await callCheck();
                }
              }
            }

            if (cancelled) break;
            const data = (await res.json()) as {
              verified?: boolean;
              refId?: string;
            };
            processedEsewaSubmissionsRef.current.add(sub.id);

            if (res.ok && data.verified) {
              const { orderNumber } = await confirmWebCheckoutSubmission(activeStoreId, {
                submission: sub,
                actorUid: user.uid,
                actorName: currentUserName,
                paymentReferenceOverride: data.refId
                  ? `eSewa ${data.refId}`
                  : sub.paymentReference,
              });
              if (!cancelled) {
                showToast(`eSewa payment verified — Order ${orderNumber} auto-confirmed!`);
              }
            }
          } catch {
            processedEsewaSubmissionsRef.current.add(sub.id);
          } finally {
            inFlightEsewaRef.current.delete(sub.id);
          }
        }
      } catch {
        // Ignore token errors
      }
    };

    void runAutoConfirm();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    user,
    activeStoreId,
    store?.esewaEnabled,
    store?.esewaProductCode,
    checkoutSubmissions,
    currentUserName,
    showToast,
  ]);

  // Silently re-hydrate Khalti merchant credentials from sealed Firestore doc on server restart
  const hydratedKhaltiStoreRef = useRef<string | null>(null);
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !store?.khaltiEnabled) return;
    const key = `${activeStoreId}:${store.khaltiEnv ?? 'sandbox'}:${store.khaltiPublicKey ?? ''}`;
    if (hydratedKhaltiStoreRef.current === key) return;
    hydratedKhaltiStoreRef.current = key;

    let cancelled = false;
    const hydrateKhalti = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        const statusRes = await fetch(
          `/api/khalti/status?storeId=${encodeURIComponent(activeStoreId)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!statusRes.ok || cancelled) return;
        const statusData = (await statusRes.json()) as { configured?: boolean };
        if (statusData.configured || cancelled) return;

        const saved = await loadStoreSealedKhaltiConnection(activeStoreId);
        if (!saved?.sealedToken || cancelled) return;
        await fetch('/api/khalti/hydrate', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ storeId: activeStoreId, sealedToken: saved.sealedToken }),
        });
      } catch {
        // Ignore transient hydration failures
      }
    };
    void hydrateKhalti();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, activeStoreId, store?.khaltiEnabled, store?.khaltiEnv, store?.khaltiPublicKey]);

  // Auto-confirm incoming Khalti checkouts once server verifies Completed status via lookup
  const processedKhaltiSubmissionsRef = useRef<Set<string>>(new Set());
  const inFlightKhaltiRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    processedKhaltiSubmissionsRef.current.clear();
    inFlightKhaltiRef.current.clear();
  }, [activeStoreId]);

  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !store?.khaltiEnabled) return;
    const pendingKhalti = checkoutSubmissions.filter(
      (sub) =>
        sub.status === 'pending_review' &&
        sub.paymentMethod === 'khalti' &&
        Boolean(sub.gatewayTransactionUuid) &&
        !processedKhaltiSubmissionsRef.current.has(sub.id) &&
        !inFlightKhaltiRef.current.has(sub.id)
    );
    if (pendingKhalti.length === 0) return;

    let cancelled = false;
    const runAutoConfirmKhalti = async () => {
      try {
        const token = await user.getIdToken();
        if (cancelled) return;
        for (const sub of pendingKhalti) {
          if (cancelled) break;
          if (
            processedKhaltiSubmissionsRef.current.has(sub.id) ||
            inFlightKhaltiRef.current.has(sub.id)
          ) {
            continue;
          }
          inFlightKhaltiRef.current.add(sub.id);
          try {
            const callCheck = () =>
              fetch('/api/khalti/check-status', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  storeId: activeStoreId,
                  pidx: sub.gatewayTransactionUuid,
                  total: sub.total,
                }),
              });

            let res = await callCheck();
            if (res.status === 400 && !cancelled) {
              const saved = await loadStoreSealedKhaltiConnection(activeStoreId);
              if (saved?.sealedToken && !cancelled) {
                const hydrateRes = await fetch('/api/khalti/hydrate', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                  },
                  body: JSON.stringify({
                    storeId: activeStoreId,
                    sealedToken: saved.sealedToken,
                  }),
                });
                const hydrateData = (await hydrateRes.json().catch(() => null)) as {
                  ok?: boolean;
                } | null;
                if (hydrateRes.ok && hydrateData?.ok && !cancelled) {
                  res = await callCheck();
                }
              }
            }

            if (cancelled) break;
            const data = (await res.json()) as {
              verified?: boolean;
              transactionId?: string;
            };
            processedKhaltiSubmissionsRef.current.add(sub.id);

            if (res.ok && data.verified) {
              const { orderNumber } = await confirmWebCheckoutSubmission(activeStoreId, {
                submission: sub,
                actorUid: user.uid,
                actorName: currentUserName,
                paymentReferenceOverride: data.transactionId
                  ? `Khalti ${data.transactionId}`
                  : sub.paymentReference,
              });
              if (!cancelled) {
                showToast(`Khalti payment verified — Order ${orderNumber} auto-confirmed!`);
              }
            }
          } catch {
            processedKhaltiSubmissionsRef.current.add(sub.id);
          } finally {
            inFlightKhaltiRef.current.delete(sub.id);
          }
        }
      } catch {
        // Ignore token errors
      }
    };

    void runAutoConfirmKhalti();
    return () => {
      cancelled = true;
    };
  }, [
    authReady,
    user,
    activeStoreId,
    store?.khaltiEnabled,
    checkoutSubmissions,
    currentUserName,
    showToast,
  ]);

  const teamRoster = useMemo<SalespersonOption[]>(() => {
    if (isDemo && demoState) return demoState.teamRoster;
    if (!store) return [];
    const ownerLabel =
      user && store.ownerId === user.uid
        ? currentUserName
        : store.storeName
          ? `${store.storeName} Owner`
          : 'Shop Owner';
    const ownerEmail =
      user && store.ownerId === user.uid ? user.email ?? '' : 'Shop owner';

    const roster: SalespersonOption[] = [
      {
        uid: store.ownerId,
        displayName: ownerLabel,
        email: ownerEmail,
        role: 'owner',
      },
    ];

    for (const m of members) {
      if (m.memberUid !== store.ownerId) {
        roster.push({
          uid: m.memberUid,
          displayName: m.displayName,
          email: m.email,
          role: 'sales_rep',
        });
      }
    }
    return roster;
  }, [isDemo, demoState, store, user, currentUserName, members]);

  const getAutoAssignee = useCallback((): { uid: string; name: string } | undefined => {
    if (!store || store.assignmentMode !== 'round_robin' || teamRoster.length === 0) {
      return undefined;
    }
    const idx = roundRobinCursorRef.current % teamRoster.length;
    roundRobinCursorRef.current += 1;
    const chosen = teamRoster[idx];
    return chosen ? { uid: chosen.uid, name: chosen.displayName } : undefined;
  }, [store, teamRoster]);

  const autoRepliedCommentsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!activeStoreId || typeof window === 'undefined') return;
    try {
      const raw = window.localStorage.getItem(`socialdesk_replied_comments_${activeStoreId}`);
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      autoRepliedCommentsRef.current = new Set(
        Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : []
      );
    } catch {
      autoRepliedCommentsRef.current = new Set();
    }
  }, [activeStoreId]);

  const markCommentAutoReplied = useCallback(
    (commentId: string) => {
      if (!commentId || !activeStoreId) return;
      autoRepliedCommentsRef.current.add(commentId);
      if (typeof window !== 'undefined') {
        try {
          const tail = Array.from(autoRepliedCommentsRef.current).slice(-400);
          window.localStorage.setItem(
            `socialdesk_replied_comments_${activeStoreId}`,
            JSON.stringify(tail)
          );
        } catch {
          // ignore storage errors
        }
      }
    },
    [activeStoreId]
  );

  const storeRef = useRef(store);
  const productsRef = useRef(products);
  const getAutoAssigneeRef = useRef(getAutoAssignee);
  const showToastRef = useRef(showToast);
  const syncingCommentsInFlightRef = useRef(false);
  storeRef.current = store;
  productsRef.current = products;
  getAutoAssigneeRef.current = getAutoAssignee;
  showToastRef.current = showToast;

  // Sync Comment-to-DM, Topic Auto-Reply config, and catalog Post-to-SKU map to server for webhook auto-replies
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !isOwner || !store) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      const syncConfig = async () => {
        try {
          const token = await user.getIdToken();
          if (cancelled) return;
          const cfg = buildTriggerConfigFromStore(store);
          await fetch('/api/channels/trigger-config', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              ...cfg,
              storeId: activeStoreId,
              appOrigin: typeof window !== 'undefined' ? window.location.origin : '',
              products: products.map((p) => ({
                id: p.id,
                sku: p.sku,
                name: p.name,
                price: p.price,
                stock: p.stock,
                variants: p.variants,
                colors: p.colors ?? [],
                linkedPostIds: p.linkedPostIds ?? [],
                active: p.active,
              })),
            }),
          });
        } catch {
          // ignore transient errors
        }
      };
      void syncConfig();
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    authReady,
    user,
    activeStoreId,
    isOwner,
    store,
    products,
    store?.storeName,
    store?.currency,
    store?.shippingFee,
    store?.shippingPolicy,
    store?.shopLocation,
    store?.shopMapUrl,
    store?.commentTriggerEnabled,
    store?.commentReplyMode,
    store?.commentKeywords,
    store?.commentAutoReplyTemplate,
    store?.commentPriceKeywords,
    store?.commentPriceTemplate,
    store?.commentDeliveryKeywords,
    store?.commentDeliveryTemplate,
    store?.commentLocationKeywords,
    store?.commentLocationTemplate,
  ]);

  const maybeProcessCommentAutoReply = useCallback(
    async (params: {
      token: string;
      ev: {
        id: string;
        channel: 'facebook' | 'instagram' | 'whatsapp';
        sourceType?: 'dm' | 'comment';
        sourcePageId?: string;
        sourcePageName?: string;
        sourceIgUsername?: string;
        commentId?: string;
        postId?: string;
        postCaption?: string;
        detectedProductId?: string;
        detectedSku?: string;
        detectedVariant?: string;
        senderId: string;
        senderName: string;
        text: string;
        receivedAt?: string;
        autoReplied?: boolean;
        autoReplyText?: string;
        autoReplyMode?: CommentReplyMode;
        autoReplyTopic?: CommentTopic;
        autoReplyError?: string;
      };
      convId: string;
      isNewMessage: boolean;
      allowFallbackAutoReply: boolean;
    }): Promise<string | null> => {
      if (!activeStoreId || !user || params.ev.sourceType !== 'comment') return null;
      const { ev, convId, isNewMessage, token } = params;

      if (ev.autoReplied && ev.autoReplyText) {
        const lowerErr = (ev.autoReplyError ?? '').toLowerCase();
        const dmSkipped =
          ev.autoReplyMode === 'public_comment' || lowerErr.includes('private dm skipped');
        if (isNewMessage) {
          await sendSellerReply(
            activeStoreId,
            convId,
            dmSkipped
              ? `[Public Comment Auto-Reply] ${ev.autoReplyText}`
              : ev.autoReplyText,
            false,
            'needs_reply',
            {
              uid: user.uid,
              name: topicAgentLabel(ev.autoReplyTopic ? [ev.autoReplyTopic] : ['general']),
              keepUnread: true,
            }
          );
        }
        if (!dmSkipped) {
          await clearConversationPendingComment(activeStoreId, convId);
        }
        if (ev.commentId && !dmSkipped) markCommentAutoReplied(ev.commentId);
        if (ev.autoReplyError) {
          return `Comment from ${ev.senderName} partial auto-reply: ${ev.autoReplyError}`;
        }
        return `Comment auto-reply sent to ${ev.senderName} on ${ev.channel}.`;
      }

      if (ev.autoReplyError) {
        if (
          ev.autoReplyError.includes('10900') ||
          ev.autoReplyError.toLowerCase().includes('already replied')
        ) {
          await clearConversationPendingComment(activeStoreId, convId);
        }
        return `Comment from ${ev.senderName} saved, but auto-reply failed: ${ev.autoReplyError}`;
      }

      if (!params.allowFallbackAutoReply || !isNewMessage || !ev.commentId) {
        return null;
      }

      if (autoRepliedCommentsRef.current.has(ev.commentId)) {
        return null;
      }

      if (!isCommentRecentEnough(ev.receivedAt)) {
        return null;
      }

      const cfg = buildTriggerConfigFromStore(store);
      const match = matchCommentAutoReply(ev.text, ev.senderName, cfg, products, {
        postId: ev.postId,
        postCaption: ev.postCaption,
      });
      if (!cfg.enabled || !match.matched) {
        return null;
      }

      try {
        const sendRes = await fetch('/api/channels/send-meta', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            storeId: activeStoreId,
            channel: ev.channel,
            sourcePageId: ev.sourcePageId || undefined,
            recipientId: ev.senderId,
            commentId: ev.commentId,
            replyMode: cfg.replyMode,
            text: match.replyText,
          }),
        });
        const sendData = (await sendRes.json()) as {
          deliveredToMeta?: boolean;
          usedCommentPrivateReply?: boolean;
          usedPublicCommentReply?: boolean;
          commentAlreadyReplied?: boolean;
          partialNotice?: string;
          error?: string;
          reason?: string;
        };

        if (sendRes.ok && sendData.deliveredToMeta) {
          const dmCompleted = Boolean(
            sendData.usedCommentPrivateReply || sendData.commentAlreadyReplied
          );
          const publicOnly = Boolean(!dmCompleted && sendData.usedPublicCommentReply);
          if (dmCompleted || cfg.replyMode === 'public_comment') {
            markCommentAutoReplied(ev.commentId);
          }
          const formattedReply =
            publicOnly || cfg.replyMode === 'public_comment'
              ? `[Public Comment Auto-Reply] ${match.replyText}`
              : match.replyText;
          await sendSellerReply(activeStoreId, convId, formattedReply, false, 'needs_reply', {
            uid: user.uid,
            name: topicAgentLabel(match.topics),
            keepUnread: true,
          });
          if (dmCompleted) {
            await clearConversationPendingComment(activeStoreId, convId);
          }
          if (sendData.partialNotice) {
            return `Auto-reply (${match.topics.join(' & ')}) partial for ${ev.senderName}: ${sendData.partialNotice}`;
          }
          return `Auto-reply (${match.topics.join(' & ')}) sent to ${ev.senderName} on ${ev.channel}.`;
        }
        if (sendData.error) {
          return `Comment from ${ev.senderName} saved, but Meta auto-reply failed: ${sendData.error}`;
        }
        if (sendData.reason) {
          return `Comment saved: ${sendData.reason}`;
        }
      } catch {
        return 'Comment saved, but could not reach Meta auto-reply endpoint.';
      }
      return null;
    },
    [activeStoreId, user, store, products, markCommentAutoReplied]
  );

  const maybeProcessCommentAutoReplyRef = useRef(maybeProcessCommentAutoReply);
  maybeProcessCommentAutoReplyRef.current = maybeProcessCommentAutoReply;

  // Poll server for incoming Meta webhook messages only when at least one channel is connected
  const hasConnectedChannel = Boolean(
    store?.metaPageId || store?.metaIgUsername || store?.waPhoneNumberId
  );
  const hasConnectedMetaPage = Boolean(store?.metaPageId || store?.metaIgUsername);
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !hasConnectedChannel) return;
    let cancelled = false;
    let polling = false;

    const syncPendingMetaEvents = async () => {
      if (polling || cancelled) return;
      polling = true;
      try {
        const token = await user.getIdToken();
        const res = await fetch(
          `/api/channels/pending-events?storeId=${encodeURIComponent(activeStoreId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          events?: Array<{
            id: string;
            channel: 'facebook' | 'instagram' | 'whatsapp';
            sourceType?: 'dm' | 'comment';
            sourcePageId?: string;
            sourcePageName?: string;
            sourceIgUsername?: string;
            commentId?: string;
            postId?: string;
            postCaption?: string;
            detectedProductId?: string;
            detectedSku?: string;
            detectedVariant?: string;
            senderId: string;
            senderName: string;
            text: string;
            receivedAt?: string;
            autoReplied?: boolean;
            autoReplyText?: string;
            autoReplyMode?: CommentReplyMode;
            autoReplyTopic?: CommentTopic;
            autoReplyError?: string;
          }>;
        };
        const events = data.events ?? [];
        if (events.length === 0 || cancelled) return;

        const ackIds: string[] = [];
        let lastConvId: string | null = null;
        let lastReplyNotice: string | null = null;
        const currentStore = storeRef.current;
        const currentProducts = productsRef.current;
        const cfg = buildTriggerConfigFromStore(currentStore);

        for (const ev of events) {
          try {
            const postContext = { postId: ev.postId, postCaption: ev.postCaption };
            const resolution =
              ev.sourceType === 'comment'
                ? resolveProductAndVariantFromComment(ev.text, currentProducts, postContext)
                : null;
            const match =
              ev.sourceType === 'comment'
                ? matchCommentAutoReply(ev.text, ev.senderName, cfg, currentProducts, postContext)
                : null;
            const intent: ConversationIntent | undefined =
              ev.sourceType === 'comment'
                ? match?.matched
                  ? topicToIntent(match.primaryTopic)
                  : 'price_inquiry'
                : undefined;

            const detectedProductId =
              ev.detectedProductId || resolution?.matchedProduct?.id || '';
            const detectedSku =
              ev.detectedSku || resolution?.matchedProduct?.sku || '';
            const detectedVariant =
              ev.detectedVariant || resolution?.matchedVariant || '';

            const ingested = await ingestMetaWebhookEvent(
              activeStoreId,
              {
                ...ev,
                detectedProductId,
                detectedSku,
                detectedVariant,
                intent,
              },
              getAutoAssigneeRef.current()
            );
            lastConvId = ingested.conversationId;

            const notice = await maybeProcessCommentAutoReplyRef.current({
              token,
              ev,
              convId: ingested.conversationId,
              isNewMessage: ingested.isNewMessage,
              allowFallbackAutoReply: true,
            });
            if (notice) lastReplyNotice = notice;

            ackIds.push(ev.id);
          } catch {
            // Continue processing remaining events so one event cannot block the queue
          }
        }

        if (ackIds.length > 0) {
          await fetch('/api/channels/ack-events', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId: activeStoreId, ids: ackIds }),
          });
          if (lastConvId && !cancelled) {
            const latest = events[events.length - 1];
            showToastRef.current(
              lastReplyNotice ??
                (latest.sourceType === 'comment'
                  ? `Comment received from ${latest.senderName} on ${latest.channel}.`
                  : `New ${latest.channel} message received in Inbox.`)
            );
          }
        }
      } catch {
        // ignore transient network errors during background sync
      } finally {
        polling = false;
      }
    };

    void syncPendingMetaEvents();
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncPendingMetaEvents();
    }, 5000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncPendingMetaEvents();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authReady, user, activeStoreId, hasConnectedChannel]);

  const syncPageComments = useCallback(
    async (manual = false) => {
      if (!authReady || !user || !activeStoreId) return;
      if (syncingCommentsInFlightRef.current && !manual) return;
      syncingCommentsInFlightRef.current = true;
      if (manual) setSyncingComments(true);
      try {
        const token = await user.getIdToken();
        const callSync = async () =>
          fetch('/api/channels/sync-comments', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId: activeStoreId, force: manual }),
          });

        let res = await callSync();
        if (!res.ok) {
          let errMsg = 'Could not sync Page comments from Meta.';
          try {
            const errJson = (await res.json()) as { error?: string };
            if (errJson?.error) errMsg = errJson.error;
          } catch {
            // ignore json parse failure
          }
          setCommentSyncNotice({ type: 'error', message: errMsg });
          if (manual) showToastRef.current(errMsg);
          return;
        }

        type SyncCommentsPayload = {
          ok?: boolean;
          skipped?: boolean;
          tokenMissing?: boolean;
          events?: Array<{
            id: string;
            channel: 'facebook' | 'instagram';
            sourceType?: 'dm' | 'comment';
            sourcePageId?: string;
            sourcePageName?: string;
            sourceIgUsername?: string;
            commentId?: string;
            postId?: string;
            postCaption?: string;
            detectedProductId?: string;
            detectedSku?: string;
            detectedVariant?: string;
            senderId: string;
            senderName: string;
            text: string;
            receivedAt?: string;
            autoReplied?: boolean;
          }>;
          pagesChecked?: number;
          igAccountsLinked?: number;
          fbCommentsChecked?: number;
          fbSyncedCount?: number;
          fbSelfCommentsSkipped?: number;
          igCommentsChecked?: number;
          igSyncedCount?: number;
          igSelfCommentsSkipped?: number;
          fbDmsChecked?: number;
          fbDmsSynced?: number;
          igDmsChecked?: number;
          igDmsSynced?: number;
          igNotice?: string;
          errors?: string[];
        };

        let data = (await res.json()) as SyncCommentsPayload;

        // Auto-hydrate server token from Firestore sealed connection if server restarted
        if (data.skipped && data.tokenMissing) {
          const saved = await loadStoreSealedMetaConnection(activeStoreId);
          if (saved?.sealedToken) {
            const hydrateRes = await fetch('/api/social-connect/meta/hydrate', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                Authorization: `Bearer ${token}`,
              },
              body: JSON.stringify({
                storeId: activeStoreId,
                sealedToken: saved.sealedToken,
              }),
            });
            if (hydrateRes.ok) {
              res = await callSync();
              if (res.ok) {
                data = (await res.json()) as SyncCommentsPayload;
              }
            } else {
              const hydrateErr = (await hydrateRes.json().catch(() => null)) as {
                keyMismatch?: boolean;
                error?: string;
              } | null;
              if (hydrateErr?.keyMismatch && hydrateErr.error) {
                setCommentSyncNotice({ type: 'warning', message: hydrateErr.error });
                if (manual) showToastRef.current(hydrateErr.error);
                return;
              }
            }
          }
        }

        const currentStore = storeRef.current;
        const currentProducts = productsRef.current;

        if (data.skipped) {
          if (data.tokenMissing && currentStore?.metaPageId) {
            setCommentSyncNotice({
              type: 'warning',
              message:
                'Facebook/Instagram Page connection expired on the server. Reconnect your Page in Settings to resume live comment & DM syncing.',
            });
            if (manual) {
              showToastRef.current('Reconnect your Meta Page in Settings to sync comments.');
            }
          } else {
            setCommentSyncNotice(null);
            if (manual) {
              showToastRef.current('Connect your Facebook/Instagram Page in Settings first.');
            }
          }
          return;
        }

        const events = data.events ?? [];
        const ackIds: string[] = [];
        const cfg = buildTriggerConfigFromStore(currentStore);
        let autoRepliesSent = 0;
        let lastAutoNotice: string | null = null;
        let fbCommentsIngested = 0;
        let igCommentsIngested = 0;
        let fbDmsIngested = 0;
        let igDmsIngested = 0;

        for (const ev of events) {
          try {
            const isComment = ev.sourceType !== 'dm';
            const postContext = { postId: ev.postId, postCaption: ev.postCaption };
            const resolution = isComment
              ? resolveProductAndVariantFromComment(ev.text, currentProducts, postContext)
              : null;
            const match = isComment
              ? matchCommentAutoReply(ev.text, ev.senderName, cfg, currentProducts, postContext)
              : null;
            const intent: ConversationIntent = isComment
              ? match?.matched
                ? topicToIntent(match.primaryTopic)
                : 'price_inquiry'
              : 'general';

            const detectedProductId =
              ev.detectedProductId || resolution?.matchedProduct?.id || '';
            const detectedSku =
              ev.detectedSku || resolution?.matchedProduct?.sku || '';
            const detectedVariant =
              ev.detectedVariant || resolution?.matchedVariant || '';

            const ingested = await ingestMetaWebhookEvent(
              activeStoreId,
              {
                ...ev,
                detectedProductId,
                detectedSku,
                detectedVariant,
                intent,
              },
              getAutoAssigneeRef.current()
            );
            if (ingested.isNewMessage) {
              if (ev.channel === 'instagram') {
                if (isComment) igCommentsIngested += 1;
                else igDmsIngested += 1;
              } else {
                if (isComment) fbCommentsIngested += 1;
                else fbDmsIngested += 1;
              }
            }

            if (isComment) {
              const notice = await maybeProcessCommentAutoReplyRef.current({
                token,
                ev,
                convId: ingested.conversationId,
                isNewMessage: ingested.isNewMessage,
                allowFallbackAutoReply: true,
              });
              if (notice) {
                lastAutoNotice = notice;
                if (!notice.includes('failed') && !notice.includes('could not reach')) {
                  autoRepliesSent += 1;
                }
              }
            }
            ackIds.push(ev.id);
          } catch {
            // Keep syncing remaining FB/IG items if an individual item fails
          }
        }

        if (ackIds.length > 0) {
          await fetch('/api/channels/ack-events', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId: activeStoreId, ids: ackIds }),
          }).catch(() => {
            // ignore transient ack failure
          });
        }

        const firstError = data.errors && data.errors.length > 0 ? data.errors[0] : null;
        const igError = data.errors?.find((e) => e.includes('(IG):')) ?? null;
        const fbSelfSkipped = data.fbSelfCommentsSkipped ?? 0;
        const igSelfSkipped = data.igSelfCommentsSkipped ?? 0;
        const selfSkipped = fbSelfSkipped + igSelfSkipped;
        const fbChecked = data.fbCommentsChecked ?? 0;
        const igChecked = data.igCommentsChecked ?? 0;
        const dmsChecked = (data.fbDmsChecked ?? 0) + (data.igDmsChecked ?? 0);
        const totalChecked = fbChecked + igChecked + dmsChecked;
        const commentsIngested = fbCommentsIngested + igCommentsIngested;
        const dmsIngested = fbDmsIngested + igDmsIngested;
        const totalSynced = commentsIngested + dmsIngested;

        if (igError) {
          setCommentSyncNotice({ type: 'error', message: igError });
        } else if (firstError) {
          setCommentSyncNotice({ type: 'error', message: firstError });
        } else if (data.igNotice && (manual || currentStore?.metaIgUsername)) {
          setCommentSyncNotice({
            type: currentStore?.metaIgUsername ? 'warning' : 'info',
            message: data.igNotice,
          });
        } else if (igSelfSkipped > 0 && igCommentsIngested === 0 && igChecked === igSelfSkipped) {
          setCommentSyncNotice({
            type: 'info',
            message:
              'Instagram comments posted by your own business account are skipped. Test commenting from another personal Instagram account.',
          });
        } else if (totalSynced === 0 && selfSkipped > 0 && fbChecked + igChecked === selfSkipped) {
          setCommentSyncNotice({
            type: 'info',
            message:
              'Comments posted as your own Facebook Page or Instagram Business account are skipped. Test with a comment from a personal account.',
          });
        } else {
          setCommentSyncNotice(null);
        }

        if (manual) {
          if (totalSynced > 0) {
            const parts: string[] = [];
            if (fbDmsIngested > 0) parts.push(`${fbDmsIngested} FB message${fbDmsIngested === 1 ? '' : 's'}`);
            if (igDmsIngested > 0) parts.push(`${igDmsIngested} IG message${igDmsIngested === 1 ? '' : 's'}`);
            if (fbCommentsIngested > 0) parts.push(`${fbCommentsIngested} FB comment${fbCommentsIngested === 1 ? '' : 's'}`);
            if (igCommentsIngested > 0) parts.push(`${igCommentsIngested} IG comment${igCommentsIngested === 1 ? '' : 's'}`);
            showToastRef.current(
              lastAutoNotice ||
                `Synced ${parts.join(', ')} into Inbox${
                  autoRepliesSent > 0 ? ` (${autoRepliesSent} auto-replied)` : ''
                }.`
            );
          } else if (igError || firstError) {
            showToastRef.current(igError || firstError || 'Sync failed.');
          } else if (selfSkipped > 0 && fbChecked + igChecked === selfSkipped && dmsChecked === 0) {
            showToastRef.current(
              'Only own-page comments found — test from a personal account.'
            );
          } else if (data.igNotice && igChecked === 0 && dmsChecked === 0) {
            showToastRef.current(data.igNotice);
          } else {
            showToastRef.current(
              totalChecked > 0
                ? `Checked ${data.fbDmsChecked ?? 0} FB & ${data.igDmsChecked ?? 0} IG messages, ${fbChecked} FB & ${igChecked} IG comments — Inbox is up to date.`
                : 'Messages and comments are up to date.'
            );
          }
        } else if (totalSynced > 0) {
          showToastRef.current(
            lastAutoNotice ||
              `Synced ${totalSynced} new message${totalSynced === 1 ? '' : 's'} into Inbox.`
          );
        }
      } catch (err: unknown) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Network error syncing Page comments.';
        setCommentSyncNotice({
          type: 'error',
          message: `Comment sync failed: ${msg}`,
        });
        if (manual) showToastRef.current(msg);
      } finally {
        syncingCommentsInFlightRef.current = false;
        if (manual) setSyncingComments(false);
      }
    },
    [authReady, user, activeStoreId]
  );

  // Periodically pull Facebook/Instagram Page comments via Graph API only when a Meta Page is connected
  useEffect(() => {
    if (!authReady || !user || !activeStoreId || !hasConnectedMetaPage) return;
    void syncPageComments(false);
    const timer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      void syncPageComments(false);
    }, 30000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        void syncPageComments(false);
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [authReady, user, activeStoreId, hasConnectedMetaPage, syncPageComments]);

  const enterDemoMode = useCallback(() => {
    if (
      typeof window !== 'undefined' &&
      (window.location.pathname === '/login' || window.location.pathname === '/register')
    ) {
      window.history.replaceState({}, '', '/');
      setRoutePath('/');
    }
    setDemoState(createDemoWorkspaceState());
    setActiveTab('inbox');
    setSelectedConversationId('demo_conv_ananya');
    setMobileInboxThreadOpen(false);
    setAccountMenuOpen(false);
    setMoreSheetOpen(false);
    setDemoSimulatorOpen(false);
    showToast('Exploring interactive demo workspace (Kathmandu Threads Studio).');
  }, [showToast]);

  const exitDemoMode = useCallback(() => {
    setDemoState(null);
    setDemoSimulatorOpen(false);
    setAccountMenuOpen(false);
    setMoreSheetOpen(false);
    setSelectedConversationId(null);
    setMobileInboxThreadOpen(false);
  }, []);

  const handleDemoSimulate = useCallback(
    (payload: {
      simType: 'dm' | 'comment';
      channel: SocialChannel;
      customerName: string;
      customerHandle: string;
      messageText: string;
      existingCustomerId?: string;
      existingConversationId?: string;
      autoReplyText?: string;
    }): string => {
      const now = Timestamp.now();
      const simId = `${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const convId = payload.existingConversationId || `demo_conv_${simId}`;
      const custId = payload.existingCustomerId || `demo_cust_${simId}`;
      const cfg = buildTriggerConfigFromStore(demoState?.store ?? null);
      const resolution =
        payload.simType === 'comment'
          ? resolveProductAndVariantFromComment(payload.messageText, demoState?.products ?? [])
          : null;
      const match =
        payload.simType === 'comment'
          ? matchCommentAutoReply(
              payload.messageText,
              payload.customerName,
              cfg,
              demoState?.products ?? []
            )
          : null;

      setDemoState((prev) => {
        if (!prev) return prev;
        const existingCustomer = prev.customers.find((c) => c.id === custId);
        const nextCustomers = existingCustomer
          ? prev.customers.map((c) => (c.id === custId ? { ...c, updatedAt: now } : c))
          : [
              {
                id: custId,
                ownerId: DEMO_STORE_ID,
                name: payload.customerName,
                handle: payload.customerHandle,
                channel: payload.channel,
                phone: '',
                address: '',
                notes: '',
                orderCount: 0,
                totalSpend: 0,
                createdAt: now,
                updatedAt: now,
              },
              ...prev.customers,
            ];

        const existingConv = prev.conversations.find((c) => c.id === convId);
        const assignee = !existingConv ? getAutoAssignee() : undefined;
        const inboundMsg = {
          id: `demo_msg_in_${simId}`,
          ownerId: DEMO_STORE_ID,
          sender: 'customer' as const,
          text: payload.messageText,
          aiAssisted: false,
          createdAt: now,
        };
        const autoReplyMsg = payload.autoReplyText
          ? {
              id: `demo_msg_auto_${simId}`,
              ownerId: DEMO_STORE_ID,
              sender: 'seller' as const,
              senderUid: DEMO_OWNER_UID,
              senderName: 'Comment Trigger',
              text: payload.autoReplyText,
              aiAssisted: true,
              createdAt: Timestamp.fromMillis(now.toMillis() + 500),
            }
          : null;

        const nextConv: Conversation = existingConv
          ? {
              ...existingConv,
              lastMessage: payload.autoReplyText ?? payload.messageText,
              unread: true,
              status: 'needs_reply',
              pendingCommentId:
                payload.simType === 'comment' && !payload.autoReplyText
                  ? `sim_comment_${simId}`
                  : existingConv.pendingCommentId,
              updatedAt: now,
            }
          : {
              id: convId,
              ownerId: DEMO_STORE_ID,
              customerId: custId,
              customerName: payload.customerName,
              customerHandle: payload.customerHandle,
              channel: payload.channel,
              status: 'needs_reply',
              intent:
                payload.simType === 'comment' && match?.matched
                  ? topicToIntent(match.primaryTopic)
                  : 'price_inquiry',
              lastMessage: payload.autoReplyText ?? payload.messageText,
              unread: true,
              ...(assignee
                ? {
                    assignedToUid: assignee.uid,
                    assignedToName: assignee.name,
                    assignedAt: now,
                  }
                : {}),
              ...(payload.simType === 'comment' && !payload.autoReplyText
                ? { pendingCommentId: `sim_comment_${simId}` }
                : {}),
              ...(resolution?.matchedProduct
                ? {
                    detectedProductId: resolution.matchedProduct.id,
                    detectedSku: resolution.matchedProduct.sku,
                    detectedVariant: resolution.matchedVariant,
                  }
                : {}),
              createdAt: now,
              updatedAt: now,
            };

        const otherConvs = prev.conversations.filter((c) => c.id !== convId);
        const existingMsgs = prev.messagesByConvId[convId] ?? [];
        const appended = autoReplyMsg ? [inboundMsg, autoReplyMsg] : [inboundMsg];

        return {
          ...prev,
          customers: nextCustomers,
          conversations: [nextConv, ...otherConvs],
          messagesByConvId: {
            ...prev.messagesByConvId,
            [convId]: [...existingMsgs, ...appended],
          },
        };
      });

      return convId;
    },
    [demoState?.store, demoState?.products, getAutoAssignee]
  );

  const handleDemoUpdateStore = useCallback((patch: Partial<StoreProfile>) => {
    setDemoState((prev) =>
      prev
        ? {
            ...prev,
            store: {
              ...prev.store,
              ...patch,
              updatedAt: Timestamp.now(),
            },
          }
        : prev
    );
  }, []);

  const handleDemoSaveProduct = useCallback(
    (
      productData: {
        sku: string;
        name: string;
        price: number;
        stock: number;
        variants: string[];
        colors?: string[];
        description: string;
        imageUrl?: string;
        linkedPostIds?: string[];
        active: boolean;
      },
      editingId?: string
    ) => {
      const now = Timestamp.now();
      setDemoState((prev) => {
        if (!prev) return prev;
        if (editingId) {
          return {
            ...prev,
            products: prev.products.map((p) =>
              p.id === editingId ? { ...p, ...productData, updatedAt: now } : p
            ),
          };
        }
        const newProd: Product = {
          id: `demo_prod_${Date.now()}`,
          ownerId: DEMO_STORE_ID,
          ...productData,
          createdAt: now,
          updatedAt: now,
        };
        return {
          ...prev,
          products: [newProd, ...prev.products].sort((a, b) => a.name.localeCompare(b.name)),
        };
      });
    },
    []
  );

  const handleDemoDeleteProduct = useCallback((productId: string) => {
    setDemoState((prev) =>
      prev
        ? { ...prev, products: prev.products.filter((p) => p.id !== productId) }
        : prev
    );
  }, []);

  const handleDemoStepStock = useCallback(
    (productId: string, nextStock: number, nextActive: boolean) => {
      const now = Timestamp.now();
      setDemoState((prev) =>
        prev
          ? {
              ...prev,
              products: prev.products.map((p) =>
                p.id === productId
                  ? { ...p, stock: nextStock, active: nextActive, updatedAt: now }
                  : p
              ),
            }
          : prev
      );
    },
    []
  );

  const handleDemoUpdateCustomer = useCallback(
    (customerId: string, patch: { name: string; phone: string; address: string; notes: string }) => {
      const now = Timestamp.now();
      setDemoState((prev) =>
        prev
          ? {
              ...prev,
              customers: prev.customers.map((c) =>
                c.id === customerId ? { ...c, ...patch, updatedAt: now } : c
              ),
              conversations: prev.conversations.map((conv) =>
                conv.customerId === customerId
                  ? { ...conv, customerName: patch.name, updatedAt: now }
                  : conv
              ),
            }
          : prev
      );
    },
    []
  );

  const demoDeductOrderStock = (
    productsList: Product[],
    order: Order
  ): { nextProducts: Product[]; summary: string[] } => {
    if (order.stockDeducted) {
      return { nextProducts: productsList, summary: [] };
    }
    const summary: string[] = [];
    const qtyByProdId = new Map<string, number>();
    for (const item of order.items) {
      qtyByProdId.set(item.productId, (qtyByProdId.get(item.productId) ?? 0) + item.qty);
    }
    const now = Timestamp.now();
    const nextProducts = productsList.map((p) => {
      const qty = qtyByProdId.get(p.id);
      if (!qty) return p;
      const nextStock = Math.max(0, p.stock - qty);
      summary.push(`${p.sku} (${nextStock} left)`);
      return { ...p, stock: nextStock, active: nextStock > 0, updatedAt: now };
    });
    return { nextProducts, summary };
  };

  const demoRestoreOrderStock = (
    productsList: Product[],
    order: Order
  ): { nextProducts: Product[]; summary: string[] } => {
    if (!order.stockDeducted) {
      return { nextProducts: productsList, summary: [] };
    }
    const summary: string[] = [];
    const qtyByProdId = new Map<string, number>();
    for (const item of order.items) {
      qtyByProdId.set(item.productId, (qtyByProdId.get(item.productId) ?? 0) + item.qty);
    }
    const now = Timestamp.now();
    const nextProducts = productsList.map((p) => {
      const qty = qtyByProdId.get(p.id);
      if (!qty) return p;
      const nextStock = p.stock + qty;
      summary.push(`${p.sku} (${nextStock} in stock)`);
      return { ...p, stock: nextStock, active: true, updatedAt: now };
    });
    return { nextProducts, summary };
  };

  const handleDemoConfirmCod = useCallback((orderId: string): string[] => {
    let deductedSummary: string[] = [];
    const now = Timestamp.now();
    setDemoState((prev) => {
      if (!prev) return prev;
      const target = prev.orders.find((o) => o.id === orderId);
      if (!target) return prev;
      const res = demoDeductOrderStock(prev.products, target);
      deductedSummary = res.summary;
      return {
        ...prev,
        products: res.nextProducts,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: 'confirmed',
                confirmedAt: now,
                confirmedByUid: DEMO_OWNER_UID,
                confirmedByName: DEMO_OWNER_NAME,
                stockDeducted: true,
                updatedAt: now,
              }
            : o
        ),
      };
    });
    return deductedSummary;
  }, []);

  const handleDemoConfirmPayment = useCallback((orderId: string, ref: string): string[] => {
    let deductedSummary: string[] = [];
    const now = Timestamp.now();
    setDemoState((prev) => {
      if (!prev) return prev;
      const target = prev.orders.find((o) => o.id === orderId);
      if (!target) return prev;
      const res = demoDeductOrderStock(prev.products, target);
      deductedSummary = res.summary;
      const wasUnpaid = target.paymentStatus !== 'paid';
      return {
        ...prev,
        products: res.nextProducts,
        orders: prev.orders.map((o) =>
          o.id === orderId
            ? {
                ...o,
                status: o.status === 'shipped' ? 'shipped' : 'paid',
                paymentStatus: 'paid',
                paymentReference: ref,
                paidAt: now,
                confirmedAt: o.confirmedAt ?? now,
                confirmedByUid: o.confirmedByUid ?? DEMO_OWNER_UID,
                confirmedByName: o.confirmedByName ?? DEMO_OWNER_NAME,
                stockDeducted: true,
                updatedAt: now,
              }
            : o
        ),
        customers: wasUnpaid
          ? prev.customers.map((c) =>
              c.id === target.customerId
                ? { ...c, totalSpend: c.totalSpend + target.total, updatedAt: now }
                : c
            )
          : prev.customers,
        conversations: target.conversationId
          ? prev.conversations.map((c) =>
              c.id === target.conversationId
                ? { ...c, status: 'resolved', unread: false, updatedAt: now }
                : c
            )
          : prev.conversations,
      };
    });
    return deductedSummary;
  }, []);

  const handleDemoDispatchOrder = useCallback(
    (orderId: string, courierPartner: string, trackingNumber: string): string[] => {
      let deductedSummary: string[] = [];
      const now = Timestamp.now();
      setDemoState((prev) => {
        if (!prev) return prev;
        const target = prev.orders.find((o) => o.id === orderId);
        if (!target) return prev;
        const res = demoDeductOrderStock(prev.products, target);
        deductedSummary = res.summary;
        return {
          ...prev,
          products: res.nextProducts,
          orders: prev.orders.map((o) =>
            o.id === orderId
              ? {
                  ...o,
                  status: 'shipped',
                  courierPartner,
                  trackingNumber,
                  shippedAt: now,
                  stockDeducted: true,
                  updatedAt: now,
                }
              : o
          ),
          conversations: target.conversationId
            ? prev.conversations.map((c) =>
                c.id === target.conversationId
                  ? { ...c, status: 'resolved', unread: false, updatedAt: now }
                  : c
              )
            : prev.conversations,
        };
      });
      return deductedSummary;
    },
    []
  );

  const handleDemoCancelOrder = useCallback(
    (params: {
      orderId: string;
      cancelReason: string;
      restoreStock: boolean;
      settlementStatus?: SettlementStatus;
      settlementAmount?: number;
      settlementReference?: string;
      settlementNote?: string;
    }): string[] => {
      let restoredSummary: string[] = [];
      const now = Timestamp.now();
      setDemoState((prev) => {
        if (!prev) return prev;
        const target = prev.orders.find((o) => o.id === params.orderId);
        if (!target) return prev;
        const res = params.restoreStock
          ? demoRestoreOrderStock(prev.products, target)
          : { nextProducts: prev.products, summary: [] };
        restoredSummary = res.summary;
        return {
          ...prev,
          products: res.nextProducts,
          orders: prev.orders.map((o) =>
            o.id === params.orderId
              ? {
                  ...o,
                  status: 'cancelled',
                  cancelReason: params.cancelReason,
                  cancelledAt: now,
                  cancelledByUid: DEMO_OWNER_UID,
                  cancelledByName: DEMO_OWNER_NAME,
                  stockDeducted: params.restoreStock ? false : o.stockDeducted,
                  ...(params.settlementStatus
                    ? {
                        settlementStatus: params.settlementStatus,
                        settlementAmount: params.settlementAmount,
                        settlementReference: params.settlementReference,
                        settlementNote: params.settlementNote,
                        settledAt: now,
                      }
                    : {}),
                  updatedAt: now,
                }
              : o
          ),
        };
      });
      return restoredSummary;
    },
    []
  );

  const handleDemoSettleCancelledOrder = useCallback(
    (params: {
      orderId: string;
      settlementStatus: SettlementStatus;
      settlementAmount: number;
      settlementReference: string;
      settlementNote: string;
    }) => {
      const now = Timestamp.now();
      setDemoState((prev) =>
        prev
          ? {
              ...prev,
              orders: prev.orders.map((o) =>
                o.id === params.orderId
                  ? {
                      ...o,
                      settlementStatus: params.settlementStatus,
                      settlementAmount: params.settlementAmount,
                      settlementReference: params.settlementReference,
                      settlementNote: params.settlementNote,
                      settledAt: now,
                      updatedAt: now,
                    }
                  : o
              ),
            }
          : prev
      );
    },
    []
  );

  const handleDemoConfirmWebCheckout = useCallback(
    (
      sub: CheckoutSubmission,
      refOverride?: string
    ): { orderNumber: string; deductedSummary: string[] } => {
      const orderNumber = `ORD-${1043 + Math.floor(Math.random() * 50)}`;
      let deductedSummary: string[] = [];
      const now = Timestamp.now();
      const isCod = sub.paymentMethod === 'cod';
      setDemoState((prev) => {
        if (!prev) return prev;
        const matchedCustomer = prev.customers.find(
          (c) =>
            (sub.customerPhone && c.phone === sub.customerPhone) ||
            c.name.toLowerCase() === sub.customerName.toLowerCase()
        );
        const resolvedCustomerId = matchedCustomer?.id ?? `demo_cust_${Date.now()}`;
        const orderId = `demo_ord_${Date.now()}`;
        const subtotal = sub.unitPrice * sub.qty;
        const newOrder: Order = {
          id: orderId,
          ownerId: DEMO_STORE_ID,
          orderNumber,
          customerId: resolvedCustomerId,
          customerName: sub.customerName,
          customerPhone: sub.customerPhone,
          conversationId: sub.conversationId ?? '',
          channel: sub.channel ?? 'web',
          items: [
            {
              productId: sub.productId,
              productName: sub.productName,
              sku: sub.productSku,
              variant: sub.selectedVariant,
              qty: sub.qty,
              unitPrice: sub.unitPrice,
            },
          ],
          subtotal,
          shippingFee: sub.shippingFee,
          total: sub.total,
          status: isCod ? 'confirmed' : 'paid',
          deliveryZone: sub.deliveryZone,
          shippingAddress: sub.shippingAddress,
          paymentMethod: sub.paymentMethod,
          paymentStatus: isCod ? 'unpaid' : 'paid',
          paymentReference: refOverride || sub.paymentReference,
          paidAt: isCod ? undefined : now,
          confirmedAt: now,
          confirmedByUid: DEMO_OWNER_UID,
          confirmedByName: DEMO_OWNER_NAME,
          createdByUid: DEMO_OWNER_UID,
          createdByName: DEMO_OWNER_NAME,
          assignedToUid: DEMO_OWNER_UID,
          assignedToName: DEMO_OWNER_NAME,
          stockDeducted: true,
          createdAt: now,
          updatedAt: now,
        };
        const res = demoDeductOrderStock(prev.products, { ...newOrder, stockDeducted: false });
        deductedSummary = res.summary;
        return {
          ...prev,
          products: res.nextProducts,
          orders: [newOrder, ...prev.orders],
          checkoutSubmissions: prev.checkoutSubmissions.map((s) =>
            s.id === sub.id
              ? {
                  ...s,
                  status: 'confirmed',
                  processedOrderId: orderId,
                  processedOrderNumber: orderNumber,
                  updatedAt: now,
                }
              : s
          ),
          customers: prev.customers.map((c) =>
            c.id === resolvedCustomerId
              ? {
                  ...c,
                  orderCount: c.orderCount + 1,
                  totalSpend: c.totalSpend + (isCod ? 0 : sub.total),
                  updatedAt: now,
                }
              : c
          ),
          conversations: sub.conversationId
            ? prev.conversations.map((c) =>
                c.id === sub.conversationId
                  ? { ...c, status: 'resolved', unread: false, updatedAt: now }
                  : c
              )
            : prev.conversations,
        };
      });
      return { orderNumber, deductedSummary };
    },
    []
  );

  const handleDemoDeclineWebCheckout = useCallback((sub: CheckoutSubmission) => {
    setDemoState((prev) =>
      prev
        ? {
            ...prev,
            checkoutSubmissions: prev.checkoutSubmissions.map((s) =>
              s.id === sub.id ? { ...s, status: 'declined' } : s
            ),
          }
        : prev
    );
  }, []);

  const inboxDemoActions = useMemo<InboxDemoActions | undefined>(() => {
    if (!isDemo || !demoState) return undefined;
    return {
      messagesByConvId: demoState.messagesByConvId,
      onMarkRead: (conversationId: string) => {
        setDemoState((prev) =>
          prev
            ? {
                ...prev,
                conversations: prev.conversations.map((c) =>
                  c.id === conversationId ? { ...c, unread: false } : c
                ),
              }
            : prev
        );
      },
      onUpdateStatus: (
        conversationId: string,
        status: ConversationStatus,
        intent?: ConversationIntent
      ) => {
        const now = Timestamp.now();
        setDemoState((prev) =>
          prev
            ? {
                ...prev,
                conversations: prev.conversations.map((c) =>
                  c.id === conversationId
                    ? { ...c, status, ...(intent ? { intent } : {}), updatedAt: now }
                    : c
                ),
              }
            : prev
        );
      },
      onClaimOrAssign: (conversationId: string, uid: string, name: string) => {
        const now = Timestamp.now();
        setDemoState((prev) =>
          prev
            ? {
                ...prev,
                conversations: prev.conversations.map((c) =>
                  c.id === conversationId
                    ? { ...c, assignedToUid: uid, assignedToName: name, assignedAt: now }
                    : c
                ),
              }
            : prev
        );
      },
      onSendMessage: (params) => {
        const now = Timestamp.now();
        const msgId = `demo_msg_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
        setDemoState((prev) => {
          if (!prev) return prev;
          const newMsg = {
            id: msgId,
            ownerId: DEMO_STORE_ID,
            sender: 'seller' as const,
            senderUid: DEMO_OWNER_UID,
            senderName: params.senderName ?? DEMO_OWNER_NAME,
            text: params.text,
            aiAssisted: params.aiAssisted,
            ...(params.paymentUrl ? { paymentUrl: params.paymentUrl } : {}),
            ...(params.paymentQrData ? { paymentQrData: params.paymentQrData } : {}),
            ...(params.orderNumber ? { orderNumber: params.orderNumber } : {}),
            createdAt: now,
          };
          const existingMsgs = prev.messagesByConvId[params.conversationId] ?? [];
          return {
            ...prev,
            conversations: prev.conversations.map((c) =>
              c.id === params.conversationId
                ? {
                    ...c,
                    lastMessage: params.text,
                    status: params.nextStatus,
                    unread: false,
                    ...(params.clearPendingComment ? { pendingCommentId: '' } : {}),
                    updatedAt: now,
                  }
                : c
            ),
            messagesByConvId: {
              ...prev.messagesByConvId,
              [params.conversationId]: [...existingMsgs, newMsg],
            },
            orders: params.orderIdToMarkSent
              ? prev.orders.map((o) =>
                  o.id === params.orderIdToMarkSent
                    ? { ...o, paymentLinkSent: true, paymentLinkSentAt: now, updatedAt: now }
                    : o
                )
              : prev.orders,
          };
        });
      },
      onCreateOrder: (params) => {
        const orderNumber = `ORD-${1043 + Math.floor(Math.random() * 50)}`;
        const now = Timestamp.now();
        const subtotal = params.product.price * params.qty;
        const total = subtotal + params.shippingFee;
        const newOrder: Order = {
          id: `demo_ord_${Date.now()}`,
          ownerId: DEMO_STORE_ID,
          orderNumber,
          customerId: params.customerId,
          customerName: params.customerName,
          customerPhone: params.customerPhone,
          conversationId: params.conversationId,
          channel: params.channel,
          items: [
            {
              productId: params.product.id,
              productName: params.product.name,
              sku: params.product.sku,
              variant: params.variant,
              qty: params.qty,
              unitPrice: params.product.price,
            },
          ],
          subtotal,
          shippingFee: params.shippingFee,
          total,
          status: 'pending',
          deliveryZone: params.deliveryZone,
          shippingAddress: params.shippingAddress,
          paymentMethod: params.paymentMethod,
          paymentStatus: 'unpaid',
          createdByUid: DEMO_OWNER_UID,
          createdByName: DEMO_OWNER_NAME,
          assignedToUid: DEMO_OWNER_UID,
          assignedToName: DEMO_OWNER_NAME,
          createdAt: now,
          updatedAt: now,
        };
        setDemoState((prev) =>
          prev
            ? {
                ...prev,
                orders: [newOrder, ...prev.orders],
                customers: prev.customers.map((c) =>
                  c.id === params.customerId
                    ? {
                        ...c,
                        orderCount: c.orderCount + 1,
                        phone: params.customerPhone || c.phone,
                        address: params.shippingAddress || c.address,
                        updatedAt: now,
                      }
                    : c
                ),
                conversations: prev.conversations.map((c) =>
                  c.id === params.conversationId
                    ? { ...c, status: 'order_pending', updatedAt: now }
                    : c
                ),
              }
            : prev
        );
        return orderNumber;
      },
      onConfirmCod: handleDemoConfirmCod,
      onConfirmPayment: handleDemoConfirmPayment,
      onConfirmWebCheckout: handleDemoConfirmWebCheckout,
      onDeclineWebCheckout: handleDemoDeclineWebCheckout,
      onUpdateCustomer: handleDemoUpdateCustomer,
    };
  }, [
    isDemo,
    demoState,
    handleDemoConfirmCod,
    handleDemoConfirmPayment,
    handleDemoConfirmWebCheckout,
    handleDemoDeclineWebCheckout,
    handleDemoUpdateCustomer,
  ]);

  const ordersDemoHandlers = useMemo<OrdersDemoHandlers | undefined>(() => {
    if (!isDemo) return undefined;
    return {
      onConfirmCod: handleDemoConfirmCod,
      onConfirmPayment: handleDemoConfirmPayment,
      onDispatchOrder: handleDemoDispatchOrder,
      onCancelOrder: handleDemoCancelOrder,
      onSettleCancelledOrder: handleDemoSettleCancelledOrder,
      onConfirmWebCheckout: handleDemoConfirmWebCheckout,
      onDeclineWebCheckout: handleDemoDeclineWebCheckout,
    };
  }, [
    isDemo,
    handleDemoConfirmCod,
    handleDemoConfirmPayment,
    handleDemoDispatchOrder,
    handleDemoCancelOrder,
    handleDemoSettleCancelledOrder,
    handleDemoConfirmWebCheckout,
    handleDemoDeclineWebCheckout,
  ]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-xs text-[#64748B]">
        Initializing workspace...
      </div>
    );
  }

  if (!user && !demoState) {
    if (routePath === '/login' || routePath === '/register') {
      return (
        <AuthPage
          initialMode={routePath === '/register' ? 'register' : 'login'}
          onChangeMode={(mode) => navigatePath(mode === 'register' ? '/register' : '/login')}
          onBackHome={() => navigatePath('/')}
          onExploreDemo={enterDemoMode}
        />
      );
    }
    return (
      <LandingPageV1
        onNavigateAuth={(mode, planTier) => {
          if (planTier) {
            savePendingLaunchPlan(planTier);
          }
          navigatePath(mode === 'register' ? '/register' : '/login');
        }}
        onExploreDemo={enterDemoMode}
      />
    );
  }

  if (workspaceError) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="max-w-md w-full bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-3 text-center">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Unable to Load Store Workspace
          </h2>
          <p className="text-xs text-[#64748B] break-words">{workspaceError}</p>
          <div className="flex items-center justify-center gap-2 pt-2">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[36px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8]"
            >
              Retry
            </button>
            <button
              type="button"
              onClick={() => void signOutSeller()}
              className="min-h-[36px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A]"
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }

  const storeReady = isSuperAdmin
    ? true
    : Boolean(store && activeStoreId && store.id === activeStoreId);

  if (!workspacesReady || !storeReady || (!isSuperAdmin && (!store || !activeStoreId))) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center text-xs text-[#64748B]">
        {isSuperAdmin ? 'Loading Platform Admin...' : 'Loading storefront...'}
      </div>
    );
  }

  const needsStoreConfiguration = Boolean(
    !isSuperAdmin && isOwner && store && store.setupCompleted === false
  );

  const unreadCount = conversations.filter((c) => c.unread).length;
  const visibleOrdersForBadge = isOwner
    ? orders
    : orders.filter(
        (o) =>
          o.createdByUid === currentUserUid ||
          o.assignedToUid === currentUserUid ||
          o.confirmedByUid === currentUserUid
      );
  const pendingWebCheckoutsCount = checkoutSubmissions.filter(
    (s) => s.status === 'pending_review'
  ).length;
  const pendingOrdersCount =
    visibleOrdersForBadge.filter((o) => o.status !== 'shipped' && o.status !== 'cancelled').length +
    pendingWebCheckoutsCount;

  const handleSelectWorkspace = (nextStoreId: string) => {
    if (isDemo || !user) return;
    setLiveActiveStoreId(nextStoreId);
    setSelectedConversationId(null);
    setMobileInboxThreadOpen(false);
    setAccountMenuOpen(false);
    window.localStorage.setItem(`socialdesk_store_${user.uid}`, nextStoreId);
  };

  const handleCreateOwnShop = async () => {
    if (isDemo || !user) return;
    const own = await ensureStoreProfile(user);
    setWorkspaces((prev) =>
      prev.some((w) => w.storeId === own.id)
        ? prev
        : [...prev, { storeId: own.id, storeName: own.storeName, role: 'owner' }]
    );
    handleSelectWorkspace(own.id);
    showToast('Your personal shop workspace is ready. Please configure your store.');
  };

  const handleLoadSample = async () => {
    if (isDemo || !isOwner || !activeStoreId || seeding || !store || store.sampleSeeded) return;
    setSeeding(true);
    try {
      await seedSampleStorefront(activeStoreId);
      showToast('Sample storefront loaded with FB & IG chats, products, and orders.');
    } finally {
      setSeeding(false);
    }
  };

  const openCustomerInInbox = (customerId: string) => {
    const matchingConv = conversations.find((c) => c.customerId === customerId);
    if (matchingConv) {
      setSelectedConversationId(matchingConv.id);
      setMobileInboxThreadOpen(true);
      setActiveTab('inbox');
    } else {
      setActiveTab('inbox');
      showToast('No message thread found for this customer yet.');
    }
  };

  if (needsStoreConfiguration && store && activeStoreId) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
        <header className="h-14 bg-white border-b border-[#E2E8F0] px-4 sm:px-6 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-[#64748B] min-w-0 truncate">
            <span className="font-display text-sm sm:text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap">
              SocialDesk AI
            </span>
            <span aria-hidden="true" className="mx-0.5">/</span>
            <span className="font-medium text-[#0F172A] truncate">Setup Store</span>
            {currentUserEmail && (
              <>
                <span aria-hidden="true" className="hidden md:inline mx-1">·</span>
                <span className="hidden md:inline truncate">{currentUserEmail}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => setActiveTab('superadmin')}
                className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-[#2563EB] bg-[#EFF6FF] text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Platform Admin</span>
              </button>
            )}

            {workspaces.length > 1 && (
              <select
                value={activeStoreId}
                onChange={(e) => handleSelectWorkspace(e.target.value)}
                aria-label="Switch active shop workspace"
                className="min-h-[40px] max-w-[140px] sm:max-w-none px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A]"
              >
                {workspaces.map((ws) => (
                  <option key={ws.storeId} value={ws.storeId}>
                    {ws.storeId === store.id ? store.storeName : ws.storeName} (
                    {ws.role === 'owner' ? 'Owner' : 'Rep'})
                  </option>
                ))}
              </select>
            )}

            {!store.sampleSeeded && conversations.length === 0 && (
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={seeding}
                className="hidden sm:inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] hover:bg-[#E2E8F0] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'Loading...' : 'Load Sample'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void signOutSeller()}
              className="inline-flex items-center gap-1.5 min-h-[40px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign out</span>
            </button>
          </div>
        </header>

        <main className="flex-1 w-full max-w-7xl mx-auto p-3.5 sm:p-6">
          <ChannelsView
            onboardingMode
            storeId={activeStoreId}
            store={store}
            customers={customers}
            conversations={conversations}
            getAutoAssignee={getAutoAssignee}
            onSetupCompleted={() => setActiveTab('inbox')}
            onMessageSimulated={(convId) => {
              setSelectedConversationId(convId);
              setMobileInboxThreadOpen(true);
              setActiveTab('inbox');
            }}
            onShowToast={showToast}
          />
        </main>

        {toast && (
          <div
            role="status"
            className="fixed top-3 right-3 left-3 sm:top-auto sm:bottom-4 sm:right-4 sm:left-auto z-50 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium shadow-md text-center sm:text-left"
          >
            {toast}
          </div>
        )}
      </div>
    );
  }

  const pendingInvitesCount = invites.filter((i) => i.status === 'pending').length;

  const navItems: Array<{
    id: WorkspaceTab;
    label: string;
    shortLabel: string;
    icon: typeof Inbox;
    count?: number;
  }> = isSuperAdmin
    ? [
        {
          id: 'superadmin',
          label: 'Platform Admin',
          shortLabel: 'Platform',
          icon: ShieldCheck,
        },
      ]
    : [
        ...(isOwner
          ? ([
              {
                id: 'dashboard',
                label: 'Dashboard',
                shortLabel: 'Dashboard',
                icon: BarChart3,
              },
            ] as const)
          : []),
        { id: 'inbox', label: 'Inbox', shortLabel: 'Inbox', icon: Inbox, count: unreadCount || undefined },
        { id: 'orders', label: 'Orders', shortLabel: 'Orders', icon: ShoppingBag, count: pendingOrdersCount || undefined },
        { id: 'customers', label: 'Customers', shortLabel: 'Customers', icon: Users },
        { id: 'catalog', label: 'Catalog', shortLabel: 'Catalog', icon: Package },
        ...(isOwner
          ? ([
              {
                id: 'team',
                label: 'Team',
                shortLabel: 'Team',
                icon: UserPlus,
                count: pendingInvitesCount || undefined,
              },
              { id: 'channels', label: 'Settings', shortLabel: 'Settings', icon: Radio },
            ] as const)
          : []),
      ];

  const showMobileMoreButton = !isSuperAdmin && isOwner;
  const mobilePrimaryTabs = navItems.slice(0, 4);
  const mobileMoreTabs = navItems.slice(4);
  const isMoreTabActive = mobileMoreTabs.some((t) => t.id === activeTab);
  const hideMobileBottomNav = isSuperAdmin || (activeTab === 'inbox' && mobileInboxThreadOpen);
  const hideMobileTopBar = activeTab === 'inbox' && mobileInboxThreadOpen;
  const isStoreSuspended = Boolean(!isSuperAdmin && store?.planStatus === 'suspended');
  const currentPlanDef = getPlanDefinition(store?.planTier);
  const currentTrialDays =
    store?.planStatus === 'trialing' ? getTrialDaysRemaining(store.trialEndsAt) : null;

  const activeTitle = isSuperAdmin
    ? 'Platform Admin'
    : activeTab === 'billing'
      ? 'Plan & Billing'
      : activeTab === 'guide'
        ? 'Setup Guide'
        : navItems.find((n) => n.id === activeTab)?.label ?? 'Workspace';

  const hasOwnStore =
    isSuperAdmin || isDemo || Boolean(user && workspaces.some((w) => w.storeId === user.uid));

  const switchToTab = (tabId: WorkspaceTab) => {
    if (tabId === 'channels') {
      setRequestedChannelsSection(null);
    }
    if (tabId === 'orders') {
      setOrdersRepFilter({ uid: 'all', key: Date.now() });
    }
    if (tabId !== 'inbox') {
      setMobileInboxThreadOpen(false);
    }
    setActiveTab(tabId);
    setMoreSheetOpen(false);
    setAccountMenuOpen(false);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col lg:flex-row">
      {/* Desktop Left Workspace Sidebar (Collapsible) */}
      <aside
        className={`hidden lg:flex lg:sticky lg:top-0 lg:h-screen bg-white border-r border-[#E2E8F0] flex-col shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'lg:w-[68px]' : 'lg:w-[240px]'
        }`}
      >
        <div
          className={`h-14 border-b border-[#E2E8F0] flex items-center ${
            sidebarCollapsed ? 'justify-center px-2' : 'justify-between px-4'
          }`}
        >
          {!sidebarCollapsed && (
            <span className="font-display text-base font-bold tracking-tight text-[#0F172A] whitespace-nowrap truncate">
              SocialDesk AI
            </span>
          )}
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            aria-expanded={!sidebarCollapsed}
            title={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors shrink-0"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="w-4 h-4" />
            ) : (
              <PanelLeftClose className="w-4 h-4" />
            )}
          </button>
        </div>

        {!isSuperAdmin && workspaces.length > 1 && activeStoreId && store && (
          <div className="p-3 border-b border-[#E2E8F0]">
            {sidebarCollapsed ? (
              <button
                type="button"
                onClick={toggleSidebarCollapsed}
                title={`Active Shop: ${store.storeName} (click to switch)`}
                aria-label="Expand sidebar to switch active shop"
                className="w-full min-h-[36px] flex items-center justify-center rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] hover:bg-[#F1F5F9] transition-colors"
              >
                <Store className="w-4 h-4 shrink-0" />
              </button>
            ) : (
              <>
                <label className="block text-[11px] font-medium text-[#64748B] mb-1">
                  Active Shop
                </label>
                <select
                  value={activeStoreId}
                  onChange={(e) => handleSelectWorkspace(e.target.value)}
                  aria-label="Switch active shop workspace"
                  className="w-full min-h-[34px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A]"
                >
                  {workspaces.map((ws) => (
                    <option key={ws.storeId} value={ws.storeId}>
                      {ws.storeId === store.id ? store.storeName : ws.storeName} (
                      {ws.role === 'owner' ? 'Owner' : 'Rep'})
                    </option>
                  ))}
                </select>
              </>
            )}
          </div>
        )}

        <nav
          aria-label="Primary navigation"
          className={`flex-1 overflow-y-auto flex flex-col gap-1 ${sidebarCollapsed ? 'p-2 items-center' : 'p-3'}`}
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            const tooltipLabel =
              item.count !== undefined ? `${item.label} (${item.count})` : item.label;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchToTab(item.id)}
                title={sidebarCollapsed ? tooltipLabel : undefined}
                aria-label={item.label}
                aria-current={active ? 'page' : undefined}
                className={`relative flex items-center rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  sidebarCollapsed
                    ? 'w-11 h-10 justify-center p-0'
                    : 'w-full justify-between gap-3 px-3 py-2'
                } ${
                  active
                    ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                    : 'text-[#475569] hover:bg-[#F8FAFC] hover:text-[#0F172A]'
                }`}
              >
                {sidebarCollapsed ? (
                  <div className="relative flex items-center justify-center">
                    <Icon className="w-[18px] h-[18px] shrink-0" />
                    {item.count !== undefined && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-sm bg-[#2563EB] text-white font-mono tabular-nums text-[9px] font-bold flex items-center justify-center">
                        {item.count > 99 ? '99+' : item.count}
                      </span>
                    )}
                  </div>
                ) : (
                  <>
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    {item.count !== undefined && (
                      <span className="font-mono tabular-nums text-[11px] font-semibold shrink-0">
                        {item.count}
                      </span>
                    )}
                  </>
                )}
              </button>
            );
          })}
        </nav>

        <div
          className={`mt-auto shrink-0 border-t border-[#E2E8F0] ${
            sidebarCollapsed ? 'p-2 flex flex-col items-center' : 'p-3'
          }`}
        >
          {sidebarCollapsed ? (
            <button
              type="button"
              onClick={() => (isDemo ? exitDemoMode() : void signOutSeller())}
              title={isDemo ? 'Exit Demo' : 'Sign out'}
              aria-label={isDemo ? 'Exit Demo' : 'Sign out'}
              className="w-10 h-10 inline-flex items-center justify-center rounded-lg border border-[#E2E8F0] text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] hover:border-[#FECACA] transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => (isDemo ? exitDemoMode() : void signOutSeller())}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[38px] px-3 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-medium text-[#64748B] hover:text-[#DC2626] hover:bg-[#FEF2F2] hover:border-[#FECACA] transition-colors shadow-xs"
            >
              <LogOut className="w-4 h-4" />
              <span>{isDemo ? 'Exit Demo' : 'Sign out'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Mobile Compact Top App Bar (<=52px sticky chrome) */}
        {!hideMobileTopBar && (
          <header className="lg:hidden sticky top-0 z-30 h-[52px] bg-white/95 backdrop-blur-md border-b border-[#E2E8F0] px-3.5 flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0 flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-[#0F172A] text-white font-display text-xs font-bold flex items-center justify-center shrink-0">
                {isSuperAdmin ? 'SA' : (store?.storeName || 'S').charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0F172A] truncate leading-tight">
                  {activeTitle}
                </div>
                <div className="text-[11px] text-[#64748B] truncate leading-tight">
                  {isSuperAdmin
                    ? 'SocialDesk AI · Super Admin'
                    : `${store?.storeName ?? 'Storefront'} · ${isDemo ? 'Demo' : isOwner ? 'Owner' : 'Sales Rep'}`}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {!isSuperAdmin && isOwner && !isDemo && store && !store.sampleSeeded && conversations.length === 0 && (
                <button
                  type="button"
                  onClick={handleLoadSample}
                  disabled={seeding}
                  className="inline-flex items-center gap-1 min-h-[40px] px-2.5 py-1.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-[11px] font-medium text-[#0F172A]"
                >
                  <Database className="w-3.5 h-3.5" />
                  <span>{seeding ? '...' : 'Sample'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setAccountMenuOpen(true)}
                aria-label="Open profile and store menu"
                className="group inline-flex items-center gap-2 min-h-[40px] pl-1.5 pr-2.5 py-1 rounded-xl border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] transition-colors shrink-0 cursor-pointer"
              >
                <div className="w-7 h-7 rounded-lg bg-[#0F172A] text-white font-display text-[11px] font-bold flex items-center justify-center select-none overflow-hidden shrink-0">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={currentUserName}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    userInitials
                  )}
                </div>
                <span className="max-w-[76px] truncate text-xs font-semibold text-[#0F172A]">
                  {currentUserName.split(' ')[0]}
                </span>
                <ChevronDown className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#0F172A] transition-colors" />
              </button>
            </div>
          </header>
        )}

        {/* Desktop Top Bar Contract: Breadcrumb on left, actions & redesigned profile on right */}
        <header className="hidden lg:flex h-14 bg-white border-b border-[#E2E8F0] px-6 items-center justify-between gap-4 shrink-0">
          <div className="text-xs text-[#64748B] truncate flex items-center gap-1.5">
            {isSuperAdmin ? (
              <>
                <span className="font-medium text-[#0F172A]">SocialDesk AI</span>
                <span aria-hidden="true">/</span>
                <span>Platform Admin</span>
                <span aria-hidden="true">·</span>
                <span>Super Admin</span>
              </>
            ) : (
              <>
                <span className="font-medium text-[#0F172A]">
                  {store?.storeName ?? 'Storefront'}
                </span>
                <span aria-hidden="true">/</span>
                <span>{activeTitle}</span>
                <span aria-hidden="true">·</span>
                <span>{isDemo ? 'Interactive Demo Mode (Local Sandbox)' : isOwner ? 'Owner' : 'Salesperson'}</span>
              </>
            )}
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <PWAInstallButton variant="compact" />

            {!isSuperAdmin && isOwner && !isDemo && store && !store.sampleSeeded && conversations.length === 0 && (
              <button
                type="button"
                onClick={handleLoadSample}
                disabled={seeding}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F1F5F9] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] hover:bg-[#E2E8F0] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{seeding ? 'Loading...' : 'Load Sample Storefront'}</span>
              </button>
            )}

            {isDemo && (
              <button
                type="button"
                onClick={() => setDemoSimulatorOpen(true)}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Test DM</span>
              </button>
            )}

            {/* Desktop Account & Store Switcher Button */}
            <button
              type="button"
              onClick={() => setAccountMenuOpen((prev) => !prev)}
              aria-expanded={accountMenuOpen}
              aria-label="Open profile and shop switcher"
              className="group inline-flex items-center gap-2 min-h-[36px] pl-1.5 pr-2.5 py-1 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F8FAFC] hover:border-[#CBD5E1] transition-colors shrink-0 cursor-pointer"
            >
              <div className="w-7 h-7 rounded-md bg-[#0F172A] text-white font-display text-xs font-bold flex items-center justify-center select-none overflow-hidden shrink-0">
                {user?.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={currentUserName}
                    className="w-full h-full object-cover"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  userInitials
                )}
              </div>

              <div className="flex flex-col text-left leading-tight">
                <span className="text-xs font-semibold text-[#0F172A] max-w-[120px] truncate">
                  {currentUserName}
                </span>
                <span className="text-[11px] text-[#64748B]">
                  {isSuperAdmin ? 'Super Admin' : isDemo ? 'Demo Account' : isOwner ? 'Shop Owner' : 'Sales Rep'}
                </span>
              </div>

              <ChevronDown className="w-3.5 h-3.5 text-[#64748B] group-hover:text-[#0F172A] transition-colors" />
            </button>
          </div>
        </header>

        <OfflineIndicator />

        <main
          className={
            activeTab === 'inbox'
              ? `flex-1 min-h-0 flex flex-col ${
                  mobileInboxThreadOpen ? 'p-0 lg:p-4' : 'p-2.5 pb-20 sm:p-4 sm:pb-20 lg:p-4'
                }`
              : 'flex-1 p-3 pb-24 sm:p-5 sm:pb-24 lg:p-6'
          }
        >
          {isSuperAdmin ? (
            <SuperAdminView
              adminEmail={currentUserEmail || SUPER_ADMIN_EMAIL}
              currentStoreId={null}
              onShowToast={showToast}
            />
          ) : !store || !activeStoreId ? (
            <div className="p-8 text-xs text-[#64748B]">Loading storefront...</div>
          ) : isStoreSuspended ? (
            <div className="max-w-lg mx-auto my-8 bg-white border border-[#FECACA] rounded-2xl p-6 space-y-4 shadow-xs">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-xl bg-[#FEF2F2] text-[#DC2626] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold text-[#0F172A]">
                    Workspace Paused
                  </h2>
                  <p className="text-xs text-[#64748B] mt-1 leading-relaxed">
                    Access to <strong className="text-[#0F172A]">{store.storeName}</strong> is currently suspended. Your catalog, orders, and customer history remain safely preserved.
                  </p>
                </div>
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] space-y-1">
                <div>
                  Plan:{' '}
                  <span className="font-semibold text-[#0F172A]">
                    {currentPlanDef.name}
                  </span>{' '}
                  · Status:{' '}
                  <span className="font-semibold text-[#B91C1C]">Suspended</span>
                </div>
                <div>
                  Contact platform support at{' '}
                  <a
                    href={`mailto:${SUPER_ADMIN_EMAIL}?subject=${encodeURIComponent(
                      `Reactivate SocialDesk AI shop: ${store.storeName}`
                    )}`}
                    className="font-semibold text-[#2563EB] hover:underline"
                  >
                    {SUPER_ADMIN_EMAIL}
                  </a>{' '}
                  to reactivate this storefront.
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {isSuperAdmin && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('superadmin')}
                    className="inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-xl bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Open Platform Admin</span>
                  </button>
                )}
                {workspaces.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setAccountMenuOpen(true)}
                    className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] cursor-pointer"
                  >
                    Switch Shop
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void signOutSeller()}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-xs font-semibold text-[#475569] hover:text-[#DC2626] cursor-pointer"
                >
                  Sign out
                </button>
              </div>
            </div>
          ) : (
            <>
              {isOwner &&
                activeTab !== 'superadmin' &&
                !(activeTab === 'inbox' && mobileInboxThreadOpen) &&
                (() => {
                  const subHealth = getSubscriptionHealth(store);
                  if (
                    subHealth.health !== 'expired' &&
                    subHealth.health !== 'past_due'
                  ) {
                    return null;
                  }
                  return (
                    <div className="mb-3 px-3.5 py-2 rounded-xl bg-[#FFFBEB] border border-[#FDE68A] flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                      <div className="text-[#92400E]">
                        <strong className="font-semibold">
                          {currentPlanDef.name} plan renewal needed:
                        </strong>{' '}
                        {subHealth.label}. Renew your plan to avoid workspace interruption.
                      </div>
                      <button
                        type="button"
                        onClick={openBillingTab}
                        className="font-semibold text-[#B45309] hover:text-[#92400E] underline whitespace-nowrap shrink-0 cursor-pointer text-left sm:text-right"
                      >
                        Renew in Plan &amp; Billing
                      </button>
                    </div>
                  );
                })()}

              {!(activeTab === 'inbox' && mobileInboxThreadOpen) && (
                <>
                  <MobileInstallPromptBanner />
                  {pushAlerts.shouldShowPrompt && (
                    <div className="mb-2.5 px-3 py-2.5 rounded-xl bg-white border border-[#E2E8F0] flex items-center justify-between gap-2.5 shadow-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-lg bg-[#EFF6FF] text-[#2563EB] flex items-center justify-center shrink-0">
                          <Bell className="w-4 h-4" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#0F172A] truncate">
                            Enable Push Alerts for DMs &amp; Orders
                          </div>
                          <div className="text-[11px] text-[#64748B] truncate">
                            Get buzzed on your phone the second a shopper messages or checks out
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void pushAlerts.enablePushAlerts()}
                          disabled={pushAlerts.busy}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap cursor-pointer"
                        >
                          {pushAlerts.busy ? '...' : 'Turn On'}
                        </button>
                        <button
                          type="button"
                          onClick={pushAlerts.dismissPrompt}
                          aria-label="Dismiss push notification prompt"
                          className="min-h-[38px] min-w-[38px] inline-flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9] cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}

              {activeTab === 'inbox' && (
                <InboxView
                  storeId={activeStoreId}
                  currentUserUid={currentUserUid}
                  currentUserName={currentUserName}
                  isOwner={isOwner}
                  isDemo={isDemo}
                  demoActions={inboxDemoActions}
                  store={store}
                  teamRoster={teamRoster}
                  conversations={conversations}
                  customers={customers}
                  products={products}
                  orders={orders}
                  checkoutSubmissions={checkoutSubmissions}
                  selectedConversationId={selectedConversationId}
                  onSelectConversation={(id) => {
                    setSelectedConversationId(id);
                    setMobileInboxThreadOpen(true);
                  }}
                  mobileThreadOpen={mobileInboxThreadOpen}
                  onCloseMobileThread={() => setMobileInboxThreadOpen(false)}
                  onSyncComments={!isDemo ? () => void syncPageComments(true) : undefined}
                  syncingComments={syncingComments}
                  commentSyncNotice={commentSyncNotice}
                  onOpenChannelsSetup={
                    isOwner
                      ? () => {
                          setRequestedChannelsSection({ id: 'meta', key: Date.now() });
                          setActiveTab('channels');
                        }
                      : undefined
                  }
                  onOpenSimulator={isDemo ? () => setDemoSimulatorOpen(true) : undefined}
                  onOpenPaymentSetup={
                    isOwner
                      ? () => {
                          setRequestedChannelsSection({ id: 'payment', key: Date.now() });
                          setActiveTab('channels');
                        }
                      : undefined
                  }
                  usage={storeUsage}
                  onOpenBillingTab={isOwner ? openBillingTab : undefined}
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'orders' && (
                <OrdersView
                  storeId={activeStoreId}
                  currentUserUid={currentUserUid}
                  currentUserName={currentUserName}
                  isOwner={isOwner}
                  isDemo={isDemo}
                  demoHandlers={ordersDemoHandlers}
                  onDemoUpdateStore={handleDemoUpdateStore}
                  store={store}
                  teamRoster={teamRoster}
                  orders={orders}
                  products={products}
                  checkoutSubmissions={checkoutSubmissions}
                  conversations={conversations}
                  initialRepFilter={ordersRepFilter}
                  initialStatusFilter={ordersStatusFilter}
                  onOpenCustomerChat={openCustomerInInbox}
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'customers' && (
                <CustomersView
                  storeId={activeStoreId}
                  isOwner={isOwner}
                  isDemo={isDemo}
                  onDemoUpdateCustomer={handleDemoUpdateCustomer}
                  store={store}
                  customers={customers}
                  orders={orders}
                  onOpenCustomerChat={openCustomerInInbox}
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'catalog' && (
                <CatalogView
                  storeId={activeStoreId}
                  isOwner={isOwner}
                  isDemo={isDemo}
                  onDemoSaveProduct={handleDemoSaveProduct}
                  onDemoDeleteProduct={handleDemoDeleteProduct}
                  onDemoStepStock={handleDemoStepStock}
                  store={store}
                  products={products}
                  mediaAssets={mediaAssets}
                  onMediaChanged={() => void refreshMediaAssets()}
                  onOpenPaymentSetup={
                    isOwner
                      ? () => {
                          setRequestedChannelsSection({ id: 'khalti', key: Date.now() });
                          setActiveTab('channels');
                        }
                      : undefined
                  }
                  onOpenChannelSetup={
                    isOwner
                      ? () => {
                          setRequestedChannelsSection({ id: 'meta', key: Date.now() });
                          setActiveTab('channels');
                        }
                      : undefined
                  }
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'dashboard' && isOwner && (
                <AdminDashboardView
                  store={store}
                  currentUserUid={currentUserUid}
                  teamRoster={teamRoster}
                  orders={orders}
                  products={products}
                  conversations={conversations}
                  usage={storeUsage}
                  onInspectRepOrders={(repUid) => {
                    setOrdersRepFilter({ uid: repUid, key: Date.now() });
                    setOrdersStatusFilter({ status: 'all', key: Date.now() });
                    setActiveTab('orders');
                  }}
                  onOpenOrdersTab={(status) => {
                    setOrdersRepFilter({ uid: 'all', key: Date.now() });
                    setOrdersStatusFilter({ status: status || 'all', key: Date.now() });
                    setActiveTab('orders');
                  }}
                  onOpenCatalogTab={() => setActiveTab('catalog')}
                  onOpenInboxTab={() => setActiveTab('inbox')}
                  onOpenBillingTab={openBillingTab}
                />
              )}

              {activeTab === 'team' && isOwner && (
                <TeamView
                  store={store}
                  ownerUid={currentUserUid}
                  invites={invites}
                  isDemo={isDemo}
                  onInvitesChanged={() => void refreshInvites()}
                  teamRoster={teamRoster}
                  conversations={conversations}
                  orders={orders}
                  onOpenBillingTab={openBillingTab}
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'channels' && isOwner && (
                <ChannelsView
                  storeId={activeStoreId}
                  store={store}
                  customers={customers}
                  conversations={conversations}
                  ordersCount={orders.length}
                  checkoutSubmissionsCount={checkoutSubmissions.length}
                  getAutoAssignee={getAutoAssignee}
                  isDemo={isDemo}
                  onDemoUpdateStore={handleDemoUpdateStore}
                  onDemoSimulate={handleDemoSimulate}
                  requestedSection={requestedChannelsSection}
                  onOpenSetupGuide={() => setActiveTab('guide')}
                  onOpenBillingPage={openBillingTab}
                  onChatsCleared={() => {
                    autoRepliedCommentsRef.current.clear();
                    setCommentSyncNotice(null);
                  }}
                  onMessageSimulated={(convId) => {
                    setSelectedConversationId(convId);
                    setMobileInboxThreadOpen(true);
                    setActiveTab('inbox');
                  }}
                  onShowToast={showToast}
                />
              )}

              {activeTab === 'billing' && isOwner && (
                <div className="max-w-4xl mx-auto space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h1 className="font-display text-base sm:text-lg font-semibold text-[#0F172A]">
                        Plan &amp; Billing
                      </h1>
                      <p className="text-xs text-[#64748B] mt-0.5">
                        {store.storeName.trim() || 'Your Store'} · Subscription, usage &amp; upgrades
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => switchToTab('channels')}
                      className="min-h-[40px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#334155] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
                    >
                      Store Settings
                    </button>
                  </div>
                  <BillingSetupTab
                    storeId={activeStoreId}
                    store={store}
                    usage={storeUsage}
                    orders={orders}
                    teamRoster={teamRoster}
                    invites={invites}
                    isDemo={isDemo}
                    onShowToast={showToast}
                  />
                </div>
              )}

              {activeTab === 'guide' && isOwner && (
                <SetupGuideView
                  storeId={activeStoreId}
                  store={store}
                  products={products}
                  invites={invites}
                  onNavigateTab={(tab, section) => {
                    if (tab === 'channels') {
                      setRequestedChannelsSection(
                        section ? { id: section, key: Date.now() } : null
                      );
                    }
                    setActiveTab(tab);
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>

      {/* Mobile Fixed Bottom Tab Bar (Thumb-Zone Optimized) */}
      {!hideMobileBottomNav && (
        <nav
          aria-label="Mobile navigation"
          className="lg:hidden fixed bottom-0 left-0 right-0 z-40 min-h-[60px] pb-[env(safe-area-inset-bottom)] bg-white/95 backdrop-blur-md border-t border-[#E2E8F0]"
        >
          <div className={`h-[60px] grid ${showMobileMoreButton ? 'grid-cols-5' : 'grid-cols-4'} items-center`}>
            {mobilePrimaryTabs.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchToTab(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                    active ? 'text-[#2563EB]' : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-b bg-[#2563EB]"
                    />
                  )}
                  <div className="relative">
                    <Icon className="w-[20px] h-[20px]" />
                    {item.count !== undefined && (
                      <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded bg-[#2563EB] text-white font-mono tabular-nums text-[9px] font-bold flex items-center justify-center">
                        {item.count > 99 ? '99+' : item.count}
                      </span>
                    )}
                  </div>
                  <span
                    className={`text-[10px] tracking-tight whitespace-nowrap ${
                      active ? 'font-semibold' : 'font-medium'
                    }`}
                  >
                    {item.shortLabel}
                  </span>
                </button>
              );
            })}

            {showMobileMoreButton && (
              <button
                type="button"
                onClick={() => setMoreSheetOpen(true)}
                className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 transition-colors ${
                  isMoreTabActive || moreSheetOpen
                    ? 'text-[#2563EB]'
                    : 'text-[#64748B] hover:text-[#0F172A]'
                }`}
              >
                {isMoreTabActive && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 left-1/2 -translate-x-1/2 w-7 h-0.5 rounded-b bg-[#2563EB]"
                  />
                )}
                <div className="relative">
                  <MoreHorizontal className="w-[20px] h-[20px]" />
                  {pendingInvitesCount > 0 && (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-3.5 px-1 rounded bg-[#D97706] text-white font-mono tabular-nums text-[9px] font-bold flex items-center justify-center">
                      {pendingInvitesCount}
                    </span>
                  )}
                </div>
                <span
                  className={`text-[10px] tracking-tight whitespace-nowrap ${
                    isMoreTabActive ? 'font-semibold' : 'font-medium'
                  }`}
                >
                  More
                </span>
              </button>
            )}
          </div>
        </nav>
      )}

      {/* Profile & Account Popover Menu */}
      {accountMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Profile Menu"
          onClick={() => setAccountMenuOpen(false)}
          className="fixed inset-0 z-50 bg-[#0F172A]/35 lg:bg-transparent flex items-end justify-center lg:items-start lg:justify-end lg:p-4 lg:pt-14"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full lg:w-[300px] bg-white border border-[#E2E8F0] rounded-t-2xl lg:rounded-xl pb-[max(1rem,env(safe-area-inset-bottom))] lg:pb-1.5 max-h-[85dvh] overflow-y-auto shadow-[0_12px_32px_-8px_rgba(15,23,42,0.16)]"
          >
            {/* Mobile Drag Handle */}
            <div className="pt-2.5 pb-1 flex justify-center lg:hidden">
              <div className="w-9 h-1 bg-[#CBD5E1] rounded-full" />
            </div>

            {/* Identity Header */}
            <div className="px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-full bg-[#0F172A] text-white font-display text-xs font-bold flex items-center justify-center select-none overflow-hidden shrink-0">
                  {user?.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={currentUserName}
                      className="w-full h-full object-cover"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    userInitials
                  )}
                </div>

                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#0F172A] truncate leading-tight">
                    {currentUserName}
                  </div>
                  <div className="text-[11px] text-[#64748B] truncate mt-0.5 leading-tight">
                    {currentUserEmail}
                  </div>
                  <div className="text-[11px] text-[#475569] truncate mt-1 leading-tight">
                    {isSuperAdmin
                      ? 'Super Admin · SocialDesk AI'
                      : `${isDemo ? 'Interactive Demo' : isOwner ? 'Shop Owner' : 'Sales Rep'} · ${store?.storeName ?? 'Current Store'}`}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setAccountMenuOpen(false)}
                aria-label="Close profile menu"
                className="lg:hidden min-h-[36px] min-w-[36px] -mr-1.5 flex items-center justify-center rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Mobile App & Push Notification Controls */}
            {!isSuperAdmin && (
              <div className="py-1 border-t border-[#F1F5F9]">
                <PWAInstallButton
                  variant="menu-row"
                  onActionDone={() => setAccountMenuOpen(false)}
                />

                {pushAlerts.supportsNotifications && (
                  <button
                    type="button"
                    disabled={pushAlerts.busy}
                    onClick={() =>
                      void (pushAlerts.pushEnabled
                        ? pushAlerts.disablePushAlerts()
                        : pushAlerts.enablePushAlerts())
                    }
                    className="w-full min-h-[42px] px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 transition-colors flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5">
                      {pushAlerts.pushEnabled ? (
                        <Bell className="w-4 h-4 text-[#2563EB]" />
                      ) : (
                        <BellOff className="w-4 h-4 text-[#64748B]" />
                      )}
                      <span>Push Alerts</span>
                    </span>
                    <span
                      className={`text-[11px] font-semibold ${
                        pushAlerts.pushEnabled
                          ? 'text-[#15803D]'
                          : pushAlerts.permission === 'denied'
                            ? 'text-[#B91C1C]'
                            : 'text-[#2563EB]'
                      }`}
                    >
                      {pushAlerts.pushEnabled
                        ? 'On'
                        : pushAlerts.permission === 'denied'
                          ? 'Blocked'
                          : 'Turn On'}
                    </span>
                  </button>
                )}

                <div className="w-full min-h-[40px] px-4 py-1.5 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={pushAlerts.toggleSound}
                    className="flex items-center gap-2.5 text-xs font-medium text-[#0F172A] hover:text-[#2563EB] cursor-pointer"
                  >
                    {pushAlerts.soundEnabled ? (
                      <Volume2 className="w-4 h-4 text-[#2563EB]" />
                    ) : (
                      <VolumeX className="w-4 h-4 text-[#64748B]" />
                    )}
                    <span>Alert Chime</span>
                  </button>
                  <div className="flex items-center gap-2">
                    {pushAlerts.pushEnabled && (
                      <button
                        type="button"
                        disabled={pushAlerts.busy}
                        onClick={() => void pushAlerts.sendTestPushAlert()}
                        className="text-[11px] font-semibold text-[#2563EB] hover:underline disabled:opacity-50 cursor-pointer"
                      >
                        Test
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={pushAlerts.toggleSound}
                      className={`text-[11px] font-semibold cursor-pointer ${
                        pushAlerts.soundEnabled ? 'text-[#15803D]' : 'text-[#64748B]'
                      }`}
                    >
                      {pushAlerts.soundEnabled ? 'On' : 'Muted'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Storefront Switcher (only shown when multiple shops exist) */}
            {!isSuperAdmin && workspaces.length > 1 && activeStoreId && (
              <div className="py-1.5 border-t border-[#F1F5F9]">
                <div className="px-4 py-1 text-[11px] font-medium text-[#64748B]">
                  Switch Shop
                </div>
                {workspaces.map((ws) => {
                  const selected = ws.storeId === activeStoreId;
                  return (
                    <button
                      key={ws.storeId}
                      type="button"
                      onClick={() => {
                        handleSelectWorkspace(ws.storeId);
                        setAccountMenuOpen(false);
                      }}
                      className={`w-full min-h-[40px] px-4 py-2 flex items-center justify-between gap-2.5 text-left text-xs transition-colors ${
                        selected
                          ? 'text-[#1D4ED8] font-semibold bg-[#F8FAFC]'
                          : 'text-[#0F172A] font-medium hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0 truncate">
                        <Store
                          className={`w-4 h-4 shrink-0 ${
                            selected ? 'text-[#2563EB]' : 'text-[#64748B]'
                          }`}
                        />
                        <span className="truncate">
                          {ws.storeId === store?.id ? store.storeName : ws.storeName}
                        </span>
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        <span className="text-[11px] font-normal text-[#64748B]">
                          {ws.role === 'owner' ? 'Owner' : 'Rep'}
                        </span>
                        {selected && <Check className="w-3.5 h-3.5 text-[#2563EB] stroke-[2.5]" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Plan Summary (Owner only so sales reps stay focused on closing) */}
            {!isSuperAdmin && isOwner && store && (
              <div className="px-4 py-2.5 border-t border-[#F1F5F9] flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-xs font-medium text-[#0F172A] truncate">
                    {currentPlanDef.name} Plan · {formatPlanStatusLabel(store.planStatus)}
                  </div>
                  {currentTrialDays !== null && (
                    <div className="text-[11px] text-[#64748B] tabular-nums mt-0.5">
                      {currentTrialDays > 0 ? `${currentTrialDays} days left in trial` : 'Trial ended'}
                    </div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={openBillingTab}
                  className="text-xs font-semibold text-[#2563EB] hover:text-[#1D4ED8] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Upgrade
                </button>
              </div>
            )}

            {/* Menu Actions */}
            {((!isSuperAdmin && isOwner) || !hasOwnStore) && (
              <div className="py-1 border-t border-[#F1F5F9]">
                {!isSuperAdmin && isOwner && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      setActiveTab('team');
                    }}
                    className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition-colors flex items-center justify-between"
                  >
                    <span className="flex items-center gap-2.5">
                      <Users className="w-4 h-4 text-[#64748B]" />
                      <span>Team &amp; Staff</span>
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {members.length + 1}
                    </span>
                  </button>
                )}

                {!hasOwnStore && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountMenuOpen(false);
                      void handleCreateOwnShop();
                    }}
                    className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-[#2563EB] hover:bg-[#F8FAFC] transition-colors flex items-center gap-2.5"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create My Own Shop</span>
                  </button>
                )}
              </div>
            )}

            <div className="py-1 border-t border-[#F1F5F9]">
              <button
                type="button"
                onClick={() => (isDemo ? exitDemoMode() : void signOutSeller())}
                className="w-full min-h-[40px] px-4 py-2 text-xs font-medium text-[#DC2626] hover:bg-[#FEF2F2] transition-colors flex items-center gap-2.5"
              >
                <LogOut className="w-4 h-4" />
                <span>{isDemo ? 'Exit Demo' : 'Sign out'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Owner / Super Admin More Navigation Bottom Sheet (Mobile) */}
      {showMobileMoreButton && moreSheetOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Shop Management Menu"
          onClick={() => setMoreSheetOpen(false)}
          className="lg:hidden fixed inset-0 z-50 bg-[#0F172A]/45 backdrop-blur-[1px] flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full bg-white border-t border-[#E2E8F0] rounded-t-2xl p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-3"
          >
            <div className="w-10 h-1 bg-[#CBD5E1] rounded-full mx-auto" />
            <div className="flex items-center justify-between">
              <div className="font-display text-sm font-semibold text-[#0F172A]">
                Store Management
              </div>
              <button
                type="button"
                onClick={() => setMoreSheetOpen(false)}
                aria-label="Close management menu"
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-lg text-[#64748B]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-xl overflow-hidden">
              {mobileMoreTabs.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                const subtitle =
                  item.id === 'catalog'
                    ? 'Products, stock & checkout links'
                    : item.id === 'team'
                      ? 'Sales reps & round-robin routing'
                      : item.id === 'channels'
                        ? 'Shop, social, delivery & payments'
                        : item.id === 'superadmin'
                          ? 'Tenant shops, plans, trials & status'
                          : 'Step-by-step store launch guide';
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => switchToTab(item.id)}
                    className={`w-full min-h-[52px] px-4 py-3 flex items-center justify-between gap-3 text-left text-xs font-medium transition-colors ${
                      active ? 'bg-[#EFF6FF] text-[#1D4ED8] font-semibold' : 'bg-white text-[#0F172A] hover:bg-[#F8FAFC]'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="min-w-0">
                        <span className="block truncate">{item.label}</span>
                        <span className="block text-[11px] font-normal text-[#64748B] truncate">
                          {subtitle}
                        </span>
                      </span>
                    </span>
                    {item.count !== undefined && (
                      <span className="font-mono tabular-nums text-[11px] font-semibold shrink-0">
                        {item.count} pending
                      </span>
                    )}
                  </button>
                );
              })}

              {isDemo && (
                <button
                  type="button"
                  onClick={() => {
                    setMoreSheetOpen(false);
                    setDemoSimulatorOpen(true);
                  }}
                  className="w-full min-h-[52px] px-4 py-3 flex items-center gap-3 text-left text-xs font-medium bg-white text-[#0F172A] hover:bg-[#F8FAFC]"
                >
                  <Plus className="w-4 h-4 text-[#2563EB] shrink-0" />
                  <span>
                    <span className="block">Test Incoming DM Simulator</span>
                    <span className="block text-[11px] font-normal text-[#64748B]">
                      Preview AI replies and comment triggers
                    </span>
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {isDemo && store && activeStoreId && (
        <ChannelSimulatorModal
          open={demoSimulatorOpen}
          onClose={() => setDemoSimulatorOpen(false)}
          storeId={activeStoreId}
          store={store}
          customers={customers}
          conversations={conversations}
          getAutoAssignee={getAutoAssignee}
          isDemo
          onDemoSimulate={handleDemoSimulate}
          onMessageSimulated={(convId) => {
            setSelectedConversationId(convId);
            setMobileInboxThreadOpen(true);
            setActiveTab('inbox');
          }}
          onShowToast={showToast}
        />
      )}

      {toast && (
        <div
          role="status"
          className="fixed top-3 right-3 left-3 sm:top-auto sm:bottom-4 sm:right-4 sm:left-auto z-50 px-4 py-2.5 rounded-lg bg-[#0F172A] text-white text-xs font-medium shadow-md text-center sm:text-left"
        >
          {toast}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : '/';

  if (pathname === '/pay') {
    return (
      <ErrorBoundary>
        <PayCheckoutPage />
      </ErrorBoundary>
    );
  }
  if (pathname === '/buy' || /^\/buy\/[^/]+\/[^/]+\/?$/i.test(pathname)) {
    return (
      <ErrorBoundary>
        <ProductCheckoutPage />
      </ErrorBoundary>
    );
  }
  if (/^\/shop\/[^/]+\/?$/i.test(pathname)) {
    return (
      <ErrorBoundary>
        <ShopStorefrontPage />
      </ErrorBoundary>
    );
  }
  if (pathname === '/privacy') {
    return (
      <ErrorBoundary>
        <LegalPage page="privacy" />
      </ErrorBoundary>
    );
  }
  if (pathname === '/terms') {
    return (
      <ErrorBoundary>
        <LegalPage page="terms" />
      </ErrorBoundary>
    );
  }
  if (pathname === '/data-deletion') {
    return (
      <ErrorBoundary>
        <LegalPage page="data-deletion" />
      </ErrorBoundary>
    );
  }

  return (
    <ErrorBoundary>
      <WorkspaceApp />
    </ErrorBoundary>
  );
}
