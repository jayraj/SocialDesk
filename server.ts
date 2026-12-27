import 'dotenv/config';
import crypto from 'crypto';
import dns from 'dns/promises';
import net from 'net';
import cookieParser from 'cookie-parser';
import express from 'express';
import type { Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import nodemailer from 'nodemailer';
import { getLocalMediaFilePath, isCloudinaryConfigured } from './server/mediaUpload.ts';
import {
  META_GRAPH_API_VERSION,
  META_GRAPH_BASE_URL,
  clampMetaMessageText,
  formatMetaErrorMessage,
  isSyntheticIgRecipientId,
  isValidMetaRecipientId,
  normalizeMetaRecipientId,
  translateMetaGraphError,
} from './server/metaConfig.ts';
import {
  SESSION_COOKIE_NAME,
  WA_SESSION_COOKIE_NAME,
  bindStoreConnectedPage,
  bindStoreEsewa,
  bindStoreKhalti,
  bindStoreWhatsApp,
  clearSenderCommentId,
  deleteWaOAuthSession,
  getAllStoreConnectedPageEntries,
  getAppUrl,
  getCanonicalDomainSource,
  getStoreCatalogProducts,
  getTrustedOrigins,
  getStoreConnectedPage,
  getStoreConnectedPages,
  getStoreDiagnosticRecord,
  getStoreEsewa,
  getStoreKhalti,
  getStoreTriggerConfig,
  getStoreWhatsApp,
  getWaOAuthSession,
  isAllowedRequestOrigin,
  isLocalRuntimeCacheEnabled,
  isUsingExplicitEncryptionKey,
  peekSenderCommentId,
  registerKnownStore,
  rememberSenderCommentId,
  resolveMetaIgAccountId,
  resolveMetaPageId,
  resolveMetaPageToken,
  resolveMetaPageTokenByEntityId,
  resolveStoreIdByEntityId,
  resolveStoreIdByWaPhoneId,
  resolveWhatsAppCredentials,
  sealConnectedEsewa,
  sealConnectedKhalti,
  sealConnectedWhatsApp,
  setStoreCatalogProducts,
  setStoreDiagnosticRecord,
  setStoreTriggerConfig,
  unbindStoreConnectedPage,
  unbindStoreEsewa,
  unbindStoreKhalti,
  unbindStoreWhatsApp,
  unsealConnectedEsewa,
  unsealConnectedKhalti,
  unsealConnectedWhatsApp,
} from './server/metaOAuth.ts';
import type {
  ConnectedEsewaConfig,
  ConnectedKhaltiConfig,
  ConnectedMetaPage,
  ConnectedWhatsAppAccount,
} from './server/metaOAuth.ts';
import {
  getDataDeletionRecord,
  isValidDeletionCode,
  recordDataDeletion,
} from './server/dataDeletionLedger.ts';
import { registerMediaAndQrRoutes } from './server/routes/mediaRoutes.ts';
import { registerCourierRoutes } from './server/routes/courierRoutes.ts';
import { registerPathaoRoutes } from './server/routes/pathaoRoutes.ts';
import { registerPushRoutes } from './server/routes/pushRoutes.ts';
import { registerCheckoutDraftRoutes } from './server/routes/checkoutDraftRoutes.ts';
import { registerSocialConnectRoutes } from './server/routes/socialConnectRoutes.ts';
import { computeEffectiveShippingFee } from './src/utils/shippingThreshold.ts';
import {
  buildIncomingMessagePushPayload,
  sendStorePushNotification,
} from './server/pushNotifications.ts';
import {
  matchCommentAutoReply,
  resolveProductAndVariantFromComment,
} from './src/utils/commentAutoReply.ts';
import {
  buildInstagramCommentIdentity,
  cleanIgUsername,
  fetchInstagramAccountComments,
  isSelfInstagramComment,
} from './server/utils/instagramComments.ts';
import { fetchMetaConversationsMessages } from './server/utils/metaMessages.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Load Firebase config for Admin ID token verification & Firestore REST lookups
let firebaseProjectId = '';
let firebaseDatabaseId = '(default)';
let firebaseWebApiKey = '';
try {
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
      projectId?: string;
      firestoreDatabaseId?: string;
      apiKey?: string;
    };
    firebaseProjectId = parsed.projectId ?? '';
    firebaseDatabaseId = parsed.firestoreDatabaseId || '(default)';
    firebaseWebApiKey = parsed.apiKey ?? '';
  }
} catch (err) {
  console.error('Failed to read firebase-applet-config.json:', err);
}

const adminApp = firebaseProjectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseProjectId })
  : null;

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

interface DiagnosticEntry {
  at: string;
  status: string;
  detail: string;
}

interface WebhookEventRecord {
  id: string;
  storeId: string;
  channel: 'facebook' | 'instagram' | 'whatsapp';
  sourceType: 'dm' | 'comment';
  sourcePageId?: string;
  sourcePageName?: string;
  sourceIgUsername?: string;
  commentId?: string;
  postId?: string;
  postCaption?: string;
  detectedProductId?: string;
  detectedSku?: string;
  detectedVariant?: string;
  senderId: string;
  senderName: string;
  text: string;
  receivedAt: string;
  autoReplied?: boolean;
  autoReplyText?: string;
  autoReplyMode?: string;
  autoReplyTopic?: string;
  autoReplyError?: string;
  leasedUntil?: number;
  leasedByUid?: string;
}

interface RawRequestWithBody extends Request {
  rawBody?: Buffer;
}

interface EsewaPendingSession {
  storeId: string;
  productId: string;
  productCode: string;
  env: 'sandbox' | 'live';
  totalNum: number;
  totalAmountStr: string;
  expiresAt: number;
  draft: Record<string, unknown>;
}

interface EsewaVerifiedTransaction {
  storeId: string;
  transactionUuid: string;
  refId: string;
  productCode: string;
  totalAmount: number;
  env: 'sandbox' | 'live';
  verifiedAt: number;
  expiresAt: number;
}

interface KhaltiPendingSession {
  storeId: string;
  productId: string;
  env: 'sandbox' | 'live';
  purchaseOrderId: string;
  totalNum: number;
  amountPaisa: number;
  expiresAt: number;
  draft: Record<string, unknown>;
}

interface KhaltiVerifiedTransaction {
  storeId: string;
  pidx: string;
  transactionId: string;
  totalAmountPaisa: number;
  totalAmount: number;
  env: 'sandbox' | 'live';
  verifiedAt: number;
  expiresAt: number;
}

const recentWebhookEventsByStore = new Map<string, WebhookEventRecord[]>();
const pendingWebhookEventsByStore = new Map<string, WebhookEventRecord[]>();
const lastDiagnosticByStore = new Map<string, DiagnosticEntry>();
const processedEventIds = new Set<string>();
const processedEventTimestamps = new Map<string, number>();
const EVENT_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
const EVENT_DEDUP_MAX_SIZE = 5000;
const webhookQueueStats = {
  receivedBatches: 0,
  processedEvents: 0,
  duplicateEventsSkipped: 0,
  asyncErrorCount: 0,
  inFlightBatches: 0,
  lastEventAt: null as string | null,
  lastAsyncErrorAt: null as string | null,
  lastAsyncErrorSummary: null as string | null,
};

function markWebhookEventSeen(dedupKey: string): boolean {
  const now = Date.now();
  const prev = processedEventTimestamps.get(dedupKey);
  if (typeof prev === 'number' && now - prev < EVENT_DEDUP_TTL_MS) {
    webhookQueueStats.duplicateEventsSkipped += 1;
    return true;
  }
  processedEventTimestamps.set(dedupKey, now);
  processedEventIds.add(dedupKey);
  if (processedEventTimestamps.size > EVENT_DEDUP_MAX_SIZE) {
    const oldestKey = processedEventTimestamps.keys().next().value;
    if (oldestKey) {
      processedEventTimestamps.delete(oldestKey);
      processedEventIds.delete(oldestKey);
    }
  }
  return false;
}
const ackedSyncCommentIds = new Set<string>();
const metaPostCaptionCache = new Map<string, { caption: string; expiresAt: number }>();
const staffMembershipCache = new Map<string, { allowed: boolean; expiresAt: number }>();
const aiRateWindowByStore = new Map<
  string,
  { minuteStart: number; minuteCount: number; dayKey: string; dayCount: number }
>();
const tempSocialMediaStore = new Map<
  string,
  { buf: Buffer; mime: string; expiresAt: number }
>();
let globalVerifyDiagnostic: DiagnosticEntry | null = null;

function rememberMetaPostCaption(postId: string | undefined, caption: string | undefined): void {
  const cleanId = (postId ?? '').trim();
  const cleanCap = (caption ?? '').trim().slice(0, 600);
  if (!cleanId || !cleanCap) return;
  if (metaPostCaptionCache.size >= 1000) {
    const oldest = metaPostCaptionCache.keys().next().value;
    if (oldest) metaPostCaptionCache.delete(oldest);
  }
  metaPostCaptionCache.set(cleanId, {
    caption: cleanCap,
    expiresAt: Date.now() + 6 * 60 * 60 * 1000,
  });
}

async function resolveMetaPostCaption(postId: string | undefined, pageToken: string): Promise<string> {
  const cleanId = (postId ?? '').trim();
  if (!cleanId) return '';
  const cached = metaPostCaptionCache.get(cleanId);
  if (cached) {
    if (cached.expiresAt > Date.now()) return cached.caption;
    metaPostCaptionCache.delete(cleanId);
  }
  if (!pageToken || !/^[a-zA-Z0-9_-]+$/.test(cleanId)) return '';
  try {
    const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(cleanId)}`);
    url.searchParams.set('fields', 'message,caption,description');
    url.searchParams.set('access_token', pageToken);
    const resp = await fetch(url.toString());
    if (!resp.ok) return '';
    const json = (await resp.json()) as {
      message?: string;
      caption?: string;
      description?: string;
    };
    const caption = (json.message || json.caption || json.description || '').trim().slice(0, 600);
    if (caption) rememberMetaPostCaption(cleanId, caption);
    return caption;
  } catch {
    return '';
  }
}

function recordStoreDiagnostic(storeId: string, status: string, detail: string): void {
  const entry: DiagnosticEntry = {
    at: new Date().toISOString(),
    status,
    detail,
  };
  lastDiagnosticByStore.set(storeId, entry);
  setStoreDiagnosticRecord(storeId, entry);
}

function clearStoreDiagnostic(storeId: string): void {
  lastDiagnosticByStore.delete(storeId);
  setStoreDiagnosticRecord(storeId, {
    at: new Date().toISOString(),
    status: 'idle',
    detail: '',
  });
}

function getStoreDiagnostic(storeId: string): DiagnosticEntry | null {
  const mem = lastDiagnosticByStore.get(storeId);
  if (mem && mem.detail) return mem;
  const persisted = getStoreDiagnosticRecord(storeId);
  if (persisted && persisted.detail) return persisted;
  return null;
}

function pushStoreWebhookEvent(normalized: WebhookEventRecord): void {
  const recentList = recentWebhookEventsByStore.get(normalized.storeId) ?? [];
  recentList.unshift(normalized);
  if (recentList.length > 25) {
    recentList.pop();
  }
  recentWebhookEventsByStore.set(normalized.storeId, recentList);

  const pendingList = pendingWebhookEventsByStore.get(normalized.storeId) ?? [];
  pendingList.push(normalized);
  if (pendingList.length > 50) {
    pendingList.shift();
  }
  pendingWebhookEventsByStore.set(normalized.storeId, pendingList);

  if (!normalized.autoReplied) {
    void sendStorePushNotification(
      normalized.storeId,
      buildIncomingMessagePushPayload({
        channel: normalized.channel,
        sourceType: normalized.sourceType,
        senderName: normalized.senderName,
        text: normalized.text,
      })
    ).catch((err) => {
      console.warn('[WebPush] Inbound event push warning:', err);
    });
  }
}

function checkStoreAiRateLimit(storeId: string): {
  allowed: boolean;
  retryAfterSec?: number;
  reason?: string;
} {
  const now = Date.now();
  const dayKey = new Date(now).toISOString().slice(0, 10);
  const existing = aiRateWindowByStore.get(storeId) ?? {
    minuteStart: now,
    minuteCount: 0,
    dayKey,
    dayCount: 0,
  };
  if (now - existing.minuteStart >= 60_000) {
    existing.minuteStart = now;
    existing.minuteCount = 0;
  }
  if (existing.dayKey !== dayKey) {
    existing.dayKey = dayKey;
    existing.dayCount = 0;
  }
  const minuteLimit = Math.max(
    1,
    Math.min(120, Math.round(Number(process.env.AI_MINUTE_DRAFT_LIMIT_PER_STORE) || 15))
  );
  const dailyLimit = Math.max(
    1,
    Math.min(5000, Math.round(Number(process.env.AI_DAILY_DRAFT_LIMIT_PER_STORE) || 100))
  );
  if (existing.minuteCount >= minuteLimit) {
    const retryAfterSec = Math.max(1, Math.ceil((existing.minuteStart + 60_000 - now) / 1000));
    aiRateWindowByStore.set(storeId, existing);
    return {
      allowed: false,
      retryAfterSec,
      reason: `AI draft rate limit reached for this store (${minuteLimit}/min). Please retry in ${retryAfterSec}s.`,
    };
  }
  if (existing.dayCount >= dailyLimit) {
    aiRateWindowByStore.set(storeId, existing);
    return {
      allowed: false,
      reason: `Daily AI draft quota reached for this store (${dailyLimit}/day).`,
    };
  }
  existing.minuteCount += 1;
  existing.dayCount += 1;
  aiRateWindowByStore.set(storeId, existing);
  return { allowed: true };
}

function parseMetaCatalogPrice(rawPrice: unknown): number {
  if (typeof rawPrice === 'number' && Number.isFinite(rawPrice)) {
    return Math.max(0, rawPrice);
  }
  if (typeof rawPrice === 'string') {
    const cleaned = rawPrice.replace(/[^0-9.]/g, '');
    const parsed = Number.parseFloat(cleaned);
    return Number.isFinite(parsed) ? Math.max(0, parsed) : 0;
  }
  return 0;
}

function normalizeSecretEnv(raw: string | undefined, varName?: string): string {
  let val = (raw ?? '').trim();
  if (varName && val.startsWith(`${varName}=`)) {
    val = val.slice(varName.length + 1).trim();
  }
  if (
    (val.startsWith('"') && val.endsWith('"')) ||
    (val.startsWith("'") && val.endsWith("'"))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.trim().toLowerCase();
  if (net.isIPv4(clean)) {
    const parts = clean.split('.').map(Number);
    if (parts[0] === 0 || parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 169 && parts[1] === 254) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
    if (parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127) return true;
    if (parts[0] >= 224) return true;
    return false;
  }
  if (net.isIPv6(clean)) {
    if (
      clean === '::' ||
      clean === '::1' ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe80:') ||
      clean.startsWith('::ffff:127.') ||
      clean.startsWith('::ffff:10.') ||
      clean.startsWith('::ffff:192.168.') ||
      clean.startsWith('::ffff:169.254.')
    ) {
      return true;
    }
    return false;
  }
  return true;
}

function isPrivatePreviewHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.includes('ais-dev-')
  );
}

function detectImageFormatFromBytes(
  buf: Buffer
): { mime: string; ext: 'jpg' | 'png' | 'webp' | 'gif' } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (
    buf[0] === 0x47 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x38
  ) {
    return { mime: 'image/gif', ext: 'gif' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

async function fetchExternalImageSafely(
  rawUrl: string
): Promise<{ buf: Buffer; mime: string; ext: 'jpg' | 'png' | 'webp' | 'gif' } | null> {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (isPrivatePreviewHost(parsed.hostname)) return null;
    const records = await dns.lookup(parsed.hostname, { all: true });
    if (records.length === 0 || records.some((r) => isPrivateIpAddress(r.address))) {
      return null;
    }
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const arrBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (buf.length === 0 || buf.length > 6 * 1024 * 1024) return null;
    const detected = detectImageFormatFromBytes(buf);
    if (!detected) return null;
    return { buf, mime: detected.mime, ext: detected.ext };
  } catch {
    return null;
  }
}

async function lookupMetaSenderName(
  senderId: string,
  channel: 'facebook' | 'instagram',
  entityId?: string,
  commentId?: string
): Promise<string> {
  const fallback =
    channel === 'instagram'
      ? `Instagram Shopper (${senderId.slice(-4)})`
      : `Facebook Shopper (${senderId.slice(-4)})`;
  const pageToken = resolveMetaPageTokenByEntityId(entityId, channel);
  if (!pageToken || !/^[a-zA-Z0-9_-]+$/.test(senderId)) {
    return fallback;
  }
  const pickFbName = (data: { name?: string; first_name?: string; last_name?: string }): string => {
    const full = typeof data.name === 'string' ? data.name.trim() : '';
    if (full) return full.slice(0, 90);
    const composed = `${data.first_name ?? ''} ${data.last_name ?? ''}`.trim();
    return composed ? composed.slice(0, 90) : '';
  };
  try {
    if (channel === 'instagram') {
      for (const fields of ['name,username', 'username']) {
        const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(senderId)}`);
        url.searchParams.set('fields', fields);
        url.searchParams.set('access_token', pageToken);
        const resp = await fetch(url.toString());
        if (resp.ok) {
          const data = (await resp.json()) as { name?: string; username?: string };
          if (typeof data.name === 'string' && data.name.trim()) {
            return data.name.trim().slice(0, 90);
          }
          if (typeof data.username === 'string' && data.username.trim()) {
            return `@${data.username.replace(/^@/, '').trim().slice(0, 75)}`;
          }
        }
      }
    } else {
      for (const fields of ['first_name,last_name,name', 'name']) {
        const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(senderId)}`);
        url.searchParams.set('fields', fields);
        url.searchParams.set('access_token', pageToken);
        const resp = await fetch(url.toString());
        if (resp.ok) {
          const data = (await resp.json()) as {
            name?: string;
            first_name?: string;
            last_name?: string;
          };
          const resolved = pickFbName(data);
          if (resolved) return resolved;
        }
      }
      if (commentId && /^[a-zA-Z0-9_-]+$/.test(commentId) && commentId !== senderId) {
        const cUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(commentId)}`);
        cUrl.searchParams.set('fields', 'from{id,name}');
        cUrl.searchParams.set('access_token', pageToken);
        const cRes = await fetch(cUrl.toString());
        if (cRes.ok) {
          const cData = (await cRes.json()) as { from?: { name?: string } };
          if (typeof cData.from?.name === 'string' && cData.from.name.trim()) {
            return cData.from.name.trim().slice(0, 90);
          }
        }
      }
    }

    const convPageId =
      channel === 'instagram'
        ? resolveMetaPageId(undefined, entityId, 'instagram') || entityId
        : entityId;
    if (convPageId && /^[a-zA-Z0-9_-]+$/.test(convPageId)) {
      const platform = channel === 'instagram' ? 'instagram' : 'messenger';
      const participantFields =
        channel === 'instagram' ? 'participants{id,name,username}' : 'participants';
      for (const withUserFilter of [true, false]) {
        const convUrl = new URL(
          `${META_GRAPH_BASE_URL}/${encodeURIComponent(convPageId)}/conversations`
        );
        convUrl.searchParams.set('platform', platform);
        if (withUserFilter) {
          convUrl.searchParams.set('user_id', senderId);
        } else {
          convUrl.searchParams.set('limit', '15');
        }
        convUrl.searchParams.set('fields', participantFields);
        convUrl.searchParams.set('access_token', pageToken);
        const convRes = await fetch(convUrl.toString());
        if (!convRes.ok) continue;
        const convJson = (await convRes.json()) as {
          data?: Array<{
            participants?: { data?: Array<{ id?: string; name?: string; username?: string }> };
          }>;
        };
        for (const conv of convJson.data ?? []) {
          const match = conv.participants?.data?.find((p) => p.id === senderId);
          if (!match) continue;
          if (typeof match.name === 'string' && match.name.trim()) {
            return match.name.trim().slice(0, 90);
          }
          if (typeof match.username === 'string' && match.username.trim()) {
            return `@${match.username.replace(/^@/, '').trim().slice(0, 75)}`;
          }
        }
      }
    }
  } catch {
    // Non-fatal fallback
  }
  return fallback;
}

async function dispatchMetaGraphMessage(params: {
  pageToken: string;
  channel: 'facebook' | 'instagram';
  pageId?: string;
  recipientId?: string;
  commentId?: string;
  text: string;
  imageUrl?: string | null;
}): Promise<{
  ok: boolean;
  statusCode: number;
  errorCode?: number;
  error?: string;
  messageId?: string | null;
  imageAttached?: boolean;
  imageNotice?: string;
}> {
  const endpointNode = params.pageId?.trim() ? encodeURIComponent(params.pageId.trim()) : 'me';
  const url = new URL(`${META_GRAPH_BASE_URL}/${endpointNode}/messages`);
  url.searchParams.set('access_token', params.pageToken);
  const isCommentReply = Boolean(params.commentId?.trim());
  const cleanRecipientId = normalizeMetaRecipientId(params.recipientId);
  if (!isCommentReply && !isValidMetaRecipientId(cleanRecipientId)) {
    const translated = translateMetaGraphError({
      code: 100,
      message: 'Param recipient[id] must be a valid ID string',
      isCommentReply: false,
    });
    return {
      ok: false,
      statusCode: 400,
      errorCode: 100,
      error: formatMetaErrorMessage(translated),
    };
  }
  const clampedText = clampMetaMessageText(params.text, params.channel, 'dm');
  const recipientObj = isCommentReply
    ? { comment_id: params.commentId!.trim() }
    : { id: cleanRecipientId };
  const payloadBody = isCommentReply
    ? {
        recipient: recipientObj,
        message: { text: clampedText },
      }
    : {
        messaging_type: 'RESPONSE',
        recipient: recipientObj,
        message: { text: clampedText },
      };

  const metaResp = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payloadBody),
  });
  const metaData = (await metaResp.json()) as {
    message_id?: string;
    error?: { code?: number; error_subcode?: number; message?: string };
  };
  if (!metaResp.ok || metaData.error) {
    const metaErr = metaData.error;
    console.warn(
      `[Meta Send] ${params.channel} ${isCommentReply ? 'private_reply' : 'dm'} failed (node=${endpointNode}, http=${metaResp.status}, code=${metaErr?.code ?? 'n/a'}, subcode=${metaErr?.error_subcode ?? 'n/a'}): ${metaErr?.message ?? 'unknown'}`
    );
    const translated = translateMetaGraphError(
      {
        code: metaErr?.code,
        error_subcode: metaErr?.error_subcode,
        message: metaErr?.message,
        isCommentReply,
      },
      'Meta Graph API rejected outbound message.'
    );
    return {
      ok: false,
      statusCode: translated.category === 'rate_limited' ? 429 : 502,
      errorCode: translated.code ?? undefined,
      error: formatMetaErrorMessage(translated),
    };
  }

  let imageAttached = false;
  let imageNotice: string | undefined;
  if (params.imageUrl && cleanRecipientId && !isCommentReply) {
    try {
      const imgResp = await fetch(url.toString(), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messaging_type: 'RESPONSE',
          recipient: { id: cleanRecipientId },
          message: {
            attachment: {
              type: 'image',
              payload: {
                url: params.imageUrl,
                is_reusable: true,
              },
            },
          },
        }),
      });
      const imgData = (await imgResp.json()) as { error?: { message?: string } };
      if (imgResp.ok) {
        imageAttached = true;
      } else {
        imageNotice =
          imgData.error?.message ||
          'QR image attachment skipped by Meta; payment link sent in text.';
      }
    } catch {
      imageNotice =
        'QR image attachment could not be fetched by Meta; payment link sent in text.';
    }
  }

  return {
    ok: true,
    statusCode: 200,
    messageId: metaData.message_id ?? null,
    imageAttached,
    imageNotice,
  };
}

async function dispatchMetaPublicCommentReply(params: {
  pageToken: string;
  channel: 'facebook' | 'instagram';
  commentId: string;
  text: string;
}): Promise<{
  ok: boolean;
  statusCode: number;
  commentReplyId?: string | null;
  error?: string;
}> {
  const edge = params.channel === 'instagram' ? 'replies' : 'comments';
  const url = new URL(
    `${META_GRAPH_BASE_URL}/${encodeURIComponent(params.commentId.trim())}/${edge}`
  );
  const clampedText = clampMetaMessageText(params.text, params.channel, 'comment');
  url.searchParams.set('access_token', params.pageToken);
  if (params.channel === 'instagram') {
    // Meta Graph API v21.0 documents `message` as a query parameter for POST /{ig-comment-id}/replies
    url.searchParams.set('message', clampedText);
  }
  const resp = await fetch(
    url.toString(),
    params.channel === 'instagram'
      ? { method: 'POST' }
      : {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: clampedText }),
        }
  );
  const data = (await resp.json()) as {
    id?: string;
    error?: { code?: number; error_subcode?: number; message?: string };
  };
  if (!resp.ok || data.error) {
    const metaErr = data.error;
    console.warn(
      `[Meta Send] ${params.channel} public_comment failed (http=${resp.status}, code=${metaErr?.code ?? 'n/a'}, subcode=${metaErr?.error_subcode ?? 'n/a'}): ${metaErr?.message ?? 'unknown'}`
    );
    const translated = translateMetaGraphError(
      {
        code: metaErr?.code,
        error_subcode: metaErr?.error_subcode,
        message: metaErr?.message,
        isCommentReply: true,
      },
      'Meta Graph API rejected public comment reply.'
    );
    return {
      ok: false,
      statusCode: translated.category === 'rate_limited' ? 429 : 502,
      error: formatMetaErrorMessage(translated),
    };
  }
  return {
    ok: true,
    statusCode: 200,
    commentReplyId: data.id ?? null,
  };
}

