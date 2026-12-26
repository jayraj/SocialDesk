export interface NicheCommentPreset {
  id: string;
  label: string;
  description: string;
  sampleComment: string;
  priceKeywords: string[];
  priceTemplate: string;
  deliveryKeywords: string[];
  deliveryTemplate: string;
  locationKeywords: string[];
  locationTemplate: string;
  generalKeywords: string[];
  generalTemplate: string;
}

export const NEPAL_NICHE_COMMENT_PRESETS: NicheCommentPreset[] = [
  {
    id: 'clothing',
    label: 'Clothing / Boutique',
    description: 'Size, color, "pp", "kati ho", Valley & outside COD',
    sampleComment: 'pp? size M black available xa?',
    priceKeywords: ['pp', 'price', 'kati', 'rate', 'cost', 'how much', 'mrp'],
    priceTemplate:
      'Namaste {{name}}! {{matchedProduct}}Size/color availability confirm garna DM check garnuhos. Order directly: {{checkoutLink}}',
    deliveryKeywords: ['delivery', 'cod', 'shipping', 'courier', 'valley', 'outside', 'charge'],
    deliveryTemplate:
      'Hi {{name}}! Inside/outside Valley delivery available ({{shippingFee}}). {{shippingPolicy}} Size ra area pathaunuhos hai!',
    locationKeywords: ['location', 'address', 'shop', 'store', 'kata', 'outlet', 'try', 'visit'],
    locationTemplate:
      'Namaste {{name}}! Hamro store: {{shopLocation}}. Try garna visit garnuhos wa home delivery ko lagi DM garnuhos!',
    generalKeywords: ['link', 'available', 'size', 'color', 'order', 'stock', 'xa'],
    generalTemplate:
      'Hi {{name}}! {{matchedProduct}}Available sizes/colors herdai direct order garnuhos: {{checkoutLink}}',
  },
  {
    id: 'cosmetics',
    label: 'Cosmetics / Skincare',
    description: 'Authentic stock, shade queries, ingredients & fast delivery',
    sampleComment: 'is this original? price kati?',
    priceKeywords: ['pp', 'price', 'kati', 'rate', 'mrp', 'cost', 'combo', 'offer'],
    priceTemplate:
      'Hi {{name}}! {{matchedProduct}}100% authentic product ho. Direct order & payment link: {{checkoutLink}}',
    deliveryKeywords: ['delivery', 'cod', 'shipping', 'urgent', 'today', 'valley', 'outside'],
    deliveryTemplate:
      'Hi {{name}}! Same-day Valley & nationwide courier delivery ({{shippingFee}}). {{shippingPolicy}} Order confirm garna DM garnuhos!',
    locationKeywords: ['location', 'address', 'store', 'kata', 'pickup', 'outlet'],
    locationTemplate:
      'Hi {{name}}! Hamro outlet: {{shopLocation}}. Consultation ko lagi visit garnuhos ya delivery address pathaunuhos.',
    generalKeywords: ['original', 'available', 'shade', 'skin', 'order', 'link', 'stock'],
    generalTemplate:
      'Hi {{name}}! Thanks for messaging. {{matchedProduct}}Skin type/shade recommend garna hami ready chau — ya direct order garnuhos: {{checkoutLink}}',
  },
  {
    id: 'electronics',
    label: 'Electronics / Gadgets',
    description: 'Warranty, specs, COD checks & store pickup inquiries',
    sampleComment: 'warranty xa? delivery charge kati?',
    priceKeywords: ['pp', 'price', 'kati', 'cost', 'rate', 'discount', 'last price'],
    priceTemplate:
      'Hello {{name}}! {{matchedProduct}}Check full specs & order here: {{checkoutLink}} Bulk/dealer query ko lagi DM garnuhos.',
    deliveryKeywords: ['delivery', 'cod', 'shipping', 'charge', 'valley', 'outside', 'dispatch'],
    deliveryTemplate:
      'Hello {{name}}! Delivery charge: {{shippingFee}}. {{shippingPolicy}} Phone number ra address pathaunuhos dispatch ko lagi.',
    locationKeywords: ['location', 'address', 'shop', 'kata', 'pickup', 'visit', 'map'],
    locationTemplate:
      'Hello {{name}}! Hamro showroom: {{shopLocation}}. Demo & pickup ko lagi welcome chau!',
    generalKeywords: ['warranty', 'available', 'original', 'box', 'order', 'link', 'stock'],
    generalTemplate:
      'Hello {{name}}! {{matchedProduct}}Warranty ra box contents ko detail DM ma pathaieko cha. Order link: {{checkoutLink}}',
  },
];
