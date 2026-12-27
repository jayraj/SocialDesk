import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  ExternalLink,
  QrCode,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { EsewaEnv } from '../../types/socialdesk';
import { buildEffectiveQrPayload, buildShopStorefrontUrl } from '../../utils/paymentQr';
import { QrCodePreview } from '../QrCodePreview';

interface PaymentSetupTabProps {
  storeId?: string;
  isDemo?: boolean;
  storeName: string;
  codEnabled: boolean;
  onCodEnabledChange: (val: boolean) => void;
  paymentLabel: string;
  onPaymentLabelChange: (val: string) => void;
  paymentInstructions: string;
  onPaymentInstructionsChange: (val: string) => void;
  paymentLinkUrl: string;
  onPaymentLinkUrlChange: (val: string) => void;
  paymentQrPayload: string;
  onPaymentQrPayloadChange: (val: string) => void;
  decodingQr: boolean;
  onUploadQrImage: (e: React.ChangeEvent<HTMLInputElement>) => void;
  hasQrReady: boolean;
  esewaEnabled: boolean;
  esewaEnv: EsewaEnv;
  onEsewaEnvChange: (env: EsewaEnv) => void;
  esewaProductCode: string;
  onEsewaProductCodeChange: (val: string) => void;
  esewaSecretInput: string;
  onEsewaSecretInputChange: (val: string) => void;
  esewaStatus: { configured: boolean; env: EsewaEnv; productCode: string } | null;
  savingEsewa: boolean;
  esewaErrorNotice: string | null;
  onSaveEsewa: (useSandboxPreset?: boolean) => void;
  onDisableEsewa: () => void;
  khaltiCardRef: React.RefObject<HTMLElement | null>;
  highlightKhaltiCard: boolean;
  khaltiEnabled: boolean;
  khaltiEnv: EsewaEnv;
  onKhaltiEnvChange: (env: EsewaEnv) => void;
  khaltiPublicKey: string;
  onKhaltiPublicKeyChange: (val: string) => void;
  khaltiMerchantId: string;
  onKhaltiMerchantIdChange: (val: string) => void;
  khaltiSecretInput: string;
  onKhaltiSecretInputChange: (val: string) => void;
  khaltiStatus: { configured: boolean; env: EsewaEnv; publicKey: string; merchantId: string } | null;
  savingKhalti: boolean;
  khaltiErrorNotice: string | null;
  onSaveKhalti: () => void;
  onDisableKhalti: () => void;
  onboardingMode: boolean;
  savingStore: boolean;
  hasUnsavedChanges?: boolean;
  onBack: () => void;
  onSave: () => void;
}

