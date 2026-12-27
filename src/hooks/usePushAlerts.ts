import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import type { CheckoutSubmission, Conversation, WorkspaceTab } from '../types/socialdesk';
import { parseNotificationTarget, urlBase64ToUint8Array } from '../utils/pushHelpers';

const PUSH_PREF_KEY = 'socialdesk_push_alerts_enabled';
const SOUND_PREF_KEY = 'socialdesk_alert_sound_enabled';
const PROMPT_DISMISS_KEY = 'socialdesk_push_prompt_dismissed_at';
const PROMPT_DISMISS_COOLDOWN_MS = 5 * 24 * 60 * 60 * 1000;

function readBoolPref(key: string, defaultVal: boolean): boolean {
  if (typeof window === 'undefined') return defaultVal;
  try {
    const val = window.localStorage.getItem(key);
    if (val === null) return defaultVal;
    return val === 'true';
  } catch {
    return defaultVal;
  }
}

function readPromptDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(PROMPT_DISMISS_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    return Number.isFinite(ts) && Date.now() - ts < PROMPT_DISMISS_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function playSoftNotificationChime(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    const notes = [659.25, 880]; // E5 -> A5 clean soft chime
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.06, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.24);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.26);
    });
    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 600);
  } catch {
    // Ignore autoplay restriction or Web Audio unavailability
  }
}

interface UsePushAlertsOptions {
  user: User | null;
  activeStoreId: string | null;
  isDemo: boolean;
  isSuperAdmin: boolean;
  conversations: Conversation[];
  checkoutSubmissions: CheckoutSubmission[];
  onNavigateTarget: (target: { tab?: WorkspaceTab; conversationId?: string }) => void;
  onShowToast: (msg: string) => void;
}

