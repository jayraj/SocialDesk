import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import {
  DEFAULT_COMMENT_TRIGGER_CONFIG,
  normalizeKeywordList,
  normalizeSocialPostId,
} from '../src/utils/commentAutoReply.ts';
import type {
  AutoReplyCatalogProduct,
  CommentReplyMode,
  CommentTriggerConfig,
} from '../src/utils/commentAutoReply.ts';

export type { AutoReplyCatalogProduct, CommentReplyMode, CommentTriggerConfig };

const STATE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const MAX_SESSIONS = 5000;

export interface ConnectedMetaPage {
  pageId: string;
  pageName: string;
  pageAccessToken: string;
  igAccountId: string;
  igUsername: string;
}

export interface ConnectedWhatsAppAccount {
  phoneNumberId: string;
  wabaId: string;
  wabaName?: string;
  displayPhone: string;
  verifiedName: string;
  accessToken: string;
}

export interface ConnectedEsewaConfig {
  env: 'sandbox' | 'live';
  productCode: string;
  secretKey: string;
}

export interface ConnectedKhaltiConfig {
  env: 'sandbox' | 'live';
  publicKey: string;
  merchantId: string;
  secretKey: string;
}

export type OAuthFlowType = 'meta' | 'whatsapp';

interface PendingStateEntry {
  nonceHash: string;
  exchangeSecretHash: string;
  uid: string;
  storeId: string;
  flow: OAuthFlowType;
  expiresAt: number;
}

interface PendingCallbackEntry {
  uid: string;
  storeId: string;
  flow: OAuthFlowType;
  exchangeSecretHash?: string;
  code?: string;
  error?: string;
  inProgress?: boolean;
  completed?: boolean;
  expiresAt: number;
}

export interface MetaDiscoveryAuthorizedIg {
  id: string;
  username: string;
}

export interface MetaDiscoverySkippedPage {
  pageId: string;
  pageName?: string;
  reason: string;
}

export interface MetaDiscoverySummary {
  authorizedPageCount: number;
  returnedPageCount: number;
  authorizedIgAccounts: MetaDiscoveryAuthorizedIg[];
  skippedPages: MetaDiscoverySkippedPage[];
  businessCheckNote?: string;
  grantedScopes?: string[];
  usingLoginConfigId?: boolean;
  checkedAt: string;
}

interface OAuthSessionEntry {
  uid: string;
  storeId: string;
  userAccessToken: string;
  pages: ConnectedMetaPage[];
  discovery?: MetaDiscoverySummary;
  expiresAt: number;
}

interface WaOAuthSessionEntry {
  uid: string;
  storeId: string;
  userAccessToken: string;
  phones: ConnectedWhatsAppAccount[];
  expiresAt: number;
}

export interface StoreOAuthDiagnostic {
  at: string;
  status: string;
  detail: string;
}

const DEFAULT_TRIGGER_CONFIG: CommentTriggerConfig = DEFAULT_COMMENT_TRIGGER_CONFIG;

const RUNTIME_CACHE_PATH = path.resolve(process.cwd(), '.meta-runtime.json');

const globalStore = globalThis as typeof globalThis & {
  __metaOAuthPendingStates?: Map<string, PendingStateEntry>;
  __metaOAuthPendingCallbacks?: Map<string, PendingCallbackEntry>;
  __metaOAuthSessions?: Map<string, OAuthSessionEntry>;
  __waOAuthSessions?: Map<string, WaOAuthSessionEntry>;
  __metaConnectedPagesByStore?: Map<string, ConnectedMetaPage[] | ConnectedMetaPage>;
  __metaStoreIdByPageId?: Map<string, string>;
  __metaTriggerConfigsByStore?: Map<string, CommentTriggerConfig>;
  __metaStoreProductsByStore?: Map<string, AutoReplyCatalogProduct[]>;
  __metaPendingCommentBySender?: Map<string, { commentId: string; expiresAt: number }>;
  __waAccountsByStore?: Map<string, ConnectedWhatsAppAccount>;
  __waStoreIdByPhoneId?: Map<string, string>;
  __esewaConfigsByStore?: Map<string, ConnectedEsewaConfig>;
  __khaltiConfigsByStore?: Map<string, ConnectedKhaltiConfig>;
  __metaDiagnosticsByStore?: Map<string, StoreOAuthDiagnostic>;
  __knownStoreIds?: Set<string>;
  __metaRuntimeLoaded?: boolean;
};

const pendingStates = (globalStore.__metaOAuthPendingStates ??= new Map());
const pendingCallbacks = (globalStore.__metaOAuthPendingCallbacks ??= new Map());
const sessions = (globalStore.__metaOAuthSessions ??= new Map());
const waSessions = (globalStore.__waOAuthSessions ??= new Map());
const connectedPagesByStore = (globalStore.__metaConnectedPagesByStore ??= new Map<
  string,
  ConnectedMetaPage[] | ConnectedMetaPage
>());
const storeIdByPageId = (globalStore.__metaStoreIdByPageId ??= new Map());
const triggerConfigsByStore = (globalStore.__metaTriggerConfigsByStore ??= new Map());
const storeProductsByStore = (globalStore.__metaStoreProductsByStore ??= new Map());
const pendingCommentBySender = (globalStore.__metaPendingCommentBySender ??= new Map());
const waAccountsByStore = (globalStore.__waAccountsByStore ??= new Map());
const waStoreIdByPhoneId = (globalStore.__waStoreIdByPhoneId ??= new Map());
const esewaConfigsByStore = (globalStore.__esewaConfigsByStore ??= new Map());
const khaltiConfigsByStore = (globalStore.__khaltiConfigsByStore ??= new Map());
const diagnosticsByStore = (globalStore.__metaDiagnosticsByStore ??= new Map());
const knownStoreIds = (globalStore.__knownStoreIds ??= new Set());

function cleanMetaEnv(raw: string | undefined, varName?: string): string {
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
  if (/^(MY_|YOUR_|REPLACE_)/i.test(val) || /^<[^>]+>$/.test(val)) {
    return '';
  }
  return val;
}

const LOCAL_SEAL_KEY_PATH = path.resolve(process.cwd(), '.runtime-seal.key');

function getOrCreateDevSealKey(): Buffer | null {
  if (process.env['NODE_ENV'] === 'production') {
    return null;
  }
  try {
    if (fs.existsSync(LOCAL_SEAL_KEY_PATH)) {
      const hex = fs.readFileSync(LOCAL_SEAL_KEY_PATH, 'utf8').trim();
      if (/^[a-f0-9]{64}$/i.test(hex)) {
        return Buffer.from(hex, 'hex');
      }
    }
    const generated = crypto.randomBytes(32);
    fs.writeFileSync(LOCAL_SEAL_KEY_PATH, generated.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
    });
    return generated;
  } catch {
    return null;
  }
}

export function isUsingExplicitEncryptionKey(): boolean {
  return Boolean(
    cleanMetaEnv(process.env['META_TOKEN_ENCRYPTION_KEY'], 'META_TOKEN_ENCRYPTION_KEY')
  );
}

export function isLocalRuntimeCacheEnabled(): boolean {
  return (process.env['DISABLE_LOCAL_RUNTIME_CACHE'] || '').trim().toLowerCase() !== 'true';
}

export function getServerSealingKey(): Buffer | null {
  const rawSecret =
    cleanMetaEnv(process.env['META_TOKEN_ENCRYPTION_KEY'], 'META_TOKEN_ENCRYPTION_KEY') ||
    cleanMetaEnv(process.env['SESSION_SECRET'], 'SESSION_SECRET') ||
    cleanMetaEnv(process.env['OAUTH_STATE_SECRET'], 'OAUTH_STATE_SECRET') ||
    cleanMetaEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET') ||
    '';
  if (rawSecret) {
    return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
  }
  return getOrCreateDevSealKey();
}