async function dispatchWhatsAppMessage(params: {
  phoneNumberId: string;
  accessToken: string;
  recipientPhone: string;
  text: string;
  imageUrl?: string | null;
}): Promise<{
  ok: boolean;
  statusCode: number;
  messageId?: string | null;
  imageAttached?: boolean;
  imageNotice?: string;
  error?: string;
}> {
  const digits = params.recipientPhone.replace(/^wa:/i, '').replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 18) {
    return {
      ok: false,
      statusCode: 400,
      error: 'Invalid WhatsApp recipient phone number.',
    };
  }
  const endpoint = `${META_GRAPH_BASE_URL}/${encodeURIComponent(
    params.phoneNumberId.trim()
  )}/messages`;
  const resp = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${params.accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: digits,
      type: 'text',
      text: {
        preview_url: false,
        body: params.text.trim().slice(0, 4096),
      },
    }),
  });
  const data = (await resp.json()) as {
    messages?: Array<{ id?: string }>;
    error?: { code?: number; message?: string };
  };
  if (!resp.ok || data.error) {
    const waErr = data.error as
      | { code?: number; error_subcode?: number; message?: string }
      | undefined;
    const translated = translateMetaGraphError(
      {
        code: waErr?.code,
        error_subcode: waErr?.error_subcode,
        message: waErr?.message,
        isCommentReply: false,
      },
      'WhatsApp Cloud API rejected outbound message.'
    );
    return {
      ok: false,
      statusCode: translated.category === 'rate_limited' ? 429 : 502,
      error: formatMetaErrorMessage(translated),
    };
  }
  let imageAttached = false;
  let imageNotice: string | undefined;
  if (params.imageUrl) {
    try {
      const imgRes = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: digits,
          type: 'image',
          image: {
            link: params.imageUrl,
          },
        }),
      });
      const imgData = (await imgRes.json()) as { error?: { message?: string } };
      if (imgRes.ok && !imgData.error) {
        imageAttached = true;
      } else {
        imageNotice =
          imgData.error?.message ||
          'QR image attachment skipped by WhatsApp; payment link sent in text.';
      }
    } catch {
      imageNotice =
        'QR image attachment could not be fetched by WhatsApp; payment link sent in text.';
    }
  }
  return {
    ok: true,
    statusCode: 200,
    messageId: data.messages?.[0]?.id ?? null,
    imageAttached,
    imageNotice,
  };
}

async function subscribePageToMetaWebhooks(
  pageToken: string
): Promise<{ ok: boolean; error?: string }> {
  try {
    const subUrl = new URL(`${META_GRAPH_BASE_URL}/me/subscribed_apps`);
    subUrl.searchParams.set('access_token', pageToken);
    subUrl.searchParams.set('subscribed_fields', 'messages,messaging_postbacks,feed');
    const resp = await fetch(subUrl.toString(), { method: 'POST' });
    const data = (await resp.json()) as { success?: boolean; error?: { message?: string } };
    if (!resp.ok || data.error) {
      return {
        ok: false,
        error: data.error?.message || 'Meta rejected Page subscription request.',
      };
    }
    return { ok: Boolean(data.success) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to subscribe Page.',
    };
  }
}

async function subscribeWabaToMetaWebhooks(
  wabaId: string,
  accessToken: string
): Promise<{ ok: boolean; error?: string }> {
  if (!wabaId || !accessToken) {
    return { ok: false, error: 'Missing WABA ID for webhook subscription.' };
  }
  try {
    const resp = await fetch(
      `${META_GRAPH_BASE_URL}/${encodeURIComponent(wabaId)}/subscribed_apps`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      }
    );
    const data = (await resp.json()) as { success?: boolean; error?: { message?: string } };
    if (!resp.ok || data.error) {
      return {
        ok: false,
        error: data.error?.message || 'Meta rejected WhatsApp webhook subscription.',
      };
    }
    return { ok: Boolean(data.success) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to subscribe WhatsApp WABA.',
    };
  }
}

async function verifySellerSession(req: Request): Promise<{
  uid: string;
  idToken: string;
  email?: string;
} | null> {
  if (!adminApp) return null;
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) return null;
  try {
    const decoded = await getAuth(adminApp).verifyIdToken(token);
    if (!decoded.email_verified) {
      return null;
    }
    return {
      uid: decoded.uid,
      idToken: token,
      email: typeof decoded.email === 'string' ? decoded.email.trim().toLowerCase() : undefined,
    };
  } catch {
    return null;
  }
}

