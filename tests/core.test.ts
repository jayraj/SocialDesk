import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodRiskMap, getCodRiskForPhone, normalizeRiskPhone } from '../src/utils/codRisk.ts';
import {
  isCourierProviderId,
  parsePathaoSmartPaste,
  sanitizeCourierError,
} from '../src/utils/courierSmartPaste.ts';
import { COURIER_PRESETS, getCourierProviderIdByName } from '../src/config/couriers.ts';
import { sealCourierTokenConfig, unsealCourierTokenConfig } from '../server/courierAdapters.ts';
import { connectSelectedCouriers } from '../server/couriers/connectService.ts';
import { isPlatformLiveReady } from '../server/couriers/platformCredentials.ts';
import { listCourierCapabilities } from '../server/couriers/registry.ts';
import {
  bindStorePathao,
  getPathaoAccessToken,
  getStorePathao,
  sealConnectedPathao,
  unbindStorePathao,
  unsealConnectedPathao,
} from '../server/pathaoCourier.ts';
import {
  buildEffectiveQrPayload,
  buildProductCheckoutUrl,
  buildShopStorefrontUrl,
  sanitizeSafeHttpUrl,
} from '../src/utils/paymentQr.ts';
import { matchCommentAutoReply } from '../src/utils/commentAutoReply.ts';
import {
  combineOptionSelection,
  formatColorToken,
  parseColorToken,
  resolveColorSwatchFromOption,
  sanitizeColorsList,
  splitInitialOption,
} from '../src/utils/productColors.ts';
import {
  findDuplicateCustomerGroups,
  findMatchingCustomer,
  normalizeCustomerPhone,
  normalizeInstagramUsername,
} from '../src/utils/customerIdentity.ts';
import { formatMoney } from '../src/utils/formatters.ts';
import {
  computeTrialEndDate,
  DEFAULT_SIGNUP_TRIAL_DAYS,
  formatPlanPrice,
  getPlanDefinition,
  getSubscriptionHealth,
  getTrialDaysRemaining,
  isSuperAdminEmail,
  PLAN_CATALOG,
} from '../src/config/plans.ts';
import {
  buildOrdersReportCsv,
  computeChannelPerformance,
  computeConversionFunnel,
  computeLiveInboxQueueMetrics,
  computeRepeatBuyerMetrics,
  computeRepPerformance,
} from '../src/utils/dashboardMetrics.ts';
import {
  buildInstagramCommentIdentity,
  fetchInstagramAccountComments,
  flattenIgMediaComments,
  isSelfInstagramComment,
  shouldFetchDirectIgComments,
} from '../server/utils/instagramComments.ts';
import {
  extractMetaDmText,
  fetchMetaConversationsMessages,
  isSelfMetaDmSender,
} from '../server/utils/metaMessages.ts';
import {
  clampMetaMessageText,
  isSyntheticIgRecipientId,
  isValidMetaRecipientId,
  normalizeMetaRecipientId,
  translateMetaGraphError,
} from '../server/metaConfig.ts';
import {
  consumeOAuthState,
  createOAuthState,
  pollOrConsumeOAuthExchange,
  savePendingOAuthCallback,
} from '../server/metaOAuth.ts';
import {
  CODE39_PATTERNS,
  buildCode39SvgMarkup,
  encodeCode39Bars,
  sanitizeCode39Value,
} from '../src/utils/shippingLabel.ts';
import {
  buildIncomingMessagePushPayload,
  buildNewOrderPushPayload,
  normalizePushSubscriptionInput,
  removePushSubscription,
  sanitizePushUrl,
  upsertPushSubscription,
} from '../server/pushNotifications.ts';
import type { WebPushSubscriptionRecord } from '../server/pushNotifications.ts';
import { parseNotificationTarget, urlBase64ToUint8Array } from '../src/utils/pushHelpers.ts';
import {
  computeEffectiveShippingFee,
  computeFreeShippingNudge,
  normalizeFreeShippingThreshold,
} from '../src/utils/shippingThreshold.ts';
import {
  isValidDraftId,
  listAbandonedDraftsFromMap,
  removeAbandonedDraftInMap,
  upsertAbandonedDraftInMap,
} from '../server/abandonedCheckouts.ts';
import type { AbandonedCheckoutDraft } from '../server/abandonedCheckouts.ts';
import type { Conversation, Customer, Order } from '../src/types/socialdesk.ts';

function makeCustomer(overrides: Partial<Customer>): Customer {
  return {
    id: overrides.id ?? 'cust-1',
    ownerId: 'store-1',
    name: overrides.name ?? 'Nadia Gomez',
    handle: overrides.handle ?? '@nadia.gomez',
    channel: overrides.channel ?? 'facebook',
    phone: overrides.phone ?? '',
    address: overrides.address ?? '',
    notes: overrides.notes ?? '',
    orderCount: overrides.orderCount ?? 0,
    totalSpend: overrides.totalSpend ?? 0,
  };
}

function makeOrder(overrides: Partial<Order>): Order {
  return {
    id: overrides.id ?? 'ord-1',
    ownerId: 'store-1',
    orderNumber: 'ORD-1001',
    customerId: 'cust-1',
    customerName: 'Asha',
    customerPhone: '9801234567',
    conversationId: 'conv-1',
    channel: 'facebook',
    items: [],
    subtotal: 1000,
    shippingFee: 100,
    total: 1100,
    status: 'pending',
    shippingAddress: 'Kathmandu',
    paymentMethod: 'cod',
    ...overrides,
  };
}

test('codRisk normalizes Nepal and formatted phone numbers to last 10 digits', () => {
  assert.equal(normalizeRiskPhone('+977 980-123-4567'), '9801234567');
  assert.equal(normalizeRiskPhone('9801234567'), '9801234567');
  assert.equal(normalizeRiskPhone('12345'), '');
});

test('codRisk flags watch (1) and high (2+) cancelled COD orders and ignores prepaid cancels', () => {
  const orders = [
    makeOrder({ id: '1', customerPhone: '+977 9801111111', paymentMethod: 'cod', status: 'cancelled' }),
    makeOrder({ id: '2', customerPhone: '9802222222', paymentMethod: 'cod', status: 'cancelled' }),
    makeOrder({ id: '3', customerPhone: '980-222-2222', paymentMethod: 'cod', status: 'cancelled' }),
    makeOrder({ id: '4', customerPhone: '9803333333', paymentMethod: 'esewa', status: 'cancelled' }),
    makeOrder({ id: '5', customerPhone: '9801111111', paymentMethod: 'cod', status: 'shipped' }),
  ];

  const map = buildCodRiskMap(orders);
  const watch = getCodRiskForPhone(map, '9801111111');
  assert.equal(watch?.cancelledCodCount, 1);
  assert.equal(watch?.shippedCount, 1);
  assert.equal(watch?.riskLevel, 'watch');

  const high = getCodRiskForPhone(map, '+977-9802222222');
  assert.equal(high?.cancelledCodCount, 2);
  assert.equal(high?.riskLevel, 'high');

  assert.equal(getCodRiskForPhone(map, '9803333333'), null);
});

test('paymentQr sanitizes unsafe schemes and builds checkout/storefront URLs', () => {
  assert.equal(sanitizeSafeHttpUrl('javascript:alert(1)'), '');
  assert.equal(sanitizeSafeHttpUrl('https://shop.example/pay'), 'https://shop.example/pay');

  const upi = buildEffectiveQrPayload({
    paymentQrPayload: 'upi://pay?pa=shop@upi',
    amount: 250,
    currency: 'INR',
    orderNumber: 'ORD-99',
    storeName: 'Studio',
  });
  assert.match(upi, /am=250\.00/);
  assert.match(upi, /tn=ORD-99/);

  const buyUrl = buildProductCheckoutUrl({
    origin: 'https://app.example/',
    storeId: 'store 1',
    productId: 'prod-9',
    variant: 'Black / M',
    channel: 'instagram',
  });
  assert.equal(
    buyUrl,
    'https://app.example/buy/store%201/prod-9?v=Black+%2F+M&ch=instagram'
  );

  assert.equal(
    buildShopStorefrontUrl({ origin: 'https://app.example/', storeId: 'store_1' }),
    'https://app.example/shop/store_1'
  );
});

