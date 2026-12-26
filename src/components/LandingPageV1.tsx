import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Package,
  Play,
  ShoppingBag,
  Users,
} from 'lucide-react';
import {
  ANNUAL_BILLING_MONTHS_CHARGED,
  BillingCycle,
  DEFAULT_SIGNUP_TRIAL_DAYS,
  formatBillingAmount,
  getPlanAmount,
  getPlanMonthlyEquivalent,
  PLAN_LIST,
  PlanTier,
  PricingCurrency,
  SUPER_ADMIN_EMAIL,
} from '../config/plans';
import heroAtelierImg from '../assets/images/landing_v1_hero_atelier_1797914953199.jpg';
import tiktokStudioImg from '../assets/images/landing_v1_tiktok_studio_1797914954769.jpg';

interface LandingPageV1Props {
  onNavigateAuth: (mode: 'login' | 'register', planTier?: PlanTier) => void;
  onExploreDemo?: () => void;
}

type ChannelKey = 'instagram' | 'facebook' | 'whatsapp' | 'tiktok';

interface ChannelStory {
  id: ChannelKey;
  label: string;
  sourceDetail: string;
  buyerName: string;
  buyerHandle: string;
  customerText: string;
  automationStep: string;
  replyDraft: string;
  orderNumber: string;
  productName: string;
  variant: string;
  delivery: string;
  total: string;
  paymentMethod: string;
}

const CHANNEL_STORIES: ChannelStory[] = [
  {
    id: 'instagram',
    label: 'Instagram',
    sourceDetail: 'Instagram DM · Story reply',
    buyerName: 'Aayusha Maharjan',
    buyerHandle: '@aayusha.m · Kathmandu',
    customerText: 'Hi! Linen shirt beige color M size available cha? Delivery charges kati ho?',
    automationStep: 'Matched live catalog: Relaxed Linen Shirt · M Beige (9 left)',
    replyDraft:
      'Hi Aayusha! Relaxed Linen Shirt (Beige, Size M) is in stock at Rs 2,250. Inside Valley delivery is Rs 100. Here is your direct checkout link to confirm.',
    orderNumber: 'ORD-3104',
    productName: 'Relaxed Linen Shirt',
    variant: 'Beige · Size M · Qty 1',
    delivery: 'Valley delivery · Rs 100',
    total: 'Rs 2,350',
    paymentMethod: 'eSewa · Khalti · QR · COD',
  },
  {
    id: 'facebook',
    label: 'Facebook Page',
    sourceDetail: 'Facebook Post Comment · Keyword trigger',
    buyerName: 'Bikram Thapa',
    buyerHandle: 'Commented on Weekend Sale Post',
    customerText: 'pp please! Pokhara pathauna milcha?',
    automationStep: 'Keyword "pp" matched · Public reply posted + Private DM opened',
    replyDraft:
      'Namaste Bikram! Price is Rs 3,400 and we deliver across Pokhara in 2–3 days for Rs 150. Sent your private order link right here.',
    orderNumber: 'ORD-3105',
    productName: 'Canvas Everyday Tote',
    variant: 'Olive · Standard · Qty 1',
    delivery: 'Outside Valley · Rs 150',
    total: 'Rs 3,550',
    paymentMethod: 'QR Pay · Khalti · COD',
  },
  {
    id: 'whatsapp',
    label: 'WhatsApp',
    sourceDetail: 'WhatsApp Business · Repeat customer',
    buyerName: 'Sunita Gurung',
    buyerHandle: '+977 9851•••902 · Lalitpur',
    customerText: 'Same ceramic tea set 2 packs pathaidinus hai, QR dinus ma pay garchu.',
    automationStep: 'Merged customer history: 4 past delivered orders · 0 COD returns',
    replyDraft:
      'Sure Sunita ji! 2× Stoneware Tea Set (Rs 2,800) + Valley delivery Rs 100 = Rs 2,900. Here is your store QR link — packing starts once paid.',
    orderNumber: 'ORD-3106',
    productName: 'Stoneware Tea Set (×2)',
    variant: 'Speckled Cream · Qty 2',
    delivery: 'Valley delivery · Rs 100',
    total: 'Rs 2,900',
    paymentMethod: 'Store QR · Prepaid',
  },
  {
    id: 'tiktok',
    label: 'TikTok',
    sourceDetail: 'TikTok Video Comment & DM · Live Drop',
    buyerName: 'Kritika Rai',
    buyerHandle: '@kritika.styles · Biratnagar',
    customerText: 'Love this serum! Price and Biratnagar COD available cha?',
    automationStep: 'Captured TikTok video lead · Verified stock & outside-valley COD',
    replyDraft:
      'Hi Kritika! Botanical Glow Serum is Rs 1,650. Yes, Biratnagar COD is available (Rs 150 delivery). Tap the link below to lock your bottle.',
    orderNumber: 'ORD-3107',
    productName: 'Botanical Glow Serum',
    variant: '30ml Glass Dropper · Qty 1',
    delivery: 'Outside Valley · Rs 150',
    total: 'Rs 1,800',
    paymentMethod: 'COD · eSewa · Khalti',
  },
];

