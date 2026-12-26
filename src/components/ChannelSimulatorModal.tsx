import React, { useEffect, useState } from 'react';
import { Send, X } from 'lucide-react';
import { auth } from '../firebase';
import {
  markStoreSetupCompleted,
  sendSellerReply,
  simulateInboundCustomerMessage,
  updateStoreSettings,
} from '../services/storeService';
import {
  AiTone,
  Conversation,
  CurrencyCode,
  Customer,
  ReplyLanguage,
  SocialChannel,
  StoreProfile,
} from '../types/socialdesk';
import { DEFAULT_GENERAL_KEYWORDS, DEFAULT_GENERAL_TEMPLATE } from '../utils/commentAutoReply';

const SAMPLE_DM_INQUIRIES = [
  'Hi! How much is the Canvas Everyday Tote and do you deliver to downtown?',
  'Yo linen overshirt ko price kati ho? Medium size available cha?',
  'Hi, is the Cedar & Bergamot Candle back in stock yet?',
];

const SAMPLE_COMMENT_TRIGGERS = [
  'PP please! How much is the Canvas Everyday Tote?',
  'Price kati ho yo item ko?',
  'Link pls! Want to order 1',
];

interface ChannelSimulatorModalProps {
  open: boolean;
  onClose: () => void;
  storeId: string;
  store: StoreProfile;
  customers: Customer[];
  conversations: Conversation[];
  getAutoAssignee?: () => { uid: string; name: string } | undefined;
  onboardingMode?: boolean;
  draftStoreSettings?: {
    storeName: string;
    currency: CurrencyCode;
    shippingFee: number;
    shippingPolicy: string;
    aiTone: AiTone;
    replyLanguage: ReplyLanguage;
    commentTriggerEnabled: boolean;
    commentKeywords: string[];
    commentAutoReplyTemplate: string;
    paymentLabel: string;
    paymentLinkUrl: string;
    paymentQrPayload: string;
    paymentInstructions: string;
  };
  isDemo?: boolean;
  onDemoSimulate?: (payload: {
    simType: 'dm' | 'comment';
    channel: SocialChannel;
    customerName: string;
    customerHandle: string;
    messageText: string;
    existingCustomerId?: string;
    existingConversationId?: string;
    autoReplyText?: string;
  }) => string;
  onMessageSimulated: (conversationId: string) => void;
  onShowToast: (msg: string) => void;
}

