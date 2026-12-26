import { buildProductCheckoutUrl } from './paymentQr.ts';
import { combineOptionSelection, formatColorLabels, parseColorToken } from './productColors.ts';

export type CommentTopic = 'price' | 'delivery' | 'location' | 'general';
export type CommentReplyMode = 'private_dm' | 'public_comment' | 'both';

export interface CommentTriggerConfig {
  enabled: boolean;
  replyMode: CommentReplyMode;
  storeId?: string;
  appOrigin?: string;
  storeName: string;
  currency: string;
  shippingFee: number;
  shippingPolicy: string;
  shopLocation: string;
  shopMapUrl?: string;
  keywords: string[];
  template: string;
  priceKeywords: string[];
  priceTemplate: string;
  deliveryKeywords: string[];
  deliveryTemplate: string;
  locationKeywords: string[];
  locationTemplate: string;
}

export interface AutoReplyCatalogProduct {
  id?: string;
  name: string;
  sku?: string;
  price: number;
  stock: number;
  variants?: string[];
  colors?: string[];
  linkedPostIds?: string[];
  active: boolean;
}

export interface CommentPostContext {
  postId?: string;
  parentId?: string;
  postCaption?: string;
}

export type CommentMatchSource = 'post_id' | 'post_caption' | 'comment_text';

export interface CommentProductResolution {
  matchedProduct: AutoReplyCatalogProduct | null;
  matchedBy?: CommentMatchSource;
  matchedVariant?: string;
}

export interface CommentAutoReplyMatch {
  matched: boolean;
  topics: CommentTopic[];
  primaryTopic: CommentTopic;
  replyText: string;
  matchedProductId?: string;
  matchedProductName?: string;
  matchedProductSku?: string;
  matchedVariant?: string;
  matchedCheckoutUrl?: string;
  matchedBy?: CommentMatchSource;
}

export const DEFAULT_GENERAL_KEYWORDS = ['link', 'available', 'order'];
export const DEFAULT_GENERAL_TEMPLATE =
  'Hi {{name}}! Thanks for commenting. {{matchedProduct}}Order & pay directly here: {{checkoutLink}} Or reply with your size/color and our team will assist right away.';

export const DEFAULT_PRICE_KEYWORDS = [
  'pp',
  'price',
  'prices',
  'pricing',
  'kati',
  'cost',
  'rate',
  'how much',
  'mrp',
  'amount',
];
export const DEFAULT_PRICE_TEMPLATE =
  'Hi {{name}}! Thanks for asking about the price. {{matchedProduct}}Order & pay here: {{checkoutLink}} Or reply in DM with your preferred option and delivery area to confirm right away!';

export const DEFAULT_DELIVERY_KEYWORDS = [
  'delivery',
  'deliver',
  'delivered',
  'shipping',
  'courier',
  'cod',
  'cash on delivery',
  'delivery charge',
  'home delivery',
  'valley',
];
export const DEFAULT_DELIVERY_TEMPLATE =
  'Hi {{name}}! {{matchedProduct}}Standard delivery charge is {{shippingFee}}. {{shippingPolicy}} Reply with your delivery area and phone number to confirm your order.';

export const DEFAULT_LOCATION_KEYWORDS = [
  'location',
  'address',
  'shop',
  'store',
  'where',
  'kata',
  'outlet',
  'visit',
  'pickup',
  'map',
];
export const DEFAULT_LOCATION_TEMPLATE =
  'Hi {{name}}! Our shop location: {{shopLocation}}. You are welcome to visit us or reply with your delivery address for doorstep delivery!';

export const DEFAULT_COMMENT_TRIGGER_CONFIG: CommentTriggerConfig = {
  enabled: true,
  replyMode: 'private_dm',
  storeId: '',
  appOrigin: '',
  storeName: 'Our Shop',
  currency: 'USD',
  shippingFee: 0,
  shippingPolicy: 'Standard local delivery available.',
  shopLocation: '',
  shopMapUrl: '',
  keywords: DEFAULT_GENERAL_KEYWORDS,
  template: DEFAULT_GENERAL_TEMPLATE,
  priceKeywords: DEFAULT_PRICE_KEYWORDS,
  priceTemplate: DEFAULT_PRICE_TEMPLATE,
  deliveryKeywords: DEFAULT_DELIVERY_KEYWORDS,
  deliveryTemplate: DEFAULT_DELIVERY_TEMPLATE,
  locationKeywords: DEFAULT_LOCATION_KEYWORDS,
  locationTemplate: DEFAULT_LOCATION_TEMPLATE,
};

