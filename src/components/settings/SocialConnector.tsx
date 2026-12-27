import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Facebook,
  Instagram,
  Loader2,
  MessageCircle,
  Unlink,
} from 'lucide-react';

export interface SocialPageOption {
  pageId: string;
  pageName: string;
  igUsername: string;
}

export interface SocialWhatsAppOption {
  phoneNumberId: string;
  wabaId: string;
  displayPhone: string;
  verifiedName: string;
}

export interface SocialConnectorProps {
  configured: boolean;
  facebook: {
    connected: boolean;
    pageId: string;
    pageName: string;
    pageCount?: number;
    connectedPageIds?: string[];
  } | null;
  instagram: { connected: boolean; username: string; linkedPageName: string } | null;
  whatsapp: {
    connected: boolean;
    phoneNumberId: string;
    wabaId: string;
    displayPhone: string;
    verifiedName: string;
  } | null;
  availablePages: SocialPageOption[];
  connectedPageIds?: string[];
  availablePhones: SocialWhatsAppOption[];
  connecting: boolean;
  bindingPage: boolean;
  bindingPhone: boolean;
  disconnecting: boolean;
  errorNotice: string | null;
  onConnectMeta: (opts?: { manage?: boolean }) => void;
  onCancelConnect: () => void;
  onTogglePage?: (pageId: string) => void;
  onSelectPage?: (pageId: string) => void;
  onSelectPhone: (phoneNumberId: string) => void;
  onDisconnectAll: () => void;
}

