import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ClipboardPaste,
  ExternalLink,
  Loader2,
  Lock,
  Sparkles,
  Truck,
  Unlink,
  X,
} from 'lucide-react';
import { auth } from '../../firebase';
import { COURIER_PRESETS } from '../../config/couriers';
import {
  clearStoreSealedCourierConnection,
  saveStoreSealedCourierConnection,
  updateStoreNcmSettings,
  updateStorePathaoSettings,
  updateStoreUpayaSettings,
} from '../../services/storeService';
import { CourierProviderId, StoreProfile } from '../../types/socialdesk';
import { parsePathaoSmartPaste } from '../../utils/courierSmartPaste';

export interface CourierLocationOption {
  id: string;
  name: string;
  address: string;
  isDefault: boolean;
}

export interface CourierConnectedSummary {
  provider: CourierProviderId;
  env: 'sandbox' | 'live';
  locationId: string;
  locationName: string;
  accountLabel: string;
  message: string;
}

interface CourierQuickConnectModalProps {
  open: boolean;
  providerId: CourierProviderId | null;
  storeId: string;
  store: StoreProfile;
  isDemo?: boolean;
  onClose: () => void;
  onConnected: (summary: CourierConnectedSummary, storePatch: Partial<StoreProfile>) => void;
  onDisconnected?: (provider: CourierProviderId, storePatch: Partial<StoreProfile>) => void;
  onShowToast: (msg: string) => void;
}