const CHANNELS_OVERVIEW = [
  {
    index: '01',
    name: 'Facebook Page',
    summary:
      'Capture Messenger DMs and post comments in one queue. Reply publicly and follow up privately with a checkout link automatically.',
  },
  {
    index: '02',
    name: 'Instagram',
    summary:
      'Respond to story replies, reel comments, and direct messages with accurate variant pricing and live inventory counts.',
  },
  {
    index: '03',
    name: 'WhatsApp',
    summary:
      'Keep repeat WhatsApp buyers linked to their full order history, saved addresses, and instant QR or wallet payment links.',
  },
  {
    index: '04',
    name: 'TikTok',
    summary:
      'Turn viral video comments and DMs into real tracked orders before shoppers scroll away to another store.',
  },
];

const StudioImage: React.FC<{
  src: string;
  alt: string;
  fallback: string;
  className?: string;
}> = ({ src, alt, fallback, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-2 bg-[#E7E5E4]/60 text-[#57534E] ${className}`}
      >
        <ImageIcon className="w-6 h-6 text-[#78716C]" aria-hidden="true" />
        <span className="text-xs font-medium">{fallback}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export const LandingPageV1: React.FC<LandingPageV1Props> = ({
  onNavigateAuth,
  onExploreDemo,
}) => {
  const [activeChannel, setActiveChannel] = useState<ChannelKey>('instagram');
  const [billingCycle, setBillingCycle] = useState<BillingCycle>('monthly');
  const [currency, setCurrency] = useState<PricingCurrency>('NPR');

  const currentStory =
    CHANNEL_STORIES.find((c) => c.id === activeChannel) ?? CHANNEL_STORIES[0];

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#111827] flex flex-col">
      {/* 3-Zone Editorial Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E7E5E4] bg-[#FAF9F6]/95 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="inline-flex items-center gap-2.5 font-display text-lg font-bold tracking-tight text-[#111827] whitespace-nowrap shrink-0"
          >
            <span
              aria-hidden="true"
              className="w-7 h-7 rounded-lg bg-[#111827] text-white inline-flex items-center justify-center shrink-0"
            >
              <Layers className="w-3.5 h-3.5" />
            </span>
            <span>SocialDesk AI</span>
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#57534E]"
          >
            <a href="#channels" className="hover:text-[#111827] transition-colors whitespace-nowrap">
              Channels
            </a>
            <a href="#stage" className="hover:text-[#111827] transition-colors whitespace-nowrap">
              Workflow
            </a>
            <a href="#workflow" className="hover:text-[#111827] transition-colors whitespace-nowrap">
              How It Works
            </a>
            <a href="#pricing" className="hover:text-[#111827] transition-colors whitespace-nowrap">
              Pricing
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="min-h-[40px] px-3 py-2 text-xs sm:text-sm font-semibold text-[#111827] hover:text-[#1D4ED8] transition-colors whitespace-nowrap cursor-pointer"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('register', 'growth')}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-xs sm:text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer"
            >
              Register Free
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Centered Editorial Hero */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-12 pb-10 lg:pt-20 lg:pb-14">
          <div className="max-w-3xl mx-auto text-center space-y-6">
            <p className="text-xs sm:text-sm font-semibold text-[#1D4ED8] tracking-tight">
              Built for Facebook Page, Instagram, WhatsApp &amp; TikTok shops
            </p>

            <h1 className="font-display text-[clamp(2.35rem,4.6vw,3.85rem)] font-bold tracking-tight text-[#111827] leading-[1.06] text-balance">
              Every DM and comment, turned into a confirmed order.
            </h1>

            <p className="text-base sm:text-[18px] text-[#57534E] leading-relaxed max-w-2xl mx-auto">
              SocialDesk AI consolidates all customer messages and post comments into one calm workspace—so small and medium shops reply faster, quote exact prices, and never lose another sale.
            </p>

            <div className="pt-2 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onNavigateAuth('register', 'growth')}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer shadow-[0_10px_25px_-8px_rgba(29,78,216,0.4)]"
              >
                <span>Start {DEFAULT_SIGNUP_TRIAL_DAYS}-Day Free Trial</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>

              {onExploreDemo && (
                <button
                  type="button"
                  onClick={onExploreDemo}
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-lg border border-[#D6D3D1] bg-white text-[#111827] text-sm font-semibold hover:bg-[#F5F5F4] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>Explore Live Demo</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="min-h-[46px] px-4 py-2.5 text-sm font-medium text-[#57534E] hover:text-[#111827] transition-colors whitespace-nowrap cursor-pointer"
              >
                Already registered? Login
              </button>
            </div>

            <p className="text-xs text-[#78716C]">
              No credit card required
              <span aria-hidden="true" className="mx-2 text-[#D6D3D1]">·</span>
              5-minute setup
              <span aria-hidden="true" className="mx-2 text-[#D6D3D1]">·</span>
              Free Starter plan available
            </p>
          </div>

          {/* Panoramic Studio Photography Anchor */}
          <div className="mt-12 rounded-2xl overflow-hidden border border-[#E7E5E4] bg-white shadow-[0_24px_60px_-24px_rgba(17,24,39,0.14)]">
            <div className="aspect-[16/8.2] sm:aspect-[16/7.4] w-full overflow-hidden bg-[#E7E5E4]">
              <StudioImage
                src={heroAtelierImg}
                alt="Bright modern boutique fulfillment counter with neatly folded apparel, smartphone, laptop commerce inbox, and thermal order printer"
                fallback="SocialDesk AI boutique seller workspace"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="px-6 py-5 bg-white border-t border-[#E7E5E4] grid grid-cols-2 lg:grid-cols-4 gap-6">
              <div>
                <div className="font-mono tabular-nums text-lg font-semibold text-[#111827]">
                  4 social channels
                </div>
                <div className="text-xs text-[#57534E] mt-0.5">
                  Facebook, Instagram, WhatsApp &amp; TikTok
                </div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-lg font-semibold text-[#111827]">
                  1 unified inbox
                </div>
                <div className="text-xs text-[#57534E] mt-0.5">
                  Every DM &amp; post comment side by side
                </div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-lg font-semibold text-[#111827]">
                  Catalog-grounded AI
                </div>
                <div className="text-xs text-[#57534E] mt-0.5">
                  Live stock, variants &amp; delivery zone quotes
                </div>
              </div>
              <div>
                <div className="font-mono tabular-nums text-lg font-semibold text-[#111827]">
                  1-click order links
                </div>
                <div className="text-xs text-[#57534E] mt-0.5">
                  eSewa, Khalti, QR &amp; tracked COD checkout
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 4-Channel Consolidation Grid */}
        <section id="channels" className="border-t border-[#E7E5E4] bg-white py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="max-w-2xl space-y-2">
              <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
                Unified channels
              </p>
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
                Stop switching between four apps on every phone in the shop
              </h2>
              <p className="text-sm sm:text-[15px] text-[#57534E] leading-relaxed">
                When orders arrive across Messenger, Instagram, WhatsApp, and TikTok simultaneously, messages get buried. SocialDesk AI brings them into one organized desk.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-[#E7E5E4] rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-[#E7E5E4] overflow-hidden bg-[#FAF9F6]">
              {CHANNELS_OVERVIEW.map((channel) => (
                <div key={channel.name} className="p-6 sm:p-7 flex flex-col justify-between gap-5">
                  <div className="space-y-3">
                    <div className="text-xs font-mono tabular-nums text-[#78716C]">
                      {channel.index}
                    </div>
                    <h3 className="font-display text-lg font-bold text-[#111827]">
                      {channel.name}
                    </h3>
                    <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">
                      {channel.summary}
                    </p>
                  </div>
                  <div className="text-[11px] font-medium text-[#1D4ED8]">
                    DMs + Comments synced
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* Interactive 4-Channel Stage */}
        <section id="stage" className="py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-xl space-y-2">
                <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
                  Interactive inbox preview
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
                  Watch any social inquiry turn into a real order
                </h2>
                <p className="text-sm text-[#57534E]">
                  Select a channel below to see how SocialDesk AI matches your catalog and creates a clean checkout ticket.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Choose social channel preview"
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#E7E5E4]/65 self-start lg:self-auto"
              >
                {CHANNEL_STORIES.map((story) => {
                  const selected = story.id === activeChannel;
                  return (
                    <button
                      key={story.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveChannel(story.id)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        selected
                          ? 'bg-white text-[#111827] shadow-xs'
                          : 'text-[#57534E] hover:text-[#111827]'
                      }`}
                    >
                      {story.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-2xl border border-[#E7E5E4] bg-white overflow-hidden grid grid-cols-1 lg:grid-cols-12 shadow-[0_14px_40px_-20px_rgba(17,24,39,0.1)]">
              {/* Thread Stream */}
              <div className="lg:col-span-7 p-6 sm:p-8 space-y-6 border-b lg:border-b-0 lg:border-r border-[#E7E5E4]">
                <div className="flex items-center justify-between gap-3 pb-4 border-b border-[#F5F5F4]">
                  <div className="flex items-center gap-2.5 text-xs">
                    <MessageSquare className="w-4 h-4 text-[#1D4ED8] shrink-0" aria-hidden="true" />
                    <span className="font-semibold text-[#111827]">{currentStory.buyerName}</span>
                    <span aria-hidden="true" className="text-[#D6D3D1]">·</span>
                    <span className="text-[#57534E]">{currentStory.sourceDetail}</span>
                  </div>
                  <span className="text-[11px] font-mono text-[#78716C]">Live sync</span>
                </div>

                <div className="space-y-2">
                  <div className="text-xs text-[#78716C]">{currentStory.buyerHandle}</div>
                  <div className="max-w-lg rounded-2xl rounded-tl-sm bg-[#FAF9F6] border border-[#E7E5E4] px-4 py-3 text-sm text-[#111827] leading-relaxed">
                    {currentStory.customerText}
                  </div>
                </div>

                <div className="px-3.5 py-2.5 rounded-lg bg-[#EFF6FF] border border-[#DBEAFE] text-xs font-medium text-[#1E40AF]">
                  {currentStory.automationStep}
                </div>

                <div className="space-y-1.5">
                  <div className="max-w-lg ml-auto rounded-2xl rounded-tr-sm bg-[#111827] px-4 py-3.5 text-sm text-white leading-relaxed">
                    {currentStory.replyDraft}
                  </div>
                  <div className="text-right text-xs text-[#78716C]">
                    Ready to send in one click
                  </div>
                </div>
              </div>

              {/* Order Summary Ticket */}
              <div className="lg:col-span-5 p-6 sm:p-8 bg-[#FAF9F6]/65 flex flex-col justify-between gap-6">
                <div className="space-y-4">
                  <div className="flex items-center justify-between pb-3 border-b border-[#E7E5E4]">
                    <div className="flex items-center gap-2 text-sm font-semibold text-[#111827]">
                      <Package className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                      <span>Generated order ticket</span>
                    </div>
                    <span className="text-xs font-mono tabular-nums text-[#57534E]">
                      #{currentStory.orderNumber}
                    </span>
                  </div>

                  <div>
                    <div className="text-sm font-semibold text-[#111827]">
                      {currentStory.productName}
                    </div>
                    <div className="text-xs text-[#57534E] mt-0.5">{currentStory.variant}</div>
                  </div>

                  <dl className="pt-3 border-t border-[#E7E5E4] space-y-2 text-xs">
                    <div className="flex items-center justify-between">
                      <dt className="text-[#57534E]">Shipping</dt>
                      <dd className="text-[#111827] font-medium">{currentStory.delivery}</dd>
                    </div>
                    <div className="flex items-center justify-between">
                      <dt className="text-[#57534E]">Checkout rails</dt>
                      <dd className="text-[#111827] font-medium">{currentStory.paymentMethod}</dd>
                    </div>
                    <div className="flex items-center justify-between pt-2.5 border-t border-[#E7E5E4] text-sm font-semibold">
                      <dt className="text-[#111827]">Order total</dt>
                      <dd className="font-mono tabular-nums text-[#111827]">{currentStory.total}</dd>
                    </div>
                  </dl>
                </div>

                <div className="pt-4 border-t border-[#E7E5E4] flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('register', 'growth')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1D4ED8] hover:underline cursor-pointer"
                  >
                    <span>Start using this inbox</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  {onExploreDemo && (
                    <button
                      type="button"
                      onClick={onExploreDemo}
                      className="text-xs font-medium text-[#57534E] hover:text-[#111827] cursor-pointer"
                    >
                      Open demo workspace
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Shop Owner Story & 3-Step Flow */}
        <section id="workflow" className="border-t border-[#E7E5E4] bg-white py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-5 flex">
              <div className="w-full rounded-2xl overflow-hidden border border-[#E7E5E4] bg-[#E7E5E4] aspect-[4/3] lg:aspect-auto">
                <StudioImage
                  src={tiktokStudioImg}
                  alt="Independent shop owner filming a TikTok and Instagram showcase with smartphone tripod and stacked kraft shipping boxes"
                  fallback="Shop owner filming social showcase"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center space-y-8">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
                  From comment to doorstep
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
                  Designed around how social shops actually sell
                </h2>
                <p className="text-sm sm:text-[15px] text-[#57534E] leading-relaxed">
                  Whether you run a live TikTok drop, boost a Facebook reel, or answer Instagram stories, every step stays organized from first message to courier dispatch.
                </p>
              </div>

              <div className="divide-y divide-[#E7E5E4] border-y border-[#E7E5E4]">
                <div className="py-4 flex items-start gap-4">
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8] pt-0.5 shrink-0">
                    01
                  </span>
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-bold text-[#111827]">
                      Consolidate DMs and comments automatically
                    </h3>
                    <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">
                      Every &ldquo;pp&rdquo;, &ldquo;price&rdquo;, and delivery question across Facebook, Instagram, WhatsApp, and TikTok lands in one shared team queue.
                    </p>
                  </div>
                </div>

                <div className="py-4 flex items-start gap-4">
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8] pt-0.5 shrink-0">
                    02
                  </span>
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-bold text-[#111827]">
                      Reply with accurate stock, map links &amp; checkout pages
                    </h3>
                    <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">
                      Draft replies in English, Roman Nepali, or Hinglish using real inventory counts and send instant eSewa, Khalti, QR, or COD links right inside chat.
                    </p>
                  </div>
                </div>

                <div className="py-4 flex items-start gap-4">
                  <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8] pt-0.5 shrink-0">
                    03
                  </span>
                  <div className="space-y-1">
                    <h3 className="font-display text-base font-bold text-[#111827]">
                      Track customer history, COD risk &amp; team sales
                    </h3>
                    <p className="text-xs sm:text-[13px] text-[#57534E] leading-relaxed">
                      Spot repeat customers and past cancellations across all channels, assign threads to sales reps, and print courier packing slips in seconds.
                    </p>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-6 text-xs text-[#57534E]">
                <span className="inline-flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Shareable store catalog &amp; product links</span>
                </span>
                <span className="inline-flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#1D4ED8]" aria-hidden="true" />
                  <span>Multi-rep assignment &amp; collision guard</span>
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Pricing */}
        <section id="pricing" className="border-t border-[#E7E5E4] bg-[#FAF9F6] py-14 lg:py-20">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
              <div className="space-y-2 max-w-xl">
                <p className="text-xs font-semibold text-[#1D4ED8] uppercase tracking-wider">
                  Pricing
                </p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-[#111827]">
                  Start with a {DEFAULT_SIGNUP_TRIAL_DAYS}-day free Growth trial
                </h2>
                <p className="text-sm text-[#57534E]">
                  Annual plans charge {ANNUAL_BILLING_MONTHS_CHARGED} months for a full year. Upgrade or switch tiers anytime.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div
                  role="group"
                  aria-label="Billing cycle"
                  className="inline-flex items-center p-1 rounded-lg bg-white border border-[#E7E5E4]"
                >
                  {(['monthly', 'annual'] as const).map((cycle) => {
                    const active = billingCycle === cycle;
                    return (
                      <button
                        key={cycle}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setBillingCycle(cycle)}
                        className={`min-h-[34px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#111827] text-white'
                            : 'text-[#57534E] hover:text-[#111827]'
                        }`}
                      >
                        {cycle === 'monthly' ? 'Monthly' : 'Annual (2 mo free)'}
                      </button>
                    );
                  })}
                </div>

                <div
                  role="group"
                  aria-label="Currency"
                  className="inline-flex items-center p-1 rounded-lg bg-white border border-[#E7E5E4]"
                >
                  {(['NPR', 'USD'] as const).map((cur) => {
                    const active = currency === cur;
                    return (
                      <button
                        key={cur}
                        type="button"
                        aria-pressed={active}
                        onClick={() => setCurrency(cur)}
                        className={`min-h-[34px] px-3 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#111827] text-white'
                            : 'text-[#57534E] hover:text-[#111827]'
                        }`}
                      >
                        {cur === 'NPR' ? 'NPR (Rs)' : 'USD ($)'}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              {PLAN_LIST.map((plan) => {
                const isRecommended = Boolean(plan.recommended);
                const monthlyEq = getPlanMonthlyEquivalent(plan.id, billingCycle, currency);
                const totalAmount = getPlanAmount(plan.id, billingCycle, currency);

                return (
                  <div
                    key={plan.id}
                    className={`flex flex-col rounded-2xl p-6 sm:p-7 bg-white ${
                      isRecommended
                        ? 'border-2 border-[#1D4ED8] shadow-[0_18px_40px_-16px_rgba(29,78,216,0.2)]'
                        : 'border border-[#E7E5E4]'
                    }`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <h3 className="font-display text-xl font-bold text-[#111827]">
                        {plan.name}
                      </h3>
                      {isRecommended && (
                        <span className="text-xs font-semibold text-[#1D4ED8]">
                          Recommended
                        </span>
                      )}
                    </div>

                    <p className="text-xs sm:text-[13px] text-[#57534E] mt-2 min-h-[38px] leading-relaxed">
                      {plan.tagline}
                    </p>

                    <div className="mt-5 pb-5 border-b border-[#E7E5E4]">
                      <div className="flex items-baseline gap-1.5">
                        <span className="font-display text-3xl font-bold font-mono tabular-nums text-[#111827]">
                          {formatBillingAmount(monthlyEq, currency)}
                        </span>
                        <span className="text-xs text-[#78716C]">/ month</span>
                      </div>
                      <div className="text-xs text-[#78716C] mt-1 font-mono tabular-nums">
                        {totalAmount === 0
                          ? 'Free forever for solo sellers'
                          : billingCycle === 'annual'
                            ? `Billed ${formatBillingAmount(totalAmount, currency)}/yr · ${plan.trialDays}-day trial`
                            : `${plan.trialDays}-day free trial · no card needed`}
                      </div>
                    </div>

                    <ul className="mt-5 space-y-2.5 text-xs sm:text-[13px] text-[#292524] flex-1">
                      {plan.features.map((feat) => (
                        <li key={feat} className="flex items-start gap-2.5">
                          <Check className="w-4 h-4 text-[#1D4ED8] shrink-0 mt-0.5" aria-hidden="true" />
                          <span>{feat}</span>
                        </li>
                      ))}
                    </ul>

                    <button
                      type="button"
                      onClick={() => onNavigateAuth('register', plan.id)}
                      className={`mt-7 w-full min-h-[44px] px-4 py-2.5 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                        isRecommended
                          ? 'bg-[#1D4ED8] text-white hover:bg-[#1E40AF]'
                          : 'bg-[#111827] text-white hover:bg-[#1F2937]'
                      }`}
                    >
                      {plan.ctaLabel}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* Closing Band */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16">
          <div className="rounded-2xl bg-[#111827] text-white px-6 py-10 sm:px-12 sm:py-14 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="space-y-3 max-w-xl">
              <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
                Ready to organize every social media sale?
              </h2>
              <p className="text-sm sm:text-[15px] text-[#D6D3D1] leading-relaxed">
                Create your SocialDesk AI account in seconds and start turning Facebook, Instagram, WhatsApp, and TikTok chats into verified orders.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateAuth('register', 'growth')}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 py-2.5 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#2563EB] transition-colors whitespace-nowrap cursor-pointer"
              >
                <span>Register Your Shop</span>
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="inline-flex items-center justify-center min-h-[44px] px-5 py-2.5 rounded-lg border border-white/25 text-white text-sm font-semibold hover:bg-white/10 transition-colors whitespace-nowrap cursor-pointer"
              >
                Login
              </button>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#E7E5E4] bg-white">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-[#57534E]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-display font-bold text-sm text-[#111827]">SocialDesk AI</span>
            <span aria-hidden="true">·</span>
            <span>Social commerce inbox &amp; order desk</span>
            <span aria-hidden="true">·</span>
            <a href={`mailto:${SUPER_ADMIN_EMAIL}`} className="hover:text-[#111827] hover:underline">
              {SUPER_ADMIN_EMAIL}
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="hover:text-[#111827] cursor-pointer"
            >
              Login
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('register')}
              className="hover:text-[#111827] cursor-pointer"
            >
              Register
            </button>
            <a href="/privacy" className="hover:text-[#111827]">
              Privacy
            </a>
            <a href="/terms" className="hover:text-[#111827]">
              Terms
            </a>
            <a href="/data-deletion" className="hover:text-[#111827]">
              Data Deletion
            </a>
          </div>
        </div>
      </footer>
    </div>
  );
};
