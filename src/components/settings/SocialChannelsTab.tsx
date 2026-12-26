import React, { useState } from 'react';
import { ArrowLeft, ArrowRight, ChevronDown, MessageSquareText } from 'lucide-react';
import { NEPAL_NICHE_COMMENT_PRESETS } from '../../config/commentTemplates';
import { AiTone, CurrencyCode, ReplyLanguage } from '../../types/socialdesk';
import { CommentReplyMode, matchCommentAutoReply } from '../../utils/commentAutoReply';
import { SocialConnector, SocialConnectorProps } from './SocialConnector';

interface SocialChannelsTabProps {
  storeId: string;
  storeName: string;
  currency: CurrencyCode;
  shippingFee: number;
  shippingPolicy: string;
  shopLocation: string;
  shopMapUrl: string;
  connectorProps: SocialConnectorProps;
  autoReplyCardRef: React.RefObject<HTMLElement | null>;
  commentTriggerEnabled: boolean;
  onCommentTriggerEnabledChange: (val: boolean) => void;
  commentReplyMode: CommentReplyMode;
  onCommentReplyModeChange: (val: CommentReplyMode) => void;
  aiTone: AiTone;
  onAiToneChange: (val: AiTone) => void;
  replyLanguage: ReplyLanguage;
  onReplyLanguageChange: (val: ReplyLanguage) => void;
  commentKeywordsText: string;
  onCommentKeywordsTextChange: (val: string) => void;
  commentAutoReplyTemplate: string;
  onCommentAutoReplyTemplateChange: (val: string) => void;
  commentPriceKeywordsText: string;
  onCommentPriceKeywordsTextChange: (val: string) => void;
  commentPriceTemplate: string;
  onCommentPriceTemplateChange: (val: string) => void;
  commentDeliveryKeywordsText: string;
  onCommentDeliveryKeywordsTextChange: (val: string) => void;
  commentDeliveryTemplate: string;
  onCommentDeliveryTemplateChange: (val: string) => void;
  commentLocationKeywordsText: string;
  onCommentLocationKeywordsTextChange: (val: string) => void;
  commentLocationTemplate: string;
  onCommentLocationTemplateChange: (val: string) => void;
  savingStore: boolean;
  onBack: () => void;
  onSaveOnly: () => void;
  onSaveAndNext: () => void;
  onShowToast: (msg: string) => void;
}

