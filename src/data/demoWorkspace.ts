import { Timestamp } from 'firebase/firestore';
import {
  AiDraftResponse,
  CheckoutSubmission,
  Conversation,
  Customer,
  MediaAsset,
  Message,
  Order,
  Product,
  ReplyLanguage,
  SalespersonOption,
  StoreMember,
  StoreProfile,
  TeamInvite,
} from '../types/socialdesk';
import { formatMoney } from '../utils/formatters';

export const DEMO_STORE_ID = 'demo_kathmandu_threads';
export const DEMO_OWNER_UID = 'demo_owner_uid';
export const DEMO_OWNER_NAME = 'Sujan Adhikari (Demo)';
export const DEMO_OWNER_EMAIL = 'demo@socialdesk.app';
export const DEMO_REP_UID = 'demo_rep_aarav';
export const DEMO_REP_NAME = 'Aarav Shrestha';

function minsAgo(mins: number): Timestamp {
  return Timestamp.fromMillis(Date.now() - mins * 60_000);
}

export interface DemoWorkspaceState {
  store: StoreProfile;
  products: Product[];
  customers: Customer[];
  conversations: Conversation[];
  messagesByConvId: Record<string, Message[]>;
  orders: Order[];
  checkoutSubmissions: CheckoutSubmission[];
  mediaAssets: MediaAsset[];
  members: StoreMember[];
  invites: TeamInvite[];
  teamRoster: SalespersonOption[];
}