function getRuntimeEncryptionKey(): Buffer | null {
  const rawSecret =
    cleanMetaEnv(process.env['META_TOKEN_ENCRYPTION_KEY'], 'META_TOKEN_ENCRYPTION_KEY') ||
    cleanMetaEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET') ||
    '';
  if (rawSecret) {
    return crypto.createHash('sha256').update(rawSecret, 'utf8').digest();
  }
  return getOrCreateDevSealKey();
}

function encryptTokenValue(plaintext: string): string {
  const key = getRuntimeEncryptionKey();
  if (!key || !plaintext) return '';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `enc:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

function decryptTokenValue(stored: string): string {
  if (!stored || !stored.startsWith('enc:v1:')) return '';
  const key = getRuntimeEncryptionKey();
  if (!key) return '';
  const parts = stored.split(':');
  if (parts.length !== 5) return '';
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const ciphertext = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

export function sealConnectedMetaPages(pages: ConnectedMetaPage[]): string {
  const key = getRuntimeEncryptionKey();
  if (!key || !Array.isArray(pages) || pages.length === 0) return '';
  const cleanList = pages.filter((p) => Boolean(p?.pageId && p?.pageAccessToken));
  if (cleanList.length === 0) return '';
  const payload = JSON.stringify(
    cleanList.map((p) => ({
      pageId: p.pageId,
      pageName: p.pageName,
      pageAccessToken: p.pageAccessToken,
      igAccountId: p.igAccountId || '',
      igUsername: p.igUsername || '',
    }))
  );
  return encryptTokenValue(payload);
}

export function sealConnectedMetaPage(page: ConnectedMetaPage): string {
  if (!page) return '';
  return sealConnectedMetaPages([page]);
}

export function unsealConnectedMetaPages(sealed: string): ConnectedMetaPage[] {
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('enc:v1:')) {
    return [];
  }
  const plaintext = decryptTokenValue(sealed);
  if (!plaintext) return [];
  try {
    const parsed = JSON.parse(plaintext);
    if (Array.isArray(parsed)) {
      const list: ConnectedMetaPage[] = [];
      for (const item of parsed) {
        if (item?.pageId && item?.pageAccessToken) {
          list.push({
            pageId: String(item.pageId),
            pageName: String(item.pageName || 'Facebook Page').slice(0, 120),
            pageAccessToken: String(item.pageAccessToken),
            igAccountId: String(item.igAccountId || ''),
            igUsername: String(item.igUsername || ''),
          });
        }
      }
      return list;
    }
    if (parsed && typeof parsed === 'object' && parsed.pageId && parsed.pageAccessToken) {
      return [
        {
          pageId: String(parsed.pageId),
          pageName: String(parsed.pageName || 'Facebook Page').slice(0, 120),
          pageAccessToken: String(parsed.pageAccessToken),
          igAccountId: String(parsed.igAccountId || ''),
          igUsername: String(parsed.igUsername || ''),
        },
      ];
    }
    return [];
  } catch {
    return [];
  }
}

export function unsealConnectedMetaPage(sealed: string): ConnectedMetaPage | null {
  const list = unsealConnectedMetaPages(sealed);
  return list.length > 0 ? list[0] : null;
}

export function sealConnectedWhatsApp(wa: ConnectedWhatsAppAccount): string {
  const key = getRuntimeEncryptionKey();
  if (!key || !wa?.phoneNumberId || !wa?.accessToken) return '';
  const payload = JSON.stringify({
    phoneNumberId: wa.phoneNumberId,
    wabaId: wa.wabaId || '',
    wabaName: wa.wabaName || '',
    displayPhone: wa.displayPhone || '',
    verifiedName: wa.verifiedName || '',
    accessToken: wa.accessToken,
  });
  return encryptTokenValue(payload);
}

function getEsewaSealingKey(): Buffer | null {
  return getServerSealingKey();
}

export function sealConnectedEsewa(cfg: ConnectedEsewaConfig): string {
  if (!cfg?.productCode || !cfg?.secretKey) return '';
  const key = getEsewaSealingKey();
  if (!key) return '';
  const payload = JSON.stringify({
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    productCode: cfg.productCode.trim().slice(0, 80),
    secretKey: cfg.secretKey.trim(),
  });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `esw:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function unsealConnectedEsewa(sealed: string): ConnectedEsewaConfig | null {
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('esw:v1:')) {
    return null;
  }
  const key = getEsewaSealingKey();
  if (!key) return null;
  const parts = sealed.split(':');
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const ciphertext = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<ConnectedEsewaConfig>;
    if (!parsed?.productCode || !parsed?.secretKey) return null;
    return {
      env: parsed.env === 'live' ? 'live' : 'sandbox',
      productCode: String(parsed.productCode).trim().slice(0, 80),
      secretKey: String(parsed.secretKey).trim(),
    };
  } catch {
    return null;
  }
}