const KNOWN_SIZE_TOKENS = new Set([
  'xs',
  's',
  'm',
  'l',
  'xl',
  'xxl',
  '2xl',
  '3xl',
  '4xl',
  'free',
  'onesize',
]);

const FALLBACK_COLOR_LEXICON: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\b(sky\s+blue)\b/i, label: 'Sky Blue' },
  { pattern: /\b(royal\s+blue)\b/i, label: 'Royal Blue' },
  { pattern: /\b(navy\s+blue|navy)\b/i, label: 'Navy' },
  { pattern: /\b(baby\s+pink)\b/i, label: 'Baby Pink' },
  { pattern: /\b(olive\s+green|olive)\b/i, label: 'Olive' },
  { pattern: /\b(dark\s+green|forest\s+green)\b/i, label: 'Dark Green' },
  { pattern: /\b(off\s+white|off-white)\b/i, label: 'Off White' },
  { pattern: /\b(black|kalo)\b/i, label: 'Black' },
  { pattern: /\b(white|seto)\b/i, label: 'White' },
  { pattern: /\b(red|rato)\b/i, label: 'Red' },
  { pattern: /\b(blue|nilo)\b/i, label: 'Blue' },
  { pattern: /\b(green|hariyo)\b/i, label: 'Green' },
  { pattern: /\b(pink)\b/i, label: 'Pink' },
  { pattern: /\b(yellow|pahelo)\b/i, label: 'Yellow' },
  { pattern: /\b(mustard)\b/i, label: 'Mustard' },
  { pattern: /\b(cream)\b/i, label: 'Cream' },
  { pattern: /\b(beige)\b/i, label: 'Beige' },
  { pattern: /\b(khaki)\b/i, label: 'Khaki' },
  { pattern: /\b(brown|coffee|chocolate)\b/i, label: 'Brown' },
  { pattern: /\b(grey|gray|charcoal)\b/i, label: 'Grey' },
  { pattern: /\b(purple|lavender|violet)\b/i, label: 'Purple' },
  { pattern: /\b(maroon|burgundy|wine)\b/i, label: 'Maroon' },
  { pattern: /\b(orange|peach|coral)\b/i, label: 'Orange' },
  { pattern: /\b(gold|golden)\b/i, label: 'Gold' },
  { pattern: /\b(silver)\b/i, label: 'Silver' },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function normalizeSocialPostId(raw: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const storyFbid = url.searchParams.get('story_fbid')?.trim();
      const pageId = url.searchParams.get('id')?.trim();
      if (storyFbid) {
        const cleanStory = storyFbid.replace(/[^a-zA-Z0-9_-]/g, '');
        if (pageId && /^[0-9]+$/.test(pageId.trim())) {
          return `${pageId.trim()}_${cleanStory}`.slice(0, 120);
        }
        return cleanStory.slice(0, 120);
      }
      const fbid = url.searchParams.get('fbid')?.trim();
      if (fbid) {
        return fbid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
      }
      const pathMatch = url.pathname.match(
        /\/(?:posts|videos|reel|reels|photos\/[^/]+|p)\/([a-zA-Z0-9_-]+)/i
      );
      if (pathMatch?.[1]) {
        return pathMatch[1].slice(0, 120);
      }
      const numericSegs = url.pathname
        .split('/')
        .map((s) => s.trim())
        .filter((s) => /^[0-9_]{6,}$/.test(s));
      if (numericSegs.length > 0) {
        return numericSegs[numericSegs.length - 1].slice(0, 120);
      }
    } catch {
      // fall through to character sanitization
    }
  }

  return trimmed.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 120);
}

export function parseLinkedPostIdsInput(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\n,;]+/)) {
    const clean = normalizeSocialPostId(part);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 20) break;
    }
  }
  return out;
}

export function normalizeKeywordList(
  raw: unknown,
  fallback: string[],
  allowEmpty = false
): string[] {
  if (!Array.isArray(raw)) return [...fallback];
  const cleaned = raw
    .filter((k): k is string => typeof k === 'string')
    .map((k) => k.trim().toLowerCase())
    .filter(Boolean)
    .slice(0, 20);
  if (cleaned.length === 0 && !allowEmpty) {
    return [...fallback];
  }
  return cleaned;
}