export function createDemoWorkspaceState(): DemoWorkspaceState {
  const store: StoreProfile = {
    id: DEMO_STORE_ID,
    ownerId: DEMO_OWNER_UID,
    ownerEmail: DEMO_OWNER_EMAIL,
    ownerDisplayName: DEMO_OWNER_NAME,
    planTier: 'growth',
    planStatus: 'active',
    storeName: 'Kathmandu Threads Studio',
    currency: 'NPR',
    shippingFee: 100,
    outsideValleyShippingFee: 200,
    codEnabled: true,
    shippingPolicy:
      'Same-day Kathmandu Valley courier (Rs 100) and 2–3 day outside valley delivery via Pathao / Nepal Can Move (Rs 200).',
    shopLocation: 'Jhamsikhel, Lalitpur (10 AM – 7 PM)',
    shopMapUrl: 'https://maps.google.com/?q=Jhamsikhel,Lalitpur',
    panVatNumber: '609841253',
    aiTone: 'friendly',
    assignmentMode: 'manual',
    replyLanguage: 'auto',
    paymentLabel: 'eSewa / FonePay Merchant',
    paymentLinkUrl: 'https://esewa.com.np/',
    paymentQrPayload: '00020101021129380014np.com.fonepay0116202409000012345204565153035245802NP5924KATHMANDU THREADS STUDIO6009LALITPUR6304A1B2',
    paymentInstructions:
      'Scan QR with eSewa, Khalti, or Mobile Banking and drop your screenshot or ref ID here.',
    esewaEnabled: true,
    esewaEnv: 'sandbox',
    esewaProductCode: 'EPAYTEST',
    khaltiEnabled: true,
    khaltiEnv: 'sandbox',
    khaltiMerchantId: 'DEMO-KHALTI-01',
    defaultCourier: 'Pathao Parcel',
    enabledCouriers: ['Pathao Parcel', 'Nepal Can Move', 'Dash Logistics'],
    dispatcherPhone: '9801234560',
    courierContacts: {
      'Pathao Parcel': 'Merchant Support: +977-1-5970099\nPickup Hub (Jhamsikhel): 9801234560 · Cutoff 4:00 PM',
      'Nepal Can Move': 'Central Sorting (Balkumari): 01-5201234\nOutside-valley bulk bag pickup before 2:30 PM',
      'Dash Logistics': 'Pickup Rider Desk: 9802011223\nCOD settlement cycles every Tuesday & Friday',
    },
    pathaoEnabled: true,
    pathaoEnv: 'sandbox',
    pathaoStoreId: 'DEMO-STORE-102',
    commentTriggerEnabled: true,
    commentReplyMode: 'private_dm',
    commentKeywords: ['pp', 'price', 'kati', 'link', 'order', 'available', 'delivery'],
    commentAutoReplyTemplate:
      'Namaste {{name}}! Thanks for reaching out — sharing price, stock, and direct order options right here.',
    setupCompleted: true,
    sampleSeeded: true,
    createdAt: minsAgo(60 * 24 * 14),
    updatedAt: minsAgo(4),
  };

  const products: Product[] = [
    {
      id: 'demo_prod_overshirt',
      ownerId: DEMO_STORE_ID,
      sku: 'KTS-LIN-01',
      name: 'Mustang Linen Overshirt',
      price: 2450,
      stock: 18,
      variants: ['M', 'L', 'XL'],
      colors: ['Sage', 'Sand', 'Charcoal'],
      description: 'Breathable Nepalese cotton-linen overshirt tailored for everyday layering.',
      active: true,
      createdAt: minsAgo(60 * 24 * 10),
      updatedAt: minsAgo(30),
    },
    {
      id: 'demo_prod_tote',
      ownerId: DEMO_STORE_ID,
      sku: 'KTS-TOT-02',
      name: 'Canvas Everyday Tote',
      price: 1650,
      stock: 12,
      variants: ['Standard'],
      colors: ['Beige', 'Olive', 'Charcoal'],
      description: '16oz heavy canvas carryall with internal laptop pocket and zip closure.',
      active: true,
      createdAt: minsAgo(60 * 24 * 9),
      updatedAt: minsAgo(45),
    },
    {
      id: 'demo_prod_pashmina',
      ownerId: DEMO_STORE_ID,
      sku: 'KTS-PAS-03',
      name: 'Cashmere Pashmina Wrap',
      price: 3800,
      stock: 6,
      variants: ['Free Size'],
      colors: ['Cream', 'Terracotta|#C26B4A', 'Grey'],
      description: 'Hand-loomed soft pashmina-blend shawl in gift-ready keepsake box.',
      active: true,
      createdAt: minsAgo(60 * 24 * 7),
      updatedAt: minsAgo(20),
    },
    {
      id: 'demo_prod_candle',
      ownerId: DEMO_STORE_ID,
      sku: 'KTS-CND-04',
      name: 'Himalayan Cedar Soy Candle',
      price: 1150,
      stock: 3,
      variants: ['220g Jar'],
      description: 'Small-batch soy wax candle scented with Himalayan cedar and wild bergamot.',
      active: true,
      createdAt: minsAgo(60 * 24 * 5),
      updatedAt: minsAgo(15),
    },
  ];

  const customers: Customer[] = [
    {
      id: 'demo_cust_priya',
      ownerId: DEMO_STORE_ID,
      name: 'Priya Maharjan',
      handle: '@priya.maharjan',
      channel: 'instagram',
      phone: '9841223344',
      address: 'Sanepa Chowk, Lalitpur',
      notes: 'Repeat buyer — prefers inside valley morning delivery.',
      orderCount: 3,
      totalSpend: 6550,
      createdAt: minsAgo(60 * 24 * 12),
      updatedAt: minsAgo(6),
    },
    {
      id: 'demo_cust_rohan',
      ownerId: DEMO_STORE_ID,
      name: 'Rohan Gurung',
      handle: 'wa:9779856011223',
      channel: 'whatsapp',
      phone: '9856011223',
      address: 'Lakeside-6, Pokhara',
      notes: 'Frequently asks for price in Roman Nepali, orders outside valley.',
      orderCount: 1,
      totalSpend: 1850,
      createdAt: minsAgo(60 * 24 * 6),
      updatedAt: minsAgo(12),
    },
    {
      id: 'demo_cust_bimal',
      ownerId: DEMO_STORE_ID,
      name: 'Bimal Khadka',
      handle: 'meta-fb:bimal.khadka',
      channel: 'facebook',
      phone: '9808887766',
      address: 'Baneshwor Height, Kathmandu',
      notes: 'Refused previous COD parcel at gate — suggest eSewa/QR prepaid.',
      orderCount: 2,
      totalSpend: 0,
      createdAt: minsAgo(60 * 24 * 4),
      updatedAt: minsAgo(25),
    },
    {
      id: 'demo_cust_ananya',
      ownerId: DEMO_STORE_ID,
      name: 'Ananya Basnet',
      handle: '@ananya.b',
      channel: 'instagram',
      phone: '9813445566',
      address: 'Baluwatar, Kathmandu',
      notes: 'Commented on Reel for Mustang Linen Overshirt.',
      orderCount: 0,
      totalSpend: 0,
      createdAt: minsAgo(60),
      updatedAt: minsAgo(3),
    },
  ];

  const conversations: Conversation[] = [
    {
      id: 'demo_conv_ananya',
      ownerId: DEMO_STORE_ID,
      customerId: 'demo_cust_ananya',
      customerName: 'Ananya Basnet',
      customerHandle: '@ananya.b',
      channel: 'instagram',
      status: 'needs_reply',
      intent: 'price_inquiry',
      lastMessage: '[Comment Trigger] PP please! Sage / M ma Mustang Linen Overshirt available cha?',
      unread: true,
      pendingCommentId: 'ig_comment_demo_991',
      detectedProductId: 'demo_prod_overshirt',
      detectedSku: 'KTS-LIN-01',
      detectedVariant: 'Sage / M',
      createdAt: minsAgo(18),
      updatedAt: minsAgo(3),
    },
    {
      id: 'demo_conv_rohan',
      ownerId: DEMO_STORE_ID,
      customerId: 'demo_cust_rohan',
      customerName: 'Rohan Gurung',
      customerHandle: 'wa:9779856011223',
      channel: 'whatsapp',
      status: 'needs_reply',
      intent: 'order_intent',
      lastMessage: 'Canvas Everyday Tote ko Charcoal Black Pokhara pathauna kati lagcha? 9856011223',
      unread: true,
      assignedToUid: DEMO_OWNER_UID,
      assignedToName: DEMO_OWNER_NAME,
      assignedAt: minsAgo(20),
      detectedProductId: 'demo_prod_tote',
      detectedSku: 'KTS-TOT-02',
      detectedVariant: 'Charcoal Black',
      createdAt: minsAgo(90),
      updatedAt: minsAgo(8),
    },
    {
      id: 'demo_conv_priya',
      ownerId: DEMO_STORE_ID,
      customerId: 'demo_cust_priya',
      customerName: 'Priya Maharjan',
      customerHandle: '@priya.maharjan',
      channel: 'instagram',
      status: 'order_pending',
      intent: 'order_intent',
      lastMessage: 'I submitted the checkout for Cashmere Pashmina Wrap (Warm Cream) via eSewa!',
      unread: false,
      assignedToUid: DEMO_OWNER_UID,
      assignedToName: DEMO_OWNER_NAME,
      assignedAt: minsAgo(40),
      detectedProductId: 'demo_prod_pashmina',
      detectedSku: 'KTS-PAS-03',
      detectedVariant: 'Warm Cream',
      createdAt: minsAgo(180),
      updatedAt: minsAgo(14),
    },
    {
      id: 'demo_conv_bimal',
      ownerId: DEMO_STORE_ID,
      customerId: 'demo_cust_bimal',
      customerName: 'Bimal Khadka',
      customerHandle: 'meta-fb:bimal.khadka',
      channel: 'facebook',
      status: 'needs_reply',
      intent: 'order_intent',
      lastMessage: 'COD ma 2 pcs Himalayan Cedar Soy Candle Baneshwor pathaidinus na.',
      unread: true,
      assignedToUid: DEMO_REP_UID,
      assignedToName: DEMO_REP_NAME,
      assignedAt: minsAgo(55),
      detectedProductId: 'demo_prod_candle',
      detectedSku: 'KTS-CND-04',
      detectedVariant: '220g Jar',
      createdAt: minsAgo(240),
      updatedAt: minsAgo(25),
    },
  ];

  const messagesByConvId: Record<string, Message[]> = {
    demo_conv_ananya: [
      {
        id: 'demo_m_a1',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: '[Comment Trigger] PP please! Sage / M ma Mustang Linen Overshirt available cha?',
        aiAssisted: false,
        createdAt: minsAgo(3),
      },
    ],
    demo_conv_rohan: [
      {
        id: 'demo_m_r1',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: 'Hi, Canvas Everyday Tote available cha?',
        aiAssisted: false,
        createdAt: minsAgo(35),
      },
      {
        id: 'demo_m_r2',
        ownerId: DEMO_STORE_ID,
        sender: 'seller',
        senderUid: DEMO_OWNER_UID,
        senderName: DEMO_OWNER_NAME,
        text: 'Namaste Rohan! Yes, Canvas Everyday Tote (Rs 1,650) is in stock in Natural Canvas, Forest Olive & Charcoal Black.',
        aiAssisted: true,
        createdAt: minsAgo(28),
      },
      {
        id: 'demo_m_r3',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: 'Canvas Everyday Tote ko Charcoal Black Pokhara pathauna kati lagcha? 9856011223',
        aiAssisted: false,
        createdAt: minsAgo(8),
      },
    ],
    demo_conv_priya: [
      {
        id: 'demo_m_p1',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: 'Hi! Could you share the Warm Cream Pashmina Wrap link for Lalitpur delivery?',
        aiAssisted: false,
        createdAt: minsAgo(48),
      },
      {
        id: 'demo_m_p2',
        ownerId: DEMO_STORE_ID,
        sender: 'seller',
        senderUid: DEMO_OWNER_UID,
        senderName: DEMO_OWNER_NAME,
        text: 'Sent you the checkout link for Cashmere Pashmina Wrap (Warm Cream) — Rs 3,800 + Rs 100 valley delivery.',
        aiAssisted: false,
        createdAt: minsAgo(42),
      },
      {
        id: 'demo_m_p3',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: 'I submitted the checkout for Cashmere Pashmina Wrap (Warm Cream) via eSewa!',
        aiAssisted: false,
        createdAt: minsAgo(14),
      },
    ],
    demo_conv_bimal: [
      {
        id: 'demo_m_b1',
        ownerId: DEMO_STORE_ID,
        sender: 'customer',
        text: 'COD ma 2 pcs Himalayan Cedar Soy Candle Baneshwor pathaidinus na.',
        aiAssisted: false,
        createdAt: minsAgo(25),
      },
    ],
  };

  const orders: Order[] = [
    {
      id: 'demo_ord_104',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1042',
      customerId: 'demo_cust_bimal',
      customerName: 'Bimal Khadka',
      customerPhone: '9808887766',
      conversationId: 'demo_conv_bimal',
      channel: 'facebook',
      items: [
        {
          productId: 'demo_prod_candle',
          productName: 'Himalayan Cedar Soy Candle',
          sku: 'KTS-CND-04',
          variant: '220g Jar',
          qty: 2,
          unitPrice: 1150,
        },
      ],
      subtotal: 2300,
      shippingFee: 100,
      total: 2400,
      status: 'pending',
      deliveryZone: 'inside_valley',
      shippingAddress: 'Baneshwor Height, Kathmandu',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      createdByUid: DEMO_REP_UID,
      createdByName: DEMO_REP_NAME,
      assignedToUid: DEMO_REP_UID,
      assignedToName: DEMO_REP_NAME,
      createdAt: minsAgo(22),
      updatedAt: minsAgo(22),
    },
    {
      id: 'demo_ord_103',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1041',
      customerId: 'demo_cust_priya',
      customerName: 'Priya Maharjan',
      customerPhone: '9841223344',
      conversationId: 'demo_conv_priya',
      channel: 'instagram',
      items: [
        {
          productId: 'demo_prod_overshirt',
          productName: 'Mustang Linen Overshirt',
          sku: 'KTS-LIN-01',
          variant: 'Sage / M',
          qty: 1,
          unitPrice: 2450,
        },
      ],
      subtotal: 2450,
      shippingFee: 100,
      total: 2550,
      status: 'paid',
      deliveryZone: 'inside_valley',
      shippingAddress: 'Sanepa Chowk, Lalitpur',
      paymentMethod: 'esewa',
      paymentStatus: 'paid',
      paymentReference: 'eSewa 00819KTS',
      paidAt: minsAgo(90),
      confirmedAt: minsAgo(90),
      confirmedByUid: DEMO_OWNER_UID,
      confirmedByName: DEMO_OWNER_NAME,
      createdByUid: DEMO_OWNER_UID,
      createdByName: DEMO_OWNER_NAME,
      assignedToUid: DEMO_OWNER_UID,
      assignedToName: DEMO_OWNER_NAME,
      stockDeducted: true,
      createdAt: minsAgo(110),
      updatedAt: minsAgo(90),
    },
    {
      id: 'demo_ord_102',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1040',
      customerId: 'demo_cust_rohan',
      customerName: 'Rohan Gurung',
      customerPhone: '9856011223',
      conversationId: 'demo_conv_rohan',
      channel: 'whatsapp',
      items: [
        {
          productId: 'demo_prod_tote',
          productName: 'Canvas Everyday Tote',
          sku: 'KTS-TOT-02',
          variant: 'Natural Canvas',
          qty: 1,
          unitPrice: 1650,
        },
      ],
      subtotal: 1650,
      shippingFee: 200,
      total: 1850,
      status: 'confirmed',
      deliveryZone: 'outside_valley',
      shippingAddress: 'Lakeside-6, Pokhara',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      confirmedAt: minsAgo(140),
      confirmedByUid: DEMO_OWNER_UID,
      confirmedByName: DEMO_OWNER_NAME,
      createdByUid: DEMO_OWNER_UID,
      createdByName: DEMO_OWNER_NAME,
      assignedToUid: DEMO_OWNER_UID,
      assignedToName: DEMO_OWNER_NAME,
      stockDeducted: true,
      createdAt: minsAgo(160),
      updatedAt: minsAgo(140),
    },
    {
      id: 'demo_ord_101',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1039',
      customerId: 'demo_cust_priya',
      customerName: 'Priya Maharjan',
      customerPhone: '9841223344',
      conversationId: 'demo_conv_priya',
      channel: 'instagram',
      items: [
        {
          productId: 'demo_prod_pashmina',
          productName: 'Cashmere Pashmina Wrap',
          sku: 'KTS-PAS-03',
          variant: 'Terracotta',
          qty: 1,
          unitPrice: 3800,
        },
      ],
      subtotal: 3800,
      shippingFee: 100,
      total: 3900,
      status: 'shipped',
      deliveryZone: 'inside_valley',
      shippingAddress: 'Sanepa Chowk, Lalitpur',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      courierPartner: 'Pathao Parcel',
      trackingNumber: 'PTH-KTM-88241',
      confirmedAt: minsAgo(60 * 18),
      shippedAt: minsAgo(60 * 12),
      confirmedByUid: DEMO_OWNER_UID,
      confirmedByName: DEMO_OWNER_NAME,
      createdByUid: DEMO_OWNER_UID,
      createdByName: DEMO_OWNER_NAME,
      assignedToUid: DEMO_OWNER_UID,
      assignedToName: DEMO_OWNER_NAME,
      stockDeducted: true,
      createdAt: minsAgo(60 * 20),
      updatedAt: minsAgo(60 * 12),
    },
    {
      id: 'demo_ord_100',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1038',
      customerId: 'demo_cust_priya',
      customerName: 'Priya Maharjan',
      customerPhone: '9841223344',
      conversationId: 'demo_conv_priya',
      channel: 'instagram',
      items: [
        {
          productId: 'demo_prod_tote',
          productName: 'Canvas Everyday Tote',
          sku: 'KTS-TOT-02',
          variant: 'Forest Olive',
          qty: 1,
          unitPrice: 1650,
        },
      ],
      subtotal: 1650,
      shippingFee: 100,
      total: 1750,
      status: 'shipped',
      deliveryZone: 'inside_valley',
      shippingAddress: 'Sanepa Chowk, Lalitpur',
      paymentMethod: 'qr_prepaid',
      paymentStatus: 'paid',
      paymentReference: 'FonePay-44109',
      courierPartner: 'Pathao Parcel',
      trackingNumber: 'PTH-KTM-77412',
      paidAt: minsAgo(60 * 48),
      confirmedAt: minsAgo(60 * 48),
      shippedAt: minsAgo(60 * 36),
      confirmedByUid: DEMO_OWNER_UID,
      confirmedByName: DEMO_OWNER_NAME,
      createdByUid: DEMO_OWNER_UID,
      createdByName: DEMO_OWNER_NAME,
      stockDeducted: true,
      createdAt: minsAgo(60 * 50),
      updatedAt: minsAgo(60 * 36),
    },
    {
      id: 'demo_ord_099',
      ownerId: DEMO_STORE_ID,
      orderNumber: 'ORD-1035',
      customerId: 'demo_cust_bimal',
      customerName: 'Bimal Khadka',
      customerPhone: '9808887766',
      conversationId: 'demo_conv_bimal',
      channel: 'facebook',
      items: [
        {
          productId: 'demo_prod_overshirt',
          productName: 'Mustang Linen Overshirt',
          sku: 'KTS-LIN-01',
          variant: 'Charcoal / L',
          qty: 1,
          unitPrice: 2450,
        },
      ],
      subtotal: 2450,
      shippingFee: 100,
      total: 2550,
      status: 'cancelled',
      deliveryZone: 'inside_valley',
      shippingAddress: 'Baneshwor Height, Kathmandu',
      paymentMethod: 'cod',
      paymentStatus: 'unpaid',
      cancelReason: 'Refused Delivery (RTO)',
      cancelledAt: minsAgo(60 * 26),
      cancelledByUid: DEMO_OWNER_UID,
      cancelledByName: DEMO_OWNER_NAME,
      createdByUid: DEMO_REP_UID,
      createdByName: DEMO_REP_NAME,
      createdAt: minsAgo(60 * 30),
      updatedAt: minsAgo(60 * 26),
    },
  ];

  const checkoutSubmissions: CheckoutSubmission[] = [
    {
      id: 'demo_sub_1',
      ownerId: DEMO_STORE_ID,
      submissionCode: 'WEB-904',
      productId: 'demo_prod_pashmina',
      productName: 'Cashmere Pashmina Wrap',
      productSku: 'KTS-PAS-03',
      selectedVariant: 'Warm Cream',
      qty: 1,
      unitPrice: 3800,
      shippingFee: 100,
      total: 3900,
      currency: 'NPR',
      deliveryZone: 'inside_valley',
      customerName: 'Priya Maharjan',
      customerPhone: '9841223344',
      shippingAddress: 'Sanepa Chowk, Lalitpur',
      paymentMethod: 'qr_prepaid',
      paymentReference: 'ESW-DEMO-7812',
      conversationId: 'demo_conv_priya',
      channel: 'instagram',
      status: 'pending_review',
      createdAt: minsAgo(14),
      updatedAt: minsAgo(14),
    },
  ];

  const members: StoreMember[] = [
    {
      id: DEMO_REP_UID,
      ownerId: DEMO_STORE_ID,
      memberUid: DEMO_REP_UID,
      email: 'aarav.rep@kathmanduthreads.example',
      displayName: DEMO_REP_NAME,
      role: 'sales_rep',
      inviteId: 'demo_invite_1',
      createdAt: minsAgo(60 * 24 * 7),
    },
  ];

  const teamRoster: SalespersonOption[] = [
    {
      uid: DEMO_OWNER_UID,
      displayName: DEMO_OWNER_NAME,
      email: DEMO_OWNER_EMAIL,
      role: 'owner',
    },
    {
      uid: DEMO_REP_UID,
      displayName: DEMO_REP_NAME,
      email: 'aarav.rep@kathmanduthreads.example',
      role: 'sales_rep',
    },
  ];

  return {
    store,
    products,
    customers,
    conversations,
    messagesByConvId,
    orders,
    checkoutSubmissions,
    mediaAssets: [],
    members,
    invites: [],
    teamRoster,
  };
}