export function sealConnectedKhalti(cfg: ConnectedKhaltiConfig): string {
  if (!cfg?.secretKey) return '';
  const key = getEsewaSealingKey();
  if (!key) return '';
  const payload = JSON.stringify({
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    publicKey: (cfg.publicKey || '').trim().slice(0, 120),
    merchantId: (cfg.merchantId || '').trim().slice(0, 80),
    secretKey: cfg.secretKey.trim(),
  });
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(payload, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `kht:v1:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function unsealConnectedKhalti(sealed: string): ConnectedKhaltiConfig | null {
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('kht:v1:')) {
    return null;
  }
  const key = getEsewaSealingKey();
  if (!key) return null;
  const parts = sealed.split(':');
  if (parts.length !== 5) return null;
  try {
    const iv = Buffer.from(parts[2], 'hex');
    const tag = Buffer.from(parts[3], 'hex');
    const ciphertext = Buffer.from(parts[4], 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(plaintext) as Partial<ConnectedKhaltiConfig>;
    if (!parsed?.secretKey) return null;
    return {
      env: parsed.env === 'live' ? 'live' : 'sandbox',
      publicKey: String(parsed.publicKey || '').trim().slice(0, 120),
      merchantId: String(parsed.merchantId || '').trim().slice(0, 80),
      secretKey: String(parsed.secretKey).trim(),
    };
  } catch {
    return null;
  }
}

export function unsealConnectedWhatsApp(sealed: string): ConnectedWhatsAppAccount | null {
  if (!sealed || typeof sealed !== 'string' || !sealed.startsWith('enc:v1:')) {
    return null;
  }
  const plaintext = decryptTokenValue(sealed);
  if (!plaintext) return null;
  try {
    const parsed = JSON.parse(plaintext) as Partial<ConnectedWhatsAppAccount>;
    if (!parsed?.phoneNumberId || !parsed?.accessToken) return null;
    return {
      phoneNumberId: String(parsed.phoneNumberId),
      wabaId: String(parsed.wabaId || ''),
      wabaName: String(parsed.wabaName || '').slice(0, 120),
      displayPhone: String(parsed.displayPhone || '').slice(0, 40),
      verifiedName: String(parsed.verifiedName || 'WhatsApp Business').slice(0, 120),
      accessToken: String(parsed.accessToken),
    };
  } catch {
    return null;
  }
}

function loadRuntimeCacheOnce(): void {
  if (globalStore.__metaRuntimeLoaded) return;
  globalStore.__metaRuntimeLoaded = true;
  if (!isLocalRuntimeCacheEnabled()) return;
  try {
    if (!fs.existsSync(RUNTIME_CACHE_PATH)) return;
    const raw = fs.readFileSync(RUNTIME_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as {
      connectedPages?: Record<string, ConnectedMetaPage>;
      triggerConfigs?: Record<string, CommentTriggerConfig>;
      storeProducts?: Record<string, AutoReplyCatalogProduct[]>;
      whatsAppAccounts?: Record<string, ConnectedWhatsAppAccount>;
      esewaConfigs?: Record<string, ConnectedEsewaConfig>;
      khaltiConfigs?: Record<string, ConnectedKhaltiConfig>;
      diagnostics?: Record<string, StoreOAuthDiagnostic>;
      oauthSessions?: Record<string, OAuthSessionEntry>;
      waOAuthSessions?: Record<string, WaOAuthSessionEntry>;
    };
    if (parsed.connectedPages && typeof parsed.connectedPages === 'object') {
      for (const [storeId, pageVal] of Object.entries(parsed.connectedPages)) {
        const rawList = Array.isArray(pageVal) ? pageVal : pageVal ? [pageVal] : [];
        const decList: ConnectedMetaPage[] = [];
        for (const page of rawList) {
          const decryptedToken = decryptTokenValue(page?.pageAccessToken || '');
          if (storeId && page?.pageId && decryptedToken) {
            decList.push({
              ...page,
              pageAccessToken: decryptedToken,
            });
          }
        }
        if (decList.length > 0) {
          knownStoreIds.add(storeId);
          connectedPagesByStore.set(storeId, decList);
          for (const p of decList) {
            if (p.pageId) storeIdByPageId.set(p.pageId, storeId);
            if (p.igAccountId) storeIdByPageId.set(p.igAccountId, storeId);
          }
        }
      }
    }
    if (parsed.triggerConfigs && typeof parsed.triggerConfigs === 'object') {
      for (const [storeId, cfg] of Object.entries(parsed.triggerConfigs)) {
        if (storeId && cfg && typeof cfg === 'object') {
          knownStoreIds.add(storeId);
          triggerConfigsByStore.set(storeId, normalizeTriggerConfig(cfg));
        }
      }
    }
    if (parsed.storeProducts && typeof parsed.storeProducts === 'object') {
      for (const [storeId, prods] of Object.entries(parsed.storeProducts)) {
        if (storeId && Array.isArray(prods)) {
          knownStoreIds.add(storeId);
          storeProductsByStore.set(storeId, normalizeCatalogProducts(prods));
        }
      }
    }
    if (parsed.whatsAppAccounts && typeof parsed.whatsAppAccounts === 'object') {
      for (const [storeId, wa] of Object.entries(parsed.whatsAppAccounts)) {
        const decryptedToken = decryptTokenValue(wa?.accessToken || '');
        if (storeId && wa?.phoneNumberId && decryptedToken) {
          knownStoreIds.add(storeId);
          waAccountsByStore.set(storeId, {
            ...wa,
            accessToken: decryptedToken,
          });
          waStoreIdByPhoneId.set(wa.phoneNumberId, storeId);
        }
      }
    }
    if (parsed.esewaConfigs && typeof parsed.esewaConfigs === 'object') {
      for (const [storeId, cfg] of Object.entries(parsed.esewaConfigs)) {
        const decryptedSecret = decryptTokenValue(cfg?.secretKey || '');
        if (storeId && cfg?.productCode && decryptedSecret) {
          knownStoreIds.add(storeId);
          esewaConfigsByStore.set(storeId, {
            env: cfg.env === 'live' ? 'live' : 'sandbox',
            productCode: String(cfg.productCode).trim().slice(0, 80),
            secretKey: decryptedSecret,
          });
        }
      }
    }
    if (parsed.khaltiConfigs && typeof parsed.khaltiConfigs === 'object') {
      for (const [storeId, cfg] of Object.entries(parsed.khaltiConfigs)) {
        const decryptedSecret = decryptTokenValue(cfg?.secretKey || '');
        if (storeId && decryptedSecret) {
          knownStoreIds.add(storeId);
          khaltiConfigsByStore.set(storeId, {
            env: cfg.env === 'live' ? 'live' : 'sandbox',
            publicKey: String(cfg.publicKey || '').trim().slice(0, 120),
            merchantId: String(cfg.merchantId || '').trim().slice(0, 80),
            secretKey: decryptedSecret,
          });
        }
      }
    }
    if (parsed.diagnostics && typeof parsed.diagnostics === 'object') {
      for (const [storeId, diag] of Object.entries(parsed.diagnostics)) {
        if (storeId && diag && typeof diag.detail === 'string') {
          knownStoreIds.add(storeId);
          diagnosticsByStore.set(storeId, {
            at: String(diag.at || ''),
            status: String(diag.status || 'info').slice(0, 24),
            detail: String(diag.detail).slice(0, 400),
          });
        }
      }
    }
    if (parsed.oauthSessions && typeof parsed.oauthSessions === 'object') {
      const now = Date.now();
      for (const [sid, session] of Object.entries(parsed.oauthSessions)) {
        if (!sid || !session || typeof session.expiresAt !== 'number' || session.expiresAt <= now) {
          continue;
        }
        const userAccessToken = decryptTokenValue(session.userAccessToken || '');
        if (!userAccessToken || !session.uid || !session.storeId || !Array.isArray(session.pages)) {
          continue;
        }
        const pages: ConnectedMetaPage[] = [];
        for (const p of session.pages) {
          const pageAccessToken = decryptTokenValue(p?.pageAccessToken || '');
          if (p?.pageId && pageAccessToken) {
            pages.push({
              ...p,
              pageAccessToken,
            });
          }
        }
        sessions.set(sid, {
          uid: String(session.uid),
          storeId: String(session.storeId),
          userAccessToken,
          pages,
          discovery: sanitizeMetaDiscoverySummary(session.discovery),
          expiresAt: session.expiresAt,
        });
      }
    }
    if (parsed.waOAuthSessions && typeof parsed.waOAuthSessions === 'object') {
      const now = Date.now();
      for (const [sid, session] of Object.entries(parsed.waOAuthSessions)) {
        if (!sid || !session || typeof session.expiresAt !== 'number' || session.expiresAt <= now) {
          continue;
        }
        const userAccessToken = decryptTokenValue(session.userAccessToken || '');
        if (!userAccessToken || !session.uid || !session.storeId || !Array.isArray(session.phones)) {
          continue;
        }
        const phones: ConnectedWhatsAppAccount[] = [];
        for (const ph of session.phones) {
          const accessToken = decryptTokenValue(ph?.accessToken || '');
          if (ph?.phoneNumberId && accessToken) {
            phones.push({
              ...ph,
              accessToken,
            });
          }
        }
        waSessions.set(sid, {
          uid: String(session.uid),
          storeId: String(session.storeId),
          userAccessToken,
          phones,
          expiresAt: session.expiresAt,
        });
      }
    }
  } catch {
    // Ignore malformed local cache
  }
}

function persistRuntimeCache(): void {
  try {
    const encryptedPages: Record<string, ConnectedMetaPage[] | ConnectedMetaPage> = {};
    for (const [storeId, pageVal] of connectedPagesByStore.entries()) {
      const list = Array.isArray(pageVal) ? pageVal : pageVal ? [pageVal] : [];
      const encList: ConnectedMetaPage[] = [];
      for (const p of list) {
        const enc = encryptTokenValue(p.pageAccessToken);
        if (enc) {
          encList.push({ ...p, pageAccessToken: enc });
        }
      }
      if (encList.length > 0) {
        encryptedPages[storeId] = encList;
      }
    }
    const encryptedWa: Record<string, ConnectedWhatsAppAccount> = {};
    for (const [storeId, wa] of waAccountsByStore.entries()) {
      const enc = encryptTokenValue(wa.accessToken);
      if (enc) {
        encryptedWa[storeId] = { ...wa, accessToken: enc };
      }
    }
    const encryptedEsewa: Record<string, ConnectedEsewaConfig> = {};
    for (const [storeId, cfg] of esewaConfigsByStore.entries()) {
      const enc = encryptTokenValue(cfg.secretKey);
      if (enc) {
        encryptedEsewa[storeId] = { ...cfg, secretKey: enc };
      }
    }
    const encryptedKhalti: Record<string, ConnectedKhaltiConfig> = {};
    for (const [storeId, cfg] of khaltiConfigsByStore.entries()) {
      const enc = encryptTokenValue(cfg.secretKey);
      if (enc) {
        encryptedKhalti[storeId] = { ...cfg, secretKey: enc };
      }
    }
    const now = Date.now();
    const encryptedOAuthSessions: Record<string, OAuthSessionEntry> = {};
    for (const [sid, session] of sessions.entries()) {
      if (session.expiresAt <= now) continue;
      const encUserToken = encryptTokenValue(session.userAccessToken);
      if (!encUserToken) continue;
      const encPages: ConnectedMetaPage[] = [];
      for (const p of session.pages) {
        const encPageTok = encryptTokenValue(p.pageAccessToken);
        if (encPageTok) {
          encPages.push({ ...p, pageAccessToken: encPageTok });
        }
      }
      encryptedOAuthSessions[sid] = {
        uid: session.uid,
        storeId: session.storeId,
        userAccessToken: encUserToken,
        pages: encPages,
        ...(session.discovery ? { discovery: sanitizeMetaDiscoverySummary(session.discovery) } : {}),
        expiresAt: session.expiresAt,
      };
    }
    const encryptedWaSessions: Record<string, WaOAuthSessionEntry> = {};
    for (const [sid, session] of waSessions.entries()) {
      if (session.expiresAt <= now) continue;
      const encUserToken = encryptTokenValue(session.userAccessToken);
      if (!encUserToken) continue;
      const encPhones: ConnectedWhatsAppAccount[] = [];
      for (const ph of session.phones) {
        const encPhoneTok = encryptTokenValue(ph.accessToken);
        if (encPhoneTok) {
          encPhones.push({ ...ph, accessToken: encPhoneTok });
        }
      }
      encryptedWaSessions[sid] = {
        uid: session.uid,
        storeId: session.storeId,
        userAccessToken: encUserToken,
        phones: encPhones,
        expiresAt: session.expiresAt,
      };
    }
    const payload = {
      connectedPages: encryptedPages,
      triggerConfigs: Object.fromEntries(triggerConfigsByStore.entries()),
      storeProducts: Object.fromEntries(storeProductsByStore.entries()),
      whatsAppAccounts: encryptedWa,
      esewaConfigs: encryptedEsewa,
      khaltiConfigs: encryptedKhalti,
      diagnostics: Object.fromEntries(diagnosticsByStore.entries()),
      oauthSessions: encryptedOAuthSessions,
      waOAuthSessions: encryptedWaSessions,
    };
    if (!isLocalRuntimeCacheEnabled()) {
      return;
    }
    const tmpPath = `${RUNTIME_CACHE_PATH}.tmp.${process.pid}`;
    fs.writeFileSync(tmpPath, JSON.stringify(payload), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, RUNTIME_CACHE_PATH);
  } catch {
    // Ignore write failure on read-only environments
  }
}

export function setStoreDiagnosticRecord(
  storeId: string,
  entry: StoreOAuthDiagnostic
): void {
  const cleanId = (storeId ?? '').trim();
  if (!cleanId) return;
  knownStoreIds.add(cleanId);
  diagnosticsByStore.set(cleanId, {
    at: String(entry.at || new Date().toISOString()),
    status: String(entry.status || 'info').slice(0, 24),
    detail: String(entry.detail || '').slice(0, 400),
  });
  persistRuntimeCache();
}

export function getStoreDiagnosticRecord(storeId: string | undefined): StoreOAuthDiagnostic | null {
  if (!storeId) return null;
  return diagnosticsByStore.get(storeId) ?? null;
}

function sanitizeMetaDiscoverySummary(
  raw: MetaDiscoverySummary | undefined | null
): MetaDiscoverySummary | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const authorizedIgAccounts: MetaDiscoveryAuthorizedIg[] = Array.isArray(raw.authorizedIgAccounts)
    ? raw.authorizedIgAccounts
        .filter((ig) => ig && typeof ig.id === 'string' && ig.id.trim())
        .slice(0, 15)
        .map((ig) => ({
          id: String(ig.id).trim().slice(0, 48),
          username: typeof ig.username === 'string' ? ig.username.trim().slice(0, 80) : '',
        }))
    : [];
  const skippedPages: MetaDiscoverySkippedPage[] = Array.isArray(raw.skippedPages)
    ? raw.skippedPages
        .filter((sp) => sp && typeof sp.pageId === 'string' && sp.pageId.trim())
        .slice(0, 25)
        .map((sp) => ({
          pageId: String(sp.pageId).trim().slice(0, 48),
          ...(sp.pageName ? { pageName: String(sp.pageName).trim().slice(0, 80) } : {}),
          reason: String(sp.reason || 'Meta did not return this Page.').trim().slice(0, 240),
        }))
    : [];
  const grantedScopes = Array.isArray(raw.grantedScopes)
    ? Array.from(
        new Set(
          raw.grantedScopes
            .filter((s): s is string => typeof s === 'string' && /^[a-z0-9_]{2,64}$/i.test(s.trim()))
            .map((s) => s.trim().slice(0, 64))
        )
      ).slice(0, 40)
    : undefined;
  return {
    authorizedPageCount:
      typeof raw.authorizedPageCount === 'number' && Number.isFinite(raw.authorizedPageCount)
        ? Math.max(0, Math.floor(raw.authorizedPageCount))
        : 0,
    returnedPageCount:
      typeof raw.returnedPageCount === 'number' && Number.isFinite(raw.returnedPageCount)
        ? Math.max(0, Math.floor(raw.returnedPageCount))
        : 0,
    authorizedIgAccounts,
    skippedPages,
    ...(raw.businessCheckNote
      ? { businessCheckNote: String(raw.businessCheckNote).trim().slice(0, 300) }
      : {}),
    ...(grantedScopes ? { grantedScopes } : {}),
    ...(typeof raw.usingLoginConfigId === 'boolean'
      ? { usingLoginConfigId: raw.usingLoginConfigId }
      : {}),
    checkedAt: String(raw.checkedAt || new Date().toISOString()).slice(0, 40),
  };
}

loadRuntimeCacheOnce();

export const STATE_COOKIE_NAME = 'oauth_state_nonce';
export const SESSION_COOKIE_NAME = 'oauth_session';
export const WA_SESSION_COOKIE_NAME = 'wa_oauth_session';

export function registerKnownStore(storeId?: string): void {
  const clean = (storeId ?? '').trim();
  if (clean) knownStoreIds.add(clean);
}

export function isSingleStoreEnvFallbackEnabled(): boolean {
  return false;
}

export function hasBlockedEnvChannelFallbacks(): {
  metaFallbackBlocked: boolean;
  waFallbackBlocked: boolean;
} {
  return {
    metaFallbackBlocked: false,
    waFallbackBlocked: false,
  };
}

export function getCanonicalDomainSource(): 'PUBLIC_APP_URL' | 'APP_URL' | 'localhost' {
  const pub = cleanMetaEnv(process.env['PUBLIC_APP_URL'], 'PUBLIC_APP_URL');
  if (/^https?:\/\//i.test(pub)) return 'PUBLIC_APP_URL';
  const app = cleanMetaEnv(process.env['APP_URL'], 'APP_URL');
  if (/^https?:\/\//i.test(app)) return 'APP_URL';
  return 'localhost';
}

export function getAppUrl(): string {
  const pub = cleanMetaEnv(process.env['PUBLIC_APP_URL'], 'PUBLIC_APP_URL');
  const app = cleanMetaEnv(process.env['APP_URL'], 'APP_URL');
  const chosen = /^https?:\/\//i.test(pub) ? pub : /^https?:\/\//i.test(app) ? app : 'http://localhost:3000';
  return chosen.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function getTrustedOrigins(): string[] {
  const raw = (process.env['TRUSTED_ORIGINS'] ?? '').trim();
  const out = new Set<string>([getExpectedOrigin()]);
  if (raw) {
    for (const part of raw.split(',')) {
      const cleaned = part.trim();
      if (!cleaned) continue;
      try {
        const parsed = new URL(cleaned);
        if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
          out.add(parsed.origin);
        }
      } catch {
        // ignore invalid origin entries
      }
    }
  }
  return Array.from(out);
}

export function isAllowedRequestOrigin(
  originHeader: string | undefined,
  hostHeader?: string | undefined
): boolean {
  if (!originHeader) return false;
  if (getTrustedOrigins().includes(originHeader)) return true;
  if (hostHeader && /^[a-z0-9.-]+(?::\d+)?$/i.test(hostHeader)) {
    return originHeader === `https://${hostHeader}` || originHeader === `http://${hostHeader}`;
  }
  return false;
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createOAuthState(
  uid: string,
  storeId: string,
  flow: OAuthFlowType = 'meta'
): { state: string; nonce: string; exchangeSecret: string } {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  for (const [key, cb] of pendingCallbacks.entries()) {
    if (cb.expiresAt <= now) pendingCallbacks.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const exchangeSecret = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    exchangeSecretHash: sha256Hex(exchangeSecret),
    uid,
    storeId,
    flow,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, exchangeSecret };
}

export function peekOAuthState(
  incomingState: string | undefined
): { valid: boolean; uid?: string; storeId?: string; flow?: OAuthFlowType } {
  if (!incomingState) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  if (entry.expiresAt <= Date.now()) {
    pendingStates.delete(incomingState);
    pendingCallbacks.delete(incomingState);
    return { valid: false };
  }
  return { valid: true, uid: entry.uid, storeId: entry.storeId, flow: entry.flow };
}

export function savePendingOAuthCallback(
  state: string,
  entry: {
    uid: string;
    storeId: string;
    flow: OAuthFlowType;
    exchangeSecretHash?: string;
    code?: string;
    error?: string;
    inProgress?: boolean;
    completed?: boolean;
  }
): void {
  const now = Date.now();
  for (const [key, cb] of pendingCallbacks.entries()) {
    if (cb.expiresAt <= now) pendingCallbacks.delete(key);
  }
  while (pendingCallbacks.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingCallbacks.keys().next().value;
    if (!oldestKey) break;
    pendingCallbacks.delete(oldestKey);
  }
  pendingCallbacks.set(state, {
    ...entry,
    expiresAt: now + STATE_TTL_MS,
  });
}

export function pollOrConsumeOAuthExchange(
  incomingState: string | undefined,
  uid: string,
  storeId: string,
  exchangeSecret: string | undefined,
  directCode?: string
):
  | { status: 'ready'; flow: OAuthFlowType; code: string }
  | { status: 'pending'; flow: OAuthFlowType }
  | { status: 'already_completed'; flow: OAuthFlowType }
  | { status: 'error'; flow: OAuthFlowType; error: string }
  | { status: 'invalid' } {
  if (!incomingState || !uid || !storeId) return { status: 'invalid' };
  const entry = pendingStates.get(incomingState);
  const cb = pendingCallbacks.get(incomingState);
  const now = Date.now();

  const matchesExchangeSecret = (expectedHash: string | undefined): boolean => {
    if (!exchangeSecret || !expectedHash) return false;
    const expectedBuf = Buffer.from(expectedHash, 'utf8');
    const actualBuf = Buffer.from(sha256Hex(exchangeSecret), 'utf8');
    return (
      expectedBuf.length === actualBuf.length &&
      crypto.timingSafeEqual(expectedBuf, actualBuf)
    );
  };

  if (!entry) {
    if (cb && cb.expiresAt > now && cb.uid === uid && cb.storeId === storeId) {
      if (cb.exchangeSecretHash && !matchesExchangeSecret(cb.exchangeSecretHash)) {
        return { status: 'invalid' };
      }
      if (cb.inProgress) {
        return { status: 'pending', flow: cb.flow };
      }
      if (cb.completed) {
        pendingCallbacks.delete(incomingState);
        return { status: 'already_completed', flow: cb.flow };
      }
      if (cb.error) {
        pendingCallbacks.delete(incomingState);
        return { status: 'error', flow: cb.flow, error: cb.error };
      }
    }
    return { status: 'invalid' };
  }

  if (entry.expiresAt <= now) {
    pendingStates.delete(incomingState);
    pendingCallbacks.delete(incomingState);
    return { status: 'invalid' };
  }

  if (entry.uid !== uid || entry.storeId !== storeId) {
    return { status: 'invalid' };
  }

  if (!matchesExchangeSecret(entry.exchangeSecretHash)) {
    return { status: 'invalid' };
  }

  const code = (directCode ?? cb?.code ?? '').trim();
  const cbError = cb?.error;
  if (!code && !cbError) {
    return { status: 'pending', flow: entry.flow };
  }

  pendingStates.delete(incomingState);
  pendingCallbacks.delete(incomingState);
  if (cbError && !code) {
    return { status: 'error', flow: entry.flow, error: cbError };
  }
  return { status: 'ready', flow: entry.flow, code };
}

export function consumeOAuthStateForUser(
  incomingState: string | undefined,
  uid: string,
  storeId: string
): { valid: boolean; flow?: OAuthFlowType } {
  if (!incomingState || !uid || !storeId) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  pendingCallbacks.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };
  if (entry.uid !== uid || entry.storeId !== storeId) return { valid: false };
  return { valid: true, flow: entry.flow };
}