function matchesKeywordList(lowerText: string, keywords: string[]): boolean {
  if (!lowerText || keywords.length === 0) return false;
  if (keywords.includes('*')) return true;
  return keywords.some((kw) => {
    const cleanKw = kw.trim().toLowerCase();
    if (!cleanKw) return false;
    if (cleanKw === '*') return true;
    const regex = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(cleanKw)}(?:$|[^a-z0-9])`, 'i');
    return regex.test(lowerText);
  });
}

function formatCurrencyValue(amount: number, currency: string): string {
  const safeAmount = Number.isFinite(amount) ? Math.max(0, amount) : 0;
  const formatted = Number.isInteger(safeAmount)
    ? String(safeAmount)
    : safeAmount.toFixed(2);
  return `${currency || 'USD'} ${formatted}`;
}

function isGenericShopperName(name: string | undefined): boolean {
  const trimmed = (name ?? '').trim();
  return (
    !trimmed ||
    /^(Facebook Shopper|Instagram Shopper|Social Shopper|Customer|Shopper)\b/i.test(trimmed)
  );
}

function postIdMatchesCandidate(candidate: string, target: string): boolean {
  if (!candidate || !target) return false;
  const cLower = candidate.toLowerCase();
  const tLower = target.toLowerCase();
  if (cLower === tLower) return true;

  // Handle Meta pageId_postId vs bare postId representations safely when numeric suffix >= 6 chars
  const cSuffix = cLower.includes('_') ? cLower.split('_').pop() || '' : cLower;
  const tSuffix = tLower.includes('_') ? tLower.split('_').pop() || '' : tLower;
  return cSuffix.length >= 6 && tSuffix.length >= 6 && cSuffix === tSuffix;
}

function findProductByPostIds(
  postIds: string[],
  products: AutoReplyCatalogProduct[]
): AutoReplyCatalogProduct | null {
  const cleanIds = postIds.map((id) => normalizeSocialPostId(id)).filter(Boolean);
  if (cleanIds.length === 0 || products.length === 0) return null;

  for (const product of products) {
    const linked = Array.isArray(product.linkedPostIds) ? product.linkedPostIds : [];
    for (const linkedId of linked) {
      for (const candidate of cleanIds) {
        if (postIdMatchesCandidate(candidate, linkedId)) {
          return product;
        }
      }
    }
  }
  return null;
}

function findMatchingCatalogProduct(
  lowerText: string,
  products: AutoReplyCatalogProduct[]
): AutoReplyCatalogProduct | null {
  if (!lowerText || products.length === 0) return null;

  // 1. Check explicit "SKU: ABC-123" mentions first (e.g., from Catalog social post captions)
  const explicitSkuMatches = Array.from(
    lowerText.matchAll(/\bsku[:\s#-]+([a-z0-9][a-z0-9._-]{1,39})\b/gi)
  ).map((m) => (m[1] || '').trim().toLowerCase());

  if (explicitSkuMatches.length > 0) {
    for (const product of products) {
      const lowerSku = (product.sku || '').trim().toLowerCase();
      if (lowerSku && explicitSkuMatches.includes(lowerSku)) {
        return product;
      }
    }
  }

  // 2. Check exact bounded SKU or full product name in text
  for (const product of products) {
    if (!product.name) continue;
    const lowerSku = (product.sku || '').trim().toLowerCase();
    if (lowerSku && lowerSku.length >= 2) {
      const skuRegex = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(lowerSku)}(?:$|[^a-z0-9])`, 'i');
      if (skuRegex.test(lowerText)) {
        return product;
      }
    }
    const lowerName = product.name.trim().toLowerCase();
    if (lowerName.length >= 3) {
      const nameRegex = new RegExp(
        `(?:^|[^a-z0-9])${escapeRegex(lowerName)}(?:$|[^a-z0-9])`,
        'i'
      );
      if (nameRegex.test(lowerText)) {
        return product;
      }
    }
  }

  // 3. Token overlap fallback (best matching active product with strongest word overlap)
  let best: { product: AutoReplyCatalogProduct; score: number; ratio: number } | null = null;
  const words = lowerText
    .split(/[^a-z0-9]+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  const wordSet = new Set(words);

  for (const product of products) {
    if (!product.name) continue;
    const nameTokens = Array.from(
      new Set(
        product.name
          .toLowerCase()
          .split(/[^a-z0-9]+/)
          .map((w) => w.trim())
          .filter((w) => w.length >= 3)
      )
    );
    if (nameTokens.length === 0) continue;
    const hits = nameTokens.filter((t) => wordSet.has(t)).length;
    if (hits === 0) continue;
    const ratio = hits / nameTokens.length;
    if (
      !best ||
      hits > best.score ||
      (hits === best.score && ratio > best.ratio)
    ) {
      best = { product, score: hits, ratio };
    }
  }

  return best && best.score >= 1 ? best.product : null;
}

