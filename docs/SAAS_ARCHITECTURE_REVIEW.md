# SocialDesk AI — Senior Architecture Review & Multi-Tenant SaaS Improvement Plan

**Scope:** Multi-tenant SaaS readiness for independent shop owners, each managing multiple sales team members, currently running on Firebase **Starter Tier** (client-side Firebase SDK + strict `firestore.rules`, no `firebase-admin` Firestore access) paired with an Express API backend (`server.ts`).

---

## 1. Current Architecture Assessment

### What Is Already Strong
1. **Strict Tenant Data Isolation at the Database Layer (`firestore.rules`)**
   - Every tenant resource (`products`, `customers`, `conversations`, `messages`, `orders`, `media`, `members`, `integrations`) is scoped under `stores/{storeId}/...`.
   - `isStoreStaff(storeId)` enforces verified email + owner or invited `members/{uid}` authorization on every read and write.
   - Invites (`invites/{inviteId}`) enforce lowercase email matching (`userEmailLower()`), owner-only creation, and transactional join-to-member verification.
2. **Per-Store Encrypted Social Credentials (`/integrations/meta`, `/integrations/whatsapp`)**
   - Store OAuth Page tokens and WhatsApp Cloud tokens are sealed server-side with **AES-256-GCM** (`META_TOKEN_ENCRYPTION_KEY`) and persisted inside tenant-scoped Firestore docs rather than global server config.
   - `isSingleStoreEnvFallbackEnabled()` (`ALLOW_SINGLE_STORE_ENV_FALLBACK`) isolates multi-store SaaS production from static `.env` channel tokens.
3. **Starter-Tier Compatible Authentication & Hydration**
   - Server routes verify Firebase Auth ID tokens (`verifyIdToken`) and check store authorization.
   - On server restart, active clients silently hydrate encrypted Meta and WhatsApp credentials from Firestore back to the Express runtime (`/api/meta/oauth/hydrate`, `/api/whatsapp/hydrate`).

---

## 2. Critical Architectural Gaps & Bottlenecks Identified

| Area | Current State | SaaS Impact | Resolution Priority |
| :--- | :--- | :--- | :--- |
| **Persona & UX Coupling** | `SetupGuideView.tsx` & `ChannelsView.tsx` mix platform `.env` secrets (`GEMINI_API_KEY`, `META_APP_SECRET`, webhook URLs) with merchant shop onboarding, and present 6 stacked accordions + a sandbox simulator on one 3,040-line page. | Shop owners are overwhelmed by developer internals, confused between what saves per section vs. via the form button, and slowed down during first-time setup. | **Fixed Now (Phase A)** |
| **Backend Monolith (`server.ts`)** | Single 4,544-line Express file housing 32+ routes: Meta OAuth, WhatsApp Cloud API, webhooks, Gemini AI drafting, QR PNG generation, Brevo email, catalog sync, media uploads, and Vite SSR/static serving. | High cognitive load, tight coupling between webhook/OAuth state and route handlers, difficult unit testing and scaling. | **Phase B** |
| **Client God Component (`App.tsx`)** | 1,524-line `WorkspaceApp` manages Firebase auth, multi-store workspace resolution, 8 real-time `onSnapshot` listeners, 4s webhook event polling, 30s Meta comment syncing, comment auto-reply dispatching, and routing. | Hard to maintain, triggers unnecessary effect re-subscriptions on `store` mutations, and blurs domain boundaries. | **Phase B** |
| **Client Service Monolith (`storeService.ts`)** | Single 2,149-line file holding store config, team invites, encrypted tokens, inbox threads, customers, products, media assets, orders, and analytics. | Large bundle coupling and noisy imports across views. | **Phase B** |
| **1-Owner = 1-Store Identity Coupling** | `firestore.rules` defines `isStoreOwner(storeId)` as `request.auth.uid == storeId`. | An entrepreneur who owns 2 separate brands (e.g., *Thamel Threads* and *Pokhara Crafts*) cannot create a second owned storefront under the same Google account. | **Phase C** |
| **In-Memory Server Runtime State (Starter Tier)** | `pendingWebhookEvents`, OAuth state/page caches, and `triggerConfigs` reside in Express process memory until synced by an active browser tab. | Webhooks received while **zero** shop staff have a browser tab open wait in server memory (and are lost if Cloud Run scales to zero before a tab opens). Also prevents horizontal multi-instance scaling without shared state. | **Phase C (Blaze)** |
| **Missing SaaS Metering & Plan Enforcement** | No `stores/{storeId}/billing` or quota enforcement on AI replies, team seats, or connected channels. | Cannot enforce Starter/Growth/Pro tiers or rate-limit noisy tenants once commercialized. | **Phase C (Blaze)** |

---

## 3. Target Multi-Tenant SaaS Architecture

