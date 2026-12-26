export interface CourierPartnerPreset {
  id: string;
  name: string;
  subtitle: string;
  integrationMode: 'api' | 'manual';
  defaultPhone?: string;
  trackingPlaceholder: string;
  portalLabel?: string;
  portalUrl?: string;
  trackingUrlHint?: string;
  setupSteps: string[];
}

export const COURIER_PRESETS: CourierPartnerPreset[] = [
  {
    id: 'pathao',
    name: 'Pathao Parcel',
    subtitle: 'Fast 24h Valley & express intra-city courier',
    integrationMode: 'api',
    trackingPlaceholder: 'e.g. PTH-992814',
    portalLabel: 'Pathao Merchant Portal',
    portalUrl: 'https://merchant.pathao.com',
    trackingUrlHint: 'https://pathao.com/track?consignment=<ID>',
    setupSteps: [
      'Activate Sandbox instantly to test one-click consignment booking & tracking.',
      'For Live mode, enter your Client ID, Secret, Email, Password, and Pickup Store.',
      'Orders booked in Dispatch auto-fill the waybill ID and notify customers in chat.',
    ],
  },
  {
    id: 'ncm',
    name: 'Nepal Can Move (NCM)',
    subtitle: 'Nationwide branch network & outside valley parcel delivery',
    integrationMode: 'manual',
    trackingPlaceholder: 'e.g. NCM-884210',
    portalLabel: 'NCM Merchant Portal',
    portalUrl: 'https://portal.nepalcanmove.com',
    trackingUrlHint: 'Share the NCM tracking/branch ID in Dispatch.',
    setupSteps: [
      'Open an order and click Dispatch → Copy Parcel Details.',
      'Create the shipment in your NCM Merchant Portal and copy the tracking ID.',
      'Paste the tracking ID in Dispatch and click Mark Shipped to notify the buyer.',
    ],
  },
  {
    id: 'upaya',
    name: 'Upaya',
    subtitle: 'On-demand 2-wheeler & 4-wheeler cargo delivery',
    integrationMode: 'manual',
    trackingPlaceholder: 'e.g. UPY-77123',
    portalLabel: 'Upaya City Cargo',
    portalUrl: 'https://upaya.com.np',
    trackingUrlHint: 'Paste the Upaya booking or trip ID in Dispatch.',
    setupSteps: [
      'Copy recipient phone, address, and COD amount from the Dispatch screen.',
      'Book a rider or cargo vehicle inside the Upaya app or portal.',
      'Enter the trip/waybill ID and click Mark Shipped to send details to chat.',
    ],
  },
  {
    id: 'city_express',
    name: 'City Express',
    subtitle: 'Bulk & courier transport across major hubs',
    integrationMode: 'manual',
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
    trackingPlaceholder: 'e.g. Rider Slip / Self',
    setupSteps: [
      'Assign your in-house rider or pickup staff using the hotline below.',
      'Share the recipient address and COD collection amount directly.',
      'Enter a rider slip/note (optional) and click Mark Shipped to alert the buyer.',
    ],
  },
];

export const COURIER_PRESET_NAMES = COURIER_PRESETS.map((c) => c.name);
