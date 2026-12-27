import React, { useEffect, useMemo, useState } from 'react';
import { UserPlus, Trash2, Mail, Copy, Check, RefreshCw, MessageCircle } from 'lucide-react';
import { auth } from '../firebase';
import {
  inviteSalesperson,
  removeTeamMember,
  updateStoreSettings,
} from '../services/storeService';
import {
  AssignmentMode,
  Conversation,
  Order,
  SalespersonOption,
  StoreProfile,
  TeamInvite,
} from '../types/socialdesk';

import { getEffectivePlanState } from '../config/plans';
import { countOccupiedTeamSeats } from '../utils/planLimits';

interface TeamViewProps {
  store: StoreProfile;
  ownerUid: string;
  invites: TeamInvite[];
  isDemo?: boolean;
  onInvitesChanged?: () => void;
  onOpenBillingTab?: () => void;
  teamRoster: SalespersonOption[];
  conversations?: Conversation[];
  orders?: Order[];
  onShowToast: (msg: string) => void;
}

interface InviteNotice {
  email: string;
  emailSent: boolean;
  inviteUrl: string;
  message: string;
}

function buildMailtoHref(params: {
  recipientEmail: string;
  recipientName: string;
  storeName: string;
  inviteUrl: string;
}): string {
  const subject = `You're invited to join ${params.storeName} on SocialDesk AI`;
  const body = [
    `Hi ${params.recipientName || 'there'},`,
    '',
    `I've invited you to join ${params.storeName} as a salesperson on SocialDesk AI.`,
    '',
    `How to join:`,
    `1. Open ${params.inviteUrl}`,
    `2. Click "Sign in with Google" using this email: ${params.recipientEmail}`,
    `3. You will automatically access our shared Inbox and Orders.`,
  ].join('\n');
  return `mailto:${encodeURIComponent(params.recipientEmail)}?subject=${encodeURIComponent(
    subject
  )}&body=${encodeURIComponent(body)}`;
}

function buildWhatsAppInviteHref(params: {
  recipientEmail: string;
  recipientName: string;
  storeName: string;
  inviteUrl: string;
}): string {
  const text = `Hi ${params.recipientName || 'there'}, I've invited you to join ${params.storeName} on SocialDesk AI.\n\nOpen ${params.inviteUrl} and click "Sign in with Google" using ${params.recipientEmail} to access our shared Inbox and Orders.`;
  return `https://wa.me/?text=${encodeURIComponent(text)}`;
}