export const SocialConnector: React.FC<SocialConnectorProps> = ({
  configured,
  facebook,
  instagram,
  whatsapp,
  availablePages,
  connectedPageIds,
  availablePhones,
  connecting,
  bindingPage,
  bindingPhone,
  disconnecting,
  errorNotice,
  onConnectMeta,
  onCancelConnect,
  onTogglePage,
  onSelectPage,
  onSelectPhone,
  onDisconnectAll,
}) => {
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const [fbPagesExpanded, setFbPagesExpanded] = useState<boolean>(true);
  const [waPhonesExpanded, setWaPhonesExpanded] = useState<boolean>(true);
  const [fbPageGuideOpen, setFbPageGuideOpen] = useState<boolean>(false);

  const activePageIds =
    connectedPageIds && connectedPageIds.length > 0
      ? connectedPageIds
      : facebook?.connectedPageIds && facebook.connectedPageIds.length > 0
        ? facebook.connectedPageIds
        : facebook?.pageId
          ? [facebook.pageId]
          : [];

  const isPageActive = (pageId: string) => activePageIds.includes(pageId);
  const isFbConnected = activePageIds.length > 0 || Boolean(facebook?.connected);

  const activePagesList = availablePages.filter((p) => isPageActive(p.pageId));
  const activePageNames =
    activePagesList.length > 0
      ? activePagesList.map((p) => p.pageName)
      : facebook?.pageName
        ? [facebook.pageName]
        : [];

  const connectedCount =
    Number(Boolean(isFbConnected)) +
    Number(Boolean(instagram?.connected)) +
    Number(Boolean(whatsapp?.connected));
  const anyConnected = connectedCount > 0;

  return (
    <div className="space-y-4">
      {/* Unified 1-Click Meta Apps Connector */}
      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-sm font-semibold text-[#0F172A]">Meta Apps</h2>
            <p className="text-xs text-[#64748B] mt-0.5">
              Connect your Facebook Page, Instagram handle, and WhatsApp Business together in one click.
            </p>
          </div>
          <span
            className={`text-xs font-medium whitespace-nowrap shrink-0 pt-0.5 ${
              connectedCount === 3
                ? 'text-[#15803D]'
                : anyConnected
                  ? 'text-[#0F172A]'
                  : 'text-[#64748B]'
            }`}
          >
            {anyConnected ? `${connectedCount} of 3 connected` : 'Not connected'}
          </span>
        </div>

        {/* 3 platform sections with individually selectable lists nested inside their section */}
        <div className="divide-y divide-[#F1F5F9]">
          {/* Facebook Page */}
          <div className="px-5 py-3.5">
            <div
              className={`flex flex-wrap items-center justify-between gap-3 ${
                availablePages.length > 0 ? 'cursor-pointer select-none' : ''
              }`}
              onClick={() => {
                if (availablePages.length > 0) {
                  setFbPagesExpanded((prev) => !prev);
                }
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                    isFbConnected
                      ? 'bg-[#EFF6FF] border-[#BFDBFE] text-[#1877F2]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  <Facebook className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#0F172A]">Facebook Page</div>
                  {isFbConnected ? (
                    <div className="text-xs text-[#475569] mt-0.5 truncate">
                      {activePageIds.length > 1 ? (
                        <span>
                          <span className="font-medium text-[#0F172A]">
                            {activePageIds.length} Pages active
                          </span>
                          <span className="text-[#64748B] ml-1">
                            ({activePageNames.join(', ')})
                          </span>
                        </span>
                      ) : activePagesList.length === 1 ? (
                        <>
                          <span>{activePagesList[0].pageName}</span>
                          <span className="text-[#CBD5E1] mx-1.5">·</span>
                          <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                            {activePagesList[0].pageId}
                          </span>
                        </>
                      ) : (
                        <>
                          <span>{facebook?.pageName || 'Connected Page'}</span>
                          {facebook?.pageId ? (
                            <>
                              <span className="text-[#CBD5E1] mx-1.5">·</span>
                              <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                                {facebook.pageId}
                              </span>
                            </>
                          ) : null}
                        </>
                      )}
                    </div>
                  ) : availablePages.length > 0 ? (
                    <div className="text-xs text-[#64748B] mt-0.5">
                      Select which Page(s) are in use for this shop
                    </div>
                  ) : (
                    <div className="text-xs text-[#64748B] mt-0.5">Not connected</div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {isFbConnected ? (
                  <span className="text-xs font-medium text-[#15803D] whitespace-nowrap">
                    {activePageIds.length > 1 ? `Connected (${activePageIds.length})` : 'Connected'}
                  </span>
                ) : null}
                {availablePages.length > 0 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setFbPagesExpanded((prev) => !prev);
                    }}
                    aria-expanded={fbPagesExpanded}
                    aria-label={fbPagesExpanded ? 'Collapse Facebook Pages' : 'Expand Facebook Pages'}
                    title={fbPagesExpanded ? 'Collapse Facebook Pages' : 'Expand Facebook Pages'}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] border border-[#E2E8F0] bg-white transition-colors shrink-0"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-[#64748B] transition-transform duration-200 ${
                        fbPagesExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                ) : null}
              </div>
            </div>

            {/* Checkbox-based multi-page selection (collapsible) */}
            {availablePages.length > 0 && fbPagesExpanded ? (
              <div className="mt-3 sm:pl-12">
                <div
                  role="group"
                  aria-label="Select Facebook Pages in use"
                  className="border border-[#E2E8F0] rounded-lg divide-y divide-[#F1F5F9] overflow-hidden bg-white"
                >
                  {availablePages.map((pg) => {
                    const isInUse = isPageActive(pg.pageId);
                    return (
                      <button
                        key={pg.pageId}
                        type="button"
                        role="checkbox"
                        aria-checked={isInUse}
                        disabled={bindingPage}
                        onClick={() => {
                          if (onTogglePage) {
                            onTogglePage(pg.pageId);
                          } else if (onSelectPage) {
                            onSelectPage(pg.pageId);
                          }
                        }}
                        className={`group w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                          isInUse
                            ? 'bg-[#EFF6FF]/60'
                            : 'hover:bg-[#F8FAFC]'
                        } disabled:opacity-60`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                              isInUse
                                ? 'border-[#2563EB] bg-[#2563EB] text-white'
                                : 'border-[#CBD5E1] bg-white group-hover:border-[#94A3B8]'
                            }`}
                          >
                            {isInUse ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : null}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#0F172A] truncate">
                              {pg.pageName}
                            </div>
                            <div className="text-[11px] text-[#64748B] mt-0.5 truncate">
                              <span className="font-mono tabular-nums">{pg.pageId}</span>
                              {pg.igUsername ? (
                                <>
                                  <span className="text-[#CBD5E1] mx-1.5">·</span>
                                  <span>@{pg.igUsername}</span>
                                </>
                              ) : null}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                            isInUse
                              ? 'text-[#2563EB]'
                              : 'text-[#64748B] group-hover:text-[#2563EB]'
                          }`}
                        >
                          {isInUse ? 'In use' : bindingPage ? 'Updating...' : 'Use'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {!isFbConnected && availablePages.length === 0 ? (
              <div className="mt-2.5 sm:pl-12">
                <button
                  type="button"
                  aria-expanded={fbPageGuideOpen}
                  onClick={() => setFbPageGuideOpen((prev) => !prev)}
                  className="inline-flex items-center gap-1.5 min-h-[36px] text-xs font-medium text-[#2563EB] hover:underline"
                >
                  <span>Need a Facebook Page?</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${
                      fbPageGuideOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {fbPageGuideOpen && (
                  <ol className="mt-2 p-3 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] space-y-1.5 text-[11px] text-[#475569] leading-relaxed list-decimal list-inside">
                    <li>
                      Personal Facebook profiles cannot receive Page DMs or comment sync — create a free{' '}
                      <span className="font-semibold text-[#0F172A]">Facebook Page</span> for your shop.
                    </li>
                    <li>
                      If you sell on Instagram, link your Instagram Professional account to that Facebook Page.
                    </li>
                    <li>
                      Click <span className="font-semibold text-[#0F172A]">Connect</span> below and tick your Page checkbox in the Meta permission popup.
                    </li>
                  </ol>
                )}
              </div>
            ) : null}
          </div>

          {/* Instagram */}
          <div className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                  instagram?.connected
                    ? 'bg-[#FDF2F8] border-[#FBCFE8] text-[#DB2777]'
                    : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                }`}
              >
                <Instagram className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-semibold text-[#0F172A]">Instagram</div>
                {instagram?.connected ? (
                  <div className="text-xs text-[#475569] mt-0.5 truncate">
                    <span>{instagram.username.startsWith('@') ? instagram.username : `@${instagram.username}`}</span>
                    {instagram.linkedPageName ? (
                      <>
                        <span className="text-[#CBD5E1] mx-1.5">·</span>
                        <span className="text-[#64748B]">Linked to {instagram.linkedPageName}</span>
                      </>
                    ) : null}
                  </div>
                ) : isFbConnected ? (
                  <div className="text-xs text-[#64748B] mt-0.5">
                    Not linked yet — link your Instagram Professional account to this Facebook Page, then click Reconnect
                  </div>
                ) : (
                  <div className="text-xs text-[#64748B] mt-0.5">
                    Connects automatically with your Facebook Page
                  </div>
                )}
              </div>
            </div>
            {instagram?.connected ? (
              <span className="text-xs font-medium text-[#15803D] whitespace-nowrap shrink-0">
                Connected
              </span>
            ) : null}
          </div>

          {/* WhatsApp Business */}
          <div className="px-5 py-3.5">
            <div
              className={`flex flex-wrap items-center justify-between gap-3 ${
                availablePhones.length > 1 ? 'cursor-pointer select-none' : ''
              }`}
              onClick={() => {
                if (availablePhones.length > 1) {
                  setWaPhonesExpanded((prev) => !prev);
                }
              }}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                    whatsapp?.connected
                      ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#16A34A]'
                      : 'bg-[#F8FAFC] border-[#E2E8F0] text-[#64748B]'
                  }`}
                >
                  <MessageCircle className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#0F172A]">WhatsApp Business</div>
                  {whatsapp?.connected ? (
                    <div className="text-xs text-[#475569] mt-0.5 truncate">
                      {whatsapp.verifiedName ? (
                        <>
                          <span>{whatsapp.verifiedName}</span>
                          <span className="text-[#CBD5E1] mx-1.5">·</span>
                        </>
                      ) : null}
                      <span className="font-mono text-[11px] tabular-nums text-[#64748B]">
                        {whatsapp.displayPhone || whatsapp.phoneNumberId}
                      </span>
                    </div>
                  ) : availablePhones.length > 0 ? (
                    <div className="text-xs text-[#64748B] mt-0.5">
                      Select which WhatsApp number is in use for this shop
                    </div>
                  ) : (
                    <div className="text-xs text-[#64748B] mt-0.5">Not connected</div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {whatsapp?.connected ? (
                  <span className="text-xs font-medium text-[#15803D] whitespace-nowrap">
                    Connected
                  </span>
                ) : null}
                {availablePhones.length > 1 ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWaPhonesExpanded((prev) => !prev);
                    }}
                    aria-expanded={waPhonesExpanded}
                    aria-label={waPhonesExpanded ? 'Collapse WhatsApp numbers list' : 'Expand WhatsApp numbers list'}
                    title={waPhonesExpanded ? 'Collapse WhatsApp numbers list' : 'Expand WhatsApp numbers list'}
                    className="w-8 h-8 inline-flex items-center justify-center rounded-md text-[#475569] hover:text-[#0F172A] hover:bg-[#F1F5F9] border border-[#E2E8F0] bg-white transition-colors shrink-0"
                  >
                    <ChevronDown
                      className={`w-4 h-4 text-[#64748B] transition-transform duration-200 ${
                        waPhonesExpanded ? 'rotate-180' : ''
                      }`}
                    />
                  </button>
                ) : null}
              </div>
            </div>

            {availablePhones.length > 1 && waPhonesExpanded ? (
              <div className="mt-3 sm:pl-12">
                <div
                  role="radiogroup"
                  aria-label="Select WhatsApp number in use"
                  className="border border-[#E2E8F0] rounded-lg divide-y divide-[#F1F5F9] overflow-hidden bg-white"
                >
                  {availablePhones.map((ph) => {
                    const isInUse = whatsapp?.phoneNumberId === ph.phoneNumberId;
                    return (
                      <button
                        key={ph.phoneNumberId}
                        type="button"
                        role="radio"
                        aria-checked={isInUse}
                        disabled={bindingPhone}
                        onClick={() => {
                          if (!isInUse) onSelectPhone(ph.phoneNumberId);
                        }}
                        className={`group w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors ${
                          isInUse ? 'bg-[#F0FDF4]/70' : 'hover:bg-[#F8FAFC]'
                        } disabled:opacity-60`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <span
                            className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 transition-colors ${
                              isInUse
                                ? 'border-[#16A34A] bg-[#16A34A] text-white'
                                : 'border-[#CBD5E1] bg-white group-hover:border-[#94A3B8]'
                            }`}
                          >
                            {isInUse ? <Check className="w-2.5 h-2.5 stroke-[3]" /> : null}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-[#0F172A] truncate">
                              {ph.verifiedName || 'WhatsApp Business'}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-[#64748B] mt-0.5">
                              {ph.displayPhone || ph.phoneNumberId}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`text-xs font-medium whitespace-nowrap shrink-0 ${
                            isInUse
                              ? 'text-[#15803D]'
                              : 'text-[#64748B] group-hover:text-[#15803D]'
                          }`}
                        >
                          {isInUse ? 'In use' : bindingPhone ? 'Switching...' : 'Use'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        </div>

        {/* Inline error notice only when needed */}
        {errorNotice ? (
          <div className="px-5 py-2.5 border-t border-[#FECACA] bg-[#FEF2F2] text-xs text-[#B91C1C]">
            {errorNotice}
          </div>
        ) : null}

        {!configured && !errorNotice ? (
          <div className="px-5 py-2.5 border-t border-[#E2E8F0] bg-[#F8FAFC] text-xs text-[#475569]">
            Meta Apps sign-in is not configured on this workspace yet. Please contact your platform administrator.
          </div>
        ) : null}

        {/* Clean footer: Connect (when disconnected) OR Reconnect + Disconnect all */}
        <div className="px-5 py-3.5 border-t border-[#E2E8F0] bg-[#F8FAFC] flex flex-wrap items-center justify-between gap-3">
          {confirmDisconnect ? (
            <div className="w-full flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-[#0F172A]">
                Disconnect Facebook, Instagram, and WhatsApp together?
              </span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmDisconnect(false)}
                  className="h-9 px-3 rounded-lg border border-[#E2E8F0] bg-white hover:bg-[#F1F5F9] text-xs font-medium text-[#334155] whitespace-nowrap"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={disconnecting}
                  onClick={() => {
                    setConfirmDisconnect(false);
                    onDisconnectAll();
                  }}
                  className="h-9 px-3.5 rounded-lg bg-[#DC2626] hover:bg-[#B91C1C] text-xs font-medium text-white inline-flex items-center gap-1.5 whitespace-nowrap disabled:opacity-50"
                >
                  {disconnecting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Unlink className="w-3.5 h-3.5" />
                  )}
                  <span>Disconnect all</span>
                </button>
              </div>
            </div>
          ) : connecting ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                className="h-10 px-4 rounded-lg bg-[#2563EB] text-white text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap opacity-90"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Waiting for Meta...</span>
              </button>
              <button
                type="button"
                onClick={onCancelConnect}
                className="h-10 px-3 rounded-lg text-xs font-medium text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]/50 whitespace-nowrap"
              >
                Cancel
              </button>
            </div>
          ) : anyConnected ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onConnectMeta({ manage: true })}
                className="h-10 px-4 rounded-lg border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-xs font-semibold whitespace-nowrap transition-colors"
              >
                Reconnect
              </button>
              <button
                type="button"
                disabled={disconnecting}
                onClick={() => setConfirmDisconnect(true)}
                className="h-10 px-4 rounded-lg border border-[#FECACA] bg-white hover:bg-[#FEF2F2] text-[#B91C1C] text-xs font-semibold whitespace-nowrap transition-colors disabled:opacity-50"
              >
                Disconnect
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => onConnectMeta({ manage: false })}
              className="h-10 px-4 rounded-lg bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold whitespace-nowrap transition-colors"
            >
              Connect
            </button>
          )}
        </div>
      </section>
    </div>
  );
};