test('commentAutoReply matches price keyword, resolves product, and embeds checkout link', () => {
  const result = matchCommentAutoReply(
    'pp please black',
    'Sita Sharma',
    {
      enabled: true,
      storeId: 'store-1',
      appOrigin: 'https://app.example',
      storeName: 'Studio Shop',
      currency: 'NPR',
      shippingFee: 100,
    },
    [
      {
        id: 'p1',
        name: 'Linen Kurta',
        sku: 'LK-01',
        price: 1850,
        stock: 5,
        variants: ['Black', 'White'],
        active: true,
      },
    ],
    { postCaption: 'New drop SKU: LK-01' }
  );

  assert.equal(result.matched, true);
  assert.equal(result.primaryTopic, 'price');
  assert.equal(result.matchedProductId, 'p1');
  assert.equal(result.matchedVariant, 'Black');
  assert.match(result.replyText, /Linen Kurta/);
  assert.match(result.replyText, /https:\/\/app\.example\/buy\/store-1\/p1/);
});

test('formatMoney formats NPR and USD cleanly', () => {
  assert.equal(formatMoney(1250, 'NPR'), 'Rs 1250.00');
  assert.equal(formatMoney(49.5, 'USD'), '$49.50');
});

test('customerIdentity matches WhatsApp +977 and web phones, IG usernames, and avoids false merges', () => {
  assert.equal(normalizeCustomerPhone('+977 980-123-4567'), '9801234567');
  assert.equal(normalizeCustomerPhone('09801234567'), '9801234567');
  assert.equal(normalizeInstagramUsername('meta-ig:ig_Sita.K'), 'sita.k');
  assert.equal(normalizeInstagramUsername('meta-ig:17841401234567'), '');

  const waCustomer = makeCustomer({
    id: 'c-wa',
    name: 'Sita Sharma',
    channel: 'whatsapp',
    handle: 'wa:9779801234567',
    phone: '+9779801234567',
    orderCount: 1,
    totalSpend: 1500,
  });
  const fbPsidOne = makeCustomer({
    id: 'c-fb-1',
    name: 'Asha Rai',
    channel: 'facebook',
    handle: 'meta-fb:100200300400',
  });
  const igUser = makeCustomer({
    id: 'c-ig-1',
    name: 'Sita K',
    channel: 'instagram',
    handle: 'meta-ig:ig_sita.k',
  });

  // Web checkout with 10-digit local phone matches WhatsApp +977 customer
  const webMatch = findMatchingCustomer(
    [waCustomer, fbPsidOne],
    {
      name: 'Sita S',
      channel: 'facebook',
      phone: '9801234567',
      handle: 'web:9801234567',
    },
    { allowSameChannelNameMatch: false }
  );
  assert.equal(webMatch?.customer.id, 'c-wa');

  // Simulated DM / IG handle matches IG comment user
  const igMatch = findMatchingCustomer([igUser], {
    name: 'Sita K',
    channel: 'instagram',
    handle: '@sita.k',
  });
  assert.equal(igMatch?.customer.id, 'c-ig-1');

  // Never match two distinct real FB PSIDs even if they share the exact same name
  const noPsidMerge = findMatchingCustomer([fbPsidOne], {
    name: 'Asha Rai',
    channel: 'facebook',
    handle: 'meta-fb:999888777666',
  });
  assert.equal(noPsidMerge, null);
});

test('findDuplicateCustomerGroups clusters duplicates and selects the strongest primary record', () => {
  const customers: Customer[] = [
    makeCustomer({
      id: 'dup-web',
      name: 'Web Customer',
      channel: 'facebook',
      handle: 'web:9801112233',
      phone: '9801112233',
      orderCount: 0,
      totalSpend: 0,
    }),
    makeCustomer({
      id: 'primary-wa',
      name: 'Ramesh Thapa',
      channel: 'whatsapp',
      handle: 'wa:9779801112233',
      phone: '+9779801112233',
      orderCount: 2,
      totalSpend: 3400,
    }),
    makeCustomer({
      id: 'sim-1',
      name: 'Nadia Gomez',
      channel: 'facebook',
      handle: '@nadia.gomez',
      orderCount: 1,
      totalSpend: 1200,
    }),
    makeCustomer({
      id: 'sim-2',
      name: 'Nadia Gomez',
      channel: 'facebook',
      handle: '@nadia.gomez',
      orderCount: 0,
      totalSpend: 0,
    }),
    makeCustomer({
      id: 'unique-fb-1',
      name: 'Hari KC',
      channel: 'facebook',
      handle: 'meta-fb:111222333444',
    }),
    makeCustomer({
      id: 'unique-fb-2',
      name: 'Hari KC',
      channel: 'facebook',
      handle: 'meta-fb:555666777888',
    }),
  ];

  const groups = findDuplicateCustomerGroups(customers);
  assert.equal(groups.length, 2);

  const waGroup = groups.find((g) => g.primary.id === 'primary-wa');
  assert.ok(waGroup);
  assert.deepEqual(
    waGroup.duplicates.map((d) => d.id),
    ['dup-web']
  );

  const simGroup = groups.find((g) => g.primary.id === 'sim-1');
  assert.ok(simGroup);
  assert.deepEqual(
    simGroup.duplicates.map((d) => d.id),
    ['sim-2']
  );
});

test('plans config formats NPR/USD tiers, checks super admin email case-insensitively, and computes trials', () => {
  assert.equal(formatPlanPrice('starter', 'NPR'), 'Rs 0');
  assert.equal(formatPlanPrice('growth', 'NPR'), 'Rs 1,499');
  assert.equal(formatPlanPrice('pro', 'USD'), '$35');
  assert.equal(getPlanDefinition('unknown').id, 'starter');
  assert.equal(PLAN_CATALOG.growth.trialDays, DEFAULT_SIGNUP_TRIAL_DAYS);

  assert.equal(isSuperAdminEmail('Jayraj.Bhatta@gmail.com '), true);
  assert.equal(isSuperAdminEmail('other@example.com'), false);

  const now = Date.UTC(2026, 0, 1, 0, 0, 0);
  const in14Days = computeTrialEndDate(14, now);
  assert.equal(getTrialDaysRemaining(in14Days, now), 14);
  assert.equal(getTrialDaysRemaining(now - 1000, now), 0);
});