export function consumeOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined
): {
  valid: boolean;
  uid?: string;
  storeId?: string;
  flow?: OAuthFlowType;
  exchangeSecretHash?: string;
} {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState);
  pendingCallbacks.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const valid =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);

  return valid
    ? {
        valid: true,
        uid: entry.uid,
        storeId: entry.storeId,
        flow: entry.flow,
        exchangeSecretHash: entry.exchangeSecretHash,
      }
    : { valid: false };
}

export function saveOAuthSession(
  sessionId: string,
  entry: Omit<OAuthSessionEntry, 'expiresAt'>
): void {
  const now = Date.now();
  for (const [key, existing] of sessions.entries()) {
    if (existing.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, { ...entry, expiresAt: now + SESSION_TTL_MS });
  persistRuntimeCache();
}

export function getOAuthSession(sessionId: string | undefined): OAuthSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function getLatestOAuthSessionForUser(
  uid: string,
  storeId: string
): OAuthSessionEntry | null {
  const now = Date.now();
  let latest: OAuthSessionEntry | null = null;
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) {
      sessions.delete(key);
      continue;
    }
    if (entry.uid === uid && entry.storeId === storeId) {
      if (!latest || entry.expiresAt > latest.expiresAt) {
        latest = entry;
      }
    }
  }
  return latest;
}