function titleCaseLabel(value: string): string {
  return value
    .trim()
    .split(/\s+/)
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ''))
    .join(' ');
}

export function extractVariantFromComment(
  commentText: string,
  variants: string[] = []
): string | undefined {
  const cleanComment = (commentText ?? '').trim();
  if (!cleanComment) return undefined;
  const lowerComment = cleanComment.toLowerCase();

  const cleanVariants = variants
    .map((v) => v.trim())
    .filter(Boolean);

  if (cleanVariants.length > 0) {
    // Pass 1: Direct whole-variant phrase match (longest / most specific first)
    const sortedByLen = [...cleanVariants].sort((a, b) => b.length - a.length);
    for (const variant of sortedByLen) {
      const lowerVar = variant.toLowerCase();
      const pattern = new RegExp(`(?:^|[^a-z0-9])${escapeRegex(lowerVar)}(?:$|[^a-z0-9])`, 'i');
      if (pattern.test(lowerComment)) {
        return variant;
      }
    }

    // Pass 2: Token-based matching for composite variants like "Black / M" or "Olive Green"
    const commentTokens = new Set(
      lowerComment
        .split(/[^a-z0-9]+/)
        .map((t) => t.trim())
        .filter(Boolean)
    );

    let bestMatch: { variant: string; score: number; matchedTokens: string[] } | null = null;
    for (const variant of cleanVariants) {
      const varTokens = variant
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 || KNOWN_SIZE_TOKENS.has(t));
      const matchedTokens = varTokens.filter((t) => commentTokens.has(t));
      if (matchedTokens.length > 0) {
        if (!bestMatch || matchedTokens.length > bestMatch.score) {
          bestMatch = { variant, score: matchedTokens.length, matchedTokens };
        }
      }
    }

    if (bestMatch) {
      // If multiple variants contain the same partial color token (e.g. "Black / M" and "Black / L" when buyer just typed "black"),
      // surface the clean matched color/attribute ("Black") instead of guessing the wrong size.
      if (bestMatch.matchedTokens.length === 1) {
        const token = bestMatch.matchedTokens[0];
        const matchingVariantsCount = cleanVariants.filter((v) =>
          v
            .toLowerCase()
            .split(/[^a-z0-9]+/)
            .includes(token)
        ).length;
        if (matchingVariantsCount > 1) {
          return KNOWN_SIZE_TOKENS.has(token) ? token.toUpperCase() : titleCaseLabel(token);
        }
      }
      return bestMatch.variant;
    }

    // Pass 3: Check common color aliases (e.g., Nepali/Romanized "kalo" -> "Black") against product's listed variants
    for (const entry of FALLBACK_COLOR_LEXICON) {
      if (entry.pattern.test(lowerComment)) {
        const targetColor = entry.label.toLowerCase();
        const matching = cleanVariants.filter((v) => v.toLowerCase().includes(targetColor));
        if (matching.length === 1) return matching[0];
        if (matching.length > 1) return entry.label;
      }
    }

    return undefined;
  }

  // Fallback when product has no variants explicitly listed yet
  for (const entry of FALLBACK_COLOR_LEXICON) {
    if (entry.pattern.test(lowerComment)) {
      return entry.label;
    }
  }
  return undefined;
}

