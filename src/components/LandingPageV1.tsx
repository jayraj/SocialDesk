import React, { useEffect, useState } from 'react';
import { ArrowRight, Image as ImageIcon, Play } from 'lucide-react';
import { PlanTier, SUPER_ADMIN_EMAIL } from '../config/plans';
import heroAtelierImg from '../assets/images/landing_v1_hero_atelier_1797914953199.jpg';
import teamDeskImg from '../assets/images/feature_team_desk_1797845612685.jpg';
import tiktokStudioImg from '../assets/images/landing_v1_tiktok_studio_1797914954769.jpg';
import packingImg from '../assets/images/feature_boutique_packing_1797845612057.jpg';

interface LandingPageV1Props {
  onNavigateAuth: (mode: 'login' | 'register', planTier?: PlanTier) => void;
  onExploreDemo?: () => void;
}

type PreviewTab = 'instagram' | 'facebook' | 'whatsapp' | 'checkout';

interface PreviewStory {
  id: PreviewTab;
  tabLabel: string;
  customerName: string;
  sourceLine: string;
  buyerMessage: string;
  systemNote: string;
  replyText: string;
  ticketHeading: string;
  ticketCode: string;
  itemName: string;
  itemDetail: string;
  deliveryLine: string;
  paymentLine: string;
  totalLine: string;
}

const PREVIEW_STORIES: PreviewStory[] = [
  {
    id: 'instagram',
    tabLabel: 'Instagram',
    customerName: 'Aayusha Maharjan',
    sourceLine: '@aayusha.m · Story reply',
    buyerMessage: 'Hi, is the beige linen shirt in size M available? How much is delivery inside Kathmandu?',
    systemNote: 'Stock check: Relaxed Linen Shirt · Beige / M (9 left) · Rs 2,250',
    replyText:
      'Hi Aayusha, yes — Beige in Size M is in stock at Rs 2,250. Inside Valley delivery is Rs 100. Tap the link below to pick your payment option and confirm.',
    ticketHeading: 'Order summary',
    ticketCode: 'ORD-3104',
    itemName: 'Relaxed Linen Shirt',
    itemDetail: 'Beige · Size M · Qty 1',
    deliveryLine: 'Inside Valley · Rs 100',
    paymentLine: 'eSewa, Khalti, QR, or COD',
    totalLine: 'Rs 2,350',
  },
  {
    id: 'facebook',
    tabLabel: 'Facebook',
    customerName: 'Bikram Thapa',
    sourceLine: 'Comment on Weekend Drop post',
    buyerMessage: 'Price please? Can you ship to Pokhara with Cash on Delivery?',
    systemNote: 'Auto-reply matched "price" · Public comment answered and private DM opened',
    replyText:
      'Namaste Bikram, the Canvas Everyday Tote is Rs 3,400. Pokhara delivery takes 2–3 days for Rs 150 with Cash on Delivery available. Your order link is right here.',
    ticketHeading: 'Order summary',
    ticketCode: 'ORD-3105',
    itemName: 'Canvas Everyday Tote',
    itemDetail: 'Olive · Standard · Qty 1',
    deliveryLine: 'Outside Valley · Rs 150',
    paymentLine: 'COD, QR, or Khalti',
    totalLine: 'Rs 3,550',
  },
  {
    id: 'whatsapp',
    tabLabel: 'WhatsApp',
    customerName: 'Sunita Gurung',
    sourceLine: '+977 9851•••902 · Repeat buyer',
    buyerMessage: 'Please send 2 more sets of the cream ceramic tea cups. Share the QR code and I will pay now.',
    systemNote: 'Matched history: 4 completed orders · 0 COD cancellations',
    replyText:
      'Sure Sunita ji — 2 × Stoneware Tea Set (Rs 2,800) plus Rs 100 Valley delivery comes to Rs 2,900. Here is your direct checkout link with store QR.',
    ticketHeading: 'Order summary',
    ticketCode: 'ORD-3106',
    itemName: 'Stoneware Tea Set',
    itemDetail: 'Speckled Cream · Qty 2',
    deliveryLine: 'Inside Valley · Rs 100',
    paymentLine: 'Prepaid QR Pay',
    totalLine: 'Rs 2,900',
  },
  {
    id: 'checkout',
    tabLabel: 'One-product link',
    customerName: 'Non-tech buyer flow',
    sourceLine: 'Opened directly from DM or bio',
    buyerMessage: '1. Pick size and color.  2. Enter phone and address.  3. Tap one button to pay or place COD.',
    systemNote: 'Free delivery unlocked automatically when order meets your store threshold',
    replyText:
      'No account creation. No confusing shopping cart. Returning shoppers see their saved phone and address ready on the next order.',
    ticketHeading: 'Guest checkout preview',
    ticketCode: 'BUY-1TAP',
    itemName: 'Botanical Glow Serum',
    itemDetail: '30ml Glass Dropper · Qty 2',
    deliveryLine: 'Free delivery unlocked',
    paymentLine: 'eSewa, Khalti, QR, or COD',
    totalLine: 'Rs 3,300',
  },
];

