import crypto from 'crypto';
import type { Express, Request, Response } from 'express';
import { META_GRAPH_BASE_URL } from '../metaConfig.ts';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  WA_SESSION_COOKIE_NAME,
  bindStoreConnectedPage,
  bindStoreConnectedPages,
  bindStoreWhatsApp,
  consumeOAuthState,
  createOAuthState,
  deleteOAuthSessionsForUser,
  deleteWaOAuthSessionsForUser,
  getLatestOAuthSessionForUser,
  getLatestWaOAuthSessionForUser,
  getOAuthSession,
  getRedirectUri,
  getStoreConnectedPage,
  getStoreConnectedPages,
  getStoreWhatsApp,
  getWaOAuthSession,
  isAllowedRequestOrigin,
  peekOAuthState,
  pollOrConsumeOAuthExchange,
  renderOAuthCallbackHtml,
  renderOAuthExchangeHtml,
  saveOAuthSession,
  savePendingOAuthCallback,
  saveWaOAuthSession,
  sealConnectedMetaPage,
  sealConnectedMetaPages,
  sealConnectedWhatsApp,
  unbindStoreConnectedPage,
  unbindStoreWhatsApp,
  unsealConnectedMetaPage,
  unsealConnectedMetaPages,
  unsealConnectedWhatsApp,
} from '../metaOAuth.ts';
import type { ConnectedMetaPage, ConnectedWhatsAppAccount } from '../metaOAuth.ts';

/**
 * Clean unified Meta Apps permissions requested in ONE single popup
 * for Facebook Pages, Instagram Professional accounts, and WhatsApp Business.
 * No legacy config IDs or env scope overrides.
 */
const UNIFIED_META_SCOPES = [
  'pages_show_list',
  'pages_messaging',
  'pages_manage_metadata',
  'pages_read_engagement',
  'pages_read_user_content',
  'pages_manage_engagement',
  'pages_manage_posts',
  'instagram_basic',
  'instagram_manage_messages',
  'instagram_manage_comments',
  'instagram_content_publish',
  'whatsapp_business_management',
  'whatsapp_business_messaging',
  'business_management',
];

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/',
};

const STATE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  path: '/auth/callback',
  maxAge: 10 * 60 * 1000,
};

const SESSION_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

interface RawPageNode {
  id?: string;
  name?: string;
  access_token?: string;
  instagram_business_account?: { id?: string; username?: string };
  connected_instagram_account?: { id?: string; username?: string };
}

interface RawWabaNode {
  id?: string;
  name?: string;
  phone_numbers?: {
    data?: Array<{
      id?: string;
      display_phone_number?: string;
      verified_name?: string;
    }>;
  };
}

export interface RegisterSocialConnectDeps {
  verifyStoreAccess: (
    req: Request,
    rawStoreId: unknown,
    requireOwner?: boolean
  ) => Promise<
    | { ok: true; uid: string; storeId: string; role: 'owner' | 'sales_rep'; email?: string }
    | { ok: false; status: number; error: string }
  >;
  normalizeSecretEnv: (raw: string | undefined, varName?: string) => string;
  subscribePageToMetaWebhooks: (token: string) => Promise<{ ok: boolean; error?: string }>;
  subscribeWabaToMetaWebhooks: (
    wabaId: string,
    token: string
  ) => Promise<{ ok: boolean; error?: string }>;
  recordStoreDiagnostic: (storeId: string, status: string, detail: string) => void;
  clearStoreDiagnostic: (storeId: string) => void;
  getStoreDiagnostic: (storeId: string) => { at: string; status: string; detail: string } | null;
}