export function deleteOAuthSession(sessionId: string | undefined): void {
  if (sessionId && sessions.delete(sessionId)) {
    persistRuntimeCache();
  }
}

export function deleteOAuthSessionsForUser(uid: string, storeId: string): void {
  let changed = false;
  for (const [sid, session] of sessions.entries()) {
    if (session.uid === uid && session.storeId === storeId) {
      sessions.delete(sid);
      changed = true;
    }
  }
  for (const [state, pending] of pendingStates.entries()) {
    if (pending.uid === uid && pending.storeId === storeId && pending.flow === 'meta') {
      pendingStates.delete(state);
      pendingCallbacks.delete(state);
    }
  }
  for (const [state, cb] of pendingCallbacks.entries()) {
    if (cb.uid === uid && cb.storeId === storeId && cb.flow === 'meta') {
      pendingCallbacks.delete(state);
    }
  }
  if (changed) {
    persistRuntimeCache();
  }
}

export function saveWaOAuthSession(
  sessionId: string,
  entry: Omit<WaOAuthSessionEntry, 'expiresAt'>
): void {
  const now = Date.now();
  for (const [key, existing] of waSessions.entries()) {
    if (existing.expiresAt <= now) waSessions.delete(key);
  }
  while (waSessions.size >= MAX_SESSIONS) {
    const oldestKey = waSessions.keys().next().value;
    if (!oldestKey) break;
    waSessions.delete(oldestKey);
  }
  waSessions.set(sessionId, { ...entry, expiresAt: now + SESSION_TTL_MS });
  persistRuntimeCache();
}