export const TeamView: React.FC<TeamViewProps> = ({
  store,
  ownerUid,
  invites,
  isDemo = false,
  onInvitesChanged,
  onOpenBillingTab,
  teamRoster,
  conversations = [],
  orders = [],
  onShowToast,
}) => {
  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [inviting, setInviting] = useState(false);
  const [resendingEmail, setResendingEmail] = useState<string | null>(null);
  const [copiedEmail, setCopiedEmail] = useState<string | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteNotice, setInviteNotice] = useState<InviteNotice | null>(null);
  const [savingMode, setSavingMode] = useState(false);
  const [emailDeliveryMode, setEmailDeliveryMode] = useState<
    'unconfigured' | 'brevo_api' | 'brevo_smtp' | 'needs_smtp_user' | null
  >(null);

  useEffect(() => {
    let cancelled = false;
    const loadEmailStatus = async () => {
      const currentUser = auth.currentUser;
      if (!currentUser) return;
      try {
        const token = await currentUser.getIdToken();
        const res = await fetch(
          `/api/channels/webhook-status?storeId=${encodeURIComponent(store.id)}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as {
          emailDeliveryMode?: 'unconfigured' | 'brevo_api' | 'brevo_smtp' | 'needs_smtp_user';
        };
        if (!cancelled && data.emailDeliveryMode) {
          setEmailDeliveryMode(data.emailDeliveryMode);
        }
      } catch {
        // ignore transient status fetch errors
      }
    };
    void loadEmailStatus();
    return () => {
      cancelled = true;
    };
  }, [store.id]);

  const activityByUid = useMemo(() => {
    const map = new Map<string, { activeChats: number; closedOrders: number }>();
    const bump = (uid: string | undefined, key: 'activeChats' | 'closedOrders') => {
      const clean = (uid || '').trim();
      if (!clean) return;
      const cur = map.get(clean) ?? { activeChats: 0, closedOrders: 0 };
      cur[key] += 1;
      map.set(clean, cur);
    };
    for (const c of conversations) {
      if (c.status !== 'resolved' && c.assignedToUid) {
        bump(c.assignedToUid, 'activeChats');
      }
    }
    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      const isClosed =
        o.status === 'confirmed' ||
        o.status === 'paid' ||
        o.status === 'shipped' ||
        o.paymentStatus === 'paid';
      if (!isClosed) continue;
      bump(o.confirmedByUid || o.assignedToUid || o.createdByUid, 'closedOrders');
    }
    return map;
  }, [conversations, orders]);

  const assignmentMode: AssignmentMode = store.assignmentMode ?? 'manual';
  const fallbackAppUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const dispatchInviteEmail = async (params: {
    targetEmail: string;
    targetName: string;
  }): Promise<{ emailSent: boolean; inviteUrl: string; reason?: string }> => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      return {
        emailSent: false,
        inviteUrl: fallbackAppUrl,
        reason: 'Please sign in again to send invite emails.',
      };
    }

    try {
      const token = await currentUser.getIdToken();
      const res = await fetch('/api/team/send-invite-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId: store.id,
          storeName: store.storeName,
          email: params.targetEmail,
          displayName: params.targetName,
        }),
      });
      const data = (await res.json()) as {
        emailSent?: boolean;
        inviteUrl?: string;
        reason?: string;
      };
      return {
        emailSent: Boolean(res.ok && data.emailSent),
        inviteUrl: data.inviteUrl || fallbackAppUrl,
        reason: data.reason,
      };
    } catch {
      return {
        emailSent: false,
        inviteUrl: fallbackAppUrl,
        reason: 'Could not reach email endpoint; use Email App or Copy Link instead.',
      };
    }
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isDemo) {
      onShowToast('Demo Team view — sign in with Google to invite live salespeople.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const cleanName = displayName.trim();
    if (!cleanEmail || inviting) return;

    const effective = getEffectivePlanState(store);
    const occupiedSeats = countOccupiedTeamSeats(teamRoster, invites);
    if (occupiedSeats >= effective.entitlements.maxTeamSeats) {
      setInviteError(
        `Team seat limit reached for ${effective.effectivePlan.name} (${occupiedSeats}/${effective.entitlements.maxTeamSeats} seats including pending invites). Upgrade in Billing & Plan to add more sales reps.`
      );
      if (onOpenBillingTab) {
        onShowToast('Seat limit reached — opening Billing & Plan to upgrade.');
        onOpenBillingTab();
      }
      return;
    }

    setInviting(true);
    setInviteError(null);
    setInviteNotice(null);
    try {
      await inviteSalesperson({
        storeId: store.id,
        storeName: store.storeName,
        ownerUid,
        email: cleanEmail,
        displayName: cleanName,
      });
      onInvitesChanged?.();

      const emailResult = await dispatchInviteEmail({
        targetEmail: cleanEmail,
        targetName: cleanName || cleanEmail.split('@')[0],
      });

      setDisplayName('');
      setEmail('');

      if (emailResult.emailSent) {
        setInviteNotice({
          email: cleanEmail,
          emailSent: true,
          inviteUrl: emailResult.inviteUrl,
          message: `Invitation email sent to ${cleanEmail}. They can sign in with Google to join immediately.`,
        });
        onShowToast(`Invitation email sent to ${cleanEmail}.`);
      } else {
        setInviteNotice({
          email: cleanEmail,
          emailSent: false,
          inviteUrl: emailResult.inviteUrl,
          message:
            emailResult.reason ||
            `Invite saved for ${cleanEmail}. Share the invite link or open your email app below.`,
        });
        onShowToast(`Invite saved for ${cleanEmail}. Share the invite link or send via email app.`);
      }
    } catch (err: unknown) {
      setInviteError(err instanceof Error ? err.message : 'Could not send invite.');
    } finally {
      setInviting(false);
    }
  };

  const handleResendInviteEmail = async (inv: TeamInvite) => {
    if (resendingEmail) return;
    setResendingEmail(inv.id);
    try {
      const emailResult = await dispatchInviteEmail({
        targetEmail: inv.email,
        targetName: inv.displayName,
      });
      if (emailResult.emailSent) {
        setInviteNotice({
          email: inv.email,
          emailSent: true,
          inviteUrl: emailResult.inviteUrl,
          message: `Invitation email resent to ${inv.email}.`,
        });
        onShowToast(`Invitation email resent to ${inv.email}.`);
      } else {
        const reasonMsg =
          emailResult.reason ||
          'Automatic email failed. Use Email App or Copy Link below.';
        setInviteNotice({
          email: inv.email,
          emailSent: false,
          inviteUrl: emailResult.inviteUrl,
          message: reasonMsg,
        });
        onShowToast(reasonMsg);
      }
    } finally {
      setResendingEmail(null);
    }
  };

  const handleCopyInvite = (targetEmail: string, inviteUrl: string) => {
    const shareText = `You're invited to join ${store.storeName} on SocialDesk AI. Open ${inviteUrl} and sign in with Google using ${targetEmail}.`;
    void navigator.clipboard.writeText(shareText);
    setCopiedEmail(targetEmail);
    onShowToast(`Copied invite link & instructions for ${targetEmail}.`);
    window.setTimeout(() => setCopiedEmail((prev) => (prev === targetEmail ? null : prev)), 2000);
  };

  const handleRemove = async (invite: TeamInvite) => {
    if (isDemo) {
      onShowToast('Demo Team view — sign in with Google to manage live team members.');
      return;
    }
    await removeTeamMember(store.id, invite.id, invite.memberUid);
    onInvitesChanged?.();
    onShowToast(`${invite.displayName} removed from shop team.`);
  };

  const handleModeChange = async (nextMode: AssignmentMode) => {
    if (savingMode || nextMode === assignmentMode) return;
    if (isDemo) {
      onShowToast('Routing mode previewed in Demo mode — sign in to save live team routing.');
      return;
    }
    setSavingMode(true);
    try {
      await updateStoreSettings(store.id, {
        assignmentMode: nextMode,
      });
      onShowToast(
        nextMode === 'round_robin'
          ? 'Auto-assign round-robin enabled for incoming messages.'
          : 'Manual & self-claim inbox routing enabled.'
      );
    } finally {
      setSavingMode(false);
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
      {/* Left: Sales Team Roster & Invite Form */}
      <section className="lg:col-span-7 bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="p-4 sm:p-5 border-b border-[#E2E8F0]">
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Shop Sales Team
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Invite salespeople by Google email. Invited staff can reply to shared Inbox chats, manage customers, and process orders while Catalog and Store Settings stay protected.
          </p>
        </div>

        <form onSubmit={handleInvite} className="p-4 sm:p-5 border-b border-[#E2E8F0] bg-[#F8FAFC] space-y-3 text-xs">
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
            <div className="sm:col-span-4">
              <label className="block font-medium text-[#475569] mb-1">
                Salesperson Name
              </label>
              <input
                type="text"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Alex Rivera"
                className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
              />
            </div>
            <div className="sm:col-span-5">
              <label className="block font-medium text-[#475569] mb-1">
                Google Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alex.sales@gmail.com"
                className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
              />
            </div>
            <div className="sm:col-span-3 flex items-end">
              <button
                type="submit"
                disabled={inviting}
                className="w-full inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8] disabled:opacity-50 whitespace-nowrap"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>{inviting ? 'Inviting...' : 'Invite Rep'}</span>
              </button>
            </div>
          </div>

          {inviteError && (
            <div role="alert" className="text-[#B91C1C] font-medium">
              {inviteError}
            </div>
          )}

          {emailDeliveryMode === 'needs_smtp_user' && (
            <div className="p-2.5 rounded-lg bg-[#FFFBEB] border border-[#FDE68A] text-[11px] text-[#92400E]">
              Automatic email delivery is optional — share the WhatsApp invite or copy the link directly below.
            </div>
          )}

          {inviteNotice && (
            <div
              className={`p-3 rounded-lg border space-y-2 ${
                inviteNotice.emailSent
                  ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                  : 'bg-[#FFFBEB] border-[#FDE68A] text-[#92400E]'
              }`}
            >
              <div className="font-medium">{inviteNotice.message}</div>
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={buildWhatsAppInviteHref({
                    recipientEmail: inviteNotice.email,
                    recipientName: inviteNotice.email.split('@')[0],
                    storeName: store.storeName,
                    inviteUrl: inviteNotice.inviteUrl,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[32px] px-3 py-1 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] text-[11px] font-semibold text-[#15803D] hover:bg-[#DCFCE7] whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Share on WhatsApp</span>
                </a>
                <a
                  href={buildMailtoHref({
                    recipientEmail: inviteNotice.email,
                    recipientName: inviteNotice.email.split('@')[0],
                    storeName: store.storeName,
                    inviteUrl: inviteNotice.inviteUrl,
                  })}
                  className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[32px] px-3 py-1 rounded-md border border-[#E2E8F0] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                >
                  <Mail className="w-3 h-3" />
                  <span>Open Email App</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleCopyInvite(inviteNotice.email, inviteNotice.inviteUrl)}
                  className="inline-flex items-center gap-1.5 min-h-[44px] sm:min-h-[32px] px-3 py-1 rounded-md border border-[#E2E8F0] bg-white text-[11px] font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap"
                >
                  {copiedEmail === inviteNotice.email ? (
                    <Check className="w-3 h-3 text-[#16A34A]" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>
                    {copiedEmail === inviteNotice.email ? 'Copied' : 'Copy Invite Link'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </form>

        {/* Mobile Team Cards */}
        <div className="md:hidden divide-y divide-[#E2E8F0]">
          {teamRoster
            .filter((member) => member.role === 'owner')
            .map((owner) => {
              const stats = activityByUid.get(owner.uid) ?? { activeChats: 0, closedOrders: 0 };
              return (
                <div key={owner.uid} className="p-4 flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-sm text-[#0F172A] truncate">
                      {owner.displayName}
                    </div>
                    <div className="text-[11px] font-mono text-[#64748B] truncate">
                      {owner.email}
                    </div>
                    <div className="text-[11px] text-[#475569] mt-1 font-mono tabular-nums">
                      Owner · {stats.activeChats} active chats · {stats.closedOrders} orders closed
                    </div>
                  </div>
                  <span className="text-[11px] font-semibold text-[#16A34A] shrink-0">
                    Active
                  </span>
                </div>
              );
            })}

          {invites.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">
              No salespeople invited yet. Add a teammate&apos;s Google email above to share this shop&apos;s Inbox and Orders.
            </div>
          ) : (
            invites.map((inv) => {
              const shareUrl = inviteNotice?.inviteUrl || fallbackAppUrl;
              const matchedRoster =
                (inv.memberUid ? teamRoster.find((m) => m.uid === inv.memberUid) : undefined) ??
                teamRoster.find((m) => m.email.toLowerCase() === inv.email.toLowerCase());
              const stats = matchedRoster
                ? activityByUid.get(matchedRoster.uid) ?? { activeChats: 0, closedOrders: 0 }
                : null;
              return (
                <div key={inv.id} className="p-4 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-sm text-[#0F172A] truncate">
                        {inv.displayName}
                      </div>
                      <div className="text-[11px] font-mono text-[#64748B] truncate">
                        {inv.email}
                      </div>
                      <div className="text-[11px] text-[#475569] mt-0.5 font-mono tabular-nums">
                        Salesperson
                        {stats
                          ? ` · ${stats.activeChats} active chats · ${stats.closedOrders} orders closed`
                          : ' · Chats & Orders'}
                      </div>
                    </div>
                    {inv.status === 'active' ? (
                      <span className="text-[11px] font-semibold text-[#16A34A] shrink-0">
                        Joined
                      </span>
                    ) : (
                      <span className="text-[11px] font-semibold text-[#D97706] shrink-0">
                        Pending
                      </span>
                    )}
                  </div>

                  {inv.status === 'pending' && (
                    <div className="text-[11px] text-[#64748B]">
                      Updates to Joined automatically after they sign in with Google.
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    {inv.status === 'pending' && (
                      <>
                        <a
                          href={buildWhatsAppInviteHref({
                            recipientEmail: inv.email,
                            recipientName: inv.displayName,
                            storeName: store.storeName,
                            inviteUrl: shareUrl,
                          })}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[44px] px-3.5 rounded-lg border border-[#BBF7D0] bg-[#F0FDF4] text-xs font-semibold text-[#15803D] inline-flex items-center gap-1.5 whitespace-nowrap"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>WhatsApp</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleResendInviteEmail(inv)}
                          disabled={resendingEmail === inv.id}
                          className="min-h-[44px] px-3.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-medium text-[#0F172A] inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              resendingEmail === inv.id ? 'animate-spin' : ''
                            }`}
                          />
                          <span>Resend</span>
                        </button>
                        <a
                          href={buildMailtoHref({
                            recipientEmail: inv.email,
                            recipientName: inv.displayName,
                            storeName: store.storeName,
                            inviteUrl: shareUrl,
                          })}
                          aria-label={`Email invite to ${inv.displayName}`}
                          className="min-h-[44px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] inline-flex items-center gap-1.5"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>Mail</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => handleCopyInvite(inv.email, shareUrl)}
                          className="min-h-[44px] px-3.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#0F172A] inline-flex items-center gap-1.5"
                        >
                          {copiedEmail === inv.email ? (
                            <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>{copiedEmail === inv.email ? 'Copied' : 'Copy'}</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemove(inv)}
                      className="min-h-[44px] px-3.5 rounded-lg border border-[#FECACA] bg-white text-xs font-medium text-[#DC2626] inline-flex items-center gap-1.5 ml-auto"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove</span>
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Desktop Team Table */}
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                <th className="py-2.5 px-4">Team Member</th>
                <th className="py-2.5 px-4">Role &amp; Activity</th>
                <th className="py-2.5 px-4">Access Status</th>
                <th className="py-2.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1F5F9] text-xs">
              {teamRoster
                .filter((member) => member.role === 'owner')
                .map((owner) => {
                  const stats = activityByUid.get(owner.uid) ?? { activeChats: 0, closedOrders: 0 };
                  return (
                    <tr key={owner.uid}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0F172A]">{owner.displayName}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">{owner.email}</div>
                      </td>
                      <td className="py-3 px-4 text-[#0F172A] whitespace-nowrap">
                        <div className="font-medium">Owner (Admin)</div>
                        <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                          {stats.activeChats} active chats · {stats.closedOrders} orders closed
                        </div>
                      </td>
                      <td className="py-3 px-4 text-[#16A34A] font-semibold whitespace-nowrap">
                        Active
                      </td>
                      <td className="py-3 px-4 text-right text-[#64748B] whitespace-nowrap">
                        Primary owner
                      </td>
                    </tr>
                  );
                })}

              {invites.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 px-4 text-center text-xs text-[#64748B]">
                    No salespeople invited yet. Add a teammate&apos;s Google email above to share this shop&apos;s Inbox and Orders.
                  </td>
                </tr>
              ) : (
                invites.map((inv) => {
                  const shareUrl = inviteNotice?.inviteUrl || fallbackAppUrl;
                  const matchedRoster =
                    (inv.memberUid ? teamRoster.find((m) => m.uid === inv.memberUid) : undefined) ??
                    teamRoster.find((m) => m.email.toLowerCase() === inv.email.toLowerCase());
                  const stats = matchedRoster
                    ? activityByUid.get(matchedRoster.uid) ?? { activeChats: 0, closedOrders: 0 }
                    : null;
                  return (
                    <tr key={inv.id} className="hover:bg-[#F8FAFC]">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-[#0F172A]">{inv.displayName}</div>
                        <div className="text-[11px] font-mono text-[#64748B]">{inv.email}</div>
                      </td>
                      <td className="py-3 px-4 text-[#334155] whitespace-nowrap">
                        <div>Salesperson · Chats &amp; Orders</div>
                        {stats && (
                          <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                            {stats.activeChats} active chats · {stats.closedOrders} orders closed
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {inv.status === 'active' ? (
                          <span className="font-semibold text-[#16A34A]">Joined</span>
                        ) : (
                          <div>
                            <span className="font-semibold text-[#D97706]">Pending sign-in</span>
                            <div className="text-[10px] text-[#64748B]">
                              Updates to Joined after they sign in with Google
                            </div>
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {inv.status === 'pending' && (
                            <>
                              <a
                                href={buildWhatsAppInviteHref({
                                  recipientEmail: inv.email,
                                  recipientName: inv.displayName,
                                  storeName: store.storeName,
                                  inviteUrl: shareUrl,
                                })}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Share invite on WhatsApp"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#BBF7D0] bg-[#F0FDF4] text-[#15803D] hover:bg-[#DCFCE7] text-[11px] font-semibold"
                              >
                                <MessageCircle className="w-3 h-3" />
                                <span>WhatsApp</span>
                              </a>
                              <button
                                type="button"
                                onClick={() => void handleResendInviteEmail(inv)}
                                disabled={resendingEmail === inv.id}
                                title="Send or resend email invite"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#2563EB] text-[11px] font-medium disabled:opacity-50"
                              >
                                <RefreshCw
                                  className={`w-3 h-3 ${
                                    resendingEmail === inv.id ? 'animate-spin' : ''
                                  }`}
                                />
                                <span>Resend</span>
                              </button>
                              <a
                                href={buildMailtoHref({
                                  recipientEmail: inv.email,
                                  recipientName: inv.displayName,
                                  storeName: store.storeName,
                                  inviteUrl: shareUrl,
                                })}
                                title="Open email draft"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] text-[11px] font-medium"
                              >
                                <Mail className="w-3 h-3" />
                              </a>
                              <button
                                type="button"
                                onClick={() => handleCopyInvite(inv.email, shareUrl)}
                                title="Copy invite instructions"
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#0F172A] text-[11px] font-medium"
                              >
                                {copiedEmail === inv.email ? (
                                  <Check className="w-3 h-3 text-[#16A34A]" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleRemove(inv)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-white text-[#475569] hover:text-[#DC2626] text-[11px] font-medium"
                          >
                            <Trash2 className="w-3 h-3" />
                            <span>Remove</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Right: Message Assignment Rules */}
      <aside className="lg:col-span-5 bg-white border border-[#E2E8F0] rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-base font-semibold text-[#0F172A]">
            Incoming Message Assignment
          </h2>
          <p className="text-xs text-[#64748B] mt-0.5">
            Choose how new customer DMs are assigned across your sales team.
          </p>
        </div>

        <div className="space-y-2.5 text-xs">
          <button
            type="button"
            disabled={savingMode}
            onClick={() => void handleModeChange('manual')}
            aria-pressed={assignmentMode === 'manual'}
            className={`w-full text-left p-4 rounded-xl border transition-colors ${
              assignmentMode === 'manual'
                ? 'bg-[#EFF6FF] border-[#2563EB] ring-1 ring-[#2563EB]/20'
                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[#0F172A]">
                Shared Queue · Self-Claim &amp; Manual Reassign
              </div>
              {assignmentMode === 'manual' && (
                <span className="text-[11px] font-semibold text-[#2563EB] shrink-0">Active</span>
              )}
            </div>
            <p className="text-[#475569] mt-1 leading-relaxed">
              New DMs arrive as Unassigned in the shared Inbox. Any salesperson can click Claim, start replying to auto-claim, or you can assign threads to a rep from the thread header.
            </p>
          </button>

          <button
            type="button"
            disabled={savingMode}
            onClick={() => void handleModeChange('round_robin')}
            aria-pressed={assignmentMode === 'round_robin'}
            className={`w-full text-left p-4 rounded-xl border transition-colors ${
              assignmentMode === 'round_robin'
                ? 'bg-[#EFF6FF] border-[#2563EB] ring-1 ring-[#2563EB]/20'
                : 'bg-[#F8FAFC] border-[#E2E8F0] hover:bg-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="font-semibold text-[#0F172A]">
                Auto-Assign Round-Robin
              </div>
              {assignmentMode === 'round_robin' && (
                <span className="text-[11px] font-semibold text-[#2563EB] shrink-0">Active</span>
              )}
            </div>
            <p className="text-[#475569] mt-1 leading-relaxed">
              Automatically rotates new unassigned customer DMs across active joined team members (plus you), while still allowing manual reassignment anytime.
            </p>
          </button>
        </div>

        <div className="p-3.5 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0] text-xs space-y-1.5 text-[#475569]">
          <div className="font-semibold text-[#0F172A]">Salesperson Permissions</div>
          <div>· View shared Inbox, filter Unassigned / Mine, and claim chats</div>
          <div>· Draft AI replies, send Messenger replies, and update CRM notes</div>
          <div>· Create and advance customer orders</div>
          <div>· Catalog prices/stock, Store rules, Team, and Webhooks stay owner-only</div>
        </div>
      </aside>
    </div>
  );
};