export function registerSocialConnectRoutes(app: Express, deps: RegisterSocialConnectDeps): void {
  const {
    verifyStoreAccess,
    normalizeSecretEnv,
    subscribePageToMetaWebhooks,
    subscribeWabaToMetaWebhooks,
    recordStoreDiagnostic,
    clearStoreDiagnostic,
    getStoreDiagnostic,
  } = deps;

  const getMetaCredentials = () => ({
    appId: normalizeSecretEnv(process.env['META_APP_ID'], 'META_APP_ID'),
    appSecret: normalizeSecretEnv(process.env['META_APP_SECRET'], 'META_APP_SECRET'),
  });

  const buildUnifiedStatusPayload = (uid: string, storeId: string, role: string, req: Request) => {
    const { appId, appSecret } = getMetaCredentials();
    const pageSessionCookie = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const cookiePageSession = getOAuthSession(pageSessionCookie);
    const pageSession =
      cookiePageSession && cookiePageSession.uid === uid && cookiePageSession.storeId === storeId
        ? cookiePageSession
        : getLatestOAuthSessionForUser(uid, storeId);

    const waSessionCookie = req.cookies?.[WA_SESSION_COOKIE_NAME] as string | undefined;
    const cookieWaSession = getWaOAuthSession(waSessionCookie);
    const waSession =
      cookieWaSession && cookieWaSession.uid === uid && cookieWaSession.storeId === storeId
        ? cookieWaSession
        : getLatestWaOAuthSessionForUser(uid, storeId);

    const boundPages = getStoreConnectedPages(storeId);
    const boundWa = getStoreWhatsApp(storeId);
    const primaryPage = boundPages[0] ?? null;
    const igPages = boundPages.filter((p) => p.igUsername);

    return {
      configured: Boolean(appId && appSecret),
      sessionConnected: Boolean(pageSession || waSession),
      facebook: boundPages.length > 0
        ? {
            connected: true,
            pageId: primaryPage?.pageId ?? '',
            pageName:
              boundPages.length === 1
                ? primaryPage?.pageName ?? ''
                : `${boundPages.length} Pages active (${boundPages.map((p) => p.pageName).join(', ')})`,
            pageCount: boundPages.length,
            connectedPageIds: boundPages.map((p) => p.pageId),
            connectedPages: boundPages.map((p) => ({
              pageId: p.pageId,
              pageName: p.pageName,
              igUsername: p.igUsername,
            })),
          }
        : null,
      instagram: igPages.length > 0
        ? {
            connected: true,
            username: igPages.map((p) => p.igUsername).join(', '),
            linkedPageName: igPages.map((p) => p.pageName).join(', '),
          }
        : null,
      whatsapp: boundWa
        ? {
            connected: true,
            phoneNumberId: boundWa.phoneNumberId,
            wabaId: boundWa.wabaId,
            displayPhone: boundWa.displayPhone,
            verifiedName: boundWa.verifiedName,
          }
        : null,
      availablePages: pageSession
        ? pageSession.pages.map((p) => ({
            pageId: p.pageId,
            pageName: p.pageName,
            igUsername: p.igUsername,
          }))
        : [],
      connectedPageIds: boundPages.map((p) => p.pageId),
      availablePhones: waSession
        ? waSession.phones.map((ph) => ({
            phoneNumberId: ph.phoneNumberId,
            wabaId: ph.wabaId,
            displayPhone: ph.displayPhone,
            verifiedName: ph.verifiedName,
          }))
        : [],
      // Compatibility with CatalogView & quick publish
      connectedStorePages: boundPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername,
      })),
      connectedStorePage: primaryPage
        ? {
            pageId: primaryPage.pageId,
            pageName: primaryPage.pageName,
            igUsername: primaryPage.igUsername || igPages[0]?.igUsername || '',
          }
        : null,
      sealedMetaConnection:
        boundPages.length > 0 && role === 'owner' ? sealConnectedMetaPages(boundPages) || null : null,
      sealedWaConnection:
        boundWa && role === 'owner' ? sealConnectedWhatsApp(boundWa) || null : null,
      lastDiagnostic: getStoreDiagnostic(storeId),
      tiktok: { connected: false, status: 'coming_soon' as const },
    };
  };

  /**
   * Discovers Facebook Pages (+ linked Instagram Professional accounts) AND WhatsApp Business
   * accounts/phone numbers from a single Meta OAuth authorization code.
   */
  const completeUnifiedMetaExchange = async (params: {
    code: string;
    uid: string;
    storeId: string;
  }) => {
    const { code, uid, storeId } = params;
    const { appId, appSecret } = getMetaCredentials();
    if (!appId || !appSecret) {
      return {
        ok: false as const,
        status: 400,
        error: 'Meta App credentials are not configured on the server yet.',
      };
    }

    try {
      // 1. Exchange code for short-lived user token
      const tokenUrl = new URL(`${META_GRAPH_BASE_URL}/oauth/access_token`);
      tokenUrl.searchParams.set('client_id', appId);
      tokenUrl.searchParams.set('client_secret', appSecret);
      tokenUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback'));
      tokenUrl.searchParams.set('code', code);

      const tokenRes = await fetch(tokenUrl.toString());
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        error?: { message?: string };
      };
      if (!tokenRes.ok || !tokenData.access_token) {
        const msg = tokenData.error?.message || 'Could not complete Meta sign-in.';
        recordStoreDiagnostic(storeId, 'error', msg);
        return { ok: false as const, status: 400, error: msg };
      }

      // 2. Upgrade to long-lived user token when available
      let userAccessToken = tokenData.access_token;
      try {
        const longUrl = new URL(`${META_GRAPH_BASE_URL}/oauth/access_token`);
        longUrl.searchParams.set('grant_type', 'fb_exchange_token');
        longUrl.searchParams.set('client_id', appId);
        longUrl.searchParams.set('client_secret', appSecret);
        longUrl.searchParams.set('fb_exchange_token', userAccessToken);
        const longRes = await fetch(longUrl.toString());
        if (longRes.ok) {
          const longData = (await longRes.json()) as { access_token?: string };
          if (longData.access_token) {
            userAccessToken = longData.access_token;
          }
        }
      } catch {
        // Keep short-lived token if upgrade fails
      }

      // 3. Discover Facebook Pages (+ linked Instagram Professional account)
      const pageMap = new Map<string, ConnectedMetaPage>();
      const ingestPage = (p: RawPageNode | null | undefined) => {
        if (!p?.id || !p.access_token) return;
        const pageId = String(p.id).trim();
        const ig = p.instagram_business_account ?? p.connected_instagram_account;
        const next: ConnectedMetaPage = {
          pageId,
          pageName: String(p.name || 'Facebook Page').slice(0, 120),
          pageAccessToken: String(p.access_token),
          igAccountId: String(ig?.id || ''),
          igUsername: ig?.username ? `@${String(ig.username).slice(0, 75)}` : '',
        };
        const existing = pageMap.get(pageId);
        if (!existing || (!existing.igAccountId && next.igAccountId)) {
          pageMap.set(pageId, next);
        }
      };

      const accountsUrl = new URL(`${META_GRAPH_BASE_URL}/me/accounts`);
      accountsUrl.searchParams.set(
        'fields',
        'id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}'
      );
      accountsUrl.searchParams.set('limit', '100');
      accountsUrl.searchParams.set('access_token', userAccessToken);

      let nextAccountsUrl: string | null = accountsUrl.toString();
      let hops = 0;
      while (nextAccountsUrl && hops < 5) {
        hops += 1;
        const res = await fetch(nextAccountsUrl);
        const data = (await res.json()) as {
          data?: RawPageNode[];
          paging?: { next?: string };
        };
        if (!res.ok) break;
        for (const row of data.data ?? []) ingestPage(row);
        nextAccountsUrl =
          typeof data.paging?.next === 'string' &&
          data.paging.next.startsWith('https://graph.facebook.com/')
            ? data.paging.next
            : null;
      }

      // Check debug_token granular_scopes for Business Portfolio Pages or WABAs
      const extraPageIds = new Set<string>();
      const extraWabaIds = new Set<string>();
      try {
        const dbgUrl = new URL(`${META_GRAPH_BASE_URL}/debug_token`);
        dbgUrl.searchParams.set('input_token', userAccessToken);
        dbgUrl.searchParams.set('access_token', `${appId}|${appSecret}`);
        const dbgRes = await fetch(dbgUrl.toString());
        if (dbgRes.ok) {
          const dbg = (await dbgRes.json()) as {
            data?: { granular_scopes?: Array<{ scope?: string; target_ids?: string[] }> };
          };
          for (const gs of dbg.data?.granular_scopes ?? []) {
            if (!Array.isArray(gs?.target_ids)) continue;
            if (gs.scope?.startsWith('pages_')) {
              for (const tid of gs.target_ids) {
                if (typeof tid === 'string' && /^\d{4,40}$/.test(tid.trim())) {
                  if (!pageMap.has(tid.trim())) extraPageIds.add(tid.trim());
                }
              }
            } else if (gs.scope === 'whatsapp_business_management') {
              for (const tid of gs.target_ids) {
                if (typeof tid === 'string' && /^\d{4,40}$/.test(tid.trim())) {
                  extraWabaIds.add(tid.trim());
                }
              }
            }
          }
        }
      } catch {
        // Non-fatal
      }

      for (const pageId of Array.from(extraPageIds).slice(0, 25)) {
        try {
          const pUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(pageId)}`);
          pUrl.searchParams.set(
            'fields',
            'id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}'
          );
          pUrl.searchParams.set('access_token', userAccessToken);
          const pRes = await fetch(pUrl.toString());
          if (pRes.ok) {
            ingestPage((await pRes.json()) as RawPageNode);
          }
        } catch {
          // Non-fatal
        }
      }

      // 4. Discover Business Portfolio Pages AND WhatsApp Business phone numbers in one call
      const phoneMap = new Map<string, ConnectedWhatsAppAccount>();
      const ingestWaba = (waba: RawWabaNode | null | undefined) => {
        if (!waba?.id) return;
        for (const ph of waba.phone_numbers?.data ?? []) {
          if (!ph?.id) continue;
          const phoneNumberId = String(ph.id).trim();
          if (!phoneMap.has(phoneNumberId)) {
            phoneMap.set(phoneNumberId, {
              phoneNumberId,
              wabaId: String(waba.id).trim(),
              wabaName: String(waba.name || '').slice(0, 120),
              displayPhone: String(ph.display_phone_number || phoneNumberId).slice(0, 40),
              verifiedName: String(ph.verified_name || waba.name || 'WhatsApp Business').slice(
                0,
                120
              ),
              accessToken: userAccessToken,
            });
          }
        }
      };

      try {
        const bizUrl = new URL(`${META_GRAPH_BASE_URL}/me/businesses`);
        bizUrl.searchParams.set(
          'fields',
          'id,name,owned_pages{id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}},client_pages{id,name,access_token,instagram_business_account{id,username},connected_instagram_account{id,username}},owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}},client_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number,verified_name}}'
        );
        bizUrl.searchParams.set('limit', '25');
        bizUrl.searchParams.set('access_token', userAccessToken);
        const bizRes = await fetch(bizUrl.toString());
        if (bizRes.ok) {
          const bizData = (await bizRes.json()) as {
            data?: Array<{
              owned_pages?: { data?: RawPageNode[] };
              client_pages?: { data?: RawPageNode[] };
              owned_whatsapp_business_accounts?: { data?: RawWabaNode[] };
              client_whatsapp_business_accounts?: { data?: RawWabaNode[] };
            }>;
          };
          for (const biz of bizData.data ?? []) {
            for (const p of biz.owned_pages?.data ?? []) ingestPage(p);
            for (const p of biz.client_pages?.data ?? []) ingestPage(p);
            for (const w of biz.owned_whatsapp_business_accounts?.data ?? []) ingestWaba(w);
            for (const w of biz.client_whatsapp_business_accounts?.data ?? []) ingestWaba(w);
          }
        }
      } catch {
        // Non-fatal
      }

      for (const wabaId of Array.from(extraWabaIds).slice(0, 15)) {
        try {
          const wUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(wabaId)}`);
          wUrl.searchParams.set('fields', 'id,name,phone_numbers{id,display_phone_number,verified_name}');
          wUrl.searchParams.set('access_token', userAccessToken);
          const wRes = await fetch(wUrl.toString());
          if (wRes.ok) {
            ingestWaba((await wRes.json()) as RawWabaNode);
          }
        } catch {
          // Non-fatal
        }
      }

      const pages = Array.from(pageMap.values());
      // Meta's /me/accounts with User token occasionally omits nested IG fields; verify missing ones with Page token.
      for (const page of pages) {
        if (page.igAccountId || !page.pageAccessToken) continue;
        try {
          const igCheckUrl = new URL(`${META_GRAPH_BASE_URL}/${encodeURIComponent(page.pageId)}`);
          igCheckUrl.searchParams.set(
            'fields',
            'instagram_business_account{id,username},connected_instagram_account{id,username}'
          );
          igCheckUrl.searchParams.set('access_token', page.pageAccessToken);
          const igRes = await fetch(igCheckUrl.toString());
          if (igRes.ok) {
            const igNode = (await igRes.json()) as RawPageNode;
            const ig = igNode.instagram_business_account ?? igNode.connected_instagram_account;
            if (ig?.id) {
              page.igAccountId = String(ig.id).trim();
              if (ig.username) {
                page.igUsername = `@${String(ig.username).replace(/^@/, '').slice(0, 75)}`;
              }
            }
          }
        } catch {
          // Non-fatal
        }
      }
      const phones = Array.from(phoneMap.values());

      // Persist both sessions so the shop owner can switch Pages or WhatsApp numbers anytime
      const pageSessionId = crypto.randomBytes(32).toString('hex');
      saveOAuthSession(pageSessionId, { uid, storeId, userAccessToken, pages });

      const waSessionId = crypto.randomBytes(32).toString('hex');
      saveWaOAuthSession(waSessionId, { uid, storeId, userAccessToken, phones });

      // Auto-connect all authorized Pages and WhatsApp number
      let connectedStorePage: { pageId: string; pageName: string; igUsername: string } | null =
        null;
      let sealedMetaConnection: string | null = null;
      if (pages.length > 0) {
        bindStoreConnectedPages(storeId, pages);
        for (const p of pages) {
          await subscribePageToMetaWebhooks(p.pageAccessToken).catch(() => undefined);
        }
        const firstIgPage = pages.find((p) => p.igUsername);
        connectedStorePage = {
          pageId: pages[0].pageId,
          pageName: pages[0].pageName,
          igUsername: pages[0].igUsername || firstIgPage?.igUsername || '',
        };
        sealedMetaConnection = sealConnectedMetaPages(pages) || null;
      }

      let connectedWa: {
        phoneNumberId: string;
        wabaId: string;
        displayPhone: string;
        verifiedName: string;
      } | null = null;
      let sealedWaConnection: string | null = null;
      if (phones.length === 1) {
        bindStoreWhatsApp(storeId, phones[0]);
        if (phones[0].wabaId) {
          await subscribeWabaToMetaWebhooks(phones[0].wabaId, phones[0].accessToken).catch(
            () => undefined
          );
        }
        connectedWa = {
          phoneNumberId: phones[0].phoneNumberId,
          wabaId: phones[0].wabaId,
          displayPhone: phones[0].displayPhone,
          verifiedName: phones[0].verifiedName,
        };
        sealedWaConnection = sealConnectedWhatsApp(phones[0]) || null;
      }

      recordStoreDiagnostic(
        storeId,
        'ok',
        `Meta connected: ${pages.length} Page${pages.length === 1 ? '' : 's'}, ${phones.length} WhatsApp number${phones.length === 1 ? '' : 's'}.`
      );

      return {
        ok: true as const,
        pageSessionId,
        waSessionId,
        availablePages: pages.map((p) => ({
          pageId: p.pageId,
          pageName: p.pageName,
          igUsername: p.igUsername,
        })),
        connectedPageIds: pages.map((p) => p.pageId),
        availablePhones: phones.map((ph) => ({
          phoneNumberId: ph.phoneNumberId,
          wabaId: ph.wabaId,
          displayPhone: ph.displayPhone,
          verifiedName: ph.verifiedName,
        })),
        connectedStorePage,
        connectedWa,
        sealedMetaConnection,
        sealedWaConnection,
      };
    } catch {
      recordStoreDiagnostic(storeId, 'error', 'Could not complete Meta connection.');
      return {
        ok: false as const,
        status: 500,
        error: 'Could not complete Meta connection.',
      };
    }
  };

  // 1. Unified status
  app.get('/api/social-connect/meta/status', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    res.json(buildUnifiedStatusPayload(access.uid, access.storeId, access.role, req));
  });

  // 2. Start 1-click Meta Apps popup
  app.get('/api/social-connect/meta/start', async (req: Request, res: Response) => {
    const access = await verifyStoreAccess(req, req.query.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const { appId, appSecret } = getMetaCredentials();
    if (!appId || !appSecret) {
      res.status(400).json({
        error: 'Add META_APP_ID and META_APP_SECRET in your environment settings to enable 1-click connect.',
      });
      return;
    }

    const { state, nonce, exchangeSecret } = createOAuthState(access.uid, access.storeId, 'meta');
    res.cookie(STATE_COOKIE_NAME, nonce, STATE_COOKIE_OPTIONS);

    const authUrl = new URL('https://www.facebook.com/v21.0/dialog/oauth');
    authUrl.searchParams.set('client_id', appId);
    authUrl.searchParams.set('redirect_uri', getRedirectUri('/auth/callback'));
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('display', 'popup');
    authUrl.searchParams.set('scope', UNIFIED_META_SCOPES.join(','));
    if (req.query.manage === 'true') {
      authUrl.searchParams.set('auth_type', 'rerequest');
    }

    res.json({ url: authUrl.toString(), state, exchangeSecret });
  });

  // 3. OAuth callback endpoint (shared Meta popup redirect)
  const handleCallback = async (req: Request, res: Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : undefined;
    const state = typeof req.query.state === 'string' ? req.query.state : undefined;
    const oauthErr =
      typeof req.query.error_description === 'string'
        ? req.query.error_description
        : typeof req.query.error === 'string'
          ? req.query.error
          : undefined;
    const cookieNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;
    res.clearCookie(STATE_COOKIE_NAME, { ...STATE_COOKIE_OPTIONS, maxAge: 0 });

    if (!cookieNonce) {
      const peek = peekOAuthState(state);
      if (!peek.valid || !peek.uid || !peek.storeId || !state) {
        res
          .status(400)
          .send(
            renderOAuthCallbackHtml(
              false,
              oauthErr || 'Your Meta sign-in session expired. Please try again.',
              'meta'
            )
          );
        return;
      }
      if (oauthErr || !code) {
        savePendingOAuthCallback(state, {
          uid: peek.uid,
          storeId: peek.storeId,
          flow: 'meta',
          error: oauthErr || 'Meta sign-in was cancelled.',
        });
        res
          .status(400)
          .send(renderOAuthCallbackHtml(false, oauthErr || 'Meta sign-in was cancelled.', 'meta'));
        return;
      }
      savePendingOAuthCallback(state, {
        uid: peek.uid,
        storeId: peek.storeId,
        flow: 'meta',
        code,
      });
      res.send(renderOAuthExchangeHtml(code, state, 'meta'));
      return;
    }

    const stateCheck = consumeOAuthState(state, cookieNonce);
    if (!stateCheck.valid || !stateCheck.uid || !stateCheck.storeId) {
      res
        .status(400)
        .send(
          renderOAuthCallbackHtml(
            false,
            'Your Meta sign-in session expired. Please try again.',
            'meta'
          )
        );
      return;
    }

    if (oauthErr || !code) {
      if (state) {
        savePendingOAuthCallback(state, {
          uid: stateCheck.uid,
          storeId: stateCheck.storeId,
          flow: 'meta',
          exchangeSecretHash: stateCheck.exchangeSecretHash,
          error: oauthErr || 'Meta sign-in was cancelled.',
        });
      }
      res
        .status(400)
        .send(renderOAuthCallbackHtml(false, oauthErr || 'Meta sign-in was cancelled.', 'meta'));
      return;
    }

    if (state) {
      savePendingOAuthCallback(state, {
        uid: stateCheck.uid,
        storeId: stateCheck.storeId,
        flow: 'meta',
        exchangeSecretHash: stateCheck.exchangeSecretHash,
        inProgress: true,
      });
    }

    const result = await completeUnifiedMetaExchange({
      code,
      uid: stateCheck.uid,
      storeId: stateCheck.storeId,
    });
    if (!result.ok) {
      if (state) {
        savePendingOAuthCallback(state, {
          uid: stateCheck.uid,
          storeId: stateCheck.storeId,
          flow: 'meta',
          exchangeSecretHash: stateCheck.exchangeSecretHash,
          error: result.error,
        });
      }
      res.status(result.status).send(renderOAuthCallbackHtml(false, result.error, 'meta'));
      return;
    }

    if (state) {
      savePendingOAuthCallback(state, {
        uid: stateCheck.uid,
        storeId: stateCheck.storeId,
        flow: 'meta',
        exchangeSecretHash: stateCheck.exchangeSecretHash,
        inProgress: false,
        completed: true,
      });
    }

    res.cookie(SESSION_COOKIE_NAME, result.pageSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS,
    });
    res.cookie(WA_SESSION_COOKIE_NAME, result.waSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS,
    });

    res.send(renderOAuthCallbackHtml(true, undefined, 'meta'));
  };

  app.get('/auth/callback', handleCallback);
  app.get('/auth/callback/', handleCallback);

  // 4. Complete / poll exchange from the parent window
  app.post('/api/social-connect/meta/complete', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      code?: unknown;
      state?: unknown;
      exchangeSecret?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const directCode = typeof body?.code === 'string' ? body.code.trim() : undefined;
    const state = typeof body?.state === 'string' ? body.state.trim() : '';
    const exchangeSecret =
      typeof body?.exchangeSecret === 'string' ? body.exchangeSecret.trim() : '';
    if (!state) {
      res.status(400).json({ error: 'Missing OAuth state.' });
      return;
    }

    const check = pollOrConsumeOAuthExchange(
      state,
      access.uid,
      access.storeId,
      exchangeSecret,
      directCode
    );
    if (check.status === 'pending') {
      res.json({ ok: false, pending: true });
      return;
    }
    if (check.status === 'already_completed') {
      res.json({ ok: true, alreadyCompleted: true });
      return;
    }
    if (check.status === 'error') {
      res.status(400).json({ error: check.error });
      return;
    }
    if (check.status === 'invalid') {
      res.status(400).json({ error: 'Invalid or expired sign-in session.' });
      return;
    }

    const result = await completeUnifiedMetaExchange({
      code: check.code,
      uid: access.uid,
      storeId: access.storeId,
    });
    if (!result.ok) {
      res.status(result.status).json({ error: result.error });
      return;
    }

    res.cookie(SESSION_COOKIE_NAME, result.pageSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS,
    });
    res.cookie(WA_SESSION_COOKIE_NAME, result.waSessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: SESSION_MAX_AGE_MS,
    });

    res.json({
      ok: true,
      availablePages: result.availablePages,
      connectedPageIds: result.connectedPageIds,
      availablePhones: result.availablePhones,
      connectedStorePage: result.connectedStorePage,
      connectedWa: result.connectedWa,
      sealedMetaConnection: result.sealedMetaConnection,
      sealedWaConnection: result.sealedWaConnection,
    });
  });

  // 5. Select one or multiple Facebook Pages
  app.post('/api/social-connect/meta/select-pages', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown; pageIds?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (!Array.isArray(body?.pageIds)) {
      res.status(400).json({ error: 'pageIds must be an array of Page IDs.' });
      return;
    }

    const sessionId = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const cookieSession = getOAuthSession(sessionId);
    const session =
      cookieSession && cookieSession.uid === access.uid && cookieSession.storeId === access.storeId
        ? cookieSession
        : getLatestOAuthSessionForUser(access.uid, access.storeId);
    if (!session) {
      res.status(401).json({ error: 'Sign in with Meta first.' });
      return;
    }

    const targetIds = new Set(body.pageIds.map((id) => String(id).trim()).filter(Boolean));
    const selectedPages = session.pages.filter((p) => targetIds.has(p.pageId));

    bindStoreConnectedPages(access.storeId, selectedPages);
    for (const page of selectedPages) {
      await subscribePageToMetaWebhooks(page.pageAccessToken).catch(() => undefined);
    }

    const sealed = selectedPages.length > 0 ? sealConnectedMetaPages(selectedPages) || null : null;
    recordStoreDiagnostic(
      access.storeId,
      'ok',
      selectedPages.length > 0
        ? `Connected ${selectedPages.length} Facebook Page${selectedPages.length === 1 ? '' : 's'} (${selectedPages.map((p) => p.pageName).join(', ')}).`
        : 'All Facebook Pages unselected.'
    );

    res.json({
      ok: true,
      connectedPageIds: selectedPages.map((p) => p.pageId),
      connectedPages: selectedPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername,
      })),
      sealedConnection: sealed,
    });
  });

  // 5. Select Facebook Page (+ linked Instagram)
  app.post('/api/social-connect/meta/select-page', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown; pageId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (typeof body?.pageId !== 'string' || !body.pageId.trim()) {
      res.status(400).json({ error: 'pageId is required.' });
      return;
    }

    const sessionId = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
    const cookieSession = getOAuthSession(sessionId);
    const session =
      cookieSession && cookieSession.uid === access.uid && cookieSession.storeId === access.storeId
        ? cookieSession
        : getLatestOAuthSessionForUser(access.uid, access.storeId);
    if (!session) {
      res.status(401).json({ error: 'Sign in with Meta first.' });
      return;
    }

    const page = session.pages.find((p) => p.pageId === body.pageId);
    if (!page) {
      res.status(404).json({ error: 'Selected Page was not found in your Meta session.' });
      return;
    }

    bindStoreConnectedPage(access.storeId, page);
    const sub = await subscribePageToMetaWebhooks(page.pageAccessToken).catch(() => ({
      ok: false,
      error: 'Webhook subscription failed.',
    }));
    recordStoreDiagnostic(
      access.storeId,
      'ok',
      `Connected ${page.pageName}${page.igUsername ? ` & ${page.igUsername}` : ''}.`
    );

    const allBoundPages = getStoreConnectedPages(access.storeId);
    res.json({
      ok: true,
      pageId: page.pageId,
      pageName: page.pageName,
      igUsername: page.igUsername,
      connectedStorePages: allBoundPages.map((p) => ({
        pageId: p.pageId,
        pageName: p.pageName,
        igUsername: p.igUsername,
      })),
      sealedConnection:
        sealConnectedMetaPages(allBoundPages) || sealConnectedMetaPage(page) || null,
      autoSubscribed: sub.ok,
    });
  });

  // 6. Select WhatsApp Business phone number
  app.post('/api/social-connect/meta/select-whatsapp', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown; phoneNumberId?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    if (typeof body?.phoneNumberId !== 'string' || !body.phoneNumberId.trim()) {
      res.status(400).json({ error: 'phoneNumberId is required.' });
      return;
    }

    const waSessionId = req.cookies?.[WA_SESSION_COOKIE_NAME] as string | undefined;
    const cookieWa = getWaOAuthSession(waSessionId);
    const waSession =
      cookieWa && cookieWa.uid === access.uid && cookieWa.storeId === access.storeId
        ? cookieWa
        : getLatestWaOAuthSessionForUser(access.uid, access.storeId);
    if (!waSession) {
      res.status(401).json({ error: 'Sign in with Meta first.' });
      return;
    }

    const phone = waSession.phones.find((p) => p.phoneNumberId === body.phoneNumberId);
    if (!phone) {
      res.status(404).json({ error: 'Selected WhatsApp number was not found in your Meta session.' });
      return;
    }

    bindStoreWhatsApp(access.storeId, phone);
    if (phone.wabaId) {
      await subscribeWabaToMetaWebhooks(phone.wabaId, phone.accessToken).catch(() => undefined);
    }

    res.json({
      ok: true,
      phoneNumberId: phone.phoneNumberId,
      wabaId: phone.wabaId,
      displayPhone: phone.displayPhone,
      verifiedName: phone.verifiedName,
      sealedConnection: sealConnectedWhatsApp(phone) || null,
    });
  });

  // 7. Hydrate sealed token after server restart (respects disconnected guard)
  app.post('/api/social-connect/meta/hydrate', async (req: Request, res: Response) => {
    const body = req.body as {
      storeId?: unknown;
      sealedToken?: unknown;
      kind?: unknown;
    };
    const access = await verifyStoreAccess(req, body?.storeId, false);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const latestDiag = getStoreDiagnostic(access.storeId);
    if (latestDiag?.status === 'disconnected') {
      res.status(409).json({
        ok: false,
        resetRequired: true,
        error: 'Meta connection was reset. Click Connect Meta Apps to sign in again.',
      });
      return;
    }
    if (typeof body?.sealedToken !== 'string' || !body.sealedToken.trim()) {
      res.status(400).json({ error: 'Missing sealedToken.' });
      return;
    }

    if (body.kind === 'whatsapp') {
      const restored = unsealConnectedWhatsApp(body.sealedToken.trim());
      if (!restored) {
        res.status(400).json({
          ok: false,
          keyMismatch: true,
          error: 'Saved WhatsApp session could not be restored. Reconnect in Meta Apps.',
        });
        return;
      }
      bindStoreWhatsApp(access.storeId, restored);
      res.json({
        ok: true,
        phoneNumberId: restored.phoneNumberId,
        displayPhone: restored.displayPhone,
      });
      return;
    }

    const restoredPages = unsealConnectedMetaPages(body.sealedToken.trim());
    if (restoredPages.length === 0) {
      res.status(400).json({
        ok: false,
        keyMismatch: true,
        error: 'Saved Meta session could not be restored. Reconnect in Meta Apps.',
      });
      return;
    }
    bindStoreConnectedPages(access.storeId, restoredPages);
    void Promise.all(
      restoredPages.map((p) => subscribePageToMetaWebhooks(p.pageAccessToken).catch(() => undefined))
    );
    res.json({
      ok: true,
      connectedPageIds: restoredPages.map((p) => p.pageId),
      pageId: restoredPages[0].pageId,
      pageName: restoredPages[0].pageName,
      igUsername: restoredPages[0].igUsername,
    });
  });

  // 8. Clean disconnect (all Meta apps by default)
  app.post('/api/social-connect/meta/disconnect', async (req: Request, res: Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin, req.get('host'))) {
      res.status(403).json({ error: 'Invalid request origin.' });
      return;
    }
    const body = req.body as { storeId?: unknown; scope?: unknown };
    const access = await verifyStoreAccess(req, body?.storeId, true);
    if (!access.ok) {
      res.status(access.status).json({ error: access.error });
      return;
    }
    const scope =
      body?.scope === 'page' || body?.scope === 'whatsapp' ? body.scope : 'all';

    if (scope === 'page' || scope === 'all') {
      unbindStoreConnectedPage(access.storeId);
      deleteOAuthSessionsForUser(access.uid, access.storeId);
      res.clearCookie(SESSION_COOKIE_NAME, { ...BASE_COOKIE_OPTIONS, maxAge: 0 });
    }
    if (scope === 'whatsapp' || scope === 'all') {
      unbindStoreWhatsApp(access.storeId);
      deleteWaOAuthSessionsForUser(access.uid, access.storeId);
      res.clearCookie(WA_SESSION_COOKIE_NAME, { ...BASE_COOKIE_OPTIONS, maxAge: 0 });
    }

    if (scope === 'all') {
      clearStoreDiagnostic(access.storeId);
      recordStoreDiagnostic(access.storeId, 'disconnected', 'Meta apps disconnected by owner.');
    }

    res.json({ ok: true, scope });
  });
}