export function getWaOAuthSession(sessionId: string | undefined): WaOAuthSessionEntry | null {
  if (!sessionId) return null;
  const entry = waSessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    waSessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function getLatestWaOAuthSessionForUser(
  uid: string,
  storeId: string
): WaOAuthSessionEntry | null {
  const now = Date.now();
  let latest: WaOAuthSessionEntry | null = null;
  for (const [key, entry] of waSessions.entries()) {
    if (entry.expiresAt <= now) {
      waSessions.delete(key);
      continue;
    }
    if (entry.uid === uid && entry.storeId === storeId) {
      if (!latest || entry.expiresAt > latest.expiresAt) {
        latest = entry;
      }
    }
  }
  return latest;
}

export function deleteWaOAuthSession(sessionId: string | undefined): void {
  if (sessionId && waSessions.delete(sessionId)) {
    persistRuntimeCache();
  }
}

export function deleteWaOAuthSessionsForUser(uid: string, storeId: string): void {
  let changed = false;
  for (const [sid, session] of waSessions.entries()) {
    if (session.uid === uid && session.storeId === storeId) {
      waSessions.delete(sid);
      changed = true;
    }
  }
  for (const [state, pending] of pendingStates.entries()) {
    if (pending.uid === uid && pending.storeId === storeId && pending.flow === 'whatsapp') {
      pendingStates.delete(state);
      pendingCallbacks.delete(state);
    }
  }
  for (const [state, cb] of pendingCallbacks.entries()) {
    if (cb.uid === uid && cb.storeId === storeId && cb.flow === 'whatsapp') {
      pendingCallbacks.delete(state);
    }
  }
  if (changed) {
    persistRuntimeCache();
  }
}

export function bindStoreConnectedPages(storeId: string, pages: ConnectedMetaPage[]): void {
  knownStoreIds.add(storeId);
  const previous = connectedPagesByStore.get(storeId);
  const prevList = Array.isArray(previous) ? previous : previous ? [previous] : [];
  for (const prev of prevList) {
    if (prev.pageId && storeIdByPageId.get(prev.pageId) === storeId) {
      storeIdByPageId.delete(prev.pageId);
    }
    if (prev.igAccountId && storeIdByPageId.get(prev.igAccountId) === storeId) {
      storeIdByPageId.delete(prev.igAccountId);
    }
  }
  const cleanPages = pages.filter((p) => Boolean(p?.pageId && p?.pageAccessToken));
  if (cleanPages.length > 0) {
    connectedPagesByStore.set(storeId, cleanPages);
    for (const page of cleanPages) {
      if (page.pageId) {
        storeIdByPageId.set(page.pageId, storeId);
      }
      if (page.igAccountId) {
        storeIdByPageId.set(page.igAccountId, storeId);
      }
    }
  } else {
    connectedPagesByStore.delete(storeId);
  }
  persistRuntimeCache();
}

export function bindStoreConnectedPage(storeId: string, page: ConnectedMetaPage): void {
  const current = getStoreConnectedPages(storeId);
  const filtered = current.filter((p) => p.pageId !== page.pageId);
  bindStoreConnectedPages(storeId, [...filtered, page]);
}

export function unbindStoreConnectedPage(storeId: string, pageId?: string): void {
  const existing = connectedPagesByStore.get(storeId);
  const list = Array.isArray(existing) ? existing : existing ? [existing] : [];
  if (pageId) {
    const target = list.find((p) => p.pageId === pageId);
    if (target) {
      if (storeIdByPageId.get(target.pageId) === storeId) {
        storeIdByPageId.delete(target.pageId);
      }
      if (target.igAccountId && storeIdByPageId.get(target.igAccountId) === storeId) {
        storeIdByPageId.delete(target.igAccountId);
      }
    }
    const remaining = list.filter((p) => p.pageId !== pageId);
    if (remaining.length > 0) {
      connectedPagesByStore.set(storeId, remaining);
    } else {
      connectedPagesByStore.delete(storeId);
    }
    persistRuntimeCache();
    return;
  }
  for (const prev of list) {
    if (prev.pageId && storeIdByPageId.get(prev.pageId) === storeId) {
      storeIdByPageId.delete(prev.pageId);
    }
    if (prev.igAccountId && storeIdByPageId.get(prev.igAccountId) === storeId) {
      storeIdByPageId.delete(prev.igAccountId);
    }
  }
  connectedPagesByStore.delete(storeId);
  persistRuntimeCache();
}

export function getStoreConnectedPages(storeId: string | undefined): ConnectedMetaPage[] {
  if (!storeId) return [];
  const existing = connectedPagesByStore.get(storeId);
  if (!existing) return [];
  return Array.isArray(existing) ? existing : [existing];
}

export function getStoreConnectedPage(storeId: string | undefined): ConnectedMetaPage | null {
  const list = getStoreConnectedPages(storeId);
  return list.length > 0 ? list[0] : null;
}

export function getAllStoreConnectedPageEntries(): Array<{
  storeId: string;
  pages: ConnectedMetaPage[];
}> {
  const out: Array<{ storeId: string; pages: ConnectedMetaPage[] }> = [];
  for (const [storeId, entry] of connectedPagesByStore.entries()) {
    const pages = Array.isArray(entry) ? entry : entry ? [entry] : [];
    if (pages.length > 0) {
      out.push({ storeId, pages });
    }
  }
  return out;
}

export function resolveStoreIdByEntityId(entityId?: string): string | undefined {
  if (entityId) {
    const exact = storeIdByPageId.get(entityId);
    if (exact) return exact;
  }
  return undefined;
}

export function resolveMetaPageToken(
  storeId?: string,
  pageId?: string,
  channel?: 'facebook' | 'instagram'
): string {
  const pages = getStoreConnectedPages(storeId);
  if (pageId) {
    const match = pages.find((p) => p.pageId === pageId || p.igAccountId === pageId);
    if (match?.pageAccessToken) return match.pageAccessToken;
  }
  if (channel === 'instagram') {
    const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageAccessToken));
    if (igLinked?.pageAccessToken) return igLinked.pageAccessToken;
  }
  const bound = getStoreConnectedPage(storeId);
  if (bound?.pageAccessToken) return bound.pageAccessToken;
  return '';
}

export function resolveMetaPageTokenByEntityId(
  entityId?: string,
  channel?: 'facebook' | 'instagram'
): string {
  if (entityId) {
    const storeId = storeIdByPageId.get(entityId);
    if (storeId) {
      const pages = getStoreConnectedPages(storeId);
      const match = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.pageAccessToken) return match.pageAccessToken;
      if (channel === 'instagram') {
        const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageAccessToken));
        if (igLinked?.pageAccessToken) return igLinked.pageAccessToken;
      }
      if (pages[0]?.pageAccessToken) return pages[0].pageAccessToken;
    }
  }
  return '';
}

export function resolveMetaPageId(
  storeId?: string,
  entityId?: string,
  channel?: 'facebook' | 'instagram'
): string | undefined {
  if (entityId) {
    const resolvedStore = storeIdByPageId.get(entityId);
    if (resolvedStore) {
      const pages = getStoreConnectedPages(resolvedStore);
      const match = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.pageId) return match.pageId;
    }
  }
  const pages = getStoreConnectedPages(storeId);
  if (entityId) {
    const directMatch = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
    if (directMatch?.pageId) return directMatch.pageId;
  }
  if (channel === 'instagram') {
    const igLinked = pages.find((p) => Boolean(p.igAccountId) && Boolean(p.pageId));
    if (igLinked?.pageId) return igLinked.pageId;
  }
  const bound = getStoreConnectedPage(storeId);
  if (bound?.pageId) return bound.pageId;
  return undefined;
}

