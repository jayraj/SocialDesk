import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { User } from 'firebase/auth';
import { deleteObject, getDownloadURL, ref as storageRef, uploadBytes } from 'firebase/storage';
import { auth, db, handleFirestoreError, OperationType, storage } from '../firebase';
import {
  computeTrialEndDate,
  consumePendingLaunchPlan,
  DEFAULT_SIGNUP_TRIAL_DAYS,
  DEFAULT_SIGNUP_TRIAL_TIER,
  isSuperAdminEmail,
  isValidPlanStatus,
  isValidPlanTier,
  PLAN_CATALOG,
} from '../config/plans';
import {
  recordSignupAttribution,
  recordStoreUsageIncrement,
} from './platformBillingService';
import { sanitizeColorsList } from '../utils/productColors';
import {
  AiTone,
  AssignmentMode,
  CheckoutSubmission,
  CommentReplyMode,
  Conversation,
  ConversationIntent,
  ConversationStatus,
  CurrencyCode,
  Customer,
  DeliveryZone,
  EsewaEnv,
  Order,
  OrderItem,
  OrderPaymentMethod,
  OrderStatus,
  PlanStatus,
  PlanTier,
  PlatformAdminNote,
  PlatformOnboard,
  Product,
  PublicCatalog,
  PublicCatalogItem,
  PublicStorefront,
  ReplyLanguage,
  SettlementStatus,
  SocialChannel,
  StoreProfile,
  TeamInvite,
  WorkspaceAccess,
} from '../types/socialdesk';
import {
  DEFAULT_DELIVERY_KEYWORDS,
  DEFAULT_DELIVERY_TEMPLATE,
  DEFAULT_GENERAL_KEYWORDS,
  DEFAULT_GENERAL_TEMPLATE,
  DEFAULT_LOCATION_KEYWORDS,
  DEFAULT_LOCATION_TEMPLATE,
  DEFAULT_PRICE_KEYWORDS,
  DEFAULT_PRICE_TEMPLATE,
  normalizeSocialPostId,
} from '../utils/commentAutoReply';
import {
  findMatchingCustomer,
  getCustomerNormalizedPhone,
  isPlaceholderCustomerName,
  normalizeCustomerPhone,
} from '../utils/customerIdentity';
import { sanitizeSafeHttpUrl } from '../utils/paymentQr';
import { clampString } from '../utils/string';

function buildPublicStorefrontPayload(
  storeId: string,
  source: Partial<StoreProfile> & { storeName?: string; currency?: CurrencyCode; shippingFee?: number; shippingPolicy?: string }
): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    ownerId: storeId,
    storeName: clampString(source.storeName ?? '', 80) || 'My Social Shop',
    currency: source.currency ?? 'USD',
    shippingFee: Math.max(0, Math.min(10000, Number(source.shippingFee) || 0)),
    outsideValleyShippingFee: Math.max(
      0,
      Math.min(10000, Number(source.outsideValleyShippingFee ?? source.shippingFee) || 0)
    ),
    freeShippingThreshold: Math.max(
      0,
      Math.min(1000000, Number(source.freeShippingThreshold) || 0)
    ),
    codEnabled: source.codEnabled !== false,
    shippingPolicy: clampString(source.shippingPolicy ?? '', 600),
    shopLocation: clampString(source.shopLocation ?? '', 300),
    shopMapUrl: sanitizeSafeHttpUrl(source.shopMapUrl ?? ''),
    paymentLabel: clampString(source.paymentLabel ?? '', 80),
    paymentLinkUrl: sanitizeSafeHttpUrl(source.paymentLinkUrl ?? ''),
    paymentQrPayload: clampString(source.paymentQrPayload ?? '', 600),
    paymentInstructions: clampString(source.paymentInstructions ?? '', 300),
    esewaEnabled: Boolean(source.esewaEnabled),
    esewaEnv: source.esewaEnv === 'live' ? 'live' : 'sandbox',
    esewaProductCode: clampString(source.esewaProductCode ?? '', 80),
    khaltiEnabled: Boolean(source.khaltiEnabled),
    khaltiEnv: source.khaltiEnv === 'live' ? 'live' : 'sandbox',
    khaltiPublicKey: clampString(source.khaltiPublicKey ?? '', 120),
    updatedAt: serverTimestamp(),
  };
  return payload;
}

export async function syncPublicStorefront(
  storeId: string,
  source: Partial<StoreProfile> & { storeName?: string; currency?: CurrencyCode; shippingFee?: number; shippingPolicy?: string }
): Promise<boolean> {
  const path = `stores/${storeId}/public/storefront`;
  try {
    await setDoc(
      doc(db, 'stores', storeId, 'public', 'storefront'),
      buildPublicStorefrontPayload(storeId, source)
    );
    return true;
  } catch (err) {
    console.warn(`[syncPublicStorefront] Non-fatal sync warning for ${path}:`, err);
    return false;
  }
}

function buildPublicCatalogItems(products: Product[]): PublicCatalogItem[] {
  return products
    .filter((p) => p.active)
    .slice(0, 100)
    .map((p) => {
      const safeImage = sanitizeSafeHttpUrl(p.imageUrl ?? '', 600);
      const cleanColors = sanitizeColorsList(p.colors);
      const item: PublicCatalogItem = {
        id: clampString(p.id, 128),
        sku: clampString(p.sku ?? '', 40),
        name: clampString(p.name ?? '', 120) || 'Product',
        price: Math.max(0, Number(p.price) || 0),
        stock: Math.max(0, Math.floor(Number(p.stock) || 0)),
        variants: Array.isArray(p.variants)
          ? p.variants.map((v) => clampString(v, 40)).filter(Boolean).slice(0, 20)
          : [],
        description: clampString(p.description ?? '', 240),
        active: Boolean(p.active),
      };
      if (cleanColors.length > 0) {
        item.colors = cleanColors;
      }
      if (safeImage) {
        item.imageUrl = safeImage;
      }
      return item;
    });
}

export function buildPublicCatalogSignature(
  storeName: string,
  currency: CurrencyCode,
  products: Product[]
): string {
  const cleanName = clampString(storeName, 80) || 'My Social Shop';
  const items = buildPublicCatalogItems(products);
  return JSON.stringify({ storeName: cleanName, currency, items });
}