export const PaymentSetupTab: React.FC<PaymentSetupTabProps> = ({
  storeId = '',
  isDemo = false,
  storeName,
  codEnabled,
  onCodEnabledChange,
  paymentLabel,
  onPaymentLabelChange,
  paymentInstructions,
  onPaymentInstructionsChange,
  paymentLinkUrl,
  onPaymentLinkUrlChange,
  paymentQrPayload,
  onPaymentQrPayloadChange,
  decodingQr,
  onUploadQrImage,
  hasQrReady,
  esewaEnabled,
  esewaEnv,
  onEsewaEnvChange,
  esewaProductCode,
  onEsewaProductCodeChange,
  esewaSecretInput,
  onEsewaSecretInputChange,
  esewaStatus,
  savingEsewa,
  esewaErrorNotice,
  onSaveEsewa,
  onDisableEsewa,
  khaltiCardRef,
  highlightKhaltiCard,
  khaltiEnabled,
  khaltiEnv,
  onKhaltiEnvChange,
  khaltiPublicKey,
  onKhaltiPublicKeyChange,
  khaltiMerchantId,
  onKhaltiMerchantIdChange,
  khaltiSecretInput,
  onKhaltiSecretInputChange,
  khaltiStatus,
  savingKhalti,
  khaltiErrorNotice,
  onSaveKhalti,
  onDisableKhalti,
  onboardingMode,
  savingStore,
  hasUnsavedChanges = false,
  onBack,
  onSave,
}) => {
  const previewStoreUrl =
    !isDemo && storeId.trim()
      ? buildShopStorefrontUrl({
          origin: typeof window !== 'undefined' ? window.location.origin : '',
          storeId,
        })
      : '';
  const [manualQrOpen, setManualQrOpen] = useState(Boolean(paymentLinkUrl.trim() && !paymentQrPayload.trim()));
  const [esewaOpen, setEsewaOpen] = useState(Boolean(esewaEnabled));
  const [khaltiOpen, setKhaltiOpen] = useState(Boolean(khaltiEnabled || highlightKhaltiCard));

  const esewaSummary = esewaEnabled
    ? esewaEnv === 'live'
      ? `Live (${esewaProductCode})`
      : `Test Mode (${esewaProductCode || 'EPAYTEST'})`
    : 'Not connected';

  const khaltiSummary = khaltiEnabled
    ? khaltiStatus?.configured
      ? khaltiEnv === 'live'
        ? 'Live connected'
        : 'Test Mode connected'
      : 'Needs Secret Key'
    : 'Not connected';

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSave();
      }}
      noValidate
      className="space-y-4 text-xs"
    >
      {/* 1. Cash on Delivery */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl px-5 py-4 flex items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">Cash on Delivery (COD)</h2>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            Allow customers to pay the delivery rider when their order arrives.
          </p>
        </div>
        <label className="inline-flex items-center gap-2 font-semibold text-[#0F172A] cursor-pointer shrink-0">
          <input
            type="checkbox"
            checked={codEnabled}
            onChange={(e) => onCodEnabledChange(e.target.checked)}
            className="rounded border-[#CBD5E1]"
          />
          <span>{codEnabled ? 'Enabled' : 'Disabled'}</span>
        </label>
      </section>

      {/* 2. Shop Payment QR */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#0F172A] inline-flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#2563EB]" />
              <span>Your Shop Payment QR</span>
            </h2>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              Upload your Fonepay, eSewa, Bank, or UPI QR image once so staff can send it inside any customer chat.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 min-h-[40px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] cursor-pointer whitespace-nowrap shrink-0 transition-colors">
            <Upload className="w-3.5 h-3.5" />
            <span>{decodingQr ? 'Reading QR...' : hasQrReady ? 'Replace QR Image' : 'Upload QR Image'}</span>
            <input
              type="file"
              accept="image/*"
              onChange={onUploadQrImage}
              className="hidden"
            />
          </label>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-8 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="pay-qr-label" className="block font-medium text-[#475569] mb-1">
                  Display Name
                </label>
                <input
                  id="pay-qr-label"
                  type="text"
                  maxLength={80}
                  value={paymentLabel}
                  onChange={(e) => onPaymentLabelChange(e.target.value)}
                  placeholder="e.g. Fonepay / eSewa QR"
                  className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                />
              </div>
              <div>
                <label htmlFor="pay-qr-note" className="block font-medium text-[#475569] mb-1">
                  Instructions for Buyer (shown under QR)
                </label>
                <input
                  id="pay-qr-note"
                  type="text"
                  maxLength={300}
                  value={paymentInstructions}
                  onChange={(e) => onPaymentInstructionsChange(e.target.value)}
                  placeholder="e.g. Scan QR or pay 98XXXXXXXX and send screenshot"
                  className="w-full min-h-[42px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                />
              </div>
            </div>

            <div className="pt-1">
              <button
                type="button"
                aria-expanded={manualQrOpen}
                onClick={() => setManualQrOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#475569] hover:text-[#0F172A]"
              >
                <span>Edit QR text or payment link manually</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${manualQrOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {manualQrOpen && (
                <div className="mt-2.5 grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2.5 border-t border-[#F1F5F9]">
                  <div>
                    <label htmlFor="pay-link-url" className="block font-medium text-[#475569] mb-1">
                      Payment Link (optional HTTPS)
                    </label>
                    <input
                      id="pay-link-url"
                      type="url"
                      maxLength={400}
                      value={paymentLinkUrl}
                      onChange={(e) => onPaymentLinkUrlChange(e.target.value)}
                      placeholder="https://pay.yourshop.com/..."
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
                    />
                  </div>
                  <div>
                    <label htmlFor="pay-qr-payload" className="block font-medium text-[#475569] mb-1">
                      Decoded QR Text
                    </label>
                    <input
                      id="pay-qr-payload"
                      type="text"
                      maxLength={600}
                      value={paymentQrPayload}
                      onChange={(e) => onPaymentQrPayloadChange(e.target.value)}
                      placeholder="Filled automatically from uploaded QR"
                      className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#0F172A]"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="lg:col-span-4 p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] flex flex-col items-center justify-center text-center gap-2 min-h-[156px]">
            {hasQrReady ? (
              <>
                <QrCodePreview
                  value={buildEffectiveQrPayload({
                    paymentQrPayload,
                    paymentLinkUrl,
                    storeName,
                  })}
                  size={104}
                />
                <div className="text-[11px] font-semibold text-[#0F172A] truncate max-w-full">
                  {paymentLabel || 'Payment QR Ready'}
                </div>
              </>
            ) : (
              <div className="space-y-1 text-[11px] text-[#64748B]">
                <QrCode className="w-7 h-7 mx-auto text-[#94A3B8]" />
                <div className="font-medium text-[#475569]">No QR uploaded yet</div>
                <div>Click Upload QR Image above.</div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 3. Online Gateways (eSewa & Khalti) */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0] overflow-hidden">
        <div className="px-5 py-4">
          <h2 className="font-display text-sm font-semibold text-[#0F172A]">
            Automatic Wallet Checkout (Optional)
          </h2>
          <p className="text-[11px] text-[#64748B] mt-0.5">
            Let buyers pay directly on product checkout links and mark orders paid automatically. Only needed if you have a merchant account.
          </p>
        </div>

        {/* eSewa */}
        <div>
          <button
            type="button"
            aria-expanded={esewaOpen}
            onClick={() => setEsewaOpen((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${esewaEnabled ? 'text-[#16A34A]' : 'text-[#64748B]'}`}
              />
              <div>
                <div className="text-xs font-semibold text-[#0F172A]">eSewa Online Checkout</div>
                <div className="text-[11px] text-[#64748B]">{esewaSummary}</div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] shrink-0">
              <span>{esewaOpen ? 'Close' : esewaEnabled ? 'Manage' : 'Set up'}</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${esewaOpen ? 'rotate-180' : ''}`}
              />
            </span>
          </button>

          {esewaOpen && (
            <div className="px-5 pb-5 pt-2 bg-[#F8FAFC]/50 border-t border-[#F1F5F9] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label htmlFor="esewa-mode" className="block font-medium text-[#475569] mb-1">
                    Mode
                  </label>
                  <select
                    id="esewa-mode"
                    value={esewaEnv}
                    onChange={(e) => onEsewaEnvChange(e.target.value === 'live' ? 'live' : 'sandbox')}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                  >
                    <option value="sandbox">Test Mode (Sandbox)</option>
                    <option value="live">Live Merchant</option>
                  </select>
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="esewa-code" className="block font-medium text-[#475569] mb-1">
                    Merchant Code
                  </label>
                  <input
                    id="esewa-code"
                    type="text"
                    maxLength={80}
                    value={esewaProductCode}
                    onChange={(e) => onEsewaProductCodeChange(e.target.value)}
                    placeholder={esewaEnv === 'sandbox' ? 'EPAYTEST' : 'NP-ES-...'}
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
                <div className="sm:col-span-4">
                  <label htmlFor="esewa-secret" className="block font-medium text-[#475569] mb-1">
                    Secret Key
                  </label>
                  <input
                    id="esewa-secret"
                    type="password"
                    maxLength={256}
                    value={esewaSecretInput}
                    onChange={(e) => onEsewaSecretInputChange(e.target.value)}
                    placeholder={
                      esewaStatus?.configured && esewaStatus.productCode === esewaProductCode.trim()
                        ? 'Saved (leave blank to keep)'
                        : 'Paste merchant secret key'
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
              </div>

              {esewaErrorNotice && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#B91C1C]">
                  {esewaErrorNotice}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={savingEsewa}
                    onClick={() => onSaveEsewa(false)}
                    className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#0F172A] text-white font-semibold hover:bg-[#1E293B] disabled:opacity-50"
                  >
                    {savingEsewa ? 'Saving...' : esewaEnabled ? 'Update eSewa' : 'Save & Enable eSewa'}
                  </button>
                  {esewaEnv === 'sandbox' && (
                    <button
                      type="button"
                      disabled={savingEsewa}
                      onClick={() => onSaveEsewa(true)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] font-semibold hover:bg-[#DCFCE7] disabled:opacity-50"
                    >
                      Try Sandbox Test Preset
                    </button>
                  )}
                </div>
                {esewaEnabled && (
                  <button
                    type="button"
                    disabled={savingEsewa}
                    onClick={onDisableEsewa}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg text-[#DC2626] font-medium hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    Turn Off
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Khalti */}
        <div
          id="khalti-payment-card"
          ref={khaltiCardRef as React.RefObject<HTMLDivElement>}
          className={highlightKhaltiCard ? 'bg-[#F5F3FF]/40' : ''}
        >
          <button
            type="button"
            aria-expanded={khaltiOpen}
            onClick={() => setKhaltiOpen((prev) => !prev)}
            className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-[#F8FAFC] transition-colors"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  khaltiEnabled && khaltiStatus?.configured ? 'text-[#5C2D91]' : 'text-[#64748B]'
                }`}
              />
              <div>
                <div className="text-xs font-semibold text-[#0F172A]">Khalti Online Checkout</div>
                <div className="text-[11px] text-[#64748B]">{khaltiSummary}</div>
              </div>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#2563EB] shrink-0">
              <span>{khaltiOpen ? 'Close' : khaltiEnabled ? 'Manage' : 'Set up'}</span>
              <ChevronDown
                className={`w-4 h-4 transition-transform ${khaltiOpen ? 'rotate-180' : ''}`}
              />
            </span>
          </button>

          {khaltiOpen && (
            <div className="px-5 pb-5 pt-2 bg-[#F8FAFC]/50 border-t border-[#F1F5F9] space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-4">
                  <label htmlFor="khalti-mode" className="block font-medium text-[#475569] mb-1">
                    Mode
                  </label>
                  <select
                    id="khalti-mode"
                    value={khaltiEnv}
                    onChange={(e) => onKhaltiEnvChange(e.target.value === 'live' ? 'live' : 'sandbox')}
                    className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                  >
                    <option value="sandbox">Test Mode (Sandbox)</option>
                    <option value="live">Live Merchant</option>
                  </select>
                </div>
                <div className="sm:col-span-8">
                  <label htmlFor="khalti-secret" className="block font-medium text-[#475569] mb-1">
                    Secret Key (from Khalti Dashboard → Keys)
                  </label>
                  <input
                    id="khalti-secret"
                    type="password"
                    maxLength={256}
                    value={khaltiSecretInput}
                    onChange={(e) => onKhaltiSecretInputChange(e.target.value)}
                    placeholder={
                      khaltiStatus?.configured && khaltiStatus.env === khaltiEnv
                        ? 'Saved (leave blank to keep)'
                        : 'Paste Khalti Secret Key'
                    }
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label htmlFor="khalti-pub" className="block font-medium text-[#475569] mb-1">
                    Public Key (optional)
                  </label>
                  <input
                    id="khalti-pub"
                    type="text"
                    maxLength={120}
                    value={khaltiPublicKey}
                    onChange={(e) => onKhaltiPublicKeyChange(e.target.value)}
                    placeholder="live_public_key_..."
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
                <div className="sm:col-span-6">
                  <label htmlFor="khalti-mid" className="block font-medium text-[#475569] mb-1">
                    Merchant ID (optional)
                  </label>
                  <input
                    id="khalti-mid"
                    type="text"
                    maxLength={80}
                    value={khaltiMerchantId}
                    onChange={(e) => onKhaltiMerchantIdChange(e.target.value)}
                    placeholder="Optional merchant ID"
                    className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                </div>
              </div>

              {khaltiErrorNotice && (
                <div className="p-2.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[11px] text-[#B91C1C]">
                  {khaltiErrorNotice}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={savingKhalti}
                  onClick={onSaveKhalti}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-[#5C2D91] text-white font-semibold hover:bg-[#4C247A] disabled:opacity-50"
                >
                  {savingKhalti ? 'Saving...' : khaltiEnabled ? 'Update Khalti' : 'Save & Enable Khalti'}
                </button>
                {khaltiEnabled && (
                  <button
                    type="button"
                    disabled={savingKhalti}
                    onClick={onDisableKhalti}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg text-[#DC2626] font-medium hover:bg-[#FEF2F2] disabled:opacity-50"
                  >
                    Turn Off
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </section>

      {/* Save Footer */}
      <div className="sticky bottom-[68px] lg:bottom-3 z-20 bg-white/95 backdrop-blur border border-[#E2E8F0] rounded-xl p-2.5 sm:p-3 shadow-sm flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-4 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back: Delivery</span>
          </button>

          {previewStoreUrl && (
            <a
              href={previewStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[42px] sm:min-h-[38px] px-3.5 py-2 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#334155] hover:bg-[#F8FAFC] hover:text-[#0F172A] whitespace-nowrap"
            >
              <ExternalLink className="w-3.5 h-3.5 text-[#2563EB]" />
              <span>Preview Shop Checkout</span>
            </a>
          )}

          {hasUnsavedChanges && (
            <span className="text-[11px] font-medium text-[#B45309] whitespace-nowrap">
              Unsaved changes
            </span>
          )}
        </div>

        <button
          type="submit"
          disabled={savingStore}
          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[38px] px-5 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
        >
          <span>
            {savingStore
              ? 'Saving...'
              : onboardingMode
                ? 'Finish & Open Inbox'
                : 'Save Payment Settings'}
          </span>
          {onboardingMode && <ArrowRight className="w-3.5 h-3.5" />}
        </button>
      </div>
    </form>
  );
};