const WORKFLOW_STEPS = [
  {
    num: '01.',
    title: 'Every DM and comment lands in one shared inbox',
    body: 'Facebook Messenger, post comments, Instagram DMs, and WhatsApp chats appear in a single phone-friendly queue so no price question gets buried.',
  },
  {
    num: '02.',
    title: 'Send a simple one-product link instead of typing payment details',
    body: 'Buyers skip accounts and multi-item carts. They tap one link, pick their option, enter a phone number and address, and pay via eSewa, Khalti, QR, or COD.',
  },
  {
    num: '03.',
    title: 'Follow up on unfinished checkouts with one tap',
    body: 'When a shopper enters their phone number and leaves before paying, the draft shows up in Orders with quick WhatsApp and Call buttons.',
  },
  {
    num: '04.',
    title: 'Keep stock accurate and spot risky COD orders early',
    body: 'Inventory updates automatically as orders confirm, repeat buyers stay linked across channels, and courier packing slips print straight from your desk.',
  },
];

const EditorialPhoto: React.FC<{
  src: string;
  alt: string;
  fallbackLabel: string;
  className?: string;
}> = ({ src, alt, fallbackLabel, className = '' }) => {
  const [failed, setFailed] = useState(false);

  if (failed) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex flex-col items-center justify-center gap-2 bg-[#F1F5F9] text-[#64748B] ${className}`}
      >
        <ImageIcon className="w-6 h-6" aria-hidden="true" />
        <span className="text-xs font-medium">{fallbackLabel}</span>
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
  const [activeTab, setActiveTab] = useState<PreviewTab>('instagram');
  const [showMobileBar, setShowMobileBar] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setShowMobileBar(window.scrollY > 420);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const currentStory =
    PREVIEW_STORIES.find((story) => story.id === activeTab) ?? PREVIEW_STORIES[0];

  return (
    <div className="min-h-screen bg-white text-[#0F172A] flex flex-col pb-16 md:pb-0">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/95 backdrop-blur-sm">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-[#0F172A] whitespace-nowrap shrink-0"
          >
            SocialDesk AI
          </a>

          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-7 text-sm font-medium text-[#475569]"
          >
            <a
              href="#how-it-works"
              className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              How it works
            </a>
            <a
              href="#preview"
              className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              Preview
            </a>
            <a
              href="#built-for-shops"
              className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
            >
              For shops
            </a>
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="hover:text-[#0F172A] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign in
            </button>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="md:hidden min-h-[40px] px-2.5 text-sm font-medium text-[#334155] hover:text-[#0F172A] whitespace-nowrap shrink-0 cursor-pointer"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('register', 'growth')}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
            >
              Create store
            </button>
          </div>
        </div>
      </header>

      <main id="top" className="flex-1">
        {/* Asymmetric Editorial Hero */}
        <section className="max-w-[1200px] mx-auto px-5 sm:px-8 pt-10 pb-12 sm:pt-14 sm:pb-16 lg:pt-20 lg:pb-20">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-center space-y-6">
              <div className="space-y-4">
                <h1 className="font-display text-[clamp(2.35rem,4.1vw,3.55rem)] font-bold tracking-[-0.025em] text-[#0F172A] leading-[1.08] text-balance">
                  Stop losing orders inside social media DMs.
                </h1>
                <p className="text-base sm:text-[17px] text-[#475569] leading-[1.65] max-w-[54ch]">
                  Bring your Facebook, Instagram, and WhatsApp conversations into one calm workspace—with simple one-product checkout links your customers can finish in a single tap.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => onNavigateAuth('register', 'growth')}
                  className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
                >
                  <span>Create your store</span>
                  <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
                </button>

                {onExploreDemo && (
                  <button
                    type="button"
                    onClick={onExploreDemo}
                    className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 py-2.5 rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] text-sm font-semibold hover:bg-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0F172A] focus-visible:ring-offset-2"
                  >
                    <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>Explore live demo</span>
                  </button>
                )}
              </div>

              <p className="text-xs sm:text-[13px] text-[#64748B] pt-1">
                Built for mobile sales reps
                <span aria-hidden="true" className="mx-2 text-[#CBD5E1]">·</span>
                eSewa, Khalti, QR &amp; COD
                <span aria-hidden="true" className="mx-2 text-[#CBD5E1]">·</span>
                Set up in minutes
              </p>
            </div>

            <div className="lg:col-span-6 flex">
              <div className="w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#F1F5F9] aspect-[16/11] lg:aspect-auto">
                <EditorialPhoto
                  src={heroAtelierImg}
                  alt="Modern boutique counter with neatly folded apparel, smartphone, laptop inbox, and order printer"
                  fallbackLabel="Boutique shop desk with unified order inbox"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
          </div>

          {/* Quiet Hairline Overview Strip */}
          <div className="mt-12 sm:mt-16 pt-8 border-t border-[#E2E8F0] grid grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-6">
            <div>
              <div className="font-display text-base font-semibold text-[#0F172A]">
                Unified inbox
              </div>
              <p className="text-xs sm:text-[13px] text-[#64748B] mt-1 leading-relaxed">
                Facebook, Instagram, and WhatsApp in one phone-ready queue.
              </p>
            </div>
            <div>
              <div className="font-display text-base font-semibold text-[#0F172A]">
                One-product checkout
              </div>
              <p className="text-xs sm:text-[13px] text-[#64748B] mt-1 leading-relaxed">
                Built for non-tech buyers—no account, no complicated cart.
              </p>
            </div>
            <div>
              <div className="font-display text-base font-semibold text-[#0F172A]">
                Live stock &amp; shipping
              </div>
              <p className="text-xs sm:text-[13px] text-[#64748B] mt-1 leading-relaxed">
                Accurate sizes, delivery zones, and free-shipping thresholds.
              </p>
            </div>
            <div>
              <div className="font-display text-base font-semibold text-[#0F172A]">
                Owner &amp; rep control
              </div>
              <p className="text-xs sm:text-[13px] text-[#64748B] mt-1 leading-relaxed">
                Invite sales reps, track every order, and recover dropped leads.
              </p>
            </div>
          </div>
        </section>

        {/* How It Works — Editorial Split */}
        <section id="how-it-works" className="border-t border-[#E2E8F0] bg-[#F8FAFC] py-16 lg:py-24">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-stretch">
            <div className="lg:col-span-5 flex order-2 lg:order-1">
              <div className="w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#E2E8F0] aspect-[4/3] lg:aspect-auto">
                <EditorialPhoto
                  src={teamDeskImg}
                  alt="Shop owner and sales representative reviewing customer inquiries and orders together at a wooden desk"
                  fallbackLabel="Shop team reviewing customer orders"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7 flex flex-col justify-center space-y-8 order-1 lg:order-2">
              <div className="space-y-3 max-w-xl">
                <h2 className="font-display text-2xl sm:text-[34px] font-bold tracking-[-0.02em] text-[#0F172A] leading-[1.15] text-balance">
                  One desk for the store owner and every sales rep.
                </h2>
                <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                  Replace scattered personal chats, missed comments, and manual payment screenshots with a straightforward workflow built around how local shops sell every day.
                </p>
              </div>

              <ol className="divide-y divide-[#E2E8F0] border-y border-[#E2E8F0]">
                {WORKFLOW_STEPS.map((step) => (
                  <li key={step.num} className="py-5 flex items-start gap-4 sm:gap-5">
                    <span className="font-mono tabular-nums text-xs font-semibold text-[#1D4ED8] pt-1 shrink-0 w-7">
                      {step.num}
                    </span>
                    <div className="space-y-1">
                      <h3 className="font-display text-base sm:text-[17px] font-semibold text-[#0F172A]">
                        {step.title}
                      </h3>
                      <p className="text-sm text-[#475569] leading-relaxed max-w-[60ch]">
                        {step.body}
                      </p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* Interactive Channel & Checkout Preview */}
        <section id="preview" className="border-t border-[#E2E8F0] bg-white py-16 lg:py-24">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-9">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="space-y-2.5 max-w-xl">
                <h2 className="font-display text-2xl sm:text-[34px] font-bold tracking-[-0.02em] text-[#0F172A] leading-[1.15] text-balance">
                  See how a question becomes a confirmed order.
                </h2>
                <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                  Switch between channels to preview how SocialDesk AI turns everyday inquiries into clean order tickets.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Channel preview"
                className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#F1F5F9] self-start lg:self-auto"
              >
                {PREVIEW_STORIES.map((story) => {
                  const selected = story.id === activeTab;
                  return (
                    <button
                      key={story.id}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => setActiveTab(story.id)}
                      className={`min-h-[38px] px-3.5 py-1.5 rounded-md text-xs sm:text-[13px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        selected
                          ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      {story.tabLabel}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-[#E2E8F0] bg-white overflow-hidden grid grid-cols-1 lg:grid-cols-12">
              <div className="lg:col-span-7 p-6 sm:p-8 space-y-6 border-b lg:border-b-0 lg:border-r border-[#E2E8F0]">
                <div className="pb-4 border-b border-[#F1F5F9] flex flex-wrap items-baseline gap-x-2.5 gap-y-1 text-xs sm:text-[13px]">
                  <span className="font-semibold text-[#0F172A]">
                    {currentStory.customerName}
                  </span>
                  <span aria-hidden="true" className="text-[#CBD5E1]">·</span>
                  <span className="text-[#64748B]">{currentStory.sourceLine}</span>
                </div>

                <div className="space-y-4">
                  <div className="max-w-lg rounded-xl rounded-tl-sm bg-[#F8FAFC] border border-[#E2E8F0] px-4 py-3.5 text-sm text-[#0F172A] leading-relaxed">
                    {currentStory.buyerMessage}
                  </div>

                  <p className="text-xs text-[#1D4ED8] font-medium pl-1">
                    {currentStory.systemNote}
                  </p>

                  <div className="max-w-lg ml-auto rounded-xl rounded-tr-sm bg-[#0F172A] px-4 py-3.5 text-sm text-white leading-relaxed">
                    {currentStory.replyText}
                  </div>
                </div>
              </div>

              <div className="lg:col-span-5 p-6 sm:p-8 bg-[#F8FAFC] flex flex-col justify-between gap-6">
                <div className="space-y-5">
                  <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-[#E2E8F0]">
                    <span className="text-sm font-semibold text-[#0F172A]">
                      {currentStory.ticketHeading}
                    </span>
                    <span className="font-mono tabular-nums text-xs text-[#64748B]">
                      #{currentStory.ticketCode}
                    </span>
                  </div>

                  <div>
                    <div className="font-display text-base font-semibold text-[#0F172A]">
                      {currentStory.itemName}
                    </div>
                    <div className="text-xs sm:text-[13px] text-[#64748B] mt-0.5">
                      {currentStory.itemDetail}
                    </div>
                  </div>

                  <dl className="pt-4 border-t border-[#E2E8F0] space-y-2.5 text-xs sm:text-[13px]">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-[#64748B]">Delivery</dt>
                      <dd className="text-[#0F172A] font-medium text-right">
                        {currentStory.deliveryLine}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-[#64748B]">Payment options</dt>
                      <dd className="text-[#0F172A] font-medium text-right">
                        {currentStory.paymentLine}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#E2E8F0] text-sm font-semibold">
                      <dt className="text-[#0F172A]">Total</dt>
                      <dd className="font-mono tabular-nums text-[#0F172A]">
                        {currentStory.totalLine}
                      </dd>
                    </div>
                  </dl>
                </div>

                <div className="pt-4 border-t border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onNavigateAuth('register', 'growth')}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#1D4ED8] hover:underline underline-offset-4 cursor-pointer"
                  >
                    <span>Try this with your catalog</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  {onExploreDemo && (
                    <button
                      type="button"
                      onClick={onExploreDemo}
                      className="text-xs font-medium text-[#475569] hover:text-[#0F172A] cursor-pointer"
                    >
                      Open demo
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Built for Real Shops — Two Editorial Stories */}
        <section id="built-for-shops" className="border-t border-[#E2E8F0] bg-[#F8FAFC] py-16 lg:py-24">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 space-y-10">
            <div className="max-w-xl space-y-2.5">
              <h2 className="font-display text-2xl sm:text-[34px] font-bold tracking-[-0.02em] text-[#0F172A] leading-[1.15] text-balance">
                Made for the way independent shops actually operate.
              </h2>
              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                From posting a new arrival to handing the parcel to your courier, every step stays in sync.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-10">
              <article className="space-y-4">
                <div className="aspect-[16/10] w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#E2E8F0]">
                  <EditorialPhoto
                    src={tiktokStudioImg}
                    alt="Independent shop owner filming a product showcase with a smartphone tripod and stacked shipping boxes"
                    fallbackLabel="Live product showcase setup"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display text-lg font-semibold text-[#0F172A]">
                    Post once, share a link, and let orders roll in
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed max-w-[54ch]">
                    Publish products straight to your social channels with a direct buy link. Shoppers order on their own phones while you focus on customers and content.
                  </p>
                </div>
              </article>

              <article className="space-y-4">
                <div className="aspect-[16/10] w-full rounded-xl overflow-hidden border border-[#E2E8F0] bg-[#E2E8F0]">
                  <EditorialPhoto
                    src={packingImg}
                    alt="Folded knitwear and a neatly wrapped kraft parcel sitting ready for courier pickup"
                    fallbackLabel="Packed parcel ready for courier dispatch"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="space-y-2">
                  <h3 className="font-display text-lg font-semibold text-[#0F172A]">
                    Fewer mistakes between chat reply and parcel pickup
                  </h3>
                  <p className="text-sm text-[#475569] leading-relaxed max-w-[54ch]">
                    Each confirmed order keeps exact size, color, delivery zone, payment reference, and customer phone history together—ready for packing slips and dispatch.
                  </p>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Quiet Closing Call to Action */}
        <section className="border-t border-[#E2E8F0] bg-white py-16 lg:py-20">
          <div className="max-w-[1200px] mx-auto px-5 sm:px-8 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
            <div className="space-y-2.5 max-w-xl">
              <h2 className="font-display text-2xl sm:text-[32px] font-bold tracking-[-0.02em] text-[#0F172A] leading-[1.15] text-balance">
                Ready to bring every social sale into one place?
              </h2>
              <p className="text-sm sm:text-base text-[#475569] leading-relaxed">
                Set up your shop profile, add your products, connect your channels, and invite your sales team in a few minutes.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigateAuth('register', 'growth')}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 py-2.5 rounded-lg bg-[#1D4ED8] text-white text-sm font-semibold hover:bg-[#1E40AF] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1D4ED8] focus-visible:ring-offset-2"
              >
                <span>Create your store</span>
                <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('login')}
                className="min-h-[46px] px-5 py-2.5 rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] text-sm font-semibold hover:bg-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer"
              >
                Sign in
              </button>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[#E2E8F0] bg-[#F8FAFC]">
        <div className="max-w-[1200px] mx-auto px-5 sm:px-8 py-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-[#64748B]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-display font-bold text-sm text-[#0F172A]">SocialDesk AI</span>
            <span aria-hidden="true">·</span>
            <span>Unified inbox &amp; checkout for social shops</span>
            <span aria-hidden="true">·</span>
            <a
              href={`mailto:${SUPER_ADMIN_EMAIL}`}
              className="hover:text-[#0F172A] hover:underline"
            >
              {SUPER_ADMIN_EMAIL}
            </a>
          </div>

          <div className="flex flex-wrap items-center gap-5">
            <button
              type="button"
              onClick={() => onNavigateAuth('login')}
              className="hover:text-[#0F172A] cursor-pointer"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('register', 'growth')}
              className="hover:text-[#0F172A] cursor-pointer"
            >
              Create account
            </button>
            <a href="/privacy" className="hover:text-[#0F172A]">
              Privacy
            </a>
            <a href="/terms" className="hover:text-[#0F172A]">
              Terms
            </a>
            <a href="/data-deletion" className="hover:text-[#0F172A]">
              Data deletion
            </a>
          </div>
        </div>
      </footer>

      {/* Compact Mobile Scroll Bar */}
      {showMobileBar && (
        <div className="md:hidden fixed inset-x-0 bottom-0 z-40 bg-white/95 backdrop-blur-sm border-t border-[#E2E8F0] px-4 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateAuth('register', 'growth')}
            className="flex-1 min-h-[44px] px-4 rounded-lg bg-[#1D4ED8] text-white text-xs font-semibold hover:bg-[#1E40AF] inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <span>Create store</span>
            <ArrowRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          </button>
          {onExploreDemo && (
            <button
              type="button"
              onClick={onExploreDemo}
              className="min-h-[44px] px-4 rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] text-xs font-semibold hover:bg-[#F8FAFC] inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>Demo</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
};