export function generateDemoAiDraft(params: {
  store: StoreProfile;
  conversation: Conversation;
  products: Product[];
  messages: Message[];
  replyLanguage: ReplyLanguage;
}): AiDraftResponse {
  const { store, conversation, products, messages, replyLanguage } = params;
  const lastCustomerMsg =
    [...messages].reverse().find((m) => m.sender === 'customer')?.text ??
    conversation.lastMessage;
  const lower = lastCustomerMsg.toLowerCase();

  const matchedProduct =
    (conversation.detectedProductId
      ? products.find((p) => p.id === conversation.detectedProductId)
      : undefined) ??
    products.find((p) => lower.includes(p.name.toLowerCase().split(' ')[0])) ??
    products[0];

  const phoneMatch = lastCustomerMsg.match(/(?:\+?977[-\s]?)?(9[78]\d{8})\b/);
  const extractedPhone = phoneMatch ? phoneMatch[1] : '';

  const isOutsideValley =
    /pokhara|chitwan|butwal|biratnagar|dharan|outside/i.test(lower);
  const extractedZone = isOutsideValley ? 'outside_valley' : 'inside_valley';
  const shipFee =
    extractedZone === 'outside_valley'
      ? Number(store.outsideValleyShippingFee ?? store.shippingFee) || 200
      : Number(store.shippingFee) || 100;

  const isRomanNepali =
    replyLanguage === 'roman_nepali' ||
    (replyLanguage === 'auto' &&
      /\b(kati|cha|chha|pathauna|pathaidinus|ma|ko|ho|lagcha)\b/i.test(lower));

  const firstName = (conversation.customerName || 'there').split(' ')[0];
  const priceText = matchedProduct
    ? formatMoney(matchedProduct.price, store.currency)
    : '';
  const feeText = formatMoney(shipFee, store.currency);
  const variantText =
    conversation.detectedVariant ||
    matchedProduct?.variants[0] ||
    '';

  let draftText: string;
  if (matchedProduct) {
    if (isRomanNepali) {
      draftText = `Namaste ${firstName} ji! ${matchedProduct.name}${variantText ? ` (${variantText})` : ''} ko price ${priceText} ho ra ${matchedProduct.stock > 0 ? `${matchedProduct.stock} pcs stock ma available cha` : 'ahile out of stock cha'}. ${isOutsideValley ? 'Outside valley' : 'Kathmandu Valley'} delivery charge ${feeText} lagcha. Order confirm garna chahanuhuncha bhane address ra payment option (eSewa/QR wa COD) pathaidinus hai.`;
    } else {
      draftText = `Hi ${firstName}! The ${matchedProduct.name}${variantText ? ` (${variantText})` : ''} is ${priceText} (${matchedProduct.stock > 0 ? `${matchedProduct.stock} in stock` : 'currently out of stock'}). Delivery ${isOutsideValley ? 'outside valley' : 'inside Kathmandu Valley'} is ${feeText}. Would you like me to confirm your order with eSewa/QR or Cash on Delivery?`;
    }
  } else {
    draftText = `Hi ${firstName}! Thanks for messaging ${store.storeName}. Delivery inside Kathmandu Valley is ${feeText}. Let me know which item you'd like to order!`;
  }

  return {
    draftText,
    suggestedProductIds: matchedProduct ? [matchedProduct.id] : [],
    detectedIntent: /order|confirm|cod|patha/i.test(lower)
      ? 'order_intent'
      : /deliver|pokhara|valley|shipping/i.test(lower)
        ? 'shipping'
        : 'price_inquiry',
    extractedPhone,
    extractedAddress: isOutsideValley ? 'Pokhara' : '',
    extractedZone,
    extractedVariant: variantText,
    summaryNote: 'Demo catalog-grounded draft (stock & delivery rates applied)',
  };
}
