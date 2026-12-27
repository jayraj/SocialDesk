import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Edit3,
  GitMerge,
  MessageCircle,
  Phone,
  Search,
} from 'lucide-react';
import { mergeDuplicateCustomers, updateCustomerProfile } from '../services/storeService';
import { Customer, Order, SocialChannel, StoreProfile } from '../types/socialdesk';
import { findDuplicateCustomerGroups, DuplicateCustomerGroup } from '../utils/customerIdentity';
import { parseDashboardDate } from '../utils/dashboardMetrics';
import { channelLabel, formatMoney, formatTimestamp } from '../utils/formatters';
import { isHighSeverityCancelReason } from '../utils/codRisk';
import { ResponsiveSheet } from './ui/ResponsiveSheet';

interface CustomersViewProps {
  storeId: string;
  isOwner?: boolean;
  isDemo?: boolean;
  onDemoUpdateCustomer?: (
    customerId: string,
    patch: { name: string; phone: string; address: string; notes: string }
  ) => void;
  store: StoreProfile;
  customers: Customer[];
  orders?: Order[];
  onOpenCustomerChat?: (customerId: string) => void;
  onShowToast: (msg: string) => void;
}

export const CustomersView: React.FC<CustomersViewProps> = ({
  storeId,
  isOwner = true,
  isDemo = false,
  onDemoUpdateCustomer,
  store,
  customers,
  orders = [],
  onOpenCustomerChat,
  onShowToast,
}) => {
  const [channelFilter, setChannelFilter] = useState<'all' | SocialChannel>('all');
  const [trustFilter, setTrustFilter] = useState<'all' | 'repeat' | 'risk' | 'no_orders'>('all');
  const [sortMode, setSortMode] = useState<'recent' | 'spend' | 'orders'>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [editingCustomer, setEditingCustomer] = useState<Customer | null>(null);
  const [mergeSheetOpen, setMergeSheetOpen] = useState(false);
  const [mergingGroupId, setMergingGroupId] = useState<string | null>(null);

  const [name, setName] = useState('');
  const [handle, setHandle] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);

  const trustByCustomerId = useMemo(() => {
    const map = new Map<
      string,
      {
        delivered: number;
        cancelled: number;
        rto: number;
        active: number;
        codCount: number;
        lastOrder?: Order;
        lastOrderTimeMs: number;
      }
    >();
    for (const o of orders) {
      const existing = map.get(o.customerId) ?? {
        delivered: 0,
        cancelled: 0,
        rto: 0,
        active: 0,
        codCount: 0,
        lastOrder: undefined,
        lastOrderTimeMs: 0,
      };
      if (o.status === 'shipped') existing.delivered += 1;
      else if (o.status === 'cancelled') {
        existing.cancelled += 1;
        if (isHighSeverityCancelReason(o.cancelReason)) {
          existing.rto += 1;
        }
      } else existing.active += 1;
      if (o.paymentMethod === 'cod') existing.codCount += 1;
      const orderMs = parseDashboardDate(o.createdAt)?.getTime() ?? 0;
      if (!existing.lastOrder || orderMs >= existing.lastOrderTimeMs) {
        existing.lastOrder = o;
        existing.lastOrderTimeMs = orderMs;
      }
      map.set(o.customerId, existing);
    }
    return map;
  }, [orders]);

  const filteredCustomers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = customers.filter((c) => {
      if (channelFilter !== 'all' && c.channel !== channelFilter) return false;
      if (trustFilter !== 'all') {
        const trust = trustByCustomerId.get(c.id);
        const totalTracked = trust
          ? trust.delivered + trust.cancelled + trust.active
          : c.orderCount;
        const isRepeat = Boolean(trust && trust.delivered >= 2 && trust.cancelled === 0);
        const isRisk = Boolean(
          trust &&
            (trust.rto >= 1 ||
              trust.cancelled >= 2 ||
              (trust.cancelled > 0 && trust.cancelled > trust.delivered))
        );
        if (trustFilter === 'repeat' && !isRepeat) return false;
        if (trustFilter === 'risk' && !isRisk) return false;
        if (trustFilter === 'no_orders' && totalTracked > 0) return false;
      }
      if (
        q &&
        !c.name.toLowerCase().includes(q) &&
        !c.handle.toLowerCase().includes(q) &&
        !c.phone.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });

    const getRecentMs = (c: Customer) =>
      Math.max(
        trustByCustomerId.get(c.id)?.lastOrderTimeMs ?? 0,
        parseDashboardDate(c.updatedAt)?.getTime() ?? 0,
        parseDashboardDate(c.createdAt)?.getTime() ?? 0
      );

    return [...list].sort((a, b) => {
      if (sortMode === 'spend') {
        return (Number(b.totalSpend) || 0) - (Number(a.totalSpend) || 0);
      }
      if (sortMode === 'orders') {
        return (Number(b.orderCount) || 0) - (Number(a.orderCount) || 0);
      }
      return getRecentMs(b) - getRecentMs(a);
    });
  }, [customers, channelFilter, trustFilter, trustByCustomerId, searchQuery, sortMode]);

  const duplicateGroups = useMemo(() => findDuplicateCustomerGroups(customers), [customers]);
  const totalExtraDuplicates = useMemo(
    () => duplicateGroups.reduce((acc, g) => acc + g.duplicates.length, 0),
    [duplicateGroups]
  );

  const openEdit = (customer: Customer) => {
    setEditingCustomer(customer);
    setName(customer.name);
    setHandle(customer.handle);
    setPhone(customer.phone);
    setAddress(customer.address);
    setNotes(customer.notes);
  };

  const handleMergeGroups = async (groupsToMerge: DuplicateCustomerGroup[], key: string) => {
    if (!isOwner || mergingGroupId || groupsToMerge.length === 0) return;
    if (isDemo) {
      setMergeSheetOpen(false);
      onShowToast('Demo Customers view — sign in with Google to merge live customer records.');
      return;
    }
    setMergingGroupId(key);
    try {
      const res = await mergeDuplicateCustomers(
        storeId,
        groupsToMerge.map((g) => ({
          primaryId: g.primary.id,
          duplicateIds: g.duplicates.map((d) => d.id),
        }))
      );
      if (key === 'all' || duplicateGroups.length <= groupsToMerge.length) {
        setMergeSheetOpen(false);
      }
      onShowToast(
        `Merged ${res.removedCustomers} duplicate profile${res.removedCustomers === 1 ? '' : 's'} and linked ${res.reassignedOrders} order${res.reassignedOrders === 1 ? '' : 's'} & ${res.reassignedConversations} chat${res.reassignedConversations === 1 ? '' : 's'}.`
      );
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Unable to merge duplicate customer profiles.'
      );
    } finally {
      setMergingGroupId(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCustomer || saving) return;
    if (isDemo && onDemoUpdateCustomer) {
      onDemoUpdateCustomer(editingCustomer.id, { name, phone, address, notes });
      setEditingCustomer(null);
      onShowToast('Customer profile updated in Demo session.');
      return;
    }
    setSaving(true);
    try {
      await updateCustomerProfile(storeId, editingCustomer.id, {
        name,
        handle,
        phone,
        address,
        notes,
      });
      setEditingCustomer(null);
      onShowToast('Customer profile updated.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {duplicateGroups.length > 0 && (
        <div className="bg-[#FFFBEB] border border-[#FDE68A] rounded-xl p-3.5 sm:px-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-[#D97706] shrink-0 mt-0.5" />
            <div className="text-xs">
              <div className="font-semibold text-[#92400E]">
                {totalExtraDuplicates} duplicate customer profile{totalExtraDuplicates === 1 ? '' : 's'} found
              </div>
              <p className="text-[11px] text-[#B45309] mt-0.5">
                {duplicateGroups.length} customer{duplicateGroups.length === 1 ? '' : 's'} share matching phone numbers, handles, or names across chats and orders.
              </p>
            </div>
          </div>
          {isOwner ? (
            <button
              type="button"
              onClick={() => setMergeSheetOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[40px] sm:min-h-[34px] px-3.5 py-1.5 rounded-lg bg-[#D97706] text-white text-xs font-semibold hover:bg-[#B45309] shrink-0"
            >
              <GitMerge className="w-3.5 h-3.5" />
              <span>Review &amp; Merge</span>
            </button>
          ) : (
            <span className="text-[11px] font-medium text-[#B45309] shrink-0">
              Ask store owner to merge duplicates
            </span>
          )}
        </div>
      )}

      <section className="bg-white border border-[#E2E8F0] rounded-xl overflow-hidden">
        <div className="p-3.5 sm:p-4 border-b border-[#E2E8F0] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-1 p-1 bg-[#F1F5F9] rounded-lg overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: 'All Channels' },
                  { id: 'facebook', label: 'Facebook' },
                  { id: 'instagram', label: 'Instagram' },
                  { id: 'whatsapp', label: 'WhatsApp' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setChannelFilter(tab.id)}
                  className={`min-h-[38px] sm:min-h-[30px] px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    channelFilter === tab.id
                      ? 'bg-white text-[#0F172A] shadow-xs font-semibold'
                      : 'text-[#64748B] hover:text-[#0F172A]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <div className="relative flex-1 sm:w-56">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name, handle, phone..."
                  aria-label="Search customers"
                  className="w-full min-h-[44px] sm:min-h-[36px] pl-9 pr-3 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs text-[#0F172A] focus:outline-none focus:border-[#2563EB]"
                />
              </div>
              <select
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as 'recent' | 'spend' | 'orders')}
                aria-label="Sort customers"
                className="min-h-[44px] sm:min-h-[36px] px-2.5 py-1 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-xs font-medium text-[#0F172A] shrink-0"
              >
                <option value="recent">Sort: Recent</option>
                <option value="spend">Sort: Highest Spend</option>
                <option value="orders">Sort: Most Orders</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto">
            <span className="text-[11px] font-medium text-[#64748B] shrink-0 mr-1">
              Buyer Trust:
            </span>
            {(
              [
                { id: 'all', label: 'All Buyers' },
                { id: 'repeat', label: 'Verified Repeat' },
                { id: 'risk', label: 'COD Risk' },
                { id: 'no_orders', label: 'Zero Orders' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setTrustFilter(f.id)}
                className={`min-h-[34px] sm:min-h-[28px] px-2.5 py-1 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  trustFilter === f.id
                    ? 'border-[#2563EB] bg-[#EFF6FF] text-[#1D4ED8] font-semibold'
                    : 'border-[#E2E8F0] bg-[#F8FAFC] text-[#475569] hover:bg-white'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        {filteredCustomers.length === 0 ? (
          <div className="p-10 text-center text-xs text-[#64748B]">
            No customers recorded yet. Customers appear automatically when they message you on Facebook, Instagram, or WhatsApp.
          </div>
        ) : (
          <>
            {/* Mobile Customer Cards */}
            <div className="md:hidden divide-y divide-[#E2E8F0]">
              {filteredCustomers.map((c) => {
                const trust = trustByCustomerId.get(c.id);
                const totalTracked = trust
                  ? trust.delivered + trust.cancelled + trust.active
                  : c.orderCount;
                const highRisk = Boolean(
                  trust &&
                    (trust.cancelled >= 2 ||
                      (trust.cancelled > 0 && trust.cancelled > trust.delivered))
                );

                return (
                  <div key={c.id} className="p-3.5 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-[#0F172A] truncate">
                          {c.name}
                        </div>
                        <div className="text-[11px] text-[#64748B] truncate">
                          {channelLabel(c.channel)} · <span className="font-mono">{c.handle}</span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-sm font-mono tabular-nums font-semibold text-[#0F172A]">
                          {formatMoney(c.totalSpend, store.currency)}
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[#64748B]">
                          {c.orderCount} order{c.orderCount === 1 ? '' : 's'}
                        </div>
                      </div>
                    </div>

                    <div className="text-[11px] text-[#475569] space-y-0.5">
                      <div className="font-mono text-[#0F172A]">
                        {c.phone || 'No phone saved'}
                      </div>
                      {c.address && (
                        <div className="text-[#64748B] truncate">{c.address}</div>
                      )}
                      {trust?.lastOrder && (
                        <div className="text-[#64748B] font-mono tabular-nums truncate">
                          Last: {trust.lastOrder.orderNumber} · {formatTimestamp(trust.lastOrder.createdAt)} ·{' '}
                          <span className="capitalize">{trust.lastOrder.status}</span>
                        </div>
                      )}
                    </div>

                    <div className="text-[11px] flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      {!trust || totalTracked === 0 ? (
                        <span className="text-[#64748B]">First-time buyer</span>
                      ) : (
                        <>
                          <span className="font-mono tabular-nums text-[#16A34A]">
                            {trust.delivered} delivered
                          </span>
                          <span className="text-[#CBD5E1]">·</span>
                          <span
                            className={`font-mono tabular-nums ${
                              trust.cancelled > 0 ? 'text-[#DC2626] font-medium' : 'text-[#64748B]'
                            }`}
                          >
                            {trust.cancelled} cancelled
                          </span>
                          {highRisk || trust.rto >= 1 ? (
                            <>
                              <span className="text-[#CBD5E1]">·</span>
                              <span className="font-semibold text-[#DC2626]">
                                {trust.rto >= 1 ? `High RTO (${trust.rto})` : 'COD risk'}
                              </span>
                            </>
                          ) : trust.delivered >= 2 && trust.cancelled === 0 ? (
                            <>
                              <span className="text-[#CBD5E1]">·</span>
                              <span className="font-medium text-[#16A34A]">Verified repeat</span>
                            </>
                          ) : null}
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2 pt-1">
                      {c.phone && (
                        <a
                          href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}
                          className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-xs font-semibold text-[#0F172A] hover:bg-[#F1F5F9] whitespace-nowrap shrink-0"
                        >
                          <Phone className="w-3.5 h-3.5 text-[#16A34A]" />
                          <span>Call</span>
                        </a>
                      )}
                      {onOpenCustomerChat && (
                        <button
                          type="button"
                          onClick={() => onOpenCustomerChat(c.id)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 py-1.5 rounded-lg bg-[#EFF6FF] border border-[#BFDBFE] text-xs font-semibold text-[#1D4ED8] hover:bg-[#DBEAFE] whitespace-nowrap"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span>Open Chat</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-semibold text-[#0F172A] hover:bg-[#F8FAFC] whitespace-nowrap shrink-0"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Edit</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Data Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#F8FAFC] text-[11px] font-semibold text-[#64748B]">
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Channel</th>
                    <th className="py-2.5 px-4">Phone &amp; Address</th>
                    <th className="py-2.5 px-4">Delivery Trust</th>
                    <th className="py-2.5 px-4 text-right">Orders</th>
                    <th className="py-2.5 px-4 text-right">Total Spend</th>
                    <th className="py-2.5 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9] text-xs">
                  {filteredCustomers.map((c) => {
                    const trust = trustByCustomerId.get(c.id);
                    const totalTracked = trust
                      ? trust.delivered + trust.cancelled + trust.active
                      : c.orderCount;
                    const highRisk = Boolean(
                      trust &&
                        (trust.cancelled >= 2 ||
                          (trust.cancelled > 0 && trust.cancelled > trust.delivered))
                    );
                    return (
                      <tr key={c.id} className="hover:bg-[#F8FAFC]">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-[#0F172A]">{c.name}</div>
                          <div className="text-[11px] font-mono text-[#64748B]">{c.handle}</div>
                        </td>
                        <td className="py-3 px-4 text-[#334155] whitespace-nowrap">
                          {channelLabel(c.channel)}
                        </td>
                        <td className="py-3 px-4 text-[#475569] max-w-xs">
                          <div className="font-mono text-[11px] text-[#0F172A]">
                            {c.phone || 'No phone saved'}
                          </div>
                          <div className="truncate text-[11px] text-[#64748B]">
                            {c.address || 'No delivery address'}
                          </div>
                          {trust?.lastOrder && (
                            <div className="truncate text-[10px] font-mono text-[#64748B]">
                              Last: {trust.lastOrder.orderNumber} · {formatTimestamp(trust.lastOrder.createdAt)}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-[11px] whitespace-nowrap">
                          {!trust || totalTracked === 0 ? (
                            <span className="text-[#64748B]">First-time buyer</span>
                          ) : (
                            <div>
                              <div className="font-mono tabular-nums text-[#0F172A]">
                                <span className="text-[#16A34A]">{trust.delivered} delivered</span>
                                <span className="mx-1 text-[#CBD5E1]">·</span>
                                <span className={trust.cancelled > 0 ? 'text-[#DC2626]' : 'text-[#64748B]'}>
                                  {trust.cancelled} cancelled
                                </span>
                              </div>
                              {highRisk || trust.rto >= 1 ? (
                                <div className="text-[10px] font-medium text-[#DC2626]">
                                  {trust.rto >= 1
                                    ? `High RTO Risk (${trust.rto} flagged)`
                                    : 'Elevated COD return risk'}
                                </div>
                              ) : trust.delivered >= 2 && trust.cancelled === 0 ? (
                                <div className="text-[10px] font-medium text-[#16A34A]">
                                  Verified repeat buyer
                                </div>
                              ) : null}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-[#0F172A]">
                          {c.orderCount}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0F172A]">
                          {formatMoney(c.totalSpend, store.currency)}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {c.phone && (
                              <a
                                href={`tel:${c.phone.replace(/[^+\d]/g, '')}`}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9] text-[11px] font-medium"
                              >
                                <Phone className="w-3 h-3 text-[#16A34A]" />
                                <span>Call</span>
                              </a>
                            )}
                            {onOpenCustomerChat && (
                              <button
                                type="button"
                                onClick={() => onOpenCustomerChat(c.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#BFDBFE] bg-[#EFF6FF] text-[#1D4ED8] hover:bg-[#DBEAFE] text-[11px] font-medium"
                              >
                                <MessageCircle className="w-3 h-3" />
                                <span>Chat</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEdit(c)}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E2E8F0] bg-white text-[#0F172A] hover:bg-[#F1F5F9] text-[11px] font-medium"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <ResponsiveSheet
        open={Boolean(editingCustomer)}
        onClose={() => setEditingCustomer(null)}
        title="Edit Customer Profile"
        subtitle={
          editingCustomer
            ? `${channelLabel(editingCustomer.channel)} · ${editingCustomer.handle}`
            : undefined
        }
        onSubmit={handleSave}
        maxWidthClass="max-w-md"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2">
            <button
              type="button"
              onClick={() => setEditingCustomer(null)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        }
      >
        <div className="space-y-3 text-xs">
          <div>
            <label className="block font-medium text-[#475569] mb-1">Full Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#475569] mb-1">Social Handle</label>
            <input
              type="text"
              required
              value={handle}
              onChange={(e) => setHandle(e.target.value)}
              className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#475569] mb-1">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[#0F172A]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#475569] mb-1">Delivery Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
            />
          </div>
          <div>
            <label className="block font-medium text-[#475569] mb-1">Notes</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A] resize-none"
            />
          </div>
        </div>
      </ResponsiveSheet>

      <ResponsiveSheet
        open={mergeSheetOpen}
        onClose={() => {
          if (!mergingGroupId) setMergeSheetOpen(false);
        }}
        title="Merge Duplicate Customers"
        subtitle="Combine matching profiles while keeping all orders and chat threads linked"
        maxWidthClass="max-w-xl"
        footer={
          <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2">
            <button
              type="button"
              disabled={Boolean(mergingGroupId)}
              onClick={() => setMergeSheetOpen(false)}
              className="w-full sm:w-auto min-h-[44px] sm:min-h-[38px] px-4 py-1.5 rounded-lg border border-[#E2E8F0] text-xs font-medium text-[#475569] disabled:opacity-50"
            >
              Close
            </button>
            {duplicateGroups.length > 0 && (
              <button
                type="button"
                disabled={Boolean(mergingGroupId)}
                onClick={() => void handleMergeGroups(duplicateGroups, 'all')}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 min-h-[44px] sm:min-h-[38px] px-5 py-1.5 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
              >
                <GitMerge className="w-3.5 h-3.5" />
                <span>
                  {mergingGroupId === 'all'
                    ? 'Merging All...'
                    : `Merge All (${duplicateGroups.length} group${duplicateGroups.length === 1 ? '' : 's'})`}
                </span>
              </button>
            )}
          </div>
        }
      >
        {duplicateGroups.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <CheckCircle2 className="w-8 h-8 text-[#16A34A] mx-auto" />
            <div className="text-sm font-semibold text-[#0F172A]">All customer profiles are unique</div>
            <p className="text-xs text-[#64748B]">No duplicate profiles remain in your store.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {duplicateGroups.map((group) => (
              <div
                key={group.id}
                className="border border-[#E2E8F0] rounded-xl p-3.5 bg-[#F8FAFC] space-y-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#FEF3C7] text-[#92400E] text-[11px] font-medium">
                    {group.reason}
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(mergingGroupId)}
                    onClick={() => void handleMergeGroups([group], group.id)}
                    className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-lg bg-white border border-[#CBD5E1] text-[11px] font-semibold text-[#0F172A] hover:bg-[#F1F5F9] disabled:opacity-50"
                  >
                    <GitMerge className="w-3 h-3" />
                    <span>{mergingGroupId === group.id ? 'Merging...' : 'Merge Group'}</span>
                  </button>
                </div>

                <div className="rounded-lg bg-white border border-[#BFDBFE] p-2.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#1D4ED8] mb-1">
                    Primary Profile (Kept)
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-[#0F172A] truncate">
                        {group.primary.name}
                      </div>
                      <div className="text-[11px] text-[#64748B] font-mono truncate">
                        {channelLabel(group.primary.channel)} · {group.primary.handle}
                        {group.primary.phone ? ` · ${group.primary.phone}` : ''}
                      </div>
                    </div>
                    <div className="text-right font-mono tabular-nums text-[11px] text-[#475569] shrink-0">
                      {group.primary.orderCount} order{group.primary.orderCount === 1 ? '' : 's'}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#64748B]">
                    Will Merge &amp; Remove ({group.duplicates.length})
                  </div>
                  {group.duplicates.map((dup) => (
                    <div
                      key={dup.id}
                      className="rounded-lg bg-white border border-[#E2E8F0] px-2.5 py-2 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-medium text-[#334155] truncate">{dup.name}</div>
                        <div className="text-[11px] text-[#64748B] font-mono truncate">
                          {channelLabel(dup.channel)} · {dup.handle}
                          {dup.phone ? ` · ${dup.phone}` : ''}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums text-[11px] text-[#64748B] shrink-0">
                        {dup.orderCount} order{dup.orderCount === 1 ? '' : 's'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </ResponsiveSheet>
    </div>
  );
};
