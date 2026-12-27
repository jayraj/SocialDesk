import { Timestamp } from 'firebase/firestore';
import type { BillingCycle, PlanStatus, PlanTier, PricingCurrency } from '../config/plans';

export type { BillingCycle, PlanStatus, PlanTier, PricingCurrency };

export type SocialChannel = 'facebook' | 'instagram' | 'whatsapp';
export type ConversationStatus = 'needs_reply' | 'order_pending' | 'resolved';
export type ConversationIntent =
  | 'price_inquiry'
  | 'order_intent'
  | 'shipping'
  | 'support'
  | 'general';
export type OrderStatus = 'pending' | 'confirmed' | 'paid' | 'shipped' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'qr_sent' | 'paid';
export type OrderPaymentMethod = 'cod' | 'qr_prepaid' | 'esewa' | 'khalti';
export type EsewaEnv = 'sandbox' | 'live';
export type DeliveryZone = 'inside_valley' | 'outside_valley' | 'pickup';
export type SettlementStatus = 'pending_settlement' | 'refunded' | 'store_credit' | 'retained';
export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'INR' | 'NPR' | 'PHP' | 'SGD' | 'AUD';
export type AiTone = 'friendly' | 'concise' | 'professional';
export type ReplyLanguage =
  | 'auto'
  | 'english'
  | 'roman_nepali'
  | 'hinglish'
  | 'nepali_devanagari';
export type CommentReplyMode = 'private_dm' | 'public_comment' | 'both';
export type AssignmentMode = 'manual' | 'round_robin';
export type TeamRole = 'owner' | 'sales_rep';

export type WorkspaceTab =
  | 'dashboard'
  | 'inbox'
  | 'orders'
  | 'customers'
  | 'catalog'
  | 'team'
  | 'channels'
  | 'billing'
  | 'guide'
  | 'superadmin';