export const SocialChannelsTab: React.FC<SocialChannelsTabProps> = ({
  storeId,
  storeName,
  currency,
  shippingFee,
  shippingPolicy,
  shopLocation,
  shopMapUrl,
  connectorProps,
  autoReplyCardRef,
  commentTriggerEnabled,
  onCommentTriggerEnabledChange,
  commentReplyMode,
  onCommentReplyModeChange,
  aiTone,
  onAiToneChange,
  replyLanguage,
  onReplyLanguageChange,
  commentKeywordsText,
  onCommentKeywordsTextChange,
  commentAutoReplyTemplate,
  onCommentAutoReplyTemplateChange,
  commentPriceKeywordsText,
  onCommentPriceKeywordsTextChange,
  commentPriceTemplate,
  onCommentPriceTemplateChange,
  commentDeliveryKeywordsText,
  onCommentDeliveryKeywordsTextChange,
  commentDeliveryTemplate,
  onCommentDeliveryTemplateChange,
  commentLocationKeywordsText,
  onCommentLocationKeywordsTextChange,
  commentLocationTemplate,
  onCommentLocationTemplateChange,
  savingStore,
  onBack,
  onSaveOnly,
  onSaveAndNext,
  onShowToast,
}) => {
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [sampleCommentInput, setSampleCommentInput] = useState('pp? delivery charge kati?');

  const testMatch = templatesOpen
    ? matchCommentAutoReply(sampleCommentInput, 'Sita', {
        enabled: commentTriggerEnabled,
        replyMode: commentReplyMode,
        storeId,
        storeName,
        currency,
        shippingFee,
        shippingPolicy,
        shopLocation: shopLocation.trim(),
        shopMapUrl: shopMapUrl.trim(),
        keywords: commentKeywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        template: commentAutoReplyTemplate,
        priceKeywords: commentPriceKeywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        priceTemplate: commentPriceTemplate,
        deliveryKeywords: commentDeliveryKeywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        deliveryTemplate: commentDeliveryTemplate,
        locationKeywords: commentLocationKeywordsText
          .split(',')
          .map((k) => k.trim())
          .filter(Boolean),
        locationTemplate: commentLocationTemplate,
      })
    : null;

  return (
    <div className="space-y-4 text-xs">
      <SocialConnector {...connectorProps} />

      <section
        ref={autoReplyCardRef}
        className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2">
              <MessageSquareText className="w-4 h-4 text-[#2563EB] shrink-0" />
              <span>AI Assistant &amp; Comment Auto-Replies</span>
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Choose how AI writes replies and whether to answer post comments automatically.
            </p>
          </div>
        </div>

        <div className="p-5 space-y-4 border-b border-[#E2E8F0]">
          {/* Auto-Reply Toggle Row */}
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3.5 border-b border-[#F1F5F9]">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={commentTriggerEnabled}
                onChange={(e) => onCommentTriggerEnabledChange(e.target.checked)}
                className="rounded border-[#CBD5E1]"
              />
              <span>
                <span className="block text-xs font-semibold text-[#0F172A]">
                  Auto-reply to Facebook &amp; Instagram comments
                </span>
                <span className="block text-[11px] text-[#64748B]">
                  Automatically answers questions like &ldquo;price?&rdquo;, &ldquo;pp&rdquo;, or &ldquo;location?&rdquo;
                </span>
              </span>
            </label>

            <select
              value={commentReplyMode}
              onChange={(e) => onCommentReplyModeChange(e.target.value as CommentReplyMode)}
              disabled={!commentTriggerEnabled}
              aria-label="How to reply to comments"
              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-medium text-[#0F172A] disabled:opacity-60"
            >
              <option value="private_dm">Send Private DM</option>
              <option value="public_comment">Reply Publicly on Post</option>
              <option value="both">Send Both (DM + Public)</option>
            </select>
          </div>

          {/* Tone & Language */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label htmlFor="setup-ai-tone" className="block font-medium text-[#475569] mb-1">
                AI Writing Style
              </label>
              <select
                id="setup-ai-tone"
                value={aiTone}
                onChange={(e) => onAiToneChange(e.target.value as AiTone)}
                className="w-full min-h-[42px] sm:min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              >
                <option value="friendly">Warm &amp; Friendly</option>
                <option value="concise">Short &amp; Direct</option>
                <option value="professional">Polite &amp; Formal</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="setup-reply-language"
                className="block font-medium text-[#475569] mb-1"
              >
                Reply Language
              </label>
              <select
                id="setup-reply-language"
                value={replyLanguage}
                onChange={(e) => onReplyLanguageChange(e.target.value as ReplyLanguage)}
                className="w-full min-h-[42px] sm:min-h-[38px] px-2.5 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
              >
                <option value="auto">Auto-Match Customer</option>
                <option value="roman_nepali">Romanized Nepali</option>
                <option value="hinglish">Hinglish</option>
                <option value="nepali_devanagari">नेपाली (Nepali)</option>
                <option value="english">English</option>
              </select>
            </div>
          </div>
        </div>

        {/* Collapsible Advanced Templates */}
        <div>
          <button
            type="button"
            aria-expanded={templatesOpen}
            onClick={() => setTemplatesOpen((prev) => !prev)}
            className="w-full min-h-[46px] px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] transition-colors"
          >
            <span className="text-xs font-semibold text-[#0F172A]">
              Customize keywords &amp; reply messages (optional)
            </span>
            <span className="inline-flex items-center gap-2 shrink-0">
              <span className="text-[11px] text-[#64748B]">
                {commentTriggerEnabled ? 'Default rules ready' : 'Paused'}
              </span>
              <ChevronDown
                className={`w-4 h-4 text-[#64748B] transition-transform ${
                  templatesOpen ? 'rotate-180' : ''
                }`}
              />
            </span>
          </button>

          {templatesOpen && (
            <div className="px-5 pb-5 pt-2 border-t border-[#F1F5F9] space-y-4">
              {/* Quick Niche Presets */}
              <div className="space-y-2">
                <div className="text-[11px] font-medium text-[#475569]">
                  Quick-fill templates by shop type:
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {NEPAL_NICHE_COMMENT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        onCommentPriceKeywordsTextChange(preset.priceKeywords.join(', '));
                        onCommentPriceTemplateChange(preset.priceTemplate);
                        onCommentDeliveryKeywordsTextChange(preset.deliveryKeywords.join(', '));
                        onCommentDeliveryTemplateChange(preset.deliveryTemplate);
                        onCommentLocationKeywordsTextChange(preset.locationKeywords.join(', '));
                        onCommentLocationTemplateChange(preset.locationTemplate);
                        onCommentKeywordsTextChange(preset.generalKeywords.join(', '));
                        onCommentAutoReplyTemplateChange(preset.generalTemplate);
                        setSampleCommentInput(preset.sampleComment);
                        onCommentTriggerEnabledChange(true);
                        onShowToast(`${preset.label} replies applied. Click Save to finish.`);
                      }}
                      className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] hover:border-[#2563EB] text-left transition-colors"
                    >
                      <div className="text-[11px] font-semibold text-[#0F172A]">{preset.label}</div>
                      <div className="text-[10px] text-[#64748B] mt-0.5 leading-snug">
                        {preset.description}
                      </div>
                    </button>
                  ))}
                </div>
              </div>

              {/* Simple Tester */}
              {testMatch && (
                <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="test-sample-comment"
                      className="text-[11px] font-semibold text-[#0F172A]"
                    >
                      Preview with a test comment
                    </label>
                    <span
                      className={`text-[11px] font-medium ${
                        testMatch.matched ? 'text-[#15803D]' : 'text-[#64748B]'
                      }`}
                    >
                      {testMatch.matched
                        ? `Matched: ${testMatch.topics.join(' + ')}`
                        : commentTriggerEnabled
                          ? 'No keyword match'
                          : 'Paused'}
                    </span>
                  </div>
                  <input
                    id="test-sample-comment"
                    type="text"
                    value={sampleCommentInput}
                    onChange={(e) => setSampleCommentInput(e.target.value)}
                    placeholder='Try "pp?", "delivery kati?", "location?"'
                    className="w-full min-h-[36px] px-3 py-1 rounded-lg bg-white border border-[#E2E8F0] text-xs text-[#0F172A]"
                  />
                  {testMatch.matched && (
                    <div className="text-[11px] leading-relaxed text-[#334155] bg-white border border-[#E2E8F0] rounded-md p-2.5 whitespace-pre-wrap">
                      {testMatch.replyText}
                    </div>
                  )}
                </div>
              )}

              {/* 4 Clean Topic Editors */}
              <div
                className={`grid grid-cols-1 md:grid-cols-2 gap-3.5 ${
                  !commentTriggerEnabled ? 'opacity-65' : ''
                }`}
              >
                {[
                  {
                    id: 'price',
                    title: 'Price questions',
                    kw: commentPriceKeywordsText,
                    onKw: onCommentPriceKeywordsTextChange,
                    tpl: commentPriceTemplate,
                    onTpl: onCommentPriceTemplateChange,
                  },
                  {
                    id: 'delivery',
                    title: 'Delivery & shipping questions',
                    kw: commentDeliveryKeywordsText,
                    onKw: onCommentDeliveryKeywordsTextChange,
                    tpl: commentDeliveryTemplate,
                    onTpl: onCommentDeliveryTemplateChange,
                  },
                  {
                    id: 'location',
                    title: 'Shop location questions',
                    kw: commentLocationKeywordsText,
                    onKw: onCommentLocationKeywordsTextChange,
                    tpl: commentLocationTemplate,
                    onTpl: onCommentLocationTemplateChange,
                  },
                  {
                    id: 'general',
                    title: 'General inquiry keywords',
                    kw: commentKeywordsText,
                    onKw: onCommentKeywordsTextChange,
                    tpl: commentAutoReplyTemplate,
                    onTpl: onCommentAutoReplyTemplateChange,
                  },
                ].map((topic) => (
                  <div
                    key={topic.id}
                    className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
                  >
                    <div className="text-xs font-semibold text-[#0F172A]">{topic.title}</div>
                    <div>
                      <label
                        htmlFor={`trigger-${topic.id}-kw`}
                        className="block text-[11px] font-medium text-[#475569] mb-1"
                      >
                        Trigger words (comma separated)
                      </label>
                      <input
                        id={`trigger-${topic.id}-kw`}
                        type="text"
                        disabled={!commentTriggerEnabled}
                        value={topic.kw}
                        onChange={(e) => topic.onKw(e.target.value)}
                        className="w-full min-h-[34px] px-2.5 py-1 rounded-md bg-white border border-[#E2E8F0] text-[11px] text-[#0F172A] disabled:opacity-60"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`trigger-${topic.id}-tpl`}
                        className="block text-[11px] font-medium text-[#475569] mb-1"
                      >
                        Auto-reply message
                      </label>
                      <textarea
                        id={`trigger-${topic.id}-tpl`}
                        rows={3}
                        maxLength={500}
                        disabled={!commentTriggerEnabled}
                        value={topic.tpl}
                        onChange={(e) => topic.onTpl(e.target.value)}
                        className="w-full p-2.5 rounded-md bg-white border border-[#E2E8F0] text-[#0F172A] resize-none leading-relaxed disabled:opacity-60"
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Save Footer */}
      <div className="sticky bottom-[68px] lg:bottom-3 z-20 bg-white/95 backdrop-blur border border-[#E2E8F0] rounded-xl p-2.5 sm:p-3 shadow-sm flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
        <button
          type="button"
          onClick={onBack}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>Back: Shop Details</span>
        </button>
        <div className="flex flex-col-reverse sm:flex-row sm:items-center gap-2">
          <button
            type="button"
            disabled={savingStore}
            onClick={onSaveOnly}
            className="w-full sm:w-auto inline-flex items-center justify-center min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] disabled:opacity-50 whitespace-nowrap"
          >
            {savingStore ? 'Saving...' : 'Save Settings'}
          </button>
          <button
            type="button"
            disabled={savingStore}
            onClick={onSaveAndNext}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
          >
            <span>{savingStore ? 'Saving...' : 'Save & Next: Delivery'}</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
};
