export interface CourierPartnerPreset {
  id: string;
  name: string;
  subtitle: string;
  integrationMode: 'api' | 'manual';
  connectKind: 'pathao_guided' | 'token_1step' | 'manual';
  defaultPhone?: string;
  trackingPlaceholder: string;
  portalLabel?: string;
  portalUrl?: string;
  apiGuideLabel?: string;
  trackingUrlHint?: string;
  setupSteps: string[];
}

export const COURIER_PRESETS: CourierPartnerPreset[] = [
  {
    id: 'pathao',
    name: 'Pathao Parcel',
    subtitle: 'Fast 24h Valley & express intra-city courier',
    integrationMode: 'api',
    connectKind: 'pathao_guided',
    trackingPlaceholder: 'e.g. PTH-992814',
    portalLabel: 'Open Pathao Developer Portal',
    portalUrl: 'https://merchant.pathao.com',
    apiGuideLabel: 'Developer API → API Key & Refresh Token',
    trackingUrlHint: 'https://pathao.com/track?consignment=<ID>',
    setupSteps: [
      'Click Connect and paste your Pathao API Key and Refresh Token (or use email & password login).',
      'Your pickup store is detected automatically after verification.',
      'Orders booked in Dispatch auto-fill the waybill ID and notify customers in chat.',
    ],
  },
  {
    id: 'ncm',
    name: 'Nepal Can Move (NCM)',
    subtitle: 'Nationwide branch network & outside valley parcel delivery',
    integrationMode: 'api',
    connectKind: 'token_1step',
    trackingPlaceholder: 'e.g. NCM-884210',
    portalLabel: 'Open NCM Merchant Portal',
    portalUrl: 'https://portal.nepalcanmove.com',
    apiGuideLabel: 'Profile → API Token (single token)',
    trackingUrlHint: 'https://portal.nepalcanmove.com/order/track?id=<ID>',
    setupSteps: [
      'Open your NCM Merchant Portal and copy your API Token.',
      'Click Connect, paste the token, and pick your assigned branch if you have more than one.',
      'Book parcels straight from Dispatch or keep manual tracking anytime.',
    ],
  },
  {
    id: 'upaya',
    name: 'Upaya',
    subtitle: 'On-demand 2-wheeler & 4-wheeler cargo delivery',
    integrationMode: 'api',
    connectKind: 'token_1step',
    trackingPlaceholder: 'e.g. UPY-77123',
    portalLabel: 'Open Upaya Merchant Portal',
    portalUrl: 'https://delivery.upaya.com.np',
    apiGuideLabel: 'Profile → API Key (single key)',
    trackingUrlHint: 'https://delivery.upaya.com.np/track/<ID>',
    setupSteps: [
      'Open your Upaya Merchant Portal and copy your API Key.',
      'Click Connect and paste the key once — it stays encrypted on our server.',
      'Dispatch orders in one click or fall back to manual booking whenever needed.',
    ],
  },
  {
    id: 'city_express',
    name: 'City Express',
    subtitle: 'Bulk & courier transport across major hubs',
    integrationMode: 'manual',
    connectKind: 'manual',
    trackingPlaceholder: 'e.g. CEX-55412',
    portalLabel: 'City Express Portal',
    trackingUrlHint: 'Enter the City Express consignment slip number.',
    setupSteps: [
      'Copy parcel details from the order Dispatch panel.',
      'Hand over the parcel to City Express and collect the consignment slip.',
      'Paste the slip number in Dispatch and mark the order shipped.',
    ],
  },
  {
    id: 'shiprocket',
    name: 'Shiprocket',
    subtitle: 'Multi-courier automated shipping aggregator',
    integrationMode: 'manual',
    connectKind: 'manual',
    trackingPlaceholder: 'e.g. SR-332910',
    portalLabel: 'Shiprocket Panel',
    portalUrl: 'https://app.shiprocket.in',
    trackingUrlHint: 'Enter the Shiprocket AWB / tracking number.',
    setupSteps: [
      'Copy order details from Dispatch into your Shiprocket dashboard.',
      'Select your preferred carrier and generate the AWB label.',
      'Paste the AWB ID back into Dispatch and click Mark Shipped.',
    ],
  },
  {
    id: 'self',
    name: 'Self Delivery',
    subtitle: 'In-house staff or shop rider pickup & direct drop-off',
    integrationMode: 'manual',
    connectKind: 'manual',
    trackingPlaceholder: 'e.g. Rider Slip / Self',
    setupSteps: [
      'Assign your in-house rider or pickup staff using the hotline below.',
      'Share the recipient address and COD collection amount directly.',
      'Enter a rider slip/note (optional) and click Mark Shipped to alert the buyer.',
    ],
  },
];

export const COURIER_PRESET_NAMES = COURIER_PRESETS.map((c) => c.name);

export function getCourierPresetByName(name: string): CourierPartnerPreset | undefined {
  const lower = name.trim().toLowerCase();
  return COURIER_PRESETS.find((c) => c.name.toLowerCase() === lower || c.id === lower);
}

export function getCourierProviderIdByName(name: string): 'pathao' | 'ncm' | 'upaya' | null {
  const lower = name.trim().toLowerCase();
  if (lower.includes('pathao')) return 'pathao';
  if (lower.includes('ncm') || lower.includes('nepal can move')) return 'ncm';
  if (lower.includes('upaya')) return 'upaya';
  return null;
}