export function resolveProductAndVariantFromComment(
  commentText: string,
  products: AutoReplyCatalogProduct[] = [],
  postContext?: CommentPostContext
): CommentProductResolution {
  if (!products || products.length === 0) {
    const fallbackVariant = extractVariantFromComment(commentText, []);
    return { matchedProduct: null, matchedVariant: fallbackVariant };
  }

  // Prefer active products first when ranking ties, while still matching any linked/inactive catalog SKU
  const prioritizedProducts = [
    ...products.filter((p) => p.active && p.stock > 0),
    ...products.filter((p) => !(p.active && p.stock > 0)),
  ];

  let matchedProduct: AutoReplyCatalogProduct | null = null;
  let matchedBy: CommentMatchSource | undefined;

  const postCandidateIds = [postContext?.postId ?? '', postContext?.parentId ?? ''].filter(Boolean);
  if (postCandidateIds.length > 0) {
    matchedProduct = findProductByPostIds(postCandidateIds, prioritizedProducts);
    if (matchedProduct) matchedBy = 'post_id';
  }

  if (!matchedProduct && postContext?.postCaption?.trim()) {
    matchedProduct = findMatchingCatalogProduct(
      postContext.postCaption.trim().toLowerCase(),
      prioritizedProducts
    );
    if (matchedProduct) matchedBy = 'post_caption';
  }

  if (!matchedProduct && commentText.trim()) {
    matchedProduct = findMatchingCatalogProduct(
      commentText.trim().toLowerCase(),
      prioritizedProducts
    );
    if (matchedProduct) matchedBy = 'comment_text';
  }

  const productColorLabels = (matchedProduct?.colors ?? [])
    .map((c) => parseColorToken(c).label)
    .filter(Boolean);
  const productVariants = (matchedProduct?.variants ?? []).filter(Boolean);

  let matchedVariant: string | undefined;
  if (productColorLabels.length > 0) {
    const matchedColor = extractVariantFromComment(commentText, productColorLabels);
    const matchedSize = productVariants.length > 0
      ? extractVariantFromComment(commentText, productVariants)
      : undefined;
    const combined = combineOptionSelection(matchedColor, matchedSize);
    matchedVariant = combined || undefined;
  } else {
    matchedVariant = extractVariantFromComment(commentText, productVariants);
  }

  return {
    matchedProduct,
    matchedBy,
    matchedVariant,
  };
}

function renderTemplate(
  template: string,
  vars: {
    buyerName: string;
    storeName: string;
    shippingFee: string;
    shippingPolicy: string;
    shopLocation: string;
    shopMapUrl: string;
    matchedProduct: string;
    sku: string;
    selectedOption: string;
    availableOptions: string;
    checkoutLink: string;
  }
): string {
  let prepared = template;
  if (!vars.checkoutLink) {
    prepared = prepared
      .replace(
        /(?:order\s*&\s*pay(?:\s+directly)?\s+here|checkout\s*(?:&|and)?\s*pay(?:\s+here)?|order\s+link|checkout\s+link)\s*:?\s*\{\{checkoutLink\}\}\s*/gi,
        ''
      )
      .replace(/\s*Or reply in DM/gi, ' Reply in DM')
      .replace(/\s*Or reply with/gi, ' Reply with');
  }

  const rendered = prepared
    .replace(/\{\{name\}\}/gi, vars.buyerName)
    .replace(/\{\{storeName\}\}/gi, vars.storeName)
    .replace(/\{\{shippingFee\}\}/gi, vars.shippingFee)
    .replace(/\{\{shippingPolicy\}\}/gi, vars.shippingPolicy)
    .replace(/\{\{shopLocation\}\}/gi, vars.shopLocation)
    .replace(/\{\{shopMapUrl\}\}/gi, vars.shopMapUrl)
    .replace(/\{\{matchedProduct\}\}/gi, vars.matchedProduct)
    .replace(/\{\{sku\}\}/gi, vars.sku)
    .replace(/\{\{selectedOption\}\}/gi, vars.selectedOption)
    .replace(/\{\{availableOptions\}\}/gi, vars.availableOptions)
    .replace(/\{\{checkoutLink\}\}/gi, vars.checkoutLink);

  return rendered.replace(/\s{2,}/g, ' ').trim();
}

function stripDuplicateGreeting(text: string): string {
  return text.replace(/^(hi|hello|namaste)\s+[^!.\n]{1,40}[!.]+[\s]*/i, '').trim();
}