export function usePushAlerts({
  user,
  activeStoreId,
  isDemo,
  isSuperAdmin,
  conversations,
  checkoutSubmissions,
  onNavigateTarget,
  onShowToast,
}: UsePushAlertsOptions) {
  const supportsNotifications =
    typeof window !== 'undefined' && 'Notification' in window;
  const supportsWebPush =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [permission, setPermission] = useState<NotificationPermission>(() =>
    supportsNotifications ? Notification.permission : 'denied'
  );
  const [pushEnabled, setPushEnabled] = useState<boolean>(() =>
    readBoolPref(PUSH_PREF_KEY, false)
  );
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() =>
    readBoolPref(SOUND_PREF_KEY, true)
  );
  const [busy, setBusy] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState<boolean>(readPromptDismissed);

  const subscribeToStorePush = useCallback(
    async (storeId: string, activeUser: User): Promise<boolean> => {
      if (!supportsWebPush) return false;
      const token = await activeUser.getIdToken();
      const keyRes = await fetch(
        `/api/push/vapid-key?storeId=${encodeURIComponent(storeId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );
      if (!keyRes.ok) {
        throw new Error('Could not fetch push notification key.');
      }
      const keyData = (await keyRes.json()) as { ok?: boolean; publicKey?: string };
      if (!keyData.ok || !keyData.publicKey) {
        throw new Error('Missing Web Push key on server.');
      }

      const registration = await navigator.serviceWorker.ready;
      const applicationServerKey = urlBase64ToUint8Array(keyData.publicKey);
      let subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        const existingKey = subscription.options?.applicationServerKey;
        if (existingKey) {
          const existingBytes = new Uint8Array(existingKey);
          const mismatch =
            existingBytes.length !== applicationServerKey.length ||
            existingBytes.some((b, idx) => b !== applicationServerKey[idx]);
          if (mismatch) {
            await subscription.unsubscribe().catch(() => false);
            subscription = null;
          }
        }
      }
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey,
        });
      }

      const subJson = subscription.toJSON();
      const subRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          storeId,
          subscription: subJson,
        }),
      });
      if (!subRes.ok) {
        const errData = (await subRes.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Could not register push subscription.');
      }
      return true;
    },
    [supportsWebPush]
  );

  // Sync subscription silently when switching stores or reloading with permission already granted
  useEffect(() => {
    if (
      !user ||
      !activeStoreId ||
      isDemo ||
      isSuperAdmin ||
      !pushEnabled ||
      permission !== 'granted' ||
      !supportsWebPush
    ) {
      return;
    }
    let cancelled = false;
    void subscribeToStorePush(activeStoreId, user).catch(() => {
      if (!cancelled) {
        // Non-blocking: foreground real-time alerts remain active
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    user,
    activeStoreId,
    isDemo,
    isSuperAdmin,
    pushEnabled,
    permission,
    supportsWebPush,
    subscribeToStorePush,
  ]);

  // Handle notification click deep-links from initial URL or active service worker message
  const initialDeepLinkHandledRef = useRef(false);
  useEffect(() => {
    if (initialDeepLinkHandledRef.current || typeof window === 'undefined') return;
    initialDeepLinkHandledRef.current = true;

    const currentRelative = window.location.pathname + window.location.search;
    const target = parseNotificationTarget(currentRelative);
    if (target) {
      onNavigateTarget(target);
      try {
        const cleanUrl = new URL(window.location.href);
        cleanUrl.searchParams.delete('tab');
        cleanUrl.searchParams.delete('conv');
        window.history.replaceState({}, '', cleanUrl.pathname + cleanUrl.search);
      } catch {
        // ignore URL cleanup error
      }
    }
  }, [onNavigateTarget]);

  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type !== 'SOCIALDESK_NOTIFICATION_CLICK' || typeof data.url !== 'string') {
        return;
      }
      const target = parseNotificationTarget(data.url);
      if (target) {
        onNavigateTarget(target);
      }
    };
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    };
  }, [onNavigateTarget]);

  // Watch live conversations and pending web checkouts for real-time sound + fallback notifications
  const initializedStoreRef = useRef<string | null>(null);
  const seenConvMsRef = useRef<Map<string, number>>(new Map());
  const seenCheckoutIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!activeStoreId || isSuperAdmin) {
      initializedStoreRef.current = null;
      seenConvMsRef.current.clear();
      seenCheckoutIdsRef.current.clear();
      return;
    }

    const toMs = (conv: Conversation): number =>
      conv.updatedAt?.toMillis?.() ?? conv.createdAt?.toMillis?.() ?? 0;

    if (initializedStoreRef.current !== activeStoreId) {
      initializedStoreRef.current = activeStoreId;
      seenConvMsRef.current.clear();
      conversations.forEach((c) => {
        seenConvMsRef.current.set(c.id, toMs(c));
      });
      seenCheckoutIdsRef.current.clear();
      checkoutSubmissions.forEach((s) => {
        seenCheckoutIdsRef.current.add(s.id);
      });
      return;
    }

    let alertedNewActivity = false;

    for (const conv of conversations) {
      const currentMs = toMs(conv);
      const prevMs = seenConvMsRef.current.get(conv.id);
      seenConvMsRef.current.set(conv.id, Math.max(prevMs ?? 0, currentMs));

      const isNewUnread =
        conv.unread &&
        ((prevMs === undefined && currentMs > 0) || (prevMs !== undefined && currentMs > prevMs));

      if (isNewUnread) {
        if (!alertedNewActivity && soundEnabled) {
          playSoftNotificationChime();
          alertedNewActivity = true;
        }
        if (
          pushEnabled &&
          permission === 'granted' &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden' &&
          'serviceWorker' in navigator
        ) {
          const channelLabel =
            conv.channel === 'instagram'
              ? 'Instagram'
              : conv.channel === 'whatsapp'
                ? 'WhatsApp'
                : 'Facebook';
          void navigator.serviceWorker.ready
            .then((reg) =>
              reg.showNotification(`${channelLabel} · ${conv.customerName}`, {
                body: conv.lastMessage?.slice(0, 110) || 'New customer message',
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: `conv-${conv.id}`,
                data: {
                  url: `/?tab=inbox&conv=${encodeURIComponent(conv.id)}`,
                },
              })
            )
            .catch(() => undefined);
        }
      }
    }

    for (const sub of checkoutSubmissions) {
      const alreadySeen = seenCheckoutIdsRef.current.has(sub.id);
      seenCheckoutIdsRef.current.add(sub.id);
      if (!alreadySeen && sub.status === 'pending_review') {
        if (!alertedNewActivity && soundEnabled) {
          playSoftNotificationChime();
          alertedNewActivity = true;
        }
        if (
          pushEnabled &&
          permission === 'granted' &&
          typeof document !== 'undefined' &&
          document.visibilityState === 'hidden' &&
          'serviceWorker' in navigator
        ) {
          void navigator.serviceWorker.ready
            .then((reg) =>
              reg.showNotification(`New Web Checkout (${sub.submissionCode})`, {
                body: `${sub.customerName} ordered ${sub.qty} × ${sub.productName}`,
                icon: '/pwa-192x192.png',
                badge: '/pwa-192x192.png',
                tag: `order-${sub.submissionCode}`,
                data: {
                  url: '/?tab=orders',
                },
              })
            )
            .catch(() => undefined);
        }
      }
    }
  }, [
    activeStoreId,
    isSuperAdmin,
    conversations,
    checkoutSubmissions,
    soundEnabled,
    pushEnabled,
    permission,
  ]);

  const enablePushAlerts = useCallback(async () => {
    if (!supportsNotifications) {
      onShowToast('Notifications are not supported in this browser.');
      return;
    }
    setBusy(true);
    try {
      const nextPermission =
        Notification.permission === 'granted'
          ? 'granted'
          : await Notification.requestPermission();
      setPermission(nextPermission);

      if (nextPermission !== 'granted') {
        onShowToast(
          nextPermission === 'denied'
            ? 'Browser notifications are blocked. Allow notifications in site settings.'
            : 'Notification permission was dismissed.'
        );
        return;
      }

      if (user && activeStoreId && !isDemo && supportsWebPush) {
        await subscribeToStorePush(activeStoreId, user);
      }

      setPushEnabled(true);
      try {
        window.localStorage.setItem(PUSH_PREF_KEY, 'true');
      } catch {
        // ignore storage error
      }
      playSoftNotificationChime();
      onShowToast('Push alerts enabled for new DMs and checkout orders.');
    } catch (err) {
      onShowToast(
        err instanceof Error ? err.message : 'Could not enable push notifications.'
      );
    } finally {
      setBusy(false);
    }
  }, [
    supportsNotifications,
    supportsWebPush,
    user,
    activeStoreId,
    isDemo,
    subscribeToStorePush,
    onShowToast,
  ]);

  const disablePushAlerts = useCallback(async () => {
    setBusy(true);
    try {
      if (supportsWebPush && user && activeStoreId && !isDemo) {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        const endpoint = sub?.endpoint;
        if (sub) {
          await sub.unsubscribe().catch(() => false);
        }
        const token = await user.getIdToken();
        await fetch('/api/push/unsubscribe', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ storeId: activeStoreId, endpoint }),
        }).catch(() => undefined);
      }
      setPushEnabled(false);
      try {
        window.localStorage.setItem(PUSH_PREF_KEY, 'false');
      } catch {
        // ignore storage error
      }
      onShowToast('Push alerts turned off on this device.');
    } finally {
      setBusy(false);
    }
  }, [supportsWebPush, user, activeStoreId, isDemo, onShowToast]);

  const sendTestPushAlert = useCallback(async () => {
    if (!supportsNotifications) return;
    setBusy(true);
    try {
      if (isDemo || !user || !activeStoreId || !supportsWebPush) {
        playSoftNotificationChime();
        if (Notification.permission === 'granted' && 'serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.ready;
          await reg.showNotification('SocialDesk AI · Test Alert', {
            body: 'Live DM and checkout alerts are active on this device.',
            icon: '/pwa-192x192.png',
            tag: 'socialdesk-test-alert',
            data: { url: '/?tab=inbox' },
          });
        }
        onShowToast('Test alert sent.');
        return;
      }

      const token = await user.getIdToken();
      await subscribeToStorePush(activeStoreId, user);
      const res = await fetch('/api/push/test', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ storeId: activeStoreId }),
      });
      if (!res.ok) {
        throw new Error('Server test push failed.');
      }
      playSoftNotificationChime();
      onShowToast('Test notification dispatched to your device.');
    } catch (err) {
      onShowToast(err instanceof Error ? err.message : 'Unable to send test alert.');
    } finally {
      setBusy(false);
    }
  }, [
    supportsNotifications,
    supportsWebPush,
    isDemo,
    user,
    activeStoreId,
    subscribeToStorePush,
    onShowToast,
  ]);

  const toggleSound = useCallback(() => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SOUND_PREF_KEY, String(next));
      } catch {
        // ignore storage error
      }
      if (next) playSoftNotificationChime();
      return next;
    });
  }, []);

  const dismissPrompt = useCallback(() => {
    setPromptDismissed(true);
    try {
      window.localStorage.setItem(PROMPT_DISMISS_KEY, String(Date.now()));
    } catch {
      // ignore storage error
    }
  }, []);

  const isPushActive = supportsNotifications && permission === 'granted' && pushEnabled;
  const shouldShowPrompt =
    supportsNotifications &&
    !isSuperAdmin &&
    !isPushActive &&
    permission !== 'denied' &&
    !promptDismissed;

  return {
    supportsNotifications,
    permission,
    pushEnabled: isPushActive,
    soundEnabled,
    busy,
    shouldShowPrompt,
    enablePushAlerts,
    disablePushAlerts,
    sendTestPushAlert,
    toggleSound,
    dismissPrompt,
  };
}
