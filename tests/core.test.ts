import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCodRiskMap, getCodRiskForPhone, normalizeRiskPhone } from '../src/utils/codRisk.ts';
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
  computeLiveInboxQueueMetrics,
  computeRepeatBuyerMetrics,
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
  translateMetaGraphError,
} from '../server/metaConfig.ts';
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





