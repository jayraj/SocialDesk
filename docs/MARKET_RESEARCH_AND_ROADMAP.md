# SocialDesk AI — Market Research, Gap Analysis & Product Roadmap (Global + Nepal)

_Prepared from a Product Management & Business Analysis review of the codebase, live Meta integrations, payment QR flows, courier workflows, and regional social-commerce dynamics._

---

## 1. Product Snapshot (Current Baseline)

SocialDesk AI is a **shared chat-to-order workspace** for Facebook Page & Instagram sellers built on React, Express, Firebase Firestore, and Gemini:

- **Unified Shared Inbox**: Consolidates Facebook Messenger DMs, Instagram DMs, and post comments into a single real-time queue with rep claiming, atomic collision locks, and live viewing/drafting presence indicators.
- **Catalog-Grounded AI Copilot**: Drafts replies grounded in live product stock/prices/variants (`gemini-4-hydrogen`), supporting English, Romanized Nepali, Hinglish, and Nepali Devanagari.
- **Comment-to-DM Triggers**: Keyword-matched auto-replies (`Price`, `Delivery`, `Shop Location`, and general fallback) with 1-time Meta Private Reply DM or public comment replies.
- **1-Click Chat-to-Order & Dynamic QR**: Creates structured orders from chats, serves hosted payment QR pages (`/pay`) and dynamic QR PNG endpoints (`/api/payments/qr.png`), deducts catalog stock atomically, and tracks cancellation refunds/store credits.
- **Courier-Oriented Export**: Presets for Pathao Parcel, Nepal Can Move (NCM), Upaya, Shiprocket, and Self Delivery, with formula-safe CSV export.

---

## 2. Market Gap Analysis (Nepal vs. Global)

| Dimension | Nepal Reality (Instagram / Facebook Sellers) | Global Baseline (Shopify Inbox, ManyChat, SleekFlow, Kommo) | Current Gap in Market & App |
| :--- | :--- | :--- | :--- |
| **Order Initiation** | 70–85% of D2C apparel, footwear, beauty, and electronics sales happen in IG/FB DMs or `"PP"` / `"Kati ho"` comments rather than web checkouts. | Web cart checkout first; chat tools sit as a secondary support widget. | Sellers bounce between Messenger, IG, spreadsheets, Viber/WhatsApp courier groups, and eSewa/Fonepay screenshots. |
| **Language & Script** | Code-switched **Romanized Nepali** (`"delivery kati lagcha"`, `"outside valley pathaunu huncha?"`, `"size M cha?"`). | English-only or rigid rule trees that break on Romanized South Asian queries. | Generic global bots sound robotic or fail to understand regional phrasing and delivery zone norms. |
| **Payment Mix** | **60–75% Cash on Delivery (COD)** + **25–40% Static/Personal QR screenshots** (Fonepay, eSewa, Khalti). Very low credit-card penetration. | Stripe/Shopify Pay instant webhooks mark orders paid automatically. | Global tools assume instant online prepayment; local tools ignore inventory/COD reconciliation. In our current app, Orders blocked Dispatch until marked `paid`, making COD fulfillment impossible without workarounds. |
| **Delivery Pricing** | Split by **Inside Ring Road / Valley** (NPR 100–150) vs **Outside Valley** (NPR 150–250) vs **Store Pickup**, requiring buyer phone numbers for NCM/Pathao dispatch. | Flat shipping or postal-code APIs tied to web carts. | App only had a single `shippingFee` and did not capture or export `Customer Phone` or `Delivery Zone` on Orders. |
| **Multi-Rep Operations** | 2–6 staff share one IG/FB page login on phones, accidentally double-replying or dropping orders. | Enterprise seats at $49–$299/mo that price out emerging-market boutiques. | Lightweight team ownership + collision locks without enterprise pricing bloat. |
| **Media & Channels** | Sellers want reusable catalog/post assets and eventually **WhatsApp Business** alongside FB/IG. | Multi-channel suites (WhatsApp + IG + FB) with cloud media storage. | Uploaded Meta post images are sent directly (not persisted in Cloud Storage); WhatsApp is not yet connected. |

---

## 3. Internal Product Audit (Strengths & Critical Gaps)

### What Already Works Exceptionally Well
1. **Security & Role Architecture**: Verified Google Workspace login, `stores/{storeId}/members` RBAC, atomic conversation claiming, and strict Firestore security rules.
2. **Romanized Nepali & Hinglish Native Support**: Both comment triggers (`pp`, `kati`, `kata`, `valley`) and Gemini AI reply prompts handle Nepal/South Asia buyer language naturally.
3. **Zero-Hardware QR + Refund Settlement**: Hosted `/pay` link, scannable QR image delivery, atomic stock deduction, and full refund/store-credit/retained tracking on cancelled paid orders.

