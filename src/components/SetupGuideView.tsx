import React from 'react';
import {
  CheckCircle2,
  Circle,
  MessageSquareText,
  Package,
  QrCode,
  Radio,
  Store,
  UserPlus,
} from 'lucide-react';
import { Product, StoreProfile, TeamInvite } from '../types/socialdesk';
import { ChannelsSectionId } from './ChannelsView';

interface SetupGuideViewProps {
  storeId: string;
  store: StoreProfile;
  products: Product[];
  invites: TeamInvite[];
  onNavigateTab: (
    tab: 'channels' | 'catalog' | 'team',
    channelsSection?: ChannelsSectionId
  ) => void;
}

interface LaunchStep {
  id: string;
  number: string;
  title: string;
  description: string;
  done: boolean;
  actionLabel: string;
  onAction: () => void;
  icon: typeof Store;
}

export const SetupGuideView: React.FC<SetupGuideViewProps> = ({
  store,
  products,
  invites,
  onNavigateTab,
}) => {
  const hasShopBasics = Boolean(store.storeName?.trim());
  const hasDelivery = Boolean(store.defaultCourier?.trim() || store.pathaoEnabled);
  const hasSocial = Boolean(
    store.metaPageId || store.metaIgUsername || store.waPhoneNumberId
  );
  const hasPayment = Boolean(
    store.codEnabled !== false ||
      store.paymentQrPayload?.trim() ||
      store.paymentLinkUrl?.trim() ||
      store.esewaEnabled ||
      store.khaltiEnabled
  );
  const hasCatalog = products.length > 0;
  const hasTeam = invites.length > 0;

  const steps: LaunchStep[] = [
    {
      id: 'shop',
      number: '1',
      title: 'Shop Name & Delivery Fee',
      description:
        hasShopBasics && hasDelivery
          ? `${store.storeName} · ${store.currency || 'NPR'} delivery ready`
          : 'Set your shop name, inside/outside valley delivery rates, and default courier.',
      done: hasShopBasics && hasDelivery,
      actionLabel: hasShopBasics ? 'Edit Shop & Delivery' : 'Set Up Shop',
      onAction: () => onNavigateTab('channels', hasShopBasics ? 'shipping' : 'basics'),
      icon: Store,
    },
    {
      id: 'social',
      number: '2',
      title: 'Connect Facebook, Instagram & WhatsApp',
      description: hasSocial
        ? [
            store.metaPageName ? `Facebook: ${store.metaPageName}` : '',
            store.metaIgUsername ? `Instagram: @${store.metaIgUsername.replace(/^@/, '')}` : '',
            store.waDisplayPhone ? `WhatsApp: ${store.waDisplayPhone}` : '',
          ]
            .filter(Boolean)
            .join(' · ')
        : 'Sign in with Facebook & WhatsApp once to receive messages and post comments automatically.',
      done: hasSocial,
      actionLabel: hasSocial ? 'Manage Channels' : 'Connect Channels',
      onAction: () => onNavigateTab('channels', 'meta'),
      icon: Radio,
    },
    {
      id: 'payment',
      number: '3',
      title: 'Upload Payment QR & Cash on Delivery',
      description: hasPayment
        ? 'Customers can pay via Cash on Delivery or scan your Fonepay / eSewa / Khalti QR.'
        : 'Upload your shop QR photo so buyers can scan and pay right from chat.',
      done: hasPayment,
      actionLabel: hasPayment ? 'Update Payment' : 'Add QR & Payment',
      onAction: () => onNavigateTab('channels', 'payment'),
      icon: QrCode,
    },
    {
      id: 'catalog',
      number: '4',
      title: 'Add Products to Sell',
      description: hasCatalog
        ? `${products.length} product${products.length === 1 ? '' : 's'} ready to insert into chats or post to Facebook/Instagram.`
        : 'Add your first product photo, price, and SKU so you can drop order links into chat in one tap.',
      done: hasCatalog,
      actionLabel: hasCatalog ? 'View Catalog' : 'Add First Product',
      onAction: () => onNavigateTab('catalog'),
      icon: Package,
    },
  ];

  const completedCount = steps.filter((s) => s.done).length;

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="bg-white border border-[#E2E8F0] rounded-2xl p-5 sm:p-6 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="font-display text-lg font-semibold text-[#0F172A]">
              Shop Launch Checklist
            </h1>
            <p className="text-xs text-[#64748B] mt-0.5">
              Complete these 4 quick steps to start taking orders from Facebook, Instagram, and WhatsApp.
            </p>
          </div>
          <span className="text-xs font-semibold text-[#2563EB] bg-[#EFF6FF] px-3 py-1 rounded-full">
            {completedCount} of {steps.length} ready
          </span>
        </div>
      </div>

      <div className="bg-white border border-[#E2E8F0] rounded-2xl divide-y divide-[#E2E8F0] overflow-hidden">
        {steps.map((step) => {
          const Icon = step.icon;
          return (
            <div
              key={step.id}
              className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="mt-0.5 shrink-0">
                  {step.done ? (
                    <CheckCircle2 className="w-5 h-5 text-[#16A34A]" />
                  ) : (
                    <Circle className="w-5 h-5 text-[#94A3B8]" />
                  )}
                </div>
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-sm font-semibold text-[#0F172A]">
                    <Icon className="w-4 h-4 text-[#2563EB] shrink-0" />
                    <span>
                      {step.number}. {step.title}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B] leading-relaxed">{step.description}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={step.onAction}
                className={`shrink-0 min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  step.done
                    ? 'border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]'
                    : 'bg-[#2563EB] text-white hover:bg-[#1D4ED8]'
                }`}
              >
                {step.actionLabel}
              </button>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <MessageSquareText className="w-4 h-4 text-[#2563EB]" />
              <span>Auto-reply to comments</span>
            </div>
            <p className="text-[11px] text-[#64748B]">
              {store.commentTriggerEnabled !== false
                ? 'Active — replies when customers comment "price", "pp", or "order".'
                : 'Paused — turn it on inside Social Channels whenever ready.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('channels', 'triggers')}
            className="text-xs font-semibold text-[#2563EB] hover:underline shrink-0 cursor-pointer"
          >
            Edit
          </button>
        </div>

        <div className="bg-white border border-[#E2E8F0] rounded-xl p-4 flex items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0F172A]">
              <UserPlus className="w-4 h-4 text-[#2563EB]" />
              <span>Invite staff (Optional)</span>
            </div>
            <p className="text-[11px] text-[#64748B]">
              {hasTeam
                ? `${invites.length} team invite${invites.length === 1 ? '' : 's'} sent.`
                : 'Add sales staff to reply to messages and confirm COD orders.'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('team')}
            className="text-xs font-semibold text-[#2563EB] hover:underline shrink-0 cursor-pointer"
          >
            Open Team
          </button>
        </div>
      </div>
    </div>
  );
};