export interface StoreProfile {
  id: string;
  ownerId: string;
  ownerEmail?: string;
  ownerDisplayName?: string;
  planTier?: PlanTier;
  planStatus?: PlanStatus;
  trialEndsAt?: Timestamp | null;
  planExpiresAt?: Timestamp | null;
  storeName: string;
  currency: CurrencyCode;
  shippingFee: number;
  outsideValleyShippingFee?: number;
  freeShippingThreshold?: number;
  codEnabled?: boolean;
  shippingPolicy: string;
  shopLocation?: string;
  shopMapUrl?: string;
  panVatNumber?: string;
  aiTone: AiTone;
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
  metaPageId?: string;
  metaPageName?: string;
  metaIgUsername?: string;
  waPhoneNumberId?: string;
  waDisplayPhone?: string;
  defaultCourier?: string;
  dispatcherPhone?: string;
  courierContacts?: Record<string, string>;
  enabledCouriers?: string[];
  pathaoEnabled?: boolean;
  pathaoEnv?: 'sandbox' | 'live';
  pathaoClientId?: string;
  pathaoStoreId?: string;
  pathaoUsername?: string;
  ncmEnabled?: boolean;
  ncmEnv?: 'sandbox' | 'live';
  ncmBranchName?: string;
  ncmBranchCode?: string;
  upayaEnabled?: boolean;
  upayaEnv?: 'sandbox' | 'live';
  upayaConnectedLabel?: string;
  setupCompleted?: boolean;
  sampleSeeded: boolean;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export type CourierProviderId = 'pathao' | 'ncm' | 'upaya';

export interface PathaoTrackingEvent {
  status: string;
  time: string;
  description: string;
}

export interface PathaoConsignmentInfo {
  consignmentId: string;
  orderNumber: string;
  courier: string;
  status: string;
  deliveryFee: number;
  trackingUrl: string;
  timeline: PathaoTrackingEvent[];
}

export interface PlatformAdminNote {
  id: string;
  storeId: string;
  internalNotes: string;
  updatedByEmail: string;
  updatedAt?: Timestamp;
}

export interface PlatformOnboard {
  id: string;
  shopName: string;
  ownerEmail: string;
  ownerName?: string;
  ownerPhone?: string;
  currency: CurrencyCode;
  planTier: PlanTier;
  planStatus: 'active' | 'trialing';
  trialEndsAt?: Timestamp | null;
  planExpiresAt?: Timestamp | null;
  internalNotes?: string;
  status: 'pending' | 'claimed';
  claimedStoreId?: string;
  claimedAt?: Timestamp | null;
  createdByEmail: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface TeamInvite {
  id: string;
  storeId: string;
  storeName: string;
  email: string;
  displayName: string;
  role: 'sales_rep';
  status: 'pending' | 'active';
  invitedByUid: string;
  memberUid?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface StoreMember {
  id: string;
  ownerId: string;
  memberUid: string;
  email: string;
  displayName: string;
  role: 'sales_rep';
  inviteId: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface WorkspaceAccess {
  storeId: string;
  storeName: string;
  role: TeamRole;
}

export interface SalespersonOption {
  uid: string;
  displayName: string;
  email: string;
  role: TeamRole;
}

export interface Product {
  id: string;
  ownerId: string;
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
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Customer {
  id: string;
  ownerId: string;
  name: string;
  handle: string;
  channel: SocialChannel;
  phone: string;
  address: string;
  notes: string;
  orderCount: number;
  totalSpend: number;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface Conversation {
  id: string;
  ownerId: string;
  customerId: string;
  customerName: string;
  customerHandle: string;
  channel: SocialChannel;
  status: ConversationStatus;
  intent: ConversationIntent;
  lastMessage: string;
  unread: boolean;
  assignedToUid?: string;
  assignedToName?: string;
  assignedAt?: Timestamp | null;
  pendingCommentId?: string;
  lastPostId?: string;
  detectedProductId?: string;
  detectedSku?: string;
  detectedVariant?: string;
  sourcePageId?: string;
  sourcePageName?: string;
  sourceIgUsername?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface ConversationPresence {
  id: string;
  ownerId: string;
  viewerUid: string;
  viewerName: string;
  state: 'viewing' | 'drafting';
  lastSeenAt?: Timestamp;
}

export interface Message {
  id: string;
  ownerId: string;
  sender: 'customer' | 'seller';
  senderUid?: string;
  senderName?: string;
  text: string;
  aiAssisted: boolean;
  paymentUrl?: string;
  paymentQrData?: string;
  orderNumber?: string;
  createdAt?: Timestamp;
}

export interface OrderItem {
  productId: string;
  productName: string;
  sku?: string;
  variant?: string;
  qty: number;
  unitPrice: number;
}

export interface Order {
  id: string;
  ownerId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  conversationId: string;
  channel: SocialChannel | 'web';
  items: OrderItem[];
  subtotal: number;
  shippingFee: number;
  total: number;
  status: OrderStatus;
  deliveryZone?: DeliveryZone;
  shippingAddress: string;
  paymentMethod?: OrderPaymentMethod;
  paymentStatus?: PaymentStatus;
  paymentReference?: string;
  paymentLinkSentAt?: Timestamp | null;
  paidAt?: Timestamp | null;
  confirmedAt?: Timestamp | null;
  shippedAt?: Timestamp | null;
  confirmedByUid?: string;
  confirmedByName?: string;
  createdByUid?: string;
  createdByName?: string;
  assignedToUid?: string;
  assignedToName?: string;
  stockDeducted?: boolean;
  courierPartner?: string;
  trackingNumber?: string;
  settlementStatus?: SettlementStatus;
  settlementAmount?: number;
  settlementReference?: string;
  settlementNote?: string;
  cancelReason?: string;
  cancelledAt?: Timestamp | null;
  cancelledByUid?: string;
  cancelledByName?: string;
  settledAt?: Timestamp | null;
  settledByUid?: string;
  settledByName?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface MediaAsset {
  id: string;
  ownerId: string;
  url: string;
  label: string;
  storagePath?: string;
  source: 'firebase_storage' | 'server_media' | 'external_url';
  createdAt?: Timestamp;
}

export interface PublicStorefront {
  id: string;
  ownerId: string;
  storeName: string;
  currency: CurrencyCode;
  shippingFee: number;
  outsideValleyShippingFee?: number;
  freeShippingThreshold?: number;
  codEnabled?: boolean;
  shippingPolicy: string;
  shopLocation?: string;
  shopMapUrl?: string;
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
  updatedAt?: Timestamp;
}

export interface PublicCatalogItem {
  id: string;
  sku: string;
  name: string;
  price: number;
  stock: number;
  variants: string[];
  colors?: string[];
  description: string;
  imageUrl?: string;
  active: boolean;
}

export interface PublicCatalog {
  id: string;
  ownerId: string;
  storeName: string;
  currency: CurrencyCode;
  items: PublicCatalogItem[];
  updatedAt?: Timestamp;
}

export type CheckoutSubmissionStatus = 'pending_review' | 'confirmed' | 'declined';

export interface CheckoutSubmission {
  id: string;
  ownerId: string;
  submissionCode: string;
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
  status: CheckoutSubmissionStatus;
  processedOrderId?: string;
  processedOrderNumber?: string;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface AiDraftResponse {
  draftText: string;
  detectedIntent: ConversationIntent;
  suggestedProductIds: string[];
  summaryNote: string;
  extractedPhone?: string;
  extractedAddress?: string;
  extractedZone?: DeliveryZone | 'unknown';
  extractedVariant?: string;
}

export interface PlatformBillingConfig {
  id: string;
  paymentLabel: string;
  qrPayload: string;
  paymentLinkUrl: string;
  esewaId: string;
  khaltiId: string;
  bankDetails: string;
  instructions: string;
  nprPerUsd: number;
  updatedByEmail: string;
  updatedAt?: Timestamp;
}

export interface PlatformUsageMonth {
  id: string; // `${storeId}_${YYYY-MM}`
  storeId: string;
  monthKey: string; // YYYY-MM
  aiDraftsCount: number;
  aiInputTokens: number;
  aiOutputTokens: number;
  estimatedAiCostUsd: number;
  ordersCreated: number;
  ordersConfirmed: number;
  confirmedGmv: number;
  aiAssistedOrders: number;
  updatedAt?: Timestamp;
}

export type PlatformPaymentRequestStatus = 'pending' | 'approved' | 'rejected';
export type PlatformPaymentMethod = 'qr_bank' | 'esewa' | 'khalti' | 'other';

export interface PlatformPaymentRequest {
  id: string;
  storeId: string;
  storeName: string;
  ownerEmail: string;
  requestedTier: Exclude<PlanTier, 'starter'>;
  billingCycle: BillingCycle;
  amount: number;
  currency: PricingCurrency;
  paymentMethod: PlatformPaymentMethod;
  referenceId: string;
  proofUrl?: string;
  payerNote?: string;
  status: PlatformPaymentRequestStatus;
  adminNote?: string;
  invoiceId?: string;
  reviewedByEmail?: string;
  reviewedAt?: Timestamp | null;
  createdAt?: Timestamp;
  updatedAt?: Timestamp;
}

export interface PlatformInvoice {
  id: string;
  invoiceNumber: string;
  storeId: string;
  storeName: string;
  ownerEmail: string;
  requestId?: string;
  planTier: Exclude<PlanTier, 'starter'>;
  billingCycle: BillingCycle;
  amount: number;
  currency: PricingCurrency;
  amountUsdSnapshot: number;
  nprPerUsdSnapshot: number;
  paymentMethod: PlatformPaymentMethod;
  referenceId: string;
  periodStart?: Timestamp;
  periodEnd?: Timestamp;
  issuedByEmail: string;
  createdAt?: Timestamp;
}

export interface PlatformAttribution {
  id: string; // storeId
  storeId: string;
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  referralCode: string;
  landingPath: string;
  initialTier: PlanTier;
  createdAt?: Timestamp;
}