### Critical Friction Found in the Commerce Loop
1. **COD Dispatch Blocker**: `OrdersView` only enabled **Dispatch** once an order was `paid`, and `firestore.rules` blocked updates after `shipped`. For COD merchants (most Nepal social sellers), orders ship **unpaid** and cash is collected days later by Pathao/NCM.
2. **Missing Phone & Delivery Zone on Orders**: Couriers (NCM, Pathao Parcel, Upaya) reject manifests without a recipient phone number, delivery zone, and exact COD collection figure (`0` if Prepaid, `Total` if COD).
3. **Single Shipping Rate**: Stores could only configure one flat shipping fee instead of separate **Inside Valley** and **Outside Valley** rates.
4. **Manual Data Re-Entry in Inbox**: Even when a buyer sends `"9841234567 Baneshwor"`, the salesperson had to copy-paste phone and address manually before creating the order.

---

## 4. Market Opportunities (Sequenced)

### Opportunity 1 — Complete the "Chat-to-COD" Loop (Immediate / High ROI)
- Support **COD vs. QR Prepaid** payment modes on every order.
- Allow **Dispatching COD orders directly** (atomically deducting catalog stock at dispatch) and **marking COD Cash Collected** after courier settlement.
- Capture **Customer Phone** and **Delivery Zone** (`Inside Valley`, `Outside Valley`, `Pickup`) on orders, sync them to the customer CRM record, and export NCM/Pathao-ready CSV manifests.
- Configure **Outside Valley Shipping Fee** & **Accept COD** toggle in Store Setup, and teach Gemini AI to quote both rates and extract phone/address/zone from messages.

### Opportunity 2 — WhatsApp Business & Meta Cloud Media Vault (Near-Term)
- Add WhatsApp Cloud API ingestion alongside Messenger & Instagram (critical in Nepal, India, SEA, and LatAm where buyers ask on IG and finalize on WhatsApp).
- Persist product and promotional photos via Firebase Cloud Storage URLs so re-posting across Facebook/Instagram requires zero re-uploads.

### Opportunity 3 — Verified Payment & Automated Courier Webhooks (Scale)
- One-click courier booking API integrations (Pathao Parcel API / NCM API) for automated waybill generation and live delivery/COD status sync.
- Direct merchant payment integrations (Fonepay Dynamic QR, eSewa/Khalti merchant callbacks, Stripe/Razorpay links) for automatic payment confirmation.

---

## 5. Defensible Moat (Why SocialDesk AI Wins Long-Term)

1. **Structured Chat-to-Ledger Data Graph**: Generic chat tools treat DMs as support tickets; SocialDesk links *Comment Trigger → DM → AI Draft → Customer CRM (Phone/Zone/Spend) → Atomic Inventory → COD/QR Settlement*. Switching away means losing verified buyer history and payment audit trails.
2. **Hyper-Local Conversational Fluency**: Native Romanized Nepali, Hinglish, and Devanagari intent understanding paired with Inside/Outside Valley shipping logic creates immediate day-one accuracy global SaaS competitors ignore.
3. **Built for Informal + Hybrid Payment Realities**: Treats bank-transfer screenshots, Fonepay/UPI QR codes, and Pathao/NCM Cash-on-Delivery as first-class workflows rather than edge cases.
4. **Low-Friction Team Collaboration**: Per-rep claim/takeover locks and live drafting presence let 2–10 person social teams operate cleanly off one Page connection.

---

## 6. Phased Implementation Roadmap

### Phase 1 — Chat-to-COD & Zone Delivery Parity _(Completed)_
- [x] Save market research & roadmap documentation (`/docs/MARKET_RESEARCH_AND_ROADMAP.md`).
- [x] Add `outsideValleyShippingFee` and `codEnabled` to `StoreProfile` (blueprint, rules, service, Store Setup UI).
- [x] Add `customerPhone`, `deliveryZone` (`inside_valley` | `outside_valley` | `pickup`), and `paymentMethod` (`cod` | `qr_prepaid`) to `Order` (blueprint, rules, service).
- [x] Upgrade `firestore.rules` & `storeService.ts` so unpaid COD orders can dispatch (deducting stock once) and later confirm COD cash collection while shipped, without breaking prepaid immutability.
- [x] Enhance `/api/ai/draft-reply` to quote Inside/Outside Valley rates & COD availability and auto-extract `extractedPhone`, `extractedAddress`, and `extractedZone` into Inbox Quick Order creation.
- [x] Upgrade `OrdersView` with COD/Prepaid filtering, COD Pending Collection metric, Dispatch for pending COD orders, Mark COD Collected action, and Pathao/NCM-ready CSV export (with Phone, Zone, Payment Method, COD Collect Amount).

### Phase 2 — Media Vault, WhatsApp Channel & COD Trust _(Completed)_
- [x] Firebase Cloud Storage Media Library (`stores/{storeId}/media`) for reusable Facebook/Instagram/Catalog post images.
- [x] WhatsApp Business Cloud API credential sealing, `/api/webhooks/whatsapp` ingestion, outbound text + QR image messaging, AI drafting, and unified Inbox/Customers filtering.
- [x] Customer COD Delivery Trust indicators (`delivered` vs `cancelled` + elevated return risk warning) inside Inbox Inspector and Customers CRM table.

### Phase 3 — Automated Courier Booking & Live Merchant Payment Webhooks _(Next)_
- Direct Pathao Parcel / NCM waybill booking & webhook tracking updates.
- Automated Fonepay / eSewa / Khalti / Stripe payment verification webhooks.