export function resolveMetaIgAccountId(
  storeId?: string,
  entityId?: string
): string | undefined {
  if (entityId) {
    const resolvedStore = storeIdByPageId.get(entityId);
    if (resolvedStore) {
      const pages = getStoreConnectedPages(resolvedStore);
      const match = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
      if (match?.igAccountId) return match.igAccountId;
    }
  }
  const pages = getStoreConnectedPages(storeId);
  if (entityId) {
    const directMatch = pages.find((p) => p.pageId === entityId || p.igAccountId === entityId);
    if (directMatch?.igAccountId) return directMatch.igAccountId;
  }
  const igLinked = pages.find((p) => Boolean(p.igAccountId));
  return igLinked?.igAccountId || undefined;
}

export function bindStoreWhatsApp(storeId: string, wa: ConnectedWhatsAppAccount): void {
  knownStoreIds.add(storeId);
  const previous = waAccountsByStore.get(storeId);
  if (previous?.phoneNumberId && waStoreIdByPhoneId.get(previous.phoneNumberId) === storeId) {
    waStoreIdByPhoneId.delete(previous.phoneNumberId);
  }
  waAccountsByStore.set(storeId, wa);
  if (wa.phoneNumberId) {
    waStoreIdByPhoneId.set(wa.phoneNumberId, storeId);
  }
  persistRuntimeCache();
}

export function unbindStoreWhatsApp(storeId: string): void {
  const existing = waAccountsByStore.get(storeId);
  if (existing) {
    if (existing.phoneNumberId && waStoreIdByPhoneId.get(existing.phoneNumberId) === storeId) {
      waStoreIdByPhoneId.delete(existing.phoneNumberId);
    }
    waAccountsByStore.delete(storeId);
    persistRuntimeCache();
  }
}

export function getStoreWhatsApp(storeId: string | undefined): ConnectedWhatsAppAccount | null {
  if (!storeId) return null;
  return waAccountsByStore.get(storeId) ?? null;
}

export function bindStoreEsewa(storeId: string, cfg: ConnectedEsewaConfig): void {
  knownStoreIds.add(storeId);
  esewaConfigsByStore.set(storeId, {
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    productCode: cfg.productCode.trim().slice(0, 80),
    secretKey: cfg.secretKey.trim(),
  });
  persistRuntimeCache();
}

export function unbindStoreEsewa(storeId: string): void {
  if (esewaConfigsByStore.delete(storeId)) {
    persistRuntimeCache();
  }
}

export function getStoreEsewa(storeId: string | undefined): ConnectedEsewaConfig | null {
  if (!storeId) return null;
  return esewaConfigsByStore.get(storeId) ?? null;
}

export function bindStoreKhalti(storeId: string, cfg: ConnectedKhaltiConfig): void {
  knownStoreIds.add(storeId);
  khaltiConfigsByStore.set(storeId, {
    env: cfg.env === 'live' ? 'live' : 'sandbox',
    publicKey: (cfg.publicKey || '').trim().slice(0, 120),
    merchantId: (cfg.merchantId || '').trim().slice(0, 80),
    secretKey: cfg.secretKey.trim(),
  });
  persistRuntimeCache();
}

export function unbindStoreKhalti(storeId: string): void {
  if (khaltiConfigsByStore.delete(storeId)) {
    persistRuntimeCache();
  }
}

export function getStoreKhalti(storeId: string | undefined): ConnectedKhaltiConfig | null {
  if (!storeId) return null;
  return khaltiConfigsByStore.get(storeId) ?? null;
}

export function resolveStoreIdByWaPhoneId(phoneNumberId?: string): string | undefined {
  if (phoneNumberId) {
    const exact = waStoreIdByPhoneId.get(phoneNumberId);
    if (exact) return exact;
  }
  return undefined;
}

export function resolveWhatsAppCredentials(storeId?: string): {
  phoneNumberId: string;
  accessToken: string;
  displayPhone: string;
  verifiedName: string;
  wabaId: string;
  usingEnvFallback: boolean;
} | null {
  const bound = getStoreWhatsApp(storeId);
  if (bound?.phoneNumberId && bound?.accessToken) {
    return {
      phoneNumberId: bound.phoneNumberId,
      accessToken: bound.accessToken,
      displayPhone: bound.displayPhone,
      verifiedName: bound.verifiedName,
      wabaId: bound.wabaId,
      usingEnvFallback: false,
    };
  }
  return null;
}

function normalizeTriggerConfig(cfg: Partial<CommentTriggerConfig>): CommentTriggerConfig {
  const replyMode: CommentReplyMode =
    cfg.replyMode === 'public_comment' || cfg.replyMode === 'both' ? cfg.replyMode : 'private_dm';
  return {
    enabled: cfg.enabled !== false,
    replyMode,
    storeId: typeof cfg.storeId === 'string' ? cfg.storeId.trim().slice(0, 128) : '',
    appOrigin: typeof cfg.appOrigin === 'string' ? cfg.appOrigin.trim().slice(0, 300) : '',
    storeName:
      typeof cfg.storeName === 'string' && cfg.storeName.trim()
        ? cfg.storeName.trim().slice(0, 80)
        : DEFAULT_TRIGGER_CONFIG.storeName,
    currency:
      typeof cfg.currency === 'string' && cfg.currency.trim()
        ? cfg.currency.trim().slice(0, 10)
        : DEFAULT_TRIGGER_CONFIG.currency,
    shippingFee:
      typeof cfg.shippingFee === 'number' && Number.isFinite(cfg.shippingFee)
        ? Math.max(0, Math.min(10000, cfg.shippingFee))
        : DEFAULT_TRIGGER_CONFIG.shippingFee,
    shippingPolicy:
      typeof cfg.shippingPolicy === 'string'
        ? cfg.shippingPolicy.trim().slice(0, 600)
        : DEFAULT_TRIGGER_CONFIG.shippingPolicy,
    shopLocation:
      typeof cfg.shopLocation === 'string'
        ? cfg.shopLocation.trim().slice(0, 300)
        : DEFAULT_TRIGGER_CONFIG.shopLocation,
    shopMapUrl:
      typeof cfg.shopMapUrl === 'string'
        ? cfg.shopMapUrl.trim().slice(0, 400)
        : (DEFAULT_TRIGGER_CONFIG.shopMapUrl || ''),
    keywords: normalizeKeywordList(cfg.keywords, DEFAULT_TRIGGER_CONFIG.keywords, true),
    template:
      typeof cfg.template === 'string' && cfg.template.trim()
        ? cfg.template.trim().slice(0, 500)
        : DEFAULT_TRIGGER_CONFIG.template,
    priceKeywords: normalizeKeywordList(cfg.priceKeywords, DEFAULT_TRIGGER_CONFIG.priceKeywords, true),
    priceTemplate:
      typeof cfg.priceTemplate === 'string' && cfg.priceTemplate.trim()
        ? cfg.priceTemplate.trim().slice(0, 500)
        : DEFAULT_TRIGGER_CONFIG.priceTemplate,
    deliveryKeywords: normalizeKeywordList(
      cfg.deliveryKeywords,
      DEFAULT_TRIGGER_CONFIG.deliveryKeywords,
      true
    ),
    deliveryTemplate:
      typeof cfg.deliveryTemplate === 'string' && cfg.deliveryTemplate.trim()
        ? cfg.deliveryTemplate.trim().slice(0, 500)
        : DEFAULT_TRIGGER_CONFIG.deliveryTemplate,
    locationKeywords: normalizeKeywordList(
      cfg.locationKeywords,
      DEFAULT_TRIGGER_CONFIG.locationKeywords,
      true
    ),
    locationTemplate:
      typeof cfg.locationTemplate === 'string' && cfg.locationTemplate.trim()
        ? cfg.locationTemplate.trim().slice(0, 500)
        : DEFAULT_TRIGGER_CONFIG.locationTemplate,
  };
}