export const ChannelSimulatorModal: React.FC<ChannelSimulatorModalProps> = ({
  open,
  onClose,
  storeId,
  store,
  customers,
  conversations,
  getAutoAssignee,
  onboardingMode = false,
  draftStoreSettings,
  isDemo = false,
  onDemoSimulate,
  onMessageSimulated,
  onShowToast,
}) => {
  const [simType, setSimType] = useState<'dm' | 'comment'>('dm');
  const [channel, setChannel] = useState<SocialChannel>('instagram');
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('Nadia Gomez');
  const [customerHandle, setCustomerHandle] = useState('@nadia.gomez');
  const [messageText, setMessageText] = useState(SAMPLE_DM_INQUIRIES[0]);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!selectedCustomerId && customers.length > 0) {
      setSelectedCustomerId(customers[0].id);
    }
  }, [customers, selectedCustomerId]);

  useEffect(() => {
    if (!open) return;
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [open, onClose]);

  if (!open) return null;

  const handleSimulate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!messageText.trim() || submitting) return;
    setSubmitting(true);
    try {
      let targetCustomerId: string | undefined;
      let targetConversationId: string | undefined;
      let targetName = customerName;
      let targetHandle = customerHandle;
      let targetChannel = channel;

      if (mode === 'existing' && selectedCustomerId) {
        const existingCust = customers.find((c) => c.id === selectedCustomerId);
        if (existingCust) {
          targetCustomerId = existingCust.id;
          targetName = existingCust.name;
          targetHandle = existingCust.handle;
          targetChannel = existingCust.channel;
          const existingConv = conversations.find((c) => c.customerId === existingCust.id);
          targetConversationId = existingConv?.id;
        }
      }

      const activeTriggersEnabled =
        draftStoreSettings?.commentTriggerEnabled ?? store.commentTriggerEnabled !== false;
      const keywords =
        draftStoreSettings?.commentKeywords ??
        store.commentKeywords ??
        DEFAULT_GENERAL_KEYWORDS;
      const template =
        draftStoreSettings?.commentAutoReplyTemplate ??
        store.commentAutoReplyTemplate ??
        DEFAULT_GENERAL_TEMPLATE;

      const isTriggerMatch =
        simType === 'comment' &&
        activeTriggersEnabled &&
        (keywords.length === 0 ||
          keywords.includes('*') ||
          keywords.some((kw) => messageText.toLowerCase().includes(kw)));

      const autoReplyText = isTriggerMatch
        ? (template.trim() || DEFAULT_GENERAL_TEMPLATE).replace(
            /\{\{name\}\}/gi,
            targetName || 'there'
          )
        : undefined;

      const inboundText =
        simType === 'comment'
          ? `[Comment Trigger] ${messageText.trim()}`
          : messageText.trim();

      if (isDemo && onDemoSimulate) {
        const demoConvId = onDemoSimulate({
          simType,
          channel: targetChannel,
          customerName: targetName,
          customerHandle: targetHandle,
          messageText: inboundText,
          existingCustomerId: targetCustomerId,
          existingConversationId: targetConversationId,
          autoReplyText,
        });
        onShowToast(
          autoReplyText
            ? 'Simulated comment matched trigger — auto-DM reply sent in Demo Inbox!'
            : simType === 'comment'
              ? 'Simulated comment added to Demo Inbox.'
              : 'Incoming customer DM added to Demo Inbox.'
        );
        onClose();
        onMessageSimulated(demoConvId);
        return;
      }

      if (onboardingMode && draftStoreSettings) {
        const trimmed = draftStoreSettings.storeName.trim();
        if (trimmed) {
          await updateStoreSettings(storeId, {
            ...draftStoreSettings,
            storeName: trimmed,
            setupCompleted: true,
          });
        } else {
          await markStoreSetupCompleted(storeId);
        }
      }

      const convId = await simulateInboundCustomerMessage(storeId, {
        channel: targetChannel,
        customerName: targetName,
        customerHandle: targetHandle,
        messageText: inboundText,
        existingCustomerId: targetCustomerId,
        existingConversationId: targetConversationId,
        autoAssignee: getAutoAssignee?.(),
      });

      if (autoReplyText) {
        await sendSellerReply(storeId, convId, autoReplyText, false, 'needs_reply', {
          uid: auth.currentUser?.uid || storeId,
          name: 'Comment Trigger',
        });
        onShowToast('Simulated comment matched trigger — auto-DM reply sent in Inbox!');
      } else {
        onShowToast(
          simType === 'comment'
            ? 'Simulated comment added to Inbox.'
            : 'Incoming customer DM added to Inbox.'
        );
      }

      onClose();
      onMessageSimulated(convId);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-[#0F172A]/45 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="simulator-modal-title"
        className="w-full max-w-lg bg-white border border-[#E2E8F0] rounded-xl shadow-lg overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-center justify-between gap-3">
          <div>
            <h2
              id="simulator-modal-title"
              className="font-display text-sm sm:text-base font-semibold text-[#0F172A]"
            >
              Test Customer Chat &amp; Comment Simulator
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Send a sample DM or comment into your Inbox without waiting for a live buyer.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close simulator"
            className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#F1F5F9]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSimulate} className="p-5 space-y-3.5 text-xs">
          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => {
                setSimType('dm');
                setMessageText(SAMPLE_DM_INQUIRIES[0]);
              }}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors ${
                simType === 'dm' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Direct Message
            </button>
            <button
              type="button"
              onClick={() => {
                setSimType('comment');
                if (channel === 'whatsapp') {
                  setChannel('instagram');
                  setCustomerHandle('@nadia.gomez');
                }
                setMessageText(SAMPLE_COMMENT_TRIGGERS[0]);
              }}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors ${
                simType === 'comment' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Post / Reel Comment
            </button>
          </div>

          <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg">
            <button
              type="button"
              onClick={() => setMode('new')}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors ${
                mode === 'new' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              New Shopper
            </button>
            <button
              type="button"
              disabled={customers.length === 0}
              onClick={() => setMode('existing')}
              className={`flex-1 py-1.5 px-2 rounded-md font-medium transition-colors disabled:opacity-45 ${
                mode === 'existing' ? 'bg-white text-[#0F172A] shadow-xs' : 'text-[#64748B]'
              }`}
            >
              Existing Customer
            </button>
          </div>

          {mode === 'existing' && customers.length > 0 ? (
            <div>
              <label className="block font-medium text-[#475569] mb-1">
                Select Customer
              </label>
              <select
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              >
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.handle} · {c.channel})
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div className="space-y-3">
              <div>
                <label className="block font-medium text-[#475569] mb-1">Channel</label>
                <div className={`grid gap-2 ${simType === 'dm' ? 'grid-cols-3' : 'grid-cols-2'}`}>
                  {(simType === 'dm'
                    ? (['instagram', 'facebook', 'whatsapp'] as const)
                    : (['instagram', 'facebook'] as const)
                  ).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => {
                        setChannel(ch);
                        if (ch === 'whatsapp' && !customerHandle.startsWith('wa:')) {
                          setCustomerHandle('wa:9779801234567');
                        } else if (ch !== 'whatsapp' && customerHandle.startsWith('wa:')) {
                          setCustomerHandle(ch === 'instagram' ? '@nadia.gomez' : 'fb.nadia');
                        }
                      }}
                      className={`min-h-[36px] px-2.5 py-1.5 rounded-lg border font-medium transition-colors whitespace-nowrap ${
                        channel === ch
                          ? 'bg-[#EFF6FF] border-[#2563EB] text-[#1D4ED8]'
                          : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#475569]'
                      }`}
                    >
                      {ch === 'instagram'
                        ? simType === 'comment'
                          ? 'IG Reel/Post'
                          : 'Instagram DM'
                        : ch === 'whatsapp'
                          ? 'WhatsApp'
                          : simType === 'comment'
                            ? 'FB Post'
                            : 'Facebook DM'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#475569] mb-1">
                    Customer Name
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#475569] mb-1">
                    Handle / ID
                  </label>
                  <input
                    type="text"
                    required
                    value={customerHandle}
                    onChange={(e) => setCustomerHandle(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="font-medium text-[#475569]">
                {simType === 'comment' ? 'Incoming Post/Reel Comment' : 'Incoming Message'}
              </label>
              <div className="flex items-center gap-2">
                {(simType === 'comment' ? SAMPLE_COMMENT_TRIGGERS : SAMPLE_DM_INQUIRIES).map(
                  (sample, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setMessageText(sample)}
                      className="text-[11px] text-[#2563EB] hover:underline"
                    >
                      Prompt {idx + 1}
                    </button>
                  )
                )}
              </div>
            </div>
            <textarea
              rows={3}
              required
              value={messageText}
              onChange={(e) => setMessageText(e.target.value)}
              className="w-full p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-sm text-[#0F172A] resize-none"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-4 py-2 rounded-lg bg-[#0F172A] text-white text-xs font-semibold hover:bg-[#1E293B] disabled:opacity-50 transition-colors"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Delivering...'
                  : simType === 'comment'
                    ? 'Simulate Comment'
                    : 'Send Test DM'}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