test('dashboardMetrics computes live inbox SLA, channel funnel, repeat buyers, and CSV cleanly', () => {
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  const conversations: Conversation[] = [
    {
      id: 'c1',
      ownerId: 'store-1',
      customerId: 'cust-1',
      customerName: 'Sita',
      customerHandle: '@sita',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'price_inquiry',
      lastMessage: 'Price?',
      unread: true,
      assignedToUid: 'rep-1',
      updatedAt: new Date(now - 45 * 60 * 1000) as unknown as Conversation['updatedAt'],
    },
    {
      id: 'c2',
      ownerId: 'store-1',
      customerId: 'cust-2',
      customerName: 'Ram',
      customerHandle: '@ram',
      channel: 'facebook',
      status: 'order_pending',
      intent: 'order_intent',
      lastMessage: 'Send QR',
      unread: true,
      updatedAt: new Date(now - 10 * 60 * 1000) as unknown as Conversation['updatedAt'],
    },
  ];

  const queue = computeLiveInboxQueueMetrics(conversations, now);
  assert.equal(queue.unreadCount, 2);
  assert.equal(queue.unassignedUnreadCount, 1);
  assert.equal(queue.waitingOver30mCount, 1);
  assert.equal(queue.perRepOpenCounts['rep-1'].open, 1);
  assert.equal(queue.perRepOpenCounts['rep-1'].unread, 1);

  const o1 = makeOrder({
    id: 'o1',
    customerId: 'cust-1',
    channel: 'instagram',
    status: 'confirmed',
    paymentStatus: 'paid',
    total: 2000,
    createdAt: new Date(now - 86400000) as unknown as Order['createdAt'],
  });
  const o2 = makeOrder({
    id: 'o2',
    customerId: 'cust-1',
    channel: 'web',
    status: 'paid',
    paymentStatus: 'paid',
    total: 1500,
    createdAt: new Date(now - 1000) as unknown as Order['createdAt'],
  });

  const channels = computeChannelPerformance({
    conversationsInRange: conversations,
    createdInRange: [o1, o2],
    confirmedInRange: [o1, o2],
    totalSales: 3500,
    isOrderPaid: (o) => o.paymentStatus === 'paid' || o.status === 'paid',
  });
  const igRow = channels.find((c) => c.channel === 'instagram');
  const webRow = channels.find((c) => c.channel === 'web');
  assert.equal(igRow?.inquiries, 1);
  assert.equal(igRow?.confirmedCount, 1);
  assert.equal(igRow?.conversionRate, 100);
  assert.equal(webRow?.confirmedCount, 1);

  const repeat = computeRepeatBuyerMetrics({
    allOrders: [o1, o2],
    confirmedInRange: [o2],
    isOrderConfirmedOrPaid: (o) => o.status !== 'cancelled',
  });
  assert.equal(repeat.repeatOrdersCount, 1);
  assert.equal(repeat.repeatOrderRate, 100);

  const csv = buildOrdersReportCsv([o1]);
  assert.match(csv, /Order Number/);
  assert.match(csv, /Instagram/);
  assert.match(csv, /2000\.00/);
});

test('getSubscriptionHealth detects expired, expiring soon, past due, suspended, and healthy states', () => {
  const now = Date.UTC(2026, 5, 1, 12, 0, 0);
  const dayMs = 24 * 60 * 60 * 1000;

  assert.equal(getSubscriptionHealth({ planStatus: 'suspended' }, now).health, 'suspended');
  assert.equal(getSubscriptionHealth({ planStatus: 'past_due' }, now).health, 'past_due');

  const expiredTrial = getSubscriptionHealth(
    { planStatus: 'trialing', trialEndsAt: now - 1000 },
    now
  );
  assert.equal(expiredTrial.health, 'expired');
  assert.match(expiredTrial.label, /Trial Expired/);

  const expiredPaid = getSubscriptionHealth(
    { planStatus: 'active', planExpiresAt: now - dayMs },
    now
  );
  assert.equal(expiredPaid.health, 'expired');
  assert.match(expiredPaid.label, /Expired/);

  const expiringSoon = getSubscriptionHealth(
    { planStatus: 'trialing', trialEndsAt: now + 3 * dayMs },
    now
  );
  assert.equal(expiringSoon.health, 'expiring_soon');
  assert.equal(expiringSoon.daysLeft, 3);

  const healthyPaid = getSubscriptionHealth(
    { planStatus: 'active', planExpiresAt: now + 20 * dayMs },
    now
  );
  assert.equal(healthyPaid.health, 'healthy');
  assert.equal(healthyPaid.daysLeft, 20);
});

test('instagramComments identifies self comments, builds fallback sender identities, and flattens nested replies', () => {
  assert.equal(
    isSelfInstagramComment({
      fromId: '178414000999',
      igAccountId: '178414000999',
      igUsername: 'myshop',
    }),
    true
  );
  assert.equal(
    isSelfInstagramComment({
      username: '@MyShop',
      igAccountId: '178414000999',
      igUsername: 'myshop',
    }),
    true
  );
  assert.equal(
    isSelfInstagramComment({
      fromId: '999',
      username: 'buyer_sita',
      igAccountId: '178414000999',
      igUsername: 'myshop',
    }),
    false
  );

  assert.deepEqual(
    buildInstagramCommentIdentity({
      commentId: 'c_101',
      fromId: '',
      username: '@sita.k',
    }),
    { senderId: 'ig_sita.k', senderName: '@sita.k' }
  );

  assert.deepEqual(
    buildInstagramCommentIdentity({
      commentId: 'c_9988',
      fromId: '',
      username: '',
    }),
    { senderId: 'c_9988', senderName: 'Instagram Shopper (9988)' }
  );

  assert.equal(
    shouldFetchDirectIgComments(
      { id: 'm1', comments_count: 3, comments: { data: [] } },
      { strippedFromField: false }
    ),
    true
  );
  assert.equal(
    shouldFetchDirectIgComments(
      { id: 'm2', comments_count: 0, comments: { data: [] } },
      { strippedFromField: false }
    ),
    false
  );

  const flat = flattenIgMediaComments([
    {
      id: 'media_1',
      caption: 'Kurta Drop',
      comments: {
        data: [
          {
            id: 'c1',
            text: 'pp',
            replies: { data: [{ id: 'r1', text: 'Size M?' }, { id: 'c1', text: 'dup' }] },
          },
        ],
      },
    },
  ]);
  assert.deepEqual(
    flat.map((e) => e.comment.id),
    ['c1', 'r1']
  );
});

test('fetchInstagramAccountComments falls back when fields are stripped and fetches direct media comments', async () => {
  const calls: string[] = [];
  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);

    // First attempt with from{id,username} fails like restricted IG Graph nodes
    if (url.includes('/ig_1/media') && url.includes('from%7Bid%2Cusername%7D')) {
      return new Response(
        JSON.stringify({ error: { code: 100, message: 'Tried accessing nonexisting field (from)' } }),
        { status: 400 }
      );
    }

    // Fallback media call succeeds with inline comment missing replies/count truncated
    if (url.includes('/ig_1/media')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'm_reel_1',
              caption: 'Summer Linen Set',
              comments_count: 2,
              comments: { data: [] },
            },
          ],
        }),
        { status: 200 }
      );
    }

    // Direct /{mediaId}/comments fallback returns the buyer comment
    if (url.includes('/m_reel_1/comments')) {
      return new Response(
        JSON.stringify({
          data: [
            {
              id: 'ig_comm_555',
              text: 'Price kati ho?',
              username: 'asha.buyer',
              timestamp: '2026-06-01T10:00:00+0000',
            },
          ],
        }),
        { status: 200 }
      );
    }

    return new Response(JSON.stringify({ data: [] }), { status: 200 });
  }) as typeof fetch;

  const result = await fetchInstagramAccountComments({
    graphBaseUrl: 'https://graph.facebook.com/v22.0',
    igAccountId: 'ig_1',
    pageToken: 'tok_test',
    fetchFn: mockFetch,
  });

  assert.equal(result.ok, true);
  assert.equal(result.flatComments.length, 1);
  assert.equal(result.flatComments[0].comment.id, 'ig_comm_555');
  assert.equal(result.flatComments[0].mediaId, 'm_reel_1');
  assert.ok(calls.some((u) => u.includes('/m_reel_1/comments')));
});

