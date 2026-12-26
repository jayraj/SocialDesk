import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { auth } from '../../firebase';
import { cleanupStoreOrdersAndChats } from '../../services/storeService';
import { CollapsibleSection } from '../ui/CollapsibleSection';

interface DangerZoneSectionProps {
  storeId: string;
  ordersCount: number;
  checkoutSubmissionsCount: number;
  conversationsCount: number;
  customersCount: number;
  onChatsCleared?: () => void;
  onShowToast: (msg: string) => void;
}

export const DangerZoneSection: React.FC<DangerZoneSectionProps> = ({
  storeId,
  ordersCount,
  checkoutSubmissionsCount,
  conversationsCount,
  customersCount,
  onChatsCleared,
  onShowToast,
}) => {
  const [clearOrdersOpt, setClearOrdersOpt] = useState(true);
  const [clearChatsOpt, setClearChatsOpt] = useState(true);
  const [clearCustomersOpt, setClearCustomersOpt] = useState(false);
  const [cleanupConfirmOpen, setCleanupConfirmOpen] = useState(false);
  const [cleanupConfirmText, setCleanupConfirmText] = useState('');
  const [cleaningData, setCleaningData] = useState(false);

  return (
    <CollapsibleSection
      title="Danger Zone · Reset & Clear Test Data"
      summary={`${ordersCount} order${ordersCount === 1 ? '' : 's'} · ${checkoutSubmissionsCount} checkout${checkoutSubmissionsCount === 1 ? '' : 's'} · ${conversationsCount} chat${conversationsCount === 1 ? '' : 's'} · ${customersCount} customer${customersCount === 1 ? '' : 's'}`}
      defaultOpen={false}
    >
      <div className="space-y-3.5">
        <div className="text-[11px] text-[#64748B]">
          Catalog, payments &amp; connected social channels stay intact. Select records to clear:
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#334155]">
          <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={clearOrdersOpt}
              onChange={(e) => setClearOrdersOpt(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            <span>Orders &amp; web checkouts</span>
          </label>
          <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={clearChatsOpt}
              onChange={(e) => setClearChatsOpt(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            <span>Chats &amp; messages</span>
          </label>
          <label className="inline-flex items-center gap-2 min-h-[36px] cursor-pointer">
            <input
              type="checkbox"
              checked={clearCustomersOpt}
              onChange={(e) => setClearCustomersOpt(e.target.checked)}
              className="rounded border-[#CBD5E1]"
            />
            <span>Customer profiles</span>
          </label>
        </div>

        {!cleanupConfirmOpen ? (
          <div>
            <button
              type="button"
              disabled={!clearOrdersOpt && !clearChatsOpt && !clearCustomersOpt}
              onClick={() => {
                setCleanupConfirmText('');
                setCleanupConfirmOpen(true);
              }}
              className="inline-flex items-center gap-1.5 min-h-[42px] sm:min-h-[36px] px-3.5 py-1.5 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-semibold text-[#B91C1C] hover:bg-[#FEE2E2] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Clean up selected data</span>
            </button>
          </div>
        ) : (
          <div className="p-3.5 rounded-lg bg-[#FEF2F2] border border-[#FECACA] space-y-2.5">
            <p className="text-[11px] text-[#991B1B]">
              This permanently deletes the selected records from Firestore and cannot be undone. Type{' '}
              <span className="font-mono font-semibold">CLEAR</span> to confirm.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                value={cleanupConfirmText}
                onChange={(e) => setCleanupConfirmText(e.target.value)}
                placeholder="Type CLEAR"
                aria-label="Type CLEAR to confirm deletion"
                className="min-h-[42px] sm:min-h-[36px] w-36 px-3 py-1.5 rounded-lg bg-white border border-[#FCA5A5] font-mono text-xs text-[#0F172A] focus:outline-none focus:border-[#DC2626]"
              />
              <button
                type="button"
                disabled={cleaningData || cleanupConfirmText.trim().toUpperCase() !== 'CLEAR'}
                onClick={async () => {
                  setCleaningData(true);
                  try {
                    const res = await cleanupStoreOrdersAndChats(storeId, {
                      clearOrders: clearOrdersOpt,
                      clearChats: clearChatsOpt,
                      clearCustomers: clearCustomersOpt,
                    });
                    if (clearChatsOpt) {
                      try {
                        window.localStorage.removeItem(
                          `socialdesk_replied_comments_${storeId}`
                        );
                      } catch {
                        // ignore storage errors
                      }
                      const currentUser = auth.currentUser;
                      if (currentUser) {
                        const token = await currentUser.getIdToken();
                        await fetch('/api/channels/reset-sync-cache', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${token}`,
                          },
                          body: JSON.stringify({ storeId }),
                        }).catch(() => {
                          // ignore transient cache reset errors
                        });
                      }
                      onChatsCleared?.();
                    }
                    setCleanupConfirmOpen(false);
                    setCleanupConfirmText('');
                    onShowToast(
                      `Cleanup done: ${res.ordersDeleted} orders, ${res.checkoutsDeleted} checkouts, ${res.conversationsDeleted} chats${res.customersDeleted > 0 ? `, ${res.customersDeleted} customers` : ''} deleted.`
                    );
                  } catch (err: unknown) {
                    onShowToast(
                      err instanceof Error
                        ? err.message
                        : 'Could not clean up store data.'
                    );
                  } finally {
                    setCleaningData(false);
                  }
                }}
                className="min-h-[42px] sm:min-h-[36px] px-4 py-1.5 rounded-lg bg-[#DC2626] text-white text-xs font-semibold hover:bg-[#B91C1C] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {cleaningData ? 'Deleting...' : 'Delete permanently'}
              </button>
              <button
                type="button"
                disabled={cleaningData}
                onClick={() => {
                  setCleanupConfirmOpen(false);
                  setCleanupConfirmText('');
                }}
                className="min-h-[42px] sm:min-h-[36px] px-3 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-xs font-medium text-[#475569] hover:text-[#0F172A] disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </CollapsibleSection>
  );
};