export async function syncPublicCatalog(
  storeId: string,
  products: Product[],
  storeName: string,
  currency: CurrencyCode
): Promise<boolean> {
  const path = `stores/${storeId}/public/catalog`;
  try {
    await setDoc(doc(db, 'stores', storeId, 'public', 'catalog'), {
      ownerId: storeId,
      storeName: clampString(storeName, 80) || 'My Social Shop',
      currency,
      items: buildPublicCatalogItems(products),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (err) {
    console.warn(`[syncPublicCatalog] Non-fatal sync warning for ${path}:`, err);
    return false;
  }
}

export async function ensurePublicStorefrontSynced(store: StoreProfile): Promise<void> {
  try {
    const pubRef = doc(db, 'stores', store.id, 'public', 'storefront');
    const snap = await getDoc(pubRef);
    if (!snap.exists()) {
      await syncPublicStorefront(store.id, store);
      return;
    }
    const existing = snap.data() as Partial<PublicStorefront>;
    const needsUpdate =
      existing.storeName !== (clampString(store.storeName, 80) || 'My Social Shop') ||
      existing.currency !== store.currency ||
      Number(existing.shippingFee ?? 0) !== Math.max(0, Math.min(10000, Number(store.shippingFee) || 0)) ||
      Number(existing.outsideValleyShippingFee ?? existing.shippingFee ?? 0) !==
        Math.max(0, Math.min(10000, Number(store.outsideValleyShippingFee ?? store.shippingFee) || 0)) ||
      Number(existing.freeShippingThreshold ?? 0) !==
        Math.max(0, Math.min(1000000, Number(store.freeShippingThreshold) || 0)) ||
      Boolean(existing.codEnabled ?? true) !== Boolean(store.codEnabled !== false) ||
      (existing.shippingPolicy ?? '') !== clampString(store.shippingPolicy, 600) ||
      (existing.shopLocation ?? '') !== clampString(store.shopLocation ?? '', 300) ||
      (existing.shopMapUrl ?? '') !== sanitizeSafeHttpUrl(store.shopMapUrl ?? '') ||
      (existing.paymentLabel ?? '') !== clampString(store.paymentLabel ?? '', 80) ||
      (existing.paymentLinkUrl ?? '') !== sanitizeSafeHttpUrl(store.paymentLinkUrl ?? '') ||
      (existing.paymentQrPayload ?? '') !== clampString(store.paymentQrPayload ?? '', 600) ||
      (existing.paymentInstructions ?? '') !== clampString(store.paymentInstructions ?? '', 300) ||
      Boolean(existing.esewaEnabled) !== Boolean(store.esewaEnabled) ||
      (existing.esewaEnv ?? 'sandbox') !== (store.esewaEnv === 'live' ? 'live' : 'sandbox') ||
      (existing.esewaProductCode ?? '') !== clampString(store.esewaProductCode ?? '', 80) ||
      Boolean(existing.khaltiEnabled) !== Boolean(store.khaltiEnabled) ||
      (existing.khaltiEnv ?? 'sandbox') !== (store.khaltiEnv === 'live' ? 'live' : 'sandbox') ||
      (existing.khaltiPublicKey ?? '') !== clampString(store.khaltiPublicKey ?? '', 120);
    if (needsUpdate) {
      await syncPublicStorefront(store.id, store);
    }
  } catch {
    // Non-fatal sync helper
  }
}

async function backfillStoreOwnerMetadataIfMissing(
  user: User,
  storeRef: ReturnType<typeof doc>,
  data: Omit<StoreProfile, 'id'>
): Promise<Omit<StoreProfile, 'id'>> {
  const emailLower = (user.email ?? '').trim().toLowerCase();
  const displayName = clampString(user.displayName ?? '', 80);
  const needsEmail = Boolean(emailLower && !data.ownerEmail);
  const needsName = Boolean(displayName && !data.ownerDisplayName);
  if (!needsEmail && !needsName) {
    return data;
  }
  try {
    await updateDoc(storeRef, {
      ownerEmail: emailLower || data.ownerEmail || '',
      ownerDisplayName: displayName || data.ownerDisplayName || '',
      updatedAt: serverTimestamp(),
    });
    return {
      ...data,
      ownerEmail: emailLower || data.ownerEmail || '',
      ownerDisplayName: displayName || data.ownerDisplayName || '',
    };
  } catch {
    return data;
  }
}

export async function ensureStoreProfile(
  user: User,
  preferredPlan?: PlanTier | null
): Promise<StoreProfile> {
  const path = `stores/${user.uid}`;
  const storeRef = doc(db, 'stores', user.uid);
  try {
    const snap = await getDoc(storeRef);
    if (snap.exists()) {
      const updated = await backfillStoreOwnerMetadataIfMissing(
        user,
        storeRef,
        snap.data() as Omit<StoreProfile, 'id'>
      );
      return { id: snap.id, ...updated };
    }

    const ownerEmail = (user.email ?? '').trim().toLowerCase();
    let pendingOnboard: PlatformOnboard | null = null;
    if (user.emailVerified && ownerEmail) {
      try {
        const onboardSnap = await getDocs(
          query(
            collection(db, 'platformOnboards'),
            where('ownerEmail', '==', ownerEmail),
            limit(5)
          )
        );
        const match = onboardSnap.docs
          .map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PlatformOnboard, 'id'>),
          }))
          .find((o) => o.status === 'pending');
        if (match) {
          pendingOnboard = match;
        }
      } catch (onboardErr) {
        console.warn('[ensureStoreProfile] platformOnboards lookup failed; falling back to self-serve trial:', onboardErr);
        // Non-fatal fallback to standard self-serve onboarding
      }
    }

    const requestedLaunchPlan = preferredPlan && isValidPlanTier(preferredPlan)
      ? preferredPlan
      : consumePendingLaunchPlan();

    const chosenTier: PlanTier = pendingOnboard
      ? (isValidPlanTier(pendingOnboard.planTier) ? pendingOnboard.planTier : 'starter')
      : requestedLaunchPlan === 'starter'
        ? 'starter'
        : DEFAULT_SIGNUP_TRIAL_TIER;
    const chosenPlanDef = PLAN_CATALOG[chosenTier];
    const initialStatus: PlanStatus = pendingOnboard
      ? pendingOnboard.planStatus === 'trialing'
        ? 'trialing'
        : 'active'
      : chosenTier === 'growth'
        ? 'trialing'
        : 'active';
    const trialEndsAt = pendingOnboard
      ? (pendingOnboard.trialEndsAt ?? null)
      : chosenTier === 'growth'
        ? Timestamp.fromDate(
            computeTrialEndDate(chosenPlanDef.trialDays || DEFAULT_SIGNUP_TRIAL_DAYS)
          )
        : null;
    const planExpiresAt = pendingOnboard ? (pendingOnboard.planExpiresAt ?? null) : null;
    const ownerDisplayName = clampString(
      pendingOnboard?.ownerName || user.displayName || '',
      80
    );
    const storeCurrency: CurrencyCode = pendingOnboard?.currency ?? 'USD';
    const defaultShippingFee = storeCurrency === 'NPR' ? 100 : storeCurrency === 'INR' ? 60 : 5;
    const defaultOutsideFee = storeCurrency === 'NPR' ? 150 : storeCurrency === 'INR' ? 90 : 8;
    const defaultShippingPolicy =
      storeCurrency === 'NPR'
        ? 'Orders dispatch within 24 hours across Kathmandu Valley & major cities. Cash on delivery, eSewa, Khalti, or bank QR accepted.'
        : 'Orders ship within 24 hours via local courier. Free delivery on qualifying orders. Cash on delivery or bank transfer accepted.';

    const storeName =
      clampString(
        pendingOnboard?.shopName ||
          (user.displayName ? `${user.displayName.split(' ')[0]}'s Studio Shop` : 'My Social Shop'),
        80
      ) || 'My Social Shop';
    const defaultExtras = {
      shippingFee: defaultShippingFee,
      outsideValleyShippingFee: defaultOutsideFee,
      codEnabled: true,
      shippingPolicy: defaultShippingPolicy,
      shopLocation: '',
      shopMapUrl: '',
      aiTone: 'friendly' as AiTone,
      replyLanguage: 'auto' as ReplyLanguage,
      commentTriggerEnabled: true,
      commentReplyMode: 'private_dm' as CommentReplyMode,
      commentKeywords: [...DEFAULT_GENERAL_KEYWORDS],
      commentAutoReplyTemplate: DEFAULT_GENERAL_TEMPLATE,
      commentPriceKeywords: [...DEFAULT_PRICE_KEYWORDS],
      commentPriceTemplate: DEFAULT_PRICE_TEMPLATE,
      commentDeliveryKeywords: [...DEFAULT_DELIVERY_KEYWORDS],
      commentDeliveryTemplate: DEFAULT_DELIVERY_TEMPLATE,
      commentLocationKeywords: [...DEFAULT_LOCATION_KEYWORDS],
      commentLocationTemplate: DEFAULT_LOCATION_TEMPLATE,
      assignmentMode: 'manual' as AssignmentMode,
      defaultCourier: 'Pathao Parcel',
      dispatcherPhone: '',
    };
    const coreBaseProfile = {
      ownerId: user.uid,
      ownerEmail,
      ownerDisplayName,
      storeName,
      currency: storeCurrency,
      shippingFee: defaultShippingFee,
      outsideValleyShippingFee: defaultOutsideFee,
      codEnabled: true,
      shippingPolicy: defaultShippingPolicy,
      aiTone: 'friendly' as AiTone,
      defaultCourier: 'Pathao Parcel',
      setupCompleted: false,
      sampleSeeded: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    const applyDefaultExtras = async () => {
      try {
        await updateDoc(storeRef, {
          ...defaultExtras,
          updatedAt: serverTimestamp(),
        });
      } catch (extrasErr) {
        console.warn('[ensureStoreProfile] updateDoc defaults warning:', extrasErr);
      }
    };

    let effectiveTier: PlanTier = chosenTier;
    let effectiveStatus: PlanStatus = initialStatus;
    let effectiveTrialEndsAt = trialEndsAt;
    let effectivePlanExpiresAt = planExpiresAt;

    if (chosenTier === 'starter' && initialStatus === 'active') {
      try {
        await setDoc(storeRef, {
          ...coreBaseProfile,
          planTier: 'starter' as PlanTier,
          planStatus: 'active' as PlanStatus,
        });
        await applyDefaultExtras();
      } catch (starterErr) {
        handleFirestoreError(starterErr, OperationType.CREATE, path);
      }
    } else {
      const coreGrantProfile = {
        ...coreBaseProfile,
        planTier: chosenTier,
        planStatus: initialStatus,
        ...(trialEndsAt ? { trialEndsAt } : {}),
        ...(planExpiresAt ? { planExpiresAt } : {}),
        ...(pendingOnboard ? { claimedOnboardId: pendingOnboard.id } : {}),
      };
      try {
        await setDoc(storeRef, coreGrantProfile);
        await applyDefaultExtras();
      } catch (grantErr) {
        if (pendingOnboard) {
          console.warn(
            '[ensureStoreProfile] Onboard grant core create fell back to self-serve trial:',
            grantErr
          );
          effectiveTier = DEFAULT_SIGNUP_TRIAL_TIER;
          effectiveStatus = 'trialing';
          effectiveTrialEndsAt = Timestamp.fromDate(
            computeTrialEndDate(
              PLAN_CATALOG[DEFAULT_SIGNUP_TRIAL_TIER].trialDays || DEFAULT_SIGNUP_TRIAL_DAYS
            )
          );
          effectivePlanExpiresAt = null;
          try {
            await setDoc(storeRef, {
              ...coreBaseProfile,
              planTier: effectiveTier,
              planStatus: effectiveStatus,
              trialEndsAt: effectiveTrialEndsAt,
            });
            await applyDefaultExtras();
          } catch (fallbackErr) {
            handleFirestoreError(fallbackErr, OperationType.CREATE, path);
          }
        } else {
          handleFirestoreError(grantErr, OperationType.CREATE, path);
        }
      }
    }

    // Record immutable signup attribution (UTM / referral) once
    void recordSignupAttribution(user.uid, effectiveTier);

    if (pendingOnboard) {
      try {
        await updateDoc(doc(db, 'platformOnboards', pendingOnboard.id), {
          status: 'claimed',
          claimedStoreId: user.uid,
          claimedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Store already created cleanly; ignore transient claim status write error
      }
    }

    await syncPublicStorefront(user.uid, {
      storeName,
      currency: storeCurrency,
      shippingFee: defaultExtras.shippingFee,
      outsideValleyShippingFee: defaultExtras.outsideValleyShippingFee,
      codEnabled: defaultExtras.codEnabled,
      shippingPolicy: defaultExtras.shippingPolicy,
      shopLocation: defaultExtras.shopLocation,
      shopMapUrl: defaultExtras.shopMapUrl,
    });
    return {
      id: user.uid,
      ownerId: user.uid,
      ownerEmail,
      ownerDisplayName,
      planTier: effectiveTier,
      planStatus: effectiveStatus,
      trialEndsAt: effectiveTrialEndsAt,
      planExpiresAt: effectivePlanExpiresAt,
      storeName,
      currency: storeCurrency,
      shippingFee: defaultExtras.shippingFee,
      outsideValleyShippingFee: defaultExtras.outsideValleyShippingFee,
      codEnabled: defaultExtras.codEnabled,
      shippingPolicy: defaultExtras.shippingPolicy,
      shopLocation: defaultExtras.shopLocation,
      shopMapUrl: defaultExtras.shopMapUrl,
      aiTone: defaultExtras.aiTone,
      replyLanguage: defaultExtras.replyLanguage,
      commentTriggerEnabled: defaultExtras.commentTriggerEnabled,
      commentReplyMode: defaultExtras.commentReplyMode,
      commentKeywords: defaultExtras.commentKeywords,
      commentAutoReplyTemplate: defaultExtras.commentAutoReplyTemplate,
      commentPriceKeywords: defaultExtras.commentPriceKeywords,
      commentPriceTemplate: defaultExtras.commentPriceTemplate,
      commentDeliveryKeywords: defaultExtras.commentDeliveryKeywords,
      commentDeliveryTemplate: defaultExtras.commentDeliveryTemplate,
      commentLocationKeywords: defaultExtras.commentLocationKeywords,
      commentLocationTemplate: defaultExtras.commentLocationTemplate,
      assignmentMode: defaultExtras.assignmentMode,
      defaultCourier: defaultExtras.defaultCourier,
      dispatcherPhone: defaultExtras.dispatcherPhone,
      setupCompleted: false,
      sampleSeeded: false,
    };
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('{"error":')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function resolveUserWorkspaces(user: User): Promise<{
  workspaces: WorkspaceAccess[];
  acceptedShopNames: string[];
}> {
  const emailLower = (user.email ?? '').trim().toLowerCase();
  const workspaces: WorkspaceAccess[] = [];
  const acceptedShopNames: string[] = [];

  // 1. Check existing owned storefront
  const ownStoreRef = doc(db, 'stores', user.uid);
  try {
    const ownSnap = await getDoc(ownStoreRef);
    if (ownSnap.exists()) {
      const data = await backfillStoreOwnerMetadataIfMissing(
        user,
        ownStoreRef,
        ownSnap.data() as Omit<StoreProfile, 'id'>
      );
      workspaces.push({
        storeId: ownSnap.id,
        storeName: data.storeName || 'My Social Shop',
        role: 'owner',
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `stores/${user.uid}`);
  }

  // 2. Find invites addressed to this verified Google email
  if (emailLower) {
    try {
      const invQuery = query(
        collection(db, 'invites'),
        where('email', '==', emailLower),
        limit(20)
      );
      const invSnap = await getDocs(invQuery);

      for (const invDoc of invSnap.docs) {
        const inv = { id: invDoc.id, ...(invDoc.data() as Omit<TeamInvite, 'id'>) };
        if (inv.storeId === user.uid) continue;

        if (inv.status === 'pending') {
          const memberRef = doc(db, 'stores', inv.storeId, 'members', user.uid);
          const batch = writeBatch(db);
          const now = serverTimestamp();

          batch.set(memberRef, {
            ownerId: inv.storeId,
            memberUid: user.uid,
            email: emailLower,
            displayName:
              clampString(user.displayName || inv.displayName || emailLower.split('@')[0], 80) ||
              'Sales Rep',
            role: 'sales_rep',
            inviteId: inv.id,
            createdAt: now,
            updatedAt: now,
          });

          batch.update(doc(db, 'invites', inv.id), {
            status: 'active',
            memberUid: user.uid,
            updatedAt: now,
          });

          await batch.commit();
          acceptedShopNames.push(inv.storeName);
        }

        // Verify active membership exists before adding workspace
        try {
          const memberSnap = await getDoc(doc(db, 'stores', inv.storeId, 'members', user.uid));
          if (memberSnap.exists()) {
            const storeSnap = await getDoc(doc(db, 'stores', inv.storeId));
            const liveName = storeSnap.exists()
              ? ((storeSnap.data() as StoreProfile).storeName || inv.storeName)
              : inv.storeName;

            if (!workspaces.some((w) => w.storeId === inv.storeId)) {
              workspaces.push({
                storeId: inv.storeId,
                storeName: liveName,
                role: 'sales_rep',
              });
            }
          }
        } catch {
          // Membership may have been revoked; skip silently
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'invites');
    }
  }

  // 3. Default standalone shop creation if user has neither owned store nor invites
  if (workspaces.length === 0) {
    const created = await ensureStoreProfile(user);
    workspaces.push({
      storeId: created.id,
      storeName: created.storeName,
      role: 'owner',
    });
  }

  return { workspaces, acceptedShopNames };
}

export async function inviteSalesperson(params: {
  storeId: string;
  storeName: string;
  ownerUid: string;
  email: string;
  displayName: string;
}): Promise<void> {
  const cleanEmail = clampString(params.email, 160).toLowerCase();
  const cleanName = clampString(params.displayName, 80) || cleanEmail.split('@')[0];
  if (!cleanEmail || !cleanEmail.includes('@')) {
    throw new Error('Please enter a valid Google email address.');
  }

  const path = 'invites';
  try {
    const existingQ = query(
      collection(db, 'invites'),
      where('storeId', '==', params.storeId),
      limit(50)
    );
    const existingSnap = await getDocs(existingQ);
    const duplicate = existingSnap.docs.find(
      (d) => ((d.data() as TeamInvite).email ?? '').toLowerCase() === cleanEmail
    );
    if (duplicate) {
      throw new Error(`${cleanEmail} is already on your team list.`);
    }

    const inviteRef = doc(collection(db, 'invites'));
    const now = serverTimestamp();
    await setDoc(inviteRef, {
      storeId: params.storeId,
      storeName: clampString(params.storeName, 80) || 'My Social Shop',
      email: cleanEmail,
      displayName: cleanName,
      role: 'sales_rep',
      status: 'pending',
      invitedByUid: params.ownerUid,
      createdAt: now,
      updatedAt: now,
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('already on your team')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function removeTeamMember(
  storeId: string,
  inviteId: string,
  memberUid?: string
): Promise<void> {
  const path = `invites/${inviteId}`;
  try {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'invites', inviteId));
    if (memberUid) {
      batch.delete(doc(db, 'stores', storeId, 'members', memberUid));
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function updateStoreSettings(
  storeId: string,
  updates: {
    storeName?: string;
    currency?: CurrencyCode;
    shippingFee?: number;
    outsideValleyShippingFee?: number;
    freeShippingThreshold?: number;
    codEnabled?: boolean;
    shippingPolicy?: string;
    shopLocation?: string;
    shopMapUrl?: string;
    panVatNumber?: string;
    aiTone?: AiTone;
    replyLanguage?: ReplyLanguage;
    commentTriggerEnabled?: boolean;
    commentReplyMode?: CommentReplyMode;
    commentKeywords?: string[];
    commentAutoReplyTemplate?: string;
    commentPriceKeywords?: string[];
    commentPriceTemplate?: string;
    commentDeliveryKeywords?: string[];
    commentDeliveryTemplate?: string;
    commentLocationKeywords?: string[];
    commentLocationTemplate?: string;
    assignmentMode?: AssignmentMode;
    paymentLabel?: string;
    paymentLinkUrl?: string;
    paymentQrPayload?: string;
    paymentInstructions?: string;
    esewaEnabled?: boolean;
    esewaEnv?: EsewaEnv;
    esewaProductCode?: string;
    khaltiEnabled?: boolean;
    khaltiEnv?: EsewaEnv;
    khaltiPublicKey?: string;
    khaltiMerchantId?: string;
    defaultCourier?: string;
    dispatcherPhone?: string;
    courierContacts?: Record<string, string>;
    enabledCouriers?: string[];
    pathaoEnabled?: boolean;
    pathaoEnv?: 'sandbox' | 'live';
    pathaoClientId?: string;
    pathaoStoreId?: string;
    pathaoUsername?: string;
    setupCompleted?: boolean;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  const cleanKeywords = (list: string[]) =>
    list
      .map((k) => clampString(k.toLowerCase(), 40))
      .filter(Boolean)
      .slice(0, 20);

  const ALLOWED_CURRENCIES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'INR', 'NPR', 'PHP', 'SGD', 'AUD'];
  const ALLOWED_AI_TONES: AiTone[] = ['friendly', 'concise', 'professional'];
  const ALLOWED_REPLY_LANGUAGES: ReplyLanguage[] = [
    'auto',
    'english',
    'roman_nepali',
    'hinglish',
    'nepali_devanagari',
  ];
  const ALLOWED_COMMENT_MODES: CommentReplyMode[] = ['private_dm', 'public_comment', 'both'];

  const payload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (updates.storeName !== undefined) {
    payload.storeName = clampString(updates.storeName, 80) || 'My Social Shop';
  }
  if (updates.currency !== undefined) {
    payload.currency = ALLOWED_CURRENCIES.includes(updates.currency) ? updates.currency : 'NPR';
  }
  let safeShippingFee = 0;
  if (updates.shippingFee !== undefined) {
    safeShippingFee = Number.isFinite(Number(updates.shippingFee))
      ? Math.max(0, Math.min(10000, Number(updates.shippingFee)))
      : 0;
    payload.shippingFee = safeShippingFee;
  }
  if (updates.shippingPolicy !== undefined) {
    payload.shippingPolicy = clampString(updates.shippingPolicy ?? '', 600);
  }
  if (updates.aiTone !== undefined) {
    payload.aiTone = ALLOWED_AI_TONES.includes(updates.aiTone) ? updates.aiTone : 'friendly';
  }
  if (updates.outsideValleyShippingFee !== undefined) {
    const safeOutsideFee = Number.isFinite(Number(updates.outsideValleyShippingFee))
      ? Math.max(0, Math.min(10000, Number(updates.outsideValleyShippingFee)))
      : safeShippingFee;
    payload.outsideValleyShippingFee = safeOutsideFee;
  }
  if (updates.freeShippingThreshold !== undefined) {
    const safeThreshold = Number.isFinite(Number(updates.freeShippingThreshold))
      ? Math.max(0, Math.min(1000000, Number(updates.freeShippingThreshold)))
      : 0;
    payload.freeShippingThreshold = safeThreshold;
  }
  if (updates.codEnabled !== undefined) {
    payload.codEnabled = Boolean(updates.codEnabled);
  }
  if (updates.shopLocation !== undefined) {
    payload.shopLocation = clampString(updates.shopLocation, 300);
  }
  if (updates.shopMapUrl !== undefined) {
    payload.shopMapUrl = sanitizeSafeHttpUrl(updates.shopMapUrl);
  }
  if (updates.panVatNumber !== undefined) {
    payload.panVatNumber = clampString(updates.panVatNumber, 32);
  }
  if (updates.assignmentMode === 'manual' || updates.assignmentMode === 'round_robin') {
    payload.assignmentMode = updates.assignmentMode;
  }
  if (updates.replyLanguage && ALLOWED_REPLY_LANGUAGES.includes(updates.replyLanguage)) {
    payload.replyLanguage = updates.replyLanguage;
  }
  if (updates.commentTriggerEnabled !== undefined) {
    payload.commentTriggerEnabled = Boolean(updates.commentTriggerEnabled);
  }
  if (updates.commentReplyMode && ALLOWED_COMMENT_MODES.includes(updates.commentReplyMode)) {
    payload.commentReplyMode = updates.commentReplyMode;
  }
  if (updates.commentKeywords !== undefined) {
    payload.commentKeywords = cleanKeywords(updates.commentKeywords);
  }
  if (updates.commentAutoReplyTemplate !== undefined) {
    payload.commentAutoReplyTemplate = clampString(updates.commentAutoReplyTemplate, 500);
  }
  if (updates.commentPriceKeywords !== undefined) {
    payload.commentPriceKeywords = cleanKeywords(updates.commentPriceKeywords);
  }
  if (updates.commentPriceTemplate !== undefined) {
    payload.commentPriceTemplate = clampString(updates.commentPriceTemplate, 500);
  }
  if (updates.commentDeliveryKeywords !== undefined) {
    payload.commentDeliveryKeywords = cleanKeywords(updates.commentDeliveryKeywords);
  }
  if (updates.commentDeliveryTemplate !== undefined) {
    payload.commentDeliveryTemplate = clampString(updates.commentDeliveryTemplate, 500);
  }
  if (updates.commentLocationKeywords !== undefined) {
    payload.commentLocationKeywords = cleanKeywords(updates.commentLocationKeywords);
  }
  if (updates.commentLocationTemplate !== undefined) {
    payload.commentLocationTemplate = clampString(updates.commentLocationTemplate, 500);
  }
  if (updates.paymentLabel !== undefined) {
    payload.paymentLabel = clampString(updates.paymentLabel, 80);
  }
  if (updates.paymentLinkUrl !== undefined) {
    payload.paymentLinkUrl = sanitizeSafeHttpUrl(updates.paymentLinkUrl);
  }
  if (updates.paymentQrPayload !== undefined) {
    payload.paymentQrPayload = clampString(updates.paymentQrPayload, 600);
  }
  if (updates.paymentInstructions !== undefined) {
    payload.paymentInstructions = clampString(updates.paymentInstructions, 300);
  }
  if (updates.esewaEnabled !== undefined) {
    payload.esewaEnabled = Boolean(updates.esewaEnabled);
  }
  if (updates.esewaEnv !== undefined) {
    payload.esewaEnv = updates.esewaEnv === 'live' ? 'live' : 'sandbox';
  }
  if (updates.esewaProductCode !== undefined) {
    payload.esewaProductCode = clampString(updates.esewaProductCode, 80);
  }
  if (updates.khaltiEnabled !== undefined) {
    payload.khaltiEnabled = Boolean(updates.khaltiEnabled);
  }
  if (updates.khaltiEnv !== undefined) {
    payload.khaltiEnv = updates.khaltiEnv === 'live' ? 'live' : 'sandbox';
  }
  if (updates.khaltiPublicKey !== undefined) {
    payload.khaltiPublicKey = clampString(updates.khaltiPublicKey, 120);
  }
  if (updates.khaltiMerchantId !== undefined) {
    payload.khaltiMerchantId = clampString(updates.khaltiMerchantId, 80);
  }
  if (updates.defaultCourier !== undefined) {
    payload.defaultCourier = clampString(updates.defaultCourier, 80);
  }
  if (updates.dispatcherPhone !== undefined) {
    payload.dispatcherPhone = clampString(updates.dispatcherPhone, 32);
  }
  if (updates.courierContacts !== undefined) {
    const cleanContacts: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(updates.courierContacts)) {
      const cleanKey = clampString(rawKey, 80);
      const cleanVal = typeof rawVal === 'string' ? rawVal.trim().slice(0, 400) : '';
      if (cleanKey && cleanVal) {
        cleanContacts[cleanKey] = cleanVal;
      }
      if (Object.keys(cleanContacts).length >= 12) break;
    }
    payload.courierContacts = cleanContacts;
  }
  if (updates.enabledCouriers !== undefined) {
    const deduped: string[] = [];
    for (const raw of updates.enabledCouriers) {
      const clean = clampString(raw, 80);
      if (clean && !deduped.some((c) => c.toLowerCase() === clean.toLowerCase())) {
        deduped.push(clean);
      }
      if (deduped.length >= 12) break;
    }
    payload.enabledCouriers = deduped;
  }
  if (updates.pathaoEnabled !== undefined) {
    payload.pathaoEnabled = Boolean(updates.pathaoEnabled);
  }
  if (updates.pathaoEnv !== undefined) {
    payload.pathaoEnv = updates.pathaoEnv === 'live' ? 'live' : 'sandbox';
  }
  if (updates.pathaoClientId !== undefined) {
    payload.pathaoClientId = clampString(updates.pathaoClientId, 80);
  }
  if (updates.pathaoStoreId !== undefined) {
    payload.pathaoStoreId = clampString(updates.pathaoStoreId, 80);
  }
  if (updates.pathaoUsername !== undefined) {
    payload.pathaoUsername = clampString(updates.pathaoUsername, 160);
  }
  if (updates.setupCompleted !== undefined) {
    payload.setupCompleted = Boolean(updates.setupCompleted);
  }

  const storeRef = doc(db, 'stores', storeId);
  const currentUser = auth.currentUser;
  let tokenVerified: boolean | null = null;
  if (currentUser) {
    try {
      const tokenRes = await currentUser.getIdTokenResult();
      tokenVerified = tokenRes.claims?.email_verified === true;
      if (!tokenVerified && currentUser.emailVerified) {
        await currentUser.getIdToken(true);
        const refreshed = await currentUser.getIdTokenResult();
        tokenVerified = refreshed.claims?.email_verified === true;
      }
    } catch {
      // Non-fatal token inspection
    }
  }

  try {
    try {
      await updateDoc(storeRef, payload);
    } catch (firstErr) {
      const code = (firstErr as { code?: string })?.code ?? '';
      const msg = firstErr instanceof Error ? firstErr.message.toLowerCase() : '';
      const isPerm = code === 'permission-denied' || msg.includes('insufficient permissions');
      if (isPerm && currentUser) {
        await currentUser.getIdToken(true).catch(() => undefined);
        const refreshed = await currentUser.getIdTokenResult().catch(() => null);
        if (refreshed) {
          tokenVerified = refreshed.claims?.email_verified === true;
        }
        await updateDoc(storeRef, payload);
      } else {
        throw firstErr;
      }
    }
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const enrichedErr = new Error(
      `${rawMsg} [keys=${Object.keys(payload).join(',')}; tokenVerified=${String(tokenVerified)}]`
    );
    handleFirestoreError(enrichedErr, OperationType.UPDATE, path);
  }

  try {
    const updatedSnap = await getDoc(storeRef);
    if (updatedSnap.exists()) {
      await syncPublicStorefront(storeId, updatedSnap.data() as StoreProfile);
    } else if (updates.storeName) {
      await syncPublicStorefront(storeId, updates);
    }
  } catch {
    // Store settings update already succeeded; public storefront sync can retry later
  }
}

export async function updateStoreMetaConnection(
  storeId: string,
  meta: {
    metaPageId: string;
    metaPageName: string;
    metaIgUsername: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      metaPageId: clampString(meta.metaPageId, 80),
      metaPageName: clampString(meta.metaPageName, 120),
      metaIgUsername: clampString(meta.metaIgUsername, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedMetaConnection(
  storeId: string,
  pageId: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', 'meta'), {
      ownerId: storeId,
      pageId: clampString(pageId, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedMetaConnection(
  storeId: string
): Promise<{ pageId: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', 'meta'));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      pageId: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedMetaConnection(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', 'meta'));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function updateStoreWhatsAppConnection(
  storeId: string,
  wa: {
    waPhoneNumberId: string;
    waDisplayPhone: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      waPhoneNumberId: clampString(wa.waPhoneNumberId, 80),
      waDisplayPhone: clampString(wa.waDisplayPhone, 32),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedWhatsAppConnection(
  storeId: string,
  phoneNumberId: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', 'whatsapp'), {
      ownerId: storeId,
      pageId: clampString(phoneNumberId, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedWhatsAppConnection(
  storeId: string
): Promise<{ phoneNumberId: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', 'whatsapp'));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      phoneNumberId: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedWhatsAppConnection(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', 'whatsapp'));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function updateStoreEsewaSettings(
  storeId: string,
  esewa: {
    esewaEnabled: boolean;
    esewaEnv: EsewaEnv;
    esewaProductCode: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      esewaEnabled: Boolean(esewa.esewaEnabled),
      esewaEnv: esewa.esewaEnv === 'live' ? 'live' : 'sandbox',
      esewaProductCode: clampString(esewa.esewaProductCode, 80),
      updatedAt: serverTimestamp(),
    });
    const updatedSnap = await getDoc(doc(db, 'stores', storeId));
    if (updatedSnap.exists()) {
      await syncPublicStorefront(storeId, updatedSnap.data() as StoreProfile);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedEsewaConnection(
  storeId: string,
  productCode: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', 'esewa'), {
      ownerId: storeId,
      pageId: clampString(productCode, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedEsewaConnection(
  storeId: string
): Promise<{ productCode: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', 'esewa'));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      productCode: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedEsewaConnection(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', 'esewa'));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function updateStoreKhaltiSettings(
  storeId: string,
  khalti: {
    khaltiEnabled: boolean;
    khaltiEnv: EsewaEnv;
    khaltiPublicKey?: string;
    khaltiMerchantId?: string;
  }
): Promise<{ synced: boolean }> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      khaltiEnabled: Boolean(khalti.khaltiEnabled),
      khaltiEnv: khalti.khaltiEnv === 'live' ? 'live' : 'sandbox',
      khaltiPublicKey: clampString(khalti.khaltiPublicKey ?? '', 120),
      khaltiMerchantId: clampString(khalti.khaltiMerchantId ?? '', 80),
      updatedAt: serverTimestamp(),
    });
    const updatedSnap = await getDoc(doc(db, 'stores', storeId));
    if (updatedSnap.exists()) {
      const synced = await syncPublicStorefront(storeId, updatedSnap.data() as StoreProfile);
      return { synced };
    }
    const synced = await syncPublicStorefront(storeId, khalti);
    return { synced };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedKhaltiConnection(
  storeId: string,
  merchantLabel: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', 'khalti'), {
      ownerId: storeId,
      pageId: clampString(merchantLabel, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedKhaltiConnection(
  storeId: string
): Promise<{ merchantLabel: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', 'khalti'));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      merchantLabel: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedKhaltiConnection(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', 'khalti'));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function updateStorePathaoSettings(
  storeId: string,
  pathao: {
    pathaoEnabled: boolean;
    pathaoEnv: 'sandbox' | 'live';
    pathaoClientId?: string;
    pathaoStoreId?: string;
    pathaoUsername?: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      pathaoEnabled: Boolean(pathao.pathaoEnabled),
      pathaoEnv: pathao.pathaoEnv === 'live' ? 'live' : 'sandbox',
      pathaoClientId: clampString(pathao.pathaoClientId ?? '', 80),
      pathaoStoreId: clampString(pathao.pathaoStoreId ?? '', 80),
      pathaoUsername: clampString(pathao.pathaoUsername ?? '', 160),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedPathaoConnection(
  storeId: string,
  clientLabel: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', 'pathao'), {
      ownerId: storeId,
      pageId: clampString(clientLabel, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedPathaoConnection(
  storeId: string
): Promise<{ clientLabel: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', 'pathao'));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      clientLabel: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedPathaoConnection(storeId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', 'pathao'));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function updateStoreNcmSettings(
  storeId: string,
  ncm: {
    ncmEnabled: boolean;
    ncmEnv: 'sandbox' | 'live';
    ncmBranchName?: string;
    ncmBranchCode?: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      ncmEnabled: Boolean(ncm.ncmEnabled),
      ncmEnv: ncm.ncmEnv === 'live' ? 'live' : 'sandbox',
      ncmBranchName: clampString(ncm.ncmBranchName ?? '', 120),
      ncmBranchCode: clampString(ncm.ncmBranchCode ?? '', 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateStoreUpayaSettings(
  storeId: string,
  upaya: {
    upayaEnabled: boolean;
    upayaEnv: 'sandbox' | 'live';
    upayaConnectedLabel?: string;
  }
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      upayaEnabled: Boolean(upaya.upayaEnabled),
      upayaEnv: upaya.upayaEnv === 'live' ? 'live' : 'sandbox',
      upayaConnectedLabel: clampString(upaya.upayaConnectedLabel ?? '', 120),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveStoreSealedCourierConnection(
  storeId: string,
  provider: 'pathao' | 'ncm' | 'upaya',
  label: string,
  sealedToken: string
): Promise<void> {
  const cleanSealed = sealedToken.trim();
  if (!cleanSealed || cleanSealed.length > 4000) return;
  try {
    await setDoc(doc(db, 'stores', storeId, 'integrations', provider), {
      ownerId: storeId,
      pageId: clampString(label, 80),
      sealedToken: cleanSealed,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if non-owner tries or transient failure
  }
}

export async function loadStoreSealedCourierConnection(
  storeId: string,
  provider: 'pathao' | 'ncm' | 'upaya'
): Promise<{ label: string; sealedToken: string } | null> {
  try {
    const snap = await getDoc(doc(db, 'stores', storeId, 'integrations', provider));
    if (!snap.exists()) return null;
    const data = snap.data() as { pageId?: string; sealedToken?: string };
    if (!data?.sealedToken) return null;
    return {
      label: data.pageId ?? '',
      sealedToken: data.sealedToken,
    };
  } catch {
    return null;
  }
}

export async function clearStoreSealedCourierConnection(
  storeId: string,
  provider: 'pathao' | 'ncm' | 'upaya'
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'integrations', provider));
  } catch {
    // Ignore if doc does not exist
  }
}

export async function saveMediaAssetRecord(
  storeId: string,
  asset: {
    url: string;
    label: string;
    storagePath?: string;
    source: 'firebase_storage' | 'server_media' | 'external_url';
  }
): Promise<string | null> {
  const safeUrl = sanitizeSafeHttpUrl(asset.url).slice(0, 1500);
  if (!safeUrl) return null;
  const assetRef = doc(collection(db, 'stores', storeId, 'media'));
  const path = `stores/${storeId}/media/${assetRef.id}`;
  try {
    await setDoc(assetRef, {
      ownerId: storeId,
      url: safeUrl,
      label: clampString(asset.label || 'Product photo', 120) || 'Product photo',
      ...(asset.storagePath ? { storagePath: clampString(asset.storagePath, 300) } : {}),
      source: asset.source,
      createdAt: serverTimestamp(),
    });
    return assetRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteMediaAssetRecord(
  storeId: string,
  mediaId: string,
  storagePath?: string
): Promise<void> {
  const path = `stores/${storeId}/media/${mediaId}`;
  try {
    if (storagePath && storagePath.startsWith(`stores/${storeId}/media/`)) {
      try {
        await deleteObject(storageRef(storage, storagePath));
      } catch {
        // Ignore if already deleted or managed via server media
      }
    }
    await deleteDoc(doc(db, 'stores', storeId, 'media', mediaId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function uploadStoreMediaFile(
  storeId: string,
  dataUrl: string,
  fileName: string
): Promise<{
  url: string;
  storagePath?: string;
  source: 'firebase_storage' | 'server_media';
  provider?: 'cloudinary' | 'local_disk';
}> {
  const match = dataUrl
    .trim()
    .match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) {
    throw new Error('Unsupported image format. Please upload PNG, JPG, WEBP, or GIF.');
  }
  const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const ext =
    mime === 'image/png'
      ? 'png'
      : mime === 'image/webp'
        ? 'webp'
        : mime === 'image/gif'
          ? 'gif'
          : 'jpg';

  const bin = atob(match[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) {
    throw new Error('Image file must be under 5 MB.');
  }

  // Primary: upload to persistent Firebase Cloud Storage bucket
  try {
    const uniqueName =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const objectPath = `stores/${storeId}/media/${uniqueName}.${ext}`;
    const objectRef = storageRef(storage, objectPath);
    await uploadBytes(objectRef, bytes, { contentType: mime });
    const downloadUrl = await getDownloadURL(objectRef);
    return {
      url: downloadUrl,
      storagePath: objectPath,
      source: 'firebase_storage',
    };
  } catch {
    // Graceful fallback to server /api/media/upload if Storage bucket rules are not provisioned
    const token = await auth.currentUser?.getIdToken();
    if (!token) {
      throw new Error('Sign in again to upload product images.');
    }
    const res = await fetch('/api/media/upload', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        storeId,
        imageDataUrl: dataUrl,
        filename: fileName,
      }),
    });
    const data = (await res.json()) as {
      ok?: boolean;
      url?: string;
      provider?: 'cloudinary' | 'local_disk';
      error?: string;
    };
    if (!res.ok || !data.ok || !data.url) {
      throw new Error(data.error || 'Could not upload product image.');
    }
    return {
      url: data.url,
      source: 'server_media',
      provider: data.provider,
    };
  }
}

export interface FacebookPagePhotoPost {
  id: string;
  pageId: string;
  pageName: string;
  message: string;
  imageUrl: string;
  createdTime: string;
  permalinkUrl: string;
}

export async function fetchConnectedFacebookPagePosts(
  storeId: string
): Promise<FacebookPagePhotoPost[]> {
  const token = await auth.currentUser?.getIdToken();
  if (!token) {
    throw new Error('Sign in again to load Facebook Page posts.');
  }

  let res = await fetch(
    `/api/channels/meta/page-posts?storeId=${encodeURIComponent(storeId)}`,
    {
      headers: { Authorization: `Bearer ${token}` },
      credentials: 'include',
    }
  );

  if (res.status === 400) {
    const saved = await loadStoreSealedMetaConnection(storeId).catch(() => null);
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
        res = await fetch(
          `/api/channels/meta/page-posts?storeId=${encodeURIComponent(storeId)}`,
          {
            headers: { Authorization: `Bearer ${token}` },
            credentials: 'include',
          }
        );
      }
    }
  }

  const data = (await res.json()) as {
    ok?: boolean;
    posts?: FacebookPagePhotoPost[];
    error?: string;
  };
  if (!res.ok || !data.ok) {
    throw new Error(data.error || 'Could not load Facebook Page posts.');
  }
  return Array.isArray(data.posts) ? data.posts : [];
}

export async function markStoreSetupCompleted(storeId: string): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      setupCompleted: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function seedSampleStorefront(storeId: string): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    const storeRef = doc(db, 'stores', storeId);
    const storeSnap = await getDoc(storeRef);
    if (!storeSnap.exists()) {
      return;
    }

    // Check if sample data already exists to be completely idempotent and prevent message overwrite collisions
    const sampleProductSnap = await getDoc(
      doc(db, 'stores', storeId, 'products', 'prod-linen-tote')
    );
    if (sampleProductSnap.exists()) {
      await updateDoc(storeRef, {
        sampleSeeded: true,
        updatedAt: serverTimestamp(),
      });
      return;
    }

    const batch = writeBatch(db);
    const now = serverTimestamp();

    batch.update(storeRef, {
      sampleSeeded: true,
      updatedAt: now,
    });

    const products = [
      {
        id: 'prod-linen-tote',
        sku: 'BAG-001',
        name: 'Canvas Everyday Tote',
        price: 38,
        stock: 18,
        variants: ['Standard'],
        colors: ['Beige', 'Charcoal', 'Olive'],
        description: 'Heavyweight 14oz cotton canvas tote with interior zip pocket.',
        active: true,
      },
      {
        id: 'prod-ceramic-mug',
        sku: 'MUG-012',
        name: 'Speckled Stoneware Mug',
        price: 24,
        stock: 26,
        variants: ['320ml'],
        colors: ['Sand', 'Charcoal'],
        description: 'Hand-glazed microwave-safe stoneware coffee mug.',
        active: true,
      },
      {
        id: 'prod-linen-shirt',
        sku: 'APP-044',
        name: 'Relaxed Linen Overshirt',
        price: 64,
        stock: 9,
        variants: ['S', 'M', 'L', 'XL'],
        colors: ['Sand', 'Sage', 'Off White'],
        description: 'Breathable 100% washed linen overshirt in warm sand.',
        active: true,
      },
      {
        id: 'prod-soy-candle',
        sku: 'HOM-009',
        name: 'Cedar & Bergamot Candle',
        price: 28,
        stock: 0,
        variants: ['220g Amber Jar'],
        colors: [] as string[],
        description: 'Small-batch soy wax candle, 45-hour burn time.',
        active: false,
      },
    ];

    for (const p of products) {
      batch.set(doc(db, 'stores', storeId, 'products', p.id), {
        ownerId: storeId,
        sku: p.sku,
        name: p.name,
        price: p.price,
        stock: p.stock,
        variants: p.variants,
        ...(p.colors && p.colors.length > 0 ? { colors: p.colors } : {}),
        description: p.description,
        active: p.active,
        createdAt: now,
        updatedAt: now,
      });
    }

    const customers = [
      {
        id: 'cust-maya',
        name: 'Maya Lin',
        handle: '@maya.lin.studio',
        channel: 'instagram' as SocialChannel,
        phone: '+1 415-555-0142',
        address: '428 Valencia St, Apt 3B, San Francisco',
        notes: 'Prefers afternoon delivery; repeat IG buyer.',
        orderCount: 1,
        totalSpend: 43,
      },
      {
        id: 'cust-david',
        name: 'David Okafor',
        handle: 'david.okafor.fb',
        channel: 'facebook' as SocialChannel,
        phone: '+1 415-555-0199',
        address: '1120 Oakwood Ave, Oakland',
        notes: 'Asked about bulk gift wrapping.',
        orderCount: 0,
        totalSpend: 0,
      },
      {
        id: 'cust-sara',
        name: 'Sara Patel',
        handle: '@sara.patel',
        channel: 'instagram' as SocialChannel,
        phone: '+1 415-555-0174',
        address: '88 Lakeview Blvd, Daly City',
        notes: 'Usually orders M in shirts.',
        orderCount: 1,
        totalSpend: 64,
      },
    ];

    for (const c of customers) {
      const { id: customerId, ...customerFields } = c;
      batch.set(doc(db, 'stores', storeId, 'customers', customerId), {
        ownerId: storeId,
        ...customerFields,
        createdAt: now,
        updatedAt: now,
      });
    }

    const conversations = [
      {
        id: 'conv-maya',
        customerId: 'cust-maya',
        customerName: 'Maya Lin',
        customerHandle: '@maya.lin.studio',
        channel: 'instagram' as SocialChannel,
        status: 'needs_reply' as ConversationStatus,
        intent: 'price_inquiry' as ConversationIntent,
        lastMessage: 'Hi! Is the Canvas Everyday Tote in Olive still available and how much is shipping?',
        unread: true,
        messages: [
          {
            id: 'msg-m1',
            sender: 'customer',
            text: 'Hi! Is the Canvas Everyday Tote in Olive still available and how much is shipping?',
            aiAssisted: false,
          },
        ],
      },
      {
        id: 'conv-david',
        customerId: 'cust-david',
        customerName: 'David Okafor',
        customerHandle: 'david.okafor.fb',
        channel: 'facebook' as SocialChannel,
        status: 'order_pending' as ConversationStatus,
        intent: 'order_intent' as ConversationIntent,
        lastMessage: 'Great, please book 2 Speckled Stoneware Mugs in Slate for me!',
        unread: true,
        messages: [
          {
            id: 'msg-d1',
            sender: 'customer',
            text: 'Hello! How much are the Speckled Stoneware Mugs?',
            aiAssisted: false,
          },
          {
            id: 'msg-d2',
            sender: 'seller',
            text: 'Hi David! They are $24 each and available in Sand or Slate 320ml.',
            aiAssisted: true,
          },
          {
            id: 'msg-d3',
            sender: 'customer',
            text: 'Great, please book 2 Speckled Stoneware Mugs in Slate for me!',
            aiAssisted: false,
          },
        ],
      },
      {
        id: 'conv-sara',
        customerId: 'cust-sara',
        customerName: 'Sara Patel',
        customerHandle: '@sara.patel',
        channel: 'instagram' as SocialChannel,
        status: 'resolved' as ConversationStatus,
        intent: 'shipping' as ConversationIntent,
        lastMessage: 'Got the Linen Overshirt today, thank you so much!',
        unread: false,
        messages: [
          {
            id: 'msg-s1',
            sender: 'customer',
            text: 'Can I order the Relaxed Linen Overshirt in size M?',
            aiAssisted: false,
          },
          {
            id: 'msg-s2',
            sender: 'seller',
            text: 'Yes! Size M is in stock for $64 with free delivery since your order is over $60.',
            aiAssisted: true,
          },
          {
            id: 'msg-s3',
            sender: 'customer',
            text: 'Got the Linen Overshirt today, thank you so much!',
            aiAssisted: false,
          },
        ],
      },
    ];

    for (const conv of conversations) {
      batch.set(doc(db, 'stores', storeId, 'conversations', conv.id), {
        ownerId: storeId,
        customerId: conv.customerId,
        customerName: conv.customerName,
        customerHandle: conv.customerHandle,
        channel: conv.channel,
        status: conv.status,
        intent: conv.intent,
        lastMessage: conv.lastMessage,
        unread: conv.unread,
        assignedToUid: '',
        assignedToName: '',
        assignedAt: null,
        createdAt: now,
        updatedAt: now,
      });

      for (const m of conv.messages) {
        batch.set(doc(db, 'stores', storeId, 'conversations', conv.id, 'messages', m.id), {
          ownerId: storeId,
          sender: m.sender,
          text: m.text,
          aiAssisted: m.aiAssisted,
          createdAt: now,
        });
      }
    }

    batch.set(doc(db, 'stores', storeId, 'orders', 'ord-1001'), {
      ownerId: storeId,
      orderNumber: 'ORD-1001',
      customerId: 'cust-maya',
      customerName: 'Maya Lin',
      conversationId: 'conv-maya',
      channel: 'instagram',
      items: [
        {
          productId: 'prod-linen-tote',
          productName: 'Canvas Everyday Tote',
          qty: 1,
          unitPrice: 38,
        },
      ],
      subtotal: 38,
      shippingFee: 5,
      total: 43,
      status: 'confirmed',
      shippingAddress: '428 Valencia St, Apt 3B, San Francisco',
      createdAt: now,
      updatedAt: now,
    });

    batch.set(doc(db, 'stores', storeId, 'orders', 'ord-1002'), {
      ownerId: storeId,
      orderNumber: 'ORD-1002',
      customerId: 'cust-sara',
      customerName: 'Sara Patel',
      conversationId: 'conv-sara',
      channel: 'instagram',
      items: [
        {
          productId: 'prod-linen-shirt',
          productName: 'Relaxed Linen Overshirt',
          qty: 1,
          unitPrice: 64,
        },
      ],
      subtotal: 64,
      shippingFee: 0,
      total: 64,
      status: 'shipped',
      shippingAddress: '88 Lakeview Blvd, Daly City',
      createdAt: now,
      updatedAt: now,
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function assignConversation(
  storeId: string,
  conversationId: string,
  assigneeUid: string,
  assigneeName: string
): Promise<void> {
  const path = `stores/${storeId}/conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'conversations', conversationId), {
      assignedToUid: assigneeUid,
      assignedToName: clampString(assigneeName, 80),
      assignedAt: assigneeUid ? serverTimestamp() : null,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function claimConversationAtomically(
  storeId: string,
  conversationId: string,
  actorUid: string,
  actorName: string,
  options?: { forceTakeover?: boolean }
): Promise<
  | { ok: true }
  | { ok: false; claimedByUid: string; claimedByName: string }
> {
  const path = `stores/${storeId}/conversations/${conversationId}`;
  try {
    const convRef = doc(db, 'stores', storeId, 'conversations', conversationId);
    let conflict: { claimedByUid: string; claimedByName: string } | null = null;

    await runTransaction(db, async (transaction) => {
      const snap = await transaction.get(convRef);
      if (!snap.exists()) {
        throw new Error('Conversation no longer exists.');
      }
      const data = snap.data() as { assignedToUid?: string; assignedToName?: string };
      const currentUid = (data.assignedToUid ?? '').trim();
      if (currentUid && currentUid !== actorUid && !options?.forceTakeover) {
        conflict = {
          claimedByUid: currentUid,
          claimedByName: data.assignedToName?.trim() || 'another salesperson',
        };
        return;
      }

      const now = serverTimestamp();
      transaction.update(convRef, {
        assignedToUid: actorUid,
        assignedToName: clampString(actorName, 80) || 'Sales Rep',
        assignedAt: now,
        updatedAt: now,
      });
    });

    if (conflict) {
      return { ok: false, ...(conflict as { claimedByUid: string; claimedByName: string }) };
    }
    return { ok: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function sendSellerReply(
  storeId: string,
  conversationId: string,
  text: string,
  aiAssisted: boolean,
  nextStatus: ConversationStatus = 'resolved',
  actor?: {
    uid: string;
    name: string;
    autoClaimIfUnassigned?: boolean;
    currentAssignedUid?: string;
    keepUnread?: boolean;
  },
  paymentMeta?: {
    paymentUrl?: string;
    paymentQrData?: string;
    orderNumber?: string;
    orderIdToMarkSent?: string;
  }
): Promise<void> {
  const cleanText = clampString(text, 2000);
  if (!cleanText) return;
  const path = `stores/${storeId}/conversations/${conversationId}/messages`;
  try {
    const convRef = doc(db, 'stores', storeId, 'conversations', conversationId);
    const msgRef = doc(collection(db, 'stores', storeId, 'conversations', conversationId, 'messages'));

    await runTransaction(db, async (transaction) => {
      const convSnap = await transaction.get(convRef);
      if (!convSnap.exists()) {
        throw new Error('Conversation no longer exists.');
      }
      const convData = convSnap.data() as {
        assignedToUid?: string;
        assignedToName?: string;
        intent?: ConversationIntent;
      };
      const liveAssignedUid = (convData.assignedToUid ?? '').trim();
      const currentAuthUid = auth.currentUser?.uid;
      const effectiveActorUid = currentAuthUid || actor?.uid;

      if (
        actor?.autoClaimIfUnassigned &&
        liveAssignedUid &&
        effectiveActorUid &&
        liveAssignedUid !== effectiveActorUid
      ) {
        throw new Error(
          `CONVERSATION_OWNED_BY:${convData.assignedToName?.trim() || 'another salesperson'}`
        );
      }

      const now = serverTimestamp();

      const msgPayload: Record<string, unknown> = {
        ownerId: storeId,
        sender: 'seller',
        text: cleanText,
        aiAssisted,
        createdAt: now,
      };
      if (effectiveActorUid) {
        msgPayload.senderUid = effectiveActorUid;
        msgPayload.senderName = clampString(actor?.name ?? '', 80) || (effectiveActorUid === storeId ? 'Store Owner' : 'Sales Rep');
      }
      const safePayUrl = sanitizeSafeHttpUrl(paymentMeta?.paymentUrl, 2000);
      if (safePayUrl) {
        msgPayload.paymentUrl = safePayUrl;
      }
      if (paymentMeta?.paymentQrData?.trim()) {
        msgPayload.paymentQrData = clampString(paymentMeta.paymentQrData, 2000);
      }
      if (paymentMeta?.orderNumber?.trim()) {
        msgPayload.orderNumber = clampString(paymentMeta.orderNumber, 32);
      }
      transaction.set(msgRef, msgPayload);

      const convUpdate: Record<string, unknown> = {
        lastMessage: clampString(cleanText, 400),
        unread: Boolean(actor?.keepUnread),
        status: nextStatus,
        intent: convData.intent ?? 'general',
        updatedAt: now,
      };

      if (actor?.autoClaimIfUnassigned && !liveAssignedUid && effectiveActorUid) {
        convUpdate.assignedToUid = effectiveActorUid;
        convUpdate.assignedToName = clampString(actor?.name ?? '', 80) || (effectiveActorUid === storeId ? 'Store Owner' : 'Sales Rep');
        convUpdate.assignedAt = now;
      }

      transaction.update(convRef, convUpdate);

      if (paymentMeta?.orderIdToMarkSent) {
        transaction.update(doc(db, 'stores', storeId, 'orders', paymentMeta.orderIdToMarkSent), {
          paymentStatus: 'qr_sent',
          paymentLinkSentAt: now,
          updatedAt: now,
        });
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message.startsWith('CONVERSATION_OWNED_BY:')) {
      throw err;
    }
    console.error(`[sendSellerReply] Failed to write reply to ${path}:`, err);
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function markConversationRead(storeId: string, conversationId: string): Promise<void> {
  const path = `stores/${storeId}/conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'conversations', conversationId), {
      unread: false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateConversationState(
  storeId: string,
  conversationId: string,
  status: ConversationStatus,
  intent?: ConversationIntent
): Promise<void> {
  const path = `stores/${storeId}/conversations/${conversationId}`;
  try {
    const payload: Record<string, unknown> = {
      status,
      unread: false,
      updatedAt: serverTimestamp(),
    };
    if (intent) {
      payload.intent = intent;
    }
    await updateDoc(doc(db, 'stores', storeId, 'conversations', conversationId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function upsertConversationPresence(
  storeId: string,
  conversationId: string,
  viewerUid: string,
  viewerName: string,
  state: 'viewing' | 'drafting'
): Promise<void> {
  const path = `stores/${storeId}/conversations/${conversationId}/presence/${viewerUid}`;
  try {
    await setDoc(doc(db, 'stores', storeId, 'conversations', conversationId, 'presence', viewerUid), {
      ownerId: storeId,
      viewerUid,
      viewerName: clampString(viewerName, 80) || 'Sales Rep',
      state,
      lastSeenAt: serverTimestamp(),
    });
  } catch {
    // Non-critical live indicator; avoid crashing UI on transient presence conflict
  }
}

export async function clearConversationPresence(
  storeId: string,
  conversationId: string,
  viewerUid: string
): Promise<void> {
  try {
    await deleteDoc(
      doc(db, 'stores', storeId, 'conversations', conversationId, 'presence', viewerUid)
    );
  } catch {
    // Ignore cleanup errors on unmount
  }
}

export async function simulateInboundCustomerMessage(
  storeId: string,
  params: {
    channel: SocialChannel;
    customerName: string;
    customerHandle: string;
    messageText: string;
    existingCustomerId?: string;
    existingConversationId?: string;
    autoAssignee?: { uid: string; name: string };
  }
): Promise<string> {
  const cleanMsg = clampString(params.messageText, 2000);
  const path = `stores/${storeId}/conversations`;
  try {
    let resolvedCustomerId = params.existingCustomerId ?? '';
    let matchedCustomer: Customer | null = null;

    if (!resolvedCustomerId) {
      const custSnap = await getDocs(
        query(
          collection(db, 'stores', storeId, 'customers'),
          where('ownerId', '==', storeId),
          limit(300)
        )
      );
      const existingCustomers = custSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Customer, 'id'>),
      }));
      const matched = findMatchingCustomer(existingCustomers, {
        name: params.customerName,
        channel: params.channel,
        handle: params.customerHandle,
      });
      if (matched) {
        resolvedCustomerId = matched.customer.id;
        matchedCustomer = matched.customer;
      }
    }

    let resolvedConversationId = params.existingConversationId ?? '';
    let matchedConversation: Conversation | null = null;

    if (!resolvedConversationId && resolvedCustomerId) {
      const convSnap = await getDocs(
        query(
          collection(db, 'stores', storeId, 'conversations'),
          where('ownerId', '==', storeId),
          limit(300)
        )
      );
      const existingConvs = convSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Conversation, 'id'>),
      }));
      const foundConv = existingConvs.find(
        (c) => c.customerId === resolvedCustomerId && c.channel === params.channel
      );
      if (foundConv) {
        resolvedConversationId = foundConv.id;
        matchedConversation = foundConv;
      }
    }

    const batch = writeBatch(db);
    const now = serverTimestamp();

    const shouldCreateCustomer = !resolvedCustomerId;
    const customerId =
      resolvedCustomerId || doc(collection(db, 'stores', storeId, 'customers')).id;
    const shouldCreateConversation = !resolvedConversationId;
    const conversationId =
      resolvedConversationId || doc(collection(db, 'stores', storeId, 'conversations')).id;

    const cleanIncomingName = clampString(params.customerName, 100);
    const cleanIncomingHandle = clampString(params.customerHandle, 80);

    if (shouldCreateCustomer) {
      batch.set(doc(db, 'stores', storeId, 'customers', customerId), {
        ownerId: storeId,
        name: cleanIncomingName || 'New Shopper',
        handle: cleanIncomingHandle || '@shopper',
        channel: params.channel,
        phone: '',
        address: '',
        notes: 'Created from inbound DM',
        orderCount: 0,
        totalSpend: 0,
        createdAt: now,
        updatedAt: now,
      });
    } else if (
      matchedCustomer &&
      cleanIncomingName &&
      !isPlaceholderCustomerName(cleanIncomingName) &&
      isPlaceholderCustomerName(matchedCustomer.name)
    ) {
      batch.update(doc(db, 'stores', storeId, 'customers', customerId), {
        name: cleanIncomingName,
        updatedAt: now,
      });
    }

    if (shouldCreateConversation) {
      batch.set(doc(db, 'stores', storeId, 'conversations', conversationId), {
        ownerId: storeId,
        customerId,
        customerName: cleanIncomingName || matchedCustomer?.name || 'New Shopper',
        customerHandle: cleanIncomingHandle || matchedCustomer?.handle || '@shopper',
        channel: params.channel,
        status: 'needs_reply',
        intent: 'general',
        lastMessage: clampString(cleanMsg, 400),
        unread: true,
        assignedToUid: params.autoAssignee?.uid ?? '',
        assignedToName: clampString(params.autoAssignee?.name ?? '', 80),
        assignedAt: params.autoAssignee?.uid ? now : null,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const updatePayload: Record<string, unknown> = {
        lastMessage: clampString(cleanMsg, 400),
        unread: true,
        status: 'needs_reply',
        updatedAt: now,
      };
      if (
        matchedConversation &&
        cleanIncomingName &&
        !isPlaceholderCustomerName(cleanIncomingName) &&
        isPlaceholderCustomerName(matchedConversation.customerName)
      ) {
        updatePayload.customerName = cleanIncomingName;
      }
      if (params.autoAssignee?.uid && !matchedConversation?.assignedToUid) {
        updatePayload.assignedToUid = params.autoAssignee.uid;
        updatePayload.assignedToName = clampString(params.autoAssignee.name, 80);
        updatePayload.assignedAt = now;
      }
      batch.update(doc(db, 'stores', storeId, 'conversations', conversationId), updatePayload);
    }

    const msgRef = doc(collection(db, 'stores', storeId, 'conversations', conversationId, 'messages'));
    batch.set(msgRef, {
      ownerId: storeId,
      sender: 'customer',
      text: cleanMsg,
      aiAssisted: false,
      createdAt: now,
    });

    await batch.commit();
    return conversationId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function createOrderFromChat(
  storeId: string,
  params: {
    customerId: string;
    customerName: string;
    customerPhone?: string;
    conversationId: string;
    channel: SocialChannel;
    items: OrderItem[];
    shippingFee: number;
    deliveryZone?: DeliveryZone;
    shippingAddress: string;
    paymentMethod?: OrderPaymentMethod;
    createdByUid?: string;
    createdByName?: string;
    assignedToUid?: string;
    assignedToName?: string;
  }
): Promise<string> {
  const path = `stores/${storeId}/orders`;
  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();
    const orderRef = doc(collection(db, 'stores', storeId, 'orders'));
    const orderNum = `ORD-${Math.floor(1000 + Math.random() * 9000)}`;

    const sanitizedItems = params.items.slice(0, 20).map((item) => {
      const cleanSku = clampString(item.sku ?? '', 40);
      const cleanVariant = clampString(item.variant ?? '', 80);
      return {
        productId: item.productId,
        productName: clampString(item.productName, 120) || 'Item',
        ...(cleanSku ? { sku: cleanSku } : {}),
        ...(cleanVariant ? { variant: cleanVariant } : {}),
        qty: Math.max(1, Math.min(1000, Math.round(Number(item.qty) || 1))),
        unitPrice: Math.max(0, Number(item.unitPrice) || 0),
      };
    });

    const subtotal = sanitizedItems.reduce(
      (sum, item) => sum + item.qty * item.unitPrice,
      0
    );
    const shippingFee = Math.max(0, Number(params.shippingFee) || 0);
    const total = subtotal + shippingFee;

    const ownerUid = params.assignedToUid || params.createdByUid || '';
    const ownerName = params.assignedToName || params.createdByName || '';
    const cleanPhone = clampString(params.customerPhone ?? '', 32);
    const cleanAddress = clampString(params.shippingAddress, 300) || 'To be confirmed';
    const paymentMethod: OrderPaymentMethod = params.paymentMethod ?? 'qr_prepaid';
    const deliveryZone: DeliveryZone = params.deliveryZone ?? 'inside_valley';

    const orderPayload: Record<string, unknown> = {
      ownerId: storeId,
      orderNumber: orderNum,
      customerId: params.customerId,
      customerName: clampString(params.customerName, 100) || 'Customer',
      customerPhone: cleanPhone,
      conversationId: params.conversationId,
      channel: params.channel,
      items: sanitizedItems,
      subtotal,
      shippingFee,
      total,
      status: 'pending' as OrderStatus,
      deliveryZone,
      paymentMethod,
      paymentStatus: 'unpaid',
      shippingAddress: cleanAddress,
      createdAt: now,
      updatedAt: now,
    };
    if (params.createdByUid) {
      orderPayload.createdByUid = params.createdByUid;
      orderPayload.createdByName = clampString(params.createdByName ?? 'Sales Rep', 80);
    }
    if (ownerUid) {
      orderPayload.assignedToUid = ownerUid;
      orderPayload.assignedToName = clampString(ownerName || 'Sales Rep', 80);
    }

    batch.set(orderRef, orderPayload);

    const customerUpdate: Record<string, unknown> = {
      orderCount: increment(1),
      totalSpend: increment(total),
      updatedAt: now,
    };
    if (cleanPhone) {
      customerUpdate.phone = cleanPhone;
    }
    if (cleanAddress && cleanAddress !== 'To be confirmed') {
      customerUpdate.address = cleanAddress;
    }
    batch.update(doc(db, 'stores', storeId, 'customers', params.customerId), customerUpdate);

    if (params.conversationId) {
      batch.update(doc(db, 'stores', storeId, 'conversations', params.conversationId), {
        status: 'order_pending',
        unread: false,
        updatedAt: now,
      });
    }

    await batch.commit();
    void recordStoreUsageIncrement(storeId, { ordersCreated: 1 });
    return orderNum;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function assignOrder(
  storeId: string,
  orderId: string,
  assigneeUid: string,
  assigneeName: string
): Promise<void> {
  const path = `stores/${storeId}/orders/${orderId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'orders', orderId), {
      assignedToUid: assigneeUid,
      assignedToName: clampString(assigneeName, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateOrderStatus(
  storeId: string,
  orderId: string,
  status: OrderStatus,
  courierMeta?: {
    courierPartner?: string;
    trackingNumber?: string;
  }
): Promise<{ deductedSummary: string[] }> {
  const path = `stores/${storeId}/orders/${orderId}`;
  try {
    if (status === 'shipped') {
      const deductedSummary: string[] = [];
      await runTransaction(db, async (transaction) => {
        const orderRef = doc(db, 'stores', storeId, 'orders', orderId);
        const orderSnap = await transaction.get(orderRef);
        if (!orderSnap.exists()) {
          throw new Error('Order no longer exists.');
        }
        const orderData = orderSnap.data() as {
          items?: OrderItem[];
          stockDeducted?: boolean;
        };

        const shouldDeduct = !orderData.stockDeducted;
        const items = Array.isArray(orderData.items) ? orderData.items : [];
        const productUpdates: Array<{
          ref: ReturnType<typeof doc>;
          nextStock: number;
          nextActive: boolean;
          productName: string;
        }> = [];

        if (shouldDeduct) {
          const qtyByProductId = new Map<string, number>();
          for (const item of items) {
            if (item.productId) {
              qtyByProductId.set(
                item.productId,
                (qtyByProductId.get(item.productId) ?? 0) + Math.max(1, Math.round(item.qty || 1))
              );
            }
          }

          for (const [productId, deductQty] of qtyByProductId.entries()) {
            const prodRef = doc(db, 'stores', storeId, 'products', productId);
            const prodSnap = await transaction.get(prodRef);
            if (prodSnap.exists()) {
              const pData = prodSnap.data() as { stock?: number; active?: boolean; name?: string };
              const currentStock = Math.max(0, Math.round(Number(pData.stock ?? 0)));
              const nextStock = Math.max(0, currentStock - deductQty);
              const nextActive = nextStock === 0 ? false : Boolean(pData.active);
              productUpdates.push({
                ref: prodRef,
                nextStock,
                nextActive,
                productName: pData.name || 'Item',
              });
            }
          }
        }

        const now = serverTimestamp();
        for (const pu of productUpdates) {
          transaction.update(pu.ref, {
            stock: pu.nextStock,
            active: pu.nextActive,
            updatedAt: now,
          });
          deductedSummary.push(`${pu.productName}: ${pu.nextStock} left`);
        }

        const payload: Record<string, unknown> = {
          status: 'shipped',
          stockDeducted: true,
          shippedAt: now,
          updatedAt: now,
        };
        if (courierMeta?.courierPartner !== undefined) {
          payload.courierPartner = clampString(courierMeta.courierPartner, 80);
        }
        if (courierMeta?.trackingNumber !== undefined) {
          payload.trackingNumber = clampString(courierMeta.trackingNumber, 120);
        }
        transaction.update(orderRef, payload);
      });
      return { deductedSummary };
    }

    const payload: Record<string, unknown> = {
      status,
      updatedAt: serverTimestamp(),
    };
    if (courierMeta?.courierPartner !== undefined) {
      payload.courierPartner = clampString(courierMeta.courierPartner, 80);
    }
    if (courierMeta?.trackingNumber !== undefined) {
      payload.trackingNumber = clampString(courierMeta.trackingNumber, 120);
    }
    await updateDoc(doc(db, 'stores', storeId, 'orders', orderId), payload);
    return { deductedSummary: [] };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function confirmCodOrder(
  storeId: string,
  params: {
    orderId: string;
    actorUid: string;
    actorName: string;
  }
): Promise<{ deductedSummary: string[] }> {
  let activePath = `stores/${storeId}/orders/${params.orderId}`;
  try {
    const deductedSummary: string[] = [];
    const effectiveActorUid = auth.currentUser?.uid || params.actorUid;

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'stores', storeId, 'orders', params.orderId);
      activePath = orderRef.path;
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const orderData = orderSnap.data() as {
        status?: OrderStatus;
        items?: OrderItem[];
        stockDeducted?: boolean;
      };

      if (orderData.status === 'shipped' || orderData.status === 'cancelled') {
        throw new Error(`Order cannot be confirmed when status is ${orderData.status}.`);
      }

      const shouldDeduct = !orderData.stockDeducted;
      const items = Array.isArray(orderData.items) ? orderData.items : [];
      const productUpdates: Array<{
        ref: ReturnType<typeof doc>;
        nextStock: number;
        nextActive: boolean;
        productName: string;
      }> = [];

      if (shouldDeduct) {
        const qtyByProductId = new Map<string, number>();
        for (const item of items) {
          if (item.productId && /^[a-zA-Z0-9_-]{1,128}$/.test(item.productId)) {
            qtyByProductId.set(
              item.productId,
              (qtyByProductId.get(item.productId) ?? 0) + Math.max(1, Math.round(item.qty || 1))
            );
          }
        }

        for (const [productId, deductQty] of qtyByProductId.entries()) {
          const prodRef = doc(db, 'stores', storeId, 'products', productId);
          activePath = prodRef.path;
          const prodSnap = await transaction.get(prodRef);
          if (prodSnap.exists()) {
            const pData = prodSnap.data() as { stock?: number; active?: boolean; name?: string };
            const currentStock = Math.max(0, Math.round(Number(pData.stock ?? 0)));
            const nextStock = Math.min(1000000, Math.max(0, currentStock - deductQty));
            const nextActive = nextStock === 0 ? false : Boolean(pData.active);
            productUpdates.push({
              ref: prodRef,
              nextStock,
              nextActive,
              productName: pData.name || 'Item',
            });
          }
        }
      }

      const now = serverTimestamp();

      for (const pu of productUpdates) {
        activePath = pu.ref.path;
        transaction.update(pu.ref, {
          stock: pu.nextStock,
          active: pu.nextActive,
          updatedAt: now,
        });
        deductedSummary.push(`${pu.productName}: ${pu.nextStock} left`);
      }

      activePath = orderRef.path;
      transaction.update(orderRef, {
        status: 'confirmed',
        confirmedByUid: effectiveActorUid,
        confirmedByName: clampString(params.actorName, 80) || 'Sales Rep',
        confirmedAt: now,
        stockDeducted: true,
        updatedAt: now,
      });
    });

    return { deductedSummary };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, activePath);
  }
}

export async function confirmOrderPayment(
  storeId: string,
  params: {
    orderId: string;
    conversationId?: string;
    paymentReference: string;
    actorUid: string;
    actorName: string;
  }
): Promise<{ deductedSummary: string[] }> {
  let activePath = `stores/${storeId}/orders/${params.orderId}`;
  let resolvedConversationId = (params.conversationId ?? '').trim();
  try {
    const deductedSummary: string[] = [];
    const effectiveActorUid = auth.currentUser?.uid || params.actorUid;

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'stores', storeId, 'orders', params.orderId);
      activePath = orderRef.path;
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const orderData = orderSnap.data() as {
        status?: OrderStatus;
        conversationId?: string;
        items?: OrderItem[];
        stockDeducted?: boolean;
        confirmedAt?: unknown;
      };

      if (orderData.status === 'cancelled') {
        throw new Error('Cancelled orders cannot be marked paid.');
      }

      if (!resolvedConversationId && typeof orderData.conversationId === 'string') {
        resolvedConversationId = orderData.conversationId.trim();
      }

      const shouldDeduct = !orderData.stockDeducted;
      const items = Array.isArray(orderData.items) ? orderData.items : [];

      const productUpdates: Array<{
        ref: ReturnType<typeof doc>;
        nextStock: number;
        nextActive: boolean;
        productName: string;
      }> = [];

      if (shouldDeduct) {
        const qtyByProductId = new Map<string, number>();
        for (const item of items) {
          if (item.productId && /^[a-zA-Z0-9_-]{1,128}$/.test(item.productId)) {
            qtyByProductId.set(
              item.productId,
              (qtyByProductId.get(item.productId) ?? 0) + Math.max(1, Math.round(item.qty || 1))
            );
          }
        }

        for (const [productId, deductQty] of qtyByProductId.entries()) {
          const prodRef = doc(db, 'stores', storeId, 'products', productId);
          activePath = prodRef.path;
          const prodSnap = await transaction.get(prodRef);
          if (prodSnap.exists()) {
            const pData = prodSnap.data() as { stock?: number; active?: boolean; name?: string };
            const currentStock = Math.max(0, Math.round(Number(pData.stock ?? 0)));
            const nextStock = Math.min(1000000, Math.max(0, currentStock - deductQty));
            const nextActive = nextStock === 0 ? false : Boolean(pData.active);
            productUpdates.push({
              ref: prodRef,
              nextStock,
              nextActive,
              productName: pData.name || 'Item',
            });
          }
        }
      }

      const now = serverTimestamp();

      for (const pu of productUpdates) {
        activePath = pu.ref.path;
        transaction.update(pu.ref, {
          stock: pu.nextStock,
          active: pu.nextActive,
          updatedAt: now,
        });
        deductedSummary.push(`${pu.productName}: ${pu.nextStock} left`);
      }

      const nextStatus: OrderStatus =
        orderData.status === 'shipped' ? 'shipped' : 'confirmed';

      const orderUpdate: Record<string, unknown> = {
        status: nextStatus,
        paymentStatus: 'paid',
        paymentReference: clampString(params.paymentReference, 120) || 'Verified',
        paidAt: now,
        confirmedByUid: effectiveActorUid,
        confirmedByName: clampString(params.actorName, 80) || 'Sales Rep',
        stockDeducted: true,
        updatedAt: now,
      };
      if (!orderData.confirmedAt) {
        orderUpdate.confirmedAt = now;
      }

      activePath = orderRef.path;
      transaction.update(orderRef, orderUpdate);
    });

    if (resolvedConversationId && /^[a-zA-Z0-9_-]{1,128}$/.test(resolvedConversationId)) {
      try {
        await updateDoc(doc(db, 'stores', storeId, 'conversations', resolvedConversationId), {
          status: 'resolved',
          unread: false,
          updatedAt: serverTimestamp(),
        });
      } catch (convErr) {
        console.warn(
          `[confirmOrderPayment] Non-fatal warning updating conversation ${resolvedConversationId}:`,
          convErr
        );
      }
    }

    return { deductedSummary };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, activePath);
  }
}

export async function cancelOrderWithSettlement(
  storeId: string,
  params: {
    orderId: string;
    cancelReason?: string;
    restoreStock?: boolean;
    actorUid: string;
    actorName: string;
    settlementStatus?: SettlementStatus;
    settlementAmount?: number;
    settlementReference?: string;
    settlementNote?: string;
  }
): Promise<{ restoredSummary: string[] }> {
  const path = `stores/${storeId}/orders/${params.orderId}`;
  try {
    const restoredSummary: string[] = [];

    await runTransaction(db, async (transaction) => {
      const orderRef = doc(db, 'stores', storeId, 'orders', params.orderId);
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const orderData = orderSnap.data() as {
        status?: OrderStatus;
        paymentStatus?: 'unpaid' | 'qr_sent' | 'paid';
        total?: number;
        items?: OrderItem[];
        stockDeducted?: boolean;
      };

      if (orderData.status === 'shipped' || orderData.status === 'cancelled') {
        throw new Error(`Order cannot be cancelled when status is ${orderData.status}.`);
      }

      const shouldRestore = Boolean(params.restoreStock && orderData.stockDeducted);
      const items = Array.isArray(orderData.items) ? orderData.items : [];
      const productUpdates: Array<{
        ref: ReturnType<typeof doc>;
        nextStock: number;
        nextActive: boolean;
        productName: string;
      }> = [];

      if (shouldRestore) {
        const qtyByProductId = new Map<string, number>();
        for (const item of items) {
          if (item.productId) {
            qtyByProductId.set(
              item.productId,
              (qtyByProductId.get(item.productId) ?? 0) + Math.max(1, Math.round(item.qty || 1))
            );
          }
        }

        for (const [productId, restoreQty] of qtyByProductId.entries()) {
          const prodRef = doc(db, 'stores', storeId, 'products', productId);
          const prodSnap = await transaction.get(prodRef);
          if (prodSnap.exists()) {
            const pData = prodSnap.data() as { stock?: number; active?: boolean; name?: string };
            const currentStock = Math.max(0, Math.round(Number(pData.stock ?? 0)));
            const nextStock = Math.min(1000000, currentStock + restoreQty);
            const nextActive = currentStock === 0 && nextStock > 0 ? true : Boolean(pData.active);
            productUpdates.push({
              ref: prodRef,
              nextStock,
              nextActive,
              productName: pData.name || 'Item',
            });
          }
        }
      }

      const now = serverTimestamp();

      for (const pu of productUpdates) {
        transaction.update(pu.ref, {
          stock: pu.nextStock,
          active: pu.nextActive,
          updatedAt: now,
        });
        restoredSummary.push(`${pu.productName}: ${pu.nextStock} in stock`);
      }

      const isPaid = orderData.paymentStatus === 'paid' || orderData.status === 'paid';
      const orderUpdate: Record<string, unknown> = {
        status: 'cancelled' as OrderStatus,
        cancelReason: clampString(params.cancelReason ?? '', 300),
        cancelledAt: now,
        cancelledByUid: params.actorUid,
        cancelledByName: clampString(params.actorName, 80) || 'Sales Rep',
        stockDeducted: shouldRestore ? false : Boolean(orderData.stockDeducted),
        updatedAt: now,
      };

      if (isPaid) {
        const nextSettlement: SettlementStatus = params.settlementStatus ?? 'pending_settlement';
        orderUpdate.settlementStatus = nextSettlement;
        if (nextSettlement !== 'pending_settlement') {
          const maxAmount = Math.max(0, Number(orderData.total) || 0);
          const requestedAmount =
            params.settlementAmount !== undefined && Number.isFinite(params.settlementAmount)
              ? Math.max(0, Math.min(10000000, params.settlementAmount))
              : maxAmount;
          orderUpdate.settlementAmount = requestedAmount;
          orderUpdate.settlementReference = clampString(params.settlementReference ?? '', 120);
          orderUpdate.settlementNote = clampString(params.settlementNote ?? '', 300);
          orderUpdate.settledAt = now;
          orderUpdate.settledByUid = params.actorUid;
          orderUpdate.settledByName = clampString(params.actorName, 80) || 'Sales Rep';
        }
      }

      transaction.update(orderRef, orderUpdate);
    });

    return { restoredSummary };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function settleCancelledOrderPayment(
  storeId: string,
  params: {
    orderId: string;
    settlementStatus: Exclude<SettlementStatus, 'pending_settlement'>;
    settlementAmount: number;
    settlementReference?: string;
    settlementNote?: string;
    actorUid: string;
    actorName: string;
  }
): Promise<void> {
  const path = `stores/${storeId}/orders/${params.orderId}`;
  try {
    const now = serverTimestamp();
    await updateDoc(doc(db, 'stores', storeId, 'orders', params.orderId), {
      settlementStatus: params.settlementStatus,
      settlementAmount: Math.max(0, Math.min(10000000, Number(params.settlementAmount) || 0)),
      settlementReference: clampString(params.settlementReference ?? '', 120),
      settlementNote: clampString(params.settlementNote ?? '', 300),
      settledAt: now,
      settledByUid: params.actorUid,
      settledByName: clampString(params.actorName, 80) || 'Sales Rep',
      updatedAt: now,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function updateCustomerProfile(
  storeId: string,
  customerId: string,
  updates: {
    name: string;
    handle: string;
    phone: string;
    address: string;
    notes: string;
    conversationId?: string;
  }
): Promise<void> {
  const path = `stores/${storeId}/customers/${customerId}`;
  const cleanName = clampString(updates.name, 100) || 'Customer';
  try {
    const batch = writeBatch(db);
    const now = serverTimestamp();
    batch.update(doc(db, 'stores', storeId, 'customers', customerId), {
      name: cleanName,
      handle: clampString(updates.handle, 80) || '@customer',
      phone: clampString(updates.phone, 32),
      address: clampString(updates.address, 300),
      notes: clampString(updates.notes, 500),
      updatedAt: now,
    });
    if (updates.conversationId) {
      batch.update(doc(db, 'stores', storeId, 'conversations', updates.conversationId), {
        customerName: cleanName,
        updatedAt: now,
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function saveProduct(
  storeId: string,
  product: Omit<Product, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
  existingId?: string
): Promise<void> {
  const targetId = existingId || doc(collection(db, 'stores', storeId, 'products')).id;
  const path = `stores/${storeId}/products/${targetId}`;
  const cleanVariants = product.variants
    .map((v) => clampString(v, 60))
    .filter(Boolean)
    .slice(0, 15);
  const cleanColors = sanitizeColorsList(product.colors);
  const cleanImageUrl = sanitizeSafeHttpUrl(product.imageUrl ?? '', 1000);
  const cleanLinkedPostIds = Array.from(
    new Set(
      (product.linkedPostIds ?? [])
        .map((id) => normalizeSocialPostId(id))
        .filter(Boolean)
    )
  ).slice(0, 20);

  const cleanStock = Math.max(0, Math.min(1000000, Math.round(Number(product.stock) || 0)));
  const cleanActive = cleanStock > 0 ? Boolean(product.active) : false;

  const cleanSku = clampString(product.sku, 40) || 'SKU-01';

  // Check SKU uniqueness within the store catalog using owner-scoped query
  let duplicateFound = false;
  try {
    const productsQuery = query(
      collection(db, 'stores', storeId, 'products'),
      where('ownerId', '==', storeId),
      limit(200)
    );
    const existingSkuSnap = await getDocs(productsQuery);
    duplicateFound = existingSkuSnap.docs.some((d) => {
      if (existingId && d.id === existingId) return false;
      const data = d.data() as { sku?: string };
      return (data.sku ?? '').trim().toLowerCase() === cleanSku.toLowerCase();
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `stores/${storeId}/products`);
  }

  if (duplicateFound) {
    throw new Error(`SKU "${cleanSku}" is already used by another product in your catalog.`);
  }

  try {
    if (existingId) {
      await updateDoc(doc(db, 'stores', storeId, 'products', existingId), {
        sku: cleanSku,
        name: clampString(product.name, 120) || 'Product',
        price: Math.max(0, Math.min(1000000, Number(product.price) || 0)),
        stock: cleanStock,
        variants: cleanVariants,
        colors: cleanColors,
        description: clampString(product.description, 500),
        imageUrl: cleanImageUrl,
        linkedPostIds: cleanLinkedPostIds,
        active: cleanActive,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'stores', storeId, 'products', targetId), {
        ownerId: storeId,
        sku: cleanSku,
        name: clampString(product.name, 120) || 'Product',
        price: Math.max(0, Math.min(1000000, Number(product.price) || 0)),
        stock: cleanStock,
        variants: cleanVariants,
        colors: cleanColors,
        description: clampString(product.description, 500),
        imageUrl: cleanImageUrl,
        linkedPostIds: cleanLinkedPostIds,
        active: cleanActive,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, existingId ? OperationType.UPDATE : OperationType.CREATE, path);
  }
}

export async function setProductActive(
  storeId: string,
  productId: string,
  active: boolean
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'products', productId), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function adjustProductStock(
  storeId: string,
  productId: string,
  nextStock: number,
  nextActive: boolean
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  const cleanStock = Math.max(0, Math.min(1000000, Math.round(Number(nextStock) || 0)));
  try {
    await updateDoc(doc(db, 'stores', storeId, 'products', productId), {
      stock: cleanStock,
      active: cleanStock > 0 ? Boolean(nextActive) : false,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function linkPostIdsToProduct(
  storeId: string,
  productId: string,
  newPostIds: string[],
  existingPostIds: string[] = [],
  optionalImageUrl?: string
): Promise<string[]> {
  const path = `stores/${storeId}/products/${productId}`;
  const merged = Array.from(
    new Set(
      [...newPostIds, ...existingPostIds]
        .map((id) => normalizeSocialPostId(id))
        .filter(Boolean)
    )
  ).slice(0, 20);

  const payload: Record<string, unknown> = {
    linkedPostIds: merged,
    updatedAt: serverTimestamp(),
  };
  const cleanImageUrl = optionalImageUrl ? sanitizeSafeHttpUrl(optionalImageUrl, 1000) : '';
  if (cleanImageUrl) {
    payload.imageUrl = cleanImageUrl;
  }

  try {
    await updateDoc(doc(db, 'stores', storeId, 'products', productId), payload);
    return merged;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function syncImportedProducts(
  storeId: string,
  imported: Array<{
    sku: string;
    name: string;
    price: number;
    stock: number;
    variants: string[];
    colors?: string[];
    description: string;
    imageUrl?: string;
    active: boolean;
  }>,
  existingProducts: Product[]
): Promise<{ created: number; updated: number }> {
  const path = `stores/${storeId}/products`;
  try {
    const existingBySku = new Map(
      existingProducts.map((p) => [p.sku.trim().toLowerCase(), p])
    );

    let created = 0;
    let updated = 0;
    const chunks = imported.slice(0, 100);
    const batch = writeBatch(db);
    const now = serverTimestamp();

    for (const item of chunks) {
      const cleanSku = clampString(item.sku, 40) || `SKU-${Math.floor(100 + Math.random() * 900)}`;
      const cleanName = clampString(item.name, 120) || 'Catalog Item';
      const cleanVariants = item.variants
        .map((v) => clampString(v, 60))
        .filter(Boolean)
        .slice(0, 15);
      const cleanColors = sanitizeColorsList(item.colors);
      const cleanStock = Math.max(0, Math.min(1000000, Math.round(Number(item.stock) || 0)));
      const cleanPrice = Math.max(0, Math.min(1000000, Number(item.price) || 0));
      const cleanImageUrl = sanitizeSafeHttpUrl(item.imageUrl ?? '', 1000);

      const matched = existingBySku.get(cleanSku.toLowerCase());
      if (matched) {
        const updatePayload: Record<string, unknown> = {
          sku: cleanSku,
          name: cleanName,
          price: cleanPrice,
          stock: cleanStock,
          variants: cleanVariants,
          description: clampString(item.description, 500),
          active: cleanStock > 0 ? Boolean(item.active) : false,
          updatedAt: now,
        };
        if (item.colors !== undefined) {
          updatePayload.colors = cleanColors;
        }
        if (cleanImageUrl) {
          updatePayload.imageUrl = cleanImageUrl;
        }
        batch.update(doc(db, 'stores', storeId, 'products', matched.id), updatePayload);
        updated += 1;
      } else {
        const newRef = doc(collection(db, 'stores', storeId, 'products'));
        batch.set(newRef, {
          ownerId: storeId,
          sku: cleanSku,
          name: cleanName,
          price: cleanPrice,
          stock: cleanStock,
          variants: cleanVariants,
          ...(cleanColors.length > 0 ? { colors: cleanColors } : {}),
          description: clampString(item.description, 500),
          ...(cleanImageUrl ? { imageUrl: cleanImageUrl } : {}),
          active: cleanStock > 0 ? Boolean(item.active) : false,
          createdAt: now,
          updatedAt: now,
        });
        created += 1;
      }
    }

    if (created + updated > 0) {
      await batch.commit();
    }
    return { created, updated };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function removeProduct(storeId: string, productId: string): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'products', productId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function sanitizeFirestoreId(raw: string, prefix: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  return `${prefix}-${cleaned}`.slice(0, 120);
}

export async function clearConversationPendingComment(
  storeId: string,
  conversationId: string
): Promise<void> {
  const path = `stores/${storeId}/conversations/${conversationId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'conversations', conversationId), {
      pendingCommentId: '',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

function isPlaceholderShopperName(name: string | undefined): boolean {
  return isPlaceholderCustomerName(name);
}

export async function ingestMetaWebhookEvent(
  storeId: string,
  event: {
    id: string;
    channel: SocialChannel;
    senderId: string;
    senderName: string;
    text: string;
    sourceType?: 'dm' | 'comment';
    sourcePageId?: string;
    sourcePageName?: string;
    sourceIgUsername?: string;
    commentId?: string;
    postId?: string;
    detectedProductId?: string;
    detectedSku?: string;
    detectedVariant?: string;
    autoReplied?: boolean;
    autoReplyMode?: string;
    autoReplyError?: string;
    intent?: ConversationIntent;
  },
  autoAssignee?: { uid: string; name: string }
): Promise<{ conversationId: string; isNewMessage: boolean }> {
  const safeSender = event.senderId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const defaultCustomerId = sanitizeFirestoreId(safeSender, `meta-${event.channel}`);
  const defaultConversationId = sanitizeFirestoreId(safeSender, `conv-${event.channel}`);
  const messageId = sanitizeFirestoreId(event.id, 'msg');
  const handle =
    event.channel === 'whatsapp'
      ? `wa:${safeSender}`
      : `meta-${event.channel === 'instagram' ? 'ig' : 'fb'}:${safeSender}`;
  const cleanMsg = clampString(event.text, 2000);
  const incomingName = clampString(event.senderName, 100);
  const hasRealIncomingName = Boolean(incomingName && !isPlaceholderShopperName(incomingName));
  const cleanPostId = normalizeSocialPostId(event.postId ?? '');
  const cleanDetectedProductId = clampString(event.detectedProductId ?? '', 128);
  const cleanDetectedSku = clampString(event.detectedSku ?? '', 40);
  const cleanDetectedVariant = clampString(event.detectedVariant ?? '', 80);
  const cleanSourcePageId = clampString(event.sourcePageId ?? '', 120);
  const cleanSourcePageName = clampString(event.sourcePageName ?? '', 120);
  const cleanSourceIgUsername = clampString(event.sourceIgUsername ?? '', 80);
  let customerId = defaultCustomerId;
  let conversationId = defaultConversationId;
  let path = `stores/${storeId}/conversations/${conversationId}`;

  try {
    let custRef = doc(db, 'stores', storeId, 'customers', customerId);
    let convRef = doc(db, 'stores', storeId, 'conversations', conversationId);
    let msgRef = doc(db, 'stores', storeId, 'conversations', conversationId, 'messages', messageId);

    let [custSnap, convSnap, msgSnap] = await Promise.all([
      getDoc(custRef),
      getDoc(convRef),
      getDoc(msgRef),
    ]);

    if (!custSnap.exists()) {
      const existingCustomersSnap = await getDocs(
        query(
          collection(db, 'stores', storeId, 'customers'),
          where('ownerId', '==', storeId),
          limit(300)
        )
      );
      const existingCustomers = existingCustomersSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Customer, 'id'>),
      }));
      const matched = findMatchingCustomer(existingCustomers, {
        name: hasRealIncomingName ? incomingName : '',
        channel: event.channel,
        handle,
        phone: event.channel === 'whatsapp' ? `+${safeSender}` : '',
      });
      if (matched) {
        customerId = matched.customer.id;
        custRef = doc(db, 'stores', storeId, 'customers', customerId);
        custSnap = await getDoc(custRef);

        const existingConvsSnap = await getDocs(
          query(
            collection(db, 'stores', storeId, 'conversations'),
            where('ownerId', '==', storeId),
            limit(300)
          )
        );
        const existingConv = existingConvsSnap.docs
          .map((d) => ({ id: d.id, ...(d.data() as Omit<Conversation, 'id'>) }))
          .find((c) => c.customerId === customerId && c.channel === event.channel);

        if (existingConv) {
          conversationId = existingConv.id;
          path = `stores/${storeId}/conversations/${conversationId}`;
          convRef = doc(db, 'stores', storeId, 'conversations', conversationId);
          msgRef = doc(
            db,
            'stores',
            storeId,
            'conversations',
            conversationId,
            'messages',
            messageId
          );
          [convSnap, msgSnap] = await Promise.all([getDoc(convRef), getDoc(msgRef)]);
        }
      }
    }

    if (msgSnap.exists()) {
      if (hasRealIncomingName) {
        const nameBatch = writeBatch(db);
        let needsNameUpgrade = false;
        const custName = (custSnap.data() as { name?: string } | undefined)?.name;
        const convName = (convSnap.data() as { customerName?: string } | undefined)?.customerName;
        if (custSnap.exists() && isPlaceholderShopperName(custName)) {
          nameBatch.update(custRef, { name: incomingName, updatedAt: serverTimestamp() });
          needsNameUpgrade = true;
        }
        if (convSnap.exists() && isPlaceholderShopperName(convName)) {
          nameBatch.update(convRef, { customerName: incomingName, updatedAt: serverTimestamp() });
          needsNameUpgrade = true;
        }
        if (needsNameUpgrade) {
          await nameBatch.commit();
        }
      }
      return { conversationId, isNewMessage: false };
    }

    const batch = writeBatch(db);
    const now = serverTimestamp();

    if (!custSnap.exists()) {
      batch.set(custRef, {
        ownerId: storeId,
        name: incomingName || 'Social Shopper',
        handle: clampString(handle, 80),
        channel: event.channel,
        phone: event.channel === 'whatsapp' ? clampString(`+${safeSender}`, 32) : '',
        address: '',
        notes:
          event.channel === 'whatsapp'
            ? 'Live WhatsApp Cloud customer'
            : 'Live Meta webhook customer',
        orderCount: 0,
        totalSpend: 0,
        createdAt: now,
        updatedAt: now,
      });
    } else {
      const existingCustData = custSnap.data() as { name?: string; phone?: string };
      const custPatch: Record<string, unknown> = {};
      if (hasRealIncomingName && isPlaceholderShopperName(existingCustData?.name)) {
        custPatch.name = incomingName;
      }
      if (event.channel === 'whatsapp' && !existingCustData?.phone) {
        custPatch.phone = clampString(`+${safeSender}`, 32);
      }
      if (Object.keys(custPatch).length > 0) {
        custPatch.updatedAt = now;
        batch.update(custRef, custPatch);
      }
    }

    const formattedText =
      event.sourceType === 'comment'
        ? `[Comment Trigger] ${cleanMsg}`
        : cleanMsg;

    const dmSkipped =
      event.autoReplyMode === 'public_comment' ||
      Boolean(event.autoReplyError && /private dm skipped/i.test(event.autoReplyError));
    const nextPendingCommentId =
      event.sourceType === 'comment'
        ? event.autoReplied && !dmSkipped
          ? ''
          : clampString(event.commentId ?? '', 160)
        : '';

    if (!convSnap.exists()) {
      const convPayload: Record<string, unknown> = {
        ownerId: storeId,
        customerId,
        customerName: incomingName || 'Social Shopper',
        customerHandle: clampString(handle, 80),
        channel: event.channel,
        status: 'needs_reply',
        intent: event.intent ?? (event.sourceType === 'comment' ? 'price_inquiry' : 'general'),
        lastMessage: clampString(formattedText, 400),
        unread: true,
        assignedToUid: autoAssignee?.uid ?? '',
        assignedToName: clampString(autoAssignee?.name ?? '', 80),
        assignedAt: autoAssignee?.uid ? now : null,
        createdAt: now,
        updatedAt: now,
      };
      if (nextPendingCommentId) {
        convPayload.pendingCommentId = nextPendingCommentId;
      }
      if (cleanPostId) {
        convPayload.lastPostId = cleanPostId;
      }
      if (cleanDetectedProductId) {
        convPayload.detectedProductId = cleanDetectedProductId;
      }
      if (cleanDetectedSku) {
        convPayload.detectedSku = cleanDetectedSku;
      }
      if (cleanDetectedVariant) {
        convPayload.detectedVariant = cleanDetectedVariant;
      }
      if (cleanSourcePageId) {
        convPayload.sourcePageId = cleanSourcePageId;
      }
      if (cleanSourcePageName) {
        convPayload.sourcePageName = cleanSourcePageName;
      }
      if (cleanSourceIgUsername) {
        convPayload.sourceIgUsername = cleanSourceIgUsername;
      }
      batch.set(convRef, convPayload);
    } else {
      const existingData = convSnap.data() as {
        customerName?: string;
        assignedToUid?: string;
        intent?: ConversationIntent;
      };
      const updatePayload: Record<string, unknown> = {
        lastMessage: clampString(formattedText, 400),
        unread: true,
        status: 'needs_reply',
        intent:
          event.intent ??
          (event.sourceType === 'comment'
            ? 'price_inquiry'
            : existingData.intent ?? 'general'),
        pendingCommentId: nextPendingCommentId,
        updatedAt: now,
      };
      if (cleanPostId) {
        updatePayload.lastPostId = cleanPostId;
      }
      if (cleanDetectedProductId) {
        updatePayload.detectedProductId = cleanDetectedProductId;
        updatePayload.detectedSku = cleanDetectedSku;
      }
      if (cleanDetectedVariant) {
        updatePayload.detectedVariant = cleanDetectedVariant;
      }
      if (cleanSourcePageId) {
        updatePayload.sourcePageId = cleanSourcePageId;
      }
      if (cleanSourcePageName) {
        updatePayload.sourcePageName = cleanSourcePageName;
      }
      if (cleanSourceIgUsername) {
        updatePayload.sourceIgUsername = cleanSourceIgUsername;
      }
      if (hasRealIncomingName && isPlaceholderShopperName(existingData.customerName)) {
        updatePayload.customerName = incomingName;
      }
      if (!existingData.assignedToUid && autoAssignee?.uid) {
        updatePayload.assignedToUid = autoAssignee.uid;
        updatePayload.assignedToName = clampString(autoAssignee.name, 80);
        updatePayload.assignedAt = now;
      }
      batch.update(convRef, updatePayload);
    }

    batch.set(msgRef, {
      ownerId: storeId,
      sender: 'customer',
      text: formattedText,
      aiAssisted: false,
      createdAt: now,
    });

    await batch.commit();
    return { conversationId, isNewMessage: true };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fetchPublicProductCheckoutData(
  storeId: string,
  productId: string
): Promise<{ storefront: PublicStorefront | null; product: Product | null }> {
  const cleanStoreId = clampString(storeId, 128);
  const cleanProductId = clampString(productId, 128);
  if (!cleanStoreId || !cleanProductId) {
    return { storefront: null, product: null };
  }
  const [storeSnap, prodSnap] = await Promise.all([
    getDoc(doc(db, 'stores', cleanStoreId, 'public', 'storefront')),
    getDoc(doc(db, 'stores', cleanStoreId, 'products', cleanProductId)),
  ]);
  const storefront = storeSnap.exists()
    ? ({ id: storeSnap.id, ...(storeSnap.data() as Omit<PublicStorefront, 'id'>) } as PublicStorefront)
    : null;
  const product = prodSnap.exists()
    ? ({ id: prodSnap.id, ...(prodSnap.data() as Omit<Product, 'id'>) } as Product)
    : null;
  return { storefront, product };
}

export async function fetchPublicShopCatalog(
  storeId: string
): Promise<{ storefront: PublicStorefront | null; catalog: PublicCatalog | null }> {
  const cleanStoreId = clampString(storeId, 128);
  if (!cleanStoreId) {
    return { storefront: null, catalog: null };
  }
  const [storeSnap, catalogSnap] = await Promise.all([
    getDoc(doc(db, 'stores', cleanStoreId, 'public', 'storefront')),
    getDoc(doc(db, 'stores', cleanStoreId, 'public', 'catalog')),
  ]);
  const storefront = storeSnap.exists()
    ? ({ id: storeSnap.id, ...(storeSnap.data() as Omit<PublicStorefront, 'id'>) } as PublicStorefront)
    : null;
  const catalog = catalogSnap.exists()
    ? ({ id: catalogSnap.id, ...(catalogSnap.data() as Omit<PublicCatalog, 'id'>) } as PublicCatalog)
    : null;
  return { storefront, catalog };
}

export async function submitGuestProductCheckout(
  storeId: string,
  params: {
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
    paymentMethod: OrderPaymentMethod;
    paymentReference?: string;
    gatewayTransactionUuid?: string;
    conversationId?: string;
    channel?: SocialChannel | 'web';
  }
): Promise<{ submissionId: string; submissionCode: string }> {
  const cleanStoreId = clampString(storeId, 128);
  const subRef = doc(collection(db, 'stores', cleanStoreId, 'checkoutSubmissions'));
  const submissionCode = `WEB-${Math.floor(1000 + Math.random() * 9000)}`;
  const now = serverTimestamp();

  const cleanPhone = clampString(params.customerPhone, 32);
  const cleanName = clampString(params.customerName, 100);
  if (!cleanName || cleanPhone.length < 3) {
    throw new Error('Please provide your name and phone number.');
  }

  const cleanSku = clampString(params.productSku ?? '', 40);
  const cleanVariant = clampString(params.selectedVariant ?? '', 80);
  const cleanRef = clampString(params.paymentReference ?? '', 120);
  const cleanGatewayTx = clampString(params.gatewayTransactionUuid ?? '', 120);
  const cleanConvId = clampString(params.conversationId ?? '', 128);
  const cleanChannel: SocialChannel | 'web' =
    params.channel === 'facebook' ||
    params.channel === 'instagram' ||
    params.channel === 'whatsapp' ||
    params.channel === 'web'
      ? params.channel
      : 'web';

  const payload: Record<string, unknown> = {
    ownerId: cleanStoreId,
    submissionCode,
    productId: clampString(params.productId, 128),
    productName: clampString(params.productName, 120) || 'Product',
    qty: Math.max(1, Math.min(1000, Math.round(Number(params.qty) || 1))),
    unitPrice: Math.max(0, Math.min(1000000, Number(params.unitPrice) || 0)),
    shippingFee: Math.max(0, Math.min(10000, Number(params.shippingFee) || 0)),
    total: Math.max(0, Math.min(10000000, Number(params.total) || 0)),
    currency: params.currency,
    deliveryZone: params.deliveryZone,
    customerName: cleanName,
    customerPhone: cleanPhone,
    shippingAddress: clampString(params.shippingAddress, 300),
    paymentMethod: params.paymentMethod,
    channel: cleanChannel,
    status: 'pending_review',
    createdAt: now,
    updatedAt: now,
  };

  if (cleanSku) payload.productSku = cleanSku;
  if (cleanVariant) payload.selectedVariant = cleanVariant;
  if (cleanRef) payload.paymentReference = cleanRef;
  if (cleanGatewayTx) payload.gatewayTransactionUuid = cleanGatewayTx;
  if (cleanConvId) payload.conversationId = cleanConvId;

  await setDoc(subRef, payload);
  return { submissionId: subRef.id, submissionCode };
}

function normalizePhoneDigits(raw: string): string {
  return raw.replace(/[^0-9]/g, '');
}

export async function confirmWebCheckoutSubmission(
  storeId: string,
  params: {
    submission: CheckoutSubmission;
    actorUid: string;
    actorName: string;
    paymentReferenceOverride?: string;
  }
): Promise<{ orderNumber: string; orderId: string; deductedSummary: string[] }> {
  const path = `stores/${storeId}/checkoutSubmissions/${params.submission.id}`;
  try {
    const sub = params.submission;
    let candidateCustomerId = '';

    const cleanConvId = clampString(sub.conversationId ?? '', 128);
    if (cleanConvId) {
      const convLookup = await getDoc(doc(db, 'stores', storeId, 'conversations', cleanConvId));
      if (convLookup.exists()) {
        const cData = convLookup.data() as { customerId?: string };
        if (cData.customerId) {
          candidateCustomerId = cData.customerId;
        }
      }
    }

    if (!candidateCustomerId) {
      const custSnap = await getDocs(
        query(collection(db, 'stores', storeId, 'customers'), where('ownerId', '==', storeId), limit(300))
      );
      const existingCustomers = custSnap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Customer, 'id'>),
      }));
      const normalizedSubPhone = normalizeCustomerPhone(sub.customerPhone);
      const resolvedSubChannel: SocialChannel =
        sub.channel === 'facebook' || sub.channel === 'instagram' || sub.channel === 'whatsapp'
          ? sub.channel
          : 'facebook';
      const matched = findMatchingCustomer(
        existingCustomers,
        {
          name: sub.customerName,
          channel: resolvedSubChannel,
          phone: sub.customerPhone,
          handle: normalizedSubPhone ? `web:${normalizedSubPhone}` : `web:${sub.submissionCode}`,
        },
        { allowSameChannelNameMatch: false }
      );
      if (matched) {
        candidateCustomerId = matched.customer.id;
      }
    }

    const deductedSummary: string[] = [];
    const orderNum = `ORD-${Math.floor(1000 + Math.random() * 9000)}`;
    const orderRef = doc(collection(db, 'stores', storeId, 'orders'));

    await runTransaction(db, async (transaction) => {
      const subRef = doc(db, 'stores', storeId, 'checkoutSubmissions', sub.id);
      const subSnap = await transaction.get(subRef);
      if (!subSnap.exists()) {
        throw new Error('Checkout submission no longer exists.');
      }
      const liveSub = subSnap.data() as CheckoutSubmission;
      if (liveSub.status !== 'pending_review') {
        throw new Error('This checkout submission has already been processed.');
      }

      const prodRef = doc(db, 'stores', storeId, 'products', sub.productId);
      const prodSnap = await transaction.get(prodRef);

      const custRef = candidateCustomerId
        ? doc(db, 'stores', storeId, 'customers', candidateCustomerId)
        : doc(collection(db, 'stores', storeId, 'customers'));
      const existingCustSnap = candidateCustomerId ? await transaction.get(custRef) : null;

      const convRef = cleanConvId ? doc(db, 'stores', storeId, 'conversations', cleanConvId) : null;
      const convSnap = convRef ? await transaction.get(convRef) : null;

      const now = serverTimestamp();

      if (prodSnap.exists()) {
        const pData = prodSnap.data() as { stock?: number; active?: boolean; name?: string };
        const currentStock = Math.max(0, Math.round(Number(pData.stock ?? 0)));
        const nextStock = Math.max(0, currentStock - Math.max(1, Math.round(sub.qty || 1)));
        const nextActive = nextStock === 0 ? false : Boolean(pData.active);
        transaction.update(prodRef, {
          stock: nextStock,
          active: nextActive,
          updatedAt: now,
        });
        deductedSummary.push(`${pData.name || sub.productName}: ${nextStock} left`);
      }

      const cleanPhone = clampString(sub.customerPhone, 32);
      const cleanAddress = clampString(sub.shippingAddress, 300) || (sub.deliveryZone === 'pickup' ? 'Store Pickup' : 'To be confirmed');
      const resolvedChannel: SocialChannel =
        sub.channel === 'facebook' || sub.channel === 'instagram' || sub.channel === 'whatsapp'
          ? sub.channel
          : 'facebook';

      if (existingCustSnap && existingCustSnap.exists()) {
        const prevCust = existingCustSnap.data() as { phone?: string; address?: string };
        transaction.update(custRef, {
          phone: cleanPhone || prevCust.phone || '',
          address: cleanAddress && cleanAddress !== 'To be confirmed' ? cleanAddress : prevCust.address || '',
          orderCount: increment(1),
          totalSpend: increment(Math.max(0, Number(sub.total) || 0)),
          updatedAt: now,
        });
      } else {
        const normalizedPhone = normalizeCustomerPhone(cleanPhone) || normalizePhoneDigits(cleanPhone);
        transaction.set(custRef, {
          ownerId: storeId,
          name: clampString(sub.customerName, 100) || 'Web Customer',
          handle: clampString(normalizedPhone ? `web:${normalizedPhone}` : `web:${sub.submissionCode}`, 80),
          channel: resolvedChannel,
          phone: cleanPhone,
          address: cleanAddress,
          notes: `Created from checkout link (${sub.submissionCode})`,
          orderCount: 1,
          totalSpend: Math.max(0, Number(sub.total) || 0),
          createdAt: now,
          updatedAt: now,
        });
      }

      const isEsewa = sub.paymentMethod === 'esewa';
      const isKhalti = sub.paymentMethod === 'khalti';
      const isPrepaid = sub.paymentMethod === 'qr_prepaid' || isEsewa || isKhalti;
      const cleanActorName = clampString(params.actorName, 80) || 'Sales Rep';
      const cleanPayRef = clampString(
        params.paymentReferenceOverride ?? sub.paymentReference ?? '',
        120
      );

      const cleanSku = clampString(sub.productSku ?? '', 40);
      const cleanVariant = clampString(sub.selectedVariant ?? '', 80);
      const orderItem: OrderItem = {
        productId: sub.productId,
        productName: clampString(sub.productName, 120) || 'Item',
        ...(cleanSku ? { sku: cleanSku } : {}),
        ...(cleanVariant ? { variant: cleanVariant } : {}),
        qty: Math.max(1, Math.min(1000, Math.round(sub.qty || 1))),
        unitPrice: Math.max(0, Number(sub.unitPrice) || 0),
      };
      const subtotal = orderItem.qty * orderItem.unitPrice;
      const shippingFee = Math.max(0, Number(sub.shippingFee) || 0);
      const total = subtotal + shippingFee;

      const orderPayload: Record<string, unknown> = {
        ownerId: storeId,
        orderNumber: orderNum,
        customerId: custRef.id,
        customerName: clampString(sub.customerName, 100) || 'Customer',
        customerPhone: cleanPhone,
        conversationId: convRef && convSnap?.exists() ? convRef.id : '',
        channel: resolvedChannel,
        items: [orderItem],
        subtotal,
        shippingFee,
        total,
        status: 'confirmed' as OrderStatus,
        deliveryZone: sub.deliveryZone,
        shippingAddress: cleanAddress,
        paymentMethod: sub.paymentMethod,
        paymentStatus: isPrepaid ? 'paid' : 'unpaid',
        confirmedByUid: params.actorUid,
        confirmedByName: cleanActorName,
        createdByUid: params.actorUid,
        createdByName: cleanActorName,
        assignedToUid: params.actorUid,
        assignedToName: cleanActorName,
        confirmedAt: now,
        stockDeducted: true,
        createdAt: now,
        updatedAt: now,
      };
      if (isPrepaid) {
        orderPayload.paymentReference =
          cleanPayRef || (isEsewa ? 'eSewa Verified' : isKhalti ? 'Khalti Verified' : 'QR Verified');
        orderPayload.paidAt = now;
      }

      transaction.set(orderRef, orderPayload);

      const subUpdate: Record<string, unknown> = {
        status: 'confirmed',
        processedOrderId: orderRef.id,
        processedOrderNumber: orderNum,
        updatedAt: now,
      };
      if (isPrepaid && cleanPayRef) {
        subUpdate.paymentReference = cleanPayRef;
      }
      transaction.update(subRef, subUpdate);

      if (convRef && convSnap && convSnap.exists()) {
        const confirmMsg = isEsewa
          ? `eSewa payment verified for ${sub.submissionCode}${cleanPayRef ? ` (${cleanPayRef})` : ''}. Order ${orderNum} (${orderItem.productName}${cleanVariant ? ` - ${cleanVariant}` : ''} × ${orderItem.qty}) is confirmed for dispatch.`
          : isKhalti
            ? `Khalti payment verified for ${sub.submissionCode}${cleanPayRef ? ` (${cleanPayRef})` : ''}. Order ${orderNum} (${orderItem.productName}${cleanVariant ? ` - ${cleanVariant}` : ''} × ${orderItem.qty}) is confirmed for dispatch.`
            : isPrepaid
              ? `Payment verified for ${sub.submissionCode}. Order ${orderNum} (${orderItem.productName}${cleanVariant ? ` - ${cleanVariant}` : ''} × ${orderItem.qty}) is confirmed for dispatch.`
              : `COD order ${orderNum} confirmed from checkout ${sub.submissionCode} (${orderItem.productName}${cleanVariant ? ` - ${cleanVariant}` : ''} × ${orderItem.qty}).`;
        const msgRef = doc(collection(db, 'stores', storeId, 'conversations', convRef.id, 'messages'));
        transaction.set(msgRef, {
          ownerId: storeId,
          sender: 'seller',
          senderUid: params.actorUid,
          senderName: cleanActorName,
          text: confirmMsg,
          aiAssisted: false,
          orderNumber: orderNum,
          createdAt: now,
        });
        transaction.update(convRef, {
          lastMessage: clampString(confirmMsg, 400),
          status: isPrepaid ? 'resolved' : 'order_pending',
          unread: false,
          updatedAt: now,
        });
      }
    });

    return { orderNumber: orderNum, orderId: orderRef.id, deductedSummary };
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been processed')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function declineWebCheckoutSubmission(
  storeId: string,
  submissionId: string
): Promise<void> {
  const path = `stores/${storeId}/checkoutSubmissions/${submissionId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'checkoutSubmissions', submissionId), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export interface StoreCleanupOptions {
  clearOrders: boolean;
  clearChats: boolean;
  clearCustomers: boolean;
}

export interface StoreCleanupResult {
  ordersDeleted: number;
  checkoutsDeleted: number;
  conversationsDeleted: number;
  messagesDeleted: number;
  customersDeleted: number;
  customersReset: number;
}

async function deleteOwnedCollectionDocs(
  pathSegments: [string, string, ...string[]],
  storeId: string
): Promise<number> {
  const colRef = collection(db, ...pathSegments);
  const pathLabel = pathSegments.join('/');
  let totalDeleted = 0;

  for (let round = 0; round < 25; round += 1) {
    let snap;
    try {
      snap = await getDocs(
        query(colRef, where('ownerId', '==', storeId), limit(200))
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, pathLabel);
    }
    if (snap.empty) break;

    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, pathLabel);
    }
    totalDeleted += snap.size;
    if (snap.size < 200) break;
  }

  return totalDeleted;
}

export async function cleanupStoreOrdersAndChats(
  storeId: string,
  options: StoreCleanupOptions
): Promise<StoreCleanupResult> {
  const result: StoreCleanupResult = {
    ordersDeleted: 0,
    checkoutsDeleted: 0,
    conversationsDeleted: 0,
    messagesDeleted: 0,
    customersDeleted: 0,
    customersReset: 0,
  };

  if (options.clearOrders) {
    result.ordersDeleted = await deleteOwnedCollectionDocs(
      ['stores', storeId, 'orders'],
      storeId
    );
    result.checkoutsDeleted = await deleteOwnedCollectionDocs(
      ['stores', storeId, 'checkoutSubmissions'],
      storeId
    );
  }

  if (options.clearChats) {
    const convsPath = `stores/${storeId}/conversations`;
    for (let round = 0; round < 25; round += 1) {
      let convSnap;
      try {
        convSnap = await getDocs(
          query(
            collection(db, 'stores', storeId, 'conversations'),
            where('ownerId', '==', storeId),
            limit(50)
          )
        );
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, convsPath);
      }
      if (convSnap.empty) break;

      for (const convDoc of convSnap.docs) {
        result.messagesDeleted += await deleteOwnedCollectionDocs(
          ['stores', storeId, 'conversations', convDoc.id, 'messages'],
          storeId
        );
        await deleteOwnedCollectionDocs(
          ['stores', storeId, 'conversations', convDoc.id, 'presence'],
          storeId
        );
      }

      const batch = writeBatch(db);
      convSnap.docs.forEach((d) => batch.delete(d.ref));
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.DELETE, convsPath);
      }
      result.conversationsDeleted += convSnap.size;
      if (convSnap.size < 50) break;
    }
  }

  if (options.clearCustomers) {
    result.customersDeleted = await deleteOwnedCollectionDocs(
      ['stores', storeId, 'customers'],
      storeId
    );
  } else if (options.clearOrders) {
    const custPath = `stores/${storeId}/customers`;
    let custSnap;
    try {
      custSnap = await getDocs(
        query(
          collection(db, 'stores', storeId, 'customers'),
          where('ownerId', '==', storeId),
          limit(200)
        )
      );
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, custPath);
    }
    const toReset = custSnap.docs.filter((d) => {
      const data = d.data() as { orderCount?: number; totalSpend?: number };
      return Number(data.orderCount ?? 0) > 0 || Number(data.totalSpend ?? 0) > 0;
    });
    for (let i = 0; i < toReset.length; i += 200) {
      const chunk = toReset.slice(i, i + 200);
      const batch = writeBatch(db);
      chunk.forEach((d) =>
        batch.update(d.ref, {
          orderCount: 0,
          totalSpend: 0,
          updatedAt: serverTimestamp(),
        })
      );
      try {
        await batch.commit();
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, custPath);
      }
      result.customersReset += chunk.length;
    }
  }

  return result;
}

export async function mergeDuplicateCustomers(
  storeId: string,
  groups: Array<{ primaryId: string; duplicateIds: string[] }>
): Promise<{
  mergedGroups: number;
  removedCustomers: number;
  reassignedOrders: number;
  reassignedConversations: number;
}> {
  const validGroups = groups.filter(
    (g) => g.primaryId && Array.isArray(g.duplicateIds) && g.duplicateIds.length > 0
  );
  if (validGroups.length === 0) {
    return {
      mergedGroups: 0,
      removedCustomers: 0,
      reassignedOrders: 0,
      reassignedConversations: 0,
    };
  }

  const custPath = `stores/${storeId}/customers`;
  const ordersPath = `stores/${storeId}/orders`;
  const convsPath = `stores/${storeId}/conversations`;

  const [custSnap, orderSnap, convSnap] = await Promise.all([
    getDocs(
      query(collection(db, 'stores', storeId, 'customers'), where('ownerId', '==', storeId), limit(500))
    ),
    getDocs(
      query(collection(db, 'stores', storeId, 'orders'), where('ownerId', '==', storeId), limit(500))
    ),
    getDocs(
      query(
        collection(db, 'stores', storeId, 'conversations'),
        where('ownerId', '==', storeId),
        limit(500)
      )
    ),
  ]);

  const customerById = new Map<string, Customer>();
  custSnap.docs.forEach((d) =>
    customerById.set(d.id, { id: d.id, ...(d.data() as Omit<Customer, 'id'>) })
  );

  const allOrders = orderSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Order, 'id'>),
  }));
  const allConvs = convSnap.docs.map((d) => ({
    id: d.id,
    ...(d.data() as Omit<Conversation, 'id'>),
  }));

  type UpdateOp = { path: 'customers' | 'orders' | 'conversations'; id: string; data: Record<string, unknown> };
  const updateOps: UpdateOp[] = [];
  const deleteCustomerIds: string[] = [];
  let reassignedOrders = 0;
  let reassignedConversations = 0;
  let mergedGroups = 0;

  for (const group of validGroups) {
    const primary = customerById.get(group.primaryId);
    if (!primary) continue;

    const duplicates = group.duplicateIds
      .filter((id) => id !== group.primaryId && customerById.has(id))
      .map((id) => customerById.get(id)!);
    if (duplicates.length === 0) continue;

    mergedGroups += 1;
    const allMembers = [primary, ...duplicates];
    const memberIdSet = new Set(allMembers.map((m) => m.id));
    const dupIdSet = new Set(duplicates.map((d) => d.id));

    const bestNameMember =
      allMembers.find((m) => !isPlaceholderCustomerName(m.name)) ?? primary;
    const bestHandleMember =
      allMembers.find((m) => /^(meta-fb|meta-ig|wa):/i.test(m.handle ?? '')) ?? primary;
    const bestPhoneMember =
      allMembers.find((m) => Boolean(getCustomerNormalizedPhone(m) && m.phone?.trim())) ??
      allMembers.find((m) => Boolean(m.phone?.trim()));
    const bestAddressMember = allMembers.find(
      (m) => Boolean(m.address?.trim()) && m.address.trim() !== 'To be confirmed'
    );

    const uniqueNotes: string[] = [];
    for (const m of allMembers) {
      const n = (m.notes ?? '').trim();
      if (n && !uniqueNotes.includes(n)) uniqueNotes.push(n);
    }

    const matchingOrders = allOrders.filter((o) => memberIdSet.has(o.customerId));
    const sumOrderCount = allMembers.reduce(
      (acc, m) => acc + Math.max(0, Math.round(Number(m.orderCount ?? 0))),
      0
    );
    const sumTotalSpend = allMembers.reduce(
      (acc, m) => acc + Math.max(0, Number(m.totalSpend ?? 0)),
      0
    );

    const computedOrderCount =
      orderSnap.size < 500
        ? Math.max(0, Math.min(100000, matchingOrders.length))
        : Math.max(0, Math.min(100000, sumOrderCount));
    const computedTotalSpend =
      orderSnap.size < 500
        ? Math.max(
            0,
            Math.min(
              10000000,
              matchingOrders.reduce((acc, o) => acc + Math.max(0, Number(o.total) || 0), 0)
            )
          )
        : Math.max(0, Math.min(10000000, sumTotalSpend));

    const mergedName = clampString(bestNameMember.name, 100) || 'Customer';
    const mergedHandle = clampString(bestHandleMember.handle || primary.handle, 80) || '@shopper';
    const mergedPhone = clampString(bestPhoneMember?.phone ?? '', 32);
    const mergedAddress = clampString(bestAddressMember?.address ?? '', 300);
    const mergedNotes = clampString(uniqueNotes.join(' | '), 500);

    updateOps.push({
      path: 'customers',
      id: primary.id,
      data: {
        name: mergedName,
        handle: mergedHandle,
        phone: mergedPhone,
        address: mergedAddress,
        notes: mergedNotes,
        orderCount: computedOrderCount,
        totalSpend: computedTotalSpend,
      },
    });

    for (const order of allOrders) {
      if (dupIdSet.has(order.customerId)) {
        updateOps.push({
          path: 'orders',
          id: order.id,
          data: {
            customerId: primary.id,
          },
        });
        reassignedOrders += 1;
      }
    }

    for (const conv of allConvs) {
      if (dupIdSet.has(conv.customerId)) {
        updateOps.push({
          path: 'conversations',
          id: conv.id,
          data: {
            customerId: primary.id,
            customerName: mergedName,
            customerHandle: mergedHandle,
          },
        });
        reassignedConversations += 1;
      }
    }

    for (const dup of duplicates) {
      deleteCustomerIds.push(dup.id);
    }
  }

  for (let i = 0; i < updateOps.length; i += 350) {
    const chunk = updateOps.slice(i, i + 350);
    const batch = writeBatch(db);
    const now = serverTimestamp();
    for (const op of chunk) {
      batch.update(doc(db, 'stores', storeId, op.path, op.id), {
        ...op.data,
        updatedAt: now,
      });
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, ordersPath);
    }
  }

  for (let i = 0; i < deleteCustomerIds.length; i += 350) {
    const chunk = deleteCustomerIds.slice(i, i + 350);
    const batch = writeBatch(db);
    for (const dupId of chunk) {
      batch.delete(doc(db, 'stores', storeId, 'customers', dupId));
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, custPath);
    }
  }

  // Keep convsPath referenced clearly in case of future diagnostics
  void convsPath;

  return {
    mergedGroups,
    removedCustomers: deleteCustomerIds.length,
    reassignedOrders,
    reassignedConversations,
  };
}

export async function checkIsSuperAdmin(user: User | null): Promise<boolean> {
  if (!user || !user.emailVerified) return false;
  if (isSuperAdminEmail(user.email)) return true;
  try {
    const snap = await getDoc(doc(db, 'platformAdmins', user.uid));
    return snap.exists();
  } catch {
    return false;
  }
}

export async function fetchAllStoresForSuperAdmin(): Promise<StoreProfile[]> {
  const path = 'stores';
  try {
    const snap = await getDocs(query(collection(db, 'stores'), limit(250)));
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoreProfile, 'id'>),
    }));
    list.sort((a, b) => {
      const aMs = a.createdAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchAllPlatformAdminNotes(): Promise<
  Record<string, PlatformAdminNote>
> {
  const path = 'platformAdminNotes';
  try {
    const snap = await getDocs(query(collection(db, 'platformAdminNotes'), limit(250)));
    const map: Record<string, PlatformAdminNote> = {};
    for (const d of snap.docs) {
      map[d.id] = {
        id: d.id,
        ...(d.data() as Omit<PlatformAdminNote, 'id'>),
      };
    }
    return map;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function fetchStoreTeamCountForSuperAdmin(storeId: string): Promise<number> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'stores', storeId, 'members'),
        where('ownerId', '==', storeId),
        limit(50)
      )
    );
    return snap.size;
  } catch {
    return 0;
  }
}

export async function upsertStoreBillingBySuperAdmin(params: {
  storeId: string;
  planTier: PlanTier;
  planStatus: PlanStatus;
  trialEndsAt: Date | null;
  planExpiresAt: Date | null;
  internalNotes?: string;
  adminEmail: string;
}): Promise<void> {
  if (!isValidPlanTier(params.planTier)) {
    throw new Error('Invalid subscription tier selected.');
  }
  if (!isValidPlanStatus(params.planStatus)) {
    throw new Error('Invalid subscription status selected.');
  }
  const storePath = `stores/${params.storeId}`;
  try {
    await updateDoc(doc(db, 'stores', params.storeId), {
      planTier: params.planTier,
      planStatus: params.planStatus,
      trialEndsAt: params.trialEndsAt ? Timestamp.fromDate(params.trialEndsAt) : null,
      planExpiresAt: params.planExpiresAt ? Timestamp.fromDate(params.planExpiresAt) : null,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, storePath);
  }

  if (params.internalNotes !== undefined) {
    const notePath = `platformAdminNotes/${params.storeId}`;
    try {
      await setDoc(doc(db, 'platformAdminNotes', params.storeId), {
        storeId: params.storeId,
        internalNotes: clampString(params.internalNotes, 2000),
        updatedByEmail: clampString(params.adminEmail, 160).toLowerCase(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, notePath);
    }
  }
}

export async function fetchAllPlatformOnboards(): Promise<PlatformOnboard[]> {
  const path = 'platformOnboards';
  try {
    const snap = await getDocs(query(collection(db, 'platformOnboards'), limit(250)));
    const list = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<PlatformOnboard, 'id'>),
    }));
    list.sort((a, b) => {
      const aMs = a.createdAt?.toMillis?.() ?? a.updatedAt?.toMillis?.() ?? 0;
      const bMs = b.createdAt?.toMillis?.() ?? b.updatedAt?.toMillis?.() ?? 0;
      return bMs - aMs;
    });
    return list;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

export async function createPlatformOnboard(params: {
  shopName: string;
  ownerEmail: string;
  ownerName?: string;
  ownerPhone?: string;
  currency: CurrencyCode;
  planTier: PlanTier;
  planStatus: 'active' | 'trialing';
  trialEndsAt: Date | null;
  planExpiresAt: Date | null;
  internalNotes?: string;
  adminEmail: string;
}): Promise<string> {
  const shopName = clampString(params.shopName, 80);
  const ownerEmail = clampString(params.ownerEmail, 160).toLowerCase();
  if (!shopName) {
    throw new Error('Shop name is required.');
  }
  if (!ownerEmail || !ownerEmail.includes('@')) {
    throw new Error('Valid owner Google email is required.');
  }
  if (!isValidPlanTier(params.planTier)) {
    throw new Error('Invalid subscription tier selected.');
  }

  const path = 'platformOnboards';
  try {
    const existingSnap = await getDocs(
      query(
        collection(db, 'platformOnboards'),
        where('ownerEmail', '==', ownerEmail),
        limit(5)
      )
    );
    const alreadyPending = existingSnap.docs.some(
      (d) => (d.data() as { status?: string }).status === 'pending'
    );
    if (alreadyPending) {
      throw new Error(`A pending onboarding grant already exists for ${ownerEmail}.`);
    }

    const newRef = doc(collection(db, 'platformOnboards'));
    await setDoc(newRef, {
      shopName,
      ownerEmail,
      ownerName: clampString(params.ownerName ?? '', 80),
      ownerPhone: clampString(params.ownerPhone ?? '', 32),
      currency: params.currency,
      planTier: params.planTier,
      planStatus: params.planStatus,
      trialEndsAt: params.trialEndsAt ? Timestamp.fromDate(params.trialEndsAt) : null,
      planExpiresAt: params.planExpiresAt ? Timestamp.fromDate(params.planExpiresAt) : null,
      internalNotes: clampString(params.internalNotes ?? '', 2000),
      status: 'pending',
      createdByEmail: clampString(params.adminEmail, 160).toLowerCase(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return newRef.id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function updatePlatformOnboard(
  onboardId: string,
  params: {
    shopName: string;
    ownerEmail: string;
    ownerName?: string;
    ownerPhone?: string;
    currency: CurrencyCode;
    planTier: PlanTier;
    planStatus: 'active' | 'trialing';
    trialEndsAt: Date | null;
    planExpiresAt: Date | null;
    internalNotes?: string;
  }
): Promise<void> {
  const shopName = clampString(params.shopName, 80);
  const ownerEmail = clampString(params.ownerEmail, 160).toLowerCase();
  if (!shopName) throw new Error('Shop name is required.');
  if (!ownerEmail || !ownerEmail.includes('@')) {
    throw new Error('Valid owner Google email is required.');
  }
  const path = `platformOnboards/${onboardId}`;
  try {
    await updateDoc(doc(db, 'platformOnboards', onboardId), {
      shopName,
      ownerEmail,
      ownerName: clampString(params.ownerName ?? '', 80),
      ownerPhone: clampString(params.ownerPhone ?? '', 32),
      currency: params.currency,
      planTier: params.planTier,
      planStatus: params.planStatus,
      trialEndsAt: params.trialEndsAt ? Timestamp.fromDate(params.trialEndsAt) : null,
      planExpiresAt: params.planExpiresAt ? Timestamp.fromDate(params.planExpiresAt) : null,
      internalNotes: clampString(params.internalNotes ?? '', 2000),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function deletePlatformOnboard(onboardId: string): Promise<void> {
  const path = `platformOnboards/${onboardId}`;
  try {
    await deleteDoc(doc(db, 'platformOnboards', onboardId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}