test('metaMessages extracts Messenger and IG DM text, filters self replies, and falls back on restricted fields', async () => {
  assert.equal(extractMetaDmText({ message: '  Hi there  ' }), 'Hi there');
  assert.equal(extractMetaDmText({ sticker: '12345' }), '[Sent sticker]');
  assert.equal(
    extractMetaDmText({ attachments: { data: [{ mime_type: 'image/jpeg' }] } }),
    '[Sent image attachment]'
  );
  assert.equal(isSelfMetaDmSender({ senderId: 'page_1', pageId: 'page_1' }), true);
  assert.equal(
    isSelfMetaDmSender({
      senderUsername: '@MyShop',
      pageId: 'page_1',
      igUsername: 'myshop',
    }),
    true
  );

  const nowMs = Date.UTC(2026, 6, 1, 12, 0, 0);
  const recentIso = new Date(nowMs - 60_000).toISOString();
  const olderIso = new Date(nowMs - 120_000).toISOString();
  const staleIso = new Date(nowMs - 45 * 24 * 60 * 60 * 1000).toISOString();

  const mockFetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    // Simulate Graph rejecting sticker/attachments first call and succeeding on minimal fields
    if (url.includes('sticker')) {
      return new Response(
        JSON.stringify({ error: { code: 100, message: 'Nonexisting field (sticker)' } }),
        { status: 400 }
      );
    }
    return new Response(
      JSON.stringify({
        data: [
          {
            id: 't_recent',
            updated_time: recentIso,
            participants: {
              data: [
                { id: 'page_1', name: 'My Shop' },
                { id: 'psid_99', name: 'Ramesh Adhikari' },
              ],
            },
            messages: {
              // Newest first from Meta
              data: [
                {
                  id: 'm_2',
                  message: 'Available in Kathmandu?',
                  from: { id: 'psid_99', name: 'Ramesh Adhikari' },
                  created_time: recentIso,
                },
                {
                  id: 'm_self',
                  message: 'Instant greeting from Page',
                  from: { id: 'page_1', name: 'My Shop' },
                  created_time: olderIso,
                },
                {
                  id: 'm_1',
                  message: 'Hello!',
                  from: { id: 'psid_99', name: 'Ramesh Adhikari' },
                  created_time: olderIso,
                },
              ],
            },
          },
          {
            id: 't_stale',
            updated_time: staleIso,
            messages: {
              data: [
                {
                  id: 'm_old',
                  message: 'Old chat',
                  from: { id: 'psid_old', name: 'Old User' },
                  created_time: staleIso,
                },
              ],
            },
          },
        ],
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const res = await fetchMetaConversationsMessages({
    graphBaseUrl: 'https://graph.facebook.com/v21.0',
    pageId: 'page_1',
    pageToken: 'tok_page',
    platform: 'messenger',
    nowMs,
    fetchFn: mockFetch,
  });

  assert.equal(res.ok, true);
  assert.equal(res.conversationsChecked, 1);
  assert.deepEqual(
    res.items.map((i) => ({ id: i.id, senderId: i.senderId, senderName: i.senderName, text: i.text })),
    [
      { id: 'm_1', senderId: 'psid_99', senderName: 'Ramesh Adhikari', text: 'Hello!' },
      {
        id: 'm_2',
        senderId: 'psid_99',
        senderName: 'Ramesh Adhikari',
        text: 'Available in Kathmandu?',
      },
    ]
  );
});

test('productColors parses presets, custom hex, Nepali aliases, and splits/combines checkout options', () => {
  assert.deepEqual(parseColorToken('Navy Blue'), {
    label: 'Navy Blue',
    hex: '#1E3A5F',
    raw: 'Navy Blue',
    isCustomHex: false,
  });
  assert.deepEqual(parseColorToken('Dust Rose|#D98A9C'), {
    label: 'Dust Rose',
    hex: '#D98A9C',
    raw: 'Dust Rose|#D98A9C',
    isCustomHex: true,
  });
  assert.equal(parseColorToken('kalo').hex, '#18181B');
  assert.equal(formatColorToken('Black', '#18181b'), 'Black');
  assert.equal(formatColorToken('Dust Rose', '#d98a9c'), 'Dust Rose|#D98A9C');
  assert.deepEqual(sanitizeColorsList(['Sage', 'sage', 'Terracotta|#c26b4a', 'Dust Rose|#d98a9c', '  ']), [
    'Sage',
    'Terracotta',
    'Dust Rose|#D98A9C',
  ]);

  assert.equal(combineOptionSelection('Terracotta|#C26B4A', 'L'), 'Terracotta / L');
  assert.deepEqual(splitInitialOption('Terracotta / L', ['Sage', 'Terracotta|#C26B4A'], ['M', 'L']), {
    color: 'Terracotta',
    variant: 'L',
  });
  assert.deepEqual(resolveColorSwatchFromOption('Dust Rose / L', ['Dust Rose|#D98A9C']), {
    label: 'Dust Rose',
    hex: '#D98A9C',
  });

  const reply = matchCommentAutoReply(
    'pp terracotta L',
    'Mina Gurung',
    {
      enabled: true,
      storeId: 'store-1',
      appOrigin: 'https://app.example',
      storeName: 'Studio Shop',
      currency: 'NPR',
      shippingFee: 100,
    },
    [
      {
        id: 'p-wrap',
        name: 'Cashmere Wrap',
        sku: 'CW-01',
        price: 3800,
        stock: 6,
        variants: ['M', 'L'],
        colors: ['Cream', 'Terracotta|#C26B4A'],
        active: true,
      },
    ],
    { postCaption: 'SKU: CW-01' }
  );
  assert.equal(reply.matched, true);
  assert.equal(reply.matchedVariant, 'Terracotta / L');
  assert.match(reply.replyText, /v=Terracotta\+%2F\+L/);
});

test('Instagram reply helpers enforce 1000-char limit, detect synthetic ig_ IDs, and translate subcodes', () => {
  const longText = 'A'.repeat(1250);
  const clampedIg = clampMetaMessageText(longText, 'instagram', 'dm');
  assert.equal(clampedIg.length, 1000);
  assert.ok(clampedIg.endsWith('…'));

  const clampedFb = clampMetaMessageText(longText, 'facebook', 'dm');
  assert.equal(clampedFb.length, 1250);

  const clampedIgComment = clampMetaMessageText('B'.repeat(2500), 'instagram', 'comment');
  assert.equal(clampedIgComment.length, 2200);

  assert.equal(isSyntheticIgRecipientId('instagram', 'ig_sita.k'), true);
  assert.equal(isSyntheticIgRecipientId('instagram', 'IG_Sita'), true);
  assert.equal(isSyntheticIgRecipientId('instagram', '17841401234567'), false);
  assert.equal(isSyntheticIgRecipientId('facebook', 'ig_sita.k'), false);

  assert.equal(normalizeMetaRecipientId(' meta-fb:100200300400 '), '100200300400');
  assert.equal(normalizeMetaRecipientId('meta-ig:17841401234567'), '17841401234567');
  assert.equal(isValidMetaRecipientId('100200300400'), true);
  assert.equal(isValidMetaRecipientId('meta-fb:100200300400'), true);
  assert.equal(isValidMetaRecipientId('123456_789012'), false);
  assert.equal(isValidMetaRecipientId('fb_user_1'), false);
  assert.equal(isValidMetaRecipientId('ig_sita.k'), false);
  assert.equal(isValidMetaRecipientId('bimal.khadka'), false);
  assert.equal(isValidMetaRecipientId(''), false);

  const invalidRecipient = translateMetaGraphError({
    code: 100,
    message: '(#100) Param recipient[id] must be a valid ID string (e.g., "123")',
    isCommentReply: false,
  });
  assert.equal(invalidRecipient.category, 'invalid_request');
  assert.match(invalidRecipient.userMessage, /numeric Meta messaging ID/i);

  const ineligible = translateMetaGraphError({
    code: 100,
    error_subcode: 2534025,
    message: 'Invalid comment for private reply',
    isCommentReply: true,
  });
  assert.equal(ineligible.category, 'window_closed');
  assert.match(ineligible.userMessage, /Instagram comment/i);

  const tooLong = translateMetaGraphError({
    code: 100,
    error_subcode: 2534038,
    message: 'Text exceeds max length',
    isCommentReply: true,
  });
  assert.match(tooLong.userMessage, /1,000-character/i);

  const unavailable = translateMetaGraphError({
    code: 200,
    error_subcode: 1545041,
    message: 'Person unavailable',
    isCommentReply: true,
  });
  assert.match(unavailable.actionHint, /message requests|Instagram Tester/i);
});

test('commentAutoReply keeps auto-reply within 980 chars and preserves checkout URL', () => {
  const longPolicy = 'Fast nationwide doorstep delivery across Nepal. '.repeat(30);
  const res = matchCommentAutoReply(
    'price and delivery please',
    'Ramesh',
    {
      enabled: true,
      storeId: 'store-99',
      appOrigin: 'https://shop.example',
      storeName: 'Studio',
      currency: 'NPR',
      shippingFee: 150,
      shippingPolicy: longPolicy,
    },
    [
      {
        id: 'prod-long',
        name: 'Handwoven Silk Pashmina Shawl',
        sku: 'HSP-99',
        price: 4500,
        stock: 8,
        active: true,
      },
    ],
    { postCaption: 'SKU: HSP-99' }
  );

  assert.equal(res.matched, true);
  assert.ok(res.replyText.length <= 980, `Expected <= 980 chars, got ${res.replyText.length}`);
  assert.match(res.replyText, /https:\/\/shop\.example\/buy\/store-99\/prod-long/);
});

test('parsePathaoSmartPaste extracts credentials from multi-line, env, and JSON snippets', () => {
  const labeled = parsePathaoSmartPaste(`
    Client ID: 12345-abc
    Client Secret: secret_value_99
    Account Email: owner@shop.com
    Password: my-strong-password
    Store ID: 77
  `);
  assert.equal(labeled.clientId, '12345-abc');
  assert.equal(labeled.clientSecret, 'secret_value_99');
  assert.equal(labeled.username, 'owner@shop.com');
  assert.equal(labeled.password, 'my-strong-password');
  assert.equal(labeled.pathaoStoreId, '77');
  assert.equal(labeled.detectedCount, 5);

  const envBlock = parsePathaoSmartPaste(
    'PATHAO_CLIENT_ID="cid-88"\nPATHAO_CLIENT_SECRET="sec-88"\nEMAIL=seller@example.com'
  );
  assert.equal(envBlock.clientId, 'cid-88');
  assert.equal(envBlock.clientSecret, 'sec-88');
  assert.equal(envBlock.username, 'seller@example.com');
  assert.equal(envBlock.detectedCount, 3);

  const jsonBlock = parsePathaoSmartPaste(
    JSON.stringify({
      client_id: 'j-cid',
      client_secret: 'j-sec',
      username: 'json@shop.com',
      password: 'pw',
    })
  );
  assert.equal(jsonBlock.clientId, 'j-cid');
  assert.equal(jsonBlock.clientSecret, 'j-sec');
  assert.equal(jsonBlock.username, 'json@shop.com');
  assert.equal(jsonBlock.password, 'pw');
  assert.equal(jsonBlock.detectedCount, 4);

  assert.equal(parsePathaoSmartPaste('random text with no keys').detectedCount, 0);
});

test('sanitizeCourierError redacts raw tokens and validates provider helpers', () => {
  const redacted = sanitizeCourierError(
    'Auth failed for Token abcdef1234567890abcdef1234567890',
    'Fallback'
  );
  assert.ok(!redacted.includes('abcdef1234567890abcdef1234567890'));
  assert.match(redacted, /\[redacted\]/);

  assert.equal(isCourierProviderId('pathao'), true);
  assert.equal(isCourierProviderId('ncm'), true);
  assert.equal(isCourierProviderId('upaya'), true);
  assert.equal(isCourierProviderId('fedex'), false);

  assert.equal(getCourierProviderIdByName('Pathao Parcel'), 'pathao');
  assert.equal(getCourierProviderIdByName('Nepal Can Move (NCM)'), 'ncm');
  assert.equal(getCourierProviderIdByName('Upaya'), 'upaya');
  assert.equal(getCourierProviderIdByName('Self Delivery'), null);

  const apiCouriers = COURIER_PRESETS.filter((c) => c.integrationMode === 'api').map((c) => c.id);
  assert.deepEqual(apiCouriers, ['pathao', 'ncm', 'upaya']);
});

test('sealCourierTokenConfig round-trips NCM/Upaya tokens and rejects cross-provider prefixes', () => {
  const prevKey = process.env.META_TOKEN_ENCRYPTION_KEY;
  process.env.META_TOKEN_ENCRYPTION_KEY = 'unit-test-encryption-key-for-couriers-32b';
  try {
    const sealedNcm = sealCourierTokenConfig('ncm', {
      env: 'live',
      connectionMode: 'byo_merchant',
      apiToken: 'ncm-secret-token-xyz',
      locationId: 'TINKUNE',
      locationName: 'Tinkune Hub',
      accountLabel: 'NCM (••••-xyz)',
    });
    assert.ok(sealedNcm.startsWith('ncm:v1:'));
    assert.ok(!sealedNcm.includes('ncm-secret-token-xyz'));

    const unsealedNcm = unsealCourierTokenConfig('ncm', sealedNcm);
    assert.ok(unsealedNcm);
    assert.equal(unsealedNcm.apiToken, 'ncm-secret-token-xyz');
    assert.equal(unsealedNcm.locationId, 'TINKUNE');

    // Cross-provider prefix rejection
    assert.equal(unsealCourierTokenConfig('upaya', sealedNcm), null);
    assert.equal(unsealCourierTokenConfig('ncm', 'pth:v1:bad:bad:bad'), null);

    const sealedUpaya = sealCourierTokenConfig('upaya', {
      env: 'sandbox',
      connectionMode: 'byo_merchant',
      apiToken: 'upaya-test-key-1234',
      locationId: 'KTM-HUB',
      locationName: 'Kathmandu Hub',
      accountLabel: 'Upaya Sandbox',
    });
    assert.ok(sealedUpaya.startsWith('upy:v1:'));
    assert.equal(unsealCourierTokenConfig('upaya', sealedUpaya)?.apiToken, 'upaya-test-key-1234');
    assert.equal(unsealCourierTokenConfig('ncm', sealedUpaya), null);
  } finally {
    if (prevKey === undefined) delete process.env.META_TOKEN_ENCRYPTION_KEY;
    else process.env.META_TOKEN_ENCRYPTION_KEY = prevKey;
  }
});

test('modular courier registry reports capabilities and env-gated live readiness', () => {
  const keys = [
    'PATHAO_MASTER_CLIENT_ID',
    'PATHAO_MASTER_CLIENT_SECRET',
    'PATHAO_MASTER_USERNAME',
    'PATHAO_MASTER_PASSWORD',
    'NCM_MASTER_API_TOKEN',
    'UPAYA_MASTER_API_KEY',
  ] as const;
  const saved = new Map<string, string | undefined>(keys.map((k) => [k, process.env[k]]));

  try {
    for (const k of keys) delete process.env[k];

    const caps = listCourierCapabilities();
    assert.deepEqual(
      caps.map((c) => c.provider),
      ['pathao', 'ncm', 'upaya']
    );
    assert.ok(caps.every((c) => c.supportsOneClick));
    assert.ok(caps.every((c) => c.platformLiveReady === false));
    assert.equal(isPlatformLiveReady('pathao'), false);

    process.env.PATHAO_MASTER_CLIENT_ID = 'cid';
    process.env.PATHAO_MASTER_CLIENT_SECRET = 'sec';
    process.env.PATHAO_MASTER_USERNAME = 'ops@example.com';
    assert.equal(isPlatformLiveReady('pathao'), false);

    process.env.PATHAO_MASTER_PASSWORD = 'pw';
    assert.equal(isPlatformLiveReady('pathao'), true);
    assert.equal(
      listCourierCapabilities().find((c) => c.provider === 'pathao')?.platformLiveReady,
      true
    );
  } finally {
    for (const k of keys) {
      const prev = saved.get(k);
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
  }
});

test('connectSelectedCouriers connects multiple providers in sandbox mode and deduplicates IDs', async () => {
  const prevKey = process.env.META_TOKEN_ENCRYPTION_KEY;
  process.env.META_TOKEN_ENCRYPTION_KEY = 'unit-test-encryption-key-for-couriers-32b';
  try {
    const response = await connectSelectedCouriers({
      storeId: 'store-batch-1',
      providers: ['pathao', 'ncm', 'pathao', 'upaya'],
      preferLiveIfAvailable: false,
      shopProfile: { shopName: 'Himalaya Studio', shopAddress: 'Thamel, Kathmandu' },
    });

    assert.equal(response.ok, true);
    assert.equal(response.connectedCount, 3);
    assert.equal(response.failedCount, 0);
    assert.deepEqual(
      response.results.map((r) => r.provider),
      ['pathao', 'ncm', 'upaya']
    );

    const [pathao, ncm, upaya] = response.results;
    assert.equal(pathao.ok, true);
    assert.equal(pathao.env, 'sandbox');
    assert.ok(pathao.sealedToken.startsWith('pth:v1:'));

    assert.equal(ncm.ok, true);
    assert.equal(ncm.env, 'sandbox');
    assert.ok(ncm.sealedToken.startsWith('ncm:v1:'));

    assert.equal(upaya.ok, true);
    assert.equal(upaya.env, 'sandbox');
    assert.ok(upaya.sealedToken.startsWith('upy:v1:'));
  } finally {
    if (prevKey === undefined) delete process.env.META_TOKEN_ENCRYPTION_KEY;
    else process.env.META_TOKEN_ENCRYPTION_KEY = prevKey;
  }
});

test('Pathao V2 supports API Key + Refresh Token smart paste, sealing, and refresh_token renewal', async () => {
  const pasted = parsePathaoSmartPaste(`
    API Key: pth-live-access-token-123
    Refresh Token: pth-live-refresh-token-456
    Store ID: 42
  `);
  assert.equal(pasted.apiKey, 'pth-live-access-token-123');
  assert.equal(pasted.refreshToken, 'pth-live-refresh-token-456');
  assert.equal(pasted.pathaoStoreId, '42');
  assert.equal(pasted.detectedCount, 3);

  const pastedJson = parsePathaoSmartPaste(
    JSON.stringify({ access_token: 'tok_a', refresh_token: 'tok_r' })
  );
  assert.equal(pastedJson.apiKey, 'tok_a');
  assert.equal(pastedJson.refreshToken, 'tok_r');

  const prevKey = process.env.META_TOKEN_ENCRYPTION_KEY;
  const origFetch = globalThis.fetch;
  process.env.META_TOKEN_ENCRYPTION_KEY = 'unit-test-encryption-key-for-couriers-32b';
  const storeId = 'store-pathao-v2-test';

  try {
    const sealed = sealConnectedPathao({
      env: 'live',
      authMode: 'token',
      clientId: '',
      clientSecret: '',
      username: '',
      accessToken: 'raw-api-key-secret',
      refreshToken: 'raw-refresh-secret',
      pathaoStoreId: '42',
    });
    assert.ok(sealed.startsWith('pth:v1:'));
    assert.ok(!sealed.includes('raw-api-key-secret'));
    assert.ok(!sealed.includes('raw-refresh-secret'));

    const unsealed = unsealConnectedPathao(sealed);
    assert.ok(unsealed);
    assert.equal(unsealed.authMode, 'token');
    assert.equal(unsealed.accessToken, 'raw-api-key-secret');
    assert.equal(unsealed.refreshToken, 'raw-refresh-secret');
    assert.equal(unsealed.pathaoStoreId, '42');

    // Verify automatic refresh_token rotation against Pathao Sandbox host when clientId + clientSecret are supplied
    const capture: { url: string; body: Record<string, unknown> | null } = { url: '', body: null };
    globalThis.fetch = (async (url, init) => {
      capture.url = String(url);
      capture.body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
      return new Response(
        JSON.stringify({
          access_token: 'rotated-access-token',
          refresh_token: 'rotated-refresh-token',
          expires_in: 432000,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    bindStorePathao(storeId, {
      env: 'sandbox',
      authMode: 'token',
      clientId: 'cid-1',
      clientSecret: 'csec-1',
      username: '',
      accessToken: 'old-access-token',
      refreshToken: 'old-refresh-token',
      pathaoStoreId: '42',
    });

    const initial = await getPathaoAccessToken(storeId);
    assert.equal(initial.token, 'old-access-token');

    const refreshed = await getPathaoAccessToken(storeId, { forceRefresh: true });
    assert.equal(refreshed.token, 'rotated-access-token');
    assert.equal(refreshed.refreshed, true);
    assert.equal(capture.url, 'https://courier-api-sandbox.pathao.com/aladdin/api/v1/issue-token');
    assert.equal(capture.body?.grant_type, 'refresh_token');
    assert.equal(capture.body?.refresh_token, 'old-refresh-token');
    assert.equal(capture.body?.client_id, 'cid-1');
    assert.equal(getStorePathao(storeId)?.refreshToken, 'rotated-refresh-token');
  } finally {
    unbindStorePathao(storeId);
    globalThis.fetch = origFetch;
    if (prevKey === undefined) delete process.env.META_TOKEN_ENCRYPTION_KEY;
    else process.env.META_TOKEN_ENCRYPTION_KEY = prevKey;
  }
});

test('shippingLabel Code 39 patterns are standards-compliant and encode waybill IDs cleanly', () => {
  const entries = Object.entries(CODE39_PATTERNS);
  assert.equal(entries.length, 44);
  const seen = new Set<string>();
  for (const [char, pattern] of entries) {
    assert.equal(pattern.length, 9, `Pattern for ${char} must be 9 elements`);
    const wideCount = pattern.split('').filter((c) => c === 'w').length;
    const narrowCount = pattern.split('').filter((c) => c === 'n').length;
    assert.equal(wideCount, 3, `Pattern for ${char} must have 3 wide elements`);
    assert.equal(narrowCount, 6, `Pattern for ${char} must have 6 narrow elements`);
    assert.equal(seen.has(pattern), false, `Duplicate pattern for ${char}`);
    seen.add(pattern);
  }

  assert.equal(sanitizeCode39Value('pth-sbx-1234*'), 'PTH-SBX-1234');
  const encoded = encodeCode39Bars('PTH-SBX-1234');
  assert.ok(encoded);
  assert.equal(encoded.value, 'PTH-SBX-1234');
  // 12 chars + 2 start/stop chars = 14 symbols * 5 bars each = 70 bars
  assert.equal(encoded.bars.length, 70);
  const svg = buildCode39SvgMarkup('PTH-SBX-1234', 44);
  assert.match(svg, /^<svg /);
  assert.match(svg, /<rect /);
  assert.equal(encodeCode39Bars('***'), null);
});

test('translateMetaGraphError translates Facebook 10903/1893049 private reply restriction', () => {
  const translated = translateMetaGraphError({
    code: 10903,
    error_subcode: 1893049,
    message: 'This user cant reply to this activity',
    isCommentReply: true,
  });
  assert.equal(translated.code, 10903);
  assert.equal(translated.subcode, 1893049);
  assert.equal(translated.category, 'window_closed');
  assert.match(translated.userMessage, /Private Reply DM/i);
  assert.match(translated.actionHint, /Reply publicly under the comment/i);
});

test('OAuth callback marks inProgress after consumeOAuthState so polling receives pending instead of invalid', () => {
  const { state, nonce, exchangeSecret } = createOAuthState('uid-1', 'store-1', 'meta');
  const consumed = consumeOAuthState(state, nonce);
  assert.equal(consumed.valid, true);
  assert.ok(consumed.exchangeSecretHash);

  savePendingOAuthCallback(state, {
    uid: 'uid-1',
    storeId: 'store-1',
    flow: 'meta',
    exchangeSecretHash: consumed.exchangeSecretHash,
    inProgress: true,
  });

  // Wrong secret must be rejected
  assert.equal(
    pollOrConsumeOAuthExchange(state, 'uid-1', 'store-1', 'wrong-secret').status,
    'invalid'
  );

  // Correct secret while callback exchange is still running gets pending (not 400 invalid)
  assert.deepEqual(pollOrConsumeOAuthExchange(state, 'uid-1', 'store-1', exchangeSecret), {
    status: 'pending',
    flow: 'meta',
  });

  // Once completed, next poll gets already_completed cleanly
  savePendingOAuthCallback(state, {
    uid: 'uid-1',
    storeId: 'store-1',
    flow: 'meta',
    exchangeSecretHash: consumed.exchangeSecretHash,
    inProgress: false,
    completed: true,
  });
  assert.deepEqual(pollOrConsumeOAuthExchange(state, 'uid-1', 'store-1', exchangeSecret), {
    status: 'already_completed',
    flow: 'meta',
  });
});

test('computeConversionFunnel calculates inquiry->order->confirmed->shipped rates and clamps at 100%', () => {
  const convs: Conversation[] = [
    {
      id: 'c1',
      ownerId: 's1',
      customerId: 'cu1',
      customerName: 'A',
      customerHandle: '@a',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'price_inquiry',
      lastMessage: 'pp',
      unread: true,
    },
    {
      id: 'c2',
      ownerId: 's1',
      customerId: 'cu2',
      customerName: 'B',
      customerHandle: '@b',
      channel: 'facebook',
      status: 'resolved',
      intent: 'order_intent',
      lastMessage: 'done',
      unread: false,
    },
    {
      id: 'c3',
      ownerId: 's1',
      customerId: 'cu3',
      customerName: 'C',
      customerHandle: '@c',
      channel: 'whatsapp',
      status: 'order_pending',
      intent: 'order_intent',
      lastMessage: 'qr?',
      unread: false,
    },
    {
      id: 'c4',
      ownerId: 's1',
      customerId: 'cu4',
      customerName: 'D',
      customerHandle: '@d',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'general',
      lastMessage: 'hi',
      unread: true,
    },
  ];
  const created = [
    makeOrder({ id: 'o1', status: 'shipped', total: 1000 }),
    makeOrder({ id: 'o2', status: 'confirmed', total: 2000 }),
  ];
  const confirmed = [created[0], created[1]];
  const shipped = [created[0]];

  const funnel = computeConversionFunnel({
    conversationsInRange: convs,
    createdInRange: created,
    confirmedInRange: confirmed,
    shippedInRange: shipped,
  });
  assert.deepEqual(funnel, {
    inquiries: 4,
    ordersCreated: 2,
    confirmedOrders: 2,
    shippedOrders: 1,
    inquiryToOrderRate: 50,
    orderToConfirmRate: 100,
    confirmToShipRate: 50,
  });

  // Clamp at 100% when direct web orders exceed chats, and handle all zeros cleanly
  const clamped = computeConversionFunnel({
    conversationsInRange: [convs[0]],
    createdInRange: created,
    confirmedInRange: created,
    shippedInRange: created,
  });
  assert.equal(clamped.inquiryToOrderRate, 100);

  const empty = computeConversionFunnel({
    conversationsInRange: [],
    createdInRange: [],
    confirmedInRange: [],
    shippedInRange: [],
  });
  assert.deepEqual(empty, {
    inquiries: 0,
    ordersCreated: 0,
    confirmedOrders: 0,
    shippedOrders: 0,
    inquiryToOrderRate: 0,
    orderToConfirmRate: 0,
    confirmToShipRate: 0,
  });
});

test('computeRepPerformance aggregates active chats, revenue, cancel rates, and sorts leaderboard', () => {
  const roster = [
    { uid: 'rep-a', displayName: 'Anita Gurung', email: 'anita@shop.com', role: 'sales_rep' as const },
    { uid: 'rep-b', displayName: 'Bikash KC', email: 'bikash@shop.com', role: 'sales_rep' as const },
    { uid: 'owner-1', displayName: 'Sita Owner', email: 'owner@shop.com', role: 'owner' as const },
  ];

  const allConversations: Conversation[] = [
    {
      id: 'c1',
      ownerId: 's1',
      customerId: 'cu1',
      customerName: 'A',
      customerHandle: '@a',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'price_inquiry',
      lastMessage: 'pp',
      unread: true,
      assignedToUid: 'rep-a',
    },
    {
      id: 'c2',
      ownerId: 's1',
      customerId: 'cu2',
      customerName: 'B',
      customerHandle: '@b',
      channel: 'facebook',
      status: 'resolved',
      intent: 'order_intent',
      lastMessage: 'thanks',
      unread: false,
      assignedToUid: 'rep-a',
    },
    {
      id: 'c3',
      ownerId: 's1',
      customerId: 'cu3',
      customerName: 'C',
      customerHandle: '@c',
      channel: 'whatsapp',
      status: 'order_pending',
      intent: 'order_intent',
      lastMessage: 'qr',
      unread: true,
      assignedToUid: 'rep-b',
    },
    {
      id: 'c4',
      ownerId: 's1',
      customerId: 'cu4',
      customerName: 'D',
      customerHandle: '@d',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'general',
      lastMessage: 'hi',
      unread: false,
      assignedToUid: 'rep-b',
    },
  ];

  const ordersInRange: Order[] = [
    makeOrder({ id: 'o1', status: 'confirmed', total: 2500, confirmedByUid: 'rep-b' }),
    makeOrder({ id: 'o2', status: 'shipped', total: 1500, assignedToUid: 'rep-b' }),
    makeOrder({ id: 'o3', status: 'cancelled', total: 1000, assignedToUid: 'rep-b' }),
    makeOrder({ id: 'o4', status: 'paid', paymentStatus: 'paid', total: 1800, createdByUid: 'rep-a' }),
    makeOrder({ id: 'o5', status: 'pending', paymentStatus: 'unpaid', total: 900, createdByUid: 'rep-a' }),
  ];

  const rows = computeRepPerformance({
    ordersInRange,
    allConversations,
    teamRoster: roster,
    isOrderConfirmedOrPaid: (o) =>
      o.status === 'confirmed' ||
      o.status === 'paid' ||
      o.status === 'shipped' ||
      o.paymentStatus === 'paid',
  });

  assert.equal(rows.length, 3);
  assert.equal(rows[0].uid, 'rep-b');
  assert.deepEqual(rows[0], {
    uid: 'rep-b',
    name: 'Bikash KC',
    role: 'sales_rep',
    activeChats: 2,
    closedOrders: 2,
    cancelledOrders: 1,
    revenue: 4000,
    cancelRate: 33,
  });

  assert.equal(rows[1].uid, 'rep-a');
  assert.deepEqual(rows[1], {
    uid: 'rep-a',
    name: 'Anita Gurung',
    role: 'sales_rep',
    activeChats: 1, // resolved chat c2 excluded
    closedOrders: 1, // pending unpaid o5 excluded
    cancelledOrders: 0,
    revenue: 1800,
    cancelRate: 0,
  });

  assert.equal(rows[2].uid, 'owner-1');
  assert.equal(rows[2].revenue, 0);
});

test('Web Push subscription validation, store isolation, and payload formatting', () => {
  assert.equal(sanitizePushUrl('/?tab=inbox&conv=c1'), '/?tab=inbox&conv=c1');
  assert.equal(sanitizePushUrl('https://evil.example/phish'), '/');
  assert.equal(sanitizePushUrl('//evil.example/phish'), '/');

  assert.equal(normalizePushSubscriptionInput(null), null);
  assert.equal(
    normalizePushSubscriptionInput({
      endpoint: 'http://insecure.example/push',
      keys: { p256dh: 'abc', auth: 'def' },
    }),
    null
  );
  const validSub = normalizePushSubscriptionInput({
    endpoint: 'https://fcm.googleapis.com/fcm/send/token-123',
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1EtK2wtaz5Ry4YfYCA_0QTpQ', auth: 'tBHItJI5svbpez7KI4CCXg' },
  });
  assert.ok(validSub);
  assert.equal(validSub.endpoint, 'https://fcm.googleapis.com/fcm/send/token-123');

  const storeMap = new Map<string, Map<string, WebPushSubscriptionRecord>>();
  upsertPushSubscription(storeMap, {
    storeId: 'store-1',
    uid: 'rep-1',
    subscription: validSub,
  });
  assert.equal(storeMap.get('store-1')?.size, 1);

  // Mismatched uid must not remove another rep's device subscription
  assert.equal(
    removePushSubscription(storeMap, {
      storeId: 'store-1',
      uid: 'rep-other',
      endpoint: validSub.endpoint,
    }),
    0
  );
  assert.equal(storeMap.get('store-1')?.size, 1);

  assert.equal(
    removePushSubscription(storeMap, {
      storeId: 'store-1',
      uid: 'rep-1',
      endpoint: validSub.endpoint,
    }),
    1
  );
  assert.equal(storeMap.has('store-1'), false);

  const msgPayload = buildIncomingMessagePushPayload({
    channel: 'instagram',
    sourceType: 'comment',
    senderName: '@sita_k',
    text: 'Price for pink kurta?',
    conversationId: 'conv_77',
  });
  assert.equal(msgPayload.title, 'Instagram comment · @sita_k');
  assert.equal(msgPayload.body, 'Price for pink kurta?');
  assert.equal(msgPayload.url, '/?tab=inbox&conv=conv_77');

  const orderPayload = buildNewOrderPushPayload({
    customerName: 'Ramesh Thapa',
    productName: 'Leather Jacket',
    submissionCode: 'WEB-4091',
    paymentMethod: 'esewa',
    qty: 2,
  });
  assert.equal(orderPayload.title, 'New Checkout Order (WEB-4091)');
  assert.equal(orderPayload.body, 'Ramesh Thapa ordered 2 × Leather Jacket · eSewa paid');
  assert.equal(orderPayload.url, '/?tab=orders');
});

test('PWA notification deep-link parser and VAPID base64 decoder work safely', () => {
  const bytes = urlBase64ToUint8Array('AQID');
  assert.deepEqual(Array.from(bytes), [1, 2, 3]);

  assert.deepEqual(parseNotificationTarget('/?tab=inbox&conv=conv_99'), {
    tab: 'inbox',
    conversationId: 'conv_99',
  });
  assert.deepEqual(parseNotificationTarget('/?tab=orders'), {
    tab: 'orders',
    conversationId: undefined,
  });
  assert.equal(parseNotificationTarget('https://attacker.example/?tab=orders'), null);
  assert.equal(parseNotificationTarget('/?tab=invalid_tab'), null);
});

test('shippingThreshold calculates free delivery threshold, pickup bypass, and one-tap nudge', () => {
  assert.equal(normalizeFreeShippingThreshold(-50), 0);
  assert.equal(normalizeFreeShippingThreshold('abc'), 0);
  assert.equal(normalizeFreeShippingThreshold(2_500_000), 1_000_000);
  assert.equal(normalizeFreeShippingThreshold(2000), 2000);

  // Disabled threshold (0)
  const disabled = computeEffectiveShippingFee({
    deliveryZone: 'inside_valley',
    insideFee: 100,
    outsideFee: 200,
    subtotal: 5000,
    freeShippingThreshold: 0,
  });
  assert.equal(disabled.effectiveFee, 100);
  assert.equal(disabled.freeByThreshold, false);

  // Below threshold
  const below = computeEffectiveShippingFee({
    deliveryZone: 'inside_valley',
    insideFee: 100,
    outsideFee: 200,
    subtotal: 1200,
    freeShippingThreshold: 2000,
  });
  assert.equal(below.effectiveFee, 100);
  assert.equal(below.freeByThreshold, false);
  assert.equal(below.remainingForFree, 800);
  assert.equal(below.progressPct, 60);

  // Exact threshold unlocks free delivery
  const exact = computeEffectiveShippingFee({
    deliveryZone: 'outside_valley',
    insideFee: 100,
    outsideFee: 200,
    subtotal: 2000,
    freeShippingThreshold: 2000,
  });
  assert.equal(exact.baseFee, 200);
  assert.equal(exact.effectiveFee, 0);
  assert.equal(exact.freeByThreshold, true);
  assert.equal(exact.progressPct, 100);

  // Store pickup bypasses threshold completely
  const pickup = computeEffectiveShippingFee({
    deliveryZone: 'pickup',
    insideFee: 100,
    outsideFee: 200,
    subtotal: 500,
    freeShippingThreshold: 2000,
  });
  assert.equal(pickup.effectiveFee, 0);
  assert.equal(pickup.freeByThreshold, false);

  // Nudge shows one-tap button when enough stock
  const nudge = computeFreeShippingNudge({
    deliveryZone: 'inside_valley',
    insideFee: 100,
    outsideFee: 200,
    unitPrice: 900,
    qty: 1,
    maxQty: 5,
    freeShippingThreshold: 2000,
    currency: 'NPR',
  });
  assert.equal(nudge.show, true);
  assert.equal(nudge.unlocked, false);
  assert.equal(nudge.addQtyNeeded, 2);
  assert.equal(nudge.canAddOneTap, true);

  // Nudge hides one-tap button when maxQty blocks adding enough items
  const capped = computeFreeShippingNudge({
    deliveryZone: 'inside_valley',
    insideFee: 100,
    outsideFee: 200,
    unitPrice: 900,
    qty: 1,
    maxQty: 2,
    freeShippingThreshold: 2000,
    currency: 'NPR',
  });
  assert.equal(capped.canAddOneTap, false);

  // Unlocked nudge shows savings
  const unlocked = computeFreeShippingNudge({
    deliveryZone: 'outside_valley',
    insideFee: 100,
    outsideFee: 200,
    unitPrice: 1100,
    qty: 2,
    maxQty: 5,
    freeShippingThreshold: 2000,
    currency: 'NPR',
  });
  assert.equal(unlocked.show, true);
  assert.equal(unlocked.unlocked, true);
  assert.match(unlocked.label, /Free delivery unlocked/i);
});

test('abandonedCheckouts validates draftId, rejects short phone numbers, prunes TTL, and removes drafts', () => {
  assert.equal(isValidDraftId('dr_12345678'), true);
  assert.equal(isValidDraftId('short'), false);
  assert.equal(isValidDraftId('../escape_attempt'), false);

  const map = new Map<string, Map<string, AbandonedCheckoutDraft>>();
  const t0 = Date.UTC(2026, 6, 1, 10, 0, 0);

  // Rejects phone with fewer than 7 digits
  const rejected = upsertAbandonedDraftInMap(
    map,
    {
      draftId: 'dr_phone_short',
      storeId: 'store-1',
      productId: 'prod-1',
      productName: 'Kurta',
      qty: 1,
      total: 1500,
      currency: 'NPR',
      deliveryZone: 'inside_valley',
      customerName: 'Asha',
      customerPhone: '123-45',
      shippingAddress: 'Kathmandu',
      channel: 'web',
    },
    t0
  );
  assert.equal(rejected, null);
  assert.equal(map.size, 0);

  // Saves valid draft
  const saved = upsertAbandonedDraftInMap(
    map,
    {
      draftId: 'dr_valid_001',
      storeId: 'store-1',
      productId: 'prod-1',
      productName: 'Cotton Kurta',
      selectedVariant: 'Black / M',
      qty: 2,
      total: 3000,
      currency: 'NPR',
      deliveryZone: 'inside_valley',
      customerName: 'Sita',
      customerPhone: '+977 980-123-4567',
      shippingAddress: 'Patan',
      channel: 'instagram',
    },
    t0
  );
  assert.ok(saved);
  assert.equal(listAbandonedDraftsFromMap(map, 'store-1', t0 + 1000).length, 1);

  // TTL prunes drafts older than 48h
  const after49h = t0 + 49 * 60 * 60 * 1000;
  assert.equal(listAbandonedDraftsFromMap(map, 'store-1', after49h).length, 0);
  assert.equal(map.has('store-1'), false);

  // Remove works cleanly
  upsertAbandonedDraftInMap(
    map,
    {
      draftId: 'dr_valid_002',
      storeId: 'store-1',
      productId: 'prod-2',
      productName: 'Shawl',
      qty: 1,
      total: 2200,
      currency: 'NPR',
      deliveryZone: 'outside_valley',
      customerName: 'Ram',
      customerPhone: '9800000001',
      shippingAddress: 'Pokhara',
      channel: 'facebook',
    },
    t0
  );
  assert.equal(removeAbandonedDraftInMap(map, 'store-1', 'dr_valid_002'), true);
  assert.equal(removeAbandonedDraftInMap(map, 'store-1', 'dr_valid_002'), false);
  assert.equal(map.has('store-1'), false);
});