```
┌─────────────────────────────────────────────────────────────────────────┐
│                        Browser Clients (React + Vite)                   │
│  [Shop Owner Wizard / 3-Tab Setup]  [Shared Inbox & Orders]  [Catalog]  │
│  • Domain Hooks: useWorkspace · useStoreStreams · useChannelSync        │
│  • Split Services: stores · team · inbox · orders · catalog · media     │
└───────────────┬─────────────────────────────────────────┬───────────────┘
                │ Firebase Client SDK                     │ HTTPS + Bearer ID Token
                ▼                                         ▼
┌───────────────────────────────┐         ┌───────────────────────────────┐
│   Firebase Auth & Firestore   │         │   Express API (Modularized)   │
│  • Starter Tier (now):        │         │  /server/routes/              │
│    stores/{storeId}/...       │         │   ├── metaOAuth.ts            │
│    (client SDK + strict rules)│         │   ├── whatsapp.ts             │
│  • Blaze SaaS v2 (next):      │         │   ├── webhooks.ts             │
│    UUID storeId + RBAC roles  │         │   ├── ai.ts                   │
│    + server-side webhook ingest         │   ├── team.ts                   │
└───────────────────────────────┘         │   └── media.ts                │
                                          │  /server/services/            │
                                          │   └── cryptoSeal, metaGraph,    │
                                          │       gemini, brevo, qr       │
                                          └───────────────────────────────┘
```

---

## 4. Phased Implementation Plan

### Phase A — Simplified SaaS Onboarding & Role Separation *(Implemented Now)*
1. **3-Tab Intuitive Shop Setup (`ChannelsView.tsx`)**
   - Replaced the 6 stacked accordions with 3 clean workflow tabs + a top-bar **Test Simulator** modal:
     1. **Shop & Delivery**: Store Name, Currency, Shop Location, Inside/Outside Valley Delivery Fees, COD toggle, Delivery FAQ (with 1-click Nepal template), AI Tone & Reply Language.
     2. **Channels (1-Click)**: Side-by-side 1-Click Facebook/Instagram OAuth and 1-Click WhatsApp Business Connect. Webhook URLs, permission checkboxes, manual system tokens, and Meta diagnostics stay cleanly collapsed under **Advanced Channel Options & Diagnostics**.
     3. **Auto-Replies & QR**: Live Payment QR upload & preview + simplified Comment Auto-Replies (`"PP"` / `"Price kati?"` quick overview with expandable 4-topic customizer).
   - **Guided First-Time Setup Wizard**: When a new shop owner signs in (`setupCompleted === false`), they see a calm step-by-step progress flow (`Shop & Delivery` → `Connect Channels` → `Auto-Replies & QR` → `Open Inbox`) instead of developer diagnostics.
2. **Audience-Separated Setup Guide (`SetupGuideView.tsx`)**
   - Default view: **Shop Owner Guide (4 Simple Steps)** — zero `.env` variables or developer URLs.
   - Secondary tab: **Platform Admin Setup (SaaS Operator Only)** — groups all `.env` readiness checks, Meta Developer Console URLs, and webhook fields cleanly away from paying merchants.
3. **Top-Bar Action Cleanup (`App.tsx`)**
   - Routes `"Test Chat"` cleanly to open the Simulator modal inside Store Setup rather than landing owners on collapsed accordions.

### Phase B — Codebase Modularization *(Next Refactoring Sprint — Zero Cost)*
1. **Decompose `server.ts` (4,544 → <350 lines bootstrap)**
   - Move route groups into `server/routes/{meta,whatsapp,webhooks,ai,team,catalog,media,pay}.ts`.
   - Extract shared helpers (`verifyFirebaseUser`, `requireStoreStaff`, `requireStoreOwner`, `metaGraphFetch`) into `server/middleware/auth.ts` and `server/services/`.
2. **Decompose `src/App.tsx` & `src/services/storeService.ts`**
   - Extract `src/hooks/useWorkspace.ts` (auth + active shop resolution), `src/hooks/useStoreRealtime.ts` (Firestore listeners), and `src/hooks/useWebhookSync.ts` (polling + comment auto-reply orchestration).
   - Split `storeService.ts` into `src/services/{storeConfigService,teamService,catalogService,inboxService,orderService}.ts`.
   - Add a lightweight `updateAssignmentMode(storeId, mode)` helper for `TeamView.tsx` rather than passing full store fields to `updateStoreSettings`.
3. **Clean Separation of Sandbox Simulator**
   - Extract `ChannelSimulatorModal.tsx` and `AdvancedMetaDiagnostics.tsx` out of `ChannelsView.tsx` so every UI component stays under ~400–500 lines.

### Phase C — Commercial Blaze Upgrade & Multi-Instance SaaS Scale
1. **Multi-Store Ownership (`storeId !== ownerUid`)**
   - Change `stores/{storeId}` to generated UUIDs (`doc(collection(db, 'stores'))`), keep `ownerId` + `stores/{storeId}/members/{uid}` (`role: 'owner' | 'manager' | 'sales_rep'`), and update `isStoreOwner(storeId)` in `firestore.rules` to validate `members/{uid}.role == 'owner'` (or `resource.data.ownerId == request.auth.uid`).
2. **Server-Side Webhook Ingestion (`firebase-admin` on Blaze)**
   - Persist incoming Meta & WhatsApp webhooks directly from `/api/webhooks/*` into `stores/{storeId}/conversations` in Firestore without waiting for an open browser tab, removing in-memory queue loss on Cloud Run restarts.
3. **Shared Session Store & Plan Quotas**
   - Move OAuth pending sessions and webhook dedupe keys to Firestore TTL docs or Redis so multiple Cloud Run instances share session state seamlessly.
   - Add `stores/{storeId}/subscription` (`plan`, `maxTeamSeats`, `monthlyAiDraftLimit`, `aiDraftsUsed`) enforced server-side on `/api/ai/draft-reply` and `/api/team/send-invite-email`.
