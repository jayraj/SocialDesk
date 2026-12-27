import React, { useMemo, useState } from 'react';
import { Check, Copy, Download, ExternalLink } from 'lucide-react';
import { QrCodePreview } from './QrCodePreview';
import { CurrencyCode } from '../types/socialdesk';
import { formatMoney } from '../utils/formatters';
import { buildEffectiveQrPayload, buildQrPngEndpointUrl, sanitizeSafeHttpUrl } from '../utils/paymentQr';

export const PayCheckoutPage: React.FC = () => {
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [copiedConfirmMsg, setCopiedConfirmMsg] = useState(false);

  const params = useMemo(() => {
    const search = new URLSearchParams(window.location.search);
    const storeName = (search.get('store') || 'SocialDesk Merchant').slice(0, 80);
    const orderNumber = (search.get('order') || 'ORDER').slice(0, 32);
    const amountRaw = Number(search.get('amount') || '0');
    const amount = Number.isFinite(amountRaw) && amountRaw >= 0 ? amountRaw : 0;
    const currency = (search.get('currency') || 'USD') as CurrencyCode;
    const label = (search.get('label') || 'Scan QR to Pay').slice(0, 80);
    const externalLink = sanitizeSafeHttpUrl(search.get('link') || '');
    const rawQr = (search.get('qr') || '').slice(0, 600);
    const note = (
      search.get('note') ||
      'After completing payment, send your screenshot or transaction reference in our social chat to confirm your order.'
    ).slice(0, 300);

    const qrValue = buildEffectiveQrPayload({
      paymentQrPayload: rawQr,
      paymentLinkUrl: externalLink,
      fallbackPayPageUrl: window.location.href,
      amount,
      currency,
      orderNumber,
      storeName,
    });

    const downloadPngUrl = buildQrPngEndpointUrl(window.location.origin, qrValue);

    return {
      storeName,
      orderNumber,
      amount,
      currency,
      label,
      externalLink,
      rawQr,
      note,
      qrValue,
      downloadPngUrl,
    };
  }, []);

  const handleCopyPayload = () => {
    const textToCopy = params.rawQr || params.externalLink || window.location.href;
    void navigator.clipboard.writeText(textToCopy);
    setCopiedPayload(true);
    window.setTimeout(() => setCopiedPayload(false), 1800);
  };

  const handleCopyAmount = () => {
    void navigator.clipboard.writeText(params.amount.toFixed(2));
    setCopiedAmount(true);
    window.setTimeout(() => setCopiedAmount(false), 1800);
  };

  const confirmMessageText = `Hi ${params.storeName}! Paid ${formatMoney(params.amount, params.currency)} for Order ${params.orderNumber}. Sending payment screenshot / reference now.`;

  const handleCopyConfirmMessage = () => {
    void navigator.clipboard.writeText(confirmMessageText);
    setCopiedConfirmMsg(true);
    window.setTimeout(() => setCopiedConfirmMsg(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col items-center justify-center p-4 sm:p-6">
      <main className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-xl p-5 sm:p-6 space-y-5">
        <div className="border-b border-[#E2E8F0] pb-4 flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="text-xs text-[#64748B]">
              {params.storeName}
              <span aria-hidden="true" className="mx-1.5">·</span>
              <span>Payment Request</span>
            </div>
            <h1 className="font-display text-lg font-bold text-[#0F172A] mt-0.5 truncate">
              {params.label}
            </h1>
          </div>
          <div className="text-right shrink-0">
            <div className="text-[11px] font-mono text-[#64748B]">{params.orderNumber}</div>
            <div className="text-xl font-mono tabular-nums font-bold text-[#0F172A]">
              {formatMoney(params.amount, params.currency)}
            </div>
            <button
              type="button"
              onClick={handleCopyAmount}
              className="mt-0.5 inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"
            >
              {copiedAmount ? <Check className="w-3 h-3 text-[#16A34A]" /> : <Copy className="w-3 h-3" />}
              <span>{copiedAmount ? 'Amount Copied' : 'Copy Amount'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-3">
          <QrCodePreview
            value={params.qrValue}
            size={220}
            alt={`Payment QR code for ${params.orderNumber}`}
          />
          <div className="text-xs text-[#475569] text-center">
            Scan with your banking app, digital wallet, or mobile camera
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {params.externalLink && (
            <a
              href={params.externalLink}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] transition-colors whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              <span>Open Payment Link</span>
            </a>
          )}

          {params.downloadPngUrl && (
            <a
              href={params.downloadPngUrl}
              download={`${params.orderNumber}-qr.png`}
              className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] hover:bg-[#F8FAFC] transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Save QR Image</span>
            </a>
          )}

          <button
            type="button"
            onClick={handleCopyPayload}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-2 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] hover:bg-[#F1F5F9] transition-colors whitespace-nowrap"
          >
            {copiedPayload ? <Check className="w-3.5 h-3.5 text-[#16A34A]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedPayload ? 'Copied' : 'Copy Details'}</span>
          </button>
        </div>

        {/* Single-Phone Payment Guide */}
        <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#334155] space-y-2 leading-relaxed">
          <div className="font-semibold text-[#0F172A]">Paying from this phone?</div>
          <ol className="list-decimal list-inside space-y-1 text-[11px] text-[#475569]">
            <li>Tap <span className="font-medium text-[#0F172A]">Save QR Image</span> above.</li>
            <li>Open eSewa, Khalti, or your Bank app and choose <span className="font-medium text-[#0F172A]">Scan from Gallery</span>.</li>
            <li>Copy your confirmation message below and paste it into your DM.</li>
          </ol>
          <p className="text-[11px] text-[#64748B] pt-1 border-t border-[#E2E8F0]">{params.note}</p>
        </div>

        {/* 1-Tap Confirmation Message Builder */}
        <div className="p-3.5 rounded-lg bg-[#EFF6FF]/60 border border-[#BFDBFE] space-y-2.5 text-xs">
          <div className="font-semibold text-[#1D4ED8]">Paid? Send confirmation in chat</div>
          <div className="text-[11px] text-[#334155] bg-white border border-[#DBEAFE] rounded-md p-2.5 select-all">
            {confirmMessageText}
          </div>
          <button
            type="button"
            onClick={handleCopyConfirmMessage}
            className="w-full min-h-[42px] px-4 py-2 rounded-lg bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
          >
            {copiedConfirmMsg ? <Check className="w-3.5 h-3.5 text-[#4ADE80]" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedConfirmMsg ? 'Confirmation Message Copied' : "I've Paid — Copy Reply Message"}</span>
          </button>
        </div>
      </main>
    </div>
  );
};