function normalizeCatalogProducts(raw: unknown): AutoReplyCatalogProduct[] {
  if (!Array.isArray(raw)) return [];
  const out: AutoReplyCatalogProduct[] = [];
  for (const item of raw.slice(0, 150)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 120) : '';
    if (!name) continue;
    const sku = typeof obj.sku === 'string' ? obj.sku.trim().slice(0, 40) : '';
    const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 128) : undefined;
    const price =
      typeof obj.price === 'number' && Number.isFinite(obj.price)
        ? Math.max(0, Math.min(1000000, obj.price))
        : 0;
    const stock =
      typeof obj.stock === 'number' && Number.isFinite(obj.stock)
        ? Math.max(0, Math.min(1000000, Math.round(obj.stock)))
        : 0;
    const variants = Array.isArray(obj.variants)
      ? obj.variants
          .filter((v): v is string => typeof v === 'string')
          .map((v) => v.trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 15)
      : [];
    const linkedPostIds = Array.isArray(obj.linkedPostIds)
      ? obj.linkedPostIds
          .filter((p): p is string => typeof p === 'string')
          .map((p) => normalizeSocialPostId(p))
          .filter(Boolean)
          .slice(0, 20)
      : [];
    out.push({
      ...(id ? { id } : {}),
      name,
      ...(sku ? { sku } : {}),
      price,
      stock,
      variants,
      linkedPostIds,
      active: obj.active !== false,
    });
  }
  return out;
}

export function setStoreTriggerConfig(
  storeId: string,
  cfg: Partial<CommentTriggerConfig>
): void {
  if (!storeId) return;
  knownStoreIds.add(storeId);
  triggerConfigsByStore.set(storeId, normalizeTriggerConfig(cfg));
  persistRuntimeCache();
}

export function getStoreTriggerConfig(storeId?: string): CommentTriggerConfig {
  if (storeId) {
    const saved = triggerConfigsByStore.get(storeId);
    if (saved) return saved;
  }
  return DEFAULT_TRIGGER_CONFIG;
}

export function setStoreCatalogProducts(storeId: string, products: unknown): void {
  if (!storeId) return;
  knownStoreIds.add(storeId);
  storeProductsByStore.set(storeId, normalizeCatalogProducts(products));
  persistRuntimeCache();
}

export function getStoreCatalogProducts(storeId?: string): AutoReplyCatalogProduct[] {
  if (!storeId) return [];
  return storeProductsByStore.get(storeId) ?? [];
}

export function rememberSenderCommentId(
  storeId: string | undefined,
  channel: 'facebook' | 'instagram',
  senderId: string,
  commentId: string
): void {
  if (!senderId || !commentId) return;
  const now = Date.now();
  if (pendingCommentBySender.size > 500) {
    for (const [k, v] of pendingCommentBySender.entries()) {
      if (v.expiresAt <= now) pendingCommentBySender.delete(k);
    }
  }
  const scope = storeId?.trim() || 'unscoped';
  pendingCommentBySender.set(`${scope}:${channel}:${senderId}`, {
    commentId,
    expiresAt: now + 7 * 24 * 60 * 60 * 1000,
  });
}

export function peekSenderCommentId(
  storeId: string | undefined,
  channel: 'facebook' | 'instagram',
  senderId: string
): string | undefined {
  const scope = storeId?.trim() || 'unscoped';
  const key = `${scope}:${channel}:${senderId}`;
  const entry = pendingCommentBySender.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    pendingCommentBySender.delete(key);
    return undefined;
  }
  return entry.commentId;
}

export function clearSenderCommentId(
  storeId: string | undefined,
  channel: 'facebook' | 'instagram',
  senderId: string
): void {
  const scope = storeId?.trim() || 'unscoped';
  pendingCommentBySender.delete(`${scope}:${channel}:${senderId}`);
}

export function consumeSenderCommentId(
  storeId: string,
  channel: 'facebook' | 'instagram',
  senderId: string
): string | undefined {
  const commentId = peekSenderCommentId(storeId, channel, senderId);
  if (commentId) {
    clearSenderCommentId(storeId, channel, senderId);
  }
  return commentId;
}

export function purgeMetaStoreData(storeId: string): void {
  unbindStoreConnectedPage(storeId);
  unbindStoreWhatsApp(storeId);
  unbindStoreEsewa(storeId);
  unbindStoreKhalti(storeId);
  triggerConfigsByStore.delete(storeId);
  storeProductsByStore.delete(storeId);
  knownStoreIds.delete(storeId);
  for (const key of pendingCommentBySender.keys()) {
    if (key.startsWith(`${storeId}:`)) {
      pendingCommentBySender.delete(key);
    }
  }
  for (const [sid, session] of sessions.entries()) {
    if (session.storeId === storeId || session.uid === storeId) {
      sessions.delete(sid);
    }
  }
  for (const [sid, session] of waSessions.entries()) {
    if (session.storeId === storeId || session.uid === storeId) {
      waSessions.delete(sid);
    }
  }
  persistRuntimeCache();
}

export function renderOAuthExchangeHtml(
  code: string,
  state: string,
  flow: OAuthFlowType = 'meta'
): string {
  const payload = {
    type: flow === 'whatsapp' ? 'WA_OAUTH_AUTH_EXCHANGE' : 'OAUTH_AUTH_EXCHANGE',
    code,
    state,
  };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = flow === 'whatsapp' ? 'WhatsApp Business Connection' : 'Meta Page Connection';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>${titleText}</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <p id="status">Authorization received! Completing connection in the app...</p>
    <p style="font-size: 13px; color: #475569;">If this window does not close automatically, you can close it and return to Store Setup &amp; Channels.</p>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener && !window.opener.closed) {
          try { window.opener.postMessage(msg, window.location.origin); } catch (e) {}
        }
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('socialdesk_oauth');
            bc.postMessage(msg);
            bc.close();
          }
        } catch (e) {}
        setTimeout(function () {
          try { window.close(); } catch (e) {}
        }, 450);
      })();
    </script>
  </body>
</html>`;
}

export function renderOAuthCallbackHtml(
  success: boolean,
  errorMessage?: string,
  flow: OAuthFlowType = 'meta'
): string {
  const payload =
    flow === 'whatsapp'
      ? success
        ? { type: 'WA_OAUTH_AUTH_SUCCESS' }
        : { type: 'WA_OAUTH_AUTH_ERROR', error: errorMessage || 'WhatsApp connection failed' }
      : success
        ? { type: 'OAUTH_AUTH_SUCCESS' }
        : { type: 'OAUTH_AUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const titleText = flow === 'whatsapp' ? 'WhatsApp Business Connection' : 'Meta Page Connection';
  const statusText = success
    ? flow === 'whatsapp'
      ? 'WhatsApp Business connected. You can close this window and return to the app.'
      : 'Meta Page connected. You can close this window and return to the app.'
    : flow === 'whatsapp'
      ? `WhatsApp connection did not complete${errorMessage ? ': ' + errorMessage : ''}. You can close this window and try again.`
      : `Meta connection did not complete${errorMessage ? ': ' + errorMessage : ''}. You can close this window and try again.`;
  const safeStatusText = statusText
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>${titleText}</title></head>
  <body style="font-family: system-ui, sans-serif; padding: 24px; color: #0f172a;">
    <p>${safeStatusText}</p>
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener && !window.opener.closed) {
          try { window.opener.postMessage(msg, window.location.origin); } catch (e) {}
        }
        try {
          if (typeof BroadcastChannel !== 'undefined') {
            var bc = new BroadcastChannel('socialdesk_oauth');
            bc.postMessage(msg);
            bc.close();
          }
        } catch (e) {}
        try { window.close(); } catch (e) {}
      })();
    </script>
  </body>
</html>`;
}