export const CourierQuickConnectModal: React.FC<CourierQuickConnectModalProps> = ({
  open,
  providerId,
  storeId,
  store,
  isDemo = false,
  onClose,
  onConnected,
  onDisconnected,
  onShowToast,
}) => {
  // Shared state
  const [submitting, setSubmitting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [locations, setLocations] = useState<CourierLocationOption[]>([]);
  const [selectedLocationId, setSelectedLocationId] = useState('');
  const [connectedDone, setConnectedDone] = useState<CourierConnectedSummary | null>(null);

  // NCM / Upaya 1-field token
  const [apiToken, setApiToken] = useState('');

  // Pathao V2 token fields + legacy email/password login
  const [pathaoTargetEnv, setPathaoTargetEnv] = useState<'sandbox' | 'live'>('sandbox');
  const [pathaoAuthMode, setPathaoAuthMode] = useState<'token' | 'oauth'>('token');
  const [pathaoApiKey, setPathaoApiKey] = useState('');
  const [pathaoRefreshToken, setPathaoRefreshToken] = useState('');
  const [showAutoRefreshFields, setShowAutoRefreshFields] = useState(false);
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showSmartPaste, setShowSmartPaste] = useState(false);
  const [smartPasteRaw, setSmartPasteRaw] = useState('');
  const [smartPasteInfo, setSmartPasteInfo] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !providerId) return;
    setError(null);
    setNotice(null);
    setConnectedDone(null);
    setLocations([]);
    setApiToken('');
    setPathaoApiKey('');
    setPathaoRefreshToken('');
    setShowAutoRefreshFields(false);
    setClientSecret('');
    setPassword('');
    setShowSmartPaste(false);
    setSmartPasteRaw('');
    setSmartPasteInfo(null);

    if (providerId === 'pathao') {
      setPathaoTargetEnv(store.pathaoEnabled && store.pathaoEnv === 'live' ? 'live' : 'sandbox');
      setPathaoAuthMode('token');
      setClientId(store.pathaoClientId || '');
      setUsername(store.pathaoUsername || '');
      setSelectedLocationId(store.pathaoStoreId || '');
    } else if (providerId === 'ncm') {
      setSelectedLocationId(store.ncmBranchCode || '');
    } else {
      setSelectedLocationId('');
    }
  }, [open, providerId, store.ncmBranchCode, store.pathaoClientId, store.pathaoEnabled, store.pathaoEnv, store.pathaoStoreId, store.pathaoUsername]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  if (!open || !providerId) return null;

  const preset = COURIER_PRESETS.find((c) => c.id === providerId);
  const courierName =
    preset?.name ||
    (providerId === 'ncm' ? 'Nepal Can Move (NCM)' : providerId === 'upaya' ? 'Upaya' : 'Pathao Parcel');

  const isCurrentlyConnected =
    providerId === 'pathao'
      ? Boolean(store.pathaoEnabled)
      : providerId === 'ncm'
        ? Boolean(store.ncmEnabled)
        : Boolean(store.upayaEnabled);

  const currentEnv =
    providerId === 'pathao'
      ? store.pathaoEnv
      : providerId === 'ncm'
        ? store.ncmEnv
        : store.upayaEnv;

  const applySmartPaste = (rawText: string) => {
    const parsed = parsePathaoSmartPaste(rawText);
    if (parsed.detectedCount === 0) {
      setSmartPasteInfo('Could not detect fields. Look for lines like "API Key: ..." or "Client ID: ..." or paste JSON.');
      return;
    }
    if (parsed.apiKey) setPathaoApiKey(parsed.apiKey);
    if (parsed.refreshToken) setPathaoRefreshToken(parsed.refreshToken);
    if (parsed.clientId) setClientId(parsed.clientId);
    if (parsed.clientSecret) setClientSecret(parsed.clientSecret);
    if (parsed.username) setUsername(parsed.username);
    if (parsed.password) setPassword(parsed.password);
    if (parsed.pathaoStoreId) setSelectedLocationId(parsed.pathaoStoreId);
    setSmartPasteInfo(`Filled ${parsed.detectedCount} field${parsed.detectedCount === 1 ? '' : 's'} automatically.`);
  };

  const handlePasteValue = async (onValue: (text: string) => void) => {
    try {
      const text = await navigator.clipboard?.readText();
      if (text?.trim()) {
        onValue(text.trim());
        setError(null);
      } else {
        onShowToast('Clipboard is empty. Copy your value from the portal first.');
      }
    } catch {
      onShowToast('Paste directly into the box using Ctrl+V or long-press.');
    }
  };

  const handlePasteToken = async () => handlePasteValue(setApiToken);

  const handlePasteSmartPathao = async () => {
    try {
      const text = await navigator.clipboard?.readText();
      if (text?.trim()) {
        setSmartPasteRaw(text);
        applySmartPaste(text);
      } else {
        setShowSmartPaste(true);
      }
    } catch {
      setShowSmartPaste(true);
    }
  };

  const buildStorePatch = (
    env: 'sandbox' | 'live',
    locationId: string,
    locationName: string,
    accountLabel: string
  ): Partial<StoreProfile> => {
    if (providerId === 'pathao') {
      return {
        pathaoEnabled: true,
        pathaoEnv: env,
        pathaoClientId: clientId.trim() || (env === 'sandbox' ? 'sandbox-merchant-client' : store.pathaoClientId || ''),
        pathaoUsername: username.trim() || (env === 'sandbox' ? 'merchant@socialdesk.store' : store.pathaoUsername || ''),
        pathaoStoreId: locationId || store.pathaoStoreId || '1',
      };
    }
    if (providerId === 'ncm') {
      return {
        ncmEnabled: true,
        ncmEnv: env,
        ncmBranchCode: locationId || 'TINKUNE',
        ncmBranchName: locationName || 'Tinkune',
      };
    }
    return {
      upayaEnabled: true,
      upayaEnv: env,
      upayaConnectedLabel: accountLabel || locationName || 'Upaya Merchant',
    };
  };

  const persistStoreSettings = async (
    env: 'sandbox' | 'live',
    locationId: string,
    locationName: string,
    accountLabel: string,
    sealedToken: string
  ) => {
    if (sealedToken) {
      await saveStoreSealedCourierConnection(
        storeId,
        providerId,
        locationId || accountLabel || providerId,
        sealedToken
      );
    }
    if (providerId === 'pathao') {
      await updateStorePathaoSettings(storeId, {
        pathaoEnabled: true,
        pathaoEnv: env,
        pathaoClientId: clientId.trim() || (env === 'sandbox' ? 'sandbox-merchant-client' : store.pathaoClientId || ''),
        pathaoStoreId: locationId || store.pathaoStoreId || '1',
        pathaoUsername: username.trim() || (env === 'sandbox' ? 'merchant@socialdesk.store' : store.pathaoUsername || ''),
      });
    } else if (providerId === 'ncm') {
      await updateStoreNcmSettings(storeId, {
        ncmEnabled: true,
        ncmEnv: env,
        ncmBranchCode: locationId || 'TINKUNE',
        ncmBranchName: locationName || 'Tinkune',
      });
    } else {
      await updateStoreUpayaSettings(storeId, {
        upayaEnabled: true,
        upayaEnv: env,
        upayaConnectedLabel: accountLabel || locationName || 'Upaya Merchant',
      });
    }
  };

  const handleConnect = async (mode: 'live' | 'sandbox', verifyWithCredentials = true) => {
    setError(null);
    setNotice(null);

    if (verifyWithCredentials) {
      if (providerId === 'pathao') {
        if (pathaoAuthMode === 'token') {
          const canRefresh = Boolean(
            (pathaoRefreshToken.trim() || isCurrentlyConnected) &&
              clientId.trim() &&
              (clientSecret.trim() || isCurrentlyConnected)
          );
          if (!pathaoApiKey.trim() && !isCurrentlyConnected && !canRefresh) {
            setError('Paste your Pathao API Key (or Refresh Token with Client ID & Secret).');
            return;
          }
        } else {
          const missingSecret = !clientSecret.trim() && !isCurrentlyConnected;
          const missingPassword = !password.trim() && !isCurrentlyConnected;
          if (!clientId.trim() || !username.trim() || missingSecret || missingPassword) {
            setError('Fill in Client ID, Client Secret, Account Email, and Password to connect Pathao.');
            return;
          }
        }
      } else if (mode === 'live' && !apiToken.trim() && !isCurrentlyConnected) {
        setError(
          providerId === 'ncm'
            ? 'Paste your NCM API token from your merchant portal.'
            : 'Paste your Upaya API key from your merchant profile.'
        );
        return;
      }
    }

    setSubmitting(true);
    try {
      if (isDemo) {
        const demoLoc: CourierLocationOption =
          providerId === 'pathao'
            ? { id: '1', name: 'Main Shop Pickup (Demo)', address: 'Kathmandu', isDefault: true }
            : providerId === 'ncm'
              ? { id: 'TINKUNE', name: 'Tinkune (Demo Hub)', address: 'Kathmandu Valley', isDefault: true }
              : { id: 'UPAYA-MAIN', name: 'Upaya Demo Hub', address: 'Ring Road Pickup', isDefault: true };
        const patch = buildStorePatch(mode, demoLoc.id, demoLoc.name, `${courierName} (Demo)`);
        const summary: CourierConnectedSummary = {
          provider: providerId,
          env: mode,
          locationId: demoLoc.id,
          locationName: demoLoc.name,
          accountLabel: `${courierName} (Demo)`,
          message: `${courierName} connected in demo mode.`,
        };
        setLocations([demoLoc]);
        setSelectedLocationId(demoLoc.id);
        setConnectedDone(summary);
        onConnected(summary, patch);
        onShowToast(summary.message);
        return;
      }

      const user = auth.currentUser;
      if (!user) {
        setError('Please sign in again to connect this courier.');
        return;
      }

      const idToken = await user.getIdToken();
      const res = await fetch(`/api/couriers/${providerId}/connect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(
          verifyWithCredentials
            ? {
                storeId,
                env: mode,
                authMode: providerId === 'pathao' ? pathaoAuthMode : undefined,
                apiKey: providerId === 'pathao' ? pathaoApiKey.trim() : undefined,
                refreshToken: providerId === 'pathao' ? pathaoRefreshToken.trim() : undefined,
                clientId: clientId.trim(),
                clientSecret: clientSecret.trim(),
                username: username.trim(),
                password: password.trim(),
                pathaoStoreId: selectedLocationId.trim(),
                apiToken: apiToken.trim(),
                locationId: selectedLocationId.trim(),
              }
            : {
                storeId,
                env: 'sandbox',
              }
        ),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        env?: 'sandbox' | 'live';
        locationId?: string;
        locationName?: string;
        locations?: CourierLocationOption[];
        sealedToken?: string;
        accountLabel?: string;
        message?: string;
        error?: string;
      };

      if (!res.ok || !data.ok) {
        setError(data.error || `Could not connect ${courierName}. Check your credentials and try again.`);
        return;
      }

      const finalEnv: 'sandbox' | 'live' = data.env === 'live' ? 'live' : 'sandbox';
      const returnedLocations = Array.isArray(data.locations) ? data.locations : [];
      const finalLocId = data.locationId || returnedLocations[0]?.id || '';
      const finalLocName = data.locationName || returnedLocations[0]?.name || finalLocId;
      const finalLabel = data.accountLabel || courierName;

      await persistStoreSettings(
        finalEnv,
        finalLocId,
        finalLocName,
        finalLabel,
        data.sealedToken || ''
      );

      const patch = buildStorePatch(finalEnv, finalLocId, finalLocName, finalLabel);
      const summary: CourierConnectedSummary = {
        provider: providerId,
        env: finalEnv,
        locationId: finalLocId,
        locationName: finalLocName,
        accountLabel: finalLabel,
        message: data.message || `${courierName} connected successfully.`,
      };

      setLocations(returnedLocations);
      setSelectedLocationId(finalLocId);
      setConnectedDone(summary);
      setNotice(summary.message);
      setApiToken('');
      setPathaoApiKey('');
      setPathaoRefreshToken('');
      setClientSecret('');
      setPassword('');
      onConnected(summary, patch);
      onShowToast(summary.message);

      // Auto-close cleanly when only 0 or 1 location exists
      if (returnedLocations.length <= 1) {
        window.setTimeout(() => {
          onClose();
        }, 700);
      }
    } catch {
      setError(`Could not reach ${courierName}. Please check your connection and try again.`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveSelectedLocation = async (locId: string) => {
    setSelectedLocationId(locId);
    const chosen = locations.find((l) => l.id === locId);
    if (!chosen || !connectedDone) return;
    const patch = buildStorePatch(connectedDone.env, chosen.id, chosen.name, connectedDone.accountLabel);
    try {
      if (!isDemo) {
        if (providerId === 'pathao') {
          await updateStorePathaoSettings(storeId, {
            pathaoEnabled: true,
            pathaoEnv: connectedDone.env,
            pathaoClientId: store.pathaoClientId || clientId,
            pathaoStoreId: chosen.id,
            pathaoUsername: store.pathaoUsername || username,
          });
        } else if (providerId === 'ncm') {
          await updateStoreNcmSettings(storeId, {
            ncmEnabled: true,
            ncmEnv: connectedDone.env,
            ncmBranchCode: chosen.id,
            ncmBranchName: chosen.name,
          });
        }
      }
      onConnected(
        { ...connectedDone, locationId: chosen.id, locationName: chosen.name },
        patch
      );
      onShowToast(`Default pickup set to ${chosen.name}.`);
    } catch {
      onShowToast('Could not save pickup location.');
    }
  };

  const handleDisconnect = async () => {
    setDisconnecting(true);
    setError(null);
    try {
      const patch: Partial<StoreProfile> =
        providerId === 'pathao'
          ? { pathaoEnabled: false }
          : providerId === 'ncm'
            ? { ncmEnabled: false }
            : { upayaEnabled: false };

      if (!isDemo) {
        const user = auth.currentUser;
        if (user) {
          const token = await user.getIdToken();
          await fetch(`/api/couriers/${providerId}/disconnect`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({ storeId }),
          }).catch(() => undefined);
        }
        await clearStoreSealedCourierConnection(storeId, providerId);
        if (providerId === 'pathao') {
          await updateStorePathaoSettings(storeId, {
            pathaoEnabled: false,
            pathaoEnv: store.pathaoEnv === 'live' ? 'live' : 'sandbox',
            pathaoClientId: store.pathaoClientId || '',
            pathaoStoreId: store.pathaoStoreId || '',
            pathaoUsername: store.pathaoUsername || '',
          });
        } else if (providerId === 'ncm') {
          await updateStoreNcmSettings(storeId, {
            ncmEnabled: false,
            ncmEnv: store.ncmEnv === 'live' ? 'live' : 'sandbox',
            ncmBranchCode: store.ncmBranchCode || '',
            ncmBranchName: store.ncmBranchName || '',
          });
        } else {
          await updateStoreUpayaSettings(storeId, {
            upayaEnabled: false,
            upayaEnv: store.upayaEnv === 'live' ? 'live' : 'sandbox',
            upayaConnectedLabel: store.upayaConnectedLabel || '',
          });
        }
      }

      onDisconnected?.(providerId, patch);
      onShowToast(`${courierName} auto-booking turned off. Manual dispatch stays ready.`);
      onClose();
    } catch {
      setError(`Could not disconnect ${courierName}. Please try again.`);
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0F172A]/45 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="courier-connect-title"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="w-full max-w-md bg-white border border-[#E2E8F0] rounded-t-2xl sm:rounded-xl overflow-hidden shadow-lg"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#E2E8F0] flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-[#2563EB] shrink-0" />
              <h2
                id="courier-connect-title"
                className="font-display text-sm font-semibold text-[#0F172A] truncate"
              >
                {isCurrentlyConnected ? `Manage ${courierName}` : `Connect ${courierName}`}
              </h2>
            </div>
            <p className="text-[11px] text-[#64748B] mt-0.5">
              {isCurrentlyConnected
                ? `Auto-booking ${currentEnv === 'live' ? 'Live' : 'Test Mode'} · Encrypted on server`
                : providerId === 'pathao'
                  ? 'Paste your Pathao API Key and Refresh Token to connect.'
                  : 'Paste one API token to enable one-click parcel booking.'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748B] hover:text-[#0F172A] hover:bg-[#F8FAFC] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-[#FEF2F2] border border-[#FECACA] text-[#B91C1C] leading-relaxed">
              {error}
            </div>
          )}

          {notice && (
            <div className="p-3 rounded-lg bg-[#ECFDF5] border border-[#A7F3D0] text-[#047857] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{notice}</span>
            </div>
          )}

          {/* Post-connect branch/store selector (shown only when >1 location returned) */}
          {connectedDone && locations.length > 1 ? (
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="courier-pickup-location"
                  className="block font-medium text-[#475569] mb-1.5"
                >
                  Choose default pickup {providerId === 'pathao' ? 'store' : 'branch'}
                </label>
                <select
                  id="courier-pickup-location"
                  value={selectedLocationId}
                  onChange={(e) => void handleSaveSelectedLocation(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] text-[#0F172A]"
                >
                  {locations.map((loc) => (
                    <option key={loc.id} value={loc.id}>
                      {loc.name}
                      {loc.address ? ` — ${loc.address}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full min-h-[40px] px-4 py-2 rounded-lg bg-[#2563EB] text-white font-semibold hover:bg-[#1D4ED8]"
              >
                Done
              </button>
            </div>
          ) : (
            <>
              {/* Portal deep-link */}
              {preset?.portalUrl && (
                <div className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0]">
                  <div className="min-w-0">
                    <div className="font-medium text-[#0F172A]">Need your credentials?</div>
                    <div className="text-[11px] text-[#64748B] truncate">
                      {preset.apiGuideLabel || 'Copy from your merchant profile'}
                    </div>
                  </div>
                  <a
                    href={preset.portalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 min-h-[34px] px-3 py-1 rounded-lg bg-white border border-[#E2E8F0] text-[11px] font-semibold text-[#2563EB] hover:bg-[#EFF6FF] whitespace-nowrap shrink-0"
                  >
                    <span>Open Portal</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}

              {/* Provider Form */}
              {providerId === 'pathao' ? (
                <div className="space-y-3">
                  {/* Environment Selector: Sandbox (default) vs Live */}
                  <div className="flex items-center justify-between gap-2 pb-1">
                    <div className="inline-flex rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => {
                          setPathaoTargetEnv('sandbox');
                          setError(null);
                        }}
                        className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                          pathaoTargetEnv === 'sandbox'
                            ? 'bg-white text-[#0F172A] shadow-xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        Sandbox
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setPathaoTargetEnv('live');
                          setError(null);
                        }}
                        className={`px-2.5 py-1 rounded-md font-medium whitespace-nowrap transition-colors ${
                          pathaoTargetEnv === 'live'
                            ? 'bg-white text-[#0F172A] shadow-xs'
                            : 'text-[#64748B] hover:text-[#0F172A]'
                        }`}
                      >
                        Live
                      </button>
                    </div>
                    <span className="font-mono text-[10px] text-[#64748B] truncate">
                      {pathaoTargetEnv === 'sandbox'
                        ? 'courier-api-sandbox.pathao.com'
                        : 'api-hermes.pathao.com'}
                    </span>
                  </div>

                  {pathaoAuthMode === 'token' ? (
                    <>
                      <div className="space-y-3">
                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label htmlFor="qc-pathao-apikey" className="font-medium text-[#475569]">
                              API Key (Access Token)
                            </label>
                            <button
                              type="button"
                              onClick={() => void handlePasteValue(setPathaoApiKey)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"
                            >
                              <ClipboardPaste className="w-3.5 h-3.5" />
                              <span>Paste</span>
                            </button>
                          </div>
                          <input
                            id="qc-pathao-apikey"
                            type="password"
                            autoComplete="new-password"
                            value={pathaoApiKey}
                            onChange={(e) => setPathaoApiKey(e.target.value)}
                            placeholder={
                              isCurrentlyConnected
                                ? 'Saved · paste new API Key to replace'
                                : 'Paste your Pathao API Key'
                            }
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                          />
                        </div>

                        <div>
                          <div className="flex items-center justify-between gap-2 mb-1">
                            <label htmlFor="qc-pathao-refresh" className="font-medium text-[#475569]">
                              Refresh Token
                            </label>
                            <button
                              type="button"
                              onClick={() => void handlePasteValue(setPathaoRefreshToken)}
                              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"
                            >
                              <ClipboardPaste className="w-3.5 h-3.5" />
                              <span>Paste</span>
                            </button>
                          </div>
                          <input
                            id="qc-pathao-refresh"
                            type="password"
                            autoComplete="new-password"
                            value={pathaoRefreshToken}
                            onChange={(e) => setPathaoRefreshToken(e.target.value)}
                            placeholder={
                              isCurrentlyConnected
                                ? 'Saved · paste new Refresh Token to replace'
                                : 'Paste your Pathao Refresh Token'
                            }
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                          />
                        </div>

                        <div className="pt-0.5 space-y-2">
                          <button
                            type="button"
                            onClick={() => setShowAutoRefreshFields((prev) => !prev)}
                            className="text-[11px] font-medium text-[#475569] hover:text-[#0F172A] hover:underline"
                          >
                            {showAutoRefreshFields
                              ? 'Hide Client ID & Secret'
                              : 'Optional: add Client ID & Secret for auto-refresh'}
                          </button>

                          {showAutoRefreshFields && (
                            <div className="grid grid-cols-1 gap-2.5 pt-1">
                              <p className="text-[11px] text-[#64748B] leading-relaxed">
                                Pathao requires Client ID and Secret to automatically renew expired tokens using your Refresh Token.
                              </p>
                              <input
                                type="text"
                                maxLength={80}
                                value={clientId}
                                onChange={(e) => setClientId(e.target.value)}
                                placeholder="Client ID (optional)"
                                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                              />
                              <input
                                type="password"
                                autoComplete="new-password"
                                value={clientSecret}
                                onChange={(e) => setClientSecret(e.target.value)}
                                placeholder={
                                  isCurrentlyConnected
                                    ? 'Client Secret (saved · leave blank to keep)'
                                    : 'Client Secret (optional)'
                                }
                                className="w-full min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPathaoAuthMode('oauth');
                            setError(null);
                          }}
                          className="text-[11px] font-medium text-[#2563EB] hover:underline"
                        >
                          Use email &amp; password login instead
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      {/* Legacy Email/Password Login + Smart Paste */}
                      <div className="flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePasteSmartPathao()}
                          className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#2563EB] hover:underline"
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Smart Paste copied credentials</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowSmartPaste((prev) => !prev)}
                          className="text-[11px] text-[#64748B] hover:text-[#0F172A]"
                        >
                          {showSmartPaste ? 'Hide box' : 'Paste text'}
                        </button>
                      </div>

                      {showSmartPaste && (
                        <div className="space-y-1.5">
                          <textarea
                            rows={3}
                            value={smartPasteRaw}
                            onChange={(e) => {
                              setSmartPasteRaw(e.target.value);
                              if (e.target.value.trim()) applySmartPaste(e.target.value);
                            }}
                            placeholder={'Client ID: ...\nClient Secret: ...\nEmail: ...\nPassword: ...'}
                            className="w-full px-3 py-2 rounded-lg bg-[#F8FAFC] border border-[#E2E8F0] font-mono text-[11px] text-[#0F172A] resize-none"
                          />
                          {smartPasteInfo && (
                            <p className="text-[11px] text-[#047857]">{smartPasteInfo}</p>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <label htmlFor="qc-pathao-cid" className="block font-medium text-[#475569] mb-1">
                            Client ID
                          </label>
                          <input
                            id="qc-pathao-cid"
                            type="text"
                            maxLength={80}
                            value={clientId}
                            onChange={(e) => setClientId(e.target.value)}
                            placeholder="Paste Client ID"
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                          />
                        </div>
                        <div>
                          <label htmlFor="qc-pathao-secret" className="block font-medium text-[#475569] mb-1">
                            Client Secret
                          </label>
                          <input
                            id="qc-pathao-secret"
                            type="password"
                            autoComplete="new-password"
                            value={clientSecret}
                            onChange={(e) => setClientSecret(e.target.value)}
                            placeholder={isCurrentlyConnected ? 'Saved · leave blank to keep' : 'Paste Client Secret'}
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                          />
                        </div>
                        <div>
                          <label htmlFor="qc-pathao-email" className="block font-medium text-[#475569] mb-1">
                            Pathao Account Email
                          </label>
                          <input
                            id="qc-pathao-email"
                            type="email"
                            maxLength={160}
                            value={username}
                            onChange={(e) => setUsername(e.target.value)}
                            placeholder="merchant@yourshop.com"
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                          />
                        </div>
                        <div>
                          <label htmlFor="qc-pathao-pass" className="block font-medium text-[#475569] mb-1">
                            Pathao Password
                          </label>
                          <input
                            id="qc-pathao-pass"
                            type="password"
                            autoComplete="new-password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            placeholder={isCurrentlyConnected ? 'Saved · leave blank to keep' : 'Enter password'}
                            className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-[#E2E8F0] text-[#0F172A]"
                          />
                        </div>
                      </div>

                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            setPathaoAuthMode('token');
                            setError(null);
                          }}
                          className="text-[11px] font-medium text-[#2563EB] hover:underline"
                        >
                          Use API Key &amp; Refresh Token instead
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="qc-courier-token" className="font-medium text-[#475569]">
                      {providerId === 'ncm' ? 'NCM API Token' : 'Upaya API Key'}
                    </label>
                    <button
                      type="button"
                      onClick={() => void handlePasteToken()}
                      className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#2563EB] hover:underline"
                    >
                      <ClipboardPaste className="w-3.5 h-3.5" />
                      <span>Paste</span>
                    </button>
                  </div>
                  <input
                    id="qc-courier-token"
                    type="password"
                    autoComplete="new-password"
                    value={apiToken}
                    onChange={(e) => setApiToken(e.target.value)}
                    placeholder={
                      isCurrentlyConnected
                        ? 'Saved · paste new token to replace'
                        : providerId === 'ncm'
                          ? 'Paste your NCM API Token'
                          : 'Paste your Upaya API Key'
                    }
                    className="w-full min-h-[40px] sm:min-h-[38px] px-3 py-2 rounded-lg bg-white border border-[#E2E8F0] font-mono text-[#0F172A]"
                  />
                  {providerId === 'upaya' && (
                    <p className="text-[11px] text-[#64748B] leading-relaxed">
                      Optional: tracking link format{' '}
                      <span className="font-mono text-[#475569]">delivery.upaya.com.np/track/&lt;ID&gt;</span>
                    </p>
                  )}
                </div>
              )}

              {/* Encryption reassurance */}
              <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                <Lock className="w-3.5 h-3.5 text-[#16A34A] shrink-0" />
                <span>Encrypted before storage and never shown again after saving.</span>
              </div>

              {/* Actions */}
              <div className="pt-1 space-y-2.5">
                <button
                  type="button"
                  disabled={submitting || disconnecting}
                  onClick={() =>
                    void handleConnect(
                      providerId === 'pathao' ? pathaoTargetEnv : 'live',
                      true
                    )
                  }
                  className="w-full inline-flex items-center justify-center gap-2 min-h-[42px] sm:min-h-[40px] px-4 py-2 rounded-lg bg-[#2563EB] text-white text-xs font-semibold hover:bg-[#1D4ED8] disabled:opacity-50"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>
                        {providerId === 'pathao' && pathaoTargetEnv === 'sandbox'
                          ? 'Verifying with Pathao Sandbox (~20s)...'
                          : 'Verifying & connecting...'}
                      </span>
                    </>
                  ) : (
                    <span>
                      {providerId === 'pathao'
                        ? pathaoTargetEnv === 'sandbox'
                          ? 'Verify & Connect Sandbox'
                          : 'Verify & Connect Live'
                        : isCurrentlyConnected
                          ? 'Update & Verify Live Connection'
                          : 'Verify & Connect'}
                    </span>
                  )}
                </button>

                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <button
                    type="button"
                    disabled={submitting || disconnecting}
                    onClick={() => void handleConnect('sandbox', false)}
                    className="text-[#475569] hover:text-[#0F172A] hover:underline disabled:opacity-50"
                  >
                    Try without keys (local demo)
                  </button>

                  {isCurrentlyConnected && (
                    <button
                      type="button"
                      disabled={submitting || disconnecting}
                      onClick={() => void handleDisconnect()}
                      className="inline-flex items-center gap-1 font-medium text-[#DC2626] hover:underline disabled:opacity-50"
                    >
                      <Unlink className="w-3.5 h-3.5" />
                      <span>{disconnecting ? 'Turning off...' : 'Turn off'}</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