async function isStoreMemberViaUserToken(
  uid: string,
  storeId: string,
  idToken: string
): Promise<boolean> {
  if (!firebaseProjectId) return false;
  const cacheKey = `${storeId}:${uid}`;
  const cached = staffMembershipCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.allowed;
  }
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseProjectId
    )}/databases/${encodeURIComponent(
      firebaseDatabaseId
    )}/documents/stores/${encodeURIComponent(storeId)}/members/${encodeURIComponent(uid)}`;
    const resp = await fetch(url, {
      headers: {
        Authorization: `Bearer ${idToken}`,
        ...(firebaseWebApiKey ? { 'x-goog-api-key': firebaseWebApiKey } : {}),
      },
    });
    const allowed = resp.ok;
    staffMembershipCache.set(cacheKey, {
      allowed,
      expiresAt: Date.now() + (allowed ? 30_000 : 5_000),
    });
    return allowed;
  } catch {
    return false;
  }
}

async function verifyStoreAccess(
  req: Request,
  rawStoreId: unknown,
  requireOwner = false
): Promise<
  | { ok: true; uid: string; storeId: string; role: 'owner' | 'sales_rep'; email?: string }
  | { ok: false; status: number; error: string }
> {
  const session = await verifySellerSession(req);
  if (!session) {
    return { ok: false, status: 401, error: 'Authentication required.' };
  }
  const candidate =
    typeof rawStoreId === 'string' && rawStoreId.trim() ? rawStoreId.trim() : session.uid;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(candidate)) {
    return { ok: false, status: 400, error: 'Invalid storeId.' };
  }
  if (candidate === session.uid) {
    registerKnownStore(candidate);
    return {
      ok: true,
      uid: session.uid,
      storeId: candidate,
      role: 'owner',
      email: session.email,
    };
  }
  if (requireOwner) {
    return { ok: false, status: 403, error: 'Only the shop owner can perform this action.' };
  }
  const isMember = await isStoreMemberViaUserToken(session.uid, candidate, session.idToken);
  if (!isMember) {
    return { ok: false, status: 403, error: 'You do not have access to this store workspace.' };
  }
  registerKnownStore(candidate);
  return {
    ok: true,
    uid: session.uid,
    storeId: candidate,
    role: 'sales_rep',
    email: session.email,
  };
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.urlencoded({ extended: false, limit: '256kb' }));
  app.use(
    express.json({
      limit: '8mb',
      verify: (req: RawRequestWithBody, _res, buf) => {
        req.rawBody = buf;
      },
    })
  );

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  app.get('/api/health/readiness', (_req: Request, res: Response) => {
    const appUrl = getAppUrl();
    const domainSource = getCanonicalDomainSource();
    const isHttps = appUrl.startsWith('https://');
    const trustedOrigins = getTrustedOrigins();
    const metaAppIdConfigured = Boolean(normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID'));
    const metaAppSecretConfigured = Boolean(
      normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET')
    );
    const metaVerifyTokenConfigured = Boolean(
      normalizeSecretEnv(process.env['META_WEBHOOK_VERIFY_TOKEN'], 'META_WEBHOOK_VERIFY_TOKEN')
    );
    const metaEncryptionKeyConfigured = Boolean(
      normalizeSecretEnv(process.env['META_TOKEN_ENCRYPTION_KEY'], 'META_TOKEN_ENCRYPTION_KEY')
    );
    const cloudinaryConfigured = isCloudinaryConfigured();
    const localRuntimeCacheEnabled = isLocalRuntimeCacheEnabled();
    const explicitEncryptionKey = isUsingExplicitEncryptionKey();
    const geminiConfigured = Boolean(process.env['GEMINI_API_KEY']?.trim());
    const coreReady =
      metaAppIdConfigured && metaAppSecretConfigured && metaVerifyTokenConfigured && isHttps;

    res.json({
      ok: true,
      checkedAt: new Date().toISOString(),
      coreReady,
      appUrl,
      domainSource,
      isHttps,
      trustedOriginCount: trustedOrigins.length,
      metaGraphApiVersion: META_GRAPH_API_VERSION,
      cloudinaryConfigured,
      mediaStorageMode: cloudinaryConfigured ? 'cloudinary' : 'local_disk',
      runtimeCacheMode: localRuntimeCacheEnabled ? 'local_atomic_cache' : 'stateless_memory',
      explicitEncryptionKey,
      oauthCallbackUrl: `${appUrl}/auth/callback`,
      webhookCallbackUrl: `${appUrl}/api/webhooks/meta`,
      dataDeletionCallbackUrl: `${appUrl}/api/meta/data-deletion`,
      checks: {
        httpsCanonical: isHttps,
        metaAppIdConfigured,
        metaAppSecretConfigured,
        metaVerifyTokenConfigured,
        metaEncryptionKeyConfigured,
        webhookSignatureEnforced: metaAppSecretConfigured,
        geminiConfigured,
        cloudinaryConfigured,
      },
      webhookQueue: { ...webhookQueueStats },
      lastWebhookVerify: globalVerifyDiagnostic,
    });
  });

  // Mount modular routes (unified Meta Apps OAuth, Media/QR, Pathao Courier)
  registerSocialConnectRoutes(app, {
    verifyStoreAccess,
    normalizeSecretEnv,
    subscribePageToMetaWebhooks,
    subscribeWabaToMetaWebhooks,
    recordStoreDiagnostic,
    clearStoreDiagnostic,
    getStoreDiagnostic,
  });
  registerMediaAndQrRoutes(app, { verifyStoreAccess, getAppUrl });
  registerPathaoRoutes(app, { verifyStoreAccess });
  registerCourierRoutes(app, { verifyStoreAccess });
  registerPushRoutes(app, { verifyStoreAccess });
  registerCheckoutDraftRoutes(app, { verifyStoreAccess });

  // WhatsApp direct credentials & status routes
  app.get('/api/whatsapp/status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { uid, storeId, role } = access;
    const creds = resolveWhatsAppCredentials(storeId);
    const bound = getStoreWhatsApp(storeId);
    const appId = normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID');
    const appSecret = normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET');
    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME] as string | undefined;
    const waSession = getWaOAuthSession(waSessionId);
    const validWaSession =
      waSession && waSession.uid === uid && waSession.storeId === storeId ? waSession : null;
    res.json({
      connected: Boolean(creds),
      phoneNumberId: creds?.phoneNumberId ?? '',
      wabaId: creds?.wabaId ?? '',
      displayPhone: creds?.displayPhone ?? '',
      verifiedName: creds?.verifiedName ?? '',
      usingEnvFallback: false,
      envFallbackBlockedBySaasGuard: false,
      waOAuthConfigured: Boolean(appId && appSecret),
      usingWaConfigId: false,
      sessionConnected: Boolean(validWaSession),
      availablePhones: validWaSession
        ? validWaSession.phones.map((p) => ({
            phoneNumberId: p.phoneNumberId,
            wabaId: p.wabaId,
            wabaName: p.wabaName || '',
            displayPhone: p.displayPhone,
            verifiedName: p.verifiedName,
          }))
        : [],
      sealedConnection: bound && role === 'owner' ? sealConnectedWhatsApp(bound) || null : null,
      webhookUrl: `${getAppUrl()}/api/webhooks/whatsapp`,
    });
  });

  app.post('/api/whatsapp/connect', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      phoneNumberId?: unknown;
      wabaId?: unknown;
      accessToken?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const phoneNumberId =
      typeof body?.phoneNumberId === 'string' ? body.phoneNumberId.trim() : '';
    const wabaId = typeof body?.wabaId === 'string' ? body.wabaId.trim().slice(0, 64) : '';
    const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
    if (!/^\d{5,40}$/.test(phoneNumberId)) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid numeric WhatsApp Phone Number ID from Meta Developer Console.',
      });
      return;
    }
    if (!accessToken || accessToken.length < 20) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid WhatsApp Cloud API System User / Permanent Access Token.',
      });
      return;
    }
    try {
      const verifyUrl = new URL(
        `${META_GRAPH_BASE_URL}/${encodeURIComponent(phoneNumberId)}`
      );
      verifyUrl.searchParams.set('fields', 'display_phone_number,verified_name');
      const waRes = await fetch(verifyUrl.toString(), {
        headers: {
          Authorization: `Bearer ${accessToken}`,
        },
      });
      const waData = (await waRes.json()) as {
        display_phone_number?: string;
        verified_name?: string;
        error?: { message?: string };
      };
      if (!waRes.ok || waData.error) {
        res.status(502).json({
          ok: false,
          error:
            waData.error?.message ||
            'Meta rejected this WhatsApp Phone Number ID or Access Token.',
        });
        return;
      }
      const account: ConnectedWhatsAppAccount = {
        phoneNumberId,
        wabaId,
        displayPhone: String(waData.display_phone_number || phoneNumberId).slice(0, 40),
        verifiedName: String(waData.verified_name || 'WhatsApp Business').slice(0, 120),
        accessToken,
      };
      bindStoreWhatsApp(storeId, account);
      if (wabaId) {
        await subscribeWabaToMetaWebhooks(wabaId, accessToken);
      }
      res.json({
        ok: true,
        phoneNumberId: account.phoneNumberId,
        wabaId: account.wabaId,
        displayPhone: account.displayPhone,
        verifiedName: account.verifiedName,
        sealedConnection: sealConnectedWhatsApp(account) || null,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'Failed to verify WhatsApp credentials with Meta.',
      });
    }
  });

  app.post('/api/whatsapp/hydrate', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; sealedToken?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const sealedToken = typeof body?.sealedToken === 'string' ? body.sealedToken.trim() : '';
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: 'Missing sealed WhatsApp connection token.' });
      return;
    }
    const account = unsealConnectedWhatsApp(sealedToken);
    if (!account) {
      res.status(400).json({
        ok: false,
        keyMismatch: true,
        error:
          'Saved WhatsApp credentials could not be unlocked on this server. Re-connect WhatsApp in Store Setup & Channels.',
      });
      return;
    }
    bindStoreWhatsApp(storeId, account);
    res.json({
      ok: true,
      phoneNumberId: account.phoneNumberId,
      wabaId: account.wabaId,
      displayPhone: account.displayPhone,
      verifiedName: account.verifiedName,
    });
  });

  app.post('/api/whatsapp/disconnect', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME] as string | undefined;
    deleteWaOAuthSession(waSessionId);
    unbindStoreWhatsApp(access.storeId);
    res.clearCookie(WA_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  // eSewa payment gateway routes
  const ESEWA_SANDBOX_PRODUCT_CODE = 'EPAYTEST';
  const ESEWA_SANDBOX_SECRET_KEY = '8gBm/:&EnhH.1/q';
  const ESEWA_FORM_ENDPOINTS: Record<'sandbox' | 'live', string> = {
    sandbox: 'https://rc-epay.esewa.com.np/api/epay/main/v2/form',
    live: 'https://epay.esewa.com.np/api/epay/main/v2/form',
  };
  const ESEWA_STATUS_ENDPOINTS: Record<'sandbox' | 'live', string[]> = {
    sandbox: [
      'https://rc-epay.esewa.com.np/api/epay/transaction/status/',
      'https://rc.esewa.com.np/api/epay/transaction/status/',
    ],
    live: [
      'https://epay.esewa.com.np/api/epay/transaction/status/',
      'https://esewa.com.np/api/epay/transaction/status/',
    ],
  };

  const resolveCheckoutReturnOrigin = (req: Request): string => {
    const rawForwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
    const rawHost = rawForwardedHost || String(req.headers.host || '').split(',')[0].trim();
    const rawProto = String(req.headers['x-forwarded-proto'] || '')
      .split(',')[0]
      .trim()
      .toLowerCase();
    const isLoopbackHost = (host: string) =>
      /^(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?$/i.test(host.trim());
    const derivedProto =
      rawProto === 'http' || rawProto === 'https'
        ? rawProto
        : rawHost && isLoopbackHost(rawHost)
          ? 'http'
          : 'https';
    const derivedOrigin = rawHost ? `${derivedProto}://${rawHost}` : '';
    const extractOrigin = (raw: string | undefined): string => {
      if (!raw || typeof raw !== 'string') return '';
      try {
        const parsed = new URL(raw.trim());
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
        return parsed.origin;
      } catch {
        return '';
      }
    };
    const reqOrigin =
      extractOrigin(typeof req.headers.origin === 'string' ? req.headers.origin : undefined) ||
      extractOrigin(typeof req.headers.referer === 'string' ? req.headers.referer : undefined);
    if (reqOrigin) {
      try {
        const parsed = new URL(reqOrigin);
        const host = parsed.hostname.toLowerCase();
        const isTrustedCloudHost =
          parsed.protocol === 'https:' &&
          (host.endsWith('.run.app') ||
            host.endsWith('.web.app') ||
            host.endsWith('.firebaseapp.com'));
        const isLocalOrigin = host === 'localhost' || host === '127.0.0.1';
        if (
          isAllowedRequestOrigin(reqOrigin) ||
          (derivedOrigin && reqOrigin === derivedOrigin) ||
          isTrustedCloudHost ||
          isLocalOrigin
        ) {
          return reqOrigin;
        }
      } catch {
        // Fallback below
      }
    }
    return derivedOrigin || getAppUrl();
  };

  const esewaPendingSessions = new Map<string, EsewaPendingSession>();
  const esewaVerifiedTransactions = new Map<string, EsewaVerifiedTransaction>();

  const formatEsewaCents = (cents: number): string => {
    const clean = Math.max(0, Math.round(cents));
    if (clean % 100 === 0) return String(clean / 100);
    return (clean / 100).toFixed(2).replace(/0$/, '');
  };
  const parseEsewaAmountNum = (raw: unknown): number => {
    const cleaned = String(raw ?? '').replace(/,/g, '').trim();
    const num = Number.parseFloat(cleaned);
    return Number.isFinite(num) ? num : NaN;
  };
  const formatAmountForQuery = (val: number): string =>
    formatEsewaCents(Math.round(val * 100));

  const decodeFirestoreRestValue = (val: unknown): unknown => {
    if (!val || typeof val !== 'object') return undefined;
    const obj = val as Record<string, unknown>;
    if ('stringValue' in obj) return String(obj.stringValue ?? '');
    if ('booleanValue' in obj) return Boolean(obj.booleanValue);
    if ('integerValue' in obj) return Number(obj.integerValue ?? 0);
    if ('doubleValue' in obj) return Number(obj.doubleValue ?? 0);
    if ('nullValue' in obj) return null;
    if ('arrayValue' in obj) {
      const arr = (obj.arrayValue as { values?: unknown[] } | undefined)?.values ?? [];
      return arr.map((item) => decodeFirestoreRestValue(item));
    }
    if ('mapValue' in obj) {
      const fields = (obj.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields ?? {};
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFirestoreRestValue(v);
      }
      return out;
    }
    return undefined;
  };

  const fetchPublicFirestoreDoc = async (
    docPath: string
  ): Promise<Record<string, unknown> | null> => {
    if (!firebaseProjectId) return null;
    try {
      const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
        firebaseProjectId
      )}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents/${docPath}`;
      const resp = await fetch(url, {
        headers: firebaseWebApiKey ? { 'x-goog-api-key': firebaseWebApiKey } : undefined,
        signal: AbortSignal.timeout(8000),
      });
      if (!resp.ok) return null;
      const json = (await resp.json()) as { fields?: Record<string, unknown> };
      if (!json.fields) return null;
      const decoded: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(json.fields)) {
        decoded[k] = decodeFirestoreRestValue(v);
      }
      return decoded;
    } catch {
      return null;
    }
  };

  const verifyEsewaStatusServerToServer = async (params: {
    env: 'sandbox' | 'live';
    productCode: string;
    totalAmount: number;
    transactionUuid: string;
  }): Promise<{
    verified: boolean;
    status: string;
    refId: string;
    totalAmount: number;
    error?: string;
  }> => {
    const endpoints = ESEWA_STATUS_ENDPOINTS[params.env];
    let lastError = 'Could not reach eSewa verification server.';
    for (const base of endpoints) {
      const url = new URL(base);
      url.searchParams.set('product_code', params.productCode);
      url.searchParams.set('total_amount', formatAmountForQuery(params.totalAmount));
      url.searchParams.set('transaction_uuid', params.transactionUuid);
      try {
        const resp = await fetch(url.toString(), {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8000),
        });
        const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
        if (!resp.ok) {
          lastError =
            String(json.error_message || '') || `eSewa status check returned HTTP ${resp.status}.`;
          if (resp.status >= 500 || resp.status === 404) {
            continue;
          }
          return {
            verified: false,
            status: String(json.status || 'ERROR'),
            refId: '',
            totalAmount: 0,
            error: lastError,
          };
        }
        const remoteStatus = String(json.status || '').trim().toUpperCase();
        const remoteAmount = parseEsewaAmountNum(json.total_amount);
        const remoteCode = String(json.product_code || params.productCode).trim();
        const refId = String(json.ref_id || json.transaction_code || '').trim();
        const amountMatches =
          Number.isFinite(remoteAmount) && Math.abs(remoteAmount - params.totalAmount) < 0.02;
        const codeMatches = remoteCode === params.productCode;
        const verified = remoteStatus === 'COMPLETE' && amountMatches && codeMatches;
        return {
          verified,
          status: remoteStatus || 'UNKNOWN',
          refId,
          totalAmount: Number.isFinite(remoteAmount) ? remoteAmount : params.totalAmount,
          ...(verified
            ? {}
            : {
                error:
                  remoteStatus !== 'COMPLETE'
                    ? `eSewa transaction status is ${remoteStatus || 'NOT COMPLETE'}.`
                    : 'eSewa transaction amount or merchant code mismatch.',
              }),
        };
      } catch (err) {
        lastError =
          err instanceof Error
            ? `Could not reach eSewa verification server (${new URL(base).hostname}): ${err.message}`
            : 'Could not reach eSewa verification server.';
      }
    }
    return {
      verified: false,
      status: 'UNREACHABLE',
      refId: '',
      totalAmount: 0,
      error:
        params.env === 'sandbox'
          ? `eSewa Sandbox (${new URL(endpoints[0]).hostname}) timed out from this server. Their sandbox may be down or blocking cloud server IPs.`
          : lastError,
    };
  };

  app.get('/api/esewa/status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStoreEsewa(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? 'sandbox',
      productCode: cfg?.productCode ?? '',
    });
  });

  app.post('/api/esewa/connect', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      useSandboxPreset?: unknown;
      env?: unknown;
      productCode?: unknown;
      secretKey?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const usePreset = Boolean(body?.useSandboxPreset);
    const env: 'sandbox' | 'live' = !usePreset && body?.env === 'live' ? 'live' : 'sandbox';
    let productCode =
      typeof body?.productCode === 'string' ? body.productCode.trim().slice(0, 80) : '';
    let secretKey = typeof body?.secretKey === 'string' ? body.secretKey.trim() : '';
    if (
      usePreset ||
      (env === 'sandbox' && productCode === ESEWA_SANDBOX_PRODUCT_CODE && !secretKey)
    ) {
      productCode = ESEWA_SANDBOX_PRODUCT_CODE;
      secretKey = ESEWA_SANDBOX_SECRET_KEY;
    }
    if (!secretKey) {
      const existing = getStoreEsewa(storeId);
      if (existing && existing.productCode === productCode) {
        secretKey = existing.secretKey;
      }
    }
    if (!productCode || !/^[a-zA-Z0-9_-]{2,80}$/.test(productCode)) {
      res.status(400).json({
        ok: false,
        error: 'Enter a valid eSewa Merchant / Product Code (e.g. EPAYTEST for Sandbox).',
      });
      return;
    }
    if (!secretKey || secretKey.length < 6 || secretKey.length > 256) {
      res.status(400).json({
        ok: false,
        error: 'Enter your eSewa merchant Secret Key.',
      });
      return;
    }
    const cfg: ConnectedEsewaConfig = { env, productCode, secretKey };
    bindStoreEsewa(storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      productCode: cfg.productCode,
      sealedConnection: sealConnectedEsewa(cfg) || null,
    });
  });

  app.post('/api/esewa/hydrate', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      sealedToken?: unknown;
      productCode?: unknown;
      env?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealedToken = typeof body?.sealedToken === 'string' ? body.sealedToken.trim() : '';
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: 'Missing sealed eSewa gateway config.' });
      return;
    }
    let cfg = unsealConnectedEsewa(sealedToken);
    let reSealedConnection: string | null = null;
    if (!cfg) {
      const reqProductCode =
        typeof body?.productCode === 'string' ? body.productCode.trim() : '';
      const reqEnv = body?.env === 'live' ? 'live' : 'sandbox';
      if (reqEnv === 'sandbox' && reqProductCode === ESEWA_SANDBOX_PRODUCT_CODE) {
        cfg = {
          env: 'sandbox',
          productCode: ESEWA_SANDBOX_PRODUCT_CODE,
          secretKey: ESEWA_SANDBOX_SECRET_KEY,
        };
        reSealedConnection = sealConnectedEsewa(cfg) || null;
      } else {
        const storefrontDoc = await fetchPublicFirestoreDoc(
          `stores/${encodeURIComponent(access.storeId)}/public/storefront`
        ).catch(() => null);
        const publicCode =
          typeof storefrontDoc?.esewaProductCode === 'string'
            ? storefrontDoc.esewaProductCode.trim()
            : '';
        if (
          storefrontDoc?.esewaEnabled === true &&
          storefrontDoc?.esewaEnv !== 'live' &&
          (!publicCode || publicCode === ESEWA_SANDBOX_PRODUCT_CODE)
        ) {
          cfg = {
            env: 'sandbox',
            productCode: ESEWA_SANDBOX_PRODUCT_CODE,
            secretKey: ESEWA_SANDBOX_SECRET_KEY,
          };
          reSealedConnection = sealConnectedEsewa(cfg) || null;
        }
      }
    }
    if (!cfg) {
      res.json({
        ok: false,
        configured: false,
        keyMismatch: true,
        error: 'Saved eSewa credentials could not be unlocked. Re-save your eSewa settings.',
      });
      return;
    }
    bindStoreEsewa(access.storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      productCode: cfg.productCode,
      ...(reSealedConnection ? { sealedConnection: reSealedConnection } : {}),
    });
  });

  app.post('/api/esewa/disconnect', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStoreEsewa(access.storeId);
    res.json({ ok: true });
  });

  app.post('/api/esewa/initiate', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
      res.status(400).json({ ok: false, error: 'Invalid store or product identifier.' });
      return;
    }
    const qty = Math.max(1, Math.min(100, Math.round(Number(body?.qty) || 1)));
    const deliveryZone =
      body?.deliveryZone === 'outside_valley' || body?.deliveryZone === 'pickup'
        ? body.deliveryZone
        : 'inside_valley';
    const customerName =
      typeof body?.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
    const customerPhone =
      typeof body?.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 32) : '';
    const shippingAddressRaw =
      typeof body?.shippingAddress === 'string' ? body.shippingAddress.trim().slice(0, 300) : '';
    const selectedVariant =
      typeof body?.selectedVariant === 'string' ? body.selectedVariant.trim().slice(0, 80) : '';
    const conversationId =
      typeof body?.conversationId === 'string' ? body.conversationId.trim().slice(0, 128) : '';
    const channel =
      body?.channel === 'facebook' ||
      body?.channel === 'instagram' ||
      body?.channel === 'whatsapp'
        ? body.channel
        : 'web';
    if (!customerName || customerPhone.length < 3) {
      res.status(400).json({ ok: false, error: 'Please enter your name and phone number.' });
      return;
    }
    if (deliveryZone !== 'pickup' && !shippingAddressRaw) {
      res.status(400).json({ ok: false, error: 'Please enter your delivery address.' });
      return;
    }
    const [storefrontDoc, productDoc] = await Promise.all([
      fetchPublicFirestoreDoc(`stores/${encodeURIComponent(storeId)}/public/storefront`),
      fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`
      ),
    ]);
    if (!storefrontDoc || !productDoc) {
      res.status(404).json({ ok: false, error: 'Product or store checkout info not found.' });
      return;
    }
    if (storefrontDoc.esewaEnabled !== true) {
      res.status(400).json({ ok: false, error: 'eSewa checkout is not enabled for this shop.' });
      return;
    }
    const active = productDoc.active !== false;
    const stock = Math.max(0, Math.round(Number(productDoc.stock ?? 0)));
    if (!active || stock <= 0) {
      res.status(400).json({ ok: false, error: 'This product is currently out of stock.' });
      return;
    }
    if (qty > stock) {
      res.status(400).json({ ok: false, error: `Only ${stock} unit(s) available in stock.` });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    const publicEnv = storefrontDoc.esewaEnv === 'live' ? 'live' : 'sandbox';
    const publicCode =
      typeof storefrontDoc.esewaProductCode === 'string'
        ? storefrontDoc.esewaProductCode.trim()
        : '';
    if (
      !esewaCfg &&
      publicEnv === 'sandbox' &&
      (!publicCode || publicCode === ESEWA_SANDBOX_PRODUCT_CODE)
    ) {
      esewaCfg = {
        env: 'sandbox',
        productCode: ESEWA_SANDBOX_PRODUCT_CODE,
        secretKey: ESEWA_SANDBOX_SECRET_KEY,
      };
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        error: 'eSewa live gateway needs activation by the shop owner in Store Setup.',
      });
      return;
    }
    const unitPrice = Math.max(0, Number(productDoc.price ?? 0));
    const insideFee = Math.max(0, Number(storefrontDoc.shippingFee ?? 0));
    const outsideFee = Math.max(
      0,
      Number(storefrontDoc.outsideValleyShippingFee ?? storefrontDoc.shippingFee ?? 0)
    );
    const shippingCalc = computeEffectiveShippingFee({
      deliveryZone: deliveryZone as 'inside_valley' | 'outside_valley' | 'pickup',
      insideFee,
      outsideFee,
      subtotal: unitPrice * qty,
      freeShippingThreshold: Number(storefrontDoc.freeShippingThreshold ?? 0),
    });
    const shippingFee = shippingCalc.effectiveFee;
    const amountCents = Math.round(unitPrice * qty * 100);
    const deliveryCents = Math.round(shippingFee * 100);
    const totalCents = amountCents + deliveryCents;
    if (totalCents <= 0) {
      res.status(400).json({ ok: false, error: 'Order total must be greater than zero for eSewa.' });
      return;
    }
    const amountStr = formatEsewaCents(amountCents);
    const deliveryStr = formatEsewaCents(deliveryCents);
    const totalAmountStr = formatEsewaCents(totalCents);
    const totalNum = totalCents / 100;
    const transactionUuid = `ESW-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const signedFieldNames = 'total_amount,transaction_uuid,product_code';
    const message = `total_amount=${totalAmountStr},transaction_uuid=${transactionUuid},product_code=${esewaCfg.productCode}`;
    const signature = crypto
      .createHmac('sha256', esewaCfg.secretKey)
      .update(message)
      .digest('base64');
    const safeBaseOrigin = resolveCheckoutReturnOrigin(req);
    const returnBase = `${safeBaseOrigin.replace(/\/+$/, '')}/buy/${encodeURIComponent(storeId)}/${encodeURIComponent(productId)}`;
    const successUrl = `${returnBase}?esewa=success`;
    const failureUrl = `${returnBase}?esewa=failure&tx=${encodeURIComponent(transactionUuid)}`;
    const now = Date.now();
    for (const [k, s] of esewaPendingSessions.entries()) {
      if (s.expiresAt <= now) esewaPendingSessions.delete(k);
    }
    if (esewaPendingSessions.size >= 2000) {
      const oldest = esewaPendingSessions.keys().next().value;
      if (oldest) esewaPendingSessions.delete(oldest);
    }
    const shopLoc =
      typeof storefrontDoc.shopLocation === 'string' ? storefrontDoc.shopLocation.trim() : '';
    const resolvedAddress =
      deliveryZone === 'pickup'
        ? shippingAddressRaw || `Store Pickup (${shopLoc || 'Shop Counter'})`
        : shippingAddressRaw;
    esewaPendingSessions.set(transactionUuid, {
      storeId,
      productId,
      productCode: esewaCfg.productCode,
      env: esewaCfg.env,
      totalNum,
      totalAmountStr,
      expiresAt: now + 60 * 60 * 1000,
      draft: {
        productId,
        productName:
          typeof productDoc.name === 'string' && productDoc.name.trim()
            ? productDoc.name.trim().slice(0, 120)
            : 'Product',
        ...(typeof productDoc.sku === 'string' && productDoc.sku.trim()
          ? { productSku: productDoc.sku.trim().slice(0, 40) }
          : {}),
        ...(selectedVariant ? { selectedVariant } : {}),
        qty,
        unitPrice,
        shippingFee,
        total: totalNum,
        currency:
          typeof storefrontDoc.currency === 'string' && storefrontDoc.currency.trim()
            ? storefrontDoc.currency.trim()
            : 'NPR',
        deliveryZone,
        customerName,
        customerPhone,
        shippingAddress: resolvedAddress,
        ...(conversationId ? { conversationId } : {}),
        channel,
      },
    });
    res.json({
      ok: true,
      transactionUuid,
      env: esewaCfg.env,
      formUrl: ESEWA_FORM_ENDPOINTS[esewaCfg.env],
      fields: {
        amount: amountStr,
        tax_amount: '0',
        product_service_charge: '0',
        product_delivery_charge: deliveryStr,
        total_amount: totalAmountStr,
        transaction_uuid: transactionUuid,
        product_code: esewaCfg.productCode,
        success_url: successUrl,
        failure_url: failureUrl,
        signed_field_names: signedFieldNames,
        signature,
      },
    });
  });

  app.post('/api/esewa/verify', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const encodedData = typeof body?.data === 'string' ? body.data.trim() : '';
    const fallbackTx =
      typeof body?.transactionUuid === 'string' ? body.transactionUuid.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId)) {
      res.status(400).json({ ok: false, verified: false, error: 'Invalid store identifier.' });
      return;
    }
    if (!encodedData || encodedData.length > 8000) {
      res.status(400).json({ ok: false, verified: false, error: 'Missing eSewa response payload.' });
      return;
    }
    let decoded: Record<string, unknown>;
    try {
      const jsonText = Buffer.from(encodedData, 'base64').toString('utf8');
      decoded = JSON.parse(jsonText) as Record<string, unknown>;
    } catch {
      res.status(400).json({ ok: false, verified: false, error: 'Invalid Base64 eSewa response.' });
      return;
    }
    const txUuid = String(decoded.transaction_uuid || fallbackTx || '').trim();
    const productCode = String(decoded.product_code || '').trim();
    const statusStr = String(decoded.status || '').trim().toUpperCase();
    const decodedTotal = parseEsewaAmountNum(decoded.total_amount);
    const decodedRef = String(decoded.transaction_code || '').trim();
    const signedFieldsRaw = String(decoded.signed_field_names || '');
    const signatureRaw = String(decoded.signature || '').trim();
    if (!txUuid || !productCode || !Number.isFinite(decodedTotal)) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Incomplete eSewa payment callback fields.',
      });
      return;
    }
    const pending = esewaPendingSessions.get(txUuid);
    if (pending && pending.storeId !== storeId) {
      res.status(403).json({
        ok: false,
        verified: false,
        error: 'Transaction does not belong to this storefront.',
      });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    if (!esewaCfg) {
      const storefrontDoc = await fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/public/storefront`
      );
      if (
        storefrontDoc?.esewaEnabled === true &&
        storefrontDoc?.esewaEnv !== 'live' &&
        productCode === ESEWA_SANDBOX_PRODUCT_CODE
      ) {
        esewaCfg = {
          env: 'sandbox',
          productCode: ESEWA_SANDBOX_PRODUCT_CODE,
          secretKey: ESEWA_SANDBOX_SECRET_KEY,
        };
      }
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Store eSewa gateway secret is not loaded on the server.',
      });
      return;
    }
    if (productCode !== esewaCfg.productCode) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'eSewa merchant product code mismatch.',
      });
      return;
    }
    if (signedFieldsRaw && signatureRaw) {
      const fieldNames = signedFieldsRaw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const sigMessage = fieldNames
        .map((name) => `${name}=${String(decoded[name] ?? '')}`)
        .join(',');
      const expectedSig = crypto
        .createHmac('sha256', esewaCfg.secretKey)
        .update(sigMessage)
        .digest('base64');
      const a = Buffer.from(expectedSig, 'utf8');
      const b = Buffer.from(signatureRaw, 'utf8');
      if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
        res.status(400).json({
          ok: false,
          verified: false,
          error: 'eSewa callback signature verification failed.',
        });
        return;
      }
    }
    if (statusStr !== 'COMPLETE') {
      res.status(400).json({
        ok: false,
        verified: false,
        error: `eSewa payment did not complete (status: ${statusStr || 'UNKNOWN'}).`,
      });
      return;
    }
    const expectedTotal = pending ? pending.totalNum : decodedTotal;
    if (Math.abs(decodedTotal - expectedTotal) >= 0.02) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Paid amount does not match expected checkout total.',
      });
      return;
    }
    const statusCheck = await verifyEsewaStatusServerToServer({
      env: pending?.env ?? esewaCfg.env,
      productCode: esewaCfg.productCode,
      totalAmount: expectedTotal,
      transactionUuid: txUuid,
    });
    if (!statusCheck.verified) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: statusCheck.error || 'eSewa transaction could not be verified.',
      });
      return;
    }
    const verifiedRef = statusCheck.refId || decodedRef || txUuid;
    const now = Date.now();
    if (esewaVerifiedTransactions.size >= 5000) {
      const oldest = esewaVerifiedTransactions.keys().next().value;
      if (oldest) esewaVerifiedTransactions.delete(oldest);
    }
    esewaVerifiedTransactions.set(txUuid, {
      storeId,
      transactionUuid: txUuid,
      refId: verifiedRef,
      productCode: esewaCfg.productCode,
      totalAmount: expectedTotal,
      env: pending?.env ?? esewaCfg.env,
      verifiedAt: now,
      expiresAt: now + 24 * 60 * 60 * 1000,
    });
    res.json({
      ok: true,
      verified: true,
      transactionUuid: txUuid,
      transactionCode: verifiedRef,
      totalAmount: expectedTotal,
      env: pending?.env ?? esewaCfg.env,
      draft: pending?.draft ?? null,
    });
  });

  app.post('/api/esewa/check-status', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, verified: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const txUuid =
      typeof body?.transactionUuid === 'string' ? body.transactionUuid.trim().slice(0, 120) : '';
    const totalNum = Number(body?.total ?? 0);
    if (!txUuid || !Number.isFinite(totalNum) || totalNum <= 0) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Valid transaction UUID and amount are required to verify eSewa payment.',
      });
      return;
    }
    const cached = esewaVerifiedTransactions.get(txUuid);
    if (
      cached &&
      cached.expiresAt > Date.now() &&
      cached.storeId === storeId &&
      Math.abs(cached.totalAmount - totalNum) < 0.02
    ) {
      res.json({
        ok: true,
        verified: true,
        refId: cached.refId,
        totalAmount: cached.totalAmount,
        status: 'COMPLETE',
      });
      return;
    }
    let esewaCfg = getStoreEsewa(storeId);
    const reqCode = typeof body?.productCode === 'string' ? body.productCode.trim() : '';
    if (!esewaCfg && reqCode === ESEWA_SANDBOX_PRODUCT_CODE) {
      esewaCfg = {
        env: 'sandbox',
        productCode: ESEWA_SANDBOX_PRODUCT_CODE,
        secretKey: ESEWA_SANDBOX_SECRET_KEY,
      };
    }
    if (!esewaCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'eSewa gateway credentials are not loaded on the server.',
      });
      return;
    }
    const statusCheck = await verifyEsewaStatusServerToServer({
      env: esewaCfg.env,
      productCode: esewaCfg.productCode,
      totalAmount: totalNum,
      transactionUuid: txUuid,
    });
    if (!statusCheck.verified) {
      res.json({
        ok: false,
        verified: false,
        status: statusCheck.status,
        error: statusCheck.error || 'Payment not confirmed as COMPLETE by eSewa.',
      });
      return;
    }
    esewaVerifiedTransactions.set(txUuid, {
      storeId,
      transactionUuid: txUuid,
      refId: statusCheck.refId || txUuid,
      productCode: esewaCfg.productCode,
      totalAmount: totalNum,
      env: esewaCfg.env,
      verifiedAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    res.json({
      ok: true,
      verified: true,
      refId: statusCheck.refId || txUuid,
      totalAmount: statusCheck.totalAmount,
      status: 'COMPLETE',
    });
  });

  // Khalti payment gateway routes
  const KHALTI_INITIATE_ENDPOINTS: Record<'sandbox' | 'live', string> = {
    sandbox: 'https://dev.khalti.com/api/v2/epayment/initiate/',
    live: 'https://khalti.com/api/v2/epayment/initiate/',
  };
  const KHALTI_LOOKUP_ENDPOINTS: Record<'sandbox' | 'live', string> = {
    sandbox: 'https://dev.khalti.com/api/v2/epayment/lookup/',
    live: 'https://khalti.com/api/v2/epayment/lookup/',
  };
  const khaltiPendingSessions = new Map<string, KhaltiPendingSession>();
  const khaltiVerifiedTransactions = new Map<string, KhaltiVerifiedTransaction>();

  const cleanupKhaltiCaches = () => {
    const now = Date.now();
    for (const [key, entry] of khaltiPendingSessions.entries()) {
      if (entry.expiresAt <= now) khaltiPendingSessions.delete(key);
    }
    for (const [key, entry] of khaltiVerifiedTransactions.entries()) {
      if (entry.expiresAt <= now) khaltiVerifiedTransactions.delete(key);
    }
    if (khaltiPendingSessions.size > 2000) {
      const firstKey = khaltiPendingSessions.keys().next().value;
      if (firstKey) khaltiPendingSessions.delete(firstKey);
    }
    if (khaltiVerifiedTransactions.size > 2000) {
      const firstKey = khaltiVerifiedTransactions.keys().next().value;
      if (firstKey) khaltiVerifiedTransactions.delete(firstKey);
    }
  };

  const isAllowedKhaltiPaymentUrl = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:') return false;
      const host = parsed.hostname.toLowerCase();
      return host === 'khalti.com' || host.endsWith('.khalti.com');
    } catch {
      return false;
    }
  };

  const verifyKhaltiLookupServerToServer = async (params: {
    env: 'sandbox' | 'live';
    secretKey: string;
    pidx: string;
    expectedPaisa?: number;
  }): Promise<{
    verified: boolean;
    status: string;
    transactionId: string;
    totalAmountPaisa: number;
    error?: string;
  }> => {
    const endpoint = KHALTI_LOOKUP_ENDPOINTS[params.env];
    try {
      const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Key ${params.secretKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({ pidx: params.pidx }),
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok) {
        return {
          verified: false,
          status: String(json.status || 'ERROR'),
          transactionId: '',
          totalAmountPaisa: 0,
          error: String(json.detail || '') || `Khalti lookup returned HTTP ${resp.status}.`,
        };
      }
      const statusStr = String(json.status || '').trim();
      const totalPaisa = Math.round(Number(json.total_amount ?? 0));
      const txId = String(json.transaction_id || '').trim();
      if (statusStr !== 'Completed') {
        return {
          verified: false,
          status: statusStr || 'PENDING',
          transactionId: txId,
          totalAmountPaisa: totalPaisa,
          error: statusStr
            ? `Khalti payment status is "${statusStr}".`
            : 'Payment not completed yet.',
        };
      }
      if (params.expectedPaisa !== undefined && Math.abs(totalPaisa - params.expectedPaisa) > 1) {
        return {
          verified: false,
          status: 'AMOUNT_MISMATCH',
          transactionId: txId,
          totalAmountPaisa: totalPaisa,
          error: 'Paid amount does not match the order total.',
        };
      }
      return {
        verified: true,
        status: 'Completed',
        transactionId: txId || params.pidx,
        totalAmountPaisa: totalPaisa,
      };
    } catch (err) {
      return {
        verified: false,
        status: 'NETWORK_ERROR',
        transactionId: '',
        totalAmountPaisa: 0,
        error:
          err instanceof Error
            ? `Could not reach Khalti verification server: ${err.message}`
            : 'Could not reach Khalti verification server.',
      };
    }
  };

  app.get('/api/khalti/status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const cfg = getStoreKhalti(access.storeId);
    res.json({
      configured: Boolean(cfg),
      env: cfg?.env ?? 'sandbox',
      publicKey: cfg?.publicKey ?? '',
      merchantId: cfg?.merchantId ?? '',
    });
  });

  app.post('/api/khalti/connect', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const env: 'sandbox' | 'live' = body?.env === 'live' ? 'live' : 'sandbox';
    const publicKey =
      typeof body?.publicKey === 'string' ? body.publicKey.trim().slice(0, 120) : '';
    const merchantId =
      typeof body?.merchantId === 'string' ? body.merchantId.trim().slice(0, 80) : '';
    let secretKey = typeof body?.secretKey === 'string' ? body.secretKey.trim() : '';
    if (!secretKey) {
      const existing = getStoreKhalti(storeId);
      if (existing && existing.env === env) {
        secretKey = existing.secretKey;
      }
    }
    if (!secretKey || secretKey.length < 10 || secretKey.length > 256) {
      res.status(400).json({
        ok: false,
        error:
          env === 'sandbox'
            ? 'Enter your Khalti Sandbox Live Secret Key from test-admin.khalti.com.'
            : 'Enter your Khalti Live Secret Key from admin.khalti.com.',
      });
      return;
    }
    const cfg: ConnectedKhaltiConfig = {
      env,
      publicKey,
      merchantId,
      secretKey,
    };
    bindStoreKhalti(storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      publicKey: cfg.publicKey,
      merchantId: cfg.merchantId,
      sealedConnection: sealConnectedKhalti(cfg) || null,
    });
  });

  app.post('/api/khalti/hydrate', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; sealedToken?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const sealedToken = typeof body?.sealedToken === 'string' ? body.sealedToken.trim() : '';
    if (!sealedToken) {
      res.status(400).json({ ok: false, error: 'Missing sealed Khalti gateway config.' });
      return;
    }
    const cfg = unsealConnectedKhalti(sealedToken);
    if (!cfg) {
      res.json({
        ok: false,
        configured: false,
        keyMismatch: true,
        error: 'Saved Khalti credentials could not be unlocked. Re-save your Khalti settings.',
      });
      return;
    }
    bindStoreKhalti(access.storeId, cfg);
    res.json({
      ok: true,
      configured: true,
      env: cfg.env,
      publicKey: cfg.publicKey,
      merchantId: cfg.merchantId,
    });
  });

  app.post('/api/khalti/disconnect', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Forbidden origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    unbindStoreKhalti(access.storeId);
    res.json({ ok: true });
  });

  app.post('/api/khalti/initiate', async (req: Request, res: Response) => {
    cleanupKhaltiCaches();
    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const productId = typeof body?.productId === 'string' ? body.productId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !/^[a-zA-Z0-9_-]{1,128}$/.test(productId)) {
      res.status(400).json({ ok: false, error: 'Invalid store or product identifier.' });
      return;
    }
    const qty = Math.max(1, Math.min(100, Math.round(Number(body?.qty) || 1)));
    const deliveryZone =
      body?.deliveryZone === 'outside_valley' || body?.deliveryZone === 'pickup'
        ? body.deliveryZone
        : 'inside_valley';
    const customerName =
      typeof body?.customerName === 'string' ? body.customerName.trim().slice(0, 100) : '';
    const customerPhone =
      typeof body?.customerPhone === 'string' ? body.customerPhone.trim().slice(0, 32) : '';
    const customerEmail =
      typeof body?.customerEmail === 'string' ? body.customerEmail.trim().slice(0, 120) : '';
    const shippingAddressRaw =
      typeof body?.shippingAddress === 'string' ? body.shippingAddress.trim().slice(0, 300) : '';
    const selectedVariant =
      typeof body?.selectedVariant === 'string' ? body.selectedVariant.trim().slice(0, 80) : '';
    const conversationId =
      typeof body?.conversationId === 'string' ? body.conversationId.trim().slice(0, 128) : '';
    const channel =
      body?.channel === 'facebook' ||
      body?.channel === 'instagram' ||
      body?.channel === 'whatsapp'
        ? body.channel
        : 'web';
    if (!customerName || customerPhone.length < 3) {
      res.status(400).json({ ok: false, error: 'Please enter your name and phone number.' });
      return;
    }
    if (deliveryZone !== 'pickup' && !shippingAddressRaw) {
      res.status(400).json({ ok: false, error: 'Please enter your delivery address.' });
      return;
    }
    const [storefrontDoc, productDoc] = await Promise.all([
      fetchPublicFirestoreDoc(`stores/${encodeURIComponent(storeId)}/public/storefront`),
      fetchPublicFirestoreDoc(
        `stores/${encodeURIComponent(storeId)}/products/${encodeURIComponent(productId)}`
      ),
    ]);
    if (!storefrontDoc || !productDoc) {
      res.status(404).json({ ok: false, error: 'Product or store checkout info not found.' });
      return;
    }
    if (storefrontDoc.khaltiEnabled !== true) {
      res.status(400).json({ ok: false, error: 'Khalti checkout is not enabled for this shop.' });
      return;
    }
    const active = productDoc.active !== false;
    const stock = Math.max(0, Math.round(Number(productDoc.stock ?? 0)));
    if (!active || stock <= 0) {
      res.status(400).json({ ok: false, error: 'This product is currently out of stock.' });
      return;
    }
    if (qty > stock) {
      res.status(400).json({ ok: false, error: `Only ${stock} unit(s) available in stock.` });
      return;
    }
    const khaltiCfg = getStoreKhalti(storeId);
    if (!khaltiCfg) {
      res.status(400).json({
        ok: false,
        error: 'Khalti gateway needs activation by the shop owner in Channels & Integrations.',
      });
      return;
    }
    const unitPrice = Math.max(0, Number(productDoc.price ?? 0));
    const insideFee = Math.max(0, Number(storefrontDoc.shippingFee ?? 0));
    const outsideFee = Math.max(
      0,
      Number(storefrontDoc.outsideValleyShippingFee ?? storefrontDoc.shippingFee ?? 0)
    );
    const shippingCalc = computeEffectiveShippingFee({
      deliveryZone: deliveryZone as 'inside_valley' | 'outside_valley' | 'pickup',
      insideFee,
      outsideFee,
      subtotal: unitPrice * qty,
      freeShippingThreshold: Number(storefrontDoc.freeShippingThreshold ?? 0),
    });
    const shippingFee = shippingCalc.effectiveFee;
    const totalCents = Math.round(unitPrice * qty * 100) + Math.round(shippingFee * 100);
    if (totalCents < 1000) {
      res.status(400).json({
        ok: false,
        error: 'Khalti requires a minimum order total of NPR 10.00.',
      });
      return;
    }
    const totalNum = totalCents / 100;
    const purchaseOrderId = `KHT-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const productName = String(productDoc.name || 'Order Item').trim().slice(0, 120);
    const productSku =
      typeof productDoc.sku === 'string' ? productDoc.sku.trim().slice(0, 40) : undefined;
    const currency = String(storefrontDoc.currency || 'NPR');
    const safeBaseOrigin = resolveCheckoutReturnOrigin(req);
    const returnUrlObj = new URL(
      `/buy/${encodeURIComponent(storeId)}/${encodeURIComponent(productId)}`,
      safeBaseOrigin
    );
    returnUrlObj.searchParams.set('khalti', 'return');
    if (selectedVariant) returnUrlObj.searchParams.set('v', selectedVariant);
    if (conversationId) returnUrlObj.searchParams.set('c', conversationId);
    if (channel && channel !== 'web') returnUrlObj.searchParams.set('ch', channel);
    const payload = {
      return_url: returnUrlObj.toString(),
      website_url: safeBaseOrigin,
      amount: totalCents,
      purchase_order_id: purchaseOrderId,
      purchase_order_name: selectedVariant ? `${productName} (${selectedVariant})` : productName,
      customer_info: {
        name: customerName,
        phone: customerPhone,
        ...(customerEmail && customerEmail.includes('@') ? { email: customerEmail } : {}),
      },
    };
    try {
      const resp = await fetch(KHALTI_INITIATE_ENDPOINTS[khaltiCfg.env], {
        method: 'POST',
        headers: {
          Authorization: `Key ${khaltiCfg.secretKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(12_000),
      });
      const json = (await resp.json().catch(() => ({}))) as Record<string, unknown>;
      if (!resp.ok || !json.pidx || !json.payment_url) {
        res.status(resp.status >= 400 && resp.status < 500 ? 400 : 502).json({
          ok: false,
          error:
            String(json.detail || '') ||
            'Khalti could not initiate this payment. Check your merchant secret key.',
        });
        return;
      }
      const paymentUrl = String(json.payment_url);
      if (!isAllowedKhaltiPaymentUrl(paymentUrl)) {
        res.status(502).json({
          ok: false,
          error: 'Khalti returned an unexpected payment URL.',
        });
        return;
      }
      const cleanPidx = String(json.pidx).trim().slice(0, 120);
      khaltiPendingSessions.set(cleanPidx, {
        storeId,
        productId,
        env: khaltiCfg.env,
        purchaseOrderId,
        totalNum,
        amountPaisa: totalCents,
        expiresAt: Date.now() + 2 * 60 * 60 * 1000,
        draft: {
          productId,
          productName,
          productSku,
          selectedVariant: selectedVariant || undefined,
          qty,
          unitPrice,
          shippingFee,
          total: totalNum,
          currency,
          deliveryZone,
          customerName,
          customerPhone,
          shippingAddress:
            deliveryZone === 'pickup' ? shippingAddressRaw || 'Store Pickup' : shippingAddressRaw,
          conversationId: conversationId || undefined,
          channel,
        },
      });
      res.json({
        ok: true,
        pidx: cleanPidx,
        paymentUrl,
        env: khaltiCfg.env,
        total: totalNum,
        purchaseOrderId,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error:
          err instanceof Error
            ? `Could not reach Khalti payment server: ${err.message}`
            : 'Could not reach Khalti payment server.',
      });
    }
  });

  app.post('/api/khalti/verify', async (req: Request, res: Response) => {
    cleanupKhaltiCaches();
    const body = req.body as Record<string, unknown>;
    const storeId = typeof body?.storeId === 'string' ? body.storeId.trim() : '';
    const pidx = typeof body?.pidx === 'string' ? body.pidx.trim().slice(0, 120) : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(storeId) || !pidx) {
      res.status(400).json({ ok: false, verified: false, error: 'Missing storeId or Khalti pidx.' });
      return;
    }
    const pending = khaltiPendingSessions.get(pidx);
    if (pending && pending.storeId !== storeId) {
      res.status(403).json({
        ok: false,
        verified: false,
        error: 'Payment session does not belong to this store.',
      });
      return;
    }
    const cached = khaltiVerifiedTransactions.get(pidx);
    if (cached && cached.expiresAt > Date.now() && cached.storeId === storeId) {
      res.json({
        ok: true,
        verified: true,
        pidx: cached.pidx,
        transactionId: cached.transactionId,
        totalAmount: cached.totalAmount,
        env: cached.env,
        status: 'Completed',
        draft: pending?.draft ?? null,
      });
      return;
    }
    const khaltiCfg = getStoreKhalti(storeId);
    if (!khaltiCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Khalti gateway credentials are not loaded on the server.',
      });
      return;
    }
    const lookup = await verifyKhaltiLookupServerToServer({
      env: khaltiCfg.env,
      secretKey: khaltiCfg.secretKey,
      pidx,
      expectedPaisa: pending?.amountPaisa,
    });
    if (!lookup.verified) {
      res.json({
        ok: false,
        verified: false,
        status: lookup.status,
        error: lookup.error || 'Khalti payment was not confirmed as Completed.',
        draft: pending?.draft ?? null,
      });
      return;
    }
    const verifiedTotal = lookup.totalAmountPaisa / 100;
    khaltiVerifiedTransactions.set(pidx, {
      storeId,
      pidx,
      transactionId: lookup.transactionId,
      totalAmountPaisa: lookup.totalAmountPaisa,
      totalAmount: verifiedTotal,
      env: khaltiCfg.env,
      verifiedAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    res.json({
      ok: true,
      verified: true,
      pidx,
      transactionId: lookup.transactionId,
      totalAmount: verifiedTotal,
      env: khaltiCfg.env,
      status: 'Completed',
      draft: pending?.draft ?? null,
    });
  });

  app.post('/api/khalti/check-status', async (req: Request, res: Response) => {
    cleanupKhaltiCaches();
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, verified: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const pidx = typeof body?.pidx === 'string' ? body.pidx.trim().slice(0, 120) : '';
    const totalNum = Number(body?.total);
    if (!pidx || !Number.isFinite(totalNum) || totalNum <= 0) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Valid Khalti pidx and order total are required.',
      });
      return;
    }
    const expectedPaisa = Math.round(totalNum * 100);
    const cached = khaltiVerifiedTransactions.get(pidx);
    if (
      cached &&
      cached.expiresAt > Date.now() &&
      cached.storeId === storeId &&
      Math.abs(cached.totalAmountPaisa - expectedPaisa) <= 1
    ) {
      res.json({
        ok: true,
        verified: true,
        pidx: cached.pidx,
        transactionId: cached.transactionId,
        totalAmount: cached.totalAmount,
        status: 'Completed',
      });
      return;
    }
    const khaltiCfg = getStoreKhalti(storeId);
    if (!khaltiCfg) {
      res.status(400).json({
        ok: false,
        verified: false,
        error: 'Khalti gateway credentials are not loaded on the server.',
      });
      return;
    }
    const lookup = await verifyKhaltiLookupServerToServer({
      env: khaltiCfg.env,
      secretKey: khaltiCfg.secretKey,
      pidx,
      expectedPaisa,
    });
    if (!lookup.verified) {
      res.json({
        ok: false,
        verified: false,
        status: lookup.status,
        error: lookup.error || 'Payment not confirmed as Completed by Khalti.',
      });
      return;
    }
    khaltiVerifiedTransactions.set(pidx, {
      storeId,
      pidx,
      transactionId: lookup.transactionId,
      totalAmountPaisa: lookup.totalAmountPaisa,
      totalAmount: lookup.totalAmountPaisa / 100,
      env: khaltiCfg.env,
      verifiedAt: Date.now(),
      expiresAt: Date.now() + 24 * 60 * 60 * 1000,
    });
    res.json({
      ok: true,
      verified: true,
      pidx,
      transactionId: lookup.transactionId,
      totalAmount: lookup.totalAmountPaisa / 100,
      status: 'Completed',
    });
  });

  // Meta Data Deletion callback
  app.post('/api/meta/data-deletion', (req: Request, res: Response) => {
    const appSecret = normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET');
    const signedRequest =
      typeof req.body?.signed_request === 'string' ? req.body.signed_request : '';
    if (!appSecret || !signedRequest.includes('.')) {
      res.status(400).json({ error: 'Invalid Meta signed_request payload.' });
      return;
    }
    const [encodedSig, payloadPart] = signedRequest.split('.', 2);
    const expectedSig = crypto
      .createHmac('sha256', appSecret)
      .update(payloadPart)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    const actualBuf = Buffer.from(encodedSig, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');
    if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
      res.status(403).json({ error: 'Invalid signed_request signature.' });
      return;
    }
    let metaUserId = '';
    try {
      const padded = payloadPart.replace(/-/g, '+').replace(/_/g, '/');
      const parsed = JSON.parse(Buffer.from(padded, 'base64').toString('utf8')) as {
        user_id?: unknown;
      };
      metaUserId = typeof parsed.user_id === 'string' ? parsed.user_id : '';
    } catch {
      res.status(400).json({ error: 'Malformed signed_request JSON.' });
      return;
    }
    const confirmationCode = `del_${crypto.randomBytes(8).toString('hex')}`;
    let channelDisconnected = false;
    if (metaUserId) {
      const matchedStoreId = resolveStoreIdByEntityId(metaUserId);
      if (matchedStoreId) {
        unbindStoreConnectedPage(matchedStoreId);
        recentWebhookEventsByStore.delete(matchedStoreId);
        pendingWebhookEventsByStore.delete(matchedStoreId);
        lastDiagnosticByStore.delete(matchedStoreId);
        channelDisconnected = true;
      }
    }
    recordDataDeletion({
      confirmationCode,
      status: 'completed',
      requestedAt: new Date().toISOString(),
      scopeSummary: channelDisconnected
        ? 'Connected Meta channel bindings, webhook queues, and cached OAuth sessions were purged.'
        : 'Deletion request logged; no active server-side Meta channel binding matched this user ID.',
      channelDisconnected,
    });
    res.json({
      url: `${getAppUrl()}/data-deletion?code=${encodeURIComponent(confirmationCode)}`,
      confirmation_code: confirmationCode,
    });
  });

  app.get('/api/meta/data-deletion/:code', (req: Request, res: Response) => {
    const code = typeof req.params.code === 'string' ? req.params.code.trim() : '';
    if (!isValidDeletionCode(code)) {
      res.status(400).json({
        ok: false,
        error: 'Invalid confirmation code format. Expected format: del_<hex>.',
      });
      return;
    }
    const record = getDataDeletionRecord(code);
    if (!record) {
      res.status(404).json({
        ok: false,
        error: 'No matching Meta data deletion request was found for that confirmation code.',
      });
      return;
    }
    res.json({
      ok: true,
      record,
    });
  });

  // Channel webhook diagnostics & status
  app.get('/api/channels/webhook-status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const bound = getStoreConnectedPage(storeId);
    const boundPages = getStoreConnectedPages(storeId);
    const waCreds = resolveWhatsAppCredentials(storeId);
    const storeRecent = recentWebhookEventsByStore.get(storeId) ?? [];
    const storeDiagnostic = getStoreDiagnostic(storeId) ?? globalVerifyDiagnostic;
    const brevoKey = normalizeSecretEnv(process.env['BREVO_API_KEY'], 'BREVO_API_KEY');
    const brevoSmtpUser = normalizeSecretEnv(process.env['BREVO_SMTP_USER'], 'BREVO_SMTP_USER');
    const emailDeliveryMode = !brevoKey
      ? 'unconfigured'
      : brevoKey.startsWith('xsmtpsib-')
        ? brevoSmtpUser
          ? 'brevo_smtp'
          : 'needs_smtp_user'
        : 'brevo_api';
    const verifyTokenConfigured = Boolean(
      normalizeSecretEnv(process.env['META_WEBHOOK_VERIFY_TOKEN'], 'META_WEBHOOK_VERIFY_TOKEN')
    );
    const appSecretConfigured = Boolean(
      normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET')
    );
    const appIdConfigured = Boolean(normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID'));
    const encryptionKeyConfigured = Boolean(
      normalizeSecretEnv(process.env['META_TOKEN_ENCRYPTION_KEY'], 'META_TOKEN_ENCRYPTION_KEY')
    );
    res.json({
      metaVerifyTokenConfigured: verifyTokenConfigured,
      metaAppSecretConfigured: appSecretConfigured,
      metaAppIdConfigured: appIdConfigured,
      metaPageTokenConfigured: Boolean(resolveMetaPageToken(storeId)),
      metaOAuthConfigured: appIdConfigured && appSecretConfigured,
      metaEncryptionKeyConfigured: encryptionKeyConfigured,
      metaLoginConfigConfigured: false,
      metaCustomScopesConfigured: false,
      metaFallbackPageTokenConfigured: false,
      waOAuthConfigured: appIdConfigured && appSecretConfigured,
      waEmbeddedConfigConfigured: false,
      singleStoreEnvFallbackEnabled: false,
      envFallbackBlockedBySaasGuard: false,
      metaFallbackBlockedBySaasGuard: false,
      waFallbackBlockedBySaasGuard: false,
      whatsappConfigured: Boolean(waCreds),
      whatsappPhoneNumberId: waCreds?.phoneNumberId ?? '',
      whatsappDisplayPhone: waCreds?.displayPhone ?? '',
      whatsappWebhookPath: '/api/webhooks/whatsapp',
      geminiConfigured: Boolean(process.env['GEMINI_API_KEY']?.trim()),
      emailDeliveryConfigured: Boolean(brevoKey),
      emailDeliveryMode,
      appUrl: getAppUrl(),
      canonicalDomainSource: getCanonicalDomainSource(),
      isHttpsCanonical: getAppUrl().startsWith('https://'),
      trustedOriginCount: getTrustedOrigins().length,
      lastWebhookVerify: globalVerifyDiagnostic,
      connectedStorePage: bound
        ? { pageId: bound.pageId, pageName: bound.pageName, igUsername: bound.igUsername }
        : null,
      connectedStorePages: boundPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername,
      })),
      webhookPath: '/api/webhooks/meta',
      recentEvents: storeRecent.slice(0, 15),
      lastDiagnostic: storeDiagnostic,
    });
  });

  // Team invite email via Brevo API / SMTP
  app.post('/api/team/send-invite-email', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const recipientEmail =
      typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
    const recipientName =
      typeof body?.displayName === 'string' && body.displayName.trim()
        ? body.displayName.trim().slice(0, 80)
        : recipientEmail.split('@')[0] || 'Teammate';
    const storeName =
      typeof body?.storeName === 'string' && body.storeName.trim()
        ? body.storeName.trim().slice(0, 80)
        : 'our store';
    if (!recipientEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipientEmail)) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    const inviteUrl = getAppUrl();
    const brevoKey = normalizeSecretEnv(process.env['BREVO_API_KEY'], 'BREVO_API_KEY');
    if (!brevoKey) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason:
          'Automatic email delivery requires BREVO_API_KEY in Settings → Secrets. Share the invite link or open your email app below.',
      });
      return;
    }
    if (brevoKey.includes('...') || brevoKey.includes('…') || brevoKey.includes('*')) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason:
          'Your BREVO_API_KEY looks like a masked/truncated preview (contains "..." or "*"). In Brevo → SMTP & API → API Keys, click "Generate a new API key" and copy the full xkeysib-... key right when the popup appears.',
      });
      return;
    }
    const rawFromEnv = normalizeSecretEnv(process.env['EMAIL_FROM'], 'EMAIL_FROM');
    const safeStoreName = storeName.replace(/[<>&"']/g, '');
    const safeRecipientName = recipientName.replace(/[<>&"']/g, '');
    const emailSubject = `You're invited to join ${safeStoreName} on SocialDesk AI`;
    const textBody = [
      `Hi ${recipientName},`,
      '',
      `You have been invited to join ${storeName} as a Salesperson on SocialDesk AI.`,
      '',
      'To accept your invite:',
      `1. Open ${inviteUrl}`,
      `2. Click "Sign in with Google" using this email address: ${recipientEmail}`,
      `3. You will automatically see the ${storeName} shared Inbox and Orders.`,
    ].join('\n');
    const htmlBody = `
      <div style="font-family: system-ui, -apple-system, sans-serif; color: #0f172a; line-height: 1.5; max-width: 520px;">
        <h2 style="margin: 0 0 12px; font-size: 18px;">Join ${safeStoreName} on SocialDesk AI</h2>
        <p style="margin: 0 0 12px;">Hi ${safeRecipientName},</p>
        <p style="margin: 0 0 16px;">You've been invited to collaborate on customer DMs, AI replies, and orders for <strong>${safeStoreName}</strong>.</p>
        <p style="margin: 0 0 16px;">
          <a href="${inviteUrl}" style="display: inline-block; background: #2563eb; color: #ffffff; text-decoration: none; padding: 10px 18px; border-radius: 8px; font-weight: 600;">Open Workspace &amp; Sign In</a>
        </p>
        <p style="margin: 0; font-size: 13px; color: #475569;">Sign in with Google using <strong>${recipientEmail}</strong> to join automatically.</p>
      </div>
    `;
    let senderEmail = access.email || 'no-reply@brevo.com';
    let senderName = storeName || 'SocialDesk AI';
    const isDefaultPlaceholderFrom =
      !rawFromEnv || rawFromEnv.toLowerCase().includes('no-reply@brevo.com');
    if (!isDefaultPlaceholderFrom) {
      const bracketMatch = rawFromEnv.match(/^(.*?)\s*<([^>]+)>$/);
      if (bracketMatch) {
        senderName = bracketMatch[1].trim().replace(/^["']|["']$/g, '') || senderName;
        senderEmail = bracketMatch[2].trim();
      } else if (rawFromEnv.includes('@')) {
        senderEmail = rawFromEnv;
      }
    }
    try {
      if (brevoKey.startsWith('xsmtpsib-')) {
        const smtpUser =
          normalizeSecretEnv(process.env['BREVO_SMTP_USER'], 'BREVO_SMTP_USER') ||
          access.email ||
          '';
        if (!smtpUser) {
          res.json({
            ok: true,
            emailSent: false,
            inviteUrl,
            reason:
              'BREVO_API_KEY is a Brevo SMTP key (xsmtpsib-...), which also needs BREVO_SMTP_USER (your @smtp-brevo.com SMTP login) in Secrets, or use a Brevo v3 API key (xkeysib-...) instead.',
          });
          return;
        }
        const transporter = nodemailer.createTransport({
          host: 'smtp-relay.brevo.com',
          port: 587,
          secure: false,
          auth: {
            user: smtpUser,
            pass: brevoKey,
          },
        });
        try {
          const info = await transporter.sendMail({
            from: `"${senderName.replace(/"/g, '')}" <${senderEmail}>`,
            to: recipientEmail,
            replyTo: access.email || senderEmail,
            subject: emailSubject,
            text: textBody,
            html: htmlBody,
          });
          res.json({
            ok: true,
            emailSent: true,
            inviteUrl,
            messageId: info.messageId ?? null,
          });
          return;
        } catch (smtpErr) {
          const smtpMsg =
            smtpErr instanceof Error ? smtpErr.message : 'Brevo SMTP failed to send email.';
          const isAuthFail =
            smtpMsg.includes('535') || smtpMsg.toLowerCase().includes('authentication failed');
          res.json({
            ok: true,
            emailSent: false,
            inviteUrl,
            reason: isAuthFail
              ? 'Your BREVO_API_KEY is a Brevo SMTP key (xsmtpsib-...). Add BREVO_SMTP_USER (the @smtp-brevo.com login from Brevo → SMTP & API → SMTP) in Secrets, OR replace BREVO_API_KEY with a Brevo v3 API key (starts with xkeysib-).'
              : smtpMsg,
          });
          return;
        }
      }
      if (!brevoKey.startsWith('xkeysib-')) {
        const keyPrefixHint = brevoKey.slice(0, 8);
        res.json({
          ok: true,
          emailSent: false,
          inviteUrl,
          reason: `BREVO_API_KEY starts with "${keyPrefixHint}..." (${brevoKey.length} chars), which is not a Brevo v3 API key (must start with "xkeysib-"). Generate a new API key in Brevo → SMTP & API → API Keys and paste it without quotes.`,
        });
        return;
      }
      if (isDefaultPlaceholderFrom) {
        try {
          const sendersRes = await fetch('https://api.brevo.com/v3/senders', {
            headers: { 'api-key': brevoKey },
          });
          if (sendersRes.ok) {
            const sendersData = (await sendersRes.json()) as {
              senders?: Array<{ active?: boolean; email?: string; name?: string }>;
            };
            const verifiedSender =
              sendersData.senders?.find((s) => s.active && s.email) ??
              sendersData.senders?.find((s) => Boolean(s.email));
            if (verifiedSender?.email) {
              senderEmail = verifiedSender.email;
              if (verifiedSender.name) {
                senderName = verifiedSender.name;
              }
            }
          }
        } catch {
          // Optional sender auto-detect
        }
      }
      const brevoRes = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'api-key': brevoKey,
        },
        body: JSON.stringify({
          sender: { email: senderEmail, name: senderName },
          to: [{ email: recipientEmail, name: recipientName }],
          ...(access.email ? { replyTo: { email: access.email, name: senderName } } : {}),
          subject: emailSubject,
          textContent: textBody,
          htmlContent: htmlBody,
        }),
      });
      const brevoData = (await brevoRes.json()) as {
        messageId?: string;
        message?: string;
        code?: string;
      };
      if (!brevoRes.ok) {
        const rawErr =
          brevoData.message || brevoData.code || 'Brevo rejected the invitation email.';
        const isIpBlocked =
          rawErr.toLowerCase().includes('unrecognised ip') ||
          rawErr.toLowerCase().includes('unrecognized ip') ||
          rawErr.toLowerCase().includes('authorised_ips');
        const friendlyReason =
          brevoRes.status === 401
            ? isIpBlocked
              ? `${rawErr} — Tip: Cloud Run server IPs rotate dynamically, so disable "Authorized IPs" in Brevo (https://app.brevo.com/security/authorised_ips → Deactivate blocking) instead of only adding one IP.`
              : `Brevo returned 401 (${rawErr}) for your xkeysib-... key (${brevoKey.length} chars). Make sure you copied the full newly-generated key from Brevo → SMTP & API → API Keys → Generate a new API key (not a revoked key or masked preview), then save Secrets and republish if testing the live URL.`
            : rawErr;
        res.json({
          ok: true,
          emailSent: false,
          inviteUrl,
          reason: friendlyReason,
        });
        return;
      }
      res.json({
        ok: true,
        emailSent: true,
        inviteUrl,
        messageId: brevoData.messageId ?? null,
      });
    } catch (err) {
      res.json({
        ok: true,
        emailSent: false,
        inviteUrl,
        reason:
          err instanceof Error ? err.message : 'Failed to reach email delivery service.',
      });
    }
  });

  // Pending events queue, trigger config, ack, reset sync cache
  app.get('/api/channels/pending-events', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { uid, storeId } = access;
    const storeQueue = pendingWebhookEventsByStore.get(storeId) ?? [];
    const now = Date.now();
    const leased: Omit<WebhookEventRecord, 'leasedUntil' | 'leasedByUid'>[] = [];
    for (const ev of storeQueue) {
      if (leased.length >= 20) break;
      if (!ev.leasedUntil || ev.leasedUntil < now || ev.leasedByUid === uid) {
        ev.leasedUntil = now + 10_000;
        ev.leasedByUid = uid;
        leased.push({
          id: ev.id,
          storeId: ev.storeId,
          channel: ev.channel,
          sourceType: ev.sourceType,
          sourcePageId: ev.sourcePageId,
          sourcePageName: ev.sourcePageName,
          sourceIgUsername: ev.sourceIgUsername,
          commentId: ev.commentId,
          postId: ev.postId,
          postCaption: ev.postCaption,
          detectedProductId: ev.detectedProductId,
          detectedSku: ev.detectedSku,
          detectedVariant: ev.detectedVariant,
          senderId: ev.senderId,
          senderName: ev.senderName,
          text: ev.text,
          receivedAt: ev.receivedAt,
          autoReplied: ev.autoReplied,
          autoReplyText: ev.autoReplyText,
          autoReplyMode: ev.autoReplyMode,
          autoReplyTopic: ev.autoReplyTopic,
          autoReplyError: ev.autoReplyError,
        });
      }
    }
    res.json({ events: leased });
  });

  app.post('/api/channels/trigger-config', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const toKeywords = (val: unknown): string[] | undefined =>
      Array.isArray(val) ? val.filter((k): k is string => typeof k === 'string') : undefined;
    setStoreTriggerConfig(storeId, {
      enabled: body?.enabled !== false,
      replyMode:
        body?.replyMode === 'public_comment' || body?.replyMode === 'both'
          ? body.replyMode
          : 'private_dm',
      storeId,
      appOrigin:
        typeof body?.appOrigin === 'string' && body.appOrigin.trim()
          ? body.appOrigin.trim()
          : getAppUrl(),
      storeName: typeof body?.storeName === 'string' ? body.storeName : undefined,
      currency: typeof body?.currency === 'string' ? body.currency : undefined,
      shippingFee: typeof body?.shippingFee === 'number' ? body.shippingFee : undefined,
      shippingPolicy: typeof body?.shippingPolicy === 'string' ? body.shippingPolicy : undefined,
      shopLocation: typeof body?.shopLocation === 'string' ? body.shopLocation : undefined,
      keywords: toKeywords(body?.keywords),
      template: typeof body?.template === 'string' ? body.template : '',
      priceKeywords: toKeywords(body?.priceKeywords),
      priceTemplate: typeof body?.priceTemplate === 'string' ? body.priceTemplate : undefined,
      deliveryKeywords: toKeywords(body?.deliveryKeywords),
      deliveryTemplate:
        typeof body?.deliveryTemplate === 'string' ? body.deliveryTemplate : undefined,
      locationKeywords: toKeywords(body?.locationKeywords),
      locationTemplate:
        typeof body?.locationTemplate === 'string' ? body.locationTemplate : undefined,
    });
    if (Array.isArray(body?.products)) {
      setStoreCatalogProducts(storeId, body.products);
    }
    res.json({ ok: true });
  });

  app.post('/api/channels/ack-events', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; ids?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (!body || !Array.isArray(body.ids)) {
      res.status(400).json({ error: 'Invalid event acknowledgement payload.' });
      return;
    }
    const storeQueue = pendingWebhookEventsByStore.get(access.storeId) ?? [];
    const ackIds = body.ids.filter((id): id is string => typeof id === 'string');
    const ackSet = new Set(ackIds);
    for (const id of ackIds) {
      if (id) {
        ackedSyncCommentIds.add(`${access.storeId}:${id}`);
        if (ackedSyncCommentIds.size > 5000) {
          const first = ackedSyncCommentIds.values().next().value;
          if (first) ackedSyncCommentIds.delete(first);
        }
      }
    }
    for (let i = storeQueue.length - 1; i >= 0; i--) {
      if (ackSet.has(storeQueue[i].id)) {
        storeQueue.splice(i, 1);
      }
    }
    res.json({ remaining: storeQueue.length });
  });

  app.post('/api/channels/reset-sync-cache', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const prefix = `${access.storeId}:`;
    let clearedAcked = 0;
    for (const key of Array.from(ackedSyncCommentIds)) {
      if (key.startsWith(prefix)) {
        ackedSyncCommentIds.delete(key);
        clearedAcked += 1;
      }
    }
    let clearedProcessed = 0;
    for (const key of Array.from(processedEventIds)) {
      if (key.startsWith(prefix)) {
        processedEventIds.delete(key);
        clearedProcessed += 1;
      }
    }
    pendingWebhookEventsByStore.delete(access.storeId);
    recentWebhookEventsByStore.delete(access.storeId);
    res.json({ ok: true, clearedAcked, clearedProcessed });
  });

  // Outbound messaging routes
  app.post('/api/channels/send-meta', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      channel?: unknown;
      replyMode?: unknown;
      recipientId?: unknown;
      commentId?: unknown;
      sourcePageId?: unknown;
      text?: unknown;
      imageUrl?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const channel: 'facebook' | 'instagram' =
      body?.channel === 'instagram' ? 'instagram' : 'facebook';
    const replyMode =
      body?.replyMode === 'public_comment'
        ? 'public_comment'
        : body?.replyMode === 'both'
          ? 'both'
          : 'private_dm';
    const sourcePageId =
      typeof body?.sourcePageId === 'string' && body.sourcePageId.trim()
        ? body.sourcePageId.trim()
        : undefined;
    const pageToken = resolveMetaPageToken(storeId, sourcePageId, channel);
    if (!pageToken) {
      res.json({
        deliveredToMeta: false,
        reason: 'No Meta Page connected yet; reply saved in Inbox only.',
      });
      return;
    }
    const recipientId = normalizeMetaRecipientId(
      typeof body?.recipientId === 'string' ? body.recipientId : ''
    );
    const commentId = typeof body?.commentId === 'string' ? body.commentId.trim() : '';
    const hasRecipient = /^[a-zA-Z0-9_.:-]{3,160}$/.test(recipientId);
    const hasComment = /^[a-zA-Z0-9_:-]{3,160}$/.test(commentId);
    const canSendDirectDm =
      isValidMetaRecipientId(recipientId) && !isSyntheticIgRecipientId(channel, recipientId);
    if ((!hasRecipient && !hasComment) || typeof body.text !== 'string' || !body.text.trim()) {
      res.status(400).json({ error: 'Invalid recipientId/commentId or message text.' });
      return;
    }
    let safeImageUrl: string | null = null;
    if (typeof body.imageUrl === 'string' && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
          .split(',')[0]
          .trim();
        let appUrlHost = '';
        if (process.env.APP_URL) {
          try {
            appUrlHost = new URL(process.env.APP_URL).host;
          } catch {
            appUrlHost = '';
          }
        }
        if (
          parsed.protocol === 'https:' &&
          parsed.pathname === '/api/pay/qr.png' &&
          ((expectedHost && parsed.host === expectedHost) ||
            (appUrlHost && parsed.host === appUrlHost))
        ) {
          safeImageUrl = parsed.toString();
        }
      } catch {
        safeImageUrl = null;
      }
    }
    try {
      if (replyMode === 'public_comment') {
        const targetCommentId = hasComment
          ? commentId
          : hasRecipient
            ? peekSenderCommentId(storeId, channel, recipientId)
            : undefined;
        if (!targetCommentId) {
          res.status(400).json({
            deliveredToMeta: false,
            error: 'No comment ID available for public comment reply.',
          });
          return;
        }
        const pubRes = await dispatchMetaPublicCommentReply({
          pageToken,
          channel,
          commentId: targetCommentId,
          text: body.text,
        });
        if (!pubRes.ok) {
          recordStoreDiagnostic(
            storeId,
            'error',
            `Public comment reply failed (${channel}): ${pubRes.error}`
          );
          res.status(pubRes.statusCode).json({
            deliveredToMeta: false,
            error: pubRes.error,
          });
          return;
        }
        res.json({
          deliveredToMeta: true,
          messageId: pubRes.commentReplyId ?? null,
          usedPublicCommentReply: true,
        });
        return;
      }
      if (replyMode === 'both') {
        const pageId = resolveMetaPageId(storeId, sourcePageId, channel);
        const targetCommentId = hasComment
          ? commentId
          : hasRecipient
            ? peekSenderCommentId(storeId, channel, recipientId)
            : undefined;
        const missingDmIdMsg =
          channel === 'instagram'
            ? 'No comment ID or Instagram messaging ID available for this commenter yet.'
            : 'No comment ID or valid Facebook Messenger ID available for this contact yet.';
        const [dmRes, pubRes] = await Promise.all([
          !targetCommentId && !canSendDirectDm
            ? Promise.resolve({
                ok: false,
                statusCode: 400,
                errorCode: undefined as number | undefined,
                messageId: null as string | null,
                error: missingDmIdMsg,
              })
            : dispatchMetaGraphMessage({
                pageToken,
                channel,
                pageId,
                recipientId: targetCommentId ? undefined : recipientId,
                commentId: targetCommentId,
                text: body.text,
                imageUrl: targetCommentId ? null : safeImageUrl,
              }),
          targetCommentId
            ? dispatchMetaPublicCommentReply({
                pageToken,
                channel,
                commentId: targetCommentId,
                text: body.text,
              })
            : Promise.resolve({
                ok: false,
                statusCode: 400,
                commentReplyId: null,
                error: 'No comment ID available for public reply.',
              }),
        ]);
        if (!dmRes.ok && !pubRes.ok) {
          const commentPrivateReplyBlocked =
            dmRes.errorCode === 10900 || dmRes.errorCode === 10903;
          if (commentPrivateReplyBlocked && hasRecipient) {
            clearSenderCommentId(storeId, channel, recipientId);
          }
          const combinedErr =
            dmRes.error || pubRes.error || 'Meta declined both DM and public comment reply.';
          recordStoreDiagnostic(storeId, 'error', `Meta auto-reply failed (${channel}): ${combinedErr}`);
          res.status(dmRes.statusCode).json({
            deliveredToMeta: false,
            errorCode: dmRes.errorCode,
            commentAlreadyReplied: dmRes.errorCode === 10900,
            error: combinedErr,
          });
          return;
        }
        const dmCommentAlreadyReplied = dmRes.errorCode === 10900;
        const dmCommentBlocked = dmRes.errorCode === 10900 || dmRes.errorCode === 10903;
        if ((dmRes.ok || dmCommentBlocked) && targetCommentId && hasRecipient) {
          clearSenderCommentId(storeId, channel, recipientId);
        }
        const partialNotice =
          dmRes.ok && !pubRes.ok
            ? `Private DM sent, but public comment reply failed: ${pubRes.error}`
            : !dmRes.ok && pubRes.ok
              ? `Public comment posted, but Private DM failed: ${dmRes.error}`
              : undefined;
        res.json({
          deliveredToMeta: true,
          messageId: dmRes.messageId ?? pubRes.commentReplyId ?? null,
          usedCommentPrivateReply: Boolean(dmRes.ok && targetCommentId),
          usedPublicCommentReply: pubRes.ok,
          commentAlreadyReplied: dmCommentAlreadyReplied || undefined,
          partialNotice,
        });
        return;
      }
      const pageId = resolveMetaPageId(storeId, sourcePageId, channel);
      const resolvedPendingCommentId =
        !hasComment && hasRecipient
          ? peekSenderCommentId(storeId, channel, recipientId)
          : undefined;
      const effectiveCommentId = hasComment ? commentId : resolvedPendingCommentId;
      let usedCommentPrivateReply = Boolean(effectiveCommentId);
      let commentAlreadyReplied = false;

      if (!effectiveCommentId && !canSendDirectDm) {
        res.status(400).json({
          deliveredToMeta: false,
          error:
            channel === 'instagram'
              ? 'Instagram did not share a direct-message ID for this commenter yet. Ask them to DM your account first, or reply publicly under their comment.'
              : 'This Facebook contact does not have a valid Messenger ID yet. Ask them to message your Page first, or reply publicly under their comment.',
        });
        return;
      }

      let result = await dispatchMetaGraphMessage({
        pageToken,
        channel,
        pageId,
        recipientId: effectiveCommentId ? undefined : recipientId,
        commentId: effectiveCommentId,
        text: body.text,
        imageUrl: effectiveCommentId ? null : safeImageUrl,
      });
      if (
        !result.ok &&
        effectiveCommentId &&
        (result.errorCode === 10900 || result.errorCode === 10903)
      ) {
        commentAlreadyReplied = result.errorCode === 10900;
        if (hasRecipient) {
          clearSenderCommentId(storeId, channel, recipientId);
          if (canSendDirectDm) {
            const dmFallback = await dispatchMetaGraphMessage({
              pageToken,
              channel,
              pageId,
              recipientId,
              text: body.text,
              imageUrl: safeImageUrl,
            });
            if (dmFallback.ok) {
              result = dmFallback;
              usedCommentPrivateReply = false;
            }
          } else {
            usedCommentPrivateReply = false;
          }
        }
      }
      if (!result.ok) {
        recordStoreDiagnostic(storeId, 'error', `Meta send failed (${channel}): ${result.error}`);
        res.status(result.statusCode).json({
          deliveredToMeta: false,
          errorCode: result.errorCode,
          commentAlreadyReplied: commentAlreadyReplied || undefined,
          error: result.error,
        });
        return;
      }
      if (usedCommentPrivateReply && hasRecipient) {
        clearSenderCommentId(storeId, channel, recipientId);
      }
      res.json({
        deliveredToMeta: true,
        messageId: result.messageId ?? null,
        imageAttached: result.imageAttached ?? false,
        imageNotice: result.imageNotice,
        usedCommentPrivateReply,
        commentAlreadyReplied: commentAlreadyReplied || undefined,
      });
    } catch (err) {
      res.status(502).json({
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : 'Failed to reach Meta Graph API.',
      });
    }
  });

  app.post('/api/channels/send-whatsapp', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      recipientPhone?: unknown;
      text?: unknown;
      imageUrl?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const creds = resolveWhatsAppCredentials(storeId);
    if (!creds) {
      res.json({
        deliveredToMeta: false,
        reason: 'WhatsApp Business is not connected yet; reply saved in Inbox only.',
      });
      return;
    }
    const rawPhone = typeof body?.recipientPhone === 'string' ? body.recipientPhone.trim() : '';
    const digits = rawPhone.replace(/^wa:/i, '').replace(/\D/g, '');
    if (
      digits.length < 7 ||
      digits.length > 18 ||
      typeof body?.text !== 'string' ||
      !body.text.trim()
    ) {
      res.status(400).json({ error: 'Invalid WhatsApp phone number or message text.' });
      return;
    }
    let safeImageUrl: string | null = null;
    if (typeof body.imageUrl === 'string' && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        const expectedHost = (req.get('x-forwarded-host') || req.get('host') || '')
          .split(',')[0]
          .trim();
        let appUrlHost = '';
        if (process.env.APP_URL) {
          try {
            appUrlHost = new URL(process.env.APP_URL).host;
          } catch {
            appUrlHost = '';
          }
        }
        if (
          parsed.protocol === 'https:' &&
          parsed.pathname === '/api/pay/qr.png' &&
          ((expectedHost && parsed.host === expectedHost) ||
            (appUrlHost && parsed.host === appUrlHost))
        ) {
          safeImageUrl = parsed.toString();
        }
      } catch {
        safeImageUrl = null;
      }
    }
    try {
      const result = await dispatchWhatsAppMessage({
        phoneNumberId: creds.phoneNumberId,
        accessToken: creds.accessToken,
        recipientPhone: digits,
        text: body.text,
        imageUrl: safeImageUrl,
      });
      if (!result.ok) {
        recordStoreDiagnostic(storeId, 'error', `WhatsApp send failed: ${result.error}`);
        res.status(result.statusCode).json({
          deliveredToMeta: false,
          error: result.error,
        });
        return;
      }
      res.json({
        deliveredToMeta: true,
        messageId: result.messageId ?? null,
        imageAttached: result.imageAttached ?? false,
        imageNotice: result.imageNotice,
      });
    } catch (err) {
      res.status(502).json({
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : 'Failed to reach WhatsApp Cloud API.',
      });
    }
  });

  app.get('/api/channels/meta-check', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({
        ok: false,
        error:
          'No Meta Page connected yet. Use "Connect Meta Apps" in Store Setup & Channels first.',
      });
      return;
    }
    try {
      const pageUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
      pageUrl.searchParams.set(
        'fields',
        'id,name,instagram_business_account{id,username},connected_instagram_account{id,username}'
      );
      pageUrl.searchParams.set('access_token', pageToken);
      const subsUrl = new URL(`${META_GRAPH_BASE_URL}/me/subscribed_apps`);
      subsUrl.searchParams.set('access_token', pageToken);
      const postsUrl = new URL(`${META_GRAPH_BASE_URL}/me/posts`);
      postsUrl.searchParams.set(
        'fields',
        'id,message,created_time,comments.limit(5){id,message,from,created_time}'
      );
      postsUrl.searchParams.set('limit', '3');
      postsUrl.searchParams.set('access_token', pageToken);
      const appId = normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID');
      const appSecret = normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET');
      const debugTokenPromise =
        appId && appSecret
          ? (() => {
              const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
              dbgUrl.searchParams.set('input_token', pageToken);
              dbgUrl.searchParams.set('access_token', `${appId}|${appSecret}`);
              return fetch(dbgUrl.toString()).catch(() => null);
            })()
          : Promise.resolve(null);
      const [pageRes, subsRes, postsRes, debugRes] = await Promise.all([
        fetch(pageUrl.toString()),
        fetch(subsUrl.toString()),
        fetch(postsUrl.toString()).catch(() => null),
        debugTokenPromise,
      ]);
      const pageData = (await pageRes.json()) as {
        id?: string;
        name?: string;
        instagram_business_account?: { id?: string; username?: string };
        connected_instagram_account?: { id?: string; username?: string };
        error?: { message?: string };
      };
      const subsData = (await subsRes.json()) as {
        data?: Array<{ subscribed_fields?: string[] }>;
        error?: { message?: string };
      };
      if (!pageRes.ok || pageData.error) {
        res.json({
          ok: false,
          error: pageData.error?.message || 'Meta rejected the connected Page token.',
        });
        return;
      }
      const igNode = pageData.instagram_business_account ?? pageData.connected_instagram_account;
      const subscribedApps = Array.isArray(subsData.data) ? subsData.data : [];
      const allSubscribedFields = new Set<string>();
      for (const appEntry of subscribedApps) {
        for (const f of appEntry.subscribed_fields ?? []) {
          allSubscribedFields.add(f);
        }
      }
      let grantedScopes: string[] | null = null;
      if (debugRes && debugRes.ok) {
        try {
          const dbgData = (await debugRes.json()) as { data?: { scopes?: string[] } };
          if (Array.isArray(dbgData.data?.scopes)) {
            grantedScopes = dbgData.data.scopes;
          }
        } catch {
          // ignore
        }
      }
      const hasIgAccount = Boolean(igNode?.id);
      const requiredCommentScopes = [
        'pages_messaging',
        'pages_read_engagement',
        'pages_manage_metadata',
        ...(hasIgAccount ? ['instagram_manage_messages', 'instagram_manage_comments'] : []),
      ];
      const missingCommentScopes = grantedScopes
        ? requiredCommentScopes.filter((s) => !grantedScopes!.includes(s))
        : [];
      const requiredPostingScopes = [
        'pages_manage_posts',
        ...(hasIgAccount ? ['instagram_content_publish'] : []),
      ];
      const missingPostingScopes = grantedScopes
        ? requiredPostingScopes.filter((s) => !grantedScopes!.includes(s))
        : [];
      const recentComments: Array<Record<string, unknown>> = [];
      let commentsError: string | null = null;
      let igCommentsError: string | null = null;
      if (postsRes) {
        try {
          const postsData = (await postsRes.json()) as {
            data?: Array<{
              id?: string;
              message?: string;
              comments?: {
                data?: Array<{
                  id?: string;
                  message?: string;
                  from?: { id?: string; name?: string };
                  created_time?: string;
                }>;
              };
            }>;
            error?: { message?: string };
          };
          if (!postsRes.ok || postsData.error) {
            commentsError =
              postsData.error?.message ||
              'Could not read Page posts/comments (requires pages_read_engagement permission).';
          } else {
            for (const post of postsData.data ?? []) {
              const postSnippet = (post.message || 'Page Post').trim().slice(0, 70);
              for (const c of post.comments?.data ?? []) {
                if (!c.id) continue;
                const fromId = c.from?.id || '';
                const isFromPage = Boolean(fromId && pageData.id && fromId === pageData.id);
                recentComments.push({
                  commentId: c.id,
                  channel: 'facebook',
                  postId: post.id || '',
                  postSnippet,
                  message: (c.message || '').trim().slice(0, 200) || '(no text)',
                  fromId,
                  fromName: c.from?.name || (isFromPage ? pageData.name || 'Page' : 'Facebook User'),
                  createdTime: c.created_time || '',
                  isFromPage,
                });
              }
            }
          }
        } catch {
          commentsError = 'Failed to parse recent Facebook Page comments.';
        }
      }
      if (igNode?.id) {
        try {
          const igMediaUrl = new URL(
            `${META_GRAPH_BASE_URL}/${encodeURIComponent(igNode.id)}/media`
          );
          igMediaUrl.searchParams.set(
            'fields',
            'id,caption,timestamp,comments.limit(5){id,text,username,timestamp,replies.limit(5){id,text,username,timestamp}}'
          );
          igMediaUrl.searchParams.set('limit', '5');
          igMediaUrl.searchParams.set('access_token', pageToken);
          const igMediaRes = await fetch(igMediaUrl.toString());
          const igMediaData = (await igMediaRes.json()) as {
            data?: Array<{
              id?: string;
              caption?: string;
              comments?: {
                data?: Array<{
                  id?: string;
                  text?: string;
                  username?: string;
                  timestamp?: string;
                  replies?: {
                    data?: Array<{
                      id?: string;
                      text?: string;
                      username?: string;
                      timestamp?: string;
                    }>;
                  };
                }>;
              };
            }>;
            error?: { message?: string };
          };
          if (!igMediaRes.ok || igMediaData.error) {
            igCommentsError =
              igMediaData.error?.message ||
              'Could not read Instagram comments (requires instagram_manage_comments permission).';
          } else {
            const igSelfHandle = (igNode.username || '').replace(/^@/, '').toLowerCase();
            for (const media of igMediaData.data ?? []) {
              const postSnippet = (media.caption || 'Instagram Post').trim().slice(0, 70);
              for (const c of media.comments?.data ?? []) {
                const items = [c, ...(c.replies?.data ?? [])];
                for (const item of items) {
                  if (!item.id) continue;
                  const uname = (item.username || '').replace(/^@/, '').trim();
                  const isFromPage = Boolean(igSelfHandle && uname.toLowerCase() === igSelfHandle);
                  recentComments.push({
                    commentId: item.id,
                    channel: 'instagram',
                    postId: media.id || '',
                    postSnippet: `[IG] ${postSnippet}`,
                    message: (item.text || '').trim().slice(0, 200) || '(no text)',
                    fromId: uname ? `ig_${uname}` : item.id,
                    fromName: uname ? `@${uname}` : 'Instagram User',
                    createdTime: item.timestamp || '',
                    isFromPage,
                  });
                }
              }
            }
          }
        } catch {
          igCommentsError = 'Failed to inspect recent Instagram comments.';
        }
      }
      res.json({
        ok: true,
        pageId: pageData.id ?? '',
        pageName: pageData.name ?? 'Connected Page',
        igAccountId: igNode?.id ?? '',
        igUsername: igNode?.username ? `@${igNode.username.replace(/^@/, '')}` : '',
        subscribedApps,
        feedSubscribed: allSubscribedFields.has('feed'),
        messagesSubscribed: allSubscribedFields.has('messages'),
        grantedScopes,
        missingCommentScopes,
        missingPostingScopes,
        recentComments: recentComments.slice(0, 12),
        commentsError,
        igCommentsError,
        subsError: subsData.error?.message ?? null,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to query Meta Graph API.',
      });
    }
  });

  app.post('/api/channels/test-fb-comment', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; commentId?: unknown; text?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const commentId = typeof body?.commentId === 'string' ? body.commentId.trim() : '';
    const replyText =
      typeof body?.text === 'string' && body.text.trim()
        ? body.text.trim().slice(0, 1000)
        : 'Hi! Thanks for commenting — this is a test Private Reply from our store inbox.';
    if (!/^[a-zA-Z0-9_:-]{3,160}$/.test(commentId)) {
      res.status(400).json({ ok: false, error: 'Please select or enter a valid Facebook comment_id.' });
      return;
    }
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({
        ok: false,
        error: 'No active Facebook Page token on this server. Reconnect your Page first.',
      });
      return;
    }
    try {
      const pageId = resolveMetaPageId(storeId);
      const dmRes = await dispatchMetaGraphMessage({
        pageToken,
        channel: 'facebook',
        pageId,
        commentId,
        text: replyText,
      });
      if (!dmRes.ok) {
        recordStoreDiagnostic(
          storeId,
          'error',
          `Test FB Private Reply failed for ${commentId}: ${dmRes.error}`
        );
        res.status(dmRes.statusCode).json({
          ok: false,
          deliveredToMeta: false,
          error: dmRes.error,
        });
        return;
      }
      recordStoreDiagnostic(
        storeId,
        'ok',
        `Test FB Private Reply delivered to comment ${commentId}.`
      );
      res.json({
        ok: true,
        deliveredToMeta: true,
        messageId: dmRes.messageId ?? null,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        deliveredToMeta: false,
        error: err instanceof Error ? err.message : 'Failed to call Meta Graph API.',
      });
    }
  });

  app.post('/api/channels/subscribe-page', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { storeId } = access;
    const connectedPages = getStoreConnectedPages(storeId);
    if (connectedPages.length > 0) {
      const results = await Promise.all(
        connectedPages.map((p) => subscribePageToMetaWebhooks(p.pageAccessToken))
      );
      const anyOk = results.some((r) => r.ok);
      if (!anyOk) {
        res.status(502).json({
          ok: false,
          error: results[0]?.error || 'Meta rejected Page subscription request.',
        });
        return;
      }
      res.json({ ok: true });
      return;
    }
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({ error: 'No Meta Page connected yet.' });
      return;
    }
    const result = await subscribePageToMetaWebhooks(pageToken);
    if (!result.ok) {
      res.status(502).json({
        ok: false,
        error: result.error || 'Meta rejected Page subscription request.',
      });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/channels/sync-comments', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown; force?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const force = body?.force === true;
    const boundPages = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const pagesToSync: ConnectedMetaPage[] =
      boundPages.length > 0
        ? boundPages
        : fallbackToken
          ? [
              {
                pageId: resolveMetaPageId(storeId) || '',
                pageName: 'Facebook Page',
                pageAccessToken: fallbackToken,
                igAccountId: '',
                igUsername: '',
              },
            ]
          : [];
    if (pagesToSync.length === 0) {
      res.json({ ok: true, skipped: true, tokenMissing: true, events: [] });
      return;
    }
    try {
      interface MetaCommentNode {
        id?: string;
        message?: string;
        text?: string;
        username?: string;
        attachment?: { type?: string };
        from?: { id?: string; name?: string; username?: string };
        created_time?: string;
        timestamp?: string;
        comments?: { data?: MetaCommentNode[] };
        replies?: { data?: MetaCommentNode[] };
      }
      interface MetaPostNode {
        id?: string;
        message?: string;
        description?: string;
        caption?: string;
        media_type?: string;
        comments?: { data?: MetaCommentNode[] };
      }
      const syncedEvents: WebhookEventRecord[] = [];
      const seenCommentIds = new Set<string>();
      const errors: string[] = [];
      const igMissingPages: string[] = [];
      let fbChecked = 0;
      let fbSelfCommentsSkipped = 0;
      let igChecked = 0;
      let igSelfCommentsSkipped = 0;
      let fbDmsChecked = 0;
      let igDmsChecked = 0;
      let igAccountsLinked = 0;

      for (const boundPage of pagesToSync) {
        const pageToken = boundPage.pageAccessToken;
        if (!pageToken) continue;
        let pageId = (boundPage.pageId || '').trim();
        let pageName = (boundPage.pageName || pageId || 'Facebook Page').trim();
        let igAccountId = (boundPage.igAccountId || '').trim();
        let igUsername = (boundPage.igUsername || '').replace(/^@/, '').trim();
        const igUsernameLower = () => igUsername.toLowerCase();

        if (!pageId || !igAccountId || !igUsername) {
          try {
            const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
            meUrl.searchParams.set(
              'fields',
              'id,name,instagram_business_account{id,username},connected_instagram_account{id,username}'
            );
            meUrl.searchParams.set('access_token', pageToken);
            const meRes = await fetch(meUrl.toString());
            if (meRes.ok) {
              const meData = (await meRes.json()) as {
                id?: string;
                name?: string;
                instagram_business_account?: { id?: string; username?: string };
                connected_instagram_account?: { id?: string; username?: string };
              };
              const igNode = meData.instagram_business_account ?? meData.connected_instagram_account;
              const nextPageId = pageId || meData.id || '';
              const nextPageName = pageName || meData.name || 'Facebook Page';
              const nextIgAccountId = igAccountId || igNode?.id || '';
              const nextIgUsername =
                igUsername || cleanIgUsername(igNode?.username);
              const discoveredNewInfo =
                (nextPageId && nextPageId !== boundPage.pageId) ||
                (nextIgAccountId && nextIgAccountId !== boundPage.igAccountId) ||
                (nextIgUsername && `@${nextIgUsername}` !== boundPage.igUsername);
              pageId = nextPageId;
              pageName = nextPageName;
              igAccountId = nextIgAccountId;
              igUsername = nextIgUsername;
              if (discoveredNewInfo && pageId) {
                bindStoreConnectedPage(storeId, {
                  pageId,
                  pageName: pageName.slice(0, 120),
                  pageAccessToken: pageToken,
                  igAccountId,
                  igUsername: igUsername ? `@${igUsername.slice(0, 75)}` : boundPage.igUsername,
                });
              }
            }
          } catch {
            // proceed with whatever IDs are already known
          }
        }

        if (pageId) {
          const fetchPageEdge = async (
            edge: string,
            useStreamFilter: boolean
          ): Promise<{ ok: boolean; data: MetaPostNode[]; error?: string }> => {
            const edgeUrl = new URL(
              `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/${edge}`
            );
            const commentFields =
              edge === 'videos' || !useStreamFilter
                ? 'comments.limit(30){id,message,attachment,from{id,name},created_time,comments.limit(15){id,message,attachment,from{id,name},created_time}}'
                : 'comments.filter(stream).order(reverse_chronological).limit(30){id,message,attachment,from{id,name},created_time}';
            edgeUrl.searchParams.set(
              'fields',
              edge === 'videos'
                ? `id,description,created_time,${commentFields}`
                : `id,message,created_time,${commentFields}`
            );
            edgeUrl.searchParams.set('limit', edge === 'videos' ? '10' : '20');
            edgeUrl.searchParams.set('access_token', pageToken);
            const resp = await fetch(edgeUrl.toString());
            const json = (await resp.json()) as {
              data?: MetaPostNode[];
              error?: { message?: string };
            };
            return {
              ok: resp.ok && !json.error,
              data: json.data ?? [],
              error: json.error?.message,
            };
          };
          const [feedStream, postsStream, publishedStream, videosRes] = await Promise.all([
            fetchPageEdge('feed', true).catch(() => ({
              ok: false,
              data: [] as MetaPostNode[],
              error: 'Network error fetching feed',
            })),
            fetchPageEdge('posts', true).catch(() => ({
              ok: false,
              data: [] as MetaPostNode[],
              error: 'Network error fetching posts',
            })),
            fetchPageEdge('published_posts', true).catch(() => ({
              ok: false,
              data: [] as MetaPostNode[],
              error: 'Network error fetching published_posts',
            })),
            fetchPageEdge('videos', false).catch(() => ({
              ok: false,
              data: [] as MetaPostNode[],
              error: 'Network error fetching videos',
            })),
          ]);
          const streamReturnedComments = [
            ...feedStream.data,
            ...postsStream.data,
            ...publishedStream.data,
          ].some((p) => (p.comments?.data?.length ?? 0) > 0);
          let fallbackPosts: MetaPostNode[] = [];
          let fallbackPostsOk = false;
          if (!streamReturnedComments) {
            const [feedBasic, postsBasic] = await Promise.all([
              fetchPageEdge('feed', false).catch(() => ({
                ok: false,
                data: [] as MetaPostNode[],
                error: undefined,
              })),
              fetchPageEdge('posts', false).catch(() => ({
                ok: false,
                data: [] as MetaPostNode[],
                error: undefined,
              })),
            ]);
            fallbackPostsOk = feedBasic.ok || postsBasic.ok;
            fallbackPosts = [...feedBasic.data, ...postsBasic.data];
          }
          const anyEdgeOk =
            feedStream.ok ||
            postsStream.ok ||
            publishedStream.ok ||
            videosRes.ok ||
            fallbackPostsOk;
          if (!anyEdgeOk) {
            const errMsg =
              feedStream.error ||
              postsStream.error ||
              publishedStream.error ||
              'Could not read Facebook Page comments (check pages_read_engagement / pages_read_user_content permissions).';
            errors.push(`${pageName}: ${errMsg}`);
          } else {
            const postsById = new Map<string, MetaPostNode>();
            const allEdgePosts = [
              ...feedStream.data,
              ...postsStream.data,
              ...publishedStream.data,
              ...videosRes.data,
              ...fallbackPosts,
            ];
            for (const p of allEdgePosts) {
              if (!p.id) continue;
              const prev = postsById.get(p.id);
              if (!prev || (p.comments?.data?.length ?? 0) > (prev.comments?.data?.length ?? 0)) {
                postsById.set(p.id, p);
              }
            }
            const postsNeedingDirectComments = Array.from(postsById.values())
              .filter((p) => p.id && (p.comments?.data?.length ?? 0) === 0)
              .slice(0, 8);
            if (postsNeedingDirectComments.length > 0) {
              await Promise.all(
                postsNeedingDirectComments.map(async (p) => {
                  if (!p.id) return;
                  try {
                    const buildDirectUrl = (withOrder: boolean) => {
                      const directUrl = new URL(
                        `${META_GRAPH_BASE_URL}/${encodeURIComponent(p.id!)}/comments`
                      );
                      directUrl.searchParams.set(
                        'fields',
                        'id,message,attachment,from{id,name},created_time,comments.limit(15){id,message,attachment,from{id,name},created_time}'
                      );
                      if (withOrder) {
                        directUrl.searchParams.set('order', 'reverse_chronological');
                      }
                      directUrl.searchParams.set('limit', '30');
                      directUrl.searchParams.set('access_token', pageToken);
                      return directUrl.toString();
                    };
                    let dRes = await fetch(buildDirectUrl(true));
                    if (!dRes.ok) {
                      dRes = await fetch(buildDirectUrl(false));
                    }
                    if (dRes.ok) {
                      const dJson = (await dRes.json()) as { data?: MetaCommentNode[] };
                      if (Array.isArray(dJson.data) && dJson.data.length > 0) {
                        p.comments = { data: dJson.data };
                      }
                    }
                  } catch {
                    // ignore individual post comment lookup failures
                  }
                })
              );
            }
            const flatComments: Array<{
              comment: MetaCommentNode;
              postId: string;
              postCaption: string;
            }> = [];
            for (const post of postsById.values()) {
              const pId = post.id || '';
              const pCaption = (post.message || post.description || '').trim().slice(0, 600);
              if (pId && pCaption) rememberMetaPostCaption(pId, pCaption);
              for (const c of post.comments?.data ?? []) {
                flatComments.push({ comment: c, postId: pId, postCaption: pCaption });
                for (const reply of c.comments?.data ?? []) {
                  flatComments.push({ comment: reply, postId: pId, postCaption: pCaption });
                }
              }
            }
            let directLookupCount = 0;
            for (const entry of flatComments) {
              const c = entry.comment;
              if (!c.id || seenCommentIds.has(c.id)) continue;
              seenCommentIds.add(c.id);
              fbChecked += 1;
              let fromId = c.from?.id || '';
              let fromName = c.from?.name?.trim() || '';
              if (fromId && fromId === pageId) {
                fbSelfCommentsSkipped += 1;
                continue;
              }
              const rawMsg = (c.message || '').trim();
              const commentText =
                rawMsg || (c.attachment ? `[Comment ${c.attachment.type || 'media'}]` : '');
              if (!commentText) continue;
              const rawEventId = `cmt-${c.id}`;
              const dedupKey = `${storeId}:${rawEventId}`;
              if (!force && ackedSyncCommentIds.has(dedupKey)) {
                continue;
              }
              if (!fromName && directLookupCount < 10) {
                directLookupCount += 1;
                try {
                  const cUrl = new URL(
                    `${META_GRAPH_BASE_URL}/${encodeURIComponent(c.id)}`
                  );
                  cUrl.searchParams.set('fields', 'from{id,name}');
                  cUrl.searchParams.set('access_token', pageToken);
                  const cRes = await fetch(cUrl.toString());
                  if (cRes.ok) {
                    const cJson = (await cRes.json()) as { from?: { id?: string; name?: string } };
                    fromId = fromId || cJson.from?.id || '';
                    fromName = fromName || cJson.from?.name?.trim() || '';
                  }
                } catch {
                  // ignore
                }
              }
              if (fromId && fromId === pageId) {
                fbSelfCommentsSkipped += 1;
                continue;
              }
              const senderId = fromId || c.id;
              let senderName = fromName.slice(0, 90);
              if (!senderName && fromId) {
                senderName = await lookupMetaSenderName(fromId, 'facebook', pageId, c.id);
              }
              if (!senderName) {
                senderName = `Facebook Shopper (${senderId.slice(-4)})`;
              }
              rememberSenderCommentId(storeId, 'facebook', senderId, c.id);
              syncedEvents.push({
                id: rawEventId,
                storeId,
                channel: 'facebook',
                sourceType: 'comment',
                sourcePageId: pageId,
                sourcePageName: pageName,
                commentId: c.id,
                postId: entry.postId || undefined,
                postCaption: entry.postCaption ? entry.postCaption.slice(0, 400) : undefined,
                senderId,
                senderName,
                text: commentText.slice(0, 1800),
                receivedAt: c.created_time || new Date().toISOString(),
                autoReplied: false,
              });
            }
          }
        }

        if (!igAccountId) {
          igMissingPages.push(pageName);
        } else {
          igAccountsLinked += 1;
          try {
            const igResult = await fetchInstagramAccountComments({
              graphBaseUrl: META_GRAPH_BASE_URL,
              igAccountId,
              pageToken,
            });
            const igHandle = igUsername ? `@${igUsername}` : '';
            if (!igResult.ok) {
              errors.push(
                `${igHandle || pageName} (IG): ${
                  igResult.error ||
                  'Could not read Instagram comments (reconnect Meta to grant instagram_manage_comments).'
                }`
              );
            } else {
              for (const media of igResult.mediaItems) {
                const mId = (media.id || '').trim();
                const mCaption = (media.caption || '').trim().slice(0, 600);
                if (mId && mCaption) rememberMetaPostCaption(mId, mCaption);
              }

              let igDirectLookupCount = 0;
              for (const entry of igResult.flatComments) {
                const c = entry.comment;
                if (!c.id || seenCommentIds.has(`ig:${c.id}`)) continue;
                seenCommentIds.add(`ig:${c.id}`);
                igChecked += 1;
                let fromId = c.from?.id || '';
                let uname = cleanIgUsername(c.from?.username || c.username);
                if (!fromId && !uname && igDirectLookupCount < 25) {
                  igDirectLookupCount += 1;
                  try {
                    const cUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(c.id)}`);
                    cUrl.searchParams.set('fields', 'username,from{id,username}');
                    cUrl.searchParams.set('access_token', pageToken);
                    let cRes = await fetch(cUrl.toString());
                    if (!cRes.ok) {
                      const fallbackUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(c.id)}`);
                      fallbackUrl.searchParams.set('fields', 'username');
                      fallbackUrl.searchParams.set('access_token', pageToken);
                      cRes = await fetch(fallbackUrl.toString());
                    }
                    if (cRes.ok) {
                      const cJson = (await cRes.json()) as {
                        username?: string;
                        from?: { id?: string; username?: string };
                      };
                      fromId = fromId || cJson.from?.id || '';
                      uname = uname || cleanIgUsername(cJson.from?.username || cJson.username);
                    }
                  } catch {
                    // ignore
                  }
                }
                if (
                  isSelfInstagramComment({
                    fromId,
                    username: uname,
                    igAccountId,
                    igUsername,
                  })
                ) {
                  igSelfCommentsSkipped += 1;
                  continue;
                }
                const commentText = (c.text || c.message || '').trim();
                if (!commentText) continue;
                const rawEventId = `cmt-${c.id}`;
                const dedupKey = `${storeId}:${rawEventId}`;
                if (!force && ackedSyncCommentIds.has(dedupKey)) {
                  continue;
                }
                const { senderId, senderName } = buildInstagramCommentIdentity({
                  commentId: c.id,
                  fromId,
                  username: uname,
                });
                rememberSenderCommentId(storeId, 'instagram', senderId, c.id);
                syncedEvents.push({
                  id: rawEventId,
                  storeId,
                  channel: 'instagram',
                  sourceType: 'comment',
                  sourcePageId: pageId || undefined,
                  sourcePageName: pageName || undefined,
                  sourceIgUsername: igHandle || undefined,
                  commentId: c.id,
                  postId: entry.mediaId || undefined,
                  postCaption: entry.mediaCaption ? entry.mediaCaption.slice(0, 400) : undefined,
                  senderId,
                  senderName,
                  text: commentText.slice(0, 1800),
                  receivedAt: c.timestamp || c.created_time || new Date().toISOString(),
                  autoReplied: false,
                });
              }
            }
          } catch (err) {
            const label = igUsername ? `@${igUsername}` : pageName;
            errors.push(
              `${label} (IG): ${err instanceof Error ? err.message : 'Network error reading IG comments.'}`
            );
          }
        }

        // Sync Facebook Messenger DMs (and Instagram DMs when linked) directly via Graph API conversations
        if (pageId) {
          const dmPlatforms: Array<'messenger' | 'instagram'> = igAccountId
            ? ['messenger', 'instagram']
            : ['messenger'];
          const dmResults = await Promise.all(
            dmPlatforms.map((platform) =>
              fetchMetaConversationsMessages({
                graphBaseUrl: META_GRAPH_BASE_URL,
                pageId,
                pageToken,
                platform,
                igAccountId,
                igUsername,
              }).then((r) => ({ platform, ...r }))
            )
          );

          for (const dmRes of dmResults) {
            if (!dmRes.ok) {
              if (dmRes.platform === 'messenger' && dmRes.error) {
                errors.push(`${pageName} (Messenger): ${dmRes.error}`);
              }
              continue;
            }
            if (dmRes.platform === 'instagram') {
              igDmsChecked += dmRes.messagesChecked;
            } else {
              fbDmsChecked += dmRes.messagesChecked;
            }
            for (const dm of dmRes.items) {
              const dedupKey = `${storeId}:${dm.id}`;
              if (!force && (ackedSyncCommentIds.has(dedupKey) || processedEventIds.has(dedupKey))) {
                continue;
              }
              if (seenCommentIds.has(`dm:${dm.id}`)) continue;
              seenCommentIds.add(`dm:${dm.id}`);
              syncedEvents.push({
                id: dm.id,
                storeId,
                channel: dm.channel,
                sourceType: 'dm',
                sourcePageId: pageId,
                sourcePageName: pageName,
                sourceIgUsername:
                  dm.channel === 'instagram' && igUsername ? `@${igUsername}` : undefined,
                senderId: dm.senderId,
                senderName: dm.senderName,
                text: dm.text,
                receivedAt: dm.receivedAt,
              });
            }
          }
        }
      }

      const igNotice =
        igAccountsLinked === 0 && pagesToSync.length > 0
          ? `No Instagram Professional (Business/Creator) account was found linked to ${igMissingPages.join(', ') || 'your connected Facebook Page'}. Link your Instagram account to that Facebook Page in Meta Page Settings → Linked Accounts and reconnect Meta Apps.`
          : undefined;

      const fbSyncedCount = syncedEvents.filter(
        (e) => e.channel === 'facebook' && e.sourceType !== 'dm'
      ).length;
      const igSyncedCount = syncedEvents.filter(
        (e) => e.channel === 'instagram' && e.sourceType !== 'dm'
      ).length;
      const fbDmsSynced = syncedEvents.filter(
        (e) => e.channel === 'facebook' && e.sourceType === 'dm'
      ).length;
      const igDmsSynced = syncedEvents.filter(
        (e) => e.channel === 'instagram' && e.sourceType === 'dm'
      ).length;

      if (syncedEvents.length > 0 || force) {
        recordStoreDiagnostic(
          storeId,
          errors.length > 0 && syncedEvents.length === 0 ? 'error' : 'ok',
          `Sync across ${pagesToSync.length} Page${pagesToSync.length === 1 ? '' : 's'} (${igAccountsLinked} IG linked) checked ${fbDmsChecked} FB DMs, ${igDmsChecked} IG DMs, ${fbChecked} FB comments & ${igChecked} IG comments; ${syncedEvents.length} ready for Inbox${errors.length > 0 ? ` (${errors[0]})` : ''}.`
        );
      }
      res.json({
        ok: true,
        events: syncedEvents,
        pagesChecked: pagesToSync.length,
        igAccountsLinked,
        fbCommentsChecked: fbChecked,
        fbSyncedCount,
        fbSelfCommentsSkipped,
        igCommentsChecked: igChecked,
        igSyncedCount,
        igSelfCommentsSkipped,
        fbDmsChecked,
        fbDmsSynced,
        igDmsChecked,
        igDmsSynced,
        ...(igNotice ? { igNotice } : {}),
        errors,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to sync Meta Page comments.',
      });
    }
  });

  app.post('/api/channels/sync-catalog', async (req: Request, res: Response) => {
    const body = req.body as { storeId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const pageToken = resolveMetaPageToken(storeId);
    if (!pageToken) {
      res.status(400).json({
        ok: false,
        error:
          'Connect your Facebook/Instagram Page first (or use Import CSV below to bulk upload products).',
      });
      return;
    }
    try {
      const catsUrl = new URL(`${META_GRAPH_BASE_URL}/me/product_catalogs`);
      catsUrl.searchParams.set('fields', 'id,name');
      catsUrl.searchParams.set('access_token', pageToken);
      const catsRes = await fetch(catsUrl.toString());
      const catsData = (await catsRes.json()) as {
        data?: Array<{ id?: string; name?: string }>;
        error?: { message?: string };
      };
      if (!catsRes.ok || catsData.error) {
        res.status(502).json({
          ok: false,
          error:
            catsData.error?.message ||
            'Could not read Meta Commerce Catalogs for this Page. Ensure catalog_management permission is granted.',
        });
        return;
      }
      const catalog = catsData.data?.[0];
      if (!catalog?.id) {
        res.status(404).json({
          ok: false,
          error:
            'No Meta Commerce Catalog is linked to this Facebook Page yet. You can import products via CSV below.',
        });
        return;
      }
      const itemsUrl = new URL(
        `${META_GRAPH_BASE_URL}/${encodeURIComponent(catalog.id)}/products`
      );
      itemsUrl.searchParams.set(
        'fields',
        'id,retailer_id,name,description,price,availability,inventory'
      );
      itemsUrl.searchParams.set('limit', '60');
      itemsUrl.searchParams.set('access_token', pageToken);
      const itemsRes = await fetch(itemsUrl.toString());
      const itemsData = (await itemsRes.json()) as {
        data?: Array<{
          id?: string;
          retailer_id?: string;
          name?: string;
          description?: string;
          price?: unknown;
          availability?: string;
          inventory?: unknown;
        }>;
        error?: { message?: string };
      };
      if (!itemsRes.ok || itemsData.error) {
        res.status(502).json({
          ok: false,
          error: itemsData.error?.message || 'Failed to read products from Meta Catalog.',
        });
        return;
      }
      const normalizedProducts = (itemsData.data ?? []).map((item, idx) => {
        const inStock = (item.availability || '').toLowerCase() !== 'out of stock';
        const stock =
          typeof item.inventory === 'number' && Number.isFinite(item.inventory)
            ? Math.max(0, Math.round(item.inventory))
            : inStock
              ? 15
              : 0;
        return {
          sku: String(item.retailer_id || item.id || `META-${idx + 1}`).slice(0, 40),
          name: String(item.name || 'Meta Catalog Item').slice(0, 120),
          price: parseMetaCatalogPrice(item.price),
          stock,
          variants: [],
          description: String(item.description || '').slice(0, 500),
          active: inStock && stock > 0,
        };
      });
      res.json({
        ok: true,
        catalogName: catalog.name || 'Meta Commerce Catalog',
        products: normalizedProducts,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Meta Catalog sync failed.',
      });
    }
  });

  app.get('/api/channels/temp-media/:token', (req: Request, res: Response) => {
    const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
    const entry = tempSocialMediaStore.get(token);
    if (!entry || entry.expiresAt <= Date.now()) {
      tempSocialMediaStore.delete(token);
      res.status(404).send('Media expired');
      return;
    }
    res.setHeader('Content-Type', entry.mime);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(entry.buf);
  });

  // List recent Facebook Page posts with images so products can reuse FB-hosted photos without server disk storage
  app.get('/api/channels/meta/page-posts', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const connectedPagesList = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const fallbackPageId = resolveMetaPageId(storeId) || '';
    const targetPages: ConnectedMetaPage[] =
      connectedPagesList.length > 0
        ? connectedPagesList
        : fallbackToken
          ? [
              {
                pageId: fallbackPageId,
                pageName: 'Facebook Page',
                pageAccessToken: fallbackToken,
                igAccountId: '',
                igUsername: '',
              },
            ]
          : [];

    if (targetPages.length === 0) {
      res.status(400).json({
        ok: false,
        needsReconnect: true,
        error:
          'Meta Page access token is not active on this server. Connect your Facebook Page in Store Settings → Social Channels first.',
      });
      return;
    }

    interface FbPagePostItem {
      id: string;
      pageId: string;
      pageName: string;
      message: string;
      imageUrl: string;
      createdTime: string;
      permalinkUrl: string;
    }

    try {
      const allPosts: FbPagePostItem[] = [];
      const seenIds = new Set<string>();
      const errors: string[] = [];

      await Promise.all(
        targetPages.slice(0, 4).map(async (page) => {
          const token = page.pageAccessToken;
          let pageId = String(page.pageId || '').trim();
          let pageName = String(page.pageName || pageId || 'Facebook Page').trim();
          if (!token) return;

          if (!pageId) {
            try {
              const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
              meUrl.searchParams.set('fields', 'id,name');
              meUrl.searchParams.set('access_token', token);
              const meRes = await fetch(meUrl.toString());
              const meData = (await meRes.json()) as { id?: string; name?: string };
              if (meRes.ok && meData.id) {
                pageId = meData.id;
                pageName = pageName || meData.name || 'Facebook Page';
              }
            } catch {
              // continue
            }
          }
          if (!pageId) return;

          const fetchEdge = async (edge: 'published_posts' | 'posts') => {
            const url = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/${edge}`);
            url.searchParams.set(
              'fields',
              'id,message,full_picture,attachments{media{image{src}},subattachments{media{image{src}}}},created_time,permalink_url'
            );
            url.searchParams.set('limit', '15');
            url.searchParams.set('access_token', token);
            const r = await fetch(url.toString());
            const j = (await r.json()) as {
              data?: Array<{
                id?: string;
                message?: string;
                full_picture?: string;
                created_time?: string;
                permalink_url?: string;
                attachments?: {
                  data?: Array<{
                    media?: { image?: { src?: string } };
                    subattachments?: { data?: Array<{ media?: { image?: { src?: string } } }> };
                  }>;
                };
              }>;
              error?: { message?: string };
            };
            return { ok: r.ok && !j.error, data: j.data ?? [], error: j.error?.message };
          };

          let edgeRes = await fetchEdge('published_posts');
          if (!edgeRes.ok || edgeRes.data.length === 0) {
            const fallbackEdge = await fetchEdge('posts');
            if (fallbackEdge.ok && fallbackEdge.data.length > 0) {
              edgeRes = fallbackEdge;
            } else if (!edgeRes.ok && fallbackEdge.error) {
              errors.push(fallbackEdge.error);
            }
          }
          if (!edgeRes.ok && edgeRes.error) {
            errors.push(edgeRes.error);
          }

          for (const raw of edgeRes.data) {
            const id = String(raw.id || '').trim();
            if (!id || seenIds.has(id)) continue;
            const att0 = raw.attachments?.data?.[0];
            const sub0 = att0?.subattachments?.data?.[0];
            const candidate =
              att0?.media?.image?.src ||
              sub0?.media?.image?.src ||
              raw.full_picture ||
              '';
            const cleanImg = typeof candidate === 'string' && candidate.startsWith('https://')
              ? candidate.slice(0, 1500)
              : '';
            if (!cleanImg) continue;
            seenIds.add(id);
            allPosts.push({
              id,
              pageId,
              pageName,
              message: String(raw.message || '').trim().slice(0, 240),
              imageUrl: cleanImg,
              createdTime: String(raw.created_time || ''),
              permalinkUrl:
                typeof raw.permalink_url === 'string' && raw.permalink_url.startsWith('https://')
                  ? raw.permalink_url
                  : '',
            });
          }
        })
      );

      allPosts.sort((a, b) => (b.createdTime || '').localeCompare(a.createdTime || ''));
      if (allPosts.length === 0 && errors.length > 0) {
        res.status(502).json({
          ok: false,
          error: errors[0] || 'Could not load Facebook Page posts.',
        });
        return;
      }
      res.json({ ok: true, posts: allPosts.slice(0, 24) });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to load Facebook Page posts.',
      });
    }
  });

  // Multi-page Facebook & linked Instagram publishing
  app.post('/api/channels/post-social', async (req: Request, res: Response) => {
    const body = req.body as Record<string, unknown>;
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ ok: false, error: access.error });
      return;
    }
    const { storeId } = access;
    const connectedPagesList = getStoreConnectedPages(storeId);
    const fallbackToken = resolveMetaPageToken(storeId);
    const fallbackPageId = resolveMetaPageId(storeId) || '';

    const targetPages: ConnectedMetaPage[] =
      connectedPagesList.length > 0
        ? connectedPagesList
        : fallbackToken
          ? [
              {
                pageId: fallbackPageId,
                pageName: 'Facebook Page',
                pageAccessToken: fallbackToken,
                igAccountId: '',
                igUsername: '',
              },
            ]
          : [];

    if (targetPages.length === 0) {
      res.status(400).json({
        ok: false,
        needsReconnect: true,
        error:
          'Meta Page access token is not active on this server. Open Store Setup & Channels and click Connect / Reconnect Page.',
      });
      return;
    }

    const rawTarget = typeof body?.target === 'string' ? body.target : 'facebook';
    const target: 'facebook' | 'instagram' | 'both' =
      rawTarget === 'instagram' || rawTarget === 'both' ? rawTarget : 'facebook';
    const hasExplicitSelection =
      Array.isArray(body?.targetPageIds) || Array.isArray(body?.targetIgAccountIds);
    const requestedFbPageIds = new Set(
      Array.isArray(body?.targetPageIds)
        ? body.targetPageIds
            .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
            .map((v) => v.trim())
        : []
    );
    const requestedIgTargets = new Set(
      Array.isArray(body?.targetIgAccountIds)
        ? body.targetIgAccountIds
            .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
            .map((v) => v.trim().toLowerCase())
        : []
    );
    if (hasExplicitSelection && requestedFbPageIds.size === 0 && requestedIgTargets.size === 0) {
      res.status(400).json({
        ok: false,
        error: 'Select at least one Facebook Page or Instagram account to publish to.',
      });
      return;
    }
    const cleanHook = typeof body?.hook === 'string' ? body.hook.trim().slice(0, 200) : '';
    const cleanSku = typeof body?.sku === 'string' ? body.sku.trim().slice(0, 60) : '';
    const cleanName = typeof body?.name === 'string' ? body.name.trim().slice(0, 140) : '';
    const cleanPrice =
      typeof body?.priceFormatted === 'string' ? body.priceFormatted.trim().slice(0, 40) : '';
    const cleanDesc =
      typeof body?.description === 'string' ? body.description.trim().slice(0, 800) : '';
    const cleanVariants = Array.isArray(body?.variants)
      ? body.variants
          .filter((v): v is string => typeof v === 'string' && Boolean(v.trim()))
          .slice(0, 10)
      : [];
    const stockNum =
      typeof body?.stock === 'number' && Number.isFinite(body.stock)
        ? Math.max(0, Math.round(body.stock))
        : null;
    let message = typeof body?.message === 'string' ? body.message.trim().slice(0, 2200) : '';
    if (!message && cleanName) {
      const lines: string[] = [];
      if (cleanHook) lines.push(cleanHook, '');
      lines.push(`${cleanName}${cleanSku ? ` (SKU: ${cleanSku})` : ''}`);
      if (cleanPrice || stockNum !== null) {
        const metaParts: string[] = [];
        if (cleanPrice) metaParts.push(`Price: ${cleanPrice}`);
        if (stockNum !== null) metaParts.push(`Stock: ${stockNum} available`);
        lines.push(metaParts.join(' · '));
      }
      if (cleanVariants.length > 0) {
        lines.push(`Options: ${cleanVariants.join(', ')}`);
      }
      if (cleanDesc) {
        lines.push('', cleanDesc);
      }
      lines.push('', 'Comment "pp" or message us directly to order!');
      message = lines.join('\n').trim();
    }
    if (!message) {
      res.status(400).json({ ok: false, error: 'Post message cannot be empty.' });
      return;
    }

    let safeImageUrl = '';
    if (typeof body?.imageUrl === 'string' && body.imageUrl.trim()) {
      try {
        const parsed = new URL(body.imageUrl.trim());
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          safeImageUrl = parsed.toString().slice(0, 1000);
        }
      } catch {
        res.status(400).json({
          ok: false,
          error: 'Product Image URL must be a valid https:// image link.',
        });
        return;
      }
    }

    let uploadedImage: { buf: Buffer; mime: string; ext: string } | null = null;
    let verifiedExternalImageUrl = '';
    if (typeof body?.imageDataUrl === 'string' && body.imageDataUrl.trim()) {
      const match = body.imageDataUrl
        .trim()
        .match(/^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([A-Za-z0-9+/=]+)$/);
      if (!match) {
        res.status(400).json({
          ok: false,
          error: 'Unsupported image format. Please upload a PNG, JPG, WEBP, or GIF image.',
        });
        return;
      }
      const mime = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
      const ext =
        mime === 'image/png'
          ? 'png'
          : mime === 'image/webp'
            ? 'webp'
            : mime === 'image/gif'
              ? 'gif'
              : 'jpg';
      const buf = Buffer.from(match[2], 'base64');
      if (buf.length === 0 || buf.length > 6 * 1024 * 1024) {
        res.status(400).json({ ok: false, error: 'Uploaded image must be under 6 MB.' });
        return;
      }
      uploadedImage = { buf, mime, ext };
    } else if (safeImageUrl) {
      try {
        const parsedImg = new URL(safeImageUrl);
        const mediaMatch = parsedImg.pathname.match(
          /^\/api\/media\/([a-f0-9]{32}\.(jpg|png|webp|gif))$/
        );
        if (mediaMatch) {
          const mediaFile = getLocalMediaFilePath(mediaMatch[1]);
          if (mediaFile) {
            uploadedImage = {
              buf: fs.readFileSync(mediaFile.path),
              mime: mediaFile.mime,
              ext: mediaMatch[2],
            };
          }
        } else if (!isPrivatePreviewHost(parsedImg.hostname)) {
          verifiedExternalImageUrl = safeImageUrl;
          const fetched = await fetchExternalImageSafely(safeImageUrl);
          if (fetched) {
            uploadedImage = fetched;
          }
        }
      } catch {
        // Fallback to URL directly
      }
    }

    const formatMetaPublishError = async (
      platform: 'Facebook' | 'Instagram',
      tokenForDebug: string,
      errObj: { code?: number; message?: string } | undefined,
      fallback: string
    ): Promise<string> => {
      const rawMsg = errObj?.message || fallback;
      const code = errObj?.code;
      const lower = rawMsg.toLowerCase();
      if (
        code === 200 ||
        code === 10 ||
        lower.includes('pages_manage_posts') ||
        lower.includes('instagram_content_publish') ||
        lower.includes('requires permission') ||
        lower.includes('permission')
      ) {
        let grantedHint = '';
        const appId = normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID');
        const appSecret = normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET');
        if (appId && appSecret) {
          try {
            const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
            dbgUrl.searchParams.set('input_token', tokenForDebug);
            dbgUrl.searchParams.set('access_token', `${appId}|${appSecret}`);
            const dbgRes = await fetch(dbgUrl.toString());
            if (dbgRes.ok) {
              const dbg = (await dbgRes.json()) as { data?: { scopes?: string[] } };
              const scopes = dbg.data?.scopes;
              if (Array.isArray(scopes) && scopes.length > 0) {
                grantedHint = ` Current token permissions: [${scopes.join(', ')}].`;
              }
            }
          } catch {
            // ignore
          }
        }
        return `${platform} denied publishing: ${rawMsg}.${grantedHint} In Store Setup & Channels, reconnect Meta and accept the ${platform} publishing permission.`;
      }
      return `${platform} error${code ? ` (#${code})` : ''}: ${rawMsg}`;
    };

    try {
      const fbPostIds: string[] = [];
      const igPostIds: string[] = [];
      const fbErrors: string[] = [];
      const igErrors: string[] = [];
      let anyFbOk = false;
      let anyIgOk = false;

      // Publish sequentially or concurrently per page; we run pages in parallel
      // and ensure each page handles both its Facebook feed/photo and its linked IG account.
      const pageResults = await Promise.all(
        targetPages.map(async (page) => {
          const token = page.pageAccessToken;
          let pageId = String(page.pageId || '').trim();
          let pageName = String(page.pageName || pageId || 'Facebook Page').trim();
          let igUserId = String(page.igAccountId || '').trim();

          let fbOk = false;
          let fbPostId: string | null = null;
          let fbPhotoId: string | null = null;
          let fbError: string | null = null;
          let igOk = false;
          let igPostId: string | null = null;
          let igError: string | null = null;

          const rawIgUsernameNorm = String(page.igUsername || '').replace(/^@/, '').trim().toLowerCase();
          const shouldPublishFb = hasExplicitSelection
            ? requestedFbPageIds.has(pageId)
            : target === 'facebook' || target === 'both';
          const shouldPublishIg = hasExplicitSelection
            ? Boolean(
                (igUserId && requestedIgTargets.has(igUserId.toLowerCase())) ||
                  (rawIgUsernameNorm && requestedIgTargets.has(rawIgUsernameNorm)) ||
                  (rawIgUsernameNorm && requestedIgTargets.has(`@${rawIgUsernameNorm}`)) ||
                  requestedIgTargets.has(pageId.toLowerCase())
              )
            : target === 'instagram' || target === 'both';
          const igLabel = page.igUsername
            ? page.igUsername.startsWith('@')
              ? page.igUsername
              : `@${page.igUsername}`
            : `${pageName} (Instagram)`;

          if (!shouldPublishFb && !shouldPublishIg) {
            return {
              pageId,
              pageName,
              igLabel,
              attemptedFb: false,
              attemptedIg: false,
              fbOk: false,
              fbPostId: null,
              fbError: null,
              igOk: false,
              igPostId: null,
              igError: null,
            };
          }

          if (!pageId || (shouldPublishIg && !igUserId)) {
            try {
              const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
              meUrl.searchParams.set(
                'fields',
                'id,name,instagram_business_account{id,username},connected_instagram_account{id,username}'
              );
              meUrl.searchParams.set('access_token', token);
              const meRes = await fetch(meUrl.toString());
              const meData = (await meRes.json()) as {
                id?: string;
                name?: string;
                instagram_business_account?: { id?: string; username?: string };
                connected_instagram_account?: { id?: string; username?: string };
                error?: { message?: string };
              };
              if (!meRes.ok || meData.error || !meData.id) {
                const msg =
                  meData.error?.message ||
                  'Could not verify the connected Facebook Page with Meta Graph API.';
                return {
                  pageId,
                  pageName,
                  igLabel,
                  attemptedFb: shouldPublishFb,
                  attemptedIg: shouldPublishIg,
                  fbOk: false,
                  fbPostId: null,
                  fbError: shouldPublishFb ? `${pageName}: ${msg}` : null,
                  igOk: false,
                  igPostId: null,
                  igError: shouldPublishIg ? `${igLabel}: ${msg}` : null,
                };
              }
              pageId = pageId || meData.id;
              pageName = pageName || meData.name || 'Facebook Page';
              const igNode = meData.instagram_business_account ?? meData.connected_instagram_account;
              igUserId = igUserId || String(igNode?.id || '');
            } catch (err) {
              const msg = err instanceof Error ? err.message : 'Meta Graph verification failed.';
              return {
                pageId,
                pageName,
                igLabel,
                attemptedFb: shouldPublishFb,
                attemptedIg: shouldPublishIg,
                fbOk: false,
                fbPostId: null,
                fbError: shouldPublishFb ? `${pageName}: ${msg}` : null,
                igOk: false,
                igPostId: null,
                igError: shouldPublishIg ? `${igLabel}: ${msg}` : null,
              };
            }
          }

          // 1) Facebook publish
          if (shouldPublishFb) {
            if (uploadedImage) {
              const form = new FormData();
              const bytes = new Uint8Array(uploadedImage.buf);
              form.append(
                'source',
                new Blob([bytes], { type: uploadedImage.mime }),
                `product.${uploadedImage.ext}`
              );
              form.append('caption', message);
              form.append('published', 'true');
              form.append('access_token', token);
              const fbRes = await fetch(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/photos`,
                { method: 'POST', body: form }
              );
              const fbData = (await fbRes.json()) as {
                id?: string;
                post_id?: string;
                error?: { code?: number; message?: string };
              };
              if (fbRes.ok && !fbData.error && (fbData.post_id || fbData.id)) {
                fbOk = true;
                fbPostId = fbData.post_id || fbData.id || null;
                fbPhotoId = fbData.id || null;
              } else {
                fbError = await formatMetaPublishError(
                  'Facebook',
                  token,
                  fbData.error,
                  'Photo upload failed.'
                );
              }
            } else if (safeImageUrl) {
              const photoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/photos`
              );
              photoUrl.searchParams.set('url', safeImageUrl);
              photoUrl.searchParams.set('caption', message);
              photoUrl.searchParams.set('published', 'true');
              photoUrl.searchParams.set('access_token', token);
              const fbRes = await fetch(photoUrl.toString(), { method: 'POST' });
              const fbData = (await fbRes.json()) as {
                id?: string;
                post_id?: string;
                error?: { code?: number; message?: string };
              };
              if (fbRes.ok && !fbData.error && (fbData.post_id || fbData.id)) {
                fbOk = true;
                fbPostId = fbData.post_id || fbData.id || null;
                fbPhotoId = fbData.id || null;
              } else {
                fbError = await formatMetaPublishError(
                  'Facebook',
                  token,
                  fbData.error,
                  'Image URL post failed.'
                );
              }
            } else {
              const feedUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}/feed`
              );
              feedUrl.searchParams.set('access_token', token);
              const fbRes = await fetch(feedUrl.toString(), {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ message }),
              });
              const fbData = (await fbRes.json()) as {
                id?: string;
                error?: { code?: number; message?: string };
              };
              if (fbRes.ok && !fbData.error && fbData.id) {
                fbOk = true;
                fbPostId = fbData.id;
              } else {
                fbError = await formatMetaPublishError(
                  'Facebook',
                  token,
                  fbData.error,
                  'Feed post failed.'
                );
              }
            }
          }

          // Resolve Facebook-hosted CDN URL from the saved post/photo so products & IG don't depend on local disk
          let fbImageUrl: string | null = null;
          if (fbOk && fbPhotoId) {
            try {
              const photoInfoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(fbPhotoId)}`
              );
              photoInfoUrl.searchParams.set('fields', 'images');
              photoInfoUrl.searchParams.set('access_token', token);
              const photoInfoRes = await fetch(photoInfoUrl.toString());
              if (photoInfoRes.ok) {
                const photoInfo = (await photoInfoRes.json()) as {
                  images?: Array<{ source?: string; width?: number }>;
                };
                const sorted = [...(photoInfo.images ?? [])].sort(
                  (a, b) => (b.width ?? 0) - (a.width ?? 0)
                );
                if (sorted[0]?.source && sorted[0].source.startsWith('https://')) {
                  fbImageUrl = sorted[0].source;
                }
              }
            } catch {
              // Fallback to post lookup below
            }
          }
          if (fbOk && !fbImageUrl && fbPostId) {
            try {
              const postInfoUrl = new URL(
                `${META_GRAPH_BASE_URL}/${encodeURIComponent(fbPostId)}`
              );
              postInfoUrl.searchParams.set('fields', 'full_picture,attachments{media{image{src}}}');
              postInfoUrl.searchParams.set('access_token', token);
              const postInfoRes = await fetch(postInfoUrl.toString());
              if (postInfoRes.ok) {
                const postInfo = (await postInfoRes.json()) as {
                  full_picture?: string;
                  attachments?: { data?: Array<{ media?: { image?: { src?: string } } }> };
                };
                const candidate =
                  postInfo.attachments?.data?.[0]?.media?.image?.src ||
                  postInfo.full_picture ||
                  '';
                if (candidate.startsWith('https://')) {
                  fbImageUrl = candidate;
                }
              }
            } catch {
              // Ignore fallback error
            }
          }

          // 2) Instagram publish (for pages with a linked IG Business account)
          let tempMediaToken: string | null = null;
          if (shouldPublishIg) {
            if (!igUserId) {
              igError =
                hasExplicitSelection || target === 'instagram' || targetPages.length === 1
                  ? 'No Instagram Business Account is linked to this Facebook Page.'
                  : null;
            } else {
              let igImageUrl = verifiedExternalImageUrl || fbImageUrl || '';
              if (!igImageUrl && uploadedImage) {
                const appUrl = getAppUrl();
                if (appUrl.startsWith('https://') && !appUrl.includes('localhost')) {
                  const now = Date.now();
                  for (const [k, v] of tempSocialMediaStore.entries()) {
                    if (v.expiresAt <= now) tempSocialMediaStore.delete(k);
                  }
                  tempMediaToken = crypto.randomBytes(16).toString('hex');
                  tempSocialMediaStore.set(tempMediaToken, {
                    buf: uploadedImage.buf,
                    mime: uploadedImage.mime,
                    expiresAt: now + 3 * 60 * 1000,
                  });
                  igImageUrl = `${appUrl}/api/channels/temp-media/${tempMediaToken}`;
                }
              }
              if (!igImageUrl && safeImageUrl && !isPrivatePreviewHost(new URL(safeImageUrl).hostname)) {
                igImageUrl = safeImageUrl;
              }
              if (!igImageUrl) {
                igError =
                  'Instagram requires a public HTTPS Image URL (or an uploaded photo from your Published App URL).';
              } else {
                const containerUrl = new URL(
                  `${META_GRAPH_BASE_URL}/${encodeURIComponent(igUserId)}/media`
                );
                containerUrl.searchParams.set('image_url', igImageUrl);
                containerUrl.searchParams.set('caption', message);
                containerUrl.searchParams.set('access_token', token);
                const containerRes = await fetch(containerUrl.toString(), { method: 'POST' });
                const containerData = (await containerRes.json()) as {
                  id?: string;
                  error?: { code?: number; message?: string };
                };
                if (!containerRes.ok || containerData.error || !containerData.id) {
                  igError = await formatMetaPublishError(
                    'Instagram',
                    token,
                    containerData.error,
                    'Could not create Instagram media container.'
                  );
                } else {
                  const publishUrl = new URL(
                    `${META_GRAPH_BASE_URL}/${encodeURIComponent(igUserId)}/media_publish`
                  );
                  publishUrl.searchParams.set('creation_id', containerData.id);
                  publishUrl.searchParams.set('access_token', token);
                  const pubRes = await fetch(publishUrl.toString(), { method: 'POST' });
                  const pubData = (await pubRes.json()) as {
                    id?: string;
                    error?: { code?: number; message?: string };
                  };
                  if (pubRes.ok && !pubData.error && pubData.id) {
                    igOk = true;
                    igPostId = pubData.id;
                  } else {
                    igError = await formatMetaPublishError(
                      'Instagram',
                      token,
                      pubData.error,
                      'Could not publish Instagram media container.'
                    );
                  }
                }
              }
            }
            if (tempMediaToken) {
              tempSocialMediaStore.delete(tempMediaToken);
            }
          }

          return {
            pageId,
            pageName,
            igLabel,
            attemptedFb: shouldPublishFb,
            attemptedIg: shouldPublishIg,
            fbOk,
            fbPostId,
            fbImageUrl,
            fbError: fbError ? `${pageName}: ${fbError}` : null,
            igOk,
            igPostId,
            igError: igError ? `${igLabel}: ${igError}` : null,
          };
        })
      );

      const perTargetResults: Array<{
        channel: 'facebook' | 'instagram';
        pageId: string;
        label: string;
        ok: boolean;
        postId: string | null;
        error: string | null;
      }> = [];
      const fbImageUrls: string[] = [];
      let attemptedAnyFb = false;
      let attemptedAnyIg = false;

      for (const r of pageResults) {
        if (r.attemptedFb) {
          attemptedAnyFb = true;
          perTargetResults.push({
            channel: 'facebook',
            pageId: r.pageId,
            label: r.pageName,
            ok: r.fbOk,
            postId: r.fbPostId,
            error: r.fbError,
          });
        }
        if (r.fbOk) {
          anyFbOk = true;
          if (r.fbPostId) fbPostIds.push(r.fbPostId);
          if (r.fbImageUrl) fbImageUrls.push(r.fbImageUrl);
        }
        if (r.fbError) fbErrors.push(r.fbError);
        if (r.attemptedIg) {
          attemptedAnyIg = true;
          perTargetResults.push({
            channel: 'instagram',
            pageId: r.pageId,
            label: r.igLabel,
            ok: r.igOk,
            postId: r.igPostId,
            error: r.igError,
          });
        }
        if (r.igOk) {
          anyIgOk = true;
          if (r.igPostId) igPostIds.push(r.igPostId);
        }
        if (r.igError) igErrors.push(r.igError);
      }

      const combinedFbError = fbErrors.length > 0 ? fbErrors.join(' | ') : null;
      const combinedIgError = igErrors.length > 0 ? igErrors.join(' | ') : null;

      if (hasExplicitSelection && !attemptedAnyFb && !attemptedAnyIg) {
        res.status(400).json({
          ok: false,
          error: 'None of the selected Facebook Pages or Instagram handles are currently connected.',
        });
        return;
      }

      if (!anyFbOk && !anyIgOk) {
        const combined = [combinedFbError, combinedIgError].filter(Boolean).join(' | ');
        recordStoreDiagnostic(storeId, 'error', combined || 'Meta social publishing failed.');
        res.status(502).json({
          ok: false,
          results: perTargetResults,
          error: combined || 'Failed to publish to selected Facebook/Instagram accounts.',
        });
        return;
      }

      recordStoreDiagnostic(
        storeId,
        'ok',
        `Published product post${fbPostIds.length > 0 ? ` (FB ${fbPostIds.join(', ')})` : ''}${igPostIds.length > 0 ? ` (IG ${igPostIds.join(', ')})` : ''}.`
      );
      res.json({
        ok: true,
        fbOk: anyFbOk,
        fbPostId: fbPostIds[0] || null,
        fbPostIds,
        fbImageUrl: fbImageUrls[0] || null,
        fbImageUrls,
        fbError: combinedFbError,
        igOk: anyIgOk,
        igPostId: igPostIds[0] || null,
        igPostIds,
        igError: combinedIgError,
        results: perTargetResults,
      });
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to publish post to Meta.',
      });
    }
  });

  // Meta & WhatsApp webhook verification
  const handleMetaWebhookVerification = (req: Request, res: Response) => {
    const verifyToken = normalizeSecretEnv(
      process.env.META_WEBHOOK_VERIFY_TOKEN,
      'META_WEBHOOK_VERIFY_TOKEN'
    );
    if (!verifyToken) {
      globalVerifyDiagnostic = {
        at: new Date().toISOString(),
        status: 'error',
        detail: 'Verification request received, but META_WEBHOOK_VERIFY_TOKEN is not set.',
      };
      res.status(503).json({
        error: 'META_WEBHOOK_VERIFY_TOKEN is not configured in server secrets.',
      });
      return;
    }
    const mode = req.query['hub.mode'];
    const token = req.query['hub.verify_token'];
    const challenge = req.query['hub.challenge'];
    if (
      mode === 'subscribe' &&
      typeof token === 'string' &&
      token.trim() === verifyToken &&
      typeof challenge === 'string'
    ) {
      globalVerifyDiagnostic = {
        at: new Date().toISOString(),
        status: 'verified',
        detail: `Webhook verification challenge succeeded on ${req.path}.`,
      };
      res.status(200).send(challenge);
      return;
    }
    globalVerifyDiagnostic = {
      at: new Date().toISOString(),
      status: 'rejected',
      detail: `Verification token mismatch on GET ${req.path}.`,
    };
    res.status(403).send('Forbidden');
  };
  app.get('/api/webhooks/meta', handleMetaWebhookVerification);
  app.get('/api/webhooks/whatsapp', handleMetaWebhookVerification);

  const verifyMetaWebhookSignature = (req: RawRequestWithBody, res: Response): boolean => {
    const appSecret = normalizeSecretEnv(process.env.META_APP_SECRET, 'META_APP_SECRET');
    if (!appSecret) {
      globalVerifyDiagnostic = {
        at: new Date().toISOString(),
        status: 'error',
        detail: 'Incoming Meta/WhatsApp POST received, but META_APP_SECRET is not set.',
      };
      res.status(503).json({
        error: 'META_APP_SECRET is not configured in server secrets.',
      });
      return false;
    }
    const signatureHeader = req.headers['x-hub-signature-256'];
    const rawBody = req.rawBody;
    if (typeof signatureHeader !== 'string' || !rawBody) {
      globalVerifyDiagnostic = {
        at: new Date().toISOString(),
        status: 'rejected',
        detail: 'Incoming webhook POST missing X-Hub-Signature-256 header.',
      };
      res.status(401).json({ error: 'Missing webhook signature.' });
      return false;
    }
    const expectedHash =
      'sha256=' + crypto.createHmac('sha256', appSecret).update(rawBody).digest('hex');
    const sigBuf = Buffer.from(signatureHeader.trim());
    const expBuf = Buffer.from(expectedHash);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      globalVerifyDiagnostic = {
        at: new Date().toISOString(),
        status: 'rejected',
        detail:
          'HMAC signature mismatch — verify META_APP_SECRET matches Meta App Basic Settings.',
      };
      res.status(401).json({ error: 'Invalid webhook signature.' });
      return false;
    }
    return true;
  };

  const ingestWhatsAppWebhookPayload = (rawBody: unknown): void => {
    const payload = rawBody as {
      entry?: Array<{
        changes?: Array<{
          field?: string;
          value?: {
            metadata?: { phone_number_id?: string };
            contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
            messages?: Array<{
              id?: string;
              from?: string;
              type?: string;
              timestamp?: string;
              text?: { body?: string };
              interactive?: {
                button_reply?: { title?: string };
                list_reply?: { title?: string };
              };
              button?: { text?: string };
            }>;
          };
        }>;
      }>;
    };
    const countsByStore = new Map<string, number>();
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        if (change.field && change.field !== 'messages') continue;
        const val = change.value;
        if (!val) continue;
        const phoneNumberId = val.metadata?.phone_number_id;
        const targetStoreId = resolveStoreIdByWaPhoneId(phoneNumberId);
        if (!targetStoreId) {
          console.warn(
            `[WhatsApp Webhook] Ignoring event for unbound Phone Number ID ${phoneNumberId || 'unknown'}`
          );
          continue;
        }
        const contactNames = new Map<string, string>();
        for (const c of val.contacts ?? []) {
          if (c.wa_id && c.profile?.name?.trim()) {
            contactNames.set(c.wa_id.replace(/\D/g, ''), c.profile.name.trim().slice(0, 90));
          }
        }
        for (const msg of val.messages ?? []) {
          const waDigits = (msg.from || '').replace(/\D/g, '');
          if (!waDigits) continue;
          const textBody =
            msg.text?.body?.trim() ||
            msg.interactive?.button_reply?.title?.trim() ||
            msg.interactive?.list_reply?.title?.trim() ||
            msg.button?.text?.trim() ||
            (msg.type ? `[Sent ${msg.type} on WhatsApp]` : '');
          if (!textBody) continue;
          const rawEventId = msg.id ? `wa-${msg.id}` : `wa-${waDigits}-${Date.now()}`;
          const dedupKey = `${targetStoreId}:${rawEventId}`;
          if (markWebhookEventSeen(dedupKey)) continue;
          const profileName = contactNames.get(waDigits);
          const senderName = profileName || `+${waDigits}`;
          pushStoreWebhookEvent({
            id: rawEventId,
            storeId: targetStoreId,
            channel: 'whatsapp',
            sourceType: 'dm',
            senderId: waDigits,
            senderName,
            text: textBody.slice(0, 1800),
            receivedAt: msg.timestamp
              ? new Date(Number(msg.timestamp) * 1000).toISOString()
              : new Date().toISOString(),
          });
          countsByStore.set(targetStoreId, (countsByStore.get(targetStoreId) ?? 0) + 1);
        }
      }
    }
    for (const [storeId, count] of countsByStore.entries()) {
      recordStoreDiagnostic(
        storeId,
        'ok',
        `Received whatsapp webhook (${count} message${count === 1 ? '' : 's'} queued).`
      );
    }
  };

  app.post('/api/webhooks/whatsapp', (req: RawRequestWithBody, res: Response) => {
    if (!verifyMetaWebhookSignature(req, res)) return;
    ingestWhatsAppWebhookPayload(req.body);
    res.status(200).send('EVENT_RECEIVED');
  });

  app.post('/api/webhooks/meta', (req: RawRequestWithBody, res: Response) => {
    if (!verifyMetaWebhookSignature(req, res)) return;
    const rawBody = req.body;
    const payload = rawBody as {
      object?: string;
      entry?: Array<{
        id?: string;
        messaging?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          message?: {
            mid?: string;
            text?: string;
            is_echo?: boolean;
            sticker_id?: string | number;
            attachments?: Array<{ type?: string }>;
          };
          postback?: { title?: string; payload?: string };
        }>;
        standby?: Array<{
          sender?: { id?: string };
          recipient?: { id?: string };
          message?: {
            mid?: string;
            text?: string;
            is_echo?: boolean;
            sticker_id?: string | number;
            attachments?: Array<{ type?: string }>;
          };
          postback?: { title?: string; payload?: string };
        }>;
        changes?: Array<{
          field?: string;
          value?: {
            verb?: string;
            item?: string;
            comment_id?: string;
            id?: string;
            post_id?: string;
            parent_id?: string;
            media?: { id?: string };
            message?: string;
            text?: string;
            photo?: string;
            video?: string;
            link?: string;
            sender_id?: string;
            sender_name?: string;
            from?: { id?: string; name?: string; username?: string };
          };
        }>;
      }>;
    };

    webhookQueueStats.receivedBatches += 1;
    webhookQueueStats.lastEventAt = new Date().toISOString();
    // Acknowledge Meta immediately so slow Graph/AI lookups never trigger duplicate retries
    res.status(200).send('EVENT_RECEIVED');

    webhookQueueStats.inFlightBatches += 1;
    setImmediate(() => {
      void (async () => {
        try {
          if (payload.object === 'whatsapp_business_account') {
            ingestWhatsAppWebhookPayload(rawBody);
            return;
          }
          const channel: 'facebook' | 'instagram' =
            payload.object === 'instagram' ? 'instagram' : 'facebook';
    const storeStats = new Map<
      string,
      { ingested: number; echoes: number; selfComments: number; notes: string[] }
    >();
    const getStats = (storeId: string) => {
      let s = storeStats.get(storeId);
      if (!s) {
        s = { ingested: 0, echoes: 0, selfComments: 0, notes: [] };
        storeStats.set(storeId, s);
      }
      return s;
    };
    const pushEvent = (normalized: WebhookEventRecord) => {
      pushStoreWebhookEvent(normalized);
      getStats(normalized.storeId).ingested += 1;
      webhookQueueStats.processedEvents += 1;
    };

    for (const entry of payload.entry ?? []) {
      const entryEntityId =
        entry.id ||
        entry.messaging?.[0]?.recipient?.id ||
        entry.standby?.[0]?.recipient?.id;
      let targetStoreId =
        resolveStoreIdByEntityId(entryEntityId) ||
        resolveStoreIdByEntityId(entry.messaging?.[0]?.recipient?.id) ||
        resolveStoreIdByEntityId(entry.standby?.[0]?.recipient?.id);
      if (!targetStoreId && channel === 'instagram' && entryEntityId) {
        // Lazily backfill missing igAccountId for already-connected Pages when an IG webhook arrives
        for (const storeEntry of getAllStoreConnectedPageEntries()) {
          for (const page of storeEntry.pages) {
            if (page.igAccountId || !page.pageAccessToken) continue;
            try {
              const meUrl = new URL(`${META_GRAPH_BASE_URL}/me`);
              meUrl.searchParams.set(
                'fields',
                'id,name,instagram_business_account{id,username},connected_instagram_account{id,username}'
              );
              meUrl.searchParams.set('access_token', page.pageAccessToken);
              const meRes = await fetch(meUrl.toString());
              if (!meRes.ok) continue;
              const meData = (await meRes.json()) as {
                id?: string;
                name?: string;
                instagram_business_account?: { id?: string; username?: string };
                connected_instagram_account?: { id?: string; username?: string };
              };
              const igNode =
                meData.instagram_business_account ?? meData.connected_instagram_account;
              if (igNode?.id) {
                const updatedIgId = String(igNode.id).trim();
                const updatedIgUsername = igNode.username
                  ? `@${String(igNode.username).replace(/^@/, '').slice(0, 75)}`
                  : page.igUsername;
                bindStoreConnectedPage(storeEntry.storeId, {
                  ...page,
                  pageId: page.pageId || String(meData.id || ''),
                  pageName: page.pageName || String(meData.name || 'Facebook Page').slice(0, 120),
                  igAccountId: updatedIgId,
                  igUsername: updatedIgUsername,
                });
                if (updatedIgId === entryEntityId) {
                  targetStoreId = storeEntry.storeId;
                  break;
                }
              }
            } catch {
              // ignore transient Graph failure
            }
          }
          if (targetStoreId) break;
        }
      }
      if (!targetStoreId) {
        console.warn(
          `[Meta Webhook] Ignoring event for unbound ${channel} entity ${entryEntityId || 'unknown'}`
        );
        continue;
      }
      const stats = getStats(targetStoreId);
      const entryPages = getStoreConnectedPages(targetStoreId);
      const matchedEntryPage =
        entryPages.find((p) => p.pageId === entryEntityId || p.igAccountId === entryEntityId) ||
        entryPages[0];
      const entrySourcePageId = matchedEntryPage?.pageId || (channel === 'facebook' ? entryEntityId : undefined);
      const entrySourcePageName = matchedEntryPage?.pageName || undefined;
      const entrySourceIgUsername =
        channel === 'instagram' && matchedEntryPage?.igUsername
          ? matchedEntryPage.igUsername.startsWith('@')
            ? matchedEntryPage.igUsername
            : `@${matchedEntryPage.igUsername}`
          : undefined;
      const items = [...(entry.messaging ?? []), ...(entry.standby ?? [])];
      for (const msgEvent of items) {
        if (msgEvent.message?.is_echo) {
          stats.echoes += 1;
          continue;
        }
        const senderId = msgEvent.sender?.id;
        const isSelfSender =
          Boolean(senderId) &&
          (senderId === entryEntityId ||
            entryPages.some((p) => senderId === p.pageId || senderId === p.igAccountId));
        if (isSelfSender) {
          stats.echoes += 1;
          continue;
        }
        let text = msgEvent.message?.text;
        if ((!text || !text.trim()) && (msgEvent.postback?.title || msgEvent.postback?.payload)) {
          text = msgEvent.postback.title || msgEvent.postback.payload;
        } else if (
          (!text || !text.trim()) &&
          msgEvent.message?.sticker_id !== undefined
        ) {
          text = '[Sent sticker]';
        } else if (
          (!text || !text.trim()) &&
          Array.isArray(msgEvent.message?.attachments) &&
          msgEvent.message.attachments.length > 0
        ) {
          const attType = msgEvent.message.attachments[0]?.type || 'media';
          text = `[Sent ${attType} attachment]`;
        }
        if (typeof text === 'string' && text.trim() && typeof senderId === 'string') {
          const rawEventId = msgEvent.message?.mid ?? `meta-${senderId}-${Date.now()}`;
          const dedupKey = `${targetStoreId}:${rawEventId}`;
          if (markWebhookEventSeen(dedupKey)) {
            continue;
          }
          const senderName = await lookupMetaSenderName(senderId, channel, entryEntityId);
          pushEvent({
            id: rawEventId,
            storeId: targetStoreId,
            channel,
            sourceType: 'dm',
            sourcePageId: entrySourcePageId,
            sourcePageName: entrySourcePageName,
            sourceIgUsername: entrySourceIgUsername,
            senderId,
            senderName,
            text: text.trim().slice(0, 1800),
            receivedAt: new Date().toISOString(),
          });
        }
      }
      for (const change of entry.changes ?? []) {
        const val = change.value;
        if (!val) continue;
        const isAddVerb = !val.verb || val.verb === 'add';
        const isFbComment =
          change.field === 'feed' &&
          isAddVerb &&
          (val.item === 'comment' || Boolean(val.comment_id));
        const isIgComment =
          (change.field === 'comments' || change.field === 'live_comments') && isAddVerb;
        if (!isFbComment && !isIgComment) {
          if (change.field === 'feed') {
            stats.notes.push(`Ignored feed event (${val.item || 'unknown'}/${val.verb || 'none'})`);
          }
          continue;
        }
        const rawCommentText = (val.message || val.text || '').trim();
        const commentText =
          rawCommentText ||
          (val.photo
            ? '[Comment photo]'
            : val.video
              ? '[Comment video]'
              : val.link
                ? '[Comment link]'
                : '');
        const rawCommentId = val.comment_id || val.id || '';
        const fromIgUsername = (val.from?.username || '').replace(/^@/, '').trim();
        const senderId =
          val.from?.id ||
          val.sender_id ||
          (fromIgUsername ? `ig_${fromIgUsername}` : rawCommentId);
        const boundStorePages = getStoreConnectedPages(targetStoreId);
        const isSelfById =
          Boolean(senderId) &&
          (senderId === entryEntityId ||
            boundStorePages.some((p) => senderId === p.pageId || senderId === p.igAccountId));
        const isSelfByIgHandle =
          channel === 'instagram' &&
          Boolean(fromIgUsername) &&
          boundStorePages.some(
            (p) =>
              p.igUsername &&
              p.igUsername.replace(/^@/, '').trim().toLowerCase() === fromIgUsername.toLowerCase()
          );
        if (isSelfById || isSelfByIgHandle) {
          stats.selfComments += 1;
          continue;
        }
        if (!commentText || !senderId) {
          stats.notes.push('Comment event had empty text or missing sender');
          continue;
        }
        const commentId = rawCommentId || `cmt-${senderId}-${Date.now()}`;
        const rawEventId = `cmt-${commentId}`;
        const dedupKey = `${targetStoreId}:${rawEventId}`;
        if (markWebhookEventSeen(dedupKey)) continue;
        const senderNameFromPayload =
          val.from?.name ||
          val.sender_name ||
          (val.from?.username ? `@${val.from.username}` : '');
        const senderName =
          senderNameFromPayload.trim().slice(0, 90) ||
          (await lookupMetaSenderName(senderId, channel, entryEntityId, rawCommentId));
        if (rawCommentId) {
          rememberSenderCommentId(targetStoreId, channel, senderId, rawCommentId);
        }
        let autoReplied = false;
        let autoReplyText: string | undefined;
        let autoReplyMode: string | undefined;
        let autoReplyTopic: string | undefined;
        let autoReplyError: string | undefined;
        const postId = (val.post_id || val.media?.id || '').trim();
        const parentId = (val.parent_id || '').trim();
        const triggerCfg = getStoreTriggerConfig(targetStoreId);
        const catalogProducts = getStoreCatalogProducts(targetStoreId);
        const pageToken =
          resolveMetaPageTokenByEntityId(entryEntityId, channel) ||
          resolveMetaPageToken(targetStoreId, entryEntityId, channel);
        let resolution = resolveProductAndVariantFromComment(commentText, catalogProducts, {
          postId,
          parentId,
        });
        let postCaption = '';
        if (!resolution.matchedProduct && postId && pageToken) {
          postCaption = await resolveMetaPostCaption(postId, pageToken);
          if (postCaption) {
            resolution = resolveProductAndVariantFromComment(commentText, catalogProducts, {
              postId,
              parentId,
              postCaption,
            });
          }
        } else if (postId) {
          const cached = metaPostCaptionCache.get(postId);
          if (cached && cached.expiresAt > Date.now()) {
            postCaption = cached.caption;
          }
        }
        const matchResult = matchCommentAutoReply(
          commentText,
          senderName,
          {
            ...triggerCfg,
            storeId: triggerCfg.storeId || targetStoreId,
            appOrigin: triggerCfg.appOrigin || getAppUrl(),
          },
          catalogProducts,
          { postId, parentId, postCaption }
        );
        if (!triggerCfg.enabled) {
          stats.notes.push('Comment trigger is currently paused');
        } else if (!matchResult.matched) {
          stats.notes.push(
            'Comment did not match Price, Delivery, Location, or general trigger keywords'
          );
        } else if (!rawCommentId) {
          stats.notes.push(
            'Webhook comment matched topic rule but lacked comment_id for auto-reply'
          );
        } else {
          const resolvedPageId =
            resolveMetaPageId(targetStoreId, entryEntityId, channel) ||
            (channel === 'facebook' ? entryEntityId : undefined);
          if (pageToken) {
            const replyText = matchResult.replyText;
            const mode = triggerCfg.replyMode || 'private_dm';
            autoReplyMode = mode;
            autoReplyTopic = matchResult.primaryTopic;
            if (channel === 'instagram' && !resolvedPageId) {
              const igId = resolveMetaIgAccountId(targetStoreId, entryEntityId);
              console.warn(
                `[Meta Webhook] IG comment auto-reply has no linked FB pageId (igAccountId=${igId ?? 'unknown'}, falling back to /me/messages)`
              );
            }
            try {
              const dmPromise =
                mode === 'private_dm' || mode === 'both'
                  ? dispatchMetaGraphMessage({
                      pageToken,
                      channel,
                      pageId: resolvedPageId,
                      commentId: rawCommentId,
                      text: replyText,
                    })
                  : null;
              const pubPromise =
                mode === 'public_comment' || mode === 'both'
                  ? dispatchMetaPublicCommentReply({
                      pageToken,
                      channel,
                      commentId: rawCommentId,
                      text: replyText,
                    })
                  : null;
              const [dmRes, pubRes] = await Promise.all([dmPromise, pubPromise]);
              const anyOk = Boolean(dmRes?.ok || pubRes?.ok);
              if (anyOk) {
                autoReplied = true;
                autoReplyText = replyText;
                const skuSuffix = matchResult.matchedProductSku
                  ? ` · SKU ${matchResult.matchedProductSku}${matchResult.matchedVariant ? ` (${matchResult.matchedVariant})` : ''}`
                  : '';
                stats.notes.push(
                  `Auto-reply (${matchResult.primaryTopic}${skuSuffix}) sent to ${senderName}`
                );
                if (dmRes?.ok || dmRes?.errorCode === 10900 || dmRes?.errorCode === 10903) {
                  clearSenderCommentId(targetStoreId, channel, senderId);
                }
                if (dmRes?.ok && pubPromise && !pubRes?.ok) {
                  autoReplyError = `Private DM sent; public reply skipped: ${pubRes?.error}`;
                } else if (pubRes?.ok && dmPromise && !dmRes?.ok) {
                  autoReplyError = `Public reply posted; Private DM skipped: ${dmRes?.error}`;
                }
              } else {
                autoReplyError =
                  dmRes?.error || pubRes?.error || 'Meta declined automatic comment reply.';
                stats.notes.push(`Auto-reply failed: ${autoReplyError}`);
              }
            } catch (err) {
              autoReplyError =
                err instanceof Error
                  ? err.message
                  : 'Network error sending automatic comment reply.';
              stats.notes.push(`Auto-reply failed: ${autoReplyError}`);
            }
          } else {
            autoReplyError = 'No Meta Page token connected on server to send auto-reply.';
            stats.notes.push(autoReplyError);
          }
        }
        pushEvent({
          id: rawEventId,
          storeId: targetStoreId,
          channel,
          sourceType: 'comment',
          sourcePageId: entrySourcePageId,
          sourcePageName: entrySourcePageName,
          sourceIgUsername: entrySourceIgUsername,
          commentId: rawCommentId || undefined,
          postId: postId || undefined,
          postCaption: postCaption ? postCaption.slice(0, 400) : undefined,
          detectedProductId: resolution.matchedProduct?.id,
          detectedSku: resolution.matchedProduct?.sku,
          detectedVariant: resolution.matchedVariant,
          senderId,
          senderName,
          text: commentText.slice(0, 1800),
          receivedAt: new Date().toISOString(),
          autoReplied,
          autoReplyText,
          autoReplyMode,
          autoReplyTopic,
          autoReplyError,
        });
      }
    }

    for (const [storeId, stats] of storeStats.entries()) {
      if (stats.selfComments > 0) {
        stats.notes.push(
          `Skipped ${stats.selfComments} comment made as the Page itself (test using a personal Facebook profile)`
        );
      }
      const extraNotes = stats.notes.length > 0 ? ` · ${stats.notes.join(' · ')}` : '';
      const hasFailure = stats.notes.some(
        (n) => n.includes('failed') || n.includes('No Meta Page token')
      );
      recordStoreDiagnostic(
        storeId,
        hasFailure ? 'error' : 'ok',
        `Received ${channel} webhook (${stats.ingested} event${stats.ingested === 1 ? '' : 's'} queued${stats.echoes > 0 ? `, ${stats.echoes} echo ignored` : ''})${extraNotes}.`
      );
    }
        } catch (err: unknown) {
          webhookQueueStats.asyncErrorCount += 1;
          webhookQueueStats.lastAsyncErrorAt = new Date().toISOString();
          webhookQueueStats.lastAsyncErrorSummary =
            err instanceof Error ? err.message.slice(0, 180) : 'Unexpected webhook processing error.';
          console.error('[Meta Webhook] Async processing error:', webhookQueueStats.lastAsyncErrorSummary);
        } finally {
          webhookQueueStats.inFlightBatches = Math.max(0, webhookQueueStats.inFlightBatches - 1);
        }
      })();
    });
  });

  // Gemini AI Draft Reply route
  app.post('/api/ai/draft-reply', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      channel?: string;
      customerName?: string;
      customerNotes?: string;
      postContext?: {
        detectedSku?: string;
        detectedProductId?: string;
        detectedVariant?: string;
        lastPostId?: string;
      };
      store?: {
        storeName?: string;
        currency?: string;
        aiTone?: string;
        replyLanguage?: string;
        shippingFee?: number;
        outsideValleyShippingFee?: number;
        codEnabled?: boolean;
        shippingPolicy?: string;
        shopLocation?: string;
        paymentConfigured?: boolean;
        paymentLabel?: string;
      };
      messages?: Array<{ sender?: string; text?: string }>;
      products?: Array<{
        id?: string;
        name?: string;
        sku?: string;
        price?: number;
        stock?: number;
        active?: boolean;
        variants?: string[];
        colors?: string[];
        description?: string;
      }>;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({
        error:
          access.status === 401
            ? 'Please sign in with a verified Google account to draft AI replies.'
            : access.error,
      });
      return;
    }
    const rateCheck = checkStoreAiRateLimit(access.storeId);
    if (!rateCheck.allowed) {
      if (rateCheck.retryAfterSec) {
        res.setHeader('Retry-After', String(rateCheck.retryAfterSec));
      }
      res.status(429).json({ error: rateCheck.reason || 'Rate limit exceeded.' });
      return;
    }
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'GEMINI_API_KEY is not configured. Add it in Settings > Secrets.',
      });
      return;
    }
    if (
      !body ||
      (body.channel !== 'facebook' &&
        body.channel !== 'instagram' &&
        body.channel !== 'whatsapp') ||
      typeof body.customerName !== 'string' ||
      !body.store ||
      !Array.isArray(body.messages) ||
      !Array.isArray(body.products)
    ) {
      res.status(400).json({ error: 'Invalid draft request payload.' });
      return;
    }
    const recentMessages = body.messages
      .slice(-12)
      .filter(
        (m) => m && (m.sender === 'customer' || m.sender === 'seller') && typeof m.text === 'string'
      )
      .map(
        (m) =>
          `${m.sender === 'customer' ? body.customerName : 'Seller'}: ${(m.text ?? '').slice(0, 800)}`
      );
    const catalogLines = body.products
      .slice(0, 40)
      .filter((p) => p && typeof p.name === 'string')
      .map((p) => {
        const colorLabels = Array.isArray(p.colors)
          ? p.colors
              .map((c) => String(c || '').split('|')[0].trim())
              .filter(Boolean)
          : [];
        const colorPart = colorLabels.length > 0 ? ` | Colors: ${colorLabels.join(', ')}` : '';
        return `- [${p.id}] ${p.name} (SKU: ${p.sku}) | Price: ${body.store!.currency} ${p.price} | Stock: ${p.stock} | Active: ${p.active}${colorPart} | Variants: ${Array.isArray(p.variants) && p.variants.length > 0 ? p.variants.join(', ') : 'Standard'} | Info: ${p.description ?? ''}`;
      });
    const toneGuidance =
      body.store.aiTone === 'concise'
        ? 'Keep the reply crisp, direct, and under 35 words.'
        : body.store.aiTone === 'professional'
          ? 'Keep the reply polite, structured, and trustworthy in 2-4 sentences.'
          : 'Keep the reply warm, conversational, and helpful like a boutique shop owner in 2-4 sentences.';
    const replyLang = body.store.replyLanguage ?? 'auto';
    const languageGuidance =
      replyLang === 'roman_nepali'
        ? 'Write the reply in natural, polite Romanized Nepali (Nepali language written in Latin/English script, e.g. "Namaste! Yo item ko price ... ho, stock ma available cha. Delivery fee ... lagcha."). Keep numbers, SKUs, and currency clear.'
        : replyLang === 'hinglish'
          ? 'Write the reply in warm, natural Hinglish (Hindi-English conversational blend written in Latin script, e.g. "Namaste! Yeh item abhi stock mein hai..."). Keep numbers, SKUs, and currency clear.'
          : replyLang === 'nepali_devanagari'
            ? 'Write the reply in polite Nepali using Devanagari script (नमस्ते!). Keep SKUs, prices, and currency clear.'
            : replyLang === 'english'
              ? 'Write the reply in clear English.'
              : 'Auto-detect the customer language/script from their latest message: if they write in Romanized Nepali (e.g. "kati ho", "available cha", "delivery huncha", "kata bata"), reply naturally in polite Romanized Nepali; if they write in Hinglish (e.g. "kitne ka", "milega", "bhai"), reply in natural Hinglish; if they write in Devanagari Nepali/Hindi, match Devanagari; otherwise reply in English.';
    const insideFee = Math.max(0, Number(body.store.shippingFee) || 0);
    const outsideFee = Math.max(
      0,
      Number(body.store.outsideValleyShippingFee ?? body.store.shippingFee) || 0
    );
    const codAvailable = body.store.codEnabled !== false;
    const channelLabelText =
      body.channel === 'instagram'
        ? 'Instagram DM'
        : body.channel === 'whatsapp'
          ? 'WhatsApp'
          : 'Facebook Messenger';
    const postContextLines: string[] = [];
    if (body.postContext?.detectedSku || body.postContext?.detectedProductId) {
      postContextLines.push(
        `Matched Social Post Product ID: ${body.postContext.detectedProductId || 'Unknown'} | SKU: ${body.postContext.detectedSku || 'Unknown'}`
      );
    }
    if (body.postContext?.detectedVariant) {
      postContextLines.push(`Requested Color/Variant Option: ${body.postContext.detectedVariant}`);
    }
    if (body.postContext?.lastPostId) {
      postContextLines.push(`Source Social Post ID: ${body.postContext.lastPostId}`);
    }
    const systemInstruction = `You are a social-commerce reply copilot for "${body.store.storeName}" on ${channelLabelText}.
${toneGuidance}
${languageGuidance}
Strictly follow the store's live product catalog and shipping policy below. Never invent prices, discounts, variants, or stock counts not present in the catalog. If a matched social post product or requested color/variant is provided below, reference that exact item, SKU, price, and color/variant availability directly! If a requested product has 0 stock or is inactive, politely mention it is currently out of stock and suggest an active alternative if appropriate. If the customer asks to place an order or asks about delivery charges, quote the matching Inside Valley vs Outside Valley fee when relevant, mention whether Cash on Delivery (COD) is available, and ask for their phone number and delivery address if not already provided.
Also inspect the conversation messages and extract any customer phone number, delivery address, delivery zone ("inside_valley", "outside_valley", "pickup", or "unknown"), and chosen color/size/variant option if mentioned.

Store Currency: ${body.store.currency}
Inside Valley / Standard Shipping Fee: ${body.store.currency} ${insideFee}
Outside Valley Shipping Fee: ${body.store.currency} ${outsideFee}
Cash on Delivery (COD): ${codAvailable ? 'Available' : 'Not available (Prepaid only)'}
Shipping & Store Policy: ${body.store.shippingPolicy || 'Standard local delivery available.'}
Shop Location: ${body.store.shopLocation?.trim() ? body.store.shopLocation.trim() : 'Not specified yet — ask buyer for delivery area or check with admin'}
QR / Link Payment Ready: ${body.store.paymentConfigured ? `Yes (${body.store.paymentLabel || 'Payment QR & Link'})` : 'Not configured'}
Customer Notes: ${body.customerNotes ? body.customerNotes.slice(0, 300) : 'None'}
${postContextLines.length > 0 ? `\nPost & Comment Context:\n${postContextLines.join('\n')}` : ''}

Product Catalog:
${catalogLines.length > 0 ? catalogLines.join('\n') : 'No products listed yet.'}`;

    const prompt = `Conversation transcript:
${recentMessages.join('\n')}

Draft the next reply from the Seller to ${body.customerName}, classify the customer's primary intent, list relevant product IDs from the catalog, and extract any phone number, delivery address, delivery zone, or chosen color/variant option mentioned by the buyer.`;

    const draftSchema = {
      type: 'object',
      properties: {
        draftText: {
          type: 'string',
          description: 'Ready-to-send reply message for the seller to review and approve.',
        },
        detectedIntent: {
          type: 'string',
          description: 'One of: price_inquiry, order_intent, shipping, support, general',
        },
        suggestedProductIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Matching product IDs from the catalog referenced in the thread.',
        },
        summaryNote: {
          type: 'string',
          description: 'Short 1-line explanation of what the AI based this draft on.',
        },
        extractedPhone: {
          type: 'string',
          description: 'Buyer phone number if mentioned in messages, otherwise empty string.',
        },
        extractedAddress: {
          type: 'string',
          description: 'Buyer delivery address/area if mentioned in messages, otherwise empty string.',
        },
        extractedZone: {
          type: 'string',
          description: 'One of: inside_valley, outside_valley, pickup, unknown',
        },
        extractedVariant: {
          type: 'string',
          description:
            'Chosen color, size, or variant option mentioned by the buyer (matching catalog variants if possible), otherwise empty string.',
        },
      },
      required: ['draftText', 'detectedIntent', 'suggestedProductIds', 'summaryNote'],
    };

    const isTransientAiError = (err: unknown): boolean => {
      const e = err as { status?: number; message?: string } | undefined;
      const status = typeof e?.status === 'number' ? e.status : 0;
      const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
      return (
        status === 503 ||
        status === 429 ||
        status === 500 ||
        status === 502 ||
        status === 504 ||
        msg.includes('503') ||
        msg.includes('429') ||
        msg.includes('unavailable') ||
        msg.includes('high demand') ||
        msg.includes('resource_exhausted') ||
        msg.includes('overloaded') ||
        msg.includes('temporarily') ||
        msg.includes('rate limit')
      );
    };

    const formatFriendlyAiError = (err: unknown): { httpStatus: number; message: string } => {
      const e = err as { status?: number; message?: string } | undefined;
      const raw = err instanceof Error ? err.message : 'Failed to generate AI reply draft.';
      let extractedMsg = raw;
      let extractedCode = typeof e?.status === 'number' ? e.status : 502;
      try {
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          const parsed = JSON.parse(jsonMatch[0]) as {
            error?: { message?: string; code?: number };
          };
          if (parsed?.error?.message) {
            extractedMsg = parsed.error.message;
          }
          if (typeof parsed?.error?.code === 'number') {
            extractedCode = parsed.error.code;
          }
        }
      } catch {
        // ignore parse error
      }
      const lower = extractedMsg.toLowerCase();
      if (
        extractedCode === 503 ||
        lower.includes('high demand') ||
        lower.includes('unavailable') ||
        lower.includes('overloaded')
      ) {
        return {
          httpStatus: 503,
          message:
            'AI drafting is temporarily experiencing high demand. Please click Generate Draft again in a few seconds.',
        };
      }
      if (
        extractedCode === 429 ||
        lower.includes('quota') ||
        lower.includes('rate limit')
      ) {
        return {
          httpStatus: 429,
          message:
            'AI drafting quota is temporarily busy. Please wait a moment and try again.',
        };
      }
      return { httpStatus: 502, message: extractedMsg };
    };

    const sleepMs = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const runDraftInteraction = async (model: string, useLowThinking: boolean) => {
      const interaction = await ai.interactions.create({
        model,
        input: prompt,
        system_instruction: systemInstruction,
        store: false,
        ...(useLowThinking ? { generation_config: { thinking_level: 'low' } } : {}),
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: draftSchema,
        },
      });
      return (interaction.output_text ?? '{}').trim();
    };

    try {
      let rawText = '{}';
      const attempts = [
        { model: 'gemini-4-hydrogen', useLowThinking: true, delayMs: 0 },
        { model: 'gemini-4-hydrogen', useLowThinking: true, delayMs: 850 },
        { model: 'gemini-3.5-flash-lite', useLowThinking: false, delayMs: 400 },
      ];
      let lastErr: unknown = null;
      for (let i = 0; i < attempts.length; i += 1) {
        const attempt = attempts[i];
        if (attempt.delayMs > 0) {
          await sleepMs(attempt.delayMs);
        }
        try {
          rawText = await runDraftInteraction(attempt.model, attempt.useLowThinking);
          lastErr = null;
          break;
        } catch (err) {
          lastErr = err;
          if (!isTransientAiError(err) || i === attempts.length - 1) {
            throw err;
          }
          console.warn(
            `Gemini draft-reply attempt ${i + 1} (${attempt.model}) transient failure, retrying...`
          );
        }
      }
      if (lastErr) {
        throw lastErr;
      }
      const parsed = JSON.parse(rawText) as {
        draftText?: string;
        detectedIntent?: string;
        suggestedProductIds?: unknown;
        summaryNote?: string;
        extractedPhone?: unknown;
        extractedAddress?: unknown;
        extractedZone?: string;
        extractedVariant?: unknown;
      };
      const validIntents = new Set([
        'price_inquiry',
        'order_intent',
        'shipping',
        'support',
        'general',
      ]);
      const detectedIntent =
        parsed.detectedIntent && validIntents.has(parsed.detectedIntent)
          ? parsed.detectedIntent
          : 'general';
      const validZones = new Set(['inside_valley', 'outside_valley', 'pickup', 'unknown']);
      const extractedZone =
        parsed.extractedZone && validZones.has(parsed.extractedZone)
          ? parsed.extractedZone
          : 'unknown';
      res.json({
        draftText: parsed.draftText ?? '',
        detectedIntent,
        suggestedProductIds: Array.isArray(parsed.suggestedProductIds)
          ? parsed.suggestedProductIds.slice(0, 5)
          : [],
        summaryNote: parsed.summaryNote ?? '',
        extractedPhone:
          typeof parsed.extractedPhone === 'string'
            ? parsed.extractedPhone.trim().slice(0, 32)
            : '',
        extractedAddress:
          typeof parsed.extractedAddress === 'string'
            ? parsed.extractedAddress.trim().slice(0, 300)
            : '',
        extractedZone,
        extractedVariant:
          typeof parsed.extractedVariant === 'string'
            ? parsed.extractedVariant.trim().slice(0, 80)
            : '',
      });
    } catch (err) {
      const friendly = formatFriendlyAiError(err);
      console.error('Gemini draft-reply error:', friendly.message);
      res.status(friendly.httpStatus).json({ error: friendly.message });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      plugins: [
        {
          name: 'disable-hmr-ws-in-middleware',
          enforce: 'post',
          transform(code, id) {
            if (!id.includes('vite/dist/client/client.mjs') && !id.includes('@vite/client')) {
              return null;
            }
            const patched = code
              .replace('transport.connect(createHMRHandler(handleMessage));', 'void 0;')
              .replace('setupForwardConsoleHandler(transport, forwardConsole);', 'void 0;')
              .replace(
                'else throw new SendBeforeConnectError("send was called before connect");',
                'else return;'
              )
              .replace(
                'else throw new SendBeforeConnectError("invoke was called before connect");',
                'else return;'
              );
            return patched === code ? null : { code: patched, map: null };
          },
        },
      ],
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SocialDesk AI server listening on port ${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Fatal server startup error:', err);
  process.exit(1);
});
