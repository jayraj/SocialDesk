import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, Search } from 'lucide-react';

interface LegalPageProps {
  page: 'privacy' | 'terms' | 'data-deletion';
}

interface DataDeletionRecord {
  confirmationCode: string;
  status: 'completed';
  requestedAt: string;
  scopeSummary: string;
  channelDisconnected: boolean;
}

type LookupState =
  | { status: 'idle' }
  | { status: 'loading'; code: string }
  | { status: 'found'; record: DataDeletionRecord }
  | { status: 'not_found'; code: string; message: string }
  | { status: 'error'; code: string; message: string };

export const LegalPage: React.FC<LegalPageProps> = ({ page }) => {
  const initialCode =
    typeof window !== 'undefined'
      ? (new URLSearchParams(window.location.search).get('code') ?? '').trim()
      : '';

  const [codeInput, setCodeInput] = useState(initialCode);
  const [lookup, setLookup] = useState<LookupState>({ status: 'idle' });

  const runLookup = useCallback(async (rawCode: string) => {
    const cleaned = rawCode.trim();
    if (!cleaned) {
      setLookup({ status: 'idle' });
      return;
    }
    setLookup({ status: 'loading', code: cleaned });
    try {
      const res = await fetch(`/api/meta/data-deletion/${encodeURIComponent(cleaned)}`, {
        cache: 'no-store',
      });
      const body = (await res.json().catch(() => null)) as
        | { ok?: boolean; record?: DataDeletionRecord; error?: string }
        | null;

      if (res.ok && body?.ok && body.record) {
        setLookup({ status: 'found', record: body.record });
        return;
      }
      if (res.status === 404) {
        setLookup({
          status: 'not_found',
          code: cleaned,
          message:
            body?.error ||
            'No matching Meta data deletion request was found for that confirmation code.',
        });
        return;
      }
      setLookup({
        status: 'error',
        code: cleaned,
        message:
          body?.error || 'Please enter a valid confirmation code (format: del_<hex>).',
      });
    } catch {
      setLookup({
        status: 'error',
        code: cleaned,
        message: 'Could not reach the verification service. Please try again in a moment.',
      });
    }
  }, []);

  useEffect(() => {
    if (page === 'data-deletion' && initialCode) {
      void runLookup(initialCode);
    }
  }, [page, initialCode, runLookup]);

  const handleLookupSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void runLookup(codeInput);
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      <header className="border-b border-[#E2E8F0] bg-white">
        <div className="max-w-3xl mx-auto px-6 h-14 flex items-center justify-between gap-4">
          <a href="/" className="font-display text-base font-bold tracking-tight text-[#0F172A]">
            SocialDesk AI
          </a>
          <div className="flex items-center gap-4 text-xs text-[#64748B]">
            <a
              href="/privacy"
              className={page === 'privacy' ? 'text-[#0F172A] font-semibold' : 'hover:text-[#0F172A]'}
            >
              Privacy
            </a>
            <a
              href="/terms"
              className={page === 'terms' ? 'text-[#0F172A] font-semibold' : 'hover:text-[#0F172A]'}
            >
              Terms
            </a>
            <a
              href="/data-deletion"
              className={page === 'data-deletion' ? 'text-[#0F172A] font-semibold' : 'hover:text-[#0F172A]'}
            >
              Data Deletion
            </a>
            <a
              href="/"
              className="px-3 py-1.5 rounded-lg bg-[#0F172A] text-white font-semibold hover:bg-[#1E293B] whitespace-nowrap shrink-0"
            >
              Open App
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-6 py-10">
        <article className="bg-white border border-[#E2E8F0] rounded-xl p-6 sm:p-8 space-y-5 text-sm text-[#334155] leading-relaxed">
          {page === 'privacy' && (
            <>
              <div className="space-y-1 border-b border-[#E2E8F0] pb-4">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
                  Legal · Meta Platform Compliance
                </div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                  Privacy Policy
                </h1>
                <p className="text-xs text-[#64748B]">
                  Effective date: December 2026 · Applies to merchants, invited staff, and buyers interacting through connected Facebook, Instagram, and WhatsApp channels on SocialDesk AI.
                </p>
              </div>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">1. Information We Collect &amp; Process</h2>
                <ul className="list-disc list-inside space-y-1">
                  <li>
                    <strong>Merchant Account Data:</strong> Verified Google account ID, display name, email address, and store profile settings (currency, delivery fees, business location, tax ID if provided).
                  </li>
                  <li>
                    <strong>Meta Channel Data:</strong> Facebook Page IDs and names, linked Instagram Business usernames and IDs, WhatsApp Business Account (WABA) and phone number IDs, and AES-256-GCM encrypted OAuth access tokens.
                  </li>
                  <li>
                    <strong>Customer Conversations &amp; Orders:</strong> Incoming Messenger DMs, Instagram DMs, WhatsApp messages, post/Reel comments, buyer-provided delivery contact details, and order records scoped strictly to the merchant&apos;s workspace.
                  </li>
                  <li>
                    <strong>Product Catalog &amp; Media:</strong> Uploaded product images, descriptions, prices, and payment QR links configured by the merchant.
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">2. Purpose &amp; Legal Basis</h2>
                <p>
                  We process data exclusively to operate the merchant&apos;s unified inbox, sync post comments, publish merchant-approved catalog posts, generate optional AI reply drafts on request, send merchant-approved replies and Comment-to-DM responses through Meta APIs, track orders, and enforce multi-tenant workspace isolation. We never sell personal data, use buyer messages to train third-party advertising profiles, or share data between unrelated merchants.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">3. Infrastructure &amp; Subprocessors</h2>
                <p>
                  Depending on which optional integrations a merchant enables, data may be processed securely by:
                </p>
                <ul className="list-disc list-inside space-y-1">
                  <li><strong>Meta Platforms (Graph API):</strong> Messenger, Instagram, and WhatsApp messaging, comments, and post publishing.</li>
                  <li><strong>Google Cloud &amp; Firebase:</strong> Authentication, encrypted database storage (Firestore), and hosting.</li>
                  <li><strong>Google Gemini API:</strong> On-demand generation of catalog-grounded reply drafts when requested by staff.</li>
                  <li><strong>Cloudinary:</strong> Hosting merchant-uploaded product photos and payment QR images.</li>
                  <li><strong>Brevo:</strong> Optional transactional team invitation emails.</li>
                  <li><strong>Pathao / eSewa / Khalti:</strong> Only when explicitly configured by the merchant for courier bookings or payment verification.</li>
                </ul>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">4. Retention, Security &amp; Encryption</h2>
                <p>
                  Every merchant&apos;s Meta OAuth access tokens and courier/payment credentials are encrypted at rest with AES-256-GCM and isolated behind strict server-side authentication and Firestore Security Rules. Webhook requests are verified with HMAC-SHA256 (<span className="font-mono text-xs">X-Hub-Signature-256</span>). Data is retained only while the store workspace remains active or until disconnected/deleted by the merchant or Meta user.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">5. Your Rights &amp; Data Deletion</h2>
                <p>
                  Merchants may disconnect any connected Facebook Page, Instagram Business account, or WhatsApp Business number anytime under <strong>Store Settings → Channels</strong>. Any Meta user may also remove SocialDesk AI inside Facebook <em>Business Integrations</em>, triggering our signed Data Deletion Callback. You can verify any confirmation code on our{' '}
                  <a href="/data-deletion" className="text-[#2563EB] hover:underline font-medium">
                    Data Deletion Status page
                  </a>
                  .
                </p>
              </section>

              <section className="space-y-1.5">
                <h2 className="font-semibold text-[#0F172A]">6. Privacy Contact</h2>
                <p>
                  For privacy inquiries, data export requests, or deletion escalations, store owners can contact the platform administrator operating this SocialDesk AI deployment and reference their Store ID or deletion confirmation code.
                </p>
              </section>
            </>
          )}

          {page === 'terms' && (
            <>
              <div className="space-y-1 border-b border-[#E2E8F0] pb-4">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
                  Legal
                </div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                  Terms of Service
                </h1>
                <p className="text-xs text-[#64748B]">
                  Effective date: December 2026 · Terms governing multi-store merchant workspaces on SocialDesk AI.
                </p>
              </div>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">1. Merchant Responsibilities</h2>
                <p>
                  Store owners are solely responsible for the accuracy of product listings, pricing, stock counts, taxes, delivery fees, payment QR links, and fulfillment commitments. Store owners must authorize only accounts, Pages, Instagram Business profiles, and WhatsApp numbers they own or have legal permission to manage.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">2. Meta Platform Policies &amp; Messaging Windows</h2>
                <p>
                  Use of Messenger, Instagram Messaging, and WhatsApp Business is subject to Meta Platform Terms and Business Messaging Policies. Automated and manual replies must respect Meta&apos;s standard <strong>24-hour direct message window</strong> and <strong>7-day comment private-reply window</strong>. Sending unsolicited spam, prohibited goods promotions, or deceptive messages is strictly prohibited.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">3. Workspace Isolation, Access &amp; Fair Use</h2>
                <p>
                  Each store workspace is logically isolated to its owner and explicitly invited sales staff. Owners are responsible for promptly removing former staff from Team settings. AI drafting, webhook ingestion, and outbound publishing endpoints are subject to fair-use rate limits to preserve reliability for all stores.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">4. AI-Assisted Content</h2>
                <p>
                  AI reply drafts are generated as suggestions grounded in the merchant&apos;s catalog and settings. Store staff should review outgoing messages, prices, and delivery promises before sending them to buyers.
                </p>
              </section>

              <section className="space-y-2">
                <h2 className="font-semibold text-[#0F172A]">5. Service Availability &amp; Liability</h2>
                <p>
                  Message delivery, comment syncing, and post publishing depend on third-party Meta Graph API uptime and valid merchant permissions. SocialDesk AI is provided &ldquo;as is&rdquo; without warranties of uninterrupted availability, and we are not liable for third-party API outages, courier delays, or payment gateway disputes.
                </p>
              </section>
            </>
          )}

          {page === 'data-deletion' && (
            <>
              <div className="space-y-1 border-b border-[#E2E8F0] pb-4">
                <div className="text-[11px] font-mono uppercase tracking-wider text-[#2563EB] font-semibold">
                  Meta Platform Compliance
                </div>
                <h1 className="font-display text-2xl font-bold text-[#0F172A]">
                  User Data Deletion Status
                </h1>
                <p className="text-xs text-[#64748B]">
                  Verify a real confirmation code issued by our signed Meta Data Deletion Callback, or remove your connection manually.
                </p>
              </div>

              {/* Interactive Confirmation Code Lookup */}
              <form
                onSubmit={handleLookupSubmit}
                className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-2.5"
              >
                <label
                  htmlFor="deletion-code-input"
                  className="block text-xs font-semibold text-[#0F172A]"
                >
                  Check Confirmation Code
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    id="deletion-code-input"
                    type="text"
                    value={codeInput}
                    onChange={(e) => setCodeInput(e.target.value)}
                    placeholder="e.g. del_a1b2c3d4e5f6"
                    className="flex-1 min-w-0 min-h-[40px] px-3 py-1.5 rounded-lg bg-white border border-[#CBD5E1] font-mono text-xs text-[#0F172A]"
                  />
                  <button
                    type="submit"
                    disabled={lookup.status === 'loading' || !codeInput.trim()}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-4 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {lookup.status === 'loading' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Search className="w-3.5 h-3.5" />
                    )}
                    <span>Verify Code</span>
                  </button>
                </div>
              </form>

              {lookup.status === 'loading' && (
                <div className="p-4 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#475569] flex items-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-[#2563EB] shrink-0" />
                  <span>
                    Checking server ledger for <span className="font-mono">{lookup.code}</span>...
                  </span>
                </div>
              )}

              {lookup.status === 'found' && (
                <div className="p-4 rounded-lg bg-[#F0FDF4] border border-[#BBF7D0] text-[#15803D] space-y-2">
                  <div className="font-semibold inline-flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Meta Data Deletion Request Verified</span>
                  </div>
                  <p className="text-xs text-[#166534] leading-relaxed">
                    {lookup.record.scopeSummary}
                  </p>
                  <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#BBF7D0] text-xs font-mono tabular-nums text-[#14532D]">
                    <div>
                      <dt className="text-[10.5px] uppercase tracking-wider text-[#15803D]">
                        Confirmation Code
                      </dt>
                      <dd className="break-all">{lookup.record.confirmationCode}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] uppercase tracking-wider text-[#15803D]">
                        Processed At (UTC)
                      </dt>
                      <dd>{new Date(lookup.record.requestedAt).toISOString()}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] uppercase tracking-wider text-[#15803D]">
                        Status
                      </dt>
                      <dd className="uppercase">{lookup.record.status}</dd>
                    </div>
                    <div>
                      <dt className="text-[10.5px] uppercase tracking-wider text-[#15803D]">
                        Channel Bindings Cleared
                      </dt>
                      <dd>{lookup.record.channelDisconnected ? 'Yes' : 'No active binding'}</dd>
                    </div>
                  </dl>
                </div>
              )}

              {lookup.status === 'not_found' && (
                <div className="p-4 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[#92400E] space-y-1 text-xs">
                  <div className="font-semibold inline-flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0" />
                    <span>Code Not Found</span>
                  </div>
                  <p>{lookup.message}</p>
                  <div className="font-mono text-[11px] text-[#78350F] break-all">
                    Searched: {lookup.code}
                  </div>
                </div>
              )}

              {lookup.status === 'error' && (
                <div className="p-4 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] space-y-1 text-xs">
                  <div className="font-semibold inline-flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Unable to Verify Code</span>
                  </div>
                  <p>{lookup.message}</p>
                </div>
              )}

              <div className="space-y-3 pt-2 border-t border-[#E2E8F0]">
                <h2 className="font-semibold text-[#0F172A]">How to Request Data Deletion</h2>
                <p>
                  To remove your Facebook Page, Instagram Business account, or WhatsApp connection and clear server-side Meta tokens from SocialDesk AI:
                </p>
                <ol className="list-decimal list-inside space-y-1.5">
                  <li>
                    Open <span className="font-semibold text-[#0F172A]">Store Settings → Channels</span> and click <span className="font-semibold text-[#0F172A]">Disconnect</span>, or
                  </li>
                  <li>
                    Remove SocialDesk AI under <span className="font-semibold text-[#0F172A]">Facebook Settings &amp; Privacy → Settings → Business Integrations</span>, which automatically triggers our signed Meta Data Deletion Callback and returns a confirmation code verifiable above.
                  </li>
                </ol>
              </div>
            </>
          )}
        </article>
      </main>
    </div>
  );
};