export function matchCommentAutoReply(
  commentText: string,
  senderName: string,
  config: Partial<CommentTriggerConfig>,
  products: AutoReplyCatalogProduct[] = [],
  postContext?: CommentPostContext
): CommentAutoReplyMatch {
  const resolution = resolveProductAndVariantFromComment(commentText, products, postContext);
  const enabled = config.enabled !== false;

  if (!enabled || !commentText.trim()) {
    return {
      matched: false,
      topics: [],
      primaryTopic: 'general',
      replyText: '',
      matchedProductId: resolution.matchedProduct?.id,
      matchedProductName: resolution.matchedProduct?.name,
      matchedProductSku: resolution.matchedProduct?.sku,
      matchedVariant: resolution.matchedVariant,
      matchedBy: resolution.matchedBy,
    };
  }

  const lowerText = commentText.trim().toLowerCase();
  const priceKeywords = normalizeKeywordList(config.priceKeywords, DEFAULT_PRICE_KEYWORDS, true);
  const deliveryKeywords = normalizeKeywordList(
    config.deliveryKeywords,
    DEFAULT_DELIVERY_KEYWORDS,
    true
  );
  const locationKeywords = normalizeKeywordList(
    config.locationKeywords,
    DEFAULT_LOCATION_KEYWORDS,
    true
  );
  const generalKeywords = normalizeKeywordList(config.keywords, DEFAULT_GENERAL_KEYWORDS, true);

  const matchedTopics: CommentTopic[] = [];
  if (matchesKeywordList(lowerText, priceKeywords)) matchedTopics.push('price');
  if (matchesKeywordList(lowerText, deliveryKeywords)) matchedTopics.push('delivery');
  if (matchesKeywordList(lowerText, locationKeywords)) matchedTopics.push('location');

  if (matchedTopics.length === 0) {
    const generalHit =
      generalKeywords.length === 0 ||
      generalKeywords.includes('*') ||
      matchesKeywordList(lowerText, generalKeywords);
    if (generalHit) {
      matchedTopics.push('general');
    }
  }

  if (matchedTopics.length === 0) {
    return {
      matched: false,
      topics: [],
      primaryTopic: 'general',
      replyText: '',
      matchedProductId: resolution.matchedProduct?.id,
      matchedProductName: resolution.matchedProduct?.name,
      matchedProductSku: resolution.matchedProduct?.sku,
      matchedVariant: resolution.matchedVariant,
      matchedBy: resolution.matchedBy,
    };
  }

  const buyerName = isGenericShopperName(senderName)
    ? 'there'
    : senderName.trim().split(/\s+/)[0] || 'there';
  const currency = (config.currency || 'USD').trim() || 'USD';
  const storeName = (config.storeName || 'our shop').trim() || 'our shop';
  const shippingFeeText =
    Number(config.shippingFee) > 0
      ? formatCurrencyValue(Number(config.shippingFee), currency)
      : 'Free / standard local rate';
  const shippingPolicyText =
    (config.shippingPolicy || '').trim() || 'Fast local courier & cash on delivery available.';
  const rawLoc = (config.shopLocation || '').trim();
  const rawMap = (config.shopMapUrl || '').trim();
  const isOnlineOnly = !rawLoc || rawLoc.toLowerCase() === 'online only';
  const shopLocationText = isOnlineOnly
    ? 'Online only (doorstep delivery)'
    : rawLoc;
  const shopMapUrlText = rawMap;

  const matchedProductObj = resolution.matchedProduct;
  const availableVariants = (matchedProductObj?.variants ?? []).filter(Boolean);
  const availableColorText = formatColorLabels(matchedProductObj?.colors);
  const skuLabel = matchedProductObj?.sku?.trim() || '';
  const selectedVariantLabel = resolution.matchedVariant || '';
  const optionParts: string[] = [];
  if (availableColorText) optionParts.push(`Colors: ${availableColorText}`);
  if (availableVariants.length > 0) optionParts.push(availableVariants.join(', '));
  const availableOptionsLabel = optionParts.join(' · ');

  let matchedProductText = '';
  if (matchedProductObj) {
    const skuPart = skuLabel ? ` (SKU: ${skuLabel})` : '';
    const stockPart =
      matchedProductObj.stock > 0 && matchedProductObj.active
        ? '(in stock)'
        : '(currently out of stock)';
    const optionPart = selectedVariantLabel
      ? ` Selected option: ${selectedVariantLabel}.`
      : availableOptionsLabel
        ? ` Options: ${availableOptionsLabel}.`
        : '';
    matchedProductText = `${matchedProductObj.name}${skuPart} is ${formatCurrencyValue(
      matchedProductObj.price,
      currency
    )} ${stockPart}.${optionPart} `;
  }

  const matchedCheckoutUrl =
    config.storeId?.trim() && matchedProductObj?.id?.trim()
      ? buildProductCheckoutUrl({
          origin: config.appOrigin?.trim() || '',
          storeId: config.storeId,
          productId: matchedProductObj.id,
          variant: selectedVariantLabel || undefined,
        })
      : '';

  const baseVars = {
    buyerName,
    storeName,
    shippingFee: shippingFeeText,
    shippingPolicy: shippingPolicyText,
    shopLocation: shopLocationText,
    shopMapUrl: shopMapUrlText,
    matchedProduct: matchedProductText,
    sku: skuLabel,
    selectedOption: selectedVariantLabel || 'Standard',
    availableOptions: availableOptionsLabel || 'Standard',
    checkoutLink: matchedCheckoutUrl,
  };

  let templateHadCheckoutTag = false;
  const sections: string[] = [];
  for (const topic of matchedTopics) {
    let rawTpl = DEFAULT_GENERAL_TEMPLATE;
    if (topic === 'price') {
      rawTpl = (config.priceTemplate || '').trim() || DEFAULT_PRICE_TEMPLATE;
    } else if (topic === 'delivery') {
      rawTpl = (config.deliveryTemplate || '').trim() || DEFAULT_DELIVERY_TEMPLATE;
    } else if (topic === 'location') {
      rawTpl = (config.locationTemplate || '').trim() || DEFAULT_LOCATION_TEMPLATE;
    } else {
      rawTpl = (config.template || '').trim() || DEFAULT_GENERAL_TEMPLATE;
    }

    if (/\{\{checkoutLink\}\}/i.test(rawTpl)) {
      templateHadCheckoutTag = true;
    }

    const topicVars = {
      ...baseVars,
      shopLocation:
        topic === 'location' && shopMapUrlText && !isOnlineOnly && !/\{\{shopMapUrl\}\}/i.test(rawTpl)
          ? `${shopLocationText} · Map: ${shopMapUrlText}`
          : shopLocationText,
    };

    let rendered = renderTemplate(rawTpl, topicVars);
    if (sections.length > 0) {
      const withoutGreeting = stripDuplicateGreeting(rendered);
      if (withoutGreeting) rendered = withoutGreeting;
    }
    if (rendered && !sections.includes(rendered)) {
      sections.push(rendered);
    }
  }

  const wantsAutoCheckoutAppend =
    Boolean(matchedCheckoutUrl) &&
    Boolean(matchedProductObj?.active) &&
    Number(matchedProductObj?.stock ?? 0) > 0 &&
    !templateHadCheckoutTag &&
    matchedTopics.some((t) => t === 'price' || t === 'general' || t === 'delivery');

  const MAX_AUTO_REPLY_CHARS = 980;
  let linkLine = '';
  if (wantsAutoCheckoutAppend) {
    const candidateLinkLine = `Order & pay directly: ${matchedCheckoutUrl}`;
    if (!sections.some((s) => s.includes(matchedCheckoutUrl))) {
      linkLine = candidateLinkLine;
    }
  }

  let bodyText = sections.join('\n\n');
  if (linkLine) {
    const sepLen = bodyText ? 2 : 0;
    const budgetForBody = Math.max(0, MAX_AUTO_REPLY_CHARS - linkLine.length - sepLen);
    if (bodyText.length > budgetForBody) {
      bodyText =
        budgetForBody > 1
          ? bodyText.slice(0, budgetForBody - 1).trimEnd() + '…'
          : '';
    }
    bodyText = bodyText ? `${bodyText}\n\n${linkLine}` : linkLine;
  } else if (bodyText.length > MAX_AUTO_REPLY_CHARS) {
    bodyText = bodyText.slice(0, MAX_AUTO_REPLY_CHARS - 1).trimEnd() + '…';
  }
  const replyText = bodyText.slice(0, MAX_AUTO_REPLY_CHARS);
  return {
    matched: Boolean(replyText),
    topics: matchedTopics,
    primaryTopic: matchedTopics[0],
    replyText,
    matchedProductId: matchedProductObj?.id,
    matchedProductName: matchedProductObj?.name,
    matchedProductSku: skuLabel || undefined,
    matchedVariant: resolution.matchedVariant,
    matchedCheckoutUrl: matchedCheckoutUrl || undefined,
    matchedBy: resolution.matchedBy,
  };
}
